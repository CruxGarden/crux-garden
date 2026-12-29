const {
  standardPad,
  visitBrowser,
  limitRequests,
  closeVisitPage,
  closeVisitBrowser,
} = require('./visit-fixtures.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { isAbsolute, join } = require('node:path');
const { tmpdir } = require('node:os');
const { startHome } = require(process.env.HOME_RUNTIME + '/home.cjs');

// The target can disappear before Chromium acknowledges the trusted key.
// Accept only that protocol error, require the actual popup to close, and
// keep checking the resulting call state in both surviving Homes.
async function closeWithKey(tv, key, t) {
  try {
    await sendClosingKey(tv, key);
  } catch (error) {
    const result = tv.isClosed() ? 'closed' : 'open';
    const cause = error.name === 'TimeoutError' ? 'timeout' : 'input';
    t?.diagnostic('VISIT_CLOSE ' + [key, result, cause].join(' '));
    throw error;
  }
}

async function sendClosingKey(tv, key) {
  if (tv.isClosed()) throw Error('TV closed before the remote action');
  try {
    await tv.keyboard.down(key);
  } catch (error) {
    if (
      !/Target page, context or browser has been closed|Target closed/.test(
        error.message,
      )
    )
      throw error;
  }
  if (!tv.isClosed()) await tv.waitForEvent('close', { timeout: 5000 });
}

test('a closing TV must disappear even if its final key is not acknowledged', async () => {
  let closed = false;
  const popup = {
    isClosed: () => closed,
    keyboard: {
      down: async () => {
        throw Error(
          'keyboard.down: Target page, context or browser has been closed',
        );
      },
    },
    waitForEvent: async (name) => {
      assert.equal(name, 'close');
      throw Error('still open');
    },
  };
  await assert.rejects(closeWithKey(popup, 'Enter'), /still open/);
  popup.waitForEvent = async () => {
    closed = true;
  };
  await closeWithKey(popup, 'Enter');
  assert.ok(closed);
  await assert.rejects(closeWithKey(popup, 'Enter'), /before the remote/);
  closed = false;
  popup.keyboard.down = async () => {
    closed = true;
    throw Error('unexpected input error');
  };
  await assert.rejects(closeWithKey(popup, 'Escape'), /unexpected input error/);
});

async function family(t, timeout) {
  const { meetingServer } = require('./visit-meeting.cjs');
  const token = require('node:crypto').randomBytes(32).toString('base64url');
  const server = meetingServer(token, timeout);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const dir = fs.mkdtempSync(join(tmpdir(), 'meeting-test-'));
  const meetingFile = join(fs.realpathSync(dir), 'config.json');
  fs.writeFileSync(meetingFile, JSON.stringify({ origin, token }), {
    mode: 0o600,
  });
  t.after(() => {
    server.closeAllConnections();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { server, origin, token, meetingFile };
}

// Tracks stop immediately. Allow Chromium to finish the separate async
// replaceTrack(null) before requiring the sender to be fully detached.
async function releasedSenders(page) {
  assert.ok(await page.evaluate(() =>
    window.pc.getSenders().every(s => !s.track || s.track.readyState === 'ended'),
  ));
  await page.waitForFunction(
    () => window.pc.getSenders().every(s => !s.track),
    undefined,
    { timeout: 2000 },
  );
}

function setup(t) {
  const root = fs.mkdtempSync(join(tmpdir(), 'contact-pair-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return async (id, config = {}) => {
    const dir = join(root, id);
    fs.mkdirSync(dir, { mode: 0o700, recursive: true });
    const home = await startHome(process.env.HOME_RUNTIME, dir, config);
    const { origin, hash } = new URL(home.url);
    const request = (input, token = hash.slice(1)) =>
      fetch(origin + '/api/visit-contacts', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(input),
      });
    const api = async (input) => {
      const response = await request(input);
      assert.equal(response.status, 200);
      return response.json();
    };
    let closed = false;
    const close = async () => {
      if (!closed) {
        closed = true;
        await home.close();
      }
    };
    t.after(close);
    return { close, url: home.url, api, request, dir, control: home.visitDisplay };
  };
}
test('a controller operates only the focused personal Visit', async (t) => {
  const home = await setup(t)('controller');
  const browser = await visitBrowser(t);
  t.after(() => closeVisitBrowser(browser));
  const p = await browser.newPage({
    reducedMotion: 'reduce',
    deviceScaleFactor: 0.35,
  });
  const errors = [];
  p.on('pageerror', (error) => errors.push(error.name));
  await limitRequests(p, new URL(home.url).origin, false, errors);
  await p.goto(home.url.replace('#', '#visit:'));
  const dialog = p.locator('dialog.visit[open]');
  await dialog.waitFor();
  await dialog.getByRole('button', { name: 'Close', exact: true }).focus();
  await p.evaluate(standardPad);
  await p.evaluate(async () => {
    await window.hold(0);
    await window.hold(-1);
    await window.hold(1, false);
    await window.hold(1);
    await window.hold(-1);
    await window.hold(13);
  });
  assert.equal(await dialog.locator(':focus').innerText(), 'Saved contacts');
  await p.evaluate(async () => {
    await window.hold(-1);
    await window.hold(0);
  });
  await dialog.getByText(/To add a contact/).waitFor();
  await p.evaluate(async () => {
    await window.hold(-1);
    await window.hold(1);
  });
  await dialog.waitFor({ state: 'detached' });
  await p.getByRole('button', { name: 'Visit', exact: true }).focus();
  await p.evaluate(async () => {
    await window.hold(-1);
    await window.hold(0);
  });
  assert.equal(await dialog.count(), 0);
  assert.deepEqual(errors, []);
});

test(
  'personal groups survive restart, select one person and disappear on forget',
  { timeout: 60000 },
  async (t) => {
    const start = setup(t);
    let home = await start('personal');
    const others = [await start('fern'), await start('birch')];
    for (const [i, peer] of others.entries()) {
      const own = await home.api({ op: 'offer', name: ['Fern', 'Birch'][i] });
      const other = await peer.api({ op: 'offer', name: 'Rowan' });
      await home.api({ op: 'save', id: own.id, card: other.card });
      await peer.api({ op: 'save', id: other.id, card: own.card });
    }
    const browser = await visitBrowser(t);
    t.after(() => closeVisitBrowser(browser));
    const errors = [];
    const actions = [];
    const open = async () => {
      const p = await browser.newPage({
        viewport: { width: 375, height: 650 },
        reducedMotion: 'reduce',
        deviceScaleFactor: 0.35,
      });
      await limitRequests(p, new URL(home.url).origin, false, errors);
      p.on('pageerror', (e) => errors.push(e.name));
      p.on('request', (r) => {
        if (new URL(r.url()).pathname === '/api/visit-contacts')
          actions.push(r.postDataJSON().op);
      });
      await p.addInitScript(() => {
        window.connections = 0;
        window.RTCPeerConnection = class extends RTCPeerConnection {
          constructor(...args) {
            super(...args);
            window.connections++;
          }
        };
      });
      await p.goto(home.url.replace('#', '#visit:'));
      await p.locator('dialog.visit[open]').waitFor({ timeout: 30000 });
      return p;
    };
    let p = await open();
    const click = (name) =>
      p.getByRole('button', { name, exact: true }).click({ timeout: 5000 });
    const create = async () => {
      await click('New group');
      await p.getByLabel('Group name').fill('Family');
      await p.getByLabel('Fern', { exact: true }).check();
      assert.ok(
        await p.getByRole('button', { name: 'Save group' }).isDisabled(),
      );
      await p.getByLabel('Birch', { exact: true }).check();
      await click('Save group');
    };
    await click('Groups');
    await create();
    await p.getByText('Family', { exact: true }).waitFor();
    assert.ok(
      await p.evaluate(
        () =>
          document.querySelector('dialog').scrollWidth <=
          document.querySelector('dialog').clientWidth,
      ),
    );
    await create();
    await p
      .getByRole('alert')
      .getByText(/already/)
      .waitFor({ timeout: 5000 });
    await click('Cancel');
    assert.equal(await p.evaluate(() => window.connections), 0);
    await closeVisitPage(p);
    await home.close();
    home = await start('personal');
    p = await open();
    await click('Groups');
    await p.getByText('Family', { exact: true }).waitFor();
    // A group removed from another owner tab must not select anyone.
    const saved = (await home.api({ op: 'listGroups' })).items[0];
    await home.api({ op: 'removeGroup', id: saved.id });
    await click('Visit Fern');
    await p
      .getByRole('alert')
      .getByText(/contacts changed/)
      .waitFor();
    assert.equal(await p.getByText(/Visiting Fern/).count(), 0);
    await create();
    // A held controller button cannot select the next person or start
    // their meeting. Move past the invitation and service buttons.
    await p.getByRole('button', { name: 'Visit Fern' }).waitFor();
    await p.getByRole('button', { name: 'New group' }).focus();
    await p.evaluate(standardPad);
    await p.evaluate(async () => {
      await window.hold(-1);
      await window.hold(13);
      await window.hold(-1);
      await window.hold(13);
    });
    assert.equal(await p.locator('dialog :focus').innerText(), 'Family call service');
    await p.evaluate(async () => {
      await window.hold(-1);
      await window.hold(13);
    });
    assert.equal(await p.locator('dialog :focus').innerText(), 'More call options');
    // A closed disclosure takes one stop and skips the second service.
    assert.equal(await p.locator('dialog :focus').evaluate(el => el.parentElement.open), false);
    await p.evaluate(async () => {
      await window.hold(-1);
      await window.hold(13);
    });
    assert.equal(await p.locator('dialog :focus').innerText(), 'Visit Fern');
    await p.evaluate(async () => {
      await window.hold(-1);
      await window.hold(0);
    });
    await p.getByText(/Visiting Fern/).waitFor();
    assert.equal(await p.getByText('Birch', { exact: true }).count(), 0);
    const connections = await p.evaluate(() => window.connections);
    assert.equal(connections, 0);
    await click('Clear selection');
    await click('Groups');
    await click('Remove Family');
    await click('Keep group');
    await click('Remove Family');
    await click('Remove group');
    await p.getByText('No groups yet.').waitFor();
    assert.equal((await home.api({ op: 'list' })).items.length, 2);
    await create();
    await p.getByText('Family', { exact: true }).waitFor();
    await click('Back to Visit');
    await click('Saved contacts');
    p.once('dialog', (dialog) => dialog.accept());
    await click('Forget Fern');
    await p
      .getByRole('button', { name: 'Forget Fern' })
      .waitFor({ state: 'detached' });
    await click('Groups');
    await p.getByText('No groups yet.').waitFor();
    const remaining = (await home.api({ op: 'listGroups' })).items.length;
    assert.equal(remaining, 0);
    const remoteGroups = (
      await Promise.all(others.map((o) => o.api({ op: 'listGroups' })))
    ).flatMap((r) => r.items).length;
    assert.equal(remoteGroups, 0);
    const attempts = actions.filter((op) => op === 'createGroup').length;
    assert.equal(attempts, 4);
    assert.ok(
      actions.every((op) =>
        ['list', 'listGroups', 'createGroup', 'removeGroup', 'forget'].includes(
          op,
        ),
      ),
    );
    assert.deepEqual(errors, []);
    t.diagnostic(
      'VISIT_GROUPS ' +
        JSON.stringify({ connections, remaining, remoteGroups, attempts }),
    );
  },
);

test('a contact is private to one Home and proofs apply to exactly one visit', async (t) => {
  const start = setup(t);
  const a = await start('a'),
    b = await start('b');
  const list = { op: 'list' };
  assert.equal((await a.request(list, 'wrong')).status, 401);
  const callControls = {
    op: 'callDisplay', action: 'start', id: 'c'.repeat(32), muted: false, video: true,
  };
  const requestCall = { op: 'callRequest', action: 'start', id: 'd'.repeat(32) };
  assert.equal((await a.request(requestCall, 'wrong')).status, 401);
  assert.equal((await a.request(requestCall)).status, 403);
  assert.equal((await a.request(callControls, 'wrong')).status, 401);
  assert.equal((await a.request(callControls)).status, 403); // no private desktop pipe
  for (const mode of ['device', 'demo']) {
    const blocked = await start(mode, { [mode]: true });
    assert.equal((await blocked.request(list)).status, 403);
    assert.equal((await blocked.request(callControls)).status, 403);
    assert.equal((await blocked.request(requestCall)).status, 403);
    for (const op of [
      'createGroup',
      'removeGroup',
      'listGroups',
      'beginReview',
      'inspectReview',
      'answerReview',
      'collectReview',
      'cancelReview',
      'offerRoom',
      'checkRoom',
      'answerRoom',
      'admitRoom',
      'startRoom',
    ])
      assert.equal((await blocked.request({ op })).status, 403);
  }
  const x = await a.api({ op: 'offer', name: 'At home' });
  const y = await b.api({ op: 'offer', name: 'Away' });
  assert.deepEqual(Object.keys(x).sort(), ['card', 'id']);
  assert.deepEqual(await a.api(list), { items: [] });
  await a.api({ op: 'save', id: x.id, card: y.card });
  await b.api({ op: 'save', id: y.id, card: x.card });
  const root = join(a.dir, 'visit-contacts');
  const file = join(root, x.id);
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(root).mode & 0o077, 0);
    assert.equal(fs.statSync(file).mode & 0o077, 0);
  }
  assert.deepEqual(Object.keys((await a.api(list)).items[0]).sort(), [
    'id',
    'name',
  ]);
  assert.equal(
    (await a.request({ op: 'save', id: x.id, card: y.card })).status,
    410,
  );
  assert.equal((await b.request({ op: 'forget', id: x.id })).status, 404);
  const seal = {
    op: 'seal',
    id: x.id,
    code: btoa('first offer'),
    invitation: null,
  };
  const signed = await a.api(seal);
  const open = { ...seal, id: y.id, op: 'open', proof: signed.proof };
  await b.api(open);
  assert.equal(
    (await b.request({ ...open, code: btoa('different') })).status,
    403,
  );
  const answer = {
    ...seal,
    id: y.id,
    code: btoa('reply'),
    invitation: signed.proof,
  };
  const reply = {
    ...answer,
    id: x.id,
    op: 'open',
    proof: (await b.api(answer)).proof,
  };
  await a.api(reply);
  const later = await a.api({ ...seal, code: btoa('new visit') });
  assert.equal(
    (await a.request({ ...reply, invitation: later.proof })).status,
    403,
  );
  assert.equal((await a.request({ ...reply, invitation: null })).status, 403);
  const fp = (byte) => Array(32).fill(byte).join(':');
  const prove = { op: 'prove', id: x.id, local: fp('AA'), remote: fp('BB') };
  const { proof } = await a.api(prove);
  const check = {
    op: 'check',
    id: y.id,
    proof,
    local: prove.remote,
    remote: prove.local,
  };
  await b.api(check);
  assert.equal((await b.request({ ...check, local: fp('CC') })).status, 403);
  assert.equal((await b.request({ ...check, remote: fp('CC') })).status, 403);
  assert.equal(
    (await a.request({ ...prove, remote: prove.local })).status,
    400,
  );
  assert.equal(
    (await a.request({ op: 'offer', name: ' AT HOME ' })).status,
    409,
  );
  assert.equal(
    (await b.request({ ...check, proof: 'A'.repeat(86) })).status,
    403,
  );
  const stale = await a.api({ op: 'offer', name: 'No response' });
  await a.api({ op: 'cancel', id: stale.id });
  assert.equal(
    (await a.request({ op: 'save', id: stale.id, card: y.card })).status,
    410,
  );
  // A linked record must never be used to prove identity or removed as a contact.
  const link = join(a.dir, 'link');
  fs.linkSync(file, link);
  try {
    assert.ok((await a.request(prove)).status >= 400);
    assert.ok((await a.request({ op: 'forget', id: x.id })).status >= 400);
    assert.ok(fs.existsSync(file));
  } finally {
    fs.unlinkSync(link);
  }
  await a.api({ op: 'forget', id: x.id });
  assert.ok(!fs.existsSync(file));
  assert.equal((await a.request(prove)).status, 404);
  assert.deepEqual(await b.api(list), { items: [{ id: y.id, name: 'Away' }] });
});

const button = (p, name) =>
  p.getByRole('dialog').getByRole('button', { name, exact: true });
test(
  'two personal Homes save names privately and recognize a fresh visit after restart',
  // Five sequential visits now also cover both TV windows, pairing, device
  // handoffs and return. Keep each action and connection deadline unchanged.
  { timeout: 240000 },
  async (t) => {
    const startedAt = performance.now();
    const checkpoint = (step) =>
      t.diagnostic('CONTACT_STEP ' + step + ' ' + Math.round(performance.now() - startedAt));
    const clients = new Map();
    t.after(async () => {
      await Promise.all([...clients.values()].map(closeVisitBrowser));
    });
    const start = setup(t);
    const split = process.env.CG_SPLIT_VISIT;
    if (split) assert.match(split, /^cg-visit-[a-f0-9]{16}$/);
    const relay = split ? split + '-turn:3478' : process.env.CG_TEST_RELAY;
    if (relay && !split) assert.match(relay, /^127\.0\.0\.1:\d+$/);
    const browser = await visitBrowser(t);
    t.after(() => closeVisitBrowser(browser));
    const errors = [];
    const { origin, token, server } = await family(t);
    let requests = 0;
    server.on('request', () => {
      requests++;
    });
    // Each isolated bridge owns exactly one named browser container. A new
    // page below creates an empty context for every restarted Home. Trying to
    // launch a second container on the same side collides with the first.
    const native = new Map();
    // Reuse the existing response observer. Keep just the worst gap between
    // playback acknowledgements during the synthetic microphone handoff.
    let micTiming;
    // Only the comparison digits cross the simulated human handoff. Inspect
    // the actual stages returned by the shared service, never a UI self-report.
    const linkedStages=[];
    async function linkTV(page,tv,stage) {
      await button(page, 'Use a Crux Garden TV').click();
      await button(page, '127.0.0.1').click();
      const address = await page.locator('strong').filter({hasText:/^127\.0\.0\.1:\d+$/}).innerText();
      const setup = await tv.enter(address);
      await page.getByLabel('Eight digits on your TV').fill(setup.code);
      await button(page, 'Allow this TV once').click();
      const act = await tv.offer(stage);
      act.watch=()=>tv.tv.visitLink({id:setup.id,action:'watch'});
      act.input=(action,data)=>tv.tv.visitLink({id:setup.id,action,data});
      linkedStages.push(act.stage);
      assert.deepEqual(native.get(page).offers, []);
      return act;
    }
    async function open(id, changeNetwork) {
      const offers = [];
      const home = await start(id, { loopbackPairing: true, offerDisplay: packet => offers.push(packet) });
      const network = changeNetwork && split;
      if (network && !clients.has(id)) {
        const isolated = await visitBrowser(
          t,
          network,
          id === 'rowan' ? 'a' : 'b',
        );
        clients.set(id, isolated);
      }
      const client = network ? clients.get(id) : browser;
      if (network) assert.equal(client.contexts().length, 0);
      const p = await client.newPage({
        permissions: ['local-network-access', 'camera', 'microphone'],
        reducedMotion: 'reduce',
        deviceScaleFactor: 0.35,
      });
      p.setDefaultTimeout(9000);
      p.on('pageerror', (e) => errors.push(e.name));
      const trace = [];
      p.on('response', (response) => {
        if (new URL(response.url()).pathname !== '/api/visit-contacts') return;
        const { op, phase, action: media } = response.request().postDataJSON();
        if (micTiming?.page === p && op === 'tvPlayback' && media === 'audio') {
          const now = performance.now();
          if (micTiming.last !== undefined)
            micTiming.gap = Math.max(micTiming.gap, now - micTiming.last);
          micTiming.last = now;
        }
        const action = op === 'exchange' ? phase : op;
        if (
          [
            'ready',
            'offer',
            'answer',
            'open',
            'seal',
            'check',
            'prove',
          ].includes(action)
        )
          trace.push(action + '-' + response.status());
      });
      await limitRequests(p, new URL(home.url).origin, network, errors);
      await p.addInitScript((relayOnly) => {
        window.applied = 0;
        window.RTCPeerConnection = class extends RTCPeerConnection {
          constructor(config) {
            super(config);
            window.pc = this;
          }
          createDataChannel(label, options) {
            const channel = super.createDataChannel(label, options);
            if (label === 'messages') this.dropVisit = () => channel.close();
            return channel;
          }
          close() {
            this.ended ??= [
              this.signalingState,
              this.iceConnectionState,
              this.connectionState,
            ];
            super.close();
          }
          setRemoteDescription(description) {
            window.applied++;
            if (!relayOnly) return super.setRemoteDescription(description);
            // The loopback-only test withholds direct candidates. Docker
            // tests keep both signed descriptions intact on separate networks.
            const sdp = description.sdp
              .split('\r\n')
              .filter(
                (line) =>
                  !line.startsWith('a=candidate:') ||
                  line.includes(' typ relay'),
              )
              .join('\r\n');
            return super.setRemoteDescription({ ...description, sdp });
          }
        };
      }, !!changeNetwork && !split);
      await p.goto(home.url.replace('#', '#visit:'));
      // The dialog mounts after the first shelf read, independently of document load.
      await p.locator('dialog.visit[open]').waitFor({ timeout: 30000 });
      native.set(p, {offers, home});
      return { p, home, trace };
    }
    async function checkRelay(p) {
      const actual = await p.evaluate(async () => {
        const stats = await window.pc.getStats();
        const transport = [...stats.values()].find(
          (s) => s.selectedCandidatePairId,
        );
        const pair = stats.get(transport.selectedCandidatePairId);
        const local = stats.get(pair.localCandidateId);
        return [local.candidateType, local.relayProtocol];
      });
      assert.deepEqual(actual, ['relay', split || passes ? 'tcp' : 'udp']);
    }
    const press = async (tv, label) => {
      const target = tv.getByRole('button', {
        name: label,
        exact: true,
      });
      await target.waitFor();
      for (let i = 0; i < 7; i++) {
        if (await target.evaluate((el) => el === document.activeElement)) {
          // Actions that close the target window cannot receive keyup.
          if (
            [
              'Decline',
              'End call',
              'Close TV window',
              'Decline visit',
            ].includes(label)
          )
            await closeWithKey(tv, 'Enter', t);
          else await tv.keyboard.press('Enter');
          return;
        }
        await tv.keyboard.press('ArrowRight');
      }
      throw Error('Missing TV action ' + label);
    };
    const passes = process.env.CG_PASS_FIXTURE;
    async function usePass(p, i, remember) {
      await button(p, 'Use a family pass').click();
      await p
        .getByLabel('Family connection pass')
        .setInputFiles(join(passes, (i === 0 ? 'a' : 'b') + '.family-relay'));
      await button(
        p,
        remember ? 'Remember for ' + labels[i] : 'Use for this visit',
      ).click();
      await p.getByText(/Family connection ready/).waitFor();
    }
    const labels = ['Fern away', 'Rowan at home'];
    const attempts = relay
      ? ['first', 'return', 'meet']
      : ['first', 'altered', 'invalid', 'return', 'meet'];
    for (const visit of attempts) {
      checkpoint(visit);
      const returning = visit !== 'first';
      const homes = await Promise.all(
        ['rowan', 'fern'].map((id) => open(id, returning && !!relay)),
      );
      const [a, b] = homes.map((h) => h.p);
      if (returning)
        for (const [i, p] of [a, b].entries()) {
          if (visit === 'return' && p === b) continue;
          await button(p, 'Saved contacts').click();
          await button(p, labels[i]).click();
        }
      if (returning && passes) {
        for (const [i, p] of [a, b].entries()) {
          if (visit === 'return') await usePass(p, i, false);
          else await p.getByText(/Family connection ready/).waitFor();
        }
      } else if (returning && relay)
        for (const page of [a, b]) {
          await page.getByText('Family relay', { exact: true }).click();
          await page.getByLabel('Allow a relay for this visit').check();
          await page.getByLabel('Relay address').fill('turn:' + relay);
          await page.getByLabel('Relay user').fill('visit');
          await page
            .getByLabel('Relay password')
            .fill(process.env.CG_VISIT_FIXTURE_PASS);
        }
      if (visit === 'invalid') {
        // Corrupt the proof on its way to the other Home. No comparison or chat there.
        await a.evaluate(() => {
          const send = RTCDataChannel.prototype.send;
          RTCDataChannel.prototype.send = function (data) {
            return send.call(
              this,
              typeof data === 'string' && data.startsWith('p:')
                ? 'p:' + 'A'.repeat(86)
                : data,
            );
          };
        });
      }
      assert.equal(requests, 0);
      if (visit === 'meet') {
        if (!relay) {
          // A failed meeting can be reviewed locally without another exchange.
          const endpoint = '**/api/visit-contacts';
          const offline = route => {
            const { op, phase } = route.request().postDataJSON();
            return op === 'exchange' && phase === 'ready'
              ? route.fulfill({status:503,body:'{}'}) : route.fallback();
          };
          await a.route(endpoint, offline);
          await button(a, 'Meet now').click();
          await a.getByText(/Couldn’t meet/).waitFor();
          await a.unroute(endpoint, offline);
          await button(a, 'Review a new visit').click({ timeout: 4500 });
          await button(a, 'Meet now').waitFor();
          assert.equal(requests, 0);
          assert.equal(await a.evaluate(() => window.applied), 0);
          // Closing the review must stop a pending wait at the family server.
          const ended = new Promise((resolve) =>
            server.once('request', (req, res) => res.once('close', resolve)),
          );
          const started = new Promise((resolve) =>
            server.once('request', resolve),
          );
          await button(a, 'Meet now').click();
          await started;
          await button(a, 'Cancel meeting').click();
          await ended;
          assert.equal(await a.evaluate(() => window.applied), 0);
          await button(a, 'Saved contacts').click();
          await button(a, labels[0]).click();
        }
        await button(a, 'Meet now').click();
        await button(a, 'Cancel meeting').waitFor();
        assert.equal(await a.evaluate(() => window.applied), 0);
        await button(b, 'Meet now').click();
      } else {
        assert.equal(await button(a, 'Meet now').count(), 0);
        await button(a, 'Create invitation').click();
        const code = await a.getByLabel('Your invitation').inputValue();
        for (const label of labels)
          assert.ok(!atob(code.split('.')[1]).includes(label));
        if (visit === 'altered') {
          const parts = code.split('.');
          const contents = JSON.parse(atob(parts[1]));
          contents.until -= 1000;
          parts[1] = btoa(JSON.stringify(contents));
          await b.getByPlaceholder('Paste invitation').fill(parts.join('.'));
          await button(b, 'Join visit').click();
          await b.getByText(/Could not verify the saved contact/).waitFor();
          assert.equal(await button(b, 'Review a new visit').count(), 0);
          assert.equal(await b.evaluate(() => window.applied), 0);
          assert.equal(await b.getByLabel('Your reply').count(), 0);
          for (const { p, home } of homes) {
            await closeVisitPage(p);
            await home.close();
          }
          continue;
        }
        const wrap = (value) =>
          visit === 'return' ? value.replace(/.{72}/g, '$&\n  ') : value;
        const paste = b.getByPlaceholder('Paste invitation');
        await paste.fill(wrap(code));
        if (visit === 'return') {
          assert.equal(await button(b, 'Join visit').isEnabled(), false);
          await b.getByText(/Choose the sender/).waitFor();
          assert.equal(await b.evaluate(() => !!window.pc), false);
          await button(b, 'Saved contacts').click();
          await button(b, labels[1]).click();
          assert.ok((await paste.inputValue()).replace(/\s/g, '') === code);
          if (passes) await b.getByText(/Family connection ready/).waitFor();
          else if (relay)
            assert.ok(
              await b.getByLabel('Allow a relay for this visit').isChecked(),
            );
        }
        await button(b, 'Join visit').click();
        const reply = await b.getByLabel('Your reply').inputValue();
        if (visit === 'return')
          for (const p of [a, b]) await p.getByRole('timer').waitFor();
        await a.getByPlaceholder('Paste reply').fill(wrap(reply));
        await button(a, 'Connect').click();
      }
      if (visit === 'invalid') {
        await b.getByText(/Could not verify the saved contact/).waitFor();
        assert.equal(await button(b, 'Numbers match').count(), 0);
        assert.equal(await b.getByRole('log').count(), 0);
        for (const { p, home } of homes) {
          await closeVisitPage(p);
          await home.close();
        }
        continue;
      }
      for (const [i, p] of [a, b].entries()) {
        // Wait for the actual connection deadline. Log only the stage and
        // state enums on failure, never invitation strings, names or digits.
        try {
          const result = await p
            .locator('dialog.visit .visit-number, dialog.visit [role="alert"]')
            .evaluate(
              (el) => (el.matches('.visit-number') ? 'compare' : 'error'),
              undefined,
              { timeout: 32000 },
            );
          assert.equal(result, 'compare');
          await button(p, 'Numbers match').waitFor();
        } catch {
          const states = await Promise.all(
            [a, b].map((page) =>
              page
                .evaluate(() => {
                  const pc = window.pc;
                  const message =
                    document.querySelector('dialog.visit [role="alert"]')
                      ?.textContent || '';
                  const category =
                    [
                      ['Couldn’t meet', 'meet'],
                      ['The invitation could not be exchanged', 'exchange'],
                      ['Could not verify', 'proof'],
                      ['No working route', 'route'],
                      ['This invitation is invalid', 'invite'],
                      ['This reply is invalid', 'reply'],
                      ['The other Garden left', 'left'],
                      ['No direct route', 'direct'],
                      ['Could not create', 'create'],
                      ['The invitation expired', 'expired'],
                    ].find(([prefix]) => message.startsWith(prefix))?.[1] ||
                    'unknown';
                  return [
                    category,
                    window.applied,
                    ...(pc?.ended || [
                      pc?.signalingState,
                      pc?.iceConnectionState,
                      pc?.connectionState,
                    ]),
                  ].join('/');
                })
                .catch(() => 'unavailable'),
            ),
          );
          t.diagnostic(
            'CONTACT_STATE ' + [visit, requests, ...states].join(' '),
          );
          throw Error(
            'Contact ' +
              visit +
              ' comparison failed after ' +
              requests +
              ' meeting requests ' +
              states.join(' ') +
              ' ' +
              homes.map((h) => h.trace.join(',')).join(' '),
          );
        }
        if (returning && relay) {
          await checkRelay(p);
        }
        if (returning)
          await p
            .getByText('Saved contact verified · ' + labels[i], { exact: true })
            .waitFor();
        assert.equal(await button(p, 'Video call').count(), 0);
        assert.equal(
          await p.getByText(labels[1 - i], { exact: true }).count(),
          0,
        );
      }
      assert.ok(
        (await a.locator('.visit-number').innerText()) ===
          (await b.locator('.visit-number').innerText()),
      );
      if (visit === 'meet') {
        assert.equal(requests, relay ? 6 : 7);
        for (const p of [a, b]) {
          assert.equal(await p.getByLabel('Your invitation').count(), 0);
          assert.equal(await p.getByLabel('Your reply').count(), 0);
          assert.equal(await p.getByRole('log').count(), 0);
        }
      }
      for (const p of [a, b]) await button(p, 'Numbers match').click();
      if (!returning) {
        await button(a, 'Audio call').waitFor();
        assert.equal(await button(a, 'Prepare TV call').count(), 0);
        for (const [i, p] of [a, b].entries()) {
          if (i === 1) {
            await p.getByText(/would like to save you/).waitFor();
            for (const { home } of homes)
              assert.deepEqual(await home.api({ op: 'list' }), { items: [], nativeDisplay: true });
          }
          await p.getByText('Save contact', { exact: true }).click();
          await p.getByLabel('Contact name').fill(labels[i]);
          await button(p, 'Save this contact').click();
        }
        for (const p of [a, b])
          await p.getByText('Contact saved on this Home.').waitFor();
      } else {
        await a
          .getByLabel('Visit message', { exact: true })
          .fill('Hello again');
        await button(a, 'Send').click();
        await b.getByRole('log').getByText('Hello again').waitFor();
        assert.equal(
          await b.getByText('Save contact', { exact: true }).count(),
          0,
        );
        if (visit === 'return') {
          for (const [i, { p, home }] of homes.entries()) {
            await p.goto('about:blank');
            await p.goto(home.url.replace('#', '#visit:'));
            await p.locator('dialog.visit[open]').waitFor({ timeout: 30000 });
            await button(p, 'Saved contacts').click();
            await button(p, labels[i]).click();
            if (passes) await usePass(p, i, true);
            await button(p, 'Set up Meet now').click();
            const choose = (value) =>
              p.getByLabel('Family server file').setInputFiles({
                name: 'private.json',
                mimeType: 'application/json',
                buffer: Buffer.from(JSON.stringify(value)),
              });
            await choose({ origin: 'http://untrusted.invalid', token });
            await p.getByText(/Choose a valid family server file/).waitFor();
            assert.equal(await button(p, 'Use this server').count(), 0);
            await choose({ origin, token });
            await p.getByText(origin, { exact: true }).waitFor();
            assert.ok(
              !(await p.locator('dialog.visit').innerText()).includes(token),
            );
            await button(p, 'Cancel setup').click();
            assert.equal(
              (await home.api({ op: 'list' })).items[0].meeting,
              undefined,
            );
            await button(p, 'Set up Meet now').click();
            await choose({ origin, token });
            await button(p, 'Use this server').click();
            await button(p, 'Meet now').waitFor();
            if (!i) {
              p.once('dialog', (d) => d.accept());
              // No requests via this server while removal is in flight.
              await p.evaluate(() => {
                const send = window.fetch;
                window.fetch = async (...args) => {
                  const result = await send(...args);
                  if (args[1]?.body?.includes?.('removeMeeting')) {
                    window.fetch = send;
                    await new Promise((resolve) => {
                      window.finishRemoval = resolve;
                    });
                  }
                  return result;
                };
              });
              await button(p, 'Remove Meet now').click();
              await p.waitForFunction(() => !!window.finishRemoval);
              for (const name of [
                'Allow one request',
                'Ask to visit',
                'Ask to visit on TV',
                'Meet now',
              ])
                assert.equal(await button(p, name).count(), 0);
              await p.evaluate(() => window.finishRemoval());
              await button(p, 'Set up Meet now').click();
              assert.equal(await button(p, 'Meet now').count(), 0);
              await choose({ origin, token });
              await button(p, 'Use this server').click();
              await button(p, 'Meet now').waitFor();
            }
            assert.equal(requests, 0);
          }
        }
        if (visit === 'meet') {
          // One owner-approved window can request exactly one call. Choosing
          // media on the shared screen never opens a device or rings a peer.
          if (!split) {
            for (const p of [a, b])
              await p.evaluate(() => {
                const devices = navigator.mediaDevices;
                const capture = devices.getUserMedia.bind(devices);
                window.capturedVideo = [];
                devices.getUserMedia = (selection) => {
                  window.capturedVideo.push(selection.video);
                  return capture(selection);
                };
              });
            const captures = async (expected) => {
              for (const p of [a, b])
                assert.deepEqual(
                  await p.evaluate(() => window.capturedVideo),
                  expected,
                );
            };
            const prepare = async () => {
              await a.getByText('Call on a TV', { exact: true }).click();
              const [tv] = await Promise.all([
                a.waitForEvent('popup'),
                button(a, 'Prepare TV call').click(),
              ]);

              tv.setDefaultTimeout(5000);
              await tv.getByText('Choose a call').waitFor();
              assert.ok(
                await tv.evaluate(
                  () => !window.opener && !sessionStorage.getItem('home'),
                ),
              );
              const text = await tv.locator('body').innerText();
              for (const value of [...labels, 'Hello again', token])
                assert.ok(!text.includes(value));
              return tv;
            };
            const idle = async () => {
              for (const p of [a, b]) {
                await releasedSenders(p);
              }
            };
            checkpoint('controller');
            let tv = await prepare();
            // Script a standard controller on the secondary display only.
            // Ignore held presses on connection and while focus is elsewhere.
            await tv.bringToFront();
            await tv.evaluate(standardPad, 1);
            await tv.evaluate(async () => {
              await window.hold(1);
              await window.hold(-1);
              await window.hold(1, false);
              await window.hold(1);
              await window.hold(-1);
              await window.hold(15);
            });
            const focus = () =>
              tv.evaluate(() => document.activeElement.textContent);
            assert.equal(await focus(), 'Full screen');
            await tv.evaluate(async () => {
              await window.hold(-1);
              await window.hold(13);
            });
            assert.equal(await focus(), 'Request audio');
            await tv.evaluate(async () => {
              await window.hold(-1);
              await window.hold(15);
            });
            assert.equal(await focus(), 'Request video');
            await tv.evaluate(async () => {
              await window.hold(-1);
              await window.hold(0);
            });
            await button(a, 'Start video on TV').waitFor();
            await captures([]);
            await button(a, 'Close TV window').click();
            await button(a, 'Audio call').waitFor();
            tv = await prepare();
            await button(b, 'Video call').click();
            await tv.getByText('Incoming video call').waitFor();
            await press(tv, 'Request video');
            await button(a, 'Answer with video on TV').waitFor();
            await button(a, 'Decline call').click();
            await b.getByText('Call declined.').waitFor();
            await button(a, 'Audio call').waitFor();
            await idle();

            // A suspended browser might deliver the expiry timer late.
            // The approval action must independently recheck the deadline.
            tv = await prepare();
            await press(tv, 'Request video');
            await button(a, 'Start video on TV').waitFor();
            await a.evaluate(() => {
              window.realNow = Date.now;
              Date.now = () => window.realNow() + 61000;
            });
            await button(a, 'Start video on TV').click();
            await a.evaluate(() => {
              Date.now = window.realNow;
            });
            await button(a, 'Audio call').waitFor();
            await button(b, 'Audio call').waitFor();
            await captures([]);

            // A private handoff or an expired TV window must not decline
            // an incoming invitation that still has time left on its own clock.
            for (const expired of [false, true]) {
              tv = await prepare();
              await button(b, 'Video call').click();
              await press(tv, 'Request audio only');
              await button(a, 'Answer with audio on TV').waitFor();
              if (expired) {
                await a.evaluate(() => {
                  Date.now = () => window.realNow() + 61000;
                });
                await button(a, 'Answer with audio on TV').click();
                await a.evaluate(() => {
                  Date.now = window.realNow;
                });
              } else await button(a, 'Continue on computer').click();
              if (!tv.isClosed()) await tv.waitForEvent('close');
              await button(a, 'Answer with video').waitFor();
              await button(b, 'Cancel call').waitFor();
              await captures([]);
              await idle();
              await button(a, 'Decline').click();
              await b.getByText('Call declined.').waitFor();
            }
            tv = await prepare();
            await press(tv, 'Full screen');
            await tv
              .getByRole('button', { name: 'Exit full screen' })
              .waitFor();
            await press(tv, 'Request audio');
            await button(a, 'Start audio on TV').click();
            await button(b, 'Accept').waitFor();
            await idle();
            await button(b, 'Accept').click();
            await tv.getByText(/Audio call · Mic on/).waitFor();
            // Switching windows may exit full screen in the browser.
            if (await tv.evaluate(() => !!document.fullscreenElement))
              await press(tv, 'Exit full screen');
            await press(tv, 'End call');
            await captures([false]);
            await button(b, 'Audio call').waitFor();

            tv = await prepare();
            await press(tv, 'Request video');
            await button(a, 'Start video on TV').waitFor();
            // An incoming invitation supersedes the outgoing request.
            await button(b, 'Video call').click();
            await tv.getByText('Incoming video call').waitFor();
            assert.equal(await button(a, 'Start video on TV').count(), 0);
            await press(tv, 'Request audio only');
            await button(a, 'Answer with audio on TV').waitFor();
            await idle();
            await button(a, 'Answer with audio on TV').click();
            await tv.getByText(/Audio call · Mic on/).waitFor();
            await b.getByText('Audio call connected').waitFor();
            for (const p of [a, b])
              assert.deepEqual(
                await p.evaluate(() =>
                  window.pc
                    .getSenders()
                    .flatMap((s) => (s.track ? [s.track.kind] : [])),
                ),
                ['audio'],
              );
            await button(b, 'End call').click();
            await button(a, 'Audio call').waitFor();
            if (!tv.isClosed()) await tv.waitForEvent('close');
            await idle();

            tv = await prepare();
            await button(b, 'Audio call').click();
            await press(tv, 'Decline');
            await b.getByText('Call declined.').waitFor();
            await idle();
            await captures([false, false]);

            tv = await prepare();
            await button(b, 'Video call').click();
            await press(tv, 'Request video');
            await button(a, 'Answer with video on TV').waitFor();
            await captures([false, false]);
            await button(a, 'Answer with video on TV').click();
            await tv.getByText(/Video call · Mic on/).waitFor();
            await tv.waitForFunction(
              () => document.querySelector('video')?.videoWidth > 0,
            );
            await captures([false, false, true]);
            await tv.close();
            await button(a, 'Audio call').waitFor();
            await button(b, 'Audio call').waitFor();
            await idle();
          }
          // All of these actions must still require fresh consent. The
          // meeting server is finished before even the first message.
          for (const [name, answer] of [
            ['Audio', 'Accept'],
            ['Video', 'Answer with video'],
          ]) {
            await button(a, name + ' call').click();
            await button(b, answer).waitFor();
            for (const p of [a, b]) {
              assert.equal(
                await p.evaluate(() =>
                  window.pc.getSenders().some((s) => s.track),
                ),
                false,
              );
            }
            await button(b, answer).click();
            for (const p of [a, b]) {
              await p.getByText(name + ' call connected').waitFor();
              assert.deepEqual(
                await p.evaluate(() =>
                  window.pc
                    .getSenders()
                    .flatMap((s) => (s.track ? [s.track.kind] : []))
                    .sort(),
                ),
                name === 'Audio' ? ['audio'] : ['audio', 'video'],
              );
              await p.waitForFunction((video) => {
                const media = document.querySelector(
                  '.peer-call [aria-label="Other Garden"]',
                );
                return (
                  media &&
                  media.currentTime > 0 &&
                  (!video || media.videoWidth > 0)
                );
              }, name === 'Video');
            }
            if (!relay) {
              await a.getByText('Second screen', { exact: true }).click();
              const launch = button(a, 'Open call window');
              // If popups are disabled, keep the private call and session intact.
              await a.evaluate(() => {
                window.savedOpen = window.open;
                window.open = () => null;
              });
              await launch.click();
              await a.getByText(/Allow pop-ups/).waitFor();
              await a.evaluate(() => {
                window.open = window.savedOpen;
              });
              const popup = a.waitForEvent('popup');
              await launch.click();
              const screen = await popup;
              const control = (name) =>
                screen.getByRole('button', { name, exact: true });
              await control('End call').waitFor();
              assert.ok(
                await a.evaluate(() => !!sessionStorage.getItem('home')),
              );
              assert.ok(
                await screen.evaluate(
                  // Chromium gives about:blank its creator's bare root URL.
                  (root) =>
                    !window.opener &&
                    !sessionStorage.getItem('home') &&
                    !location.hash &&
                    (!document.referrer || document.referrer === root),
                  new URL('/', a.url()).href,
                ),
              );
              assert.equal(
                await screen
                  .locator('input, textarea, [role="log"], script, audio')
                  .count(),
                0,
              );
              const text = await screen.locator('body').innerText();
              for (const secret of [...labels, 'Hello again', token])
                assert.ok(!text.includes(secret));
              if (name === 'Video') {
                await screen.waitForFunction(() => {
                  const player = document.querySelector('video');
                  return (
                    player?.videoWidth &&
                    player.currentTime > 0 &&
                    player.muted &&
                    player.srcObject.getAudioTracks().length === 0
                  );
                });
                const navigate = async (name) => {
                  for (let i = 0; i < 6; i++) {
                    if (
                      await control(name).evaluate(
                        (el) => el === document.activeElement,
                      )
                    )
                      return;
                    await screen.keyboard.press('ArrowRight');
                  }
                  throw Error('Unreachable call control: ' + name);
                };
                await screen.setViewportSize({ width: 640, height: 360 });
                await screen.waitForFunction(
                  () =>
                    getComputedStyle(document.querySelector('main')).display ===
                    'flex',
                );
                assert.ok(
                  await screen.evaluate(
                    () =>
                      document.documentElement.scrollWidth <= innerWidth &&
                      document.documentElement.scrollHeight <= innerHeight,
                  ),
                );
                await navigate('Full screen');
                await screen.keyboard.press('Enter');
                await control('Exit full screen').waitFor();
                await screen.keyboard.press('Enter');
                await control('Full screen').waitFor();
                await navigate('Mute');
                await screen.keyboard.press('Enter');
                await button(a, 'Unmute').waitFor();
                assert.equal(await control('Unmute').count(), 0);
                await navigate('Switch to audio');
                await screen.keyboard.press('Enter');
                await b.getByText('Audio call connected').waitFor();
                assert.equal(await screen.locator('video').count(), 0);
                await button(a, 'Unmute').waitFor();
                await screen.evaluate(() =>
                  window.dispatchEvent(
                    new KeyboardEvent('keydown', {
                      key: 'Escape',
                      repeat: true,
                    }),
                  ),
                );
                await control('End call').waitFor();
                await closeWithKey(screen, 'Escape', t);
              } else {
                assert.equal(await screen.locator('video').count(), 0);
                await screen.close();
              }
              await button(a, 'Audio call').waitFor();
              if (!screen.isClosed())
                await screen.waitForEvent('close', { timeout: 3000 });
              await a.getByRole('log').getByText('Hello again').waitFor();
              for (const page of [a, b])
                await page.waitForFunction(() =>
                  window.pc.getSenders().every((s) => !s.track),
                );
            } else await button(b, 'End call').click();
            for (const p of [a, b]) await button(p, 'Audio call').waitFor();
          }
          const bytes = Buffer.from([0, 249, 1, 98]);
          await b.getByLabel('Send file', { exact: true }).setInputFiles({
            name: 'return.bin',
            mimeType: 'application/octet-stream',
            buffer: bytes,
          });
          await button(a, 'Accept file').waitFor();
          const link = a.getByRole('link', { name: 'Download file' });
          assert.equal(await link.count(), 0);
          await button(a, 'Accept file').click();
          const transfer = a.waitForEvent('download');
          await link.click();
          assert.ok(
            fs.readFileSync(await (await transfer).path()).equals(bytes),
          );
          assert.equal(requests, relay ? 6 : 7);
          await button(a, 'Leave visit').click();
          // The recipient can allow one verified request without racing
          // Meet now. No new WebRTC endpoint until a private decision.
          {
            await button(b, 'Start over').waitFor();
            // A manual TURN address belongs to the ended visit only.
            assert.equal(await button(b, 'Review a new visit').count(), relay && !passes ? 0 : 1);
            await b.keyboard.press('Escape');
            for (const [i, p] of [a, b].entries()) {
              await p
                .getByRole('button', { name: 'Visit', exact: true })
                .click();
              await button(p, 'Saved contacts').click();
              await button(p, labels[i]).click();
              await p.evaluate(() => {
                window.pc = undefined;
              });
              if (passes)
                await p.getByText(/Family connection ready/).waitFor();
              else if (relay) {
                await p.getByText('Family relay', { exact: true }).click();
                await p.getByLabel('Allow a relay for this visit').check();
                await p.getByLabel('Relay address').fill('turn:' + relay);
                await p.getByLabel('Relay user').fill('visit');
                await p
                  .getByLabel('Relay password')
                  .fill(process.env.CG_VISIT_FIXTURE_PASS);
              }
            }
            // No native notifications or permission UI in this exercise.
            await b.evaluate(() => {
              window.alerts = [];
              window.prompts = 0;
              window.Notification = class {
                static permission = 'default';
                static async requestPermission() {
                  window.prompts++;
                  return 'granted';
                }
                constructor(title, settings) {
                  this.entry = { title, settings, closed: false };
                  window.alerts.push(this.entry);
                }
                close() {
                  this.entry.closed = true;
                }
              };
              document.hasFocus = () => false;
            });
            await button(b, 'Allow one request').click();
            // Keeping Home usable must neither start a new wait nor grant
            // permissions. Reopen manually, then exercise a real incoming ring.
            const listening = b.getByRole('button', {
              name: 'Visit · Listening',
              exact: true,
            });
            await button(b, 'Keep listening in Home').click();
            await listening.click();
            await button(b, 'Keep listening in Home').click();
            await listening.waitFor();
            assert.equal(await b.locator('dialog.visit[open]').count(), 0);
            await button(a, 'Ask to visit').click();
            await button(b, 'Decline visit').waitFor();
            assert.ok(
              await button(b, 'Decline visit').evaluate(
                (el) => document.activeElement === el,
              ),
            );
            assert.deepEqual(
              await b.evaluate(() => [!!window.pc, window.alerts.length, window.prompts]),
              [false, 0, 0],
            );
            await button(b, 'Decline visit').click();
            await a.getByText('Visit declined.').waitFor();
            await button(b, 'Allow one request').click();
            const showTV = async () => {
              await b.getByText('Visit on a TV', { exact: true }).click();
              const [screen] = await Promise.all([
                b.waitForEvent('popup', { timeout: 5000 }),
                button(b, 'Show request on TV').click(),
              ]);
              screen.setDefaultTimeout(5000);
              await screen.getByText('Waiting for a visit').waitFor();
              assert.ok(
                await screen.evaluate(
                  () => !window.opener && !sessionStorage.getItem('home'),
                ),
              );
              return screen;
            };
            const privateDetails = async (screen, ...secrets) => {
              const body = await screen.locator('body').innerText();
              for (const value of [
                ...labels,
                origin,
                token,
                'Accept visit',
                'Numbers match',
                'Hello again',
                ...secrets,
              ])
                assert.ok(!body.includes(value));
              assert.equal(
                await screen
                  .locator('input,textarea,video,audio,script')
                  .count(),
                0,
              );
            };
            if (!split) {
              const dismissed = await showTV();
              await press(dismissed, 'Close TV window');
              await button(b, 'Cancel request').waitFor();
            }
            if (!relay) {
              // An independent TV profile has no owner URL, opener, contact
              // store or media permissions. A claim works exactly once.
              const claims = [];
              let ownerRequests = 0;
              function observe(page) {
                page.on('request', (r) => {
                  if (new URL(r.url()).pathname.startsWith('/api/'))
                    ownerRequests++;
                });
                page.on('response', (r) => {
                  if (new URL(r.url()).pathname === '/visit-control/claim')
                    claims.push(r.status());
                });
              }
              checkpoint('link');
              async function openLink() {
                await b.getByText('Visit on a TV', { exact: true }).click();
                await button(b, 'Create TV link').click();
                const url = await b.getByLabel('One-time TV link').inputValue();
                const display = await browser.newPage();
                display.setDefaultTimeout(7000);
                const local = new URL(b.url()).origin;
                assert.ok(url.startsWith(local + '/visit-display#'));
                assert.equal(display.context() === b.context(), false);
                await limitRequests(display, local, false, errors);
                observe(display);
                const response = await display.goto(url);
                assert.match(
                  response.headers()['permissions-policy'],
                  /camera=\(\), microphone=\(\)/,
                );
                await b.getByText('TV browser connected.').waitFor();
                await display.getByText('Waiting for a visit').waitFor();
                assert.ok(
                  await display.evaluate(
                    () =>
                      !location.hash &&
                      !window.opener &&
                      !sessionStorage.length &&
                      !localStorage.length,
                  ),
                );
                assert.equal(
                  await display
                    .locator('input,textarea,video,audio,canvas')
                    .count(),
                  0,
                );
                return { display, url };
              }
              const closed = /TV link closed/;
              const { display, url } = await openLink();
              const replay = await browser.newPage();
              observe(replay);
              await limitRequests(
                replay,
                new URL(b.url()).origin,
                false,
                errors,
              );
              await replay.goto(url);
              await replay.getByText(closed).waitFor({ timeout: 4000 });
              await closeVisitPage(replay);
              await button(b, 'Revoke TV link').click();
              await display.getByText(closed).waitFor();
              const revoked = await display.getByText(closed).isVisible();
              await closeVisitPage(display);
              await button(b, 'Cancel request').waitFor();
              const { display: receiver } = await openLink();
              await button(a, 'Ask to visit').click();
              await receiver.getByText('Incoming visit request').waitFor();
              const contents = await receiver.locator('body').innerText();
              for (const secret of [
                ...labels,
                origin,
                token,
                'Accept visit',
                'Numbers match',
                'Hello again',
              ])
                assert.ok(!contents.includes(secret));
              assert.ok(
                await button(b, 'Decline visit').evaluate(
                  (el) => el === document.activeElement,
                ),
              );
              await press(receiver, 'Ask owner');
              await b
                .getByText('Someone on the TV wants to accept this visit.')
                .waitFor();
              for (const page of [a, b])
                assert.equal(await page.evaluate(() => !!window.pc), false);
              await button(b, 'Decline visit').click();
              await receiver.getByText(closed).waitFor();
              assert.deepEqual(claims, [200, 403, 200]);
              assert.equal(ownerRequests, 0);
              const receiverClosed = await receiver
                .getByText(closed)
                .isVisible();
              await closeVisitPage(receiver);
              await a.getByText('Visit declined.').waitFor();
              assert.deepEqual(
                await b.evaluate(() => [window.alerts.length, window.prompts]),
                [0, 0],
              );
              // A separate caller display can ring only the person chosen here.
              // Even the initial meeting request waits for a deliberate press.
              async function callerDisplay() {
                await a
                  .getByText('Use another screen', { exact: true })
                  .click();
                await button(a, 'Create outgoing TV link').click();
                const url = await a.getByLabel('One-time TV link').inputValue();
                const caller = await browser.newPage();
                caller.setDefaultTimeout(7000);
                await limitRequests(
                  caller,
                  new URL(a.url()).origin,
                  false,
                  errors,
                );
                observe(caller);
                await caller.goto(url);
                await caller.getByText('Ready to visit').waitFor();
                await a.getByText('TV browser connected.').waitFor();
                const text = await caller.locator('body').innerText();
                for (const value of [
                  ...labels,
                  origin,
                  token,
                  'Accept visit',
                  'Numbers match',
                ])
                  assert.ok(!text.includes(value));
                return caller;
              }
              const before = requests;
              const cancelled = await callerDisplay();
              await cancelled.keyboard.press('Escape');
              await cancelled.getByText(closed).waitFor();
              await button(a, 'Ask to visit').waitFor();
              await closeVisitPage(cancelled);
              const outgoing = await callerDisplay();
              const beforePress = requests - before;
              assert.equal(beforePress, 0);
              await button(b, 'Allow one request').click();
              await press(outgoing, 'Ring now');
              await outgoing.getByText('Waiting for a reply').waitFor();
              await button(b, 'Decline visit').waitFor();
              await a.getByText('Waiting for a reply.').waitFor();
              await button(b, 'Decline visit').click();
              await outgoing.getByText(closed).waitFor();
              await a.getByText('Visit declined.').waitFor();
              // Exercise both the unused-link handoff and direct Home app
              // setup. Neither native key can operate over browser HTTP.
              async function inHome(page, stage, direct) {
                const { offers, home } = native.get(page);
                const actions = [];
                function observeDisplay(request) {
                  if (new URL(request.url()).pathname !== '/api/visit-contacts') return;
                  const body = request.postDataJSON();
                  if (body.op === 'display') actions.push(body.action);
                }
                page.on('request', observeDisplay);
                let url;
                try {
                  if (!direct) {
                    const label = stage === 'prepared' ? 'Create outgoing TV link' : 'Create TV link';
                    await button(page, label).click();
                    url = await page.getByLabel('One-time TV link').inputValue();
                  }
                  await button(page, 'Use Home app').click();
                  await page.getByText('Open Apps → Visit family in Home.').waitFor();
                  assert.equal(await page.getByLabel('One-time TV link').count(), 0);
                  assert.ok(actions.includes('home'));
                  assert.equal(actions.includes('link'), !direct);
                } finally {
                  page.off('request', observeDisplay);
                }
                assert.equal(offers.length, 1);
                const packet = offers.shift();
                assert.deepEqual(Object.keys(packet).sort(), ['key', 'offer', 'stage']);
                assert.equal(packet.offer, true);
                assert.equal(packet.stage, stage);
                assert.match(packet.key, /^[a-f0-9]{32}$/);
                const origin = new URL(page.url()).origin;
                const attempts = [['ring', packet.key], ['poll', packet.key]];
                if (url) attempts.unshift(['claim', new URL(url).hash.slice(1)]);
                for (const [action, key] of attempts) {
                  const result = await fetch(origin + '/visit-control/' + action, {
                    method: 'POST', headers: { Origin: origin, Authorization: 'Display ' + key },
                  });
                  assert.equal(result.status, 403);
                }
                return action => home.control({ key: packet.key, action }).stage;
              }
              for (const direct of [false, true]) {
                // Hold the caller's display poll until the signed decline
                // closes its key. Deliver both real replies in one turn,
                // before React cleans up the old display effect.
                if (direct) await a.evaluate(() => {
                  const raw = window.fetch;
                  const held = Promise.withResolvers();
                  let poll;
                  window.fetch = (path, options) => {
                    if (path !== '/api/visit-contacts') return raw(path, options);
                    const { op, action } = JSON.parse(options.body);
                    if (op === 'display' && action === 'check') {
                      poll = () => raw(path, options);
                      return held.promise;
                    }
                    if (op !== 'ring' || action !== 'ask') return raw(path, options);
                    return raw(path, options).then(async response => {
                      const result = await response.json();
                      const stale = await poll();
                      window.fetch = raw;
                      window.declineTrace = [response.status, result.declined, stale.status];
                      response.json = () => {
                        queueMicrotask(() => queueMicrotask(() => held.resolve(stale)));
                        return Promise.resolve(result);
                      };
                      return response;
                    });
                  };
                });
                const standby = requests;
                await a.getByText('Use another screen', { exact: true }).click();
                const remote = await inHome(a, 'prepared', direct);
                assert.equal(requests, standby);
                await button(b, 'Allow one request').click();
                await b.getByText('Visit on a TV', { exact: true }).click();
                const receiverRemote = await inHome(b, 'waiting', direct);
                assert.equal(remote('ring'), 'asking');
                await button(b, 'Decline visit').waitFor();
                assert.equal(receiverRemote('poll'), 'request');
                assert.equal(receiverRemote('ask'), 'review');
                await b.getByText('Someone on the TV wants to accept this visit.').waitFor();
                await button(b, 'Decline visit').click();
                await a.getByText('Visit declined.').waitFor();
                if (direct)
                  assert.deepEqual(await a.evaluate(() => window.declineTrace), [200, true, 410]);
                assert.equal(remote('poll'), 'closed');
                assert.equal(receiverRemote('poll'), 'closed');
                for (const page of [a, b]) {
                  assert.equal(native.get(page).offers.shift()?.stage, 'closed');
                  assert.equal(await page.evaluate(() => !!window.pc), false);
                }
              }
              // Two additional OS services on the same machine. Linking the
              // caller alone must not contact the meeting server.
              const {sharedTV}=require('./visit-lan.test.cjs');
              const left=await sharedTV(t), right=await sharedTV(t);
              const previous=requests;
              await a.getByText('Use another screen', {exact:true}).click();
              const ring=await linkTV(a,left,'prepared');
              assert.equal(requests, previous);
              await button(b, 'Allow one request').click();
              await b.getByText('Visit on a TV', {exact:true}).click();
              const review=await linkTV(b,right,'waiting');
              assert.equal(await ring('ring'),'asking');
              await button(b,'Decline visit').waitFor();
              assert.equal(await review('poll'),'request');
              assert.equal(await review('decline'),'closed');
              await a.getByText('Visit declined.').waitFor();
              await left.closed();
              for(const page of [a,b]) assert.equal(await page.evaluate(()=>!!window.pc),false);
              assert.deepEqual(claims, [200, 403, 200, 200, 200]);
              t.diagnostic(
                'VISIT_LINK ' +
                  JSON.stringify({
                    claims,
                    revoked,
                    ownerRequests,
                    alerts: await b.evaluate(() => window.alerts.length),
                    closed: receiverClosed && await outgoing.getByText(closed).isVisible(),
                    beforePress,
                  }),
              );
              await closeVisitPage(outgoing);
              assert.equal(ownerRequests, 0);
              await button(b, 'Allow one request').click();
            }
            checkpoint('alert');
            await button(b, 'Alert me in the background').click();
            await button(b, 'Turn off alert').waitFor();
            async function prepareCaller() {
              const [view] = await Promise.all([
                a.waitForEvent('popup', { timeout: 5000 }),
                button(a, 'Ask to visit on TV').click(),
              ]);
              view.setDefaultTimeout(5000);
              await view.getByText('Ready to visit').waitFor();
              assert.ok(await view.evaluate(() => !window.opener && !sessionStorage.getItem('home')));
              await privateDetails(view);
              return view;
            }
            async function askFromTV() {
              if (split) {
                await button(a, 'Ask to visit').click();
                return;
              }
              const view = await prepareCaller();
              await press(view, 'Ring now');
              await view.getByText('Waiting for a reply').waitFor();
              await privateDetails(view);
              return view;
            }
            if (!split) {
              // A blocked popup must not send a request to the other family.
              await a.evaluate(() => {
                window.savedOpen = window.open;
                window.open = () => null;
              });
              await button(a, 'Ask to visit on TV').click({ timeout: 3000 });
              await a.getByText('TV window blocked. No request sent.').waitFor();
              await a.evaluate(() => { window.open = window.savedOpen; });
              assert.equal(await button(a, 'Cancel request').count(), 0);
            }
            if (!split) {
              // Hold the first ring locally so a stop never involves another
              // household. Even a late success must not start a peer.
              await a.evaluate(() => {
                window.visitFetch = window.fetch;
                window.rings = 0;
                window.fetch = (url, options) => {
                  if (url === '/api/visit-contacts' && options?.body &&
                      JSON.parse(options.body).action === 'ask') {
                    window.rings++;
                    window.ringSignal = options.signal;
                    return new Promise((resolve) => {
                      window.replyLate = () => resolve(Response.json({
                        attempt: 'a'.repeat(64), side: 0,
                      }));
                    });
                  }
                  return window.visitFetch(url, options);
                };
              });
              const revoked = await prepareCaller();
              await button(a, 'Cancel request').click();
              if (!revoked.isClosed()) await revoked.waitForEvent('close');
              const expired = await prepareCaller();
              await a.evaluate(() => {
                window.ownerTime = Date.now;
                Date.now = () => window.ownerTime() + 61000;
              });
              await expired.getByRole('button', { name: 'Ring now' }).focus();
              await closeWithKey(expired, 'Enter', t);
              await a.getByText('TV request expired.').waitFor();
              await a.evaluate(() => { Date.now = window.ownerTime; });
              const held = await prepareCaller();
              assert.equal(await a.evaluate(() => window.rings), 0);
              await press(held, 'Ring now');
              await held.getByText('Waiting for a reply').waitFor();
              await closeWithKey(held, 'Backspace', t);
              await a.getByText('Request stopped.').waitFor();
              assert.deepEqual(await a.evaluate(() => {
                window.replyLate();
                return [window.rings, window.ringSignal.aborted];
              }), [1, true]);
              await button(a, 'Ask to visit on TV').waitFor();
              assert.equal(await a.evaluate(() => !!window.pc), false);

              // Simulate losing the TV document without pagehide, in the
              // same turn as a reply, before the window monitor can run.
              await a.evaluate(() => {
                window.open = (...args) => {
                  window.testTV = window.savedOpen(...args);
                  return window.testTV;
                };
              });
              const lost = await askFromTV();
              await a.evaluate(() => {
                window.open = window.savedOpen;
                window.fetch = window.visitFetch;
                window.testTV.document.querySelector('main').remove();
                window.replyLate();
              });
              await a.getByText('Request stopped.').waitFor({ timeout: 3000 });
              assert.equal(await a.evaluate(() => !!window.pc), false);
              await lost.close();
            }
            const firstScreen = split ? undefined : await showTV();
            const declined = await askFromTV();
            await button(b, 'Decline visit').waitFor();
            await b.waitForFunction(() => window.alerts.length === 1);
            assert.deepEqual(await b.evaluate(() => window.alerts), [
              {
                title: 'Crux Garden',
                settings: { body: 'A visit request is waiting.', silent: true },
                closed: false,
              },
            ]);
            for (const p of [a, b]) {
              assert.equal(await p.evaluate(() => !!window.pc), false);
              assert.equal(await p.getByRole('log').count(), 0);
            }
            assert.ok(
              await button(b, 'Decline visit').evaluate(
                (el) => document.activeElement === el,
              ),
            );
            if (firstScreen) {
              await firstScreen.getByText('Incoming visit request').waitFor();
              await privateDetails(firstScreen);
              await press(firstScreen, 'Decline visit');
            } else await button(b, 'Decline visit').click();
            await a.getByText('Visit declined.').waitFor();
            if (declined && !declined.isClosed()) await declined.waitForEvent('close');
            await b.waitForFunction(() => window.alerts[0].closed);
            for (const p of [a, b])
              assert.equal(await p.evaluate(() => !!window.pc), false);
            await button(b, 'Allow one request').click();
            const screen = split ? undefined : await showTV();
            const caller = await askFromTV();
            if (screen) {
              await press(screen, 'Ask owner');
              await b
                .getByText('Someone on the TV wants to accept this visit.')
                .waitFor();
              await privateDetails(screen);
              for (const p of [a, b])
                assert.equal(await p.evaluate(() => !!window.pc), false);
            }
            await button(b, 'Accept visit').click();
            assert.deepEqual(
              await b.evaluate(() => [window.alerts.length, window.prompts]),
              [1, 1],
            );
            for (const p of [a, b])
              await button(p, 'Numbers match').waitFor({ timeout: 32000 });
            assert.equal(
              await a.locator('.visit-number').innerText(),
              await b.locator('.visit-number').innerText(),
            );
            for (const view of [screen, caller]) {
              if (!view) continue;
              await view.getByText('Compare numbers on the computer').waitFor();
              await privateDetails(view, await b.locator('.visit-number').innerText());
            }
            for (const p of [a, b]) await button(p, 'Numbers match').click();
            for (const view of [screen, caller])
              if (view) await view.getByText('Choose a call').waitFor();
            for (const p of [a, b]) {
              await button(
                p,
                screen ? 'Close TV window' : 'Video call',
              ).waitFor();
              assert.equal(
                await p.evaluate(() =>
                  window.pc.getSenders().some((s) => s.track),
                ),
                false,
              );
            }
            if (relay) for (const p of [a, b]) await checkRelay(p);
            await b
              .getByLabel('Visit message', { exact: true })
              .fill('Thank you for visiting');
            await button(b, 'Send').click();
            await a
              .getByRole('log')
              .getByText('Thank you for visiting')
              .waitFor();
            checkpoint('display');
            if (screen && caller) {
              for (const view of [screen, caller])
                await privateDetails(view, 'Thank you for visiting');
              await press(caller, 'Request video');
              await button(a, 'Start video on TV').waitFor();
              assert.equal(await screen.getByText('Incoming video call').count(), 0);
              await button(a, 'Start video on TV').click();
              await screen.getByText('Incoming video call').waitFor();
              await press(screen, 'Request audio only');
              await button(b, 'Answer with audio on TV').waitFor();
              for (const p of [a, b])
                assert.equal(
                  await p.evaluate(() =>
                    window.pc.getSenders().some((s) => s.track),
                  ),
                  false,
                );
              await button(b, 'Answer with audio on TV').click();
              await caller.getByText(/Audio call · Mic on/).waitFor();
              await screen.getByText(/Audio call · Mic on/).waitFor();
              await press(screen, 'Mute');
              await screen.getByText(/Audio call · Muted/).waitFor();
              const observations = {
                windowsWithSession: Number(
                  await screen.evaluate(
                    () => !!(window.opener || sessionStorage.getItem('home')),
                  ),
                ),
                alerts: await b.evaluate(() => window.alerts.length),
                tracks: await b.evaluate(() =>
                  window.pc
                    .getSenders()
                    .flatMap(({ track }) =>
                      track ? [[track.kind, track.enabled]] : [],
                    ),
                ),
              };
              assert.deepEqual(observations.tracks, [['audio', false]]);
              await press(screen, 'End call');
              if (!caller.isClosed()) await caller.waitForEvent('close');
              for (const p of [a, b]) await button(p, 'Audio call').waitFor();
              // Grant the native app control of just one live call. Keep
              // capture and unmute in the personal browser.
              if (!relay) {
                const { offers, home } = native.get(a);
                assert.deepEqual(offers, []);
                const tv = await require('./visit-lan.test.cjs').sharedTV(t);
                await a.getByText('Call from Home', {exact:true}).click();
                const ask = await linkTV(a,tv,'chooseCall');
                assert.equal(await ask('requestVideo'), 'reviewVideo');
                await button(a, 'Start video call').waitFor();
                assert.equal(await button(b, 'Answer with video').count(),0);
                const keep = a.getByLabel('Keep this TV linked for this call');
                assert.equal(await keep.isChecked(), false);
                await keep.check();
                await button(a, 'Start video call').click();
                await button(a, 'Disconnect TV').waitFor();
                linkedStages.push(await ask('poll'));
                assert.equal(linkedStages.at(-1), 'waitingControls');
                await button(b, 'Answer with video').waitFor();
                assert.equal(await a.getByText('Home app controls').count(), 0);
                await button(b, 'Answer with video').click();
                await a.getByText('Video call connected').waitFor();
                await button(a,'Allow linked TV controls').waitFor();
                assert.equal(await ask('poll'), 'waitingControls');
                assert.equal(tv.status.length,0);
                await button(a,'Allow linked TV controls').click();
                await a.getByText('Home app controls on', { exact: true }).waitFor();
                const linked = ask;
                linkedStages.push(await linked('poll'));
                assert.equal(linkedStages.at(-1), 'liveVideo');
                assert.equal(await linked('mute'),'mutingVideo');
                await button(a,'Unmute').waitFor();
                assert.equal(await button(a,'Play call on TV').count(),0);
                linked.watch();
                await button(a,'Play call on TV').waitFor();
                assert.equal(tv.status.length,0);
                await button(a,'Play call on TV').click();
                const localSound = a.locator('.call-picture [aria-label="Other Garden"]');
                const counts={audio:0,video:0};
                for(let pass=0;pass<40;pass++){
                  await new Promise(r=>setTimeout(r,100));
                  for(const msg of tv.status.splice(0)){
                    assert.equal(msg.state,'media');
                    if(msg.audio){
                      const bytes=Buffer.from(msg.audio,'base64');
                      assert.equal(bytes.length,2400);
                      if (bytes.some(byte=>byte)) ++counts.audio;
                    } else if(msg.video) {
                      const bytes=Buffer.from(msg.video,'base64');
                      assert.ok(bytes.length>12 && bytes.length<=49152);
                      assert.equal(bytes.readUInt16BE(),0xffd8);
                      assert.equal(bytes.readUInt16BE(bytes.length-2),0xffd9);
                      ++counts.video;
                    } else assert.equal(msg.clear,true);
                  }
                  if(counts.audio>=4 && counts.video>=2) break;
                }
                assert.ok(counts.audio>=4 && counts.video>=2,JSON.stringify(counts));
                assert.equal(await localSound.evaluate(el=>el.muted),true);
                observations.tvPlayback=Object.keys(counts).filter(kind=>counts[kind]>0);
                assert.equal(await linked('poll'),'mutedVideo');
                // The OS service and the private browser derive separate
                // comparison digits for microphone permission. Until the
                // owner agrees the sender still has the muted computer mic.
                const input=()=>a.evaluate(()=>{
                  const audio=window.pc.getSenders().find(s=>s.track?.kind==='audio');
                  return [audio.track.id,audio.track.enabled];
                });
                const [original,enabled]=await input();
                assert.equal(enabled,false);
                assert.equal(await button(a,'Allow TV mic once').count(),0);
                linked.input('requestMic');
                await button(a,'Allow TV mic once').waitFor();
                assert.deepEqual(await input(),[original,false]);
                await button(a,'Allow TV mic once').click();
                const digits=a.locator('strong').filter({hasText:/^[0-9]{8}$/});
                await digits.waitFor();
                const check=tv.status.find(m=>m.state==='compareMic');
                assert.ok(check);
                assert.equal(check.code,await digits.innerText());
                tv.status.splice(0);
                assert.notEqual((await input())[0],original);
                assert.equal(await a.getByText('TV microphone live.',{exact:false}).count(),0);
                // Capture the simulated sender's first non-silent block.
                await a.evaluate(()=>{
                  const track=window.pc.getSenders().find(s=>s.track?.kind==='audio').track;
                  const reader=new MediaStreamTrackProcessor({track}).readable.getReader();
                  window.voiceHeard=false;
                  void (async()=>{
                    for(let i=0;i<150;i++){
                      const {done,value}=await reader.read();
                      if(done)break;
                      const channel=new Float32Array(value.numberOfFrames);
                      value.copyTo(channel,{planeIndex:0,format:'f32-planar'});
                      value.close();
                      if(channel.some(sample=>Math.abs(sample)>0.02)){
                        window.voiceHeard=true;
                        break;
                      }
                    }
                    void reader.cancel();
                  })().catch(()=>{});
                });
                // Observe the receiver too. These test bytes never touch
                // either machine's physical audio devices.
                const energy=()=>b.evaluate(async()=>{
                  const stats=await window.pc.getStats();
                  return [...stats.values()].find(stat=>stat.type==='inbound-rtp'&&stat.kind==='audio')?.totalAudioEnergy;
                });
                const prior=await energy();
                assert.equal(typeof prior,'number');
                const sample=Buffer.alloc(2400,32).toString('base64');
                // Keep sending synthetic mic frames while checking playback and
                // focus. A short burst can trip the real 1.5 s silence watchdog
                // while the remote browser is still collecting audio stats.
                micTiming={page:a,gap:0};
                const micFeed=setInterval(()=>linked.input('voice',sample),50);
                try {
                  // Check the live indicator as the mic starts, then again
                  // after the receiver reports audio. Distinguish a dropped
                  // link from a missing indicator without logging call data.
                  const panel=a.locator('.peer-call');
                  const live=panel.getByText('TV microphone live.',{exact:true});
                  const lost=panel.getByText('Home controls disconnected. Your call continues here.',{exact:true});
                  async function requireLiveMic() {
                    const status=await live.or(lost).filter({visible:true}).innerText();
                    if (status.trim()!=='TV microphone live.') {
                      checkpoint('tv-mic-disconnected');
                      assert.fail('TV mic link dropped during playback');
                    }
                  }
                  await requireLiveMic();
                  checkpoint('tv-mic-started');
                  await a.waitForFunction(()=>window.voiceHeard);
                  for(let n=0;n<12 && (await energy())<=prior;n++)
                    await new Promise(resolve=>setTimeout(resolve,50));
                  assert.ok((await energy())>prior,'Missing TV sound at the second Garden');
                  await requireLiveMic();
                  checkpoint('tv-mic');
                  observations.tvMicrophone=true;
                  const stopMic=a.locator('.peer-call[data-focused]')
                    .getByRole('button',{name:'Stop TV mic',exact:true});
                  await panel.getByRole('button',{name:'Focus call',exact:true}).click();
                  try {
                    // Inspect one focused layout. Serial whole-page queries on
                    // a live video call can stall the renderer feeding the mic.
                    // Never click a replacement computer microphone control.
                    const focusedStop=stopMic.and(a.locator(':focus'));
                    const layout=await focusedStop.evaluate((target)=>{
                      const root=target.closest('.peer-call');
                      const visible=(selector,text)=>[...root.querySelectorAll(selector)].some(el=>
                        el.textContent.trim()===text && el.checkVisibility({visibilityProperty:true}) &&
                        el.getBoundingClientRect().height>0);
                      return {
                        show:visible('button','Show visit'),
                        playing:visible('.call-state span','Playing on TV'),
                        live:visible('[role="status"]','TV microphone live.'),
                        picture:root.querySelector('.call-picture').getBoundingClientRect().height,
                      };
                    });
                    assert.ok(layout.show && layout.playing && layout.live,'Missing focused TV controls or live status');
                    assert.ok(layout.picture > a.viewportSize().height / 2,
                      'The live mic notice must leave room for the video');
                    checkpoint('tv-mic-focused');
                    await focusedStop.click();
                  } catch (error) {
                    // The disconnect notice lives under hidden details in
                    // focus mode. Check the sender without logging its ID.
                    if ((await input())[0]===original) checkpoint('tv-mic-disconnected');
                    else if (await stopMic.isVisible()) checkpoint('tv-mic-control');
                    throw error;
                  }
                } catch (error) {
                  // Never forward Playwright logs, which can contain page text.
                  const stage=/intercepts pointer events/.test(error.message) ? 'covered'
                    : /element is not stable/.test(error.message) ? 'moving'
                    : /performing click action/.test(error.message) ? 'click'
                    : 'waiting';
                  t.diagnostic('TV_AUDIO ' + stage + ' ' + Math.round(micTiming.gap));
                  throw error;
                } finally {
                  micTiming=undefined;
                  clearInterval(micFeed);
                }
                await tv.closed();
                await a.getByText('Playing on TV',{exact:true}).waitFor({state:'detached'});
                await button(a,'Show visit').click();
                assert.deepEqual(await input(),[original,false]);
                assert.equal(await localSound.evaluate(el=>el.muted),false);
                assert.equal(tv.status.length,0);
                // A new approved TV asks for video alone. Its first picture
                // must cross WebRTC while the original mic stays muted.
                const videoRemote=await linkTV(a,tv,'mutedVideo');
                videoRemote.watch();
                await button(a,'Play call on TV').click();
                await a.waitForFunction(()=>document.querySelector('.call-picture [aria-label="Other Garden"]')?.muted);
                const videoInput=()=>a.evaluate(()=>{
                  const t=window.pc.getSenders().find(s=>s.track?.kind==='video').track;
                  return [t.id,t.enabled];
                });
                const [originalCamera,on]=await videoInput();
                assert.equal(on,true);
                assert.equal(await button(a,'Allow TV camera once').count(),0);
                videoRemote.input('requestCamera');
                await button(a,'Allow TV camera once').waitFor();
                assert.deepEqual(await videoInput(),[originalCamera,true]);
                await button(a,'Allow TV camera once').click();
                await digits.waitFor();
                const cameraCheck=tv.status.find(m=>m.state==='compareCamera');
                assert.ok(cameraCheck);
                assert.equal(cameraCheck.code,await digits.innerText());
                tv.status.splice(0);
                assert.notEqual((await videoInput())[0],originalCamera);
                assert.equal(await a.getByText('TV camera live.',{exact:true}).count(),0);
                assert.deepEqual(await input(),[original,false]);
                const jpeg=await a.evaluate(()=>{
                  const c=document.createElement('canvas');
                  c.width=320;c.height=180;
                  const ctx=c.getContext('2d');
                  ctx.fillStyle='#f209be';
                  ctx.fillRect(0,0,320,180);
                  return c.toDataURL('image/jpeg').split(',')[1];
                });
                const received=()=>b.evaluate(()=>{
                  const v=document.querySelector('.call-picture [aria-label="Other Garden"]');
                  if(!v?.videoWidth)return false;
                  const ctx=document.createElement('canvas').getContext('2d');
                  ctx.drawImage(v,0,0,2,2);
                  const [r,g,b]=ctx.getImageData(0,0,1,1).data;
                  return r>210 && g<35 && b>155 && b<225;
                });
                assert.equal(await received(),false);
                for(let n=0;n<40;n++){
                  videoRemote.input('camera',jpeg);
                  await new Promise(resolve=>setTimeout(resolve,100));
                  if(await received())break;
                }
                assert.ok(await received(),'Missing TV picture at the second Garden');
                await a.getByText('TV camera live.',{exact:true}).waitFor();
                await button(a,'Stop TV camera').click();
                await tv.closed();
                await button(a,'Resume video').waitFor();
                assert.deepEqual(await videoInput(),[originalCamera,false]);
                assert.deepEqual(await input(),[original,false]);
                await button(a,'Resume video').click();
                await button(a,'Pause video').waitFor();
                checkpoint('tv-camera');
                observations.tvCamera=true;
                await button(a,'Unmute').click();
                await button(a,'Mute').waitFor();
                assert.deepEqual(offers, []);
                const enable = async (stage) => {
                  await button(a, 'Allow Home controls').click();
                  await a.getByText('Open Apps → Visit family in Home. Your call stays here.').waitFor();
                  const packet = offers.shift();
                  assert.deepEqual(packet, { key: packet.key, offer: true, stage });
                  return action => home.control({ key: packet.key, action })?.stage;
                };
                const checkStage = async (remote, stage) => {
                  for (let i = 0; i < 60; i++) {
                    if (remote('poll') === stage) return;
                    await new Promise(resolve => setTimeout(resolve, 50));
                  }
                  assert.equal(remote('poll'), stage);
                };
                const first = await enable('liveVideo');
                assert.equal(first('unmute'), undefined);
                assert.equal(first('mute'), 'mutingVideo');
                await button(a, 'Unmute').waitFor();
                await checkStage(first, 'mutedVideo');
                assert.deepEqual(await a.evaluate(() => window.pc.getSenders()
                  .flatMap(s => s.track ? [[s.track.kind, s.track.enabled]] : []).sort()),
                  [['audio', false], ['video', true]]);
                await button(a, 'Disconnect Home controls').click();
                await checkStage(first, 'closed');
                assert.equal(offers.shift()?.stage, 'closed');
                const second = await enable('mutedVideo');
                assert.equal(first('end'), 'closed');
                assert.equal(second('audio'), 'switching');
                await checkStage(second, 'muted');
                for (const page of [a, b]) {
                  await page.getByText('Audio call connected').waitFor();
                  await page.waitForFunction(() =>
                    !window.pc.getSenders().some(s => s.track?.kind === 'video'));
                }
                observations.homeAudio = await a.evaluate(() =>
                  window.pc.getSenders().flatMap(({ track }) =>
                    track ? [[track.kind, track.enabled]] : [],
                  ),
                );
                assert.deepEqual(observations.homeAudio, [['audio', false]]);
                await button(a, 'Unmute').click();
                await checkStage(second, 'live');
                assert.equal(second('leave'), 'closed');
                await a.getByText('Home controls disconnected. Your call continues here.').waitFor();
                await button(b, 'End call').waitFor();
                // A new audio-only grant must start silent on the TV.
                // Leaving from that screen must return sound to the owner.
                const voiceRemote=await linkTV(a,tv,'live');
                voiceRemote.watch();
                await button(a,'Play call on TV').waitFor();
                assert.equal(tv.status.length,0);
                await button(a,'Play call on TV').click();
                await a.waitForFunction(()=>document.querySelector('.call-picture audio')?.muted);
                await new Promise(resolve=>setTimeout(resolve,350));
                const samples=tv.status.splice(0);
                assert.ok(samples.length>1);
                assert.ok(samples.every(p=>p.audio && !p.video));
                observations.tvAudioOnly=samples.every(p=>p.audio && !p.video);
                // Drop the TV while approving an audio-only handoff from
                // a live mic. Releasing a held press must never unmute it.
                assert.deepEqual(await input(),[original,true]);
                voiceRemote.input('requestMic');
                await button(a,'Allow TV mic once').click();
                await digits.waitFor();
                await button(a,'Stop TV mic').hover();
                await a.mouse.down();
                assert.equal(await voiceRemote('leave'),'closed');
                await a.getByText('Home controls disconnected. Your call continues here.').waitFor();
                await a.waitForFunction(()=>document.querySelector('.call-picture audio')?.muted===false);
                await button(b,'End call').waitFor();
                await button(a,'Unmute').waitFor();
                await a.mouse.up();
                assert.deepEqual(await input(),[original,false]);
                await button(a,'Unmute').click();
                const last = await enable('live');
                assert.equal(last('end'), 'ending');
                for (const page of [a, b]) {
                  await button(page, 'Audio call').waitFor();
                  await page.waitForFunction(() => !window.pc.getSenders().some(s => s.track));
                  await page.getByLabel('Visit message', { exact: true }).waitFor();
                }
                await checkStage(last, 'closed');
                assert.equal(offers.shift()?.stage, 'closed');

                // Drop the live data channel during playback. A return may
                // preselect the saved contact, never ring, capture or relink.
                const playbackTV = await require('./visit-lan.test.cjs').sharedTV(t);
                await button(a, 'Audio call').click();
                await button(b, 'Accept').click();
                await a.getByText('Home app controls', { exact: true }).click();
                const playback = await linkTV(a, playbackTV, 'live');
                playback.watch();
                await button(a, 'Play call on TV').click();
                await a.waitForFunction(() => document.querySelector('.call-picture audio')?.muted);
                const videoBytes = 17 * 1024 * 1024 + 91;
                const offerVideo = async () => {
                  await a.getByLabel('Send file', { exact: true }).evaluate((input, n) => {
                    const data = new Uint8Array(n);
                    for (let i = 0; i < n; i++) data[i] = i % 251;
                    const files = new DataTransfer();
                    files.items.add(new File([data], 'visit.mov'));
                    input.files = files.files;
                    input.dispatchEvent(new Event('change', { bubbles: true }));
                  }, videoBytes);
                  await b.getByText('Keep progress if disconnected', { exact: true }).click();
                };
                // Drop the visit mid-transfer, then hold the disk commit open.
                await b.evaluate(async () => {
                  const root = await navigator.storage.getDirectory();
                  window.partial = await root.getFileHandle('visit.mov', { create: true });
                  window.showSaveFilePicker = async () => partial;
                  window.showOpenFilePicker = async () => [partial];
                  const send = RTCDataChannel.prototype.send;
                  RTCDataChannel.prototype.send = function (data) {
                    if (typeof data === 'string' && data.startsWith('{"type":"written"')) {
                      window.wroteBatch = true;
                      return;
                    }
                    return send.call(this, data);
                  };
                  const close = FileSystemWritableFileStream.prototype.close;
                  FileSystemWritableFileStream.prototype.close = async function () {
                    FileSystemWritableFileStream.prototype.close = close;
                    RTCDataChannel.prototype.send = send;
                    await new Promise(done => window.finishPartial = done);
                    return close.call(this);
                  };
                });
                await offerVideo();
                await button(b, 'Save with recovery').click();
                await b.waitForFunction(() => window.wroteBatch);
                await b.getByLabel('Visit message', { exact: true }).fill('Old draft');
                await b.evaluate(() => window.pc.dropVisit());
                const review = p => button(p, 'Review a new visit');
                await playbackTV.closed();
                await b.getByLabel('Unsent draft').waitFor();
                await b.waitForFunction(() => !!window.finishPartial);
                await b.getByText(/Saving progress…/).waitFor();
                assert.equal(await review(b).count(), 0);
                assert.equal(await button(b, 'Start over').count(), 0);
                await b.evaluate(() => window.finishPartial());
                await b.getByText(/Ask for the same file again/).waitFor();
                const partialSize = () => b.evaluate(async () => (await partial.getFile()).size);
                const prefix = await partialSize();
                assert.ok(prefix > 0 && prefix < videoBytes && prefix % 262144 === 0);
                const beforeReview = requests;
                for (const page of [a,b]) {
                  await review(page).waitFor({timeout:5000});
                  await page.waitForFunction(() => window.pc.signalingState === 'closed' &&
                    window.pc.getSenders().every(s => !s.track || s.track.readyState === 'ended'));
                  await review(page).click();
                  await button(page, 'Meet now').waitFor();
                  assert.equal(await page.getByPlaceholder('Paste invitation').inputValue(), '');
                  assert.equal(await page.getByLabel('Unsent draft').count(), 0);
                  assert.equal(await button(page, 'Allow linked TV controls').count(), 0);
                  assert.equal(await page.evaluate(() => window.pc.signalingState), 'closed');
                }
                assert.equal(requests, beforeReview);
                assert.deepEqual(playbackTV.remote, []);
                assert.deepEqual(playbackTV.status, []);
                const allow='Allow linked TV call request';
                checkpoint('return-tv');
                async function linkForComparison() {
                  // Return for a fresh signed visit, with two new TV grants.
                  const callerTV=await require('./visit-lan.test.cjs').sharedTV(t);
                  const otherTV=await require('./visit-lan.test.cjs').sharedTV(t);
                  await a.getByText('Use another screen',{exact:true}).click();
                  await button(b,'Allow one request').click();
                  await b.getByText('Visit on a TV',{exact:true}).click();
                  for(const page of [a,b]){
                    const keep=page.getByLabel('Keep TV linked for this visit');
                    assert.equal(await keep.isChecked(),false);
                    await keep.check();
                  }
                  const ring=await linkTV(a,callerTV,'prepared');
                  const answer=await linkTV(b,otherTV,'waiting');
                  assert.equal(await ring('ring'),'asking');
                  await button(b,'Accept visit').waitFor();
                  assert.equal(await answer('poll'),'request');
                  assert.equal(await answer('ask'),'review');
                  await b.getByText('Someone on the TV wants to accept this visit.').waitFor();
                  await button(b,'Accept visit').click();
                  for (const [page,remote] of [[a,ring],[b,answer]]){
                    await button(page,'Numbers match').waitFor({timeout:32000});
                    assert.equal(await button(page,allow).count(),0);
                    assert.equal(await remote('poll'),'waitingCall');
                  }
                  assert.equal(await a.locator('.visit-number').innerText(),await b.locator('.visit-number').innerText());
                  return { ring, answer, callerTV, otherTV };
                }
                // A failure while both TVs are waiting must retire both grants.
                // Neither household has approved a call or access to a device.
                const failed = await linkForComparison();
                await a.evaluate(() => {
                  Object.defineProperty(window.pc, 'connectionState', { value: 'failed' });
                  window.pc.dispatchEvent(new Event('connectionstatechange'));
                });
                await Promise.all([failed.callerTV.closed(), failed.otherTV.closed()]);
                const count = requests;
                for (const page of [a,b]) {
                  await review(page).click();
                  await button(page,'Meet now').waitFor();
                  assert.equal(await page.locator('.visit-number').count(), 0);
                  assert.equal(await button(page, allow).count(), 0);
                  assert.equal(await page.evaluate(() => window.pc.signalingState), 'closed');
                }
                assert.equal(requests, count);
                const { ring, answer, callerTV, otherTV } = await linkForComparison();
                for (const page of [a,b]) await button(page,'Numbers match').click();
                for (const page of [a,b]){
                  await button(page,allow).waitFor();
                  assert.equal(await page.getByLabel('Visit message', {exact:true}).inputValue(), '');
                  assert.equal(await page.evaluate(()=>window.pc.getSenders().some(s=>s.track)),false);
                }
                linkedStages.push(await ring('poll'),await answer('poll'));
                assert.deepEqual(linkedStages.slice(-2),['waitingCall','waitingCall']);
                await button(b,'Disconnect TV').click();
                await otherTV.closed();
                await button(a,allow).click();
                await button(a,'Cancel request').waitFor();
                for(let i=0;i<40;i++){
                  const stage=await ring('poll');
                  if(stage==='chooseCall')break;
                  assert.equal(stage,'waitingCall');
                  await new Promise(r=>setTimeout(r,50));
                }
                linkedStages.push(await ring('poll'));
                assert.equal(linkedStages.at(-1),'chooseCall');
                assert.equal(await ring('requestAudio'),'reviewAudio');
                await button(a,'Start audio call').waitFor();
                const stay=a.getByLabel('Keep this TV linked for this call');
                assert.equal(await stay.isChecked(),false);
                assert.equal(await button(b,'Accept').count(),0);
                await stay.check();
                await button(a,'Start audio call').click();
                await button(b,'Accept').waitFor();
                assert.equal(await ring('poll'),'waitingControls');
                await button(b,'Accept').click();
                await button(a,'Allow linked TV controls').waitFor();
                assert.equal(await ring('poll'),'waitingControls');
                await button(a,'Allow linked TV controls').click();
                await a.getByText('Home app controls on',{exact:true}).waitFor();
                linkedStages.push(await ring('poll'));
                assert.equal(linkedStages.at(-1),'live');
                assert.equal(callerTV.status.length,0);
                assert.equal(await ring('mute'),'muting');
                await button(a,'Unmute').waitFor();
                for(let i=0;i<40;i++){
                  const state=await ring('poll');
                  if(state==='muted')break;
                  assert.equal(state,'muting');
                  await new Promise(r=>setTimeout(r,50));
                }
                assert.equal(await ring('poll'),'muted');
                assert.equal(await ring('leave'),'closed');
                await a.getByText('Home controls disconnected. Your call continues here.').waitFor();
                // Chromium can complete detachment after rendering the idle UI.
                await a.evaluate(() => {
                  for (const sender of window.pc.getSenders()) {
                    const replace = sender.replaceTrack.bind(sender);
                    sender.replaceTrack = async (track) => {
                      if (!track) await new Promise((done) => setTimeout(done, 350));
                      return replace(track);
                    };
                  }
                });
                await button(b,'End call').click();
                for(const page of [a,b]){
                  await button(page,'Audio call').waitFor();
                  await page.getByLabel('Visit message',{exact:true}).waitFor();
                  await releasedSenders(page);
                }
                assert.equal(await partialSize(), prefix);
                await offerVideo();
                assert.equal(await partialSize(), prefix);
                await button(b, 'Continue from disk').click();
                await a.getByText('File delivered.', { exact: true }).waitFor({timeout:35000});
                assert.ok(await b.evaluate(async n => {
                  const saved = await partial.getFile();
                  if (saved.size !== n) return false;
                  return new Uint8Array(await saved.arrayBuffer()).every((v, i) => v === i % 251);
                }, videoBytes));
                observations.resumedFile = true;
                // A contact forgotten in a second window cannot be reused.
                const other = homes[1].home;
                const [forgotten] = (await other.api({op:'list'})).items;
                await other.api({op:'forget', id:forgotten.id});
                await a.evaluate(() => window.pc.dropVisit());
                await review(b).click();
                await b.getByText(/Check Saved contacts before visiting again/).waitFor();
                assert.equal(await button(b,'Meet now').count(),0);
                await button(a,'Start over').click();
              }
              t.diagnostic(
                'VISIT_SCREEN ' +
                  JSON.stringify({
                    ...observations,
                    linkedStages,
                    closed: screen.isClosed(),
                  }),
              );
            }
            await button(a, relay ? 'Leave visit' : 'Close').click();
          }
          await a.getByRole('button', { name: 'Visit', exact: true }).click();
          await button(a, 'Saved contacts').click();
          a.once('dialog', (d) => d.accept());
          await button(a, 'Forget ' + labels[0]).click();
          await a.getByText(/To add a contact/).waitFor();
          assert.deepEqual((await homes[0].home.api({ op: 'list' })).items, []);
        }
      }
      for (const { p, home } of homes) {
        await closeVisitPage(p);
        await home.close();
      }
    }
    assert.deepEqual(errors, []);
  },
);

test(
  'closing a visit drains an in-flight split-network owner response',
  { timeout: 15000 },
  async (t) => {
    const http = require('node:http');
    const pending = Promise.withResolvers();
    const server = http.createServer((req, res) => {
      if (req.url === '/pending') pending.resolve(res);
      else res.end('fixture');
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => {
      server.closeAllConnections();
      server.close();
    });
    const origin = 'http://127.0.0.1:' + server.address().port;
    const browser = await visitBrowser(t);
    t.after(() => browser.close());
    const page = await browser.newPage();
    const errors = [];
    await limitRequests(page, origin, true, errors);
    await page.goto(origin);
    await page.evaluate(() => {
      void fetch('/pending').catch(() => {});
    });
    const response = await pending.promise;
    const closing = closeVisitBrowser(browser);
    await new Promise((resolve) => setTimeout(resolve, 150));
    const open = !page.isClosed();
    response.end('complete');
    await closing;
    assert.ok(open);
    assert.deepEqual(errors, []);
  },
);

test(
  'a meeting point only exchanges two opposite sides and forgets cancelled or expired waits',
  { timeout: 10000 },
  async (t) => {
    const { origin, token, server } = await family(t, 450);
    const send = (side, data, options = {}) =>
      fetch(origin + '/v1/meet', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + token,
        },
        body: JSON.stringify({ room: 'a'.repeat(64), side, data }),
        ...options,
      });
    assert.equal(
      (await send(0, 'x', { headers: { 'Content-Type': 'application/json' } }))
        .status,
      403,
    );
    assert.equal(
      (
        await send(0, 'x', {
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer ' + token,
            Origin: origin,
          },
        })
      ).status,
      403,
    );
    assert.equal((await send(2, 'x')).status, 400);
    assert.equal((await send(0, 'x'.repeat(66001))).status, 413);
    const seen = () =>
      new Promise((resolve) =>
        server.once('request', (req, res) => resolve(res)),
      );
    const controller = new AbortController();
    const request = seen();
    const pending = send(0, 'old', { signal: controller.signal }).catch(
      (e) => e.name,
    );
    const response = await request;
    const closed = new Promise((done) => response.once('close', done));
    controller.abort();
    await closed;
    assert.equal(await pending, 'AbortError');
    assert.equal((await send(1, 'expired')).status, 408);
    const fresh = seen();
    const one = send(0, 'first');
    await fresh;
    assert.equal((await send(0, 'replacement')).status, 409);
    const two = await send(1, 'second');
    assert.equal(two.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await two.json(), { data: 'first' });
    assert.deepEqual(await (await one).json(), { data: 'second' });
  },
);

test(
  'a meeting is private, optional, and forgetting a contact aborts a pending exchange',
  { timeout: 15000 },
  async (t) => {
    const { origin, token, server, meetingFile } = await family(t);
    const start = setup(t);
    let count = 0;
    server.on('request', () => count++);
    fs.writeFileSync(
      meetingFile,
      JSON.stringify({ origin: 'http://example.invalid', token }),
    );
    const bad = await start('untrusted', { meetingFile });
    const list = { op: 'list' };
    const x = await bad.api({ op: 'offer', name: 'One' });
    const y = await bad.api({ op: 'offer', name: 'Two' });
    await bad.api({ op: 'save', id: x.id, card: y.card });
    assert.equal((await bad.api(list)).meeting, undefined);
    const ready = {
      op: 'exchange',
      phase: 'ready',
      attempt: '',
      id: x.id,
      data: 'a'.repeat(32),
    };
    assert.equal((await bad.request(ready)).status, 400);
    await bad.close();
    fs.writeFileSync(meetingFile, JSON.stringify({ origin, token }));
    for (const mode of ['demo', 'device']) {
      const blocked = await start(mode, { meetingFile, [mode]: true });
      assert.equal((await blocked.request(ready)).status, 403);
      assert.equal(
        (await blocked.request({ op: 'ring', id: x.id, action: 'wait' }))
          .status,
        403,
      );
    }
    const a = await start('untrusted', { meetingFile });
    assert.deepEqual(await a.api(list), {
      items: [{ id: x.id, name: 'One' }],
      meeting: origin,
    });
    assert.equal((await a.request(ready, 'wrong')).status, 401);
    assert.equal((await a.request({ ...ready, origin })).status, 400);
    assert.equal(
      (await a.request({ ...ready, data: 'not-valid' })).status,
      400,
    );
    assert.equal(count, 0);
    const received = new Promise((resolve) =>
      server.once('request', (req, res) => resolve(res)),
    );
    const pending = a.request(ready);
    const response = await received;
    const closed = new Promise((done) => response.once('close', done));
    assert.equal((await a.request(ready)).status, 409);
    await a.api({ op: 'forget', id: x.id });
    assert.equal((await pending).status, 502);
    await closed;
    assert.equal((await a.request(ready)).status, 404);
    assert.equal(count, 1);
  },
);

test(
  'meeting settings stay with one contact and a stale screen cannot send or remove',
  { timeout: 15000 },
  async (t) => {
    const { origin, token, server, meetingFile } = await family(t);
    const start = setup(t);
    const a = await start('a');
    const one = await a.api({ op: 'offer', name: 'One' });
    const other = await a.api({ op: 'offer', name: 'Two' });
    const { id } = one;
    await a.api({ op: 'save', id, card: other.card });
    await a.api({ op: 'save', id: other.id, card: one.card });
    const attach = { op: 'attachMeeting', id, origin, token };
    const list = { op: 'list' };
    let requests = 0;
    server.on('request', () => requests++);
    assert.equal((await a.request(attach, 'wrong')).status, 401);
    for (const bad of [
      'https://bad.invalid/',
      'https://name@bad.invalid',
      'http://bad.invalid',
      'file:///x',
      null,
    ])
      assert.equal((await a.request({ ...attach, origin: bad })).status, 400);
    assert.equal((await a.request({ ...attach, token: 'bad' })).status, 400);
    const config = await a.api(attach);
    assert.deepEqual(Object.keys(config).sort(), ['meeting', 'setup']);
    assert.equal(config.meeting, origin);
    assert.match(config.setup, /^[0-9a-f]{32}$/);
    const file = join(a.dir, 'visit-contacts', id + '.meeting');
    if (process.platform !== 'win32')
      assert.equal(fs.statSync(file).mode & 0o077, 0);
    assert.equal((await a.request(attach)).status, 409);
    await a.close();
    const b = await start('a');
    const items = (await b.api(list)).items;
    assert.deepEqual(
      items.find((x) => x.id === id),
      { id, name: 'One', ...config },
    );
    assert.deepEqual(
      items.find((x) => x.id === other.id),
      { id: other.id, name: 'Two' },
    );
    const ready = {
      op: 'exchange',
      id,
      phase: 'ready',
      data: '1'.repeat(32),
      attempt: '',
    };
    assert.equal((await b.request(ready)).status, 409);
    const stale = { ...ready, setup: config.setup };
    const remove = { op: 'removeMeeting', id, setup: config.setup };
    assert.equal((await b.request({ ...stale, id: other.id })).status, 409);
    assert.equal(requests, 0);
    const seen = new Promise((resolve) =>
      server.once('request', (req, res) => resolve(res)),
    );
    const wait = b.request(stale);
    const res = await seen;
    const ended = new Promise((resolve) => res.once('close', resolve));
    await b.api(remove);
    assert.equal((await wait).status, 502);
    await ended;
    assert.ok(!fs.existsSync(file));
    const fresh = await b.api(attach);
    assert.notEqual(fresh.setup, config.setup);
    for (const action of ['ask', 'wait'])
      assert.equal(
        (await b.request({ op: 'ring', id, action, setup: config.setup }))
          .status,
        409,
      );
    assert.equal((await b.request(remove)).status, 409);
    assert.equal((await b.request(stale)).status, 409);
    await b.close();
    const c = await start('a', { meetingFile });
    assert.equal(
      (await c.request({ ...stale, setup: fresh.setup })).status,
      409,
    );
    assert.equal((await c.request({ ...attach, id: other.id })).status, 409);
    await c.api({ op: 'forget', id });
    assert.ok(!fs.existsSync(file));
    assert.equal(requests, 1);
  },
);

test('the operator can issue a private server file once and serve without revealing its key', async (t) => {
  const { configureMeeting } = require('./visit-meeting.cjs');
  const dir = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'operator-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'family.json');
  const run = () =>
    require('node:child_process').spawnSync(
      process.execPath,
      [
        require.resolve('./visit-meeting.cjs'),
        '--create',
        file,
        'https://family.invalid',
      ],
      { encoding: 'utf8' },
    );
  assert.throws(() => configureMeeting(['--create', file, 'http://127.0.0.1']));
  assert.ok(!fs.existsSync(file));
  const created = run();
  assert.equal(created.status, 0);
  const { origin, token } = JSON.parse(fs.readFileSync(file));
  assert.equal(origin, 'https://family.invalid');
  assert.ok(/^[0-9a-f]{64}$/.test(token));
  const duplicate = run();
  assert.equal(duplicate.status, 1);
  for (const proc of [created, duplicate])
    assert.ok(!(proc.stdout + proc.stderr).includes(token));
  const server = configureMeeting(['--serve', file]);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const send = (side) =>
    fetch('http://127.0.0.1:' + server.address().port + '/v1/meet', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + token,
      },
      body: JSON.stringify({ room: 'a'.repeat(64), side, data: String(side) }),
    }).then((r) => r.json());
  assert.deepEqual(await Promise.all([send(0), send(1)]), [
    { data: '1' },
    { data: '0' },
  ]);
  if (process.platform !== 'win32') {
    fs.chmodSync(file, 0o644);
    assert.throws(() => configureMeeting(['--serve', file]));
    fs.chmodSync(file, 0o600);
    fs.chmodSync(dir, 0o755);
    assert.throws(() => configureMeeting(['--serve', file]));
  }
});

test(
  'outgoing TV links are single-purpose and stop on loss of the screen',
  { timeout: 25000 },
  async (t) => {
    const { meetingFile, server } = await family(t, 20000);
    const start = setup(t);
    const a = await start('caller', { meetingFile });
    const b = await start('recipient', { meetingFile });
    const x = await a.api({ op: 'offer', name: 'Fern' });
    const y = await b.api({ op: 'offer', name: 'Elm' });
    await a.api({ op: 'save', id: x.id, card: y.card });
    const origin = new URL(a.url).origin;
    const control = (action, key) =>
      fetch(origin + '/visit-control/' + action, {
        method: 'POST',
        headers: { Authorization: 'Display ' + key, Origin: origin },
      });
    let posts = 0;
    server.on('request', () => posts++);
    for (const end of ['stop', 'leave', 'silent']) {
      const waitId = require('node:crypto').randomBytes(16).toString('hex');
      const owner = (action) => ({ op: 'display', action, waitId });
      const held = a.request({ op: 'ring', action: 'ask', id: x.id, waitId });
      let response;
      for (let i = 0; i < 20; i++) {
        response = await a.request(owner('link'));
        if (response.status !== 410) break;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      assert.equal(response.status, 200);
      const { link } = await response.json();
      const { ticket } = await (await control('claim', link)).json();
      assert.equal((await control('claim', link)).status, 403);
      for (const op of ['ask', 'accept', 'decline'])
        assert.equal((await control(op, ticket)).status, 403);
      assert.deepEqual(await (await control('poll', ticket)).json(), {
        stage: 'prepared',
      });
      if (end === 'stop') {
        await a.api(owner('stop'));
        assert.equal(posts, 0);
      } else {
        const contact = new Promise((resolve) =>
          server.once('request', resolve),
        );
        assert.deepEqual(await (await control('ring', ticket)).json(), {
          stage: 'asking',
        });
        await contact;
        assert.equal((await control('ring', ticket)).status, 403);
        if (end === 'leave')
          assert.equal((await control('leave', ticket)).status, 200);
        // Otherwise simulate a killed browser with no final leave.
      }
      assert.equal((await held).status, 502);
      assert.equal((await control('ring', ticket)).status, 403);
      assert.equal((await a.request(owner('check'))).status, 410);
    }
    assert.equal(posts, 2);
  },
);

test(
  'one ring needs a current review and withdrawal cancels the pending visit',
  { timeout: 15000 },
  async (t) => {
    const { meetingFile, server } = await family(t, 700);
    const start = setup(t);
    const a = await start('a', { meetingFile }),
      b = await start('b', { meetingFile });
    const x = await a.api({ op: 'offer', name: 'Fern' }),
      y = await b.api({ op: 'offer', name: 'Elm' });
    await a.api({ op: 'save', id: x.id, card: y.card });
    await b.api({ op: 'save', id: y.id, card: x.card });
    const ask = { op: 'ring', id: x.id, action: 'ask' };
    const wait = { op: 'ring', id: y.id, action: 'wait' };
    const decide = (review, action = 'accept') => ({ ...wait, review, action });
    const wire = [];
    server.on('request', (req) =>
      req.on('data', (chunk) => wire.push(chunk.toString())),
    );
    assert.equal((await b.request(decide('0'.repeat(32)))).status, 410);
    assert.equal(
      (await a.request({ ...ask, origin: 'https://invalid.example' })).status,
      400,
    );
    assert.equal(wire.length, 0);
    // A normal empty wait renews without a second click.
    const renewed = new Promise((resolve) =>
      server.once('request', () => server.once('request', resolve)),
    );
    const waitId = require('node:crypto').randomBytes(16).toString('hex');
    const owner = (action) => ({ op: 'display', waitId, action });
    const control = async (action, key, origin) =>
      fetch(new URL('/visit-control/' + action, b.url), {
        method: 'POST',
        headers: {
          Authorization: 'Display ' + key,
          Origin: origin ?? new URL(b.url).origin,
        },
      });
    assert.notEqual((await b.request(owner('link'))).status, 200);
    const listening = b.api({ ...wait, waitId });
    await renewed;
    const { link } = await b.api(owner('link'));
    assert.ok(/^[a-f0-9]{32}$/.test(link));
    assert.equal(
      (await control('claim', link, 'https://other.invalid')).status,
      403,
    );
    const { ticket } = await (await control('claim', link)).json();
    assert.ok(ticket && ticket !== link);
    assert.equal((await control('claim', link)).status, 403);
    assert.equal((await b.request({ op: 'list' }, ticket)).status, 401);
    assert.equal((await control('accept', ticket)).status, 403);
    assert.equal((await control('ring', ticket)).status, 403);
    assert.equal((await control('decline', ticket)).status, 403);
    assert.deepEqual(await (await control('poll', ticket)).json(), {
      stage: 'waiting',
    });
    await b.api(owner('stop'));
    assert.equal((await control('poll', ticket)).status, 403);
    const nextLink = await b.api(owner('link'));
    const { ticket: active } = await (
      await control('claim', nextLink.link)
    ).json();
    const asking = a.api(ask);
    const first = await listening;
    assert.deepEqual(Object.keys(first).sort(), ['expires', 'review']);
    assert.deepEqual(await (await control('poll', active)).json(), {
      stage: 'request',
    });
    assert.deepEqual(await (await control('ask', active)).json(), {
      stage: 'review',
    });
    assert.deepEqual(await b.api(owner('check')), { state: 'ask' });
    assert.equal((await control('accept', active)).status, 403);
    assert.ok(!wire.join('').includes(waitId));
    assert.equal((await b.request(wait)).status, 409);
    assert.equal((await b.request(decide('0'.repeat(32)))).status, 410);
    assert.deepEqual(await b.api(decide(first.review, 'decline')), {
      declined: true,
    });
    assert.deepEqual(await asking, { declined: true });
    assert.equal((await control('poll', active)).status, 403);
    assert.equal((await b.request(owner('link'))).status, 410);
    // The owner may click Accept before the next browser poll. A decline
    // already received by Home must win, even if the link is then revoked.
    async function onDisplay() {
      const started = new Promise((resolve) => server.once('request', resolve));
      const waiting = b.api({ ...wait, waitId });
      await started;
      const invitation = await b.api(owner('link'));
      const { ticket } = await (await control('claim', invitation.link)).json();
      const response = a.request(ask);
      return { ticket, response, review: await waiting };
    }
    const racing = await onDisplay();
    assert.deepEqual(await (await control('decline', racing.ticket)).json(), {
      stage: 'closed',
    });
    await b.api(owner('stop'));
    assert.deepEqual(await b.api(decide(racing.review.review)), {
      declined: true,
    });
    assert.deepEqual(await (await racing.response).json(), { declined: true });
    const next = a.api(ask);
    const second = await b.api(wait);
    assert.notEqual(first.review, second.review);
    assert.equal((await b.request(decide(first.review))).status, 410);
    const allowed = await b.api(decide(second.review));
    const agreed = await next;
    assert.equal(allowed.side, 1 - agreed.side);
    assert.equal(allowed.attempt, agreed.attempt);
    assert.match(allowed.attempt, /^[a-f0-9]{64}$/);
    assert.equal((await b.request(decide(second.review))).status, 410);
    for (const value of [
      x.card,
      y.card,
      '"Fern"',
      '"Elm"',
      x.id,
      y.id,
      'crux-return-1.',
    ])
      assert.ok(!wire.join('').includes(value));
    // A family server cannot create a review by substituting bogus intent.
    const corrupt = (_, res) => {
      const end = res.end;
      res.end = function (body, ...rest) {
        if (typeof body === 'string')
          body = body.replace(/[a-zA-Z0-9_-]{86}/g, 'A'.repeat(86));
        return end.call(this, body, ...rest);
      };
    };
    server.on('request', corrupt);
    const invalid = await Promise.all([a.request(ask), b.request(wait)]);
    server.off('request', corrupt);
    assert.deepEqual(
      invalid.map((r) => r.status),
      [502, 502],
    );
    // Simulate waking after the deadline before the cleanup timer runs.
    const { response: late, review: expired, ticket: old } = await onDisplay();
    const clock = t.mock.method(Date, 'now', () => expired.expires + 1);
    try {
      assert.equal((await control('poll', old)).status, 403);
      assert.equal((await control('decline', old)).status, 403);
      assert.equal((await b.request(decide(expired.review))).status, 410);
    } finally {
      clock.mock.restore();
    }
    assert.equal((await late).status, 502);
    const abandoned = a.request(ask);
    const offered = await b.api(wait);
    assert.deepEqual(await b.api(decide(offered.review, 'dismiss')), {
      dismissed: true,
    });
    assert.equal((await b.request(decide(offered.review))).status, 410);
    assert.equal((await abandoned).status, 502);
    const pending = a.request(ask);
    const last = await b.api(wait);
    await b.api({ op: 'forget', id: y.id });
    assert.equal((await b.request(decide(last.review))).status, 404);
    assert.equal((await pending).status, 502);
  },
);

// Isolate the post-review step with two saved Homes. Only the room nonce
// changes. The signed descriptions must disagree before remote ICE starts.
test('guests cannot cross private file connections between identically named groups',
  { timeout: 60000 }, async (t) => {
    // Use the real meeting window. A five-second test deadline could
    // expire while the other side is still gathering candidates (up to six).
    const { origin, token } = await family(t);
    const start = setup(t);
    const homes = [await start('first'), await start('second')];
    const offers = await Promise.all(homes.map((home) =>
      home.api({ op: 'offer', name: 'Saved relative' })));
    const browser = await visitBrowser(t);
    t.after(() => closeVisitBrowser(browser));
    const script = require('esbuild').buildSync({
      entryPoints: [join(__dirname, '../../apps/home-web/src/reviewLink.ts')],
      bundle: true, globalName: 'review', write: false,
    }).outputFiles[0].text;
    const errors = [];
    let verified = 0;
    const pages = await Promise.all(homes.map(async (home, i) => {
      const { id } = offers[i];
      await home.api({ op: 'save', id, card: offers[1 - i].card });
      const settings = await home.api({ op: 'attachMeeting', id, origin, token });
      // Match the three-Home test's headless LAN permission. This test
      // needs the real contact API and RTC, without the unrelated Home UI.
      const p = await browser.newPage({ permissions: ['local-network-access'] });
      const url = new URL(home.url);
      await limitRequests(p, url.origin, false, errors);
      await p.route(url.origin + '/', r => r.fulfill({ contentType: 'text/html', body: '<body></body>' }));
      await p.goto(url.origin);
      p.on('response', r => {
        if (r.ok() && new URL(r.url()).pathname === '/api/visit-contacts' &&
            r.request().postDataJSON().op === 'open') verified++;
      });
      await p.evaluate(script + ';window.TrialLink = review.ReviewLink;');
      await p.evaluate(({ key, contact }) => {
        window.owner = key;
        window.contact = contact;
        window.applied = 0;
        const apply = RTCPeerConnection.prototype.setRemoteDescription;
        RTCPeerConnection.prototype.setRemoteDescription = function (...args) {
          window.applied++;
          return apply.apply(this, args);
        };
      }, { key: url.hash.slice(1), contact: { id, ...settings } });
      return p;
    }));
    const expires = Date.now() + 60000;
    async function pair(crossed) {
      const results = pages.map((p, i) => {
        const code = Buffer.from(JSON.stringify([
          (crossed && i ? 'b' : 'a').repeat(32), expires,
          ['Host', 'A', 'B'], i + 1, 'already reviewed',
        ])).toString('base64url');
        return p.evaluate(async ({ code, i }) => {
          const link = new window.TrialLink(window.owner, window.contact, !i, () => {});
          try {
            window.link = link;
            await link.openFiles(code, i + 1, 2 - i);
            return true;
          } catch {
            return false;
          }
        }, { code, i });
      });
      if (crossed) {
        // The recipient rejects the authenticated offer before answering.
        // Cancel the waiting initiator instead of timing out the server.
        assert.equal(await Promise.race(results), false);
        assert.equal(verified, 1, 'A signed offer must reach verification');
        await Promise.all(pages.map(p => p.evaluate(() => window.link.close())));
      }
      return Promise.all(results);
    }
    for (const crossed of [false, true]) {
      verified = 0;
      assert.deepEqual(await pair(crossed), [!crossed, !crossed]);
      assert.equal(verified, crossed ? 1 : 2);
      for (const p of pages) {
        assert.equal(await p.evaluate(() => window.applied), crossed ? 0 : 1);
        await p.evaluate(() => {
          window.link.close();
          window.applied = 0;
        });
      }
    }
    assert.deepEqual(errors, []);
  },
);

async function roomFixture(t, binary) {
  const { startHost } = await import('./family-room/host.mjs');
  const { RoomServiceClient } = require('livekit-server-sdk');
  const host = binary
    ? await startHost({ binary })
    : await require('./room-network.cjs').connectOwner(t);
  if (host.stop) t.after(host.stop);
  const { url, apiKey, secret } = host;
  const service = new RoomServiceClient(url.replace(/^ws/, 'http'), apiKey, secret);
  const dir = fs.mkdtempSync(join(tmpdir(), 'visit-room-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return {
    config(id, owner = 'oak') {
      const serviceFile = join(dir, id + '.json');
      const config = id === owner ? { url, apiKey, secret } : { url };
      fs.writeFileSync(serviceFile, JSON.stringify(config), { mode: 0o600, flag: 'wx' });
      return { serviceFile };
    },
    async setup(page, volunteer) {
      const button = name => page.getByRole('button', { name, exact:true });
      const open = () => button('Family call service').click({timeout:6000});
      const reload = async () => {
        await Promise.all([
          page.waitForEvent('domcontentloaded', {timeout:10000}),
          button('Reload and return to Groups').click({timeout:6000}),
        ]);
        await button('New group').waitFor({timeout:6000});
        const stored = await page.evaluate(() =>
          JSON.stringify([location.href, history.state, localStorage, sessionStorage]));
        assert.ok(![apiKey, secret, url].some(value=>stored.includes(value)));
      };
      await open();
      await page.getByLabel('Private LiveKit address').fill(url);
      assert.equal(await page.getByLabel('LiveKit secret').count(),0);
      if(volunteer) {
        await page.getByLabel('I run this service').check();
        await page.getByLabel('LiveKit API key').fill(apiKey);
        await page.getByLabel('LiveKit secret').fill(secret);
      }
      await button('Use until Home quits').click();
      await reload();
      await open();
      await page.getByText(volunteer ? /Can host checks/ : /Can join checks and calls/).waitFor({timeout:5000});
      await this.checkPrivate(page);
      await button('Back to Groups').click();
    },
    async checkPrivate(page) {
      const text = await page.locator('body').innerText();
      assert.ok(!text.includes(apiKey) && !text.includes(secret));
    },
    async crash() {
      // Only the disposable server spawned by this test has a local PID.
      assert.ok(binary && host.stop && Number.isInteger(host.pid) && host.pid > 1);
      assert.equal((await service.listRooms()).length, 1);
      process.kill(host.pid, 'SIGKILL');
      await host.closed;
    },
    async disconnect() {
      assert.ok(binary);
      const rooms = await service.listRooms();
      assert.equal(rooms.length, 1);
      await service.deleteRoom(rooms[0].name);
    },
    async checkEmpty(waitForCleanup = false) {
      // A failed check stops the service asynchronously. Verify removal
      // before tearing down the browsers or their Home processes.
      if (waitForCleanup) {
        for (let i = 0; i < 30; i++) {
          if (!(await service.listRooms()).length) return;
          await new Promise((resolve) => setTimeout(resolve, 150));
        }
      }
      assert.equal((await service.listRooms()).length, 0);
    },
  };
}

test(
  'three personal Homes review one group and separately consent to chat and calls',
  { timeout: 150000 },
  async (t) => {
    // Node runs after hooks in registration order. Stop browser polling and
    // drain the split-network bridge before closing any Home or its storage.
    const browsers = [];
    t.after(async () => {
      await Promise.all(browsers.map(closeVisitBrowser));
    });
    const start = setup(t);
    const forwarderBinary = process.env.CG_TEST_VISIT_FORWARDER;
    if (forwarderBinary) assert.ok(isAbsolute(forwarderBinary));
    const forwarderPosts = [];
    const roomBinary = process.env.CG_TEST_ROOM_SERVER;
    const tlsRoom = Boolean(process.env.CG_ROOM_PIN && process.env.CG_SPLIT_VISIT);
    const declinedRoom = tlsRoom && process.env.CG_ROOM_DECLINED === '1';
    const blockedRoom = tlsRoom && process.env.CG_ROOM_BLOCKED === '1';
    const interruptedRoom = tlsRoom && process.env.CG_CHAT_STALLED === 'joined';
    const stalledChat = tlsRoom && process.env.CG_CHAT_STALLED === '1';
    const room = tlsRoom || (roomBinary && !process.env.CG_SPLIT_VISIT && !process.env.CG_TEST_RELAY)
      ? await roomFixture(t, roomBinary)
      : null;
    const bothCameras = process.env.CG_ROOM_MEDIA === 'handoff-cameras';
    const transferVideo = process.env.CG_ROOM_MEDIA === 'handoff-video' || bothCameras;
    const guestHost = process.env.CG_ROOM_MEDIA === 'handoff-guest' || (transferVideo && !bothCameras);
    const otherRoom = (guestHost || bothCameras || process.env.CG_ROOM_MEDIA === 'handoff') && roomBinary
      ? await roomFixture(t, roomBinary) : null;
    const roomStarts = [];
    const homes = await Promise.all(
      ['ash', 'oak', 'elm'].map((id) =>
        start(id, {
          ...(room && !tlsRoom && room.config(id)),
          ...(otherRoom && { secondServiceFile: otherRoom.config(id, guestHost ? 'elm' : 'ash').serviceFile }),
          ...(forwarderBinary && { forwarderBinary }),
          ...((id === 'elm' || id === 'ash') && !process.env.CG_SPLIT_VISIT ? {
            loopbackPairing: true,
            offerDisplay: () => assert.fail('Unexpected personal display grant'),
          } : {}),
        }),
      ),
    );
    const [host, ...others] = homes;
    const members = [];
    for (const [i, other] of others.entries()) {
      const a = await host.api({
        op: 'offer',
        name: ['Private Oak', 'Private Elm'][i],
      });
      const b = await other.api({ op: 'offer', name: 'My host' });
      await host.api({ op: 'save', id: a.id, card: b.card });
      await other.api({ op: 'save', id: b.id, card: a.card });
      members.push(a.id);
    }
    const familyGroup = await host.api({ op: 'createGroup', name: 'Private family', members });
    const split = process.env.CG_SPLIT_VISIT;
    if (split) assert.match(split, /^cg-visit-[a-f0-9]{16}$/);
    // Register cleanup before starting the next container. If one launch
    // fails, there must be no browser still starting after the test ends.
    for (const side of split ? ['a', 'b', 'c'] : [undefined]) {
      const client = await visitBrowser(t, split, side);
      browsers.push(client);
    }
    const errors = [];
    const button = (p, name) => p.getByRole('button', { name, exact: true });
    const click = (p, name) => button(p, name).click({ timeout: 7000 });
    let active;
    let reviewing = false;
    let guestFiles = false;
    let privateReturn = false;
    const pages = await Promise.all(
      homes.map(async (home, i) => {
        const browser = browsers[split ? i : 0];
        const p = await browser.newPage({
          permissions: ['local-network-access', 'camera', 'microphone'],
          viewport: { width: 375, height: 660 },
          reducedMotion: 'reduce',
          deviceScaleFactor: 0.35,
        });
        await limitRequests(p, new URL(home.url).origin, split, errors);
        p.on('pageerror', (e) => errors.push(e.name));
        p.on('request', (r) => {
          const path = new URL(r.url()).pathname;
          if (path === '/api/visit-forwarder') {
            forwarderPosts.push([i, r.method(), r.postDataJSON()]);
            return;
          }
          if (path === '/api/visit-service') {
            const { op, size, approved } = r.postDataJSON();
            if (op === 'start') roomStarts.push([i, r.method(), size, approved]);
            return;
          }
          if (path !== '/api/visit-contacts') return;
          const body = r.postDataJSON();
          if (body.op === 'collectReview') active = body.review;
          if (privateReturn && i > 0 && ['exchange', 'seal'].includes(body.op)) return;
          if (guestFiles && i > 0 && (body.op === 'reviewExchange' ||
            (body.op === 'seal' && /^[a-f0-9]{64}$/.test(JSON.parse(atob(body.code))[0]))))
            return;
          if (
            reviewing &&
            body.op === 'seal' &&
            JSON.parse(atob(body.code))[0] === 'private review'
          )
            return;
          if (
            ['ring', 'exchange', 'attachMeeting', 'seal'].includes(body.op) ||
            (!reviewing && body.op === 'reviewExchange')
          )
            errors.push('unexpected connection');
        });
        await p.addInitScript(() => {
          window.attempts = 0;
          window.links = [];
          window.RTCPeerConnection = class extends RTCPeerConnection {
            constructor(...args) {
              super(...args);
              if (window.hostTests) window.hostTests.push(this);
              else if (window.media) window.media.push(this);
              else {
                window.attempts++;
                window.links.push(this);
              }
            }
            createDataChannel(...args) {
              const channel = super.createDataChannel(...args);
              if (window.hostTests && channel.label === 'host-probe') {
                this.testBytes = 0;
                // Count the indexed ASCII blocks without storing them or
                // including short control messages and receipts.
                channel.addEventListener('message', ({ data }) => {
                  if (typeof data === 'string' && data.length > 32)
                    this.testBytes += data.length;
                });
              }
              return channel;
            }
          };
          window.captures = [];
          window.renewed = 0;
          const send = window.fetch;
          window.fetch = async (path, init) => {
            const res = await send(path, init);
            if (
              path === '/api/visit-service' &&
              JSON.parse(init.body).op === 'renew' &&
              (await res.clone().json()).passed
            )
              window.renewed++;
            return res;
          };
          window.deviceRequests = 0;
          const capture = navigator.mediaDevices.getUserMedia.bind(
            navigator.mediaDevices,
          );
          navigator.mediaDevices.getUserMedia = async (constraints) => {
            window.deviceRequests++;
            const stream = await capture(constraints);
            window.captures.push(stream);
            if (window.delay) {
              window.delay = false;
              await new Promise((resolve) => {
                window.release = resolve;
              });
            }
            return stream;
          };
        });
        await p.goto(home.url.replace('#', '#visit:'));
        await p.locator('dialog.visit[open]').waitFor({ timeout: 30000 });
        await click(p, 'Groups');
        if(tlsRoom) await room.setup(p,i === 1);
        return p;
      }),
    );
    const [a, b, c] = pages;
    const digits = (p) => p.getByLabel('Group comparison').innerText();
    let groupTV;
    let groupTVPoll;
    async function open() {
      if (!split && !process.env.CG_TEST_RELAY && !roomBinary && !forwarderBinary && !groupTV) {
        const tv = await require('./visit-lan.test.cjs').sharedTV(t);
        await click(a,'Visit from TV');
        const addr = a.locator('strong').filter({hasText:/^127\.0\.0\.1:\d+$/});
        const timer = a.getByRole('timer', { name: 'TV setup time left' });
        // Simulate a short setup window without advancing any other Home clock.
        const endpoint = '**/api/visit-contacts';
        const setups = new Set();
        const shorten = async route => {
          const { op, action, id } = route.request().postDataJSON();
          if (op !== 'tvLink' || action !== 'start') return route.continue();
          setups.add(id);
          if (setups.size > 1) return route.continue();
          const response = await route.fetch();
          await route.fulfill({ response, json: { ...await response.json(), remainingMs: 1800 } });
        };
        await a.route(endpoint, shorten);
        await click(a,'Use a Crux Garden TV');
        await click(a,'127.0.0.1');
        await addr.waitFor({ timeout: 5000 });
        await timer.waitFor({ timeout: 3000 });
        await a.getByText(/TV setup timed out/).waitFor({ timeout: 5000 });
        assert.equal(await addr.count(),0);
        assert.equal(await timer.count(),0);
        assert.equal(setups.size,1);
        await click(a,'Restart TV setup on 127.0.0.1');
        await addr.waitFor({ timeout: 5000 });
        assert.equal(setups.size,2);
        const rejected = await tv.enter(await addr.innerText());
        const input = a.getByLabel('Eight digits on your TV');
        await input.fill(rejected.code === '11111111' ? '00000000' : '11111111');
        await click(a,'Allow this TV once');
        await a.getByText(/Couldn’t link this TV/).waitFor({ timeout: 5000 });
        assert.equal(await input.count(),0);
        assert.equal(await addr.count(),0);
        await tv.rejected(rejected.id);
        assert.equal(setups.size,2);
        await click(a,'Restart TV setup on 127.0.0.1');
        await addr.waitFor({ timeout: 5000 });
        assert.equal(setups.size,3);
        await a.unroute(endpoint, shorten);
        assert.match(await timer.innerText(), /[12]:[0-5][0-9]/);
        const {code} = await tv.enter(await addr.innerText());
        assert.equal((await input.inputValue()).length,0);
        await input.fill(code);
        assert.equal(await timer.count(),1);
        await click(a,'Allow this TV once');
        const act = await tv.offer('groupReady');
        assert.equal(await timer.count(),0);
        assert.equal(await button(a,'Review requested group').count(),0);
        assert.equal(await act('ring'),'groupAsked');
        await button(a,'Review requested group').waitFor({timeout:5000});
        assert.equal(await a.getByLabel('Your alias').count(),0);
        assert.equal(await button(a,'Create invitations').count(),0);
        const keep=a.getByLabel('Keep this TV linked through group review');
        assert.ok(!(await keep.isChecked()));
        await keep.check();
        await click(a,'Review requested group');
        await a.getByLabel('Your alias').waitFor({timeout:5000});
        assert.equal(await act('poll'),'waitingGroupCall');
        groupTV = {tv,act};
        let done = false;
        const polling = (async()=>{
          while (!done) {
            await new Promise(r=>setTimeout(r,400));
            if (!done && await act('poll')!=='waitingGroupCall') return false;
          }
          return true;
        })().catch(()=>false);
        t.after(()=>{done=true;});
        groupTVPoll = async()=>{done=true;assert.ok(await polling);};
      } else await click(a, 'Review group');
      for (const [i, label] of [
        'Your alias',
        'Alias for Private Oak',
        'Alias for Private Elm',
      ].entries()) {
        const field = a.getByLabel(label, { exact: true });
        assert.equal(await field.inputValue(), '');
        // Use aliases with spaces. Random ICE credentials can contain a
        // short name like Sky, but can never contain a literal space.
        await field.fill(['Red River', 'Tall Tree', 'Blue Sky'][i]);
      }
      assert.ok(await button(a, 'Create invitations').isDisabled());
      await a.getByLabel('I approve sharing these aliases').check();
      await click(a, 'Create invitations');
      const values = await Promise.all(
        ['Private Oak', 'Private Elm'].map((person) =>
          a
            .getByRole('textbox', {
              name:
                'Invitation for ' +
                person +
                (person === 'Private Oak' ? ' · Tall Tree' : ' · Blue Sky'),
              exact: true,
            })
            .inputValue(),
        ),
      );
      assert.ok(values.every(Boolean) && values[0] !== values[1]);
      assert.ok(
        await a.getByLabel('Group comparison').evaluate((el) => {
          const r = el.getBoundingClientRect(),
            panel = el.closest('section').getBoundingClientRect();
          return r.top >= panel.top && r.bottom <= panel.bottom;
        }),
        'Comparison must be visible immediately after approving aliases',
      );
      return values;
    }
    const inspect = async (p, code) => {
      await p
        .getByRole('textbox', { name: 'Group invitation', exact: true })
        .fill(code);
      await click(p, 'Check invitation');
    };
    async function answer(p, code, yes) {
      await inspect(p, code);
      assert.ok((await digits(p)) === (await digits(a)));
      const shown = await p.locator('dialog.visit[open]').innerText();
      assert.ok(!shown.includes('Private'));
      for (const word of ['Red River', 'Tall Tree', 'Blue Sky'])
        assert.ok(shown.includes(word));
      assert.ok(await button(p, 'Approve group').isDisabled());
      if (yes)
        await p.getByLabel('I checked everyone and all nine digits').check();
      await click(p, yes ? 'Approve group' : 'Decline group');
      return p
        .getByRole('textbox', { name: 'Your group reply', exact: true })
        .inputValue();
    }
    async function collect(reply) {
      await a
        .getByRole('textbox', { name: 'Group reply', exact: true })
        .fill(reply);
      const checked = a.waitForResponse(
        (r) =>
          new URL(r.url()).pathname === '/api/visit-contacts' &&
          r.request().postDataJSON().op === 'collectReview',
      );
      await click(a, 'Check reply');
      return checked;
    }
    const [oak, elm] = await open();
    for (const p of [b, c]) {
      await click(p, 'I have an invitation');
      await click(p, 'My host');
    }
    await inspect(b, elm);
    await b.getByRole('alert').waitFor();
    assert.equal(await b.getByLabel('Group comparison').count(), 0);
    const first = await answer(b, oak, true);
    await collect(first);
    await a.getByText('1 of 2 approved', { exact: true }).waitFor();
    assert.equal((await collect(first)).status(), 409);
    await a.getByRole('alert').waitFor();
    const second = await answer(c, elm, true);
    const accepted = await (await collect(second)).json();
    assert.equal(accepted.state, 'ready');
    assert.equal(accepted.approved, others.length);
    await a
      .getByText('Everyone approved this list.', { exact: true })
      .waitFor();
    for (const p of pages) {
      assert.ok(
        await p.evaluate(
          () =>
            document.querySelector('dialog').scrollWidth <=
            document.querySelector('dialog').clientWidth,
        ),
      );
    }
    const relay = split && !tlsRoom ? split + '-turn:3478' : process.env.CG_TEST_RELAY;
    if (relay && !split) assert.match(relay, /^127\.0\.0\.1:\d+$/);
    const passes = !split && relay && process.env.CG_PASS_FIXTURE;
    const transport = split || passes ? 'tcp' : 'udp';
    const passFiles = passes
      ? ['a', 'b', 'c'].map((side) => join(passes, side + '.family-relay'))
      : [];
    const grants = passFiles.map((f) => JSON.parse(fs.readFileSync(f, 'utf8')));
    if (passes) assert.equal(new Set(grants.map((g) => g.user)).size, 3);
    async function choosePass(p, pinned = false) {
      const file = passFiles[pages.indexOf(p)];
      const grant = grants[pages.indexOf(p)];
      await click(p, 'Use a family pass');
      const picker = p.getByLabel('Family connection pass');
      if (pinned) {
        await picker.setInputFiles({
          name: 'other.family-relay',
          mimeType: 'application/json',
          buffer: Buffer.from(JSON.stringify({ ...grant, address: 'turns:other.invalid:443' })),
        });
        await p.getByText(/This pass uses a different relay/).waitFor({ timeout: 3000 });
        assert.equal(await button(p, 'Use for this visit').count(), 0);
        assert.equal(await p.getByLabel('Relay password').count(), 0);
      }
      await picker.setInputFiles(file);
      await p.getByText(/Home won’t remember this pass/).waitFor({ timeout: 3000 });
      assert.equal(await button(p, /^Remember for/).count(), 0);
      await click(p, 'Use for this visit');
      const text = await p.locator('dialog.visit[open]').innerText();
      assert.ok(text.includes(grant.address));
      assert.ok(!text.includes(grant.credential) && !text.includes(grant.user));
      assert.equal(await p.getByLabel('Relay user').count(), 0);
      assert.equal(await p.getByText(/Choose a pass or enter/).count(), 0);
    }
    let checkedWithdrawal = false;
    async function chooseRelay(p) {
      await p.getByText('Family relay', { exact: true }).click();
      await p.getByLabel('Use only our family relay').check();
      if (passes) {
        await choosePass(p);
        if (p === a && !checkedWithdrawal) {
          checkedWithdrawal = true;
          await p.getByText('Connection details', { exact: true }).click();
          await click(p, 'Stop using pass');
          assert.ok(await p.getByLabel('Use only our family relay').isChecked());
          assert.equal(await p.getByLabel('Relay user').inputValue(), '');
          assert.equal(await p.getByLabel('Relay password').inputValue(), '');
          await choosePass(p);
        }
        return;
      }
      await p
        .getByLabel('Relay address')
        .fill('turn:' + relay + '?transport=' + transport);
      await p.getByLabel('Relay user').fill('visit');
      await p
        .getByLabel('Relay password')
        .fill(process.env.CG_VISIT_FIXTURE_PASS);
    }
    if (relay) for (const p of pages) await chooseRelay(p);
    const attemptCount = async () =>
      (
        await Promise.all(pages.map((p) => p.evaluate(() => window.attempts)))
      ).reduce((a, b) => a + b, 0);
    const attempts = await attemptCount();
    assert.equal(attempts, 0);
    const field = (p, name) => p.getByRole('textbox', { name, exact: true });
    const chatLog = (p) => p.getByRole('log', { name: 'Group messages' });
    const joinChat = async (p, name) => {
      const code = await field(a, 'Chat invitation for ' + name).inputValue({
        timeout: 10000,
      });
      if (relay) {
        const data = atob(code.split('.')[1]);
        for (const secret of passes
          ? grants.flatMap((g) => [g.user, g.credential])
          : [process.env.CG_VISIT_FIXTURE_PASS])
          assert.ok(!data.includes(secret));
      }
      await field(p, 'Chat invitation').fill(code);
      await click(p, relay ? 'Join via relay' : 'Join direct chat');
      const reply = await field(p, 'Your chat reply').inputValue({
        timeout: 10000,
      });
      await field(a, 'Chat reply from ' + name).fill(reply);
      await click(a, 'Connect ' + name);
    };
    await click(a, relay ? 'Host via relay' : 'Host direct chat');
    await joinChat(b, 'Tall Tree');
    await b
      .getByText('Waiting for everyone to connect…')
      .waitFor({ timeout: 10000 });
    for (const p of pages) assert.equal(await chatLog(p).count(), 0);
    await joinChat(c, 'Blue Sky');
    for (const p of pages) await chatLog(p).waitFor({ timeout: 10000 });
    if (groupTVPoll) {
      await groupTVPoll();
      await click(a,'Allow linked TV group request');
      await a.getByText(/Choose on the TV and approve/).waitFor({timeout:5000});
      assert.equal(await groupTV.act('poll'),'chooseCall');
      assert.equal(await groupTV.act('requestAudio'),'reviewAudio');
      await button(a,'Invite group with audio').waitFor({timeout:5000});
      await click(a,'Cancel request');
      await groupTV.tv.closed();
      for (const p of pages) assert.equal(await button(p,'Decline call').count(),0);
      groupTVPoll=undefined;
    }
    const messages = [
      'Hello everyone',
      '{"seat":0,"text":"Hello"}',
      'Last line\n🌿',
    ];
    for (const [i, p] of pages.entries()) {
      await field(p, 'Message everyone').fill(messages[i]);
      await click(p, 'Send to group');
      for (const other of pages) {
        const entry = chatLog(other).locator(':scope > div').nth(i);
        assert.equal(
          await entry.locator('strong').textContent({ timeout: 6000 }),
          ['Red River', 'Tall Tree', 'Blue Sky'][i],
        );
        assert.equal(await entry.locator('bdi').textContent(), messages[i]);
      }
    }
    await field(b, 'Message everyone').fill('unfinished draft');
    const connections = await Promise.all(
      pages.map((p) => p.evaluate(() => window.links.length)),
    );
    assert.deepEqual(connections, [2, 1, 1]);
    for (const p of pages) {
      assert.ok(
        await p.evaluate(() =>
          window.links.every((pc) => pc.getTransceivers().length === 0),
        ),
      );
      if (relay) {
        const routes = await p.evaluate(() =>
          Promise.all(
            window.links.map(async (pc) => {
              const stats = await pc.getStats();
              const t = [...stats.values()].find(
                (s) => s.selectedCandidatePairId,
              );
              const pair = stats.get(t.selectedCandidatePairId);
              const local = stats.get(pair.localCandidateId);
              const remote = stats.get(pair.remoteCandidateId);
              return [
                pc.getConfiguration().iceTransportPolicy,
                local.candidateType,
                remote.candidateType,
                local.relayProtocol,
              ];
            }),
          ),
        );
        for (const route of routes)
          assert.deepEqual(route, [
            'relay',
            'relay',
            'relay',
            transport,
          ]);
      } else
        assert.ok(
          await p.evaluate(() =>
            window.links.every(
              (pc) => pc.getConfiguration().iceServers.length === 0,
            ),
          ),
        );
      assert.ok(
        !(await p.locator('dialog.visit').innerText()).includes('Private'),
      );
    }
    await b.getByText('Save conversation', { exact: true }).click();
    await field(b, 'Conversation name').fill('Evening chat');
    await click(b, 'Save on this Home');
    await b.getByText('Conversation saved.').waitFor({ timeout: 6000 });
    // The data-only visit must be complete before call controls can ask
    // for devices. Only the Chromium fake devices are available here.
    const counts = () =>
      Promise.all(pages.map((p) => p.evaluate(() => window.captures.length)));
    const panel = (p) => p.getByRole('region', { name: 'Group call' });
    const inviteVideo = 'Invite everyone · Mic and camera';
    const inviteAudio = 'Invite everyone · Microphone';
    const voice = 'Join with microphone';
    const camera = 'Join with mic and camera';
    const noCapture = [0, 0, 0];
    // Planning uses the existing chat links. Only the shared aliases in
    // the intersection can qualify, and no device permission is implied.
    const hosts = (p) =>
      p.getByRole('region', { name: 'Possible hosts', exact: true });
    const upload = (p) =>
      hosts(p).getByRole('spinbutton', { name: 'Available upload (Mbps)' });
    const allow = (p, name) =>
      hosts(p).getByRole('checkbox', { name, exact: true }).check();
    async function planHosts(mode) {
      const start = 'Check for ' + mode;
      if (!(await button(a, start).isVisible()))
        await a.getByText('Check possible hosts', { exact: true }).click();
      await click(a, start);
      for (const p of pages) {
        await hosts(p).waitFor({ timeout: 6000 });
        const estimate = mode === 'video' ? '10.4' : '0.4';
        assert.ok((await hosts(p).innerText()).includes('about ' + estimate + ' Mbps'));
        const chosen = hosts(p).getByRole('checkbox', { checked: true });
        assert.equal(await chosen.count(), 0);
        assert.equal(await upload(p).isVisible(), false);
      }
    }
    async function volunteer(p, rate) {
      await allow(p, 'Volunteer this Home');
      assert.ok(await button(p, 'Share choices').isDisabled());
      assert.equal(await upload(p).inputValue(), '');
      await upload(p).fill(rate);
    }
    async function withdraw(p) {
      await click(p, 'Cancel host check');
      let devices = 0;
      for (const page of pages) {
        await hosts(page).waitFor({ state: 'hidden', timeout: 6000 });
        assert.deepEqual(await chatLog(page).locator('bdi').allTextContents(), messages);
        devices += await page.evaluate(() => window.deviceRequests);
      }
      assert.equal(devices, 0);
      assert.equal(await field(b, 'Message everyone').inputValue(), 'unfinished draft');
      return devices;
    }
    assert.equal(await button(a, 'Check for video').isVisible(), false);
    const chatConnections = connections.reduce((sum, n) => sum + n, 0);
    const consent = 'Allow connection test';
    async function approveProbe(last, action, result, bytesPerGuest) {
      // Keep only the approved test connections separate from the chat
      // and file connection counts used by the later admission checks.
      for (const p of pages) await p.evaluate(() => { window.hostTests = []; });
      await click(last, action);
      for (const p of pages) {
        const passed = hosts(p).getByText(result, { exact: true });
        const failed = hosts(p).getByText(
          result === 'Upload check passed' ? 'Could not verify upload' : 'Connection test failed',
          { exact: true },
        );
        try {
          await passed.or(failed).waitFor({ timeout: 30000 });
          assert.ok(await passed.isVisible(), 'Expected ' + result);
        } catch (error) {
          // Include only synthetic byte counts. Never dump the group, SDP
          // or addresses even if the browser stalls before a final result.
          const bytes = await Promise.all(pages.map((page) =>
            page.evaluate(() => window.hostTests?.map((pc) => pc.testBytes) ?? [])
              .catch(() => []),
          ));
          t.diagnostic('VISIT_PROBE_STOP ' + JSON.stringify({ bytesPerGuest, bytes }));
          throw error;
        }
        await p.waitForFunction(
          () => window.hostTests.every((pc) => pc.connectionState === 'closed'),
          null,
          { timeout: 5000 },
        );
        const probes = await p.evaluate(() => window.hostTests.map((pc) => {
          const { iceServers, iceTransportPolicy } = pc.getConfiguration();
          return [iceTransportPolicy, iceServers.length > 0,
            pc.getTransceivers().length, pc.testBytes];
        }));
        assert.equal(probes.length, p === b ? 2 : 1);
        for (const probe of probes)
          assert.deepEqual(probe, [
            relay ? 'relay' : 'all', !!relay, 0, p === b ? 0 : bytesPerGuest,
          ]);
        await p.evaluate(() => { window.hostTests = null; });
      }
    }
    const remoteStages = [];
    const remoteSound = (muted) =>
      c.waitForFunction(
        (quiet) => {
          const players = [
            ...document.querySelectorAll(
              '.group-tile [aria-label="Other Garden"]',
            ),
          ];
          return (
            players.length === 2 &&
            players.every((p) => p.muted === quiet && !p.paused)
          );
        },
        muted,
        { timeout: 5000 },
      );
    async function checkRoom() {
      const allowRoom = 'Allow room check';
      await button(b, 'Check room').waitFor({ timeout: 6000 });
      for (const p of [a, c]) assert.equal(await button(p, 'Check room').count(), 0);
      await click(b, 'Check room');
      for (const p of pages) {
        await button(p, allowRoom).waitFor({ timeout: 6000 });
        assert.ok(await button(p, 'Decline room check').isVisible());
        await room.checkPrivate(p);
      }
      if(declinedRoom){
        await click(c, 'Decline room check');
        for(const p of pages){
          await hosts(p).getByText('Room check declined').waitFor({timeout:6000});
          assert.ok(await field(p,'Message everyone').isEditable());
        }
        assert.deepEqual(roomStarts,[]);
        await room.checkEmpty();
        return;
      }
      // Requesting the room does not count as Tall Tree's own approval.
      await click(b, allowRoom);
      await click(c, allowRoom);
      await room.checkEmpty();
      for (const p of pages) await p.evaluate(() => { window.hostTests = []; });
      assert.equal(await attemptCount(), chatConnections);
      assert.deepEqual(roomStarts, []);
      const silenceGuest = () => c.evaluate(() => {
        window.originalSend = RTCDataChannel.prototype.send;
        window.dropped = 0;
        RTCDataChannel.prototype.send = () => { window.dropped++; };
      });
      if (stalledChat) await silenceGuest();
      if (interruptedRoom) {
        // Hold only the successful verification response. All three room
        // connections are live while the guest's chat stops responding.
        await b.evaluate(() => {
          const request = window.fetch;
          window.fetch = async (path, init) => {
            const response = await request(path, init);
            if (path === '/api/visit-service' && JSON.parse(init.body).op === 'verify'
                && (await response.clone().json()).passed) {
              window.verified = true;
              return new Promise((_, reject) => {
                init.signal.throwIfAborted();
                init.signal.addEventListener('abort', () => reject(init.signal.reason), { once:true });
              });
            }
            return response;
          };
        });
      }
      await click(a, allowRoom);
      if (interruptedRoom) {
        await b.waitForFunction(() => window.verified, null, {timeout:20000});
        await silenceGuest();
      }
      if (stalledChat || interruptedRoom) {
        await Promise.all(pages.map(page =>
          hosts(page).getByText(/^Room check failed/).waitFor({ timeout: 12000 })));
        assert.ok(await c.evaluate(() => {
          RTCDataChannel.prototype.send = window.originalSend;
          return window.dropped > 0;
        }));
        if (stalledChat) {
          for (const page of pages) {
            assert.equal(await page.evaluate(() => window.hostTests.length), 0);
            assert.ok(await field(page, 'Message everyone').isEditable());
          }
          assert.deepEqual(roomStarts, []);
          await room.checkEmpty();
          return;
        }
      }
      for (const [i, p] of pages.entries()) {
        await hosts(p).getByText(blockedRoom || interruptedRoom ? /^Room check failed/ : 'Room check passed', { exact: true })
          .waitFor({ timeout: 30000 });
        await room.checkPrivate(p);
        await p.waitForFunction(
          (blocked) => (blocked || window.hostTests.length > 0) &&
            window.hostTests.every((pc) => pc.connectionState === 'closed'),
          blockedRoom,
          { timeout: 5000 },
        );
        assert.equal(await p.evaluate(() => {
          window.hostTests = null;
          return window.links.filter((pc) => pc.connectionState === 'connected').length;
        }), connections[i]);
        assert.ok(await field(p, 'Message everyone').isEditable());
      }
      assert.deepEqual(roomStarts, [[1, 'POST', pages.length, true]]);
      await room.checkEmpty(blockedRoom || interruptedRoom);
    }
    for (const decline of [true, false]) {
      await planHosts('video');
      await volunteer(a, '10.3');
      await allow(a, 'Allow Tall Tree to host');
      await volunteer(b, '10.4');
      await allow(b, 'Allow Red River to host');
      await allow(c, 'Allow Red River to host');
      await allow(c, 'Allow Tall Tree to host');
      for (const p of pages) await click(p, 'Share choices');
      for (const p of pages) {
        const list = hosts(p).getByRole('listitem');
        await list.first().waitFor({ timeout: 6000 });
        assert.deepEqual(await list.allTextContents(), ['Tall Tree']);
        if (p !== a) assert.ok(!(await hosts(p).innerText()).includes('10.3'));
      }
      await click(a, 'Test connection to Tall Tree');
      for (const p of pages) {
        await button(p, consent).waitFor({ timeout: 6000 });
        const text = (await hosts(p).innerText()).replace(/\s+/g, ' ');
        assert.ok(text.includes('Tall Tree'));
        assert.ok(text.includes(relay ? 'Family relay.' : 'Direct.'));
        assert.ok(text.includes('128 KiB') && text.includes('No microphone or camera.'));
      }
      // Choosing the test is not consent. On the second round leave
      // the organizer's decision until after both guests have agreed.
      await click(b, consent);
      await click(decline ? a : c, consent);
      assert.equal(await attemptCount(), chatConnections);
      if (decline) {
        await click(c, 'Decline test');
        for (const p of pages)
          await hosts(p).getByText('Connection test declined', { exact: true })
            .waitFor({ timeout: 6000 });
        await withdraw(c);
        assert.equal(await attemptCount(), chatConnections);
        continue;
      }
      await approveProbe(a, consent, 'Connection test passed', 128 * 1024);
      assert.equal(await attemptCount(), chatConnections);
      for (const p of [b, c])
        assert.equal(await button(p, 'Check upload').count(), 0);
      await click(a, 'Check upload');
      const allowUpload = 'Allow upload check';
      for (const p of pages) {
        await button(p, allowUpload).waitFor({ timeout: 6000 });
        assert.ok(await button(p, 'Decline upload check').isVisible());
        const text = (await hosts(p).innerText()).replace(/\s+/g, ' ');
        assert.ok(text.includes('Tall Tree'));
        assert.ok(text.includes(relay ? 'Family relay.' : 'Direct.'));
        assert.ok(text.includes('10.4 Mbps for 6 seconds'));
        assert.ok(text.includes('7.8 MB total') && text.includes('3.9 MB per other Home'));
        assert.ok(text.includes('No microphone or camera.'));
      }
      // The volunteer decides last. The previous test cannot authorize upload.
      await click(a, allowUpload);
      await click(c, allowUpload);
      assert.equal(await attemptCount(), chatConnections);
      assert.deepEqual(forwarderPosts, []);
      const localCheck = 'Check local service';
      const localPassed = 'Local service check passed';
      for (const p of pages) {
        assert.equal(await button(p, localCheck).count(), 0);
        assert.equal(await button(p, 'Check room').count(), 0);
      }
      if (relay) {
        await click(b, 'Decline upload check');
        for (const p of pages)
          await hosts(p).getByText('Upload check declined', { exact: true })
            .waitFor({ timeout: 6000 });
      } else {
        await approveProbe(b, allowUpload, 'Upload check passed', 3_900_000);
        // All three Homes use the same configuration. Only the volunteer
        // can check this computer, with a new decision after the upload.
        const status = [1, 'POST', { op: 'status' }];
        if (forwarderBinary) {
          await click(b, localCheck);
          await hosts(b).getByText(/LiveKit briefly on this computer only/).waitFor({ timeout: 6000 });
          for (const p of [a, c])
            assert.equal(await button(p, 'Allow local check').count(), 0);
          await click(b, 'Cancel local check');
          await click(b, localCheck);
          await button(b, 'Allow local check').waitFor({ timeout: 6000 });
          assert.deepEqual(forwarderPosts, [status]);
          await click(b, 'Allow local check');
          await b.getByText(localPassed, { exact: true }).waitFor({ timeout: 15000 });
          assert.deepEqual(forwarderPosts, [
            status, [1, 'POST', { op: 'check', approved: true }],
          ]);
        } else {
          await b.getByText(/LiveKit isn’t set up on this Home/).waitFor({ timeout: 6000 });
          assert.equal(await button(b, localCheck).count(), 0);
          assert.deepEqual(forwarderPosts, [status]);
        }
        for (const p of [a, c]) {
          assert.equal(await button(p, localCheck).count(), 0);
          assert.equal(await p.getByText(localPassed).count(), 0);
          assert.equal(await p.getByText(/LiveKit isn’t set up on this Home/).count(), 0);
        }
        if (room) await checkRoom();
        else {
          for (const p of pages) assert.equal(await button(p, 'Check room').count(), 0);
        }
      }
      // Keep the ordinary media-free review assertions independent of the
      // separate call. Exercise this path on a dedicated run with fake devices.
      const mediaMode = process.env.CG_ROOM_MEDIA;
      if (room && mediaMode) {
        const audio = mediaMode === 'audio';
        for (const p of pages) await p.evaluate(() => { window.media = []; });
        assert.equal(await attemptCount(), chatConnections);
        for (const p of pages)
          assert.equal(await p.evaluate(() => window.deviceRequests), 0);
        await a
          .getByText('Call through the family service', { exact: true })
          .click();
        await click(
          a,
          audio
            ? 'Invite via service · Microphone'
            : 'Invite via service · Mic and camera',
        );
        for (const p of [b, c]) {
          await button(p, 'Join via service · Microphone').waitFor({
            timeout: 5000,
          });
          assert.equal(await button(p, 'Join with microphone').count(), 0);
          assert.equal(
            await button(p, 'Join via service · Mic and camera').count(),
            audio ? 0 : 1,
          );
          await room.checkPrivate(p);
        }
        await click(b, 'Join via service · Microphone');
        for (const p of pages)
          assert.equal(await p.evaluate(() => window.deviceRequests), 0);
        await room.checkEmpty();
        if (mediaMode === 'decline') {
          await click(c, 'Decline call');
          for (const p of pages) {
            await p
              .getByText('Group call ended.', { exact: true })
              .waitFor({ timeout: 5000 });
            assert.equal(await p.evaluate(() => window.deviceRequests), 0);
            assert.ok(await field(p, 'Message everyone').isEditable());
          }
          await room.checkEmpty();
          t.diagnostic('Decline prevented capture and forwarding.');
          return;
        }
        await click(
          c,
          audio
            ? 'Join via service · Microphone'
            : 'Join via service · Mic and camera',
        );
        const live = 'Group call connected';
        for (const [i, p] of pages.entries()) {
          await p.getByText(live, { exact: true }).waitFor({ timeout: 35000 });
          await room.checkPrivate(p);
          const observed = await p.evaluate(() =>
            window.captures.map((stream) =>
              stream
                .getTracks()
                .map((t) => [t.kind, t.enabled])
                .sort(),
            ),
          );
          assert.deepEqual(
            observed,
            audio || i === 1
              ? [[['audio', true]]]
              : [
                  [
                    ['audio', true],
                    ['video', true],
                  ],
                ],
          );
          assert.equal(
            await p.locator('.group-tile').count(),
            audio || i === 1 ? 2 : 3,
          );
        }
        if (!audio)
          for (const p of pages)
            await p.waitForFunction(
              () => {
                const pictures = [
                  ...document.querySelectorAll('.group-tile video'),
                ];
                return (
                  pictures.length === 2 &&
                  pictures.every((v) => v.videoWidth > 0 && !v.paused)
                );
              },
              null,
              { timeout: 8000 },
            );
        if (otherRoom) {
          await click(c, 'Mute microphone');
          const nextHost = guestHost ? c : a;
          const name = guestHost ? 'Blue Sky' : 'Red River';
          // A busy host may explicitly fail the timed upload probe. Only
          // that result allows one fresh review, including every vote.
          for (let attempt = 0; attempt < 2; attempt++) {
            await a.getByText('Check another family host', {exact:true}).click({timeout:6000});
            await click(a, transferVideo ? 'Check for video' : 'Check for audio');
            await volunteer(nextHost,transferVideo ? '20' : '1');
            for (const p of pages) {
              assert.equal(await hosts(p).getByText('Allow Tall Tree to host').count(),0);
              if (p !== nextHost) await allow(p, 'Allow '+name+' to host');
            }
            for (const p of pages) await click(p,'Share choices');
            await click(a, 'Test connection to '+name);
            for (const p of pages) await click(p, consent);
            await click(a, 'Check upload');
            for (const p of pages) await click(p, allowUpload);
            const passed = hosts(nextHost).getByText('Upload check passed', { exact: true });
            const failed = (p) => hosts(p).getByText('Could not verify upload', { exact: true });
            await passed.or(failed(nextHost)).waitFor({ timeout: 30000 });
            if (await passed.isVisible()) break;
            for (const p of pages) {
              await failed(p).waitFor({ timeout: 6000 });
              assert.equal(await button(p, 'Check room').count(), 0);
              assert.ok(await p.getByText(live, { exact: true }).isVisible());
              assert.equal(await p.locator('.group-tile video').count(), 2);
              assert.equal(await p.evaluate(() => window.deviceRequests), 1);
            }
            await otherRoom.checkEmpty();
            assert.equal(attempt, 0, 'Second host upload check failed during the call');
            t.diagnostic('Host upload check failed. Original call held. Starting a new review.');
            await click(a, 'Cancel host check');
            for (const p of pages)
              await hosts(p).waitFor({ state: 'hidden', timeout: 6000 });
          }
          await button(nextHost,'Check room').waitFor({timeout:18000});
          await click(nextHost,'Check room');
          for (const p of pages) await click(p,'Allow room check');
          for (const p of pages) {
            await hosts(p).getByText('Room check passed',{exact:true}).waitFor({timeout:18000});
            await otherRoom.checkPrivate(p);
          }
          // Reject one attempt to open the replacement. Do not drop the
          // current video call or share sound before the last vote.
          const cameraVote = 'Move my audio and camera';
          const propose = async () => {
            await click(a, 'Suggest the second service');
            for (const p of pages) {
              await button(p, 'Move my audio').waitFor({timeout:6000});
              assert.equal(await p.locator('.group-tile video').count(),2);
              assert.equal(await button(p, cameraVote).count(), transferVideo && p !== b ? 1 : 0);
            }
            await click(a, transferVideo ? cameraVote : 'Move my audio');
            await click(b, 'Move my audio');
            await otherRoom.checkEmpty();
          };
          await propose();
          await click(c,'Keep this service');
          for (const p of pages)
            await p.getByText('Staying on the family service.',{exact:true}).waitFor({timeout:6000});
          await otherRoom.checkEmpty();
          await nextHost.evaluate(() => {
            const send = window.fetch;
            window.fetch = async (path, init) => {
              if (path === '/api/visit-service') {
                const { op, alternate } = JSON.parse(init.body);
                if (alternate && op === 'startCall') {
                  window.fetch = send;
                  return new Response('{}', {status:503});
                }
              }
              return send(path,init);
            };
          });
          await propose();
          await click(c,'Move my audio');
          for (const p of pages) {
            await p.getByText('Staying on the family service.',{exact:true}).waitFor({timeout:8000});
            assert.equal(await p.locator('.group-tile video').count(),2);
          }
          await otherRoom.checkEmpty();
          for (const p of pages) await p.evaluate(() => {window.media = [];});
          await propose();
          // With a guest hosting video, the guest chooses audio only. In
          // the other direction exercise two independently approved cameras.
          await click(c, bothCameras ? cameraVote : 'Move my audio');
          for (const p of pages) {
            await p.getByText(transferVideo ? 'Video call moved to the second service.' : 'Audio moved to the second service.',{exact:true}).waitFor({timeout:18000});
            const pictureCount = bothCameras ? 2 : transferVideo ? 1 : 0;
            assert.equal(await p.locator('.group-tile video').count(), pictureCount);
            if (transferVideo) {
              // Inspect only the replacement connections. A disabled camera
              // can still send black frames, so check the sender too.
              await p.waitForFunction(async (remoteCount) => {
                const videos = [...document.querySelectorAll('.group-tile video')];
                if (!videos.every(v => v.videoWidth && !v.paused && v.currentTime > 0))
                  return false;
                const tracks = videos.map(v => v.srcObject.getVideoTracks()[0]);
                const receivers = window.media.flatMap(pc => pc.getReceivers())
                  .filter(r => tracks.includes(r.track));
                if (receivers.length !== remoteCount) return false;
                for (const r of receivers) {
                  const stats = await r.getStats();
                  if (![...stats.values()].some(s => s.type === 'inbound-rtp' &&
                      s.kind === 'video' && s.framesDecoded > 2)) return false;
                }
                return true;
              }, pictureCount - Number(p === a || (bothCameras && p === c)), {timeout:8000});
              const expected = [['audio', p !== c]];
              if (p === a || (bothCameras && p === c)) expected.push(['video', true]);
              assert.deepEqual(await p.evaluate(() =>
                window.media.flatMap(pc => pc.getSenders()
                  .filter(s => s.track?.readyState === 'live')
                  .map(s => [s.track.kind, s.track.enabled])).sort()), expected);
            }
            assert.deepEqual(await p.evaluate(() => [window.deviceRequests,
              window.captures[0].getTracks().every(t=>t.readyState==='ended')]),[1,true]);
            await otherRoom.checkPrivate(p);
          }
          await room.checkEmpty(true);
          await click(c,'Unmute microphone');
          // Each new service connection must carry real synthetic audio.
          // The first service had a different owner, so only the new one
          // can renew from this browser.
          for(const p of pages) await p.waitForFunction(async () => {
            let count=0;
            for(const pc of window.media) {
              if(pc.connectionState!=='connected')continue;
              for(const r of pc.getReceivers()) {
                const stats=await r.getStats();
                if([...stats.values()].some(s=>s.type==='inbound-rtp' &&
                    s.kind==='audio' && s.totalAudioEnergy>0)) count++;
              }
            }
            return count>=2;
          },null,{timeout:9000});
          await nextHost.waitForFunction(()=>window.renewed>0,null,{timeout:12000});
          if (transferVideo) {
            await click(a, 'Turn camera off');
            for (const p of pages)
              await p.waitForFunction(count => document.querySelectorAll('.group-tile video').length === count,
                bothCameras ? 1 : 0, {timeout:5000});
            if (bothCameras) {
              await click(c, 'Turn camera off');
              for (const p of pages)
                await p.locator('.group-tile video').waitFor({state:'detached', timeout:5000});
            }
          }
          if (guestHost) {
            // Losing independent control must close media on the new host.
            await c.evaluate(() => { RTCDataChannel.prototype.send = () => {}; });
          } else await click(b,'End group call');
          for (const p of pages)
            await button(p,'End group call').waitFor({state:'hidden',timeout:9000});
          await otherRoom.checkEmpty(true);
          assert.equal(await field(b,'Message everyone').inputValue(),'unfinished draft');
          assert.deepEqual(errors,[]);
          t.diagnostic('Planned change between two family services passed.');
          return;
        }
        if (!split && ['backup', 'backup-end', 'backup-control'].includes(mediaMode)) {
          const allow = 'Allow automatic audio';
          const ready = 'Backup audio ready.';
          const peers = () => Promise.all(
            pages.map((p) => p.evaluate(() => window.media.length)),
          );
          const before = await peers();
          const ask = async () => {
            await a.getByText('Change call route', { exact: true }).click();
            await click(a, 'Prepare backup audio');
            await click(b, allow);
          };
          await ask();
          await click(c, 'Stay on service');
          for (const p of pages)
            await p.getByText('Staying on the family service.', { exact: true }).waitFor();
          assert.deepEqual(await peers(), before);
          const prepare = async () => {
            await ask();
            await click(c, allow);
            for (const p of pages) {
              await p.getByText(ready, { exact: true }).waitFor({ timeout: 16000 });
              assert.deepEqual(await p.evaluate(() => window.media.slice(-2).map(
                pc => pc.getSenders().map(s => [s.track?.kind, s.track?.enabled]),
              )), [[['audio', false]], [['audio', false]]]);
              assert.equal(await p.locator('.group-tile video').count(), 2);
            }
          };
          await prepare();
          await click(b, 'Remove backup');
          for (const p of pages) {
            await p.getByText('Staying on the family service.', { exact: true }).waitFor();
            assert.ok(await p.evaluate(() =>
              window.media.slice(-2).every(pc => pc.connectionState === 'closed'),
            ));
          }
          await prepare();
          await click(c, 'Mute microphone');
          // Observe even a very brief activation before hangup or a failed
          // recovery. Looking only at final track state could miss a leak.
          for (const p of pages)
            await p.evaluate(() => {
              const backup = window.media.at(-1).getSenders()[0].track;
              const enabled = Object.getOwnPropertyDescriptor(
                MediaStreamTrack.prototype, 'enabled',
              );
              window.activated = false;
              Object.defineProperty(backup, 'enabled', {
                get() { return enabled.get.call(this); },
                set(value) {
                  if (value) window.activated = true;
                  enabled.set.call(this, value);
                },
              });
            });
          if (mediaMode === 'backup-control') {
            // Simulate a one-way chat outage along with loss of the service.
            await c.evaluate(() => { RTCDataChannel.prototype.send = () => {}; });
            await room.disconnect();
          }
          if (mediaMode === 'backup') {
            await room.crash();
            for (const p of pages) {
              await p.getByText('Backup audio connected.', { exact: true }).waitFor({timeout: 15000});
              assert.equal(await p.locator('.group-tile video').count(), 0);
              assert.deepEqual(await p.evaluate(() => [
                window.deviceRequests,
                window.captures[0].getTracks().every(t => t.readyState === 'ended'),
                window.media.slice(-2).map(pc => pc.getSenders()[0].track.enabled),
              ]), [1, true, [p !== c, p !== c]]);
            }
            await click(c, 'Unmute microphone');
            for (const p of [a, b]) {
              await p.waitForFunction(async () => {
                const pc = window.media.at(-1);
                const stats = await pc.getReceivers()[0].getStats();
                return [...stats.values()].some(s =>
                  s.type === 'inbound-rtp' && s.kind === 'audio' && s.totalAudioEnergy > 0,
                );
              }, null, {timeout: 8000});
            }
            // Keep talking past the first control deadline. A watchdog
            // that always times out would also pass the outage check below.
            await new Promise((resolve) => setTimeout(resolve, 6000));
            for (const p of pages) {
              assert.ok(await button(p, 'End group call').isVisible());
              assert.ok(await p.evaluate(() => window.media.slice(-2).every(
                pc => pc.connectionState === 'connected' && pc.getSenders()[0].track.enabled,
              )));
            }
            // The family service is gone. The live direct microphones must
            // still stop if one side of the independent control link stalls.
            await c.evaluate(() => { RTCDataChannel.prototype.send = () => {}; });
          }
          if (mediaMode === 'backup-end') await click(b, 'End group call');
          for (const p of pages) {
            await button(p, 'End group call').waitFor({ state: 'hidden', timeout: 8000 });
            assert.equal(await p.evaluate(() => window.activated), mediaMode === 'backup');
            assert.ok(await p.evaluate(() =>
              window.media.slice(-2).every(pc => pc.connectionState === 'closed') &&
              window.captures[0].getTracks().every(t => t.readyState === 'ended'),
            ));
          }
          assert.equal(await field(b, 'Message everyone').inputValue(), 'unfinished draft');
          if (mediaMode !== 'backup') await room.checkEmpty(true);
          assert.deepEqual(errors, []);
          t.diagnostic('Approved backup audio: ' + mediaMode);
          return;
        }
        if (!split && mediaMode === 'video-move') {
          const propose = async () => {
            await a.getByText('Change call route', { exact: true }).click();
            await click(a, 'Suggest direct video');
            await button(b, 'Agree with microphone only').waitFor({ timeout: 5000 });
            assert.equal(await button(b, 'Agree with mic and camera').count(), 0);
          };
          // A camera withdrawal after voting must cancel the pending move.
          const count = () =>
            Promise.all(pages.map((p) => p.evaluate(() => window.media.length)));
          const prior = await count();
          await propose();
          await click(c, 'Agree with mic and camera');
          await click(c, 'Turn camera off');
          for (const p of pages)
            await p
              .getByText('Staying on the family service.', { exact: true })
              .waitFor({ timeout: 5000 });
          assert.deepEqual(await count(), prior);
          await propose();
          assert.equal(await button(c, 'Agree with mic and camera').count(), 0);
          await click(b, 'Agree with microphone only');
          await click(c, 'Mute microphone');
          await click(c, 'Agree with microphone only');
          for (const p of pages) {
            await p
              .getByText('Direct video connected.', { exact: true })
              .waitFor({ timeout: 15000 });
            assert.deepEqual(
              await p.evaluate(() => [
                window.deviceRequests,
                window.captures[0].getTracks().every((t) => t.readyState === 'ended'),
                window.media.slice(-2).map((pc) =>
                  pc
                    .getSenders()
                    .filter((s) => s.track)
                    .map((s) => [s.track.kind, s.track.enabled])
                    .sort(),
                ),
              ]),
              [
                1,
                true,
                Array(2).fill(
                  p === a
                    ? [
                        ['audio', true],
                        ['video', true],
                      ]
                    : [['audio', p !== c]],
                ),
              ],
            );
          }
          await room.checkEmpty(true);
          for (const p of [b, c])
            await p.waitForFunction(
              async () => {
                const player = document.querySelector('.group-tile video');
                if (!player?.videoWidth || player.paused) return false;
                const track = player.srcObject.getVideoTracks()[0];
                const receiver = window.media
                  .slice(-2)
                  .flatMap((pc) => pc.getReceivers())
                  .find((r) => r.track === track);
                if (!receiver) return false;
                const stats = await receiver.getStats();
                return [...stats.values()].some(
                  (s) =>
                    s.type === 'inbound-rtp' &&
                    s.kind === 'video' &&
                    s.framesDecoded > 2,
                );
              },
              null,
              { timeout: 8000 },
            );
          await click(a, 'Turn camera off');
          for (const p of pages)
            await p.waitForFunction(
              () => !document.querySelector('.group-tile video'),
              null,
              { timeout: 5000 },
            );
          assert.equal(
            await field(b, 'Message everyone').inputValue(),
            'unfinished draft',
          );
          await click(b, 'End group call');
          for (const p of pages) {
            await button(p, 'End group call').waitFor({
              state: 'hidden',
              timeout: 8000,
            });
            assert.ok(
              await p.evaluate(() =>
                window.media.slice(-2).every((pc) => pc.connectionState === 'closed'),
              ),
            );
          }
          assert.deepEqual(errors, []);
          t.diagnostic(
            'Direct video preserved mute and camera withdrawal, both receivers decoded the moved video.',
          );
          return;
        }
        if (!split) {
          const screen = await linkGroupTV(
            audio ? 'groupLive' : 'groupLiveVideo',
          );
          await c.getByText(/family service operator can hear or see/).waitFor({
            timeout: 5000,
          });
          await approvePlayback(screen);
          await frames(screen.tv, !audio);
          if (mediaMode === 'loss') {
            // Interrupt an approved TV camera replacement before the sender
            // can publish it. Releasing the late promise cannot revive capture.
            const prior = await Promise.all(
              pages.map((p) => p.evaluate(() => window.media.length)),
            );
            await c.evaluate(() => {
              const proto = RTCRtpSender.prototype;
              const replace = proto.replaceTrack;
              proto.replaceTrack = async function (track) {
                if (track?.kind === 'video') {
                  proto.replaceTrack = replace;
                  window.heldCamera = track;
                  await new Promise((resolve) => {
                    window.resumeCamera = resolve;
                  });
                }
                return replace.call(this, track);
              };
            });
            screen.input('requestCamera');
            await click(c, 'Allow TV camera once');
            await c.waitForFunction(() => window.heldCamera?.enabled === false, null, {
              timeout: 5000,
            });
            await room.disconnect();
            for (const p of pages) {
              await button(p, 'End group call').waitFor({
                state: 'hidden',
                timeout: 9000,
              });
              assert.ok(
                await p.evaluate(() =>
                  window.captures.every((s) =>
                    s.getTracks().every((t) => t.readyState === 'ended'),
                  ),
                ),
              );
            }
            await c.evaluate(() => window.resumeCamera());
            await c.waitForFunction(
              () =>
                !window.heldCamera.enabled && window.heldCamera.readyState === 'ended',
              null,
              { timeout: 3000 },
            );
            assert.deepEqual(
              await Promise.all(pages.map((p) => p.evaluate(() => window.media.length))),
              prior,
            );
            assert.equal(
              await field(b, 'Message everyone').inputValue(),
              'unfinished draft',
            );
            // The organizer can ask for an ordinary call on the same chat.
            // Even after a failure the original agreement is not reusable.
            await click(a, inviteAudio);
            await click(b, voice);
            for (const p of pages)
              assert.equal(await p.evaluate(() => window.deviceRequests), 1);
            await click(c, voice);
            for (const p of pages) {
              await p.getByText(live, { exact: true }).waitFor({ timeout: 25000 });
              assert.equal(await p.evaluate(() => window.deviceRequests), 2);
            }
            await click(b, 'End group call');
            for (const p of pages) {
              await button(p, 'End group call').waitFor({
                state: 'hidden',
                timeout: 7000,
              });
              assert.ok(
                await p.evaluate(() =>
                  window.captures.every((s) =>
                    s.getTracks().every((t) => t.readyState === 'ended'),
                  ),
                ),
              );
            }
            await room.checkEmpty(true);
            assert.deepEqual(errors, []);
            t.diagnostic(
              'Room loss during TV camera replacement stopped capture. Fresh direct consent passed.',
            );
            return;
          }
          if (audio) {
            await handOverMic(screen, 1);
            assert.equal(await screen.act('leave'), 'closed');
            await restoredMic(1);
            await click(c, 'Unmute microphone');
          } else {
            const sending = await handOverCamera(screen, 1);
            try {
              assert.equal(await screen.act('leave'), 'closed');
              await remoteSound(false);
              await button(c, 'Turn camera off').waitFor({
                state: 'hidden',
                timeout: 5000,
              });
              for (const p of pages)
                await p.waitForFunction(
                  () => document.querySelectorAll('.group-tile video').length === 1,
                  null,
                  { timeout: 5000 },
                );
            } finally {
              clearInterval(sending);
            }
          }
          for (const p of pages)
            assert.equal(await p.evaluate(() => window.deviceRequests), 1);
        }
        await click(c, 'Mute microphone');
        if (!audio) await click(a, 'Turn camera off');
        assert.equal(
          await c.evaluate(
            () => window.captures[0].getAudioTracks()[0].enabled,
          ),
          false,
        );
        if (!audio)
          assert.equal(
            await a.evaluate(
              () => window.captures[0].getVideoTracks()[0].readyState,
            ),
            'ended',
          );
        await b.waitForFunction((min) => window.renewed >= min, audio ? 6 : 1, {
          timeout: audio ? 45000 : 12000,
        });
        for (const p of pages)
          assert.ok(await button(p, 'End group call').isVisible());
        if (!split && audio) {
          const request = async () => {
            await a.getByText('Change call route', { exact: true }).click();
            await click(a, 'Suggest direct audio');
            await click(b, 'Agree to direct audio');
          };
          const stay = async () => {
            for (const p of pages) {
              await p
                .getByText('Staying on the family service.', { exact: true })
                .waitFor({ timeout: 5000 });
              assert.equal(
                await p.evaluate(
                  () => window.captures[0].getAudioTracks()[0].readyState,
                ),
                'live',
              );
            }
          };
          const count = () =>
            Promise.all(pages.map((p) => p.evaluate(() => window.media.length)));
          const before = await count();
          await request();
          await click(c, 'Stay on service');
          await stay();
          assert.deepEqual(await count(), before);
          // Make the first new direct route unavailable. Old audio stays put.
          await a.evaluate(() => {
            const proto = RTCPeerConnection.prototype;
            const describe = proto.setLocalDescription;
            proto.setLocalDescription = async () => {
              proto.setLocalDescription = describe;
              throw Error('Unavailable test path');
            };
          });
          await request();
          await click(c, 'Agree to direct audio');
          await stay();
          assert.ok((await count())[0] > before[0]);
          await request();
          await click(c, 'Agree to direct audio');
          for (const p of pages) {
            await p
              .getByText('Direct audio connected.', { exact: true })
              .waitFor({ timeout: 15000 });
            assert.deepEqual(
              await p.evaluate(() => [
                window.deviceRequests,
                window.captures[0].getAudioTracks()[0].readyState,
                window.media.slice(-2).map((pc) => pc.getSenders()[0]?.track?.enabled),
              ]),
              [1, 'ended', [p !== c, p !== c]],
            );
          }
          await room.checkEmpty(true);
          await remoteSound(false);
          await click(c, 'Unmute microphone');
          // A successful switch needs audible sound from the moved source
          // at both other Homes after unmuting, even with new sender IDs.
          for (const p of [a, b])
            await p.waitForFunction(
              async () => {
                const tile = [...document.querySelectorAll('.group-tile')].at(-1);
                const track = tile.querySelector('audio').srcObject.getAudioTracks()[0];
                const receiver = window.media
                  .slice(-2)
                  .flatMap((pc) => pc.getReceivers())
                  .find((r) => r.track === track);
                if (!receiver) return false;
                const stats = await receiver.getStats();
                return [...stats.values()].some(
                  (s) =>
                    s.type === 'inbound-rtp' &&
                    s.kind === 'audio' &&
                    s.totalAudioEnergy > 0,
                );
              },
              null,
              { timeout: 5000 },
            );
          await click(c, 'Mute microphone');
          t.diagnostic(
            'Direct audio move kept mute, required every vote and survived a failed test path.',
          );
        }
        if (tlsRoom) {
          await c.evaluate(() => {
            RTCDataChannel.prototype.send = () => {};
          });
        } else await click(b, 'End group call');
        for (const p of pages) {
          await button(p, 'End group call').waitFor({
            state: 'hidden',
            timeout: 9000,
          });
          assert.ok(
            await p.evaluate(() =>
              window.captures.every((s) =>
                s.getTracks().every((t) => t.readyState === 'ended'),
              ),
            ),
          );
          assert.ok(await field(p, 'Message everyone').isEditable());
        }
        assert.equal(
          await field(b, 'Message everyone').inputValue(),
          'unfinished draft',
        );
        await room.checkEmpty(true);
        assert.deepEqual(errors, []);
        t.diagnostic(
          'VISIT_SERVICE_CALL ' +
            JSON.stringify({
              homes: 3,
              video: audio ? 0 : 2,
              microphones: 3,
              renewed: true,
              stalled: tlsRoom,
              tvSource: split ? null : audio ? 'microphone' : 'camera',
              passed: true,
            }),
        );
        return;
      }
      const requests = await withdraw(b);
      assert.equal(await attemptCount(), chatConnections);
      if (!room) assert.deepEqual(roomStarts, []);
      else if (declinedRoom) t.diagnostic('One decline prevented room startup.');
      else if (stalledChat) t.diagnostic('One-way chat loss prevented room startup.');
      else if (interruptedRoom) t.diagnostic('One-way chat loss closed a verified room.');
      else if (blockedRoom) t.diagnostic('Blocked room closed. Chat and draft intact.');
      else t.diagnostic('VISIT_ROOM_CHECK ' + JSON.stringify({
        homes: pages.length, host: 1, devices: requests, passed: true,
      }));
      if (relay) assert.deepEqual(forwarderPosts, []);
      else if (forwarderBinary)
        t.diagnostic('VISIT_LOCAL_FORWARDER ' + JSON.stringify({
          homes: pages.length, host: 1, devices: requests, checks: 1, passed: true,
        }));
      t.diagnostic('VISIT_HOST_PROBE ' + JSON.stringify({
        homes: pages.length, host: 1, devices: requests, passed: true,
      }));
      if (!relay) {
        assert.equal(forwarderPosts.length, forwarderBinary ? 2 : 1);
        t.diagnostic('VISIT_ROOM_CONSENT ' + JSON.stringify({
          homes: pages.length, host: 1, devices: requests, automaticStarts: 0,
        }));
        t.diagnostic('VISIT_SERVICE_PRIVACY ' + JSON.stringify({
          homes: pages.length, host: 1, devices: requests, automaticStarts: 0, private: true,
        }));
        t.diagnostic('VISIT_HOST_UPLOAD ' + JSON.stringify({
          homes: pages.length, host: 1, devices: requests, passed: true,
        }));
      }
    }
    if (tlsRoom) {
      assert.deepEqual(errors, []);
      assert.equal(roomStarts.length, stalledChat || declinedRoom ? 0 : 1);
      return;
    }
    await planHosts('audio');
    await volunteer(b, '1');
    await allow(a, 'Allow Tall Tree to host');
    await click(a, 'Share choices');
    await click(b, 'Share choices');
    await click(c, 'Allow no hosts');
    for (const p of pages) {
      await hosts(p)
        .getByText('No Home qualified.', { exact: true })
        .waitFor({ timeout: 6000 });
      assert.equal(await hosts(p).getByRole('listitem').count(), 0);
    }
    const devices = await withdraw(c);
    assert.equal(await attemptCount(), chatConnections);
    t.diagnostic('VISIT_HOST_REVIEW ' + JSON.stringify({
      homes: pages.length, video: [1], audio: [], withdrawn: true, devices,
    }));
    // Inspect the private review before either side can open a device.
    // Count requests, including ones still waiting for permission.
    async function reviewCall(p, video) {
      await button(p, p === a ? inviteVideo : 'Decline call').waitFor({
        timeout: 6000,
      });
      const text = (await panel(p).innerText()).replace(/\s+/g, ' ');
      assert.equal(text.includes('Only your chosen family relay'), !!relay);
      assert.equal(text.includes('Direct calls share network addresses'), !relay);
      assert.ok(text.includes('a separate stream to each of the other 2 Homes'));
      assert.ok(text.includes('Plan for 0.2 Mbps upload with your microphone alone'));
      assert.equal(text.includes('or 5.2 Mbps with your mic and camera'), video);
      assert.equal(text.match(/Mbps/g)?.length, video ? 2 : 1);
      assert.ok(text.includes('Devices start only after everyone agrees'));
      assert.deepEqual(
        await Promise.all(
          pages.map((page) => page.evaluate(() => window.deviceRequests)),
        ),
        noCapture,
      );
    }
    await reviewCall(a, true);
    assert.deepEqual(await counts(), noCapture);
    for (const p of pages)
      await p.evaluate(() => {
        window.media = [];
      });
    // A connected TV may request one call. The private Home approves
    // the exact choice. The TV gets no session, text, aliases or codes.
    const inspectTV = async (tv) => {
      assert.ok(
        await tv.evaluate(
          () =>
            !window.opener &&
            !sessionStorage.getItem('home') &&
            !location.hash &&
            !document.querySelector('input,textarea,a,audio') &&
            !/possible hosts|volunteer this Home|share choices/i.test(document.body.innerText) &&
            !/Red River|Tall Tree|Blue Sky|Private|Hello|Last line|unfinished|Evening chat|crux-chat|[0-9]{4}/i.test(
              document.body.innerText,
            ) &&
            !/Mbps|family relay|network addresses|separate stream|other \d+ Homes/i.test(
              document.body.innerText,
            ),
        ),
      );
    };
    const launchTV = async (p) => {
      const details = panel(p).locator('details');
      if (!(await details.evaluate((el) => el.open)))
        await details.locator('summary').click();
      const open = p.waitForEvent('popup', { timeout: 6000 });
      await click(p, 'Open group TV window');
      const tv = await open;
      await tv.getByRole('status').waitFor({ timeout: 6000 });
      await inspectTV(tv);
      assert.ok(await p.evaluate(() => !!sessionStorage.getItem('home')));
      return tv;
    };
    const closedTV = async (tv) => {
      if (!tv.isClosed()) await tv.waitForEvent('close', { timeout: 6000 });
    };
    if (!relay) {
      const expired = await launchTV(a);
      await click(expired, 'Request audio');
      await a.evaluate(() => {
        window.normalNow = Date.now;
        Date.now = () => window.normalNow() + 61000;
      });
      await click(a, 'Start audio on TV');
      await a.evaluate(() => {
        Date.now = window.normalNow;
      });
      await closedTV(expired);
      assert.equal(await button(c, voice).count(), 0);
    }
    // Pairing work can begin during group chat. Even a complete code
    // cannot grant control until a private click in this exact live call.
    async function prepareGroupTV(remember = false, owner = c) {
      const tv = await require('./visit-lan.test.cjs').sharedTV(t);
      await button(owner, 'Set up TV before call').waitFor({ timeout: 5000 });
      await click(owner, 'Set up TV before call');
      await click(owner, '127.0.0.1');
      const address = owner.locator('strong').filter({ hasText: /^127\.0\.0\.1:\d+$/ });
      const { id, code } = await tv.enter(await address.innerText(), remember ? 'pair' : 'start');
      await owner.getByLabel('Eight digits on your TV').fill(code);
      await owner.getByText(/Allow controls once the group call connects/).waitFor({ timeout: 5000 });
      assert.equal(await button(owner, 'Allow this TV once').count(), 0);
      assert.equal(await button(owner, 'Remember TV for one return').count(), 0);
      assert.deepEqual(tv.remote, []);
      return { tv, id, code };
    }
    const cancelledTV = !split && await prepareGroupTV();
    const refused = relay ? null : await launchTV(b);
    if (!split && !relay) {
      const { tv } = await prepareGroupTV(false, a);
      await click(a, 'Let TV request a group call');
      const act = await tv.offer('chooseCall');
      assert.equal(await act('requestVideo'), 'reviewVideo');
      await button(a, 'Invite group with video').waitFor({ timeout: 5000 });
      assert.equal(await button(c, voice).count(), 0);
      assert.deepEqual(await counts(), noCapture);
      await click(a, 'Invite group with video');
      await tv.closed();
    } else await click(a, inviteVideo);
    await reviewCall(b, true);
    if (refused) {
      await click(refused, 'Request video');
      await button(b, 'Join video on TV').waitFor({ timeout: 6000 });
      await inspectTV(refused);
    } else await click(b, voice);
    await click(c, 'Decline call');
    if (cancelledTV) {
      await button(c, 'Set up TV before call').waitFor({ timeout: 5000 });
      assert.equal(await c.getByLabel('Eight digits on your TV').count(), 0);
      assert.deepEqual(cancelledTV.tv.remote, []);
    }
    if (refused) {
      await closedTV(refused);
      assert.equal(await button(b, 'Join video on TV').count(), 0);
    }
    for (const p of pages)
      await panel(p).getByText('Group call ended.').waitFor({ timeout: 5000 });
    assert.deepEqual(await counts(), noCapture);
    // A waiting organizer wakes after consent expired. The queued
    // replies must not start microphones, even before the timer fires.
    await click(a, inviteAudio);
    await reviewCall(c, false);
    await click(b, voice);
    await panel(a)
      .getByText(/2 of 3 agreed/)
      .waitFor({ timeout: 6000 });
    await a.evaluate(() => {
      window.normalNow = Date.now;
      Date.now = () => window.normalNow() + 61000;
    });
    await click(c, voice);
    await panel(a)
      .getByText(/Call timed out/)
      .waitFor({ timeout: 6000 });
    await a.evaluate(() => {
      Date.now = window.normalNow;
    });
    for (const p of [b, c])
      await panel(p).getByText('Group call ended.').waitFor({ timeout: 6000 });
    assert.deepEqual(await counts(), noCapture);
    // Cancel with a device prompt outstanding. The late track must be
    // released and must never enter a later call.
    await b.evaluate(() => {
      window.delay = true;
    });
    await click(a, inviteAudio);
    const prompting = relay ? null : await launchTV(b);
    if (prompting) {
      await button(prompting, 'Request audio').waitFor({ timeout: 6000 });
      assert.equal(await button(prompting, 'Request video').count(), 0);
      await click(prompting, 'Request audio');
      await click(b, 'Join audio on TV');
    } else await click(b, voice);
    assert.equal(await button(c, camera).count(), 0);
    await click(c, voice);
    for (const p of pages)
      await p.waitForFunction(() => window.captures.length === 1, null, {
        timeout: 9000,
      });
    if (prompting) await prompting.close();
    else await click(b, 'Cancel group call');
    await panel(b).getByText('Group call ended.').waitFor({ timeout: 6000 });
    await b.evaluate(() => window.release());
    const released = async (p) =>
      p.waitForFunction(
        () =>
          window.captures.every((s) =>
            s.getTracks().every((t) => t.readyState === 'ended'),
          ) && window.media.every((pc) => pc.connectionState === 'closed'),
        null,
        { timeout: 8000 },
      );
    for (const p of pages) {
      await released(p);
      assert.equal(await p.evaluate(() => window.media.length), 0);
    }
    const prepared = !split && await prepareGroupTV(true);
    const hostTV = relay ? null : await launchTV(a);
    if (hostTV) {
      await click(hostTV, 'Request video');
      assert.equal(await button(c, voice).count(), 0);
      await click(a, 'Start video on TV');
    } else await click(a, inviteVideo);
    await click(c, camera);
    assert.equal(await button(c, 'Use a Crux Garden TV').count(), 0);
    assert.equal(await button(c, 'Remember TV for one return').count(), 0);
    const guestTV = relay ? null : await launchTV(b);
    if (guestTV) {
      await click(guestTV, 'Request audio');
      await button(b, 'Join audio on TV').waitFor({ timeout: 6000 });
      await inspectTV(guestTV);
      assert.equal(await button(b, 'Join video on TV').count(), 0);
      assert.equal(await guestTV.locator('video').count(), 0);
    }
    assert.deepEqual(await counts(), [1, 1, 1]);
    await click(b, guestTV ? 'Join audio on TV' : voice);
    async function connected() {
      for (const p of pages)
        await panel(p)
          .getByText('Group call connected', { exact: true })
          .waitFor({ timeout: 30000 });
    }
    await connected();
    const tracks = await Promise.all(
      pages.map((p) =>
        p.evaluate(() =>
          window.captures
            .at(-1)
            .getTracks()
            .map((t) => t.kind)
            .sort(),
        ),
      ),
    );
    assert.deepEqual(tracks, [
      ['audio', 'video'],
      ['audio'],
      ['audio', 'video'],
    ]);
    for (const [i, p] of pages.entries()) {
      assert.equal(await p.evaluate(() => window.media.length), 2);
      await p.waitForFunction(
        () =>
          Array.from(document.querySelectorAll('.group-tile video')).length ===
            2 &&
          Array.from(document.querySelectorAll('.group-tile video')).every(
            (v) => v.videoWidth > 0 && !v.paused,
          ),
        null,
        { timeout: 10000 },
      );
      assert.equal(await panel(p).locator('audio').count(), i === 1 ? 0 : 1);
      const paths = await p.evaluate(async () =>
        Promise.all(
          window.media.map(async (pc) => {
            const stats = await pc.getStats();
            const transports = [...stats.values()].filter(
              (s) => s.selectedCandidatePairId,
            );
            if (pc.getConfiguration().bundlePolicy !== 'max-bundle' || transports.length !== 1)
              throw Error('Expected one bundled media transport per peer');
            const [t] = transports;
            const pair = stats.get(t.selectedCandidatePairId);
            const local = stats.get(pair.localCandidateId);
            const remote = stats.get(pair.remoteCandidateId);
            return [
              local.candidateType,
              remote.candidateType,
              local.relayProtocol ?? 'none',
            ];
          }),
        ),
      );
      for (const path of paths)
        assert.deepEqual(
          path,
          relay
            ? ['relay', 'relay', transport]
            : ['host', 'host', 'none'],
        );
    }
    const gallery = async (tv, count) => {
      await tv.waitForFunction(
        (n) => {
          const videos = [...document.querySelectorAll('video')];
          return (
            videos.length === n &&
            videos.every(
              (v) =>
                v.videoWidth > 0 &&
                v.clientHeight > 0 &&
                v.muted &&
                !v.paused &&
                v.srcObject.getAudioTracks().length === 0,
            )
          );
        },
        count,
        { timeout: 10000 },
      );
      await inspectTV(tv);
    };
    if (guestTV && hostTV) {
      await gallery(hostTV, 1);
      await gallery(guestTV, 2);
      await guestTV.evaluate(standardPad);
      await guestTV.evaluate(async () => {
        await window.hold(-1);
        for (
          let i = 0;
          i < 8 && document.activeElement.innerText !== 'Mute';
          i++
        ) {
          await window.hold(13);
          await window.hold(-1);
        }
        if (document.activeElement.innerText !== 'Mute')
          throw Error('TV focus missed mute');
        await window.hold(0);
        await window.hold(-1);
      });
      await button(b, 'Unmute microphone').waitFor({ timeout: 6000 });
      assert.equal(await button(guestTV, 'Unmute').count(), 0);
      assert.equal(await button(guestTV, 'Turn camera off').count(), 0);
      assert.equal(
        await b.evaluate(
          () => window.captures.at(-1).getAudioTracks()[0].enabled,
        ),
        false,
      );
    }
    // Once the personal Home has approved media, exercise the actual
    // gamepad focus order. Keep pointer coverage in both relay runs.
    if (!relay) await c.evaluate(standardPad);
    const press = (index) =>
      c.evaluate(async (i) => {
        await window.hold(-1);
        await window.hold(i);
        await window.hold(-1);
      }, index);
    async function selectControl(name) {
      if (relay) return click(c, name);
      for (let i = 0; i < 20; i++) {
        const focused = await button(c, name).evaluate(
          (el) => document.activeElement === el,
        );
        if (focused) return press(0);
        await press(13);
      }
      assert.fail('Controller could not reach ' + name);
    }
    await selectControl('Mute microphone');
    async function linkGroupTV(stage, setup) {
      const tv = setup?.tv || await require('./visit-lan.test.cjs').sharedTV(t);
      const digits = c.getByLabel('Eight digits on your TV');
      let id;
      if (setup) {
        assert.deepEqual(tv.remote, []);
        assert.deepEqual(tv.status, []);
        id = setup.id;
        if (setup.code) {
          assert.equal(await digits.inputValue(), setup.code);
          await click(c, 'Remember TV for one return');
          await tv.remembered(id);
        } else {
          assert.equal(await digits.count(), 0);
          if (setup.act) {
            assert.equal(await setup.act('poll'), 'waitingGroup');
            await click(c, 'Allow linked TV controls');
            await c.getByText('TV linked for this group call.', { exact: true }).waitFor({ timeout: 5000 });
          } else await click(c, 'Allow this TV once');
        }
      } else {
        await click(c, 'Use a Crux Garden TV');
        await button(c, '127.0.0.1').waitFor({ timeout: 5000 });
        assert.equal(await button(c, 'Use recent TV').count(), 0);
        await click(c, '127.0.0.1');
        const addr = c.locator('strong').filter({ hasText: /^127\.0\.0\.1:\d+$/ });
        const entered = await tv.enter(await addr.innerText());
        id = entered.id;
        await digits.fill(entered.code);
        assert.equal(await button(c, 'Remember TV for one return').count(), 0);
        await click(c, 'Allow this TV once');
      }
      const act = setup?.act || await tv.offer(stage);
      if (setup?.act) assert.equal(await act('poll'), stage);
      remoteStages.push(stage);
      await button(c, 'Disconnect TV').waitFor({ timeout: 5000 });
      const input = (action, data) => tv.tv.visitLink({ id, action, data });
      return { tv, act, input, watch: () => input('watch') };
    }
    async function approvePlayback({ tv, watch }) {
      await remoteSound(false);
      const play = 'Play group call on TV';
      assert.equal(await button(c, play).count(), 0);
      watch();
      await button(c, play).waitFor({ timeout: 5000 });
      assert.deepEqual(tv.status, []);
      await click(c, play);
      await c.getByText('Group call playing on TV.', { exact: true }).waitFor({ timeout: 5000 });
      await remoteSound(true);
    }
    async function frames(tv, picture) {
      const until = Date.now() + 4500;
      let audio = 0, video = 0;
      while (Date.now() < until) {
        for (const packet of tv.status.splice(0)) {
          assert.equal(packet.state, 'media');
          if (packet.audio) {
            assert.equal(Buffer.from(packet.audio, 'base64').length, 2400);
            audio++;
          } else if (packet.video) {
            assert.ok(picture);
            assert.equal(Buffer.from(packet.video, 'base64').readUInt16BE(), 0xffd8);
            video++;
          } else assert.ok(packet.clear);
        }
        if (audio >= 3 && (!picture || video >= 2)) return;
        await new Promise(resolve => setTimeout(resolve, 40));
      }
      assert.fail('Missing group playback frames');
    }
    // A private TV preview must not become a group picture. Verify the
    // decoded image at both other Homes after the TV shares its camera.
    async function handOverCamera({ tv, act, input }, senders = 2) {
      const allow = button(c, 'Allow TV camera once');
      const state = () => c.evaluate(() => {
        const local = window.captures.at(-1);
        const [original] = local.getVideoTracks();
        const [mic] = local.getAudioTracks();
        const active = window.media.filter(pc => pc.connectionState === 'connected');
        const tracks = active.map(pc => pc.getSenders().find(s => s.track?.kind === 'video')?.track);
        return [original.readyState, tracks.length, tracks.every(t => t === original),
          tracks.every(t => t === tracks[0] && t.enabled && t.readyState === 'live'),
          mic.enabled && active.every(pc => pc.getSenders().some(s => s.track === mic))];
      });
      assert.equal(await allow.count(), 0);
      input('requestCamera');
      await allow.waitFor({ timeout: 5000 });
      assert.deepEqual(await state(), ['live', senders, true, true, true]);
      await allow.click();
      const digits = c.locator('strong').filter({ hasText: /^[0-9]{8}$/ });
      await digits.waitFor({ timeout: 8000 });
      assert.equal(tv.status.find(m => m.state === 'compareCamera')?.code, await digits.innerText());
      assert.equal(await act('poll'), 'groupLiveVideo');
      assert.deepEqual(await state(), ['ended', senders, false, true, true]);
      assert.equal(await panel(c).locator('video').count(), 1);
      const live = c.getByText('TV camera live.', { exact: true });
      assert.equal(await live.count(), 0);
      // A stopped webcam can leave its last picture frozen on a receiver.
      // Check the incoming pixels while the TV is still previewing privately.
      await Promise.all([a, b].map(p => p.waitForFunction(() => {
        const v = [...document.querySelectorAll('.group-tile')].at(-1).querySelector('video');
        if (!v?.videoWidth || v.paused) return false;
        const ctx = document.createElement('canvas').getContext('2d');
        ctx.drawImage(v, 0, 0, 8, 8);
        return ctx.getImageData(0, 0, 8, 8).data.every((value, i) => i % 4 === 3 || value < 20);
      }, null, { timeout: 4000 })));
      const jpeg = await c.evaluate(() => {
        const pic = document.createElement('canvas');
        pic.width = 320;
        pic.height = 180;
        const ctx = pic.getContext('2d');
        ctx.fillStyle = '#f209be';
        ctx.fillRect(0, 0, 320, 180);
        return pic.toDataURL('image/jpeg').split(',')[1];
      });
      const received = () => Promise.all([a, b].map(p => p.evaluate(() => {
        const v = [...document.querySelectorAll('.group-tile')].at(-1).querySelector('video');
        if (!v?.videoWidth) return false;
        const ctx = document.createElement('canvas').getContext('2d');
        ctx.drawImage(v, 0, 0, 4, 4);
        const [r, g, b] = ctx.getImageData(2, 2, 1, 1).data;
        return r > 210 && g < 35 && b > 155 && b < 225;
      })));
      assert.deepEqual(await received(), [false, false]);
      const timer = setInterval(() => input('camera', jpeg), 100);
      try {
        await live.waitFor({ timeout: 5000 });
        for (let i = 0; i < 50; i++) {
          if ((await received()).every(Boolean)) return timer;
          await new Promise(resolve => setTimeout(resolve, 100));
        }
        assert.fail('TV picture did not reach both other Homes');
      } catch (error) {
        clearInterval(timer);
        throw error;
      }
    }
    // The third Home's original computer mic must go silent on both links
    // before the TV sees comparison digits. Each other Home must hear the
    // TV track through its own WebRTC receiver, never a local monitor.
    async function handOverMic({ tv, act, input }, senders = 2) {
      const allow = button(c, 'Allow TV mic once');
      assert.equal(await allow.count(), 0);
      input('requestMic');
      await allow.waitFor({ timeout: 5000 });
      const senderState = () => c.evaluate(() => {
        const mic = window.captures.at(-1).getAudioTracks()[0];
        const tracks = window.media.filter(pc => pc.connectionState === 'connected')
          .map(pc => pc.getSenders().find(s => s.track?.kind === 'audio')?.track);
        return [mic.enabled, tracks.length, tracks.every(t => t === mic), tracks.every(t => t && t === tracks[0])];
      });
      assert.deepEqual(await senderState(), [true, senders, true, true]);
      await allow.click();
      const digits = c.locator('strong').filter({ hasText: /^[0-9]{8}$/ });
      await digits.waitFor({ timeout: 8000 });
      const comparison = tv.status.findIndex(m => m.state === 'compareMic');
      assert.ok(comparison >= 0);
      assert.equal(tv.status.splice(comparison, 1)[0].code, await digits.innerText());
      assert.equal(await act('poll'), 'groupMuted');
      assert.deepEqual(await senderState(), [false, senders, false, true]);
      assert.equal(await button(c, 'Unmute microphone').count(), 0);
      const live = c.getByText('TV microphone live.', { exact: true });
      assert.equal(await live.count(), 0);
      const energy = () => Promise.all([a, b].map(page => page.evaluate(async () => {
        const tile = [...document.querySelectorAll('.group-tile')].at(-1);
        const track = tile.querySelector('audio').srcObject.getAudioTracks()[0];
        const receiver = window.media.flatMap(pc => pc.getReceivers()).find(r => r.track === track);
        const stats = await receiver.getStats();
        return [...stats.values()].find(s => s.type === 'inbound-rtp' && s.kind === 'audio')?.totalAudioEnergy;
      })));
      // Wait for queued computer audio to drain before measuring.
      await new Promise(resolve => setTimeout(resolve, 350));
      const prior = await energy();
      assert.ok(prior.every(Number.isFinite));
      const sample = Buffer.alloc(2400, 32).toString('base64');
      // A TV sends a frame every 50 ms until the handoff ends. Keep it
      // running while both receivers are queried, including when the test
      // observer is late. Never extend the mic's production silence limit.
      const feed = setInterval(() => input('voice', sample), 50);
      try {
        await live.waitFor({ timeout: 2500 });
        await new Promise(resolve => setTimeout(resolve, 500));
        for (let i = 0; i < 12; i++) {
          if ((await energy()).every((n, j) => n > prior[j])) {
            assert.ok(await live.isVisible(), 'Group TV mic dropped while receivers were active');
            return;
          }
          await new Promise(resolve => setTimeout(resolve, 50));
        }
        assert.fail('TV audio did not reach both other Homes');
      } finally {
        clearInterval(feed);
      }
    }
    async function restoredMic(senders = 2) {
      await remoteSound(false);
      await button(c, 'Unmute microphone').waitFor({ timeout: 5000 });
      assert.ok(await c.evaluate((count) => {
        const mic = window.captures.at(-1).getAudioTracks()[0];
        const active = window.media.filter(pc => pc.connectionState === 'connected');
        return !mic.enabled && active.length === count &&
          active.every(pc => pc.getSenders().some(s => s.track === mic));
      }, senders));
      await connected();
    }
    let screen;
    if (split) await selectControl('Turn camera off');
    else {
      // Playback alone cannot enable a microphone or camera.
      await selectControl('Unmute microphone');
      screen = await linkGroupTV('groupLiveVideo', prepared);
      const { tv, act } = screen;
      await approvePlayback(screen);
      await frames(tv, true);
      async function acknowledge(action, pending, done) {
        const first = await act(action);
        assert.equal(first, pending);
        remoteStages.push(first);
        for (let i = 0; i < 60; i++) {
          const stage = await act('poll');
          if (stage === done) return remoteStages.push(stage);
          assert.equal(stage, pending);
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        assert.fail('Guest did not confirm ' + action);
      }
      const cameraTimer = await handOverCamera(screen);
      try {
        await acknowledge('mute', 'groupMutingVideo', 'groupMutedVideo');
        await button(c, 'Unmute microphone').waitFor({ timeout: 4000 });
        assert.equal(await c.getByText('TV camera live.', { exact: true }).count(), 1);
      } finally {
        clearInterval(cameraTimer);
      }
      await acknowledge('audio', 'groupSwitching', 'groupMuted');
      assert.equal(await c.getByText('TV camera live.', { exact: true }).count(), 0);
      assert.equal(await button(c, 'Turn camera off').count(), 0);
      assert.equal(await a.evaluate(() => window.captures.at(-1).getAudioTracks()[0].enabled), true);
      // Stopping our own camera cannot hide another person's picture.
      tv.status.length = 0;
      await frames(tv, true);
    }
    for (const p of pages)
      await p.waitForFunction(
        () => document.querySelectorAll('.group-tile video').length === 1,
        null,
        { timeout: 5000 },
      );
    assert.deepEqual(
      await c.evaluate(() =>
        window.captures
          .at(-1)
          .getTracks()
          .map((t) => [t.kind, t.readyState, t.enabled])
          .sort(),
      ),
      [
        ['audio', 'live', false],
        ['video', 'ended', !!split],
      ],
    );
    await selectControl('Unmute microphone');
    assert.ok(
      await c.evaluate(
        () => window.captures.at(-1).getAudioTracks()[0].enabled,
      ),
    );
    if (hostTV && guestTV) {
      await gallery(hostTV, 0);
      await gallery(guestTV, 1);
      await click(hostTV, 'Turn camera off');
      await gallery(guestTV, 0);
      assert.equal(
        await a.evaluate(
          () => window.captures.at(-1).getVideoTracks()[0].readyState,
        ),
        'ended',
      );
    } else if (screen) await click(a, 'Turn camera off');
    if (screen) {
      const { tv, act } = screen;
      await remoteSound(true);
      // The last remote picture must clear, and sound must keep playing.
      for (let i = 0; i < 80 && !tv.status.some(p => p.clear); i++)
        await new Promise(resolve => setTimeout(resolve, 30));
      const clear = tv.status.findLastIndex(p => p.clear);
      assert.ok(clear >= 0);
      tv.status.splice(0, clear + 1);
      await frames(tv, false);
      await handOverMic(screen);
      const closed = await act('leave');
      assert.equal(closed, 'closed');
      // Back consumed the display close. Drain only this call's final
      // playback frames and idle notification before reusing its TV.
      assert.equal(tv.status.pop()?.state, 'idle');
      assert.ok(tv.status.splice(0).every(p => p.state === 'media'));
      remoteStages.push(closed);
      await button(c, 'Use a Crux Garden TV').waitFor({ timeout: 5000 });
      await restoredMic();
    }
    if (hostTV && guestTV) {
      await guestTV.evaluate(() => {
        void window.hold(1);
      });
      await Promise.all([closedTV(hostTV), closedTV(guestTV)]);
    } else await click(b, 'End group call');
    for (const p of pages) {
      await released(p);
      assert.equal(await chatLog(p).locator(':scope > div').count(), 3);
    }
    // Even a call-shaped string is delivered as ordinary text, and
    // chat remains available on the original links after ending a call.
    const ordinary =
      'call:["aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","invite",true]';
    await field(c, 'Message everyone').fill(ordinary);
    await click(c, 'Send to group');
    for (const p of pages) {
      await chatLog(p)
        .getByText(ordinary, { exact: true })
        .waitFor({ timeout: 6000 });
      assert.equal(await button(p, 'Decline call').count(), 0);
    }
    // Prepare a single return before ringing. Recognition is never a grant.
    let returning;
    if (!split) {
      await click(c, 'Set up TV before call');
      await click(c, 'Use recent TV');
      await c.getByText(/choose Use recent computer/).waitFor({ timeout: 5000 });
      const { tv } = screen;
      returning = { tv, id: await tv.resumed() };
      await c.getByText(/Home recognized the recent TV/).waitFor({ timeout: 5000 });
      assert.equal(await c.getByRole('timer', { name: 'TV setup time left' }).count(), 1);
      assert.equal(await button(c, 'Allow this TV once').count(), 0);
      assert.equal(await c.locator('strong').filter({ hasText: /^127\.0\.0\.1:\d+$/ }).count(), 0);
      assert.deepEqual(tv.remote, []);
    }
    // Fresh, audio-only consent. Leaving the chat must stop this call too.
    await click(a, inviteAudio);
    await click(b, voice);
    if (returning && !relay) {
      await click(c, 'Let TV review this group call');
      const act = await returning.tv.offer('incomingAudio');
      assert.equal(await act('requestAudio'), 'reviewAudio');
      await button(c, 'Join group with audio').waitFor({ timeout: 5000 });
      assert.equal(await button(c, 'Join group with video').count(), 0);
      assert.equal(await button(c, 'Allow linked TV controls').count(), 0);
      assert.equal(await act('poll'), 'reviewAudio');
      await c.getByLabel('Keep this TV linked for this call').check();
      await click(c, 'Join group with audio');
      await c.getByText(/TV is waiting for controls/).waitFor({ timeout: 5000 });
      assert.equal(await act('poll'), 'waitingGroup');
      returning.act = act;
    } else await click(c, voice);
    await connected();
    for (const p of pages) {
      assert.equal(await panel(p).locator('audio').count(), 2);
      assert.equal(await panel(p).locator('video').count(), 0);
      assert.equal(
        await p.evaluate(() => window.captures.at(-1).getVideoTracks().length),
        0,
      );
    }

    // A single return can skip address entry. The owner still approves
    // the new connection, playback and microphone separately.
    if (!split) {
      const second = await linkGroupTV('groupLive', returning);
      await approvePlayback(second);
      await frames(second.tv, false);
      assert.equal(await button(c, 'Allow TV camera once').count(), 0);
      assert.equal(await button(c, 'Allow TV mic once').count(), 0);
      assert.equal(await button(c, 'Mute microphone').count(), 1);
      await handOverMic(second);
      // Drop the socket without a Back command. Do not revive the
      // computer microphone or end the call on any of the three Homes.
      second.input('cancel');
      await restoredMic();
      await button(c, 'Use a Crux Garden TV').waitFor({ timeout: 5000 });
    }
    const lastTV = !split && await linkGroupTV('groupMuted');
    if (lastTV) {
      await approvePlayback(lastTV);
      await frames(lastTV.tv, false);
      assert.equal(await button(c, 'Allow TV mic once').count(), 0);
      assert.equal(await button(c, 'Unmute microphone').count(), 1);
    }
    await click(c, 'Leave group chat');
    if (lastTV) await lastTV.tv.closed();
    if (hostTV && guestTV && lastTV)
      t.diagnostic(
        'VISIT_GROUP_TV ' +
          JSON.stringify({ private: true, pictures: [1, 2], released: true, tvMicReceivers: 2, tvCameraReceivers: 2, oneReturn: true, preparedBeforeCall: true, tvRequests: !!returning?.act, tvReview: !!groupTV, remoteStages }),
      );
    for (const p of [a, b]) {
      await p.getByText(/Blue Sky left the group/).waitFor({ timeout: 10000 });
      assert.equal(await chatLog(p).count(), 0);
      assert.equal(await field(p, 'Message everyone').count(), 0);
      await click(p, 'Leave group chat');
    }
    for (const p of pages)
      await p.waitForFunction(
        () => window.links.every((pc) => pc.connectionState === 'closed'),
        null,
        { timeout: 5000 },
      );
    for (const p of pages) {
      await released(p);
      await p.evaluate(() => {
        window.media = null;
      });
    }
    const calls = await counts();
    assert.deepEqual(calls, [3, 3, 3]);
    t.diagnostic(
      'VISIT_CALLS ' +
        JSON.stringify({
          calls,
          tracks: tracks.map((t) => t.length),
          released: true,
        }),
    );
    const closed = await attemptCount();
    assert.equal(closed, 4);
    // One guest chose to save locally. No other participant inherits a copy.
    for (const p of pages) {
      await click(p, 'Back to Visit');
      await click(p, 'Saved conversations');
      await click(p, 'Show saved conversations');
      if (p === b) {
        await click(p, 'Evening chat');
        const saved = p.getByRole('log', { name: 'Saved messages' });
        await saved.waitFor({ timeout: 6000 });
        assert.deepEqual(
          await saved.locator('[dir=auto]').allTextContents(),
          messages,
        );
        assert.deepEqual(
          (await saved.locator('small').allTextContents()).map(
            (s) => s.split(' · ')[0],
          ),
          ['Red River', 'Tall Tree (you)', 'Blue Sky'],
        );
        b.once('dialog', (d) => d.accept());
        await click(b, 'Delete conversation');
      }
      await p.getByText('No saved conversations.').waitFor({ timeout: 6000 });
      await click(p, 'Back to visit');
      await click(p, 'Groups');
    }
    // A valid offer for the wrong seat must fail before guest ICE starts.
    const mixed = await open();
    for (const [i, p] of [b, c].entries()) {
      await click(p, 'I have an invitation');
      await click(p, 'My host');
      await collect(await answer(p, mixed[i], true));
    }
    // The correct guest with direct-only consent must also reject a
    // signed relay invitation. There must be no automatic fallback.
    if (relay) await chooseRelay(a);
    await click(a, relay ? 'Host via relay' : 'Host direct chat');
    if (relay) {
      await field(c, 'Chat invitation').fill(
        await field(a, 'Chat invitation for Blue Sky').inputValue({
          timeout: 10000,
        }),
      );
      await click(c, 'Join direct chat');
      await c.getByText(/Couldn’t verify or reach/).waitFor({ timeout: 6000 });
      assert.equal(await c.evaluate(() => window.links.length), 1);
    }
    await field(b, 'Chat invitation').fill(
      await field(a, 'Chat invitation for Blue Sky').inputValue({ timeout: 10000 }),
    );
    await click(b, 'Join direct chat');
    await b.getByText(/Couldn’t verify or reach/).waitFor({ timeout: 6000 });
    const extra = await b.evaluate(() => window.links.length - 1);
    assert.equal(extra, 0);
    await click(a, 'Leave group chat');
    await click(b, 'Leave group chat');
    await click(c, relay ? 'Leave group chat' : 'Back to Groups');
    t.diagnostic(
      'VISIT_CHAT ' +
        JSON.stringify({ connections, lines: messages.length, closed, extra }),
    );

    // Optional signaling is per relationship. A manual review alone
    // must not contact even this private, loopback-only server.
    assert.equal(await attemptCount(), 6);
    const { server, origin, token } = await family(t);
    const requests = [];
    server.on('request', (req) => {
      let body = '';
      req.on('data', (chunk) => (body += chunk));
      req.on('end', () => requests.push(JSON.parse(body)));
    });
    const elmContact = await homes[1].api({ op: 'offer', name: 'Cousin Elm' });
    const oakContact = await homes[2].api({ op: 'offer', name: 'Cousin Oak' });
    await homes[1].api({op: 'save', id: elmContact.id, card: oakContact.card});
    await homes[2].api({op: 'save', id: oakContact.id, card: elmContact.card});
    for (const home of homes) {
      for (const { id } of (await home.api({ op: 'list' })).items) {
        await home.api({ op: 'attachMeeting', id, origin, token });
      }
    }
    const invitations = await open();
    for (const [i, p] of [b, c].entries()) {
      await click(p, 'I have an invitation');
      await click(p, 'My host');
      await collect(await answer(p, invitations[i], true));
    }
    for (const p of pages) {
      const use = p.getByLabel('Exchange chat codes automatically');
      await use.waitFor({ timeout: 5000 });
      assert.equal(await use.isChecked(), false);
      assert.ok(
        (await p.locator('dialog.visit[open]').innerText()).includes(origin),
      );
      await use.check();
      if (relay) await chooseRelay(p);
    }
    assert.equal(requests.length, 0);
    await click(b, relay ? 'Join via relay' : 'Join direct chat');
    await click(a, relay ? 'Host via relay' : 'Host direct chat');
    await a.getByText(/1 of 2 connected/).waitFor({ timeout: 12000 });
    for (const p of pages) assert.equal(await chatLog(p).count(), 0);
    await click(c, relay ? 'Join via relay' : 'Join direct chat');
    for (const p of pages) await chatLog(p).waitFor({ timeout: 12000 });
    await field(c, 'Message everyone').fill('Welcome back');
    await click(c, 'Send to group');
    for (const p of pages)
      await chatLog(p).getByText('Welcome back').waitFor({ timeout: 6000 });
    // A guest and the organizer can use their existing link privately.
    // A third Home cannot see a request, filename or bytes.
    // Chromium can deliver a remote packet before the local open event.
    // Hold just that event on a real SCTP link, without delaying its peer.
    const earlyPackets = [];
    async function holdOpen(p, target) {
      await p.evaluate((target) => {
        window.earlyPacket = false;
        window.heldTarget = target;
        window.openHeld = false;
        const proto = RTCPeerConnection.prototype;
        const create = proto.createDataChannel;
        proto.createDataChannel = function (...args) {
          const channel = create.apply(this, args);
          if (args[0] !== target) return channel;
          proto.createDataChannel = create;
          const state = Object.getOwnPropertyDescriptor(
            RTCDataChannel.prototype,
            'readyState',
          ).get;
          Object.defineProperty(channel, 'readyState', {
            configurable: true,
            get() {
              const value = state.call(this);
              return value === 'open' ? 'connecting' : value;
            },
          });
          channel.addEventListener(
            'open',
            (e) => {
              e.stopImmediatePropagation();
              window.openHeld = true;
            },
            { once: true, capture: true },
          );
          channel.addEventListener(
            'message',
            () => {
              window.earlyPacket = true;
            },
            { once: true },
          );
          window.resumeLink = () => {
            delete channel.readyState;
            if (channel.readyState !== 'open')
              throw Error('Channel closed before local open');
            channel.dispatchEvent(new Event('open'));
          };
          return channel;
        };
      }, target);
    }
    const early = (p) =>
      p.waitForFunction(() => window.openHeld && window.earlyPacket, null, {
        timeout: 12000,
      });
    const resume = async (p) => {
      const label = await p.evaluate(() => {
        window.resumeLink();
        return window.heldTarget;
      });
      earlyPackets.push(label);
    };
    const privateBox = (p) => p.getByRole('region', { name: 'Private files' });
    const requestSharing = async (p, name) => {
      await click(p, 'Share privately');
      await click(p, 'Share with ' + name);
    };
    await c.evaluate(() => {
      window.privateChannels = 0;
      for (const link of window.links)
        link.addEventListener('datachannel', () => window.privateChannels++);
    });
    await requestSharing(b, 'Red River');
    await button(a, 'Allow sharing').waitFor({ timeout: 6000 });
    await a.evaluate(() => {
      window.trueClock = Date.now;
      Date.now = () => window.trueClock() + 61000;
    });
    await click(a, 'Allow sharing');
    await a.getByText('Sharing request expired.').waitFor({ timeout: 6000 });
    await a.evaluate(() => (Date.now = window.trueClock));
    await b.getByText('Sharing request closed.').waitFor({ timeout: 6000 });
    await requestSharing(b, 'Red River');
    await click(a, 'Decline sharing');
    await b.getByText('Sharing request closed.').waitFor({ timeout: 6000 });
    // Even an actual approval must not survive its local deadline.
    await holdOpen(a, 'crux-private-files-1');
    await requestSharing(a, 'Tall Tree');
    await click(b, 'Allow sharing');
    await early(a);
    await a.evaluate(() => (Date.now = () => window.trueClock() + 61000));
    await resume(a);
    await a.getByText('Sharing request expired.').waitFor({ timeout: 6000 });
    await a.evaluate(() => (Date.now = window.trueClock));
    await b.getByText('Sharing request closed.').waitFor({ timeout: 6000 });
    assert.equal(await a.getByLabel('Send file', { exact: true }).count(), 0);
    // Both people request at once. Hold incoming requests until both are
    // waiting, then deliver the organizer's request to the guest first.
    for (const p of [a, b])
      await p.evaluate(() => {
        for (const link of window.links) {
          if (!link.ondatachannel || link.connectionState !== 'connected')
            continue;
          const accept = link.ondatachannel;
          link.ondatachannel = (event) => {
            link.ondatachannel = accept;
            window.deliverRequest = () => accept.call(link, event);
          };
        }
      });
    await holdOpen(a, 'crux-private-files-1');
    await requestSharing(a, 'Tall Tree');
    await requestSharing(b, 'Red River');
    for (const p of [a, b])
      await p.waitForFunction(() => !!window.deliverRequest, null, {
        timeout: 6000,
      });
    for (const p of [b, a]) await p.evaluate(() => window.deliverRequest());
    assert.equal(await button(a, 'Allow sharing').count(), 0);
    await button(b, 'Allow sharing').waitFor({ timeout: 6000 });
    for (const p of pages)
      assert.equal(await p.getByLabel('Send file', { exact: true }).count(), 0);
    await click(b, 'Allow sharing');
    await early(a);
    assert.equal(await a.getByLabel('Send file', { exact: true }).count(), 0);
    await resume(a);
    for (const p of [a, b])
      await p
        .getByLabel('Send file', { exact: true })
        .waitFor({ timeout: 6000 });
    const bytes = Buffer.alloc(65541, 37);
    const shareFile = async (p) => {
      const pick = p.getByLabel('Send file', { exact: true });
      await pick.setInputFiles(
        {
          name: 'only-two.bin',
          mimeType: 'application/octet-stream',
          buffer: bytes,
        },
        { timeout: 6000 },
      );
    };
    await shareFile(a);
    await click(b, 'Decline file');
    await a.getByText('File declined.').waitFor({ timeout: 6000 });
    // Only the reviewed local entries reach the second Home, one at a time.
    // Delivering the first must not replace the unsaved download.
    const familyFiles = [
      { name: 'trip.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('synthetic photo') },
      { name: 'skip.txt', mimeType: 'text/plain', buffer: Buffer.from('not offered') },
      { name: 'itinerary.pdf', mimeType: 'application/pdf', buffer: Buffer.from('synthetic document') },
      { name: 'walk.mp4', mimeType: 'video/mp4', buffer: Buffer.alloc(192 * 1024, 17) },
    ];
    await a.getByLabel('Send file', { exact: true }).setInputFiles(familyFiles);
    await click(a, 'Remove skip.txt');
    assert.equal(await button(b, 'Accept file').count(), 0);
    await click(a, 'Offer 3 files');
    const incomingLink = b.getByRole('link', { name: 'Download file' });
    for (const file of [familyFiles[0], familyFiles[2], familyFiles[3]]) {
      await privateBox(b).getByText(new RegExp(file.name)).waitFor({ timeout: 6000 });
      await click(b, 'Accept file');
      await incomingLink.waitFor({ timeout: 6000 });
      if (file === familyFiles[0]) {
        await privateBox(b).getByText(/itinerary.pdf/).waitFor({ timeout: 6000 });
        assert.equal(await button(b, 'Accept file').isDisabled(), true);
      }
      assert.equal(await incomingLink.getAttribute('download'), file.name);
      const saving = b.waitForEvent('download', { timeout: 7000 });
      await incomingLink.click();
      const saved = await saving;
      assert.equal(saved.suggestedFilename(), file.name);
      assert.ok(fs.readFileSync(await saved.path()).equals(file.buffer));
      assert.doesNotMatch(await privateBox(b).innerText(), /skip\.txt/);
      assert.doesNotMatch(await privateBox(c).innerText(), /trip\.jpg|itinerary\.pdf|walk\.mp4|skip\.txt/);
      await click(b, 'Dismiss');
    }
    await privateBox(a).getByText('3 of 3 delivered.').waitFor({ timeout: 6000 });
    for (const p of pages)
      assert.doesNotMatch(await chatLog(p).innerText(), /trip\.jpg|itinerary\.pdf|walk\.mp4|skip\.txt/);
    await shareFile(b);
    await button(a, 'Accept file').waitFor({ timeout: 6000 });
    const downloadLink = a.getByRole('link', { name: 'Download file' });
    assert.equal(await downloadLink.count(), 0);
    await click(a, 'Accept file');
    await b.getByText('File delivered.').waitFor({ timeout: 10000 });
    assert.equal(await c.getByLabel('Send file', { exact: true }).count(), 0);
    assert.equal(await button(c, 'Allow sharing').count(), 0);
    assert.equal(await c.evaluate(() => window.privateChannels), 0);
    assert.ok(!(await privateBox(c).innerText()).includes('only-two'));
    for (const p of pages)
      assert.ok(!(await chatLog(p).innerText()).includes('only-two'));
    const savedBy = [];
    for (const [i, page] of pages.entries())
      page.on('request', (r) => {
        if (new URL(r.url()).pathname === '/api/drop') savedBy.push(i);
      });
    await click(a, 'Save to Files');
    await click(a, 'Cancel save');
    assert.deepEqual(savedBy, []);
    await click(a, 'Save to Files');
    await click(a, 'Save file');
    await a.getByText('Saved to Files.').waitFor({ timeout: 7000 });
    assert.deepEqual(savedBy, [0]);
    await click(b, 'Stop sharing');
    await button(a, 'Close files').waitFor({ timeout: 6000 });
    const download = a.waitForEvent('download', { timeout: 7000 });
    await downloadLink.click();
    const savedFile = await download;
    assert.equal(savedFile.suggestedFilename(), 'only-two.bin');
    const received = fs.readFileSync(await savedFile.path());
    assert.ok(received.equals(bytes));
    await click(a, 'Close files');
    assert.equal(await downloadLink.count(), 0);
    assert.deepEqual(savedBy, [0]);
    if (!split) {
      // Keep the group open while two people break and re-establish only
      // the file channel. The third browser must never see the offer.
      const size = 17 * 1024 * 1024 + 91;
      const pickVideo = async () => {
        await requestSharing(a, 'Tall Tree');
        await click(b, 'Allow sharing');
        const input = a.getByLabel('Send file', { exact: true });
        await input.waitFor({ timeout: 6000 });
        await input.evaluate((el, n) => {
          const data = new Uint8Array(n);
          for (let i = 0; i < n; i++) data[i] = i % 251;
          const selection = new DataTransfer();
          selection.items.add(new File([data], 'private-family.mov'));
          el.files = selection.files;
          el.dispatchEvent(new Event('change', { bubbles: true }));
        }, size);
        await privateBox(b).getByText('Keep progress if disconnected').click({timeout:6000});
        assert.ok(!(await privateBox(c).innerText()).includes('private-family'));
        assert.equal(await c.evaluate(() => window.privateChannels), 0);
      };
      await b.evaluate(async () => {
        const root = await navigator.storage.getDirectory();
        window.progressFile = await root.getFileHandle('private-family.mov', { create: true });
        window.showSaveFilePicker = async () => progressFile;
        window.showOpenFilePicker = async () => [progressFile];
      });
      await pickVideo();
      await click(b, 'Save with recovery');
      await click(b, 'Save progress and stop');
      await privateBox(b).getByText(/Ask for the same file again/).waitFor({timeout:6000});
      await privateBox(a).getByText(/Offer the file again to continue/).waitFor({timeout:6000});
      const prefix = await b.evaluate(async () => (await progressFile.getFile()).size);
      assert.ok(prefix > 0 && prefix < size && prefix % 262144 === 0);
      await click(b, 'Stop sharing');
      await click(a, 'Close files');
      await pickVideo();
      assert.equal(await b.evaluate(async () => (await progressFile.getFile()).size), prefix);
      await click(b, 'Continue from disk');
      await privateBox(a).getByText('File delivered.').waitFor({timeout:35000});
      assert.ok(await b.evaluate(async n => {
        const saved = await progressFile.getFile();
        if (saved.size !== n) return false;
        return new Uint8Array(await saved.arrayBuffer()).every((v, i) => v === i % 251);
      }, size));
      await click(a, 'Stop sharing');
      await click(b, 'Close files');
      assert.equal(await c.evaluate(() => window.privateChannels), 0);
      for (const p of pages)
        assert.ok(!(await chatLog(p).innerText()).includes('private-family'));
      assert.deepEqual(savedBy, [0]);
    }
    await field(a, 'Message everyone').fill('Still in chat');
    await click(a, 'Send to group');
    for (const p of pages)
      await chatLog(p).getByText('Still in chat').waitFor({ timeout: 6000 });
    t.diagnostic(
      'VISIT_GROUP_FILES ' +
        JSON.stringify({
          bytes: received.length,
          savedBy,
          declined: true,
          private: true,
          chat: true,
        }),
    );
    const addresses = new Set(requests.map((r) => r.room));
    assert.equal(addresses.size, 4);
    assert.equal(requests.length, 8);
    for (const room of addresses) {
      const pair = requests.filter((r) => r.room === room);
      assert.deepEqual(pair.map((r) => r.side).sort(), [0, 1]);
      assert.equal(pair.filter((r) => r.data === '').length, 1);
      const sent = pair.find((r) => r.data);
      assert.ok(
        /^crux-chat-2\.[A-Za-z0-9+/]+=*\.[A-Za-z0-9_-]{86}$/.test(sent.data),
      );
      const payload = JSON.parse(atob(sent.data.split('.')[1]));
      assert.ok(payload.length === 2 && payload[1].startsWith('v=0'));
      assert.ok(
        !/Red River|Tall Tree|Blue Sky|Private Oak|Welcome back/.test(
          JSON.stringify(payload),
        ),
      );
    }
    assert.deepEqual(await counts(), calls);
    // The two guests use their own saved relationship. No invitation,
    // file names, contact labels or bytes travel through the organizer.
    const beforeGuest = requests.length;
    await c.evaluate(() => { window.chatLink = window.links.at(-1); });
    await requestSharing(b, 'Blue Sky');
    assert.equal(await button(b, 'Connect for files').count(), 0);
    await click(b, 'Cousin Elm');
    await click(b, 'Cancel sharing');
    for (const [p, alias, local] of [[b, 'Blue Sky', 'Cousin Elm'], [c, 'Tall Tree', 'Cousin Oak']]) {
      await requestSharing(p, alias);
      await click(p, local);
      assert.ok((await privateBox(p).innerText()).includes(origin));
      assert.equal(await p.getByLabel('Send file', { exact: true }).count(), 0);
    }
    assert.equal(requests.length, beforeGuest);
    assert.equal(await attemptCount(), 10);
    guestFiles = true;
    await click(b, 'Connect for files');
    await b.getByText(/Waiting for Cousin Elm/).waitFor({ timeout: 5000 });
    assert.equal(await attemptCount(), 10);
    await click(c, 'Connect for files');
    for (const p of [b, c]) {
      await p.getByLabel('Send file', { exact: true }).waitFor({timeout: 12000});
      const route = await p.evaluate(async () => {
        const pc = window.links.at(-1);
        const stats = await pc.getStats();
        const transport = [...stats.values()].find((v) => v.type === 'transport');
        const pair = stats.get(transport.selectedCandidatePairId);
        return [pc.getTransceivers().length, pc.getConfiguration().iceTransportPolicy,
          stats.get(pair.localCandidateId).candidateType,
          stats.get(pair.remoteCandidateId).candidateType];
      });
      assert.deepEqual(route, relay ? [0, 'relay', 'relay', 'relay'] : [0, 'all', 'host', 'host']);
    }
    guestFiles = false;
    assert.equal(requests.length, beforeGuest + 6);
    // A new request from the organizer cannot replace the private pairing.
    await requestSharing(a, 'Tall Tree');
    await a.getByText('Sharing request closed.').waitFor({ timeout: 6000 });
    assert.equal(await button(b, 'Allow sharing').count(), 0);
    for (const r of requests.slice(beforeGuest)) {
      if (!r.data.includes('.')) continue;
      const packet = atob(r.data.split('.')[1]);
      // Avoid dumping a signed packet or ICE credentials into CI on failure.
      assert.ok(!/Cousin|Private Oak|My host|Red River|Tall Tree|Blue Sky|guest-only/.test(packet));
      assert.ok(/^[a-f0-9]{64}$/.test(JSON.parse(packet)[0]));
    }
    const privateFile = {
      name: 'guest-only.mp4', mimeType: 'video/mp4', buffer: Buffer.alloc(65553, 29),
    };
    const selectGuestFile = () => c.getByLabel('Send file', {exact:true}).setInputFiles(privateFile);
    await selectGuestFile();
    await click(b, 'Decline file');
    await c.getByText('File declined.').waitFor({timeout:5000});
    await selectGuestFile();
    await button(b, 'Accept file').waitFor({timeout:5000});
    assert.equal(await button(a, 'Accept file').count(), 0);
    assert.doesNotMatch(await privateBox(a).innerText(), /guest-only|Cousin/);
    await click(b, 'Accept file');
    const guestDownload = b.getByRole('link', {name:'Download file'});
    await guestDownload.waitFor({timeout:6000});
    await click(c, 'Stop sharing');
    await button(b, 'Close files').waitFor({timeout:6000});
    const downloading = b.waitForEvent('download', {timeout:6000});
    await guestDownload.click();
    const file = await downloading;
    const guestBytes = fs.readFileSync(await file.path());
    assert.equal(file.suggestedFilename(), privateFile.name);
    assert.ok(guestBytes.equals(privateFile.buffer));
    await click(b, 'Close files');
    for (const p of pages) assert.doesNotMatch(await chatLog(p).innerText(), /guest-only|Cousin/);
    assert.deepEqual(savedBy, [0]);
    await field(b, 'Message everyone').fill('Back with everyone');
    await click(b, 'Send to group');
    for (const p of pages)
      await chatLog(p).getByText('Back with everyone').waitFor({timeout:6000});
    // A dead transport with no departure frame cannot identify a leaver.
    await c.evaluate(() => window.chatLink.close());
    for (const p of [a, b]) {
      await p
        .getByText(/The group connection was lost/)
        .waitFor({ timeout: 8000 });
      await click(p, 'Review this group again');
      const automatic = p.getByLabel('Review without copying codes');
      await automatic.waitFor({timeout:5000});
      assert.equal(await automatic.isChecked(), false);
      await automatic.check();
      assert.equal(await p.getByLabel('Use only our family relay').count(), 0);
      if (relay) {
        assert.ok(!(await p.getByLabel('Relay address').isEditable()));
        for (const label of ['Relay user', 'Relay password'])
          assert.equal(await p.getByLabel(label).inputValue(), '');
      }
      await click(p, 'Back to Groups');
    }
    await click(c, 'Leave group chat');
    t.diagnostic(
      'VISIT_GROUP_MEETING ' +
        JSON.stringify({
          homes: pages.length,
          exchanges: addresses.size,
          deliveries: pages.length,
          media: false,
        }),
    );
    assert.equal(await attemptCount(), 12);
    // A fresh group every time. Contact labels and aliases must not go to
    // the operator even if both Homes have selected the family server.
    async function privateReview(decline, interrupt = false) {
      const before = requests.length;
      await click(a, 'Review group');
      await a.getByLabel('Your alias', { exact: true }).fill('Pebble');
      await a.getByLabel('Alias for Private Oak').fill('Branch');
      await a.getByLabel('Alias for Private Elm').fill('Lichen');
      await a.getByLabel('I approve sharing these aliases').check();
      for (const p of [b, c]) {
        await click(p, 'I have an invitation');
        await click(p, 'My host');
      }
      for (const p of pages) {
        const use = p.getByLabel('Review without copying codes');
        assert.equal(await use.isChecked(), false);
        await use.check();
        if (relay) await chooseRelay(p);
      }
      assert.equal(requests.length, before);
      reviewing = true;
      await click(b, 'Receive private invitation');
      await click(a, 'Start private review');
      await click(c, 'Receive private invitation');
      if (!interrupt && !decline) {
        await early(b);
        assert.equal(await b.getByLabel('Group comparison').count(), 0);
        await resume(b);
      }
      for (const p of pages) {
        await p.getByLabel('Group comparison').waitFor({ timeout: 16000 });
        assert.equal(await digits(p), await digits(a));
        assert.equal(await p.locator('dialog.visit textarea').count(), 0);
      }
      reviewing = false;
      const packets = requests.slice(before);
      assert.equal(packets.length, 12);
      const descriptions = packets.filter((r) =>
        r.data.startsWith('crux-review-1.'),
      );
      assert.equal(descriptions.length, 4);
      for (const packet of descriptions) {
        const decoded = atob(packet.data.split('.')[1]);
        assert.equal(JSON.parse(decoded)[0], 'private review');
        assert.ok(
          !/Private Oak|Private Elm|My host|Pebble|Branch|Lichen/.test(decoded),
        );
      }
      for (const p of [b, c]) {
        assert.ok(await button(p, 'Approve group').isDisabled());
        assert.ok(
          (await p.locator('dialog.visit').innerText()).includes('Lichen'),
        );
        await p.getByLabel('I checked everyone and all nine digits').check();
      }
      await click(c, 'Approve group');
      await a
        .getByText('1 of 2 approved', { exact: true })
        .waitFor({ timeout: 6000 });
      assert.equal(
        await c.getByLabel('Exchange chat codes automatically').count(),
        0,
      );
      if (interrupt) {
        await click(a, 'Back to Groups');
        for (const p of [b, c]) {
          await p
            .getByText(/Private review stopped/)
            .waitFor({ timeout: 6000 });
          assert.equal(await p.getByLabel('Group comparison').count(), 0);
          assert.equal(
            await p.getByLabel('Exchange chat codes automatically').count(),
            0,
          );
          await click(p, 'Back to Groups');
        }
        return;
      }
      await click(b, decline ? 'Decline group' : 'Approve group');
      for (const p of pages) {
        if (decline)
          await p
            .getByText('Group declined.', { exact: true })
            .waitFor({ timeout: 6000 });
        else
          await p
            .getByLabel('Exchange chat codes automatically')
            .waitFor({ timeout: 6000 });
        await p.waitForFunction(
          () => window.links.every((pc) => pc.connectionState === 'closed'),
          null,
          { timeout: 6000 },
        );
        assert.equal(await chatLog(p).count(), 0);
      }
      assert.equal(requests.length, before + 12);
      if (decline) for (const p of pages) await click(p, 'Back to Groups');
    }
    await privateReview(false, true);
    await privateReview(true);
    await holdOpen(b, 'private-review');
    await privateReview(false);
    const beforeChat = await attemptCount();
    const beforeSignals = requests.length;
    for (const p of pages) {
      const setup = p.getByLabel('Exchange chat codes automatically');
      assert.equal(await setup.isChecked(), false);
      await setup.check();
      // A private review pins the route, without keeping relay secrets.
      assert.equal(await p.getByLabel('Use only our family relay').count(), 0);
      const role = p === a ? 'Host' : 'Join';
      if (relay) {
        assert.equal(await button(p, role + ' direct chat').count(), 0);
        assert.equal(
          await p.getByLabel('Relay address').inputValue(),
          'turn:' + relay + '?transport=' + transport,
        );
        assert.ok(!(await p.getByLabel('Relay address').isEditable()));
        for (const name of ['Relay user', 'Relay password'])
          assert.ok(!(await p.getByLabel(name).inputValue()));
        await click(p, role + ' via relay');
        await p
          .getByText('Choose a pass or enter your family relay user and password.')
          .waitFor({ timeout: 3000 });
        if (passes) await choosePass(p, true);
        else {
          await p.getByLabel('Relay user').fill('visit');
          await p
            .getByLabel('Relay password')
            .fill(process.env.CG_VISIT_FIXTURE_PASS);
        }
      } else {
        assert.equal(await button(p, role + ' via relay').count(), 0);
        await p
          .getByText(/Use the same direct route for chat/)
          .waitFor({ timeout: 3000 });
      }
    }
    assert.equal(await attemptCount(), beforeChat);
    assert.equal(requests.length, beforeSignals);
    await holdOpen(b, 'group-text');
    await click(a, relay ? 'Host via relay' : 'Host direct chat');
    for (const p of [b, c])
      await click(p, relay ? 'Join via relay' : 'Join direct chat');
    await early(b);
    assert.equal(await chatLog(b).count(), 0);
    await resume(b);
    for (const p of pages) await chatLog(p).waitFor({ timeout: 12000 });
    await field(b, 'Message everyone').fill('A private introduction');
    await click(b, 'Send to group');
    for (const p of pages)
      await chatLog(p)
        .getByText('A private introduction')
        .waitFor({ timeout: 6000 });
    assert.deepEqual(await counts(), calls);
    // A signed automatic review produces a new roster. The previous file
    // connection must be gone. Leaving chat must close even a fresh one.
    guestFiles = true;
    for (const [p, alias, local] of [[b, 'Lichen', 'Cousin Elm'], [c, 'Branch', 'Cousin Oak']]) {
      assert.equal(await p.getByLabel('Send file', { exact: true }).count(), 0);
      await requestSharing(p, alias);
      await click(p, local);
      await click(p, 'Connect for files');
    }
    for (const p of [b, c])
      await p.getByLabel('Send file', { exact: true }).waitFor({timeout:12000});
    guestFiles = false;
    await selectGuestFile();
    await button(b, 'Accept file').waitFor({timeout:6000});
    // Exercise abrupt loss separately from the organizer choosing Leave.
    // Interrupt a live call and a pending file offer at the same time.
    await field(c, 'Message everyone').fill('private unsent draft');
    if (!relay) {
      for (const p of pages) await p.evaluate(() => { window.media = []; });
      await click(a, inviteVideo);
      await click(b, voice);
      await click(c, camera);
      await connected();
      await button(b, 'Accept file').waitFor({ timeout: 5000 });
      await a.evaluate(() => {
        for (const pc of window.links) pc.close();
      });
      for (const p of pages) {
        await released(p);
        await p.getByText(/The group connection was lost/).waitFor({ timeout: 8000 });
        assert.equal(await p.getByText(/left the group/).count(), 0);
        assert.equal(await panel(p).count(), 0);
        await p.evaluate(() => { window.media = null; });
      }
    }
    await click(a, 'Leave group chat');
    // Save only the text received, never the draft or an automatic copy.
    for (const p of [b, c]) {
      if (relay)
        await p.getByText(/Pebble left the group/).waitFor({ timeout: 6000 });
      assert.equal(await button(p, 'Accept file').count(), 0);
      assert.equal(await p.getByLabel('Send file', {exact:true}).count(), 0);
      await p.waitForFunction(() => window.links.at(-1).connectionState === 'closed', null, {timeout:5000});
      assert.equal(await chatLog(p).count(), 0);
      assert.equal(await field(p, 'Message everyone').count(), 0);
      assert.equal(await p.getByText('A private introduction').count(), 0);
      if (p === c) {
        await p
          .getByText('Save conversation', { exact: true })
          .click({ timeout: 3000 });
        await field(p, 'Conversation name').fill('Interrupted visit');
        await click(p, 'Save on this Home');
        await p.getByText('Conversation saved.').waitFor({ timeout: 6000 });
      }
      if (relay) {
        assert.equal(await button(p, 'Visit one person instead').count(), 0);
        await click(p, 'Leave group chat');
      }
    }
    if (!relay) {
      // The organizer is offline. Start an independent visit between two
      // separately saved guests without sending group data or device grants.
      const before = await attemptCount();
      const signals = requests.length;
      const captures = await counts();
      const guests = [[b, 'Cousin Elm'], [c, 'Cousin Oak']];
      for (const [p, local] of guests) {
        assert.equal(await button(p, local).count(), 0);
        await click(p, 'Visit one person instead');
        await button(p, local).waitFor({ timeout: 5000 });
        assert.equal(await p.locator(':focus').innerText(), 'Cancel private visit');
        assert.equal(await button(p, 'My host').count(), 0);
        await click(p, local);
        if (p === b) {
          const stale = async route => {
            if (route.request().postDataJSON().op !== 'list') return route.continue();
            const response = await route.fetch();
            const json = await response.json();
            json.items = json.items.filter(person => person.name !== local);
            await route.fulfill({ response, json });
          };
          await p.route('**/api/visit-contacts', stale);
          await click(p, 'Review a new visit');
          await p.getByText(/This contact changed/).waitFor({timeout:5000});
          await p.unroute('**/api/visit-contacts', stale);
          await click(p, 'Cancel private visit');
          await click(p, 'Visit one person instead');
          await click(p, local);
        }
        await click(p, 'Review a new visit');
        await p.getByText(/Direct only for this visit\. Both Homes/).waitFor({timeout:5000});
        assert.equal(await p.getByText(/A private introduction|private unsent draft/).count(),0);
        assert.equal(await button(p, 'Accept file').count(),0);
      }
      assert.equal(await attemptCount(), before);
      assert.equal(requests.length, signals);
      privateReturn = true;
      for (const [p] of guests) await click(p, 'Meet now');
      for (const [p, local] of guests) {
        await p.getByText('Saved contact verified · ' + local, {exact:true}).waitFor({timeout:12000});
        assert.equal(await field(p, 'Visit message').count(), 0);
      }
      assert.ok((await b.locator('.visit-number').innerText()) === (await c.locator('.visit-number').innerText()));
      privateReturn = false;
      for (const [p] of guests) await click(p, 'Numbers match');
      await field(b, 'Visit message').fill('Just us now');
      await click(b, 'Send');
      await c.getByText('Just us now', {exact:true}).waitFor({timeout:5000});
      assert.equal(await a.getByText('Just us now').count(),0);
      assert.equal(requests.length, signals + 6);
      assert.equal(await attemptCount(), before + 2);
      assert.deepEqual(await counts(),captures);
      await click(c, 'Audio call');
      await button(b, 'Accept').waitFor({timeout:5000});
      assert.deepEqual(await counts(),captures);
      await click(b, 'Accept');
      for (const [p] of guests) await button(p,'Mute').waitFor({timeout:9000});
      await click(c, 'End call');
      for (const [p] of guests) {
        await button(p,'Audio call').waitFor({timeout:5000});
        await p.waitForFunction(() => window.captures.every(s=>s.getTracks().every(t=>t.readyState==='ended')), null, {timeout:5000});
      }
      await click(b, 'Leave visit');
      await click(c, 'Close');
      for (const [p] of guests) await click(p, 'Visit');
    }
    for (const p of pages) {
      if (relay || p === a) await click(p, 'Back to Visit');
      await click(p, 'Saved conversations');
      await click(p, 'Show saved conversations');
      if (p === c) {
        await click(p, 'Interrupted visit');
        const saved = p.getByRole('log', { name: 'Saved messages' });
        await saved.waitFor({ timeout: 6000 });
        assert.deepEqual(await saved.locator('[dir=auto]').allTextContents(), [
          'A private introduction',
        ]);
        p.once('dialog', (d) => d.accept());
        await click(p, 'Delete conversation');
      }
      await p.getByText('No saved conversations.').waitFor({ timeout: 6000 });
      await click(p, 'Back to visit');
      await click(p, 'Groups');
    }
    const exits = ['guest', 'loss', 'organizer'];
    if (!relay) {
      // Re-admit everyone from scratch. The organizer can now explicitly
      // leave, and no approval from the interrupted call may carry over.
      const invitations = await open();
      const priorDigits = (await digits(a)).replace(/ /g, '');
      for (const [i, p] of [b, c].entries()) {
        await click(p, 'I have an invitation');
        await click(p, 'My host');
        await collect(await answer(p, invitations[i], true));
      }
      await click(a, 'Host direct chat');
      await joinChat(b, 'Tall Tree');
      await joinChat(c, 'Blue Sky');
      for (const p of pages) await chatLog(p).waitFor({ timeout: 10000 });

      // A break is different from Leave. Return to the approved contacts,
      // never to the old authorization, private messages or capture devices.
      await a.evaluate(() => {
        for (const pc of window.links) pc.close();
      });
      const retry = 'Review this group again';
      for (const p of pages) await button(p, retry).waitFor({ timeout: 8000 });
      const beforeRetry = await attemptCount();
      const changed = async (route) => {
        if (route.request().postDataJSON().op !== 'listGroups')
          return route.continue();
        const prior = await route.fetch();
        const data = await prior.json();
        data.items[0].members.reverse();
        await route.fulfill({ response: prior, json: data });
      };
      await a.route('**/api/visit-contacts', changed);
      await click(a, retry);
      await a
        .getByText(/Couldn’t verify the saved contacts/)
        .waitFor({ timeout: 5000 });
      await a.unroute('**/api/visit-contacts', changed);
      for (const p of pages) {
        await click(p, retry);
        await p.getByText(/Compare the new number/).waitFor({ timeout: 5000 });
        assert.equal(
          await p.getByLabel('Review without copying codes').isChecked(),
          false,
        );
        assert.equal(await p.getByLabel('Group comparison').count(), 0);
        assert.equal(await panel(p).count(), 0);
      }
      const alias = a.getByLabel('Alias for Private Oak');
      assert.equal(await alias.inputValue(), 'Tall Tree');
      assert.ok(!(await alias.isEditable()));
      assert.ok(await button(a, 'Create invitations').isDisabled());
      const mismatch = await host.api({
        op: 'beginReview',
        id: familyGroup.id,
        names: ['Red River', 'Tall Tree', 'Someone Else'],
      });
      await inspect(b, mismatch.invitations[0]);
      await b
        .getByText(/does not match the previous group/)
        .waitFor({ timeout: 5000 });
      assert.equal(await button(b, 'Approve group').count(), 0);
      await host.api({ op: 'cancelReview', review: mismatch.review });
      await a.getByLabel('I approve sharing these aliases').check();
      // A repeated comparison number must never look like renewed consent.
      const collision = async (route) => {
        if (route.request().postDataJSON().op !== 'beginReview')
          return route.continue();
        const response = await route.fetch();
        const json = { ...(await response.json()), digits: priorDigits };
        await route.fulfill({ response, json });
      };
      await a.route('**/api/visit-contacts', collision);
      await click(a, 'Create invitations');
      await a.getByText(/comparison number repeated/).waitFor({ timeout: 5000 });
      await a.unroute('**/api/visit-contacts', collision);
      assert.equal(await a.getByLabel('Group comparison').count(), 0);
      await click(a, 'Create invitations');
      for (const [i, p] of [b, c].entries()) {
        const label = ['Private Oak · Tall Tree', 'Private Elm · Blue Sky'][i];
        const next = await field(a, 'Invitation for ' + label).inputValue();
        assert.ok(next && next !== invitations[i]);
        await collect(await answer(p, next, true));
      }
      assert.equal(await attemptCount(), beforeRetry);
      await click(a, 'Host direct chat');
      await joinChat(b, 'Tall Tree');
      await joinChat(c, 'Blue Sky');
      for (const p of pages) {
        await chatLog(p).waitFor({ timeout: 10000 });
        assert.equal(await chatLog(p).innerText(), '');
        assert.equal(await button(p, 'Accept file').count(), 0);
        assert.equal(await button(p, 'End group call').count(), 0);
      }
      assert.equal(await attemptCount(), beforeRetry + 4);
      await field(c, 'Message everyone').fill('After a new review');
      await click(c, 'Send to group');
      for (const p of pages)
        await chatLog(p).getByText('After a new review').waitFor({ timeout: 5000 });
      await click(a, 'Leave group chat');
      for (const p of [b, c]) {
        await p.getByText(/Red River left the group/).waitFor({ timeout: 8000 });
        assert.equal(await button(p, 'Visit one person instead').count(), 0);
        assert.equal(await button(p, retry).count(), 0);
        await click(p, 'Leave group chat');
      }
      exits.push('organizer outage during video and file offer', 'guests meet privately with fresh consent', 'same group reviewed again');
    }
    t.diagnostic(
      'VISIT_EARLY_PACKETS ' +
        JSON.stringify({
          labels: earlyPackets,
          delivered: received.length,
          observers: await c.evaluate(() => window.privateChannels),
        }),
    );
    t.diagnostic(
      'VISIT_REVIEW_ROUTE ' +
        JSON.stringify({
          homes: pages.length,
          locked: true,
          copies: 1,
          drafts: 0,
          exits,
        }),
    );
    t.diagnostic(
      'VISIT_PRIVATE_REVIEW ' +
        JSON.stringify({
          homes: pages.length,
          declined: true,
          delivered: true,
          copied: 0,
        }),
    );
    const [newOak] = await open();
    await click(b, 'I have an invitation');
    await click(b, 'My host');
    const declined = await (
      await collect(await answer(b, newOak, false))
    ).json();
    assert.equal(declined.state, 'declined');
    await a.getByText('Group declined.', { exact: true }).waitFor();
    await click(a, 'Back to Groups');
    const [freshOak] = await open();
    await click(b, 'Back to Groups');
    await click(b, 'I have an invitation');
    await click(b, 'My host');
    const fresh = await answer(b, freshOak, true);
    await collect(fresh);
    await a.getByText('1 of 2 approved', { exact: true }).waitFor();
    const cancelled = a.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === '/api/visit-contacts' &&
        r.request().postDataJSON().op === 'cancelReview',
    );
    await click(a, 'Back to Groups');
    assert.ok((await cancelled).ok());
    assert.ok(active);
    const stale = await host.request({
      op: 'collectReview',
      review: active,
      reply: fresh,
    });
    assert.equal(stale.status, 410);
    // Simulate returning to the owner window after the five-minute deadline.
    await open();
    await a.evaluate(() => {
      const now = Date.now;
      Date.now = () => now() + 301000;
    });
    await a
      .getByText('Review ended. Ask for new invitations.', { exact: true })
      .waitFor({ timeout: 7000 });
    const codesAfterExpiry = await a.locator('dialog.visit textarea').count();
    assert.equal(codesAfterExpiry, 0);
    // A second admission and an independent two-person visit on direct.
    assert.equal(await attemptCount(), relay ? 30 : 40);
    assert.equal(requests.length, relay ? 64 : 70);
    t.diagnostic('VISIT_GUEST_FILES ' + JSON.stringify({
      bytes: guestBytes.length, closed: true,
    }));
    assert.deepEqual(await counts(), relay ? calls : calls.map((n, i) => n + (i ? 2 : 1)));
    assert.deepEqual(errors, []);
    t.diagnostic(
      'VISIT_REVIEW ' +
        JSON.stringify({
          homes: pages.length,
          approvals: accepted.approved,
          declined: declined.state === 'declined',
          codesAfterExpiry,
          cancelled: stale.status,
          attempts,
        }),
    );
  },
);

test(
  'a private family pass follows just the chosen contact through restart and removal',
  { timeout: 30000 },
  async (t) => {
    const start = setup(t);
    const a = await start('pass');
    const first = await a.api({ op: 'offer', name: 'Family' });
    const second = await a.api({ op: 'offer', name: 'Friend' });
    const id = first.id;
    await a.api({ op: 'save', id, card: second.card });
    await a.api({ op: 'save', id: second.id, card: first.card });
    const pass = {
      format: 'crux-family-relay-1',
      user: 'b'.repeat(32),
      credential: 'c'.repeat(64),
      address: 'turns:family.invalid:443',
      expires: Math.floor(Date.now() / 1000) + 3600,
    };
    const attach = { op: 'attachRelay', id, pass };
    assert.equal((await a.request(attach, 'wrong')).status, 401);
    for (const bad of [
      { address: 'turn:192.168.1.1:3478' },
      { address: 'turns:guest@family.invalid:443' },
      { address: 'turns:family.invalid:0' },
      { expires: 1 },
      { credential: '' },
      { other: 'x' },
    ]) {
      assert.equal(
        (await a.request({ ...attach, pass: { ...pass, ...bad } })).status,
        400,
      );
    }
    const browser = await visitBrowser(t);
    t.after(() => closeVisitBrowser(browser));
    const errors = [];
    const pick = async (home) => {
      const p = await browser.newPage({
        viewport: { width: 390, height: 820 },
        reducedMotion: 'reduce',
      });
      p.setDefaultTimeout(5000);
      p.on('pageerror', (e) => errors.push(e.name));
      await limitRequests(p, new URL(home.url).origin, false, errors);
      await p.goto(home.url.replace('#', '#visit:'));
      await p
        .getByRole('button', { name: 'Saved contacts', exact: true })
        .click();
      await p.getByRole('button', { name: 'Family', exact: true }).click();
      return p;
    };
    const p = await pick(a);
    await p.getByText('Use a family pass', { exact: true }).click();
    const select = (data) =>
      p.getByLabel('Family connection pass').setInputFiles({
        name: 'family.family-relay',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(data)),
      });
    await select({ ...pass, expires: 0 });
    await p.getByText(/invalid or expired. Ask your family/).waitFor();
    await select(pass);
    await p
      .getByText(/Check turns:family.invalid|with your family/)
      .first()
      .waitFor();
    assert(!(await a.api({ op: 'list' })).items.some((x) => x.relay));
    await p.getByRole('button', { name: 'Remember for Family' }).click();
    await p.getByText(/Family connection ready/).waitFor();
    assert(!(await p.locator('body').innerText()).includes(pass.credential));
    await p.close();
    await a.close();
    const b = await start('pass');
    const list = await b.api({ op: 'list' });
    const config = list.items.find((x) => x.id === id).relay;
    assert.deepEqual(Object.keys(config).sort(), [
      'address',
      'expires',
      'setup',
    ]);
    assert(!list.items.find((x) => x.id === second.id).relay);
    assert(!JSON.stringify(list).includes(pass.credential));
    const direct = await pick(b);
    await direct.getByText('Connection health', { exact:true }).click();
    await direct.getByLabel('Direct only for this visit').check();
    assert.equal(await direct.getByRole('button',{name:'Test family relay'}).count(),0);
    let fetched = false;
    direct.on('request', req => {
      if(req.postData()?.includes('useRelay')) fetched = true;
    });
    await direct.evaluate(() => {
      window.RTCPeerConnection = class extends RTCPeerConnection {
        constructor(config) {
          super(config);
          window.directConnection = this;
        }
      };
    });
    await direct.getByRole('button',{name:'Create invitation'}).click();
    await direct.getByLabel('Your invitation').waitFor({timeout:10000});
    assert.equal(fetched,false);
    await direct.evaluate(() => {
      Object.defineProperty(window.directConnection, 'connectionState', { value: 'failed' });
      window.directConnection.dispatchEvent(new Event('connectionstatechange'));
    });
    await direct.getByText(/No direct connection this time/).waitFor();
    await button(direct, 'Review a new visit').click();
    await button(direct, 'Use normal settings').waitFor();
    assert.equal(await direct.getByLabel('Your invitation').count(), 0);
    assert.equal(fetched, false);
    await direct.close();
    const q = await pick(b);
    await q.getByText(/Family connection ready/).waitFor();
    const use = { op: 'useRelay', id, setup: config.setup };
    assert.deepEqual(await b.api(use), pass);
    assert.equal((await b.request({ ...use, id: second.id })).status, 409);
    assert.equal((await b.request(attach)).status, 409);
    const path = join(b.dir, 'visit-contacts', id + '.relay');
    if (process.platform !== 'win32')
      assert.equal(fs.statSync(path).mode & 0o077, 0);
    await b.api({ ...use, op: 'removeRelay' });
    assert(!fs.existsSync(path));
    await b.api(attach);
    assert.equal((await b.request(use)).status, 409);
    assert.equal((await b.request({ ...use, op: 'removeRelay' })).status, 409);
    await q.getByText('Connection health', { exact:true }).click();
    await q.getByRole('button',{name:'Test family relay'}).click();
    await q.getByText(/Relay test failed/).waitFor();
    assert(!(await q.locator('body').innerText()).includes(pass.credential));
    await q
      .getByRole('button', { name: 'Create invitation', exact: true })
      .click();
    await q.getByText(/Family connection unavailable/).waitFor();
    await b.api({ op: 'forget', id });
    assert(!fs.existsSync(path));
    assert.deepEqual(errors, []);
  },
);

test('personal room setup and forgetting stay local until a separate check', { timeout: 50000 }, async t => {
  const home = await setup(t)('owner');
  const browser = await visitBrowser(t);
  t.after(() => closeVisitBrowser(browser));
  const page = await browser.newPage({ viewport: { width: 320, height: 520 }, reducedMotion: 'reduce' });
  const errors = [];
  await limitRequests(page, new URL(home.url).origin, false, errors);
  page.on('pageerror', e => errors.push(e.name));
  page.on('websocket', () => errors.push('socket'));
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/visit-service' &&
        !['setup', 'configure', 'forget'].includes(request.postDataJSON().op))
      errors.push('unexpected service action');
  });
  const click = name => page.getByRole('button', {name,exact:true}).click({timeout:6000});
  const settings = () => click('Family call service');
  const open = 'Private LiveKit address';
  const reload = async () => {
    await Promise.all([
      page.waitForEvent('domcontentloaded',{timeout:10000}),
      click('Reload and return to Groups'),
    ]);
    await settings();
  };
  const fits = () => page.locator('dialog.visit').evaluate(el => el.scrollWidth <= el.clientWidth);
  await page.goto(home.url.replace('#','#visit:'));
  await click('Groups');
  await settings();
  await page.getByLabel(open).fill('wss://family.invalid/room');
  await page.getByLabel('I run this service').check();
  await page.getByLabel('LiveKit API key').fill('test-key');
  await page.getByLabel('LiveKit secret').fill('test'.repeat(10));
  await click('Use until Home quits');
  await page.getByText(/Check the address/).waitFor({timeout:6000});
  for (const label of ['LiveKit API key', 'LiveKit secret'])
    assert.equal(await page.getByLabel(label).inputValue(), '');
  assert.ok(await fits());
  await click('Back to Groups');
  await settings();
  assert.equal(await page.getByLabel(open).inputValue(), '');
  await page.getByLabel(open).fill('wss://family.invalid');
  await click('Use until Home quits');
  await reload();
  await page.getByText(/Can join checks and calls/).waitFor({timeout:6000});
  await click('Back to Groups');
  const other = async () => {
    await page.getByText('More call options',{exact:true}).click();
    await click('Second family service');
  };
  await other();
  await page.getByLabel(open).fill('wss://backup.invalid');
  await click('Use until Home quits');
  await reload();
  await page.getByText('wss://family.invalid',{exact:true}).waitFor({timeout:6000});
  await click('Back to Groups');
  await other();
  await page.getByText('wss://backup.invalid',{exact:true}).waitFor({timeout:6000});
  assert.ok(await fits());
  await click('Forget service');
  await click('Confirm forget');
  await reload();
  await page.getByText('wss://family.invalid',{exact:true}).waitFor({timeout:6000});
  await click('Forget service');
  await click('Keep service');
  await click('Forget service');
  await click('Confirm forget');
  await reload();
  assert.equal(await page.getByLabel(open).inputValue(), '');
  assert.deepEqual(errors, []);
});

// The three-Home network harness owns its own browser processes and routes.
test(
  'four Homes lose the organizer and three guests review a new direct group',
  {
    skip: !!(
      process.env.CG_TEST_RELAY ||
      process.env.CG_SPLIT_VISIT ||
      process.env.CG_TEST_ROOM_SERVER
    ),
    timeout: 150000,
  },
  async (t) => {
    const browser = await visitBrowser(t);
    t.after(() => closeVisitBrowser(browser));
    const start = setup(t);
    const aliases = ['Willow', 'Birch', 'Rose', 'Cedar'];
    const { meetingFile, server } = await family(t, 20000);
    let exchanges = 0;
    server.on('request', () => exchanges++);
    const homes = await Promise.all(
      aliases.map((alias, i) => start(alias, i ? { meetingFile } : {})),
    );
    const local = (i) => 'Local ' + i;
    async function pair(a, b) {
      const x = await homes[a].api({ op: 'offer', name: local(b) });
      const y = await homes[b].api({ op: 'offer', name: local(a) });
      await homes[a].api({ op: 'save', id: x.id, card: y.card });
      await homes[b].api({ op: 'save', id: y.id, card: x.card });
      return x.id;
    }
    const members = [];
    for (const i of [1, 2, 3]) members.push(await pair(0, i));
    await homes[0].api({
      op: 'createGroup',
      name: 'My private group',
      members,
    });
    // Only Rose has both remaining guests saved. Birch and Cedar have no
    // saved relationship with each other and must not be paired implicitly.
    await pair(2, 1);
    await pair(2, 3);
    const errors = [];
    const button = (p, name) => p.getByRole('button', { name, exact: true });
    // Keep the call site in Playwright's stack without logging a dialog
    // that may contain complete invitations or comparison numbers.
    async function click(p, name) {
      await button(p, name).click();
    }
    const field = (p, name) => p.getByRole('textbox', { name, exact: true });
    const log = (p) => p.getByRole('log', { name: 'Group messages' });
    const pages = await Promise.all(
      homes.map(async (home) => {
        const p = await browser.newPage({
          permissions: ['local-network-access', 'camera', 'microphone'],
          viewport: { width: 375, height: 660 },
          reducedMotion: 'reduce',
          deviceScaleFactor: 0.35,
        });
        p.setDefaultTimeout(15000);
        p.on('pageerror', (e) => errors.push(e.name));
        await limitRequests(p, new URL(home.url).origin, false, errors);
        await p.addInitScript(() => {
          window.devices = [];
          const open = navigator.mediaDevices.getUserMedia.bind(
            navigator.mediaDevices,
          );
          navigator.mediaDevices.getUserMedia = async (constraints) => {
            const media = await open(constraints);
            window.devices.push(media);
            return media;
          };
        });
        await p.goto(home.url.replace('#', '#visit:'));
        // All four app shells are booting concurrently on one CI runner.
        await p.locator('dialog.visit[open]').waitFor({ timeout: 30000 });
        await click(p, 'Groups');
        return p;
      }),
    );
    const [a, b, c, d] = pages;
    const rest = [b, c, d];
    async function review(host, others) {
      await host.getByLabel('I approve sharing these aliases').check();
      await click(host, 'Create invitations');
      const digits = await host.getByLabel('Group comparison').innerText();
      for (const i of others) {
        const p = pages[i];
        const code = await field(
          host,
          'Invitation for ' + local(i) + ' · ' + aliases[i],
        ).inputValue();
        await field(p, 'Group invitation').fill(code);
        await click(p, 'Check invitation');
        assert.equal(
          (await p.getByLabel('Group comparison').innerText()) === digits,
          true,
        );
        assert.equal(await button(p, 'Approve group').isDisabled(), true);
        await p.getByLabel('I checked everyone and all nine digits').check();
        await click(p, 'Approve group');
        const reply = await field(p, 'Your group reply').inputValue();
        await field(host, 'Group reply').fill(reply);
        await click(host, 'Check reply');
        await host
          .getByText(
            new RegExp(
              '^' +
                (others.indexOf(i) + 1) +
                ' of .* approved|^Everyone approved this list',
            ),
          )
          .waitFor();
      }
      await click(host, 'Host direct chat');
      for (const i of others) {
        const p = pages[i];
        const invite = await field(
          host,
          'Chat invitation for ' + aliases[i],
        ).inputValue();
        await field(p, 'Chat invitation').fill(invite);
        await click(p, 'Join direct chat');
        await field(host, 'Chat reply from ' + aliases[i]).fill(
          await field(p, 'Your chat reply').inputValue(),
        );
        await click(host, 'Connect ' + aliases[i]);
      }
      for (const p of [host, ...others.map((i) => pages[i])])
        await log(p).waitFor();
      return digits;
    }
    await click(a, 'Review group');
    await field(a, 'Your alias').fill(aliases[0]);
    for (const i of [1, 2, 3]) {
      await field(a, 'Alias for ' + local(i)).fill(aliases[i]);
      await click(pages[i], 'I have an invitation');
      await click(pages[i], local(0));
    }
    async function matchOrganizer(p, planning) {
      const open = planning ? 'Plan a backup organizer' : 'Choose a new organizer';
      await click(p, open);
      const leader = p.getByRole('combobox', {
        name: 'New organizer',
        exact: true,
      });
      await leader.waitFor();
      assert.equal(await leader.locator('option[value="Willow"]').count(), 0);
      await leader.selectOption('Rose');
      const submit = planning ? 'Keep backup for this visit' : 'Review new group';
      assert.equal(await button(p, submit).isDisabled(), true);
      for (const i of p === c ? [1, 3] : [2]) {
        const contact = p.getByRole('combobox', {
          name: 'Contact for ' + aliases[i],
          exact: true,
        });
        assert.equal(
          await contact
            .locator('option')
            .filter({ hasText: local(0) })
            .count(),
          0,
        );
        await contact.selectOption({ label: local(i) });
      }
      if (p === c) {
        assert.ok(
          await p
            .getByRole('combobox', { name: 'Contact for Cedar', exact: true })
            .locator('option')
            .filter({ hasText: local(1) })
            .evaluate((option) => option.disabled),
        );
      }
      return leader;
    }
    const prior = await review(a, [1, 2, 3]);
    assert.equal(await button(a, 'Plan a backup organizer').count(), 0);
    for (const p of rest) {
      await matchOrganizer(p, true);
      await click(p, 'Keep backup for this visit');
      if (p === d) {
        await click(p, 'Forget backup');
        await matchOrganizer(p, true);
        await click(p, 'Keep backup for this visit');
      }
      await p.getByText('Backup organizer · Rose', { exact: true }).waitFor();
      assert.equal(await button(p, 'Review backup with Rose').count(), 0);
      assert.equal(await p.evaluate(() => window.devices.length), 0);
    }
    assert.equal(exchanges, 0);
    await field(b, 'Message everyone').fill('Only in first room');
    await click(b, 'Send to group');
    for (const p of pages)
      await log(p).getByText('Only in first room').waitFor();
    await click(a, 'Invite everyone · Microphone');
    for (const p of rest) await click(p, 'Join with microphone');
    const connected = (p) =>
      p
        .getByText('Group call connected', { exact: true })
        .waitFor({ timeout: 25000 });
    await Promise.all(pages.map(connected));
    await field(d, 'Message everyone').fill('Do not send this');
    // Closing the organizer window and owner service sends no Leave message.
    await closeVisitPage(a);
    await homes[0].close();
    for (const p of rest) {
      await button(p, 'Choose a new organizer').waitFor({ timeout: 15000 });
      await p.waitForFunction(
        () =>
          window.devices.length === 1 &&
          window.devices[0].getTracks().every((t) => t.readyState === 'ended'),
      );
      if (p !== b) {
        await click(p, 'Review backup with Rose');
        continue;
      }
      // A changed saved label must invalidate the plan before any invitation.
      const changed = async (route) => {
        if (route.request().postDataJSON()?.op !== 'list')
          return route.fallback();
        const response = await route.fetch();
        const json = await response.json();
        json.items.find((item) => item.name === local(2)).name = 'Changed';
        await route.fulfill({ response, json });
      };
      await p.route('**/api/visit-contacts', changed);
      await click(p, 'Review backup with Rose');
      await p.getByText(/Couldn’t confirm the backup/).waitFor();
      await p.unroute('**/api/visit-contacts', changed);
      assert.equal(await field(p, 'Group invitation').count(), 0);
      const leader = await matchOrganizer(p, false);
      {
        // Cancel while the address book is being rechecked. A late result
        // must never clear the unsaved conversation or begin another review.
        const endpoint = '**/api/visit-contacts';
        const entered = Promise.withResolvers();
        const resume = Promise.withResolvers();
        const hold = async (route) => {
          if (route.request().postDataJSON()?.op !== 'list')
            return route.fallback();
          const response = await route.fetch();
          entered.resolve();
          await resume.promise;
          await route.fulfill({ response }).catch(() => {});
        };
        await p.route(endpoint, hold);
        try {
          await click(p, 'Review new group');
          await entered.promise;
          await click(p, 'Cancel new group');
        } finally {
          resume.resolve();
          await p.unroute(endpoint, hold);
        }
        await click(p, 'Choose a new organizer');
        await leader.selectOption('Rose');
        await p
          .getByRole('combobox', { name: 'Contact for Rose', exact: true })
          .selectOption({ label: local(2) });
        assert.equal(await field(p, 'Group invitation').count(), 0);
      }
      await click(p, 'Review new group');
    }
    // A real signed invitation from the selected host with swapped seats
    // must still fail before the viewer can approve.
    const roster = (await homes[2].api({ op: 'list' })).items;
    const wrong = await homes[2].api({
      op: 'beginOneTimeReview',
      members: [1, 3].map((i) => roster.find((p) => p.name === local(i)).id),
      names: ['Rose', 'Cedar', 'Birch'],
    });
    await field(b, 'Group invitation').fill(wrong.invitations[0]);
    await click(b, 'Check invitation');
    await b.getByText(/does not match the previous group/).waitFor();
    assert.equal(await button(b, 'Approve group').count(), 0);
    await homes[2].api({ op: 'cancelReview', review: wrong.review });
    // Automatic introduction is available through their own meeting server.
    // Only the explicit choices below may send it anything.
    assert.equal(await field(c, 'Your alias').inputValue(), 'Rose');
    assert.equal(await field(c, 'Your alias').isEditable(), false);
    assert.equal(await button(c, 'Create invitations').isDisabled(), true);
    await c.getByLabel('I approve sharing these aliases').check();
    for (const p of rest) {
      const exchange = p.getByLabel('Review without copying codes');
      assert.equal(await exchange.isChecked(), false);
      await exchange.check();
      assert.equal(await p.getByLabel('Use only our family relay').count(), 0);
    }
    assert.equal(exchanges, 0);
    await click(b, 'Receive private invitation');
    await click(c, 'Start private review');
    await click(d, 'Receive private invitation');
    const number = await c.getByLabel('Group comparison').innerText();
    assert.notEqual(number, prior);
    for (const p of [b, d]) {
      assert.equal(
        (await p
          .getByLabel('Group comparison')
          .innerText({ timeout: 15000 })) === number,
        true,
      );
      assert.equal(await button(p, 'Approve group').isDisabled(), true);
      await p.getByLabel('I checked everyone and all nine digits').check();
      await click(p, 'Approve group');
    }
    assert.ok(exchanges > 0);
    for (const p of rest) {
      const exchange = p.getByLabel('Exchange chat codes automatically');
      assert.equal(await exchange.isChecked(), false);
      await exchange.check();
      assert.equal(await p.getByLabel('Use only our family relay').count(), 0);
      assert.equal(
        await p.evaluate(() =>
          window.devices
            .flatMap((s) => s.getTracks())
            .some((t) => t.readyState === 'live'),
        ),
        false,
      );
    }
    await click(c, 'Host direct chat');
    for (const p of [b, d]) await click(p, 'Join direct chat');
    for (const p of rest) await log(p).waitFor({ timeout: 15000 });
    for (const p of rest) {
      assert.equal(await log(p).innerText(), '');
      assert.equal(await field(p, 'Message everyone').inputValue(), '');
      assert.equal(await p.evaluate(() => window.devices.length), 1);
    }
    await field(d, 'Message everyone').fill('Second room only');
    await click(d, 'Send to group');
    for (const p of rest) await log(p).getByText('Second room only').waitFor();
    await click(c, 'Invite everyone · Mic and camera');
    await click(b, 'Join with microphone');
    await click(d, 'Join with mic and camera');
    await Promise.all(rest.map(connected));
    const tracks = await Promise.all(
      rest.map((p) =>
        p.evaluate(() =>
          window.devices
            .flatMap((s) => s.getTracks())
            .filter((t) => t.readyState === 'live')
            .map((t) => t.kind)
            .sort(),
        ),
      ),
    );
    assert.deepEqual(tracks, [
      ['audio'],
      ['audio', 'video'],
      ['audio', 'video'],
    ]);
    for (const home of homes.slice(1))
      assert.deepEqual((await home.api({ op: 'listGroups' })).items, []);
    await click(c, 'Leave group chat');
    for (const p of [b, d]) {
      await p.getByText(/Rose left the group/).waitFor();
      assert.equal(await button(p, 'Choose a new organizer').count(), 0);
    }
    assert.deepEqual(errors, []);
    t.diagnostic(
      'VISIT_REGROUP ' +
        JSON.stringify({ homes: pages.length, remaining: rest.length, tracks }),
    );
  },
);

// Three Homes share one scenario. Give the final parallel ICE and contact
// comparison its own budget in addition to the two earlier rings, chooser
// interactions, signed reply checks and message delivery.
const inboxComparisonMs = 32_000;
test(
  'several saved contacts can ring, but only the first verified request reaches the owner',
  { timeout: 45_000 + inboxComparisonMs },
  async (t) => {
    const startedAt = performance.now();
    const stage = (name) =>
      t.diagnostic('INBOX_STEP ' + name + ' ' + Math.round(performance.now() - startedAt));
    const { meetingFile, origin, server } = await family(t, 9000);
    const start = setup(t);
    const home = await start('owner', { meetingFile });
    async function save(name) {
      const peer = await start(name, { meetingFile });
      const local = await home.api({ op: 'offer', name });
      const other = await peer.api({ op: 'offer', name: 'Owner' });
      await home.api({ op: 'save', id: local.id, card: other.card });
      await peer.api({ op: 'save', id: other.id, card: local.card });
      return {
        url: peer.url,
        ask: () => peer.request({ op: 'ring', action: 'ask', id: other.id }),
        member: { id: local.id, meeting: origin },
      };
    }
    const fern = await save('Fern');
    const oak = await save('Oak');
    const contacts = [fern.member, oak.member];
    const listen = { op: 'waitForContacts', contacts };
    const wire = [];
    server.on('request', (req) =>
      req.on('data', (chunk) => wire.push(chunk.toString())),
    );
    for (const bad of [
      [],
      [fern.member],
      [fern.member, fern.member],
      [fern.member, { ...oak.member, meeting: 'https://other.invalid' }],
      [fern.member, { ...oak.member, setup: 'wrong' }],
      [fern.member, { ...oak.member, id: '../bad' }],
      [...contacts, ...contacts, fern.member],
    ])
      assert.ok(
        (await home.request({ ...listen, contacts: bad })).status >= 400,
      );
    assert.equal(wire.length, 0);

    const browser = await visitBrowser(t);
    t.after(() => closeVisitBrowser(browser));
    const page = await browser.newPage({
      reducedMotion: 'reduce',
      viewport: { width: 900, height: 600 },
    });
    page.setDefaultTimeout(7000);
    await page.addInitScript(() => {
      window.connections = 0;
      window.captures = 0;
      window.RTCPeerConnection = class extends RTCPeerConnection {
        constructor(...args) {
          super(...args);
          window.connections++;
        }
      };
      navigator.mediaDevices.getUserMedia = () => {
        window.captures++;
        throw Error('unexpected capture');
      };
    });
    const errors = [];
    await limitRequests(page, new URL(home.url).origin, false, errors);
    await page.goto(home.url.replace('#', '#visit:'));
    const button = (name) => page.getByRole('button', { name, exact: true });
    await button('Saved contacts').click();
    await button('Listen for several people').click();
    const begin = button('Listen for five minutes');
    await page.getByRole('checkbox', { name: /Fern/ }).check();
    assert.equal(await begin.isDisabled(), true);
    assert.equal(wire.length, 0);
    await page.getByRole('checkbox', { name: /Oak/ }).check();
    await begin.click();
    await button('Keep listening in Home').click();
    await button('Visit · Listening').waitFor();
    stage('listening');
    const incoming = oak.ask();
    const decline = button('Decline visit');
    await decline.waitFor();
    assert.match(
      await page.getByRole('alert').innerText(),
      /Oak would like to visit/,
    );
    assert.ok(
      await decline.evaluate((element) => element === document.activeElement),
    );
    assert.deepEqual(
      await page.evaluate(() => [window.connections, window.captures]),
      [0, 0],
    );
    await decline.click();
    assert.deepEqual(await (await incoming).json(), { declined: true });
    assert.deepEqual(errors, []);
    // The other contact is no longer busy, so a fresh wait can admit them.
    stage('declined');
    const next = home.api(listen);
    const reply = fern.ask();
    const { id, review } = await next;
    assert.equal(id, fern.member.id);
    assert.equal(
      (
        await home.request({
          op: 'ring',
          id: oak.member.id,
          review,
          action: 'accept',
        })
      ).status,
      410,
    );
    const decision = { op: 'ring', id, review, action: 'accept' };
    const approved = await home.api(decision);
    const caller = await (await reply).json();
    assert.equal(approved.attempt.length, 64);
    assert.equal(approved.attempt, caller.attempt);
    assert.equal((await home.request(decision)).status, 410);
    for (const body of wire)
      assert.deepEqual(Object.keys(JSON.parse(body)).sort(), [
        'data',
        'room',
        'side',
      ]);
    // Reopen the signed chooser. Accepting must use the actual caller's
    // identity, even if they were neither first nor the previous caller.
    stage('replay-blocked');
    await button('Clear selection').click();
    await button('Saved contacts').click();
    await button('Listen for several people').click();
    for (const name of [/Oak/, /Fern/])
      await page.getByRole('checkbox', { name }).check();
    await begin.click();
    await button('Keep listening in Home').click();
    await button('Visit · Listening').waitFor();
    const visitor = await browser.newPage({ reducedMotion: 'reduce' });
    visitor.setDefaultTimeout(9000);
    await limitRequests(visitor, new URL(fern.url).origin, false, errors);
    await visitor.goto(fern.url.replace('#', '#visit:'));
    const press = (name) =>
      visitor.getByRole('button', { name, exact: true }).click();
    await press('Saved contacts');
    await press('Owner');
    stage('calling');
    await press('Ask to visit');
    await button('Accept visit').waitFor();
    assert.match(
      await page.getByRole('alert').innerText(),
      /Fern would like to visit/,
    );
    await button('Accept visit').click();
    // Both peers gather ICE candidates and verify the saved contact before
    // showing digits. Wait for the same comparison step as the TV visit,
    // without changing the shorter timeout for ordinary UI interactions.
    stage('comparing');
    const digits = await Promise.all(
      [page, visitor].map(async (p, index) => {
        await p
          .getByRole('button', { name: 'Numbers match', exact: true })
          .waitFor({ timeout: inboxComparisonMs });
        const expected = index === 0 ? 'Fern' : 'Owner';
        await p
          .getByText('Saved contact verified · ' + expected, { exact: true })
          .waitFor();
        return p.locator('.visit-number').innerText();
      }),
    );
    // Keep verification digits out of assertion diagnostics.
    assert.ok(/^\d{4} \d{4}$/.test(digits[0]));
    assert.ok(digits[0] === digits[1], 'Saved visit comparison mismatch');
    stage('matched');
    await button('Numbers match').click();
    await press('Numbers match');
    const message = page.getByRole('textbox', {
      name: 'Visit message',
      exact: true,
    });
    await message.fill('Welcome home');
    await message.press('Enter');
    await visitor.getByText('Welcome home', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.captures), 0);
    stage('delivered');
    await button('Leave visit').click();
    assert.deepEqual(errors, []);
    t.diagnostic(
      'VISIT_INBOX ' +
        JSON.stringify({
          contacts: contacts.length,
          declined: true,
          distinct: id !== oak.member.id,
          replayBlocked: true,
        }),
    );
  },
);

test('competing inbox reviews dismiss only unclaimed decisions and stop on disconnect', async (t) => {
  const {
    visitContacts,
  } = require('../../apps/home-desktop/garden-view/visit-contacts.cjs');
  const root = fs.mkdtempSync(join(tmpdir(), 'contact-inbox-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const origin = 'https://meet.invalid';
  const calls = [];
  let blocked = false;
  const meeting = {
    origin,
    async ring(item, input, signal) {
      calls.push(input);
      if (input.action === 'dismiss') return [200, {}];
      if (blocked) {
        await new Promise((resolve) =>
          signal.addEventListener('abort', resolve, { once: true }),
        );
        return [502];
      }
      // Both contacts have already produced signed, short-lived reviews by
      // the time the first wait resolves. Simulate that exact race.
      return [200, { review: item.id, expires: Date.now() + 30000 }];
    },
  };
  const command = visitContacts(root, '0'.repeat(64), meeting);
  const contacts = ['Oak', 'Fern'].map((name) => {
    const [, offer] = command({ op: 'offer', name });
    const card = require('node:crypto')
      .generateKeyPairSync('ed25519')
      .publicKey.export({ format: 'jwk' }).x;
    assert.equal(command({ op: 'save', id: offer.id, card })[0], 200);
    return { id: offer.id, meeting: origin };
  });
  const input = { op: 'waitForContacts', contacts };
  const controller = new AbortController();
  const [status, winner] = await command(input, controller.signal);
  assert.equal(status, 200);
  const loser = contacts.find((c) => c.id !== winner.id);
  assert.deepEqual(calls.slice(2), [
    { op: 'ring', id: loser.id, action: 'dismiss', review: loser.id },
  ]);
  blocked = true;
  const result = command(input, controller.signal);
  controller.abort();
  assert.equal((await result)[0], 410);
  assert.deepEqual(
    calls.slice(3).map((c) => c.action),
    ['wait', 'wait'],
  );
  assert.equal((await command(input, controller.signal))[0], 410);
  assert.equal(calls.length, 5);
  // A failed transport must not strand a simultaneous verified review.
  const dismissed = [];
  meeting.ring = async (item, request) => {
    if (request.action === 'dismiss') {
      dismissed.push(request.review);
      return [200, {}];
    }
    if (item.id === contacts[0].id) throw Error('Disconnected');
    return [200, { review: item.id, expires: Date.now() + 30000 }];
  };
  assert.equal((await command(input, new AbortController().signal))[0], 502);
  assert.deepEqual(dismissed, [contacts[1].id]);
});

test(
  'four private meeting settings stay scoped and changing one stops the whole wait',
  { timeout: 15000 },
  async (t) => {
    const home = await setup(t)('owner');
    const contacts = [];
    const requests = [];
    const stopped = [];
    let started = 0;
    for (const name of ['Fern', 'Pine', 'Oak', 'Maple']) {
      const { server, origin, token } = await family(t, 9000);
      const { id } = await home.api({ op: 'offer', name });
      const card = require('node:crypto')
        .generateKeyPairSync('ed25519')
        .publicKey.export({ format: 'jwk' }).x;
      await home.api({ op: 'save', id, card });
      const config = await home.api({ op: 'attachMeeting', id, origin, token });
      contacts.push({ id, ...config });
      requests.push(new Promise((resolve) => {
        server.once('request', (_, res) => {
          started++;
          stopped.push(new Promise((done) => res.once('close', done)));
          resolve();
        });
      }));
    }
    const listen = { op: 'waitForContacts', contacts };
    const stale = structuredClone(listen);
    stale.contacts[3].setup = contacts[0].setup;
    assert.equal((await home.request(stale)).status, 409);
    assert.equal((await home.request(listen, 'wrong')).status, 401);
    assert.equal(started, 0);
    const result = home.request(listen);
    await Promise.all(requests);
    const { id, setup: version } = contacts[3];
    await home.api({ op: 'removeMeeting', id, setup: version });
    assert.equal((await result).status, 502);
    await Promise.all(stopped);
    assert.equal((await home.request(listen)).status, 409);
  },
);
