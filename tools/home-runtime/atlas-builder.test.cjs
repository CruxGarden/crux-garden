// Two private Homes, their built clients, separate browser profiles, real
// WebRTC. Keep fixtures off the network and permissions in the owning tab.
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const {
  visitBrowser,
  limitRequests,
  closeVisitBrowser,
} = require('./visit-fixtures.cjs');
const runtime = process.env.HOME_RUNTIME;
const { startHome } = require(join(runtime, 'home.cjs'));
const button = (page, name) => page.getByRole('button', { name, exact: true });
const click = (page, name) => button(page, name).click();
const content = (page) => page.getByLabel('Project content', { exact: true });
const waitText = (page, expected) =>
  page.waitForFunction(
    (text) =>
      document.querySelector('[aria-label="Project content"]')?.value === text,
    expected,
  );

async function profile(t) {
  const dir = mkdtempSync(join(tmpdir(), 'garden-live-'));
  const home = await startHome(runtime, dir);
  t.after(async () => {
    await home.close();
    rmSync(dir, { recursive: true, force: true });
  });
  let id = 0;
  await home.navigate({ v: 1, id: ++id, op: 'hello' });
  const command = async (value, revision) => {
    const { result } = await home.navigate({
      v: 1,
      id: ++id,
      op: 'builder',
      value,
      revision,
    });
    assert.ifError(result.error);
    return result;
  };
  const list = () => command({ action: 'list' });
  const write = async (value) => command(value, (await list()).revision);
  return {
    home,
    pin: (id) => write({ action: 'addToApps', id }),
    unpin: (id) => write({ action: 'removeFromApps', id }),
    read: async (id) => (await command({ action: 'read', id })).project,
    save: async (draft) => (await write({ ...draft, action: 'save' })).project,
    invite: async (id) => (await write({ action: 'invite', id })).inviteId,
    projects: async () => (await list()).projects,
  };
}

async function pair(t, seed) {
  // Drain the isolated browsers' loopback requests before stopping either Home.
  const browsers = [];
  t.after(() => Promise.all(browsers.map(closeVisitBrowser)));
  const owner = await profile(t);
  const guest = await profile(t);
  const original = await owner.save(seed);
  const ticket = await owner.invite(original.id);
  const split = process.env.CG_SPLIT_VISIT;
  if (split) assert.match(split, /^cg-visit-[a-f0-9]{16}$/);
  const ownerBrowser = await visitBrowser(t, split, 'a');
  browsers.push(ownerBrowser);
  const guestBrowser = split ? await visitBrowser(t, split, 'b') : ownerBrowser;
  if (split) browsers.push(guestBrowser);
  const errors = [];
  const actions = [];
  async function open(browser, profile, inviteId) {
    const page = await browser.newPage({
      // Match the Visit fixtures on software GPUs. Keep CSS pixels and the
      // real peer connection, and reduce the two background framebuffers.
      deviceScaleFactor: 0.35,
      permissions: ['local-network-access'],
      reducedMotion: 'reduce',
    });
    page.setDefaultTimeout(split ? 30000 : 12000);
    page.on('pageerror', (e) => errors.push(e.name));
    page.on('request', (r) => {
      if (new URL(r.url()).pathname === '/api/builder-project')
        actions.push([
          profile === owner ? 'owner' : 'guest',
          r.postDataJSON().action,
        ]);
    });
    await limitRequests(page, new URL(profile.home.url).origin, split, errors);
    await page.addInitScript(() => {
      window.framesSent = [];
      window.RTCPeerConnection = class extends RTCPeerConnection {
        createDataChannel(label, options) {
          if (label === 'project-v1') window.builderPeer = this;
          const channel = super.createDataChannel(label, options);
          if (['project-v1', 'jam-v1'].includes(label)) {
            const send = channel.send.bind(channel);
            channel.send = (data) => {
              window.framesSent.push(JSON.parse(data));
              send(data);
            };
          }
          return channel;
        }
      };
    });
    await page.goto(
      profile.home.url.replace(
        '#',
        inviteId ? '#visit:' + inviteId + ':' : '#visit:',
      ),
    );
    await page
      .getByRole('dialog', { name: 'Visit' })
      .waitFor({ timeout: 30000 });
    assert.equal(new URL(page.url()).hash, '');
    assert.equal(
      await page.evaluate(
        (id) =>
          JSON.stringify([
            sessionStorage,
            localStorage,
            history.state,
          ]).includes(id),
        ticket,
      ),
      false,
    );
    return page;
  }
  const [a, b] = await Promise.all([open(ownerBrowser, owner, ticket), open(guestBrowser, guest)]);
  if (split) {
    for (const page of [a, b]) {
      await page.getByText('Family relay', { exact: true }).click();
      await page.getByLabel('Allow a relay for this visit').check();
      await page.getByLabel('Relay address').fill('turn:' + split + '-turn:3478');
      await page.getByLabel('Relay user').fill('visit');
      await page.getByLabel('Relay password').fill(process.env.CG_VISIT_FIXTURE_PASS);
    }
  }
  await click(a, 'Create invitation');
  await b
    .getByPlaceholder('Paste invitation')
    .fill(await a.getByLabel('Your invitation').inputValue());
  await click(b, 'Join visit');
  await a
    .getByPlaceholder('Paste reply')
    .fill(await b.getByLabel('Your reply').inputValue());
  await click(a, 'Connect');
  await click(a, 'Numbers match');
  await click(b, 'Numbers match');
  await button(a, 'Review project').waitFor();
  if (split) {
    for (const page of [a, b]) {
      await page.waitForFunction(() => !!window.builderPeer);
      const route = await page.evaluate(async () => {
        const stats = await window.builderPeer.getStats();
        const transport = [...stats.values()].find((row) => row.selectedCandidatePairId);
        const pair = stats.get(transport.selectedCandidatePairId);
        const local = stats.get(pair.localCandidateId);
        return [local.candidateType, local.relayProtocol];
      });
      assert.deepEqual(route, ['relay', 'tcp']);
    }
  }
  assert.equal(await button(b, 'Review project').count(), 0);
  assert.deepEqual(actions, []);
  await click(a, 'Review project');
  const preview = a.getByRole('region', { name: 'Review Atlas invitation' });
  await preview.getByText(seed.title, { exact: true }).waitFor();
  await preview.getByText('Guest', { exact: true }).waitFor();
  assert.deepEqual(await a.evaluate(() => window.framesSent), []);
  await click(a, 'Send invitation');
  const music = seed.kind === 'music';
  const join = music ? 'Join music' : 'Join Builder';
  await button(b, join).waitFor();
  const before = await a.evaluate(() => window.framesSent);
  assert.equal(before.length, 1);
  const [[action, id, ...info]] = before;
  assert.equal(action, 'invite');
  assert.ok(id !== ticket && id !== original.id);
  assert.deepEqual(info, music ? [] : [seed.kind, 2]);
  assert.deepEqual(actions, [['owner', 'claim']]);
  assert.equal(await b.getByText(seed.title, { exact: true }).count(), 0);
  await click(b, join);
  await button(a, music ? 'End music' : 'End session').waitFor();
  for (const page of [a, b]) {
    await button(page, 'Leave visit').waitFor();
    await page.locator('.visit-identity').getByText('Guest').waitFor();
  }
  const check = async () => {
    for (const page of [a, b]) {
      const sent = await page.evaluate(() => JSON.stringify(window.framesSent));
      for (const secret of [
        ticket,
        original.id,
        new URL(owner.home.url).hash.slice(1),
        new URL(guest.home.url).hash.slice(1),
      ])
        assert.ok(!sent.includes(secret), 'a local identifier left the device');
    }
    assert.deepEqual(errors, []);
  };
  return { a, b, owner, guest, original, actions, check };
}

test(
  'Atlas invitation scopes edits to one Crux, freezes local approval and leaves the guest a copy',
  { timeout: 60000 },
  async (t) => {
    const seed = {
      kind: 'file',
      title: 'A night in the garden',
      body: 'We brought blankets to the hill.',
    };
    const { a, b, owner, guest, original, actions, check } = await pair(
      t,
      seed,
    );
    const text = seed.body + '\n\nThe first star appeared above the oak.';
    await waitText(b, seed.body);
    await content(b).fill(text);
    await waitText(a, text);
    await a.getByLabel('Project title').fill('Our stargazing journal');
    await b.waitForFunction(
      () =>
        document.querySelector('[aria-label="Project title"]')?.value ===
        'Our stargazing journal',
    );
    await click(a, 'Review changes');
    await a.getByText('Save changes to', { exact: false }).waitFor();
    await content(b).fill('A later draft');
    await waitText(a, 'A later draft');
    assert.equal(await a.locator('.builder-save pre').textContent(), text);
    assert.deepEqual(await owner.read(original.id), original);
    assert.deepEqual(await guest.projects(), []);
    await click(a, 'Save changes');
    await a.getByText(/Saved changes to/).waitFor();
    assert.deepEqual(await owner.read(original.id), {
      ...original,
      body: text,
    });
    await click(b, 'Keep in Library');
    await click(b, 'Save copy');
    await b.getByText(/Saved .* to your Library/).waitFor();
    const [copy] = await guest.projects();
    assert.notEqual(copy.id, original.id);
    assert.equal((await guest.read(copy.id)).body, 'A later draft');
    assert.equal(copy.title, 'Our stargazing journal');
    assert.deepEqual(actions, [
      ['owner', 'claim'],
      ['owner', 'update'],
      ['guest', 'save'],
    ]);
    // A stale grant cannot overwrite an independent edit made in Atlas.
    await click(a, 'Review changes');
    const changed = await owner.save({
      ...seed,
      id: original.id,
      body: 'Private changes',
    });
    await click(a, 'Save changes');
    await a.getByText(/The original changed/).waitFor();
    await button(a, 'Save copy').waitFor();
    assert.deepEqual(await owner.read(original.id), changed);
    const released = a.waitForResponse(
      (r) =>
        r.url().endsWith('/api/builder-project') &&
        r.request().postDataJSON().action === 'release',
    );
    await click(b, 'End session');
    await released;
    await button(a, 'Save copy').waitFor();
    assert.equal(await button(a, 'Save changes').count(), 0);
    await click(a.locator('.builder-save'), 'Cancel');
    await a.getByText('Keep the last Builder draft').click();
    await click(a, 'Keep in Library');
    await a.locator('.builder-recovery summary').last().click();
    assert.equal(
      await a.locator('.builder-recovery pre').textContent(),
      'A later draft',
    );
    assert.equal(await button(a, 'Review changes').count(), 0);
    await check();
    await click(a.locator('.builder-recovery'), 'Cancel');
    // Dropping the remote browser entirely must not discard the last local
    // draft or promote a recovery copy to write access.
    await click(a, 'Build together');
    await click(a, 'Write');
    await click(b, 'Join Builder');
    await content(a).fill('A new draft before the connection dropped.');
    await waitText(b, 'A new draft before the connection dropped.');
    await b.close();
    await a.locator('.builder-recovery > summary').click({ timeout: 20000 });
    await click(a, 'Keep in Library');
    await a.locator('.builder-recovery summary').last().click();
    assert.equal(
      await a.locator('.builder-recovery pre').textContent(),
      'A new draft before the connection dropped.',
    );
    assert.equal(await button(a, 'Review changes').count(), 0);
  },
);

test(
  'A private Library copy survives the other person leaving before the save reply',
  { timeout: 60000 },
  async (t) => {
    const seed = { kind: 'file', title: 'The garden', body: 'Before sunset.' };
    const { a, b, guest, actions, check } = await pair(t, seed);
    await waitText(b, seed.body);
    await click(b, 'Keep in Library');
    const name = 'My evening notes';
    const field = b.getByLabel('Name in Library');
    await field.fill(name);
    await content(a).fill('After sunset.');
    await waitText(b, 'After sunset.');
    const held = Promise.withResolvers();
    await b.route('**/api/builder-project', (route) => held.resolve(route), { times: 1 });
    await click(b, 'Save copy');
    const route = await held.promise;
    await check();
    assert.ok(!(await b.evaluate(() => JSON.stringify(window.framesSent))).includes(name));
    await click(a, 'Leave visit');
    await b.locator('.builder-recovery > summary').waitFor();
    assert.equal(await field.count(), 1);
    assert.equal(await field.inputValue(), name);
    assert.equal(await button(b, 'Save copy').isDisabled(), true);
    await route.abort();
    await b.getByText(/Save unconfirmed/).waitFor();
    assert.deepEqual(await guest.projects(), []);
    assert.equal(actions.filter(([, action]) => action === 'save').length, 1);
    await click(b, 'Save copy');
    await b.getByText(/Saved .* to your Library/).waitFor();
    const [saved] = await guest.projects();
    assert.equal(saved.title, name);
    assert.equal((await guest.read(saved.id)).body, seed.body);
    await b.locator('.builder-recovery > summary').click();
    await click(b, 'Keep in Library');
    assert.equal(await b.locator('.builder-recovery pre').textContent(), 'After sunset.');
  },
);

test(
  'An Atlas music invitation shares only the selected lane after acceptance',
  { timeout: 60000 },
  async (t) => {
    const body = [
      '1000000000000000',
      ...Array(7).fill('0000000000000000'),
    ].join('\n');
    const { a, b, owner, original, check } = await pair(t, {
      kind: 'music',
      title: 'Morning bells',
      body,
      voice: 2,
    });
    await button(b, 'Row 1, step 1, friend playing').waitFor();
    await b.getByText('Friend · bell').waitFor();
    await click(b, 'Row 2, step 2');
    await button(a, 'Row 2, step 2, friend playing').waitFor();
    await click(a, 'Pluck');
    await click(a, 'Row 3, step 3');
    await click(a, 'Review changes');
    await click(a, 'Save changes');
    await a.getByText(/Saved changes to/).waitFor();
    assert.deepEqual(await owner.read(original.id), {
      ...original,
      voice: 1,
      body: body.slice(0, 36) + '1' + body.slice(37),
    });
    await click(a, 'End music');
    await check();
  },
);

test(
  'Atlas app drafts are shared by consent, play privately and save to the same Crux',
  { timeout: process.env.CG_SPLIT_VISIT ? 180000 : 60000 },
  async (t) => {
    const seed = {
      kind: 'app',
      title: 'Family game',
      body: '# Table\n= Stars',
    };
    const { a, b, owner, guest, original, check } = await pair(t, seed);
    await waitText(b, seed.body);
    const body =
      seed.body +
      '\n[ ] Ready\n> Rules\n# Rules\n<img src=x onerror=alert(1)>\n> Table';
    await content(b).fill(body);
    await waitText(a, body);
    for (const page of [a, b]) await click(page, 'Preview');
    await click(a, 'Increase Stars');
    assert.equal(await b.locator('.app-page output').textContent(), '0');
    await click(a, 'Rules →');
    assert.equal(await a.locator('.app-page img').count(), 0);
    await click(a, 'Previous page');
    assert.equal(await a.locator('.app-page output').textContent(), '1');
    assert.deepEqual(await owner.read(original.id), original);
    await click(a, 'Edit');
    await click(a, 'Review changes');
    await click(a, 'Save changes');
    await a.getByText(/Saved changes to/).waitFor();
    assert.deepEqual(await owner.read(original.id), { ...original, body });
    await click(b, 'Edit');
    await click(b, 'Keep in Library');
    await click(b, 'Save copy');
    await b.getByText(/Saved .* to your Library/).waitFor();
    const [copy] = await guest.projects();
    const local = await guest.read(copy.id);
    assert.equal(local.fromConnect, true);
    assert.equal(local.pinned, false);
    await assert.rejects(guest.pin(copy.id), { name: 'AssertionError' });
    assert.equal((await guest.read(copy.id)).pinned, false);
    await check();
  },
);

// Keep full CSS viewports and the live scene, with the same software GPU
// budget as the paired checks. The dedicated Plasma test uses native scale.
const interactive = { reducedMotion: 'reduce', deviceScaleFactor: 0.35 };

async function openHome(page, home) {
  await page.goto(home.url);
  // Cold shader compilation is separate from the interaction budget.
  await button(page, 'Atlas').waitFor({ timeout: 30000 });
}

test(
  'Web Atlas opens the same app from Apps and Library and restores its route',
  { timeout: 45000 },
  async (t) => {
    const owner = await profile(t);
    const original = await owner.save({
      kind: 'app',
      title: 'Night sky',
      body: '# Game\n= Stars\n[ ] Ready',
    });
    await owner.pin(original.id);
    const browser = await visitBrowser(t);
    t.after(() => closeVisitBrowser(browser));
    const page = await browser.newPage(interactive);
    page.setDefaultTimeout(6500);
    await openHome(page, owner.home);
    await click(page, 'Atlas');
    const places = page.getByRole('group', { name: 'Places', exact: true });
    await click(places, 'Apps');
    await click(
      page.getByRole('group', { name: 'Added to Apps' }),
      original.title,
    );
    await click(places, 'Address');
    const address = '/garden/' + original.parentId + '/crux/' + original.id;
    const route = await page.locator('.atlas-address').textContent();
    assert.ok(route.startsWith(address + '?graft='));
    // Never touch the machine's clipboard during a browser check.
    await page.evaluate(() => {
      window.copies = [];
      Object.defineProperty(navigator, 'clipboard', { value: {
        async writeText(text) {
          if (window.copies.length) throw Error('Denied');
          window.copies.push(text);
        },
      } });
    });
    await click(places, 'Copy address');
    await places.getByText('Address copied').waitFor();
    assert.deepEqual(await page.evaluate(() => window.copies), [route]);
    const atlas = page.getByRole('region', { name: 'Atlas', exact: true });
    const enter = places.getByLabel('Open Atlas address');
    await enter.fill('https://example.invalid/');
    await places.getByText(/Use a local address/).waitFor();
    const scoped = route + '&gate=' + original.parentId;
    await enter.fill(scoped + '&gate=' + original.parentId);
    await places.getByText(/unavailable on this Home/).waitFor();
    // UUID case and parameter order are normalized by the same owner that
    // verifies this placement and the dedicated Apps shortcut.
    await enter.fill(scoped.replace(/[0-9a-f-]{36}/g, id => id.toUpperCase()));
    await click(places, 'Open ' + original.title);
    await button(places, 'Via Apps').waitFor();
    assert.equal(await page.locator('.app-page').count(), 0);
    await click(atlas, 'Back');
    await click(atlas, 'Forward');
    await click(places, 'Address');
    const canonical = address + '?gate=' + original.parentId + '&' + route.split('?')[1];
    assert.equal(await page.locator('.atlas-address').textContent(), canonical);
    await click(atlas, 'Back');
    await button(places, 'Via Apps').waitFor();
    await click(page, 'Run app');
    await click(page, 'Increase Stars');
    await click(page, 'Details');
    assert.equal(await page.locator('.app-page output').textContent(), '1');
    await click(places, 'Library');
    await click(page.getByRole('region', { name: 'Atlas' }), 'Back');
    await click(places, 'Address');
    assert.equal(await page.locator('.atlas-address').textContent(), route);
    await click(places, 'Copy address');
    await places.getByText(/copy it manually/).waitFor();
    assert.equal(await page.locator('.atlas-address').textContent(), route);
    assert.equal(await page.locator('.app-page').count(), 0);
    assert.equal(new URL(page.url()).search, '');
    assert.deepEqual(
      (await owner.projects()).map((x) => x.id),
      [original.id],
    );
    // A saved history entry cannot turn into an unscoped visit after unpin.
    await enter.fill(canonical);
    await click(places, 'Open ' + original.title);
    await button(places, 'Via Apps').waitFor();
    await click(places, 'Library');
    await button(places, 'Address').waitFor();
    await owner.unpin(original.id);
    await click(atlas, 'Back');
    await atlas.getByRole('alert').filter({ hasText: /unavailable on this Home/ }).waitFor();
    assert.equal(await button(atlas, 'Run app').count(), 0);
    await click(atlas, 'Back');
    // This entry came directly from the Apps list, without pasting a path.
    await atlas.getByRole('alert').filter({ hasText: /unavailable on this Home/ }).waitFor();
    assert.equal(await button(atlas, 'Run app').count(), 0);
    await click(atlas, 'Back');
    await button(places, 'Address').waitFor();
  },
);

test(
  'Web Atlas keeps the front Crux through Orbit, Browse and Back',
  { timeout: 60000 },
  async (t) => {
    const owner = await profile(t);
    const games = [];
    for (let i = 1; i <= 7; i++) {
      games.push(
        await owner.save({
          kind: 'app',
          title: 'Constellation field guide ' + i,
          body: '# Night sky\n= Stars',
        }),
      );
    }
    const browser = await visitBrowser(t);
    t.after(() => closeVisitBrowser(browser));
    const page = await browser.newPage(interactive);
    page.setDefaultTimeout(6500);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await openHome(page, owner.home);
    await click(page, 'Atlas');
    const atlas = page.getByRole('region', { name: 'Atlas' });
    const places = atlas.getByRole('group', { name: 'Places', exact: true });
    await click(places, 'Home');
    await click(atlas, 'Find in Atlas');
    const finder = page.getByRole('region', { name: 'Find in Atlas', exact: true });
    const field = finder.getByRole('textbox');
    await field.fill('Constellation');
    await field.press('Enter');
    await click(finder, 'Next');
    await button(finder, 'Previous').waitFor();
    const choice = finder.getByRole('button', { name: /^Constellation field guide [1-7] · Library$/ });
    const title = await choice.locator('.note-link').innerText();
    const chosen = games.find(game => game.title === title.trim());
    assert.ok(chosen);
    await click(finder, 'Previous');
    await click(finder, 'Next');
    await choice.click();
    await click(places, 'Address');
    assert.equal(await page.locator('.atlas-address').textContent(),
      '/garden/' + chosen.parentId + '/crux/' + chosen.id);
    assert.equal(await page.locator('.app-page').count(), 0);
    await click(atlas, 'Back');
    await atlas.getByRole('heading', { name: 'Home', exact: true }).waitFor();
    const trail = page.getByRole('navigation', { name: 'Location' });
    const sidebar = page.getByRole('region', { name: 'Files', exact: true });
    await button(sidebar, 'Apps').waitFor();
    assert.equal(await button(sidebar, 'New note').count(), 0);
    await click(atlas, 'Orbit');
    const orbit = atlas.getByRole('group', { name: 'Orbit', exact: true });
    const front = orbit.locator('button[aria-current="true"]');
    const orbitLight = async () => {
      const scene = await front.evaluate((button) => {
        const forest = document.querySelector('canvas.understory');
        return {
          ready: forest.hasAttribute('data-ready'),
          filter: getComputedStyle(forest).filter,
          panel: getComputedStyle(button.closest('article')).backgroundColor,
          mark: getComputedStyle(button.querySelector('svg')).filter,
        };
      });
      const blur = (page.viewportSize().width * 0.75) / 100;
      assert.equal(scene.filter, scene.ready ? `brightness(0.74) blur(${blur}px)` : 'none');
      assert.equal(scene.panel === 'rgba(0, 0, 0, 0)', scene.ready);
      assert.match(scene.mark, /^drop-shadow\(.*\)$/);
    };
    const centered = async () => {
      await front.waitFor();
      const gaps = await orbit.locator('.orbit-track').evaluate((track) => {
        const area = track.getBoundingClientRect();
        const cards = Array.from(track.querySelectorAll('button'), (b) => b.getBoundingClientRect());
        const names = Array.from(track.querySelectorAll('button span'), (n) => n.getBoundingClientRect());
        for (const [i, name] of names.entries()) {
          if (name.left < area.left || name.right > area.right ||
              names.slice(0, i).some((other) => name.left < other.right && name.right > other.left &&
                name.top < other.bottom && name.bottom > other.top))
            throw new Error('Orbit captions overlap or cross the edge');
        }
        return [Math.min(...cards.map((b) => b.top)) - area.top,
          area.bottom - Math.max(...cards.map((b) => b.bottom))];
      });
      assert.ok(Math.min(...gaps) >= 0 && Math.abs(gaps[0] - gaps[1]) < 2, 'Orbit margins ' + gaps);
    };
    await centered();
    await orbitLight();
    if (
      (await button(orbit, 'Library').getAttribute('aria-current')) !== 'true'
    )
      await click(orbit, 'Library');
    await click(orbit, 'Library');
    await atlas
      .getByRole('heading', { name: 'Library', exact: true })
      .waitFor();
    await front.waitFor();
    await centered();
    const viewport = page.viewportSize();
    await page.setViewportSize({ width: 360, height: 760 });
    await centered();
    await orbitLight();
    await page.setViewportSize(viewport);
    const first = await front.textContent();
    await front.press('ArrowRight');
    const second = await front.textContent();
    assert.notEqual(first, second);
    await click(atlas, 'Browse');
    await click(atlas, 'List');
    assert.equal(await page.locator('canvas.understory').evaluate((el) => getComputedStyle(el).filter), 'none');
    await click(atlas, 'Details');
    await click(atlas, 'Orbit');
    assert.equal(await front.textContent(), second);
    await front.press('Enter');
    await atlas.getByRole('heading', { name: second, exact: true }).waitFor();
    await atlas.locator('.facts').waitFor();
    await click(places, 'Address');
    await button(trail, 'Up to Library').waitFor();
    assert.equal(
      await trail.locator('[aria-current="page"]').textContent(),
      second,
    );
    const app = games.find((g) => g.title === second);
    assert.equal(
      await atlas.locator('.atlas-address').textContent(),
      '/garden/' + app.parentId + '/crux/' + app.id,
    );
    await click(atlas, 'Back');
    await front.waitFor();
    assert.equal(await front.textContent(), second);
    await click(atlas, 'Next');
    await front.waitFor();
    assert.equal(await orbit.locator('button[aria-current]').count(), 1);
    await centered();
    await page.setViewportSize({ width: 360, height: 760 });
    await centered();
    // A single project can use the entire row, even on a phone.
    assert.ok(await front.locator('span').evaluate((label) =>
      label.scrollWidth <= label.clientWidth + 1), 'Orbit shortened a name that fits');
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
    );
    await click(atlas, 'Browse');
    assert.equal(
      await button(atlas, 'List').getAttribute('aria-pressed'),
      'true',
    );
    await click(atlas, 'Grid');
    await click(atlas, 'Previous');
    await atlas.locator('.atlas-shelf button').first().waitFor();
    assert.equal(await atlas.locator('.atlas-shelf button').count(), 6);
    const tile = atlas.locator('.atlas-shelf button').nth(4);
    const picked = await tile.textContent();
    await tile.click();
    await atlas.locator('.facts').waitFor();
    await click(atlas, 'Back');
    await click(atlas, 'Orbit');
    assert.equal(await front.textContent(), picked);
    await click(trail, 'Up to Home');
    await atlas.getByRole('heading', { name: 'Home', exact: true }).waitFor();
    await click(atlas, 'Back');
    assert.equal(await front.textContent(), picked);
    assert.deepEqual(errors, []);
  },
);

test(
  'Web Atlas separates saved versions from the current note and returns to its exact page',
  { timeout: 45000 },
  async (t) => {
    const { home } = await profile(t);
    const { rows, revision } = await home.request({ op: 'read' });
    const library = rows[0].id;
    const note = await home.request({
      op: 'create',
      id: library,
      revision,
      value: { title: 'Field notes', description: 'The first observation.' },
    });
    const ids = [];
    for (let k = 1; k <= 7; k++) {
      const { result } = await home.navigate({
        v: 1,
        id: k + 1,
        op: 'mark',
        cruxId: note.focus,
        title: 'Draft ' + k,
        revision: (await home.request({ op: 'read' })).revision,
      });
      assert.ok(result.snapshotId);
      ids.push(result.snapshotId);
    }
    const browser = await visitBrowser(t);
    t.after(() => closeVisitBrowser(browser));
    const page = await browser.newPage(interactive);
    page.setDefaultTimeout(6000);
    await openHome(page, home);
    await click(page, 'Atlas');
    const atlas = page.getByRole('region', { name: 'Atlas', exact: true });
    await click(atlas, 'Browse');
    await click(atlas, 'Field notes');
    const versions = atlas.getByRole('group', {
      name: 'Versions',
      exact: true,
    });
    await versions.waitFor();
    assert.equal(await versions.getByRole('button').count(), 6);
    await click(atlas, 'Next');
    await click(versions, 'Draft 7');
    await atlas.getByText('Saved version', { exact: true }).waitFor();
    await click(atlas, 'Address');
    const address = '/garden/' + library + '/crux/' + note.focus;
    assert.equal(
      await atlas.locator('.atlas-address').textContent(),
      address + '?growth=' + ids[6],
    );
    assert.equal(await button(atlas, 'Open in Files').count(), 0);
    assert.equal(await button(atlas, 'Show in folder').count(), 0);
    const url = new URL(home.url);
    const version = await fetch(url.origin + '/api/shelf?view=files&id=' + library +
      '&reveal=' + encodeURIComponent(address + '?growth=' + ids[6]), {
      headers: { Authorization: 'Bearer ' + url.hash.slice(1) },
    });
    assert.equal(version.status, 404);
    await click(atlas, 'Back');
    await button(versions, 'Draft 7').waitFor();
    await click(atlas, 'Forward');
    await click(atlas, 'View current');
    await atlas.getByRole('heading', { name: 'Field notes' }).waitFor();
    await click(atlas, 'Address');
    assert.equal(await atlas.locator('.atlas-address').textContent(), address);
    const paste = atlas.getByLabel('Open Atlas address');
    const selected = address + '?gate=' + library + '&growth=' + ids[6];
    await paste.fill(selected);
    await button(atlas, 'Open Draft 7').waitFor();
    await paste.press('Enter');
    await atlas.getByText('Saved version', { exact: true }).waitFor();
    await click(atlas, 'Graph');
    await click(atlas, 'Address');
    assert.equal(await atlas.locator('.atlas-address').textContent(), selected);
    await click(atlas, 'Back');
    await atlas.getByRole('heading', { name: 'Field notes' }).waitFor();
    await click(atlas, 'Forward');
    await click(atlas, 'Address');
    assert.equal(await atlas.locator('.atlas-address').textContent(), selected);
    assert.equal(new URL(page.url()).search, '');
  },
);

// Delay a rejected write until we have inspected the controls. The next
// explicit attempt goes to the real isolated owner with the retained draft.
async function rejectSave(page, path, submit, inspect) {
  const reply = Promise.withResolvers();
  await page.route(path, async (route) => {
    await reply.promise;
    await route.fulfill({ status: 409 });
  }, { times: 1 });
  try {
    await Promise.all([page.waitForRequest(path), submit()]);
    await inspect();
  } finally {
    reply.resolve();
  }
}

test('Web note links show the current icon and name, open Atlas and return to the note', { timeout: 60000 }, async (t) => {
  const { home } = await profile(t);
  const { rows, revision } = await home.request({ op: 'read' });
  const library = rows[0].id;
  const note = await home.request({
    op: 'create', id: library, revision,
    value: { title: 'Research log', description: 'Look here.' },
  });
  assert.ifError(note.error);
  const destination = await home.request({
    op: 'create', id: library, revision: note.revision,
    value: { title: 'Field trip', description: 'Bring a telescope.' },
  });
  assert.ifError(destination.error);
  const browser = await visitBrowser(t);
  t.after(() => closeVisitBrowser(browser));
  const page = await browser.newPage(interactive);
  page.setDefaultTimeout(8000);
  await openHome(page, home);
  await click(page, 'Research log');
  await click(page, 'Edit note');
  await click(page, 'Add link');
  await page.getByLabel('Find in Atlas or paste an address').fill('Settings');
  await click(page.getByRole('region',{ name:'Choose a link' }), 'Find');
  await page.getByRole('button', { name: /^Settings ·/ }).click();
  await rejectSave(page, '**/api/shelf', () => click(page, 'Save'), async () => {
    const form = page.locator('article form');
    assert.ok(await form.locator('textarea').evaluate(el => !!el.closest('[inert]')));
    assert.ok(await form.locator('.link-remove').evaluate(el => !!el.closest('[inert]')));
  });
  await page.getByRole('alert').filter({ hasText: /Files changed/ }).waitFor();
  await button(page, 'Remove link to Settings').waitFor();
  assert.equal(await page.locator('article textarea').inputValue(), 'Look here.');
  await click(page, 'Save');
  const links = page.getByRole('group', { name:'Note links' });
  await button(links, 'Settings').locator('svg').waitFor();
  assert.equal(await page.locator('p.note').innerText(), 'Look here.');
  await click(links, 'Settings');
  const atlas = page.getByRole('region', { name:'Atlas', exact:true });
  await atlas.getByRole('heading', { name:'Settings', exact:true }).waitFor();
  const devices = page.getByRole('dialog', { name: 'Devices' });
  assert.equal(await devices.count(), 0);
  await click(atlas, 'Manage devices');
  await click(devices, 'Done');
  await button(atlas, 'Manage devices').waitFor();
  await click(atlas, 'Back');
  await click(page, 'Edit note');
  assert.equal(await page.locator('textarea').inputValue(), 'Look here.');
  await click(page, 'Remove link to Settings');
  await click(page, 'Add link');
  await page.getByLabel('Find in Atlas or paste an address').fill(
    '/garden/' + library + '/crux/' + destination.focus,
  );
  await click(page.getByRole('region', { name: 'Choose a link' }), 'Find');
  await page.getByRole('button', { name: /^Field trip ·/ }).click();
  await click(page, 'Save');
  await click(links, 'Field trip');
  await page.getByText('Bring a telescope.', { exact: true }).waitFor();
  await click(page, 'Back');
  await click(page, 'Edit note');
  await click(page, 'Remove link to Field trip');
  await click(page, 'Save');
  await button(page, 'Edit note').waitFor();
  assert.equal(await links.count(), 0);
});

test('Web Atlas builds an app, edits the same Crux and manages its shortcut', { timeout: 45000 }, async (t) => {
  const owner = await profile(t);
  const browser = await visitBrowser(t);
  t.after(() => closeVisitBrowser(browser));
  const page = await browser.newPage(interactive);
  page.setDefaultTimeout(8000);
  await openHome(page, owner.home);
  await click(page, 'Atlas');
  const places = page.getByRole('group', { name: 'Places', exact: true });
  await click(places, 'Apps');
  await click(page, 'New app');
  const editor = page.getByRole('dialog', { name: 'Build an app' });
  await editor.getByLabel('App name').fill('Field trip');
  await editor.getByLabel('App design').fill('# Sky\n> Unknown');
  assert.equal(await button(editor, 'Save in Library').isDisabled(), true);
  await editor.getByLabel('App design').fill('# Sky\n= Birds');
  await click(editor, 'Increase Birds');
  const origin = await page.evaluate(() => history.state.visit);
  await page.goBack();
  assert.notEqual(await page.evaluate(() => history.state.visit), origin);
  assert.equal(await editor.getByLabel('App name').inputValue(), 'Field trip');
  await page.goForward();
  assert.equal(await page.evaluate(() => history.state.visit), origin);
  assert.equal(await editor.getByLabel('App design').inputValue(), '# Sky\n= Birds');
  await rejectSave(page, '**/api/atlas-app', () => click(editor, 'Save in Library'), async () => {
    assert.equal(await editor.getByLabel('App name').isEditable(), false);
    assert.equal(await editor.getByLabel('App design').isEditable(), false);
  });
  await editor.getByRole('alert').waitFor();
  assert.equal(await editor.getByLabel('App name').isEditable(), true);
  assert.equal(await editor.getByLabel('App design').isEditable(), true);
  assert.equal(await editor.getByLabel('App design').inputValue(), '# Sky\n= Birds');
  await click(editor, 'Save in Library');
  await button(page, 'Add to Apps').waitFor();
  const [project] = await owner.projects();
  assert.equal(project.title, 'Field trip');
  assert.equal((await owner.read(project.id)).body, '# Sky\n= Birds');
  // Inserting and removing the finder must not leave a stale editor in Meta.
  await click(page, 'Find in Atlas');
  await click(page, 'Cancel search');
  assert.equal(await page.getByRole('group', { name: 'Builder', exact: true }).count(), 1);
  await click(page, 'Add to Apps');
  await button(page, 'Remove from Apps').waitFor();
  await click(places, 'Apps');
  await click(page.getByRole('group', { name: 'Added to Apps' }), 'Field trip');
  await click(page, 'Edit app');
  await editor.getByLabel('App design').fill('# Sky\n= Clouds');
  await click(editor, 'Save in Library');
  await page.getByText('Saved in Library.').waitFor();
  await click(page, 'Run app');
  await click(page, 'Increase Clouds');
  await click(page, 'Close app');
  await click(page, 'Remove from Apps');
  await button(page, 'Add to Apps').waitFor();
  assert.deepEqual((await owner.projects()).map(item => item.id), [project.id]);
  const kept = await owner.read(project.id);
  assert.equal(kept.pinned, false);
  assert.equal(kept.body, '# Sky\n= Clouds');
});

test('Atlas app commands reject stale writes, pasted visitor IDs and other origins', async (t) => {
  const owner = await profile(t);
  const url = new URL(owner.home.url);
  const send = (command, origin = url.origin) => fetch(url.origin + '/api/atlas-app', {
    method: 'POST', headers: { Origin: origin, Authorization: 'Bearer ' + url.hash.slice(1),
      'Content-Type': 'application/json' }, body: JSON.stringify(command),
  });
  const revision = () => owner.home.request({ op: 'read' }).then(state => state.revision);
  const create = { action: 'create', title: 'Sky', body: '# Birds\n= Jays', revision: await revision() };
  assert.equal((await send(create, 'https://example.invalid')).status, 403);
  assert.equal((await send({ ...create, id: 'other' })).status, 400);
  assert.equal((await send({ ...create, body: '<script>bad()</script>' })).status, 422);
  const copy = await fetch(url.origin + '/api/builder-project', {
    method: 'POST', headers: { Origin: url.origin, Authorization: 'Bearer ' + url.hash.slice(1),
      'Content-Type': 'application/json' }, body: JSON.stringify({
        action: 'save', confirm: true, title: 'Guest copy', kind: 'app', body: '# Sky\n= Clouds',
      }),
  });
  assert.equal(copy.status, 200);
  const { id } = await copy.json();
  assert.equal((await send(create)).status, 409);
  for (const action of ['read', 'addToApps', 'removeFromApps', 'save']) {
    const command = { action, revision: await revision(), id, ...(action === 'save' && { body: create.body }) };
    assert.equal((await send(command)).status, 409);
  }
  assert.equal((await owner.read(id)).fromConnect, true);
  assert.equal((await owner.read(id)).body, '# Sky\n= Clouds');

  const inspect = async id => {
    const response = await fetch(url.origin + '/api/atlas?place=1&id=' + id, {
      headers: { Authorization: 'Bearer ' + url.hash.slice(1) },
    });
    assert.equal(response.status, 200);
    return (await response.json()).place;
  };
  const breakDesign = async id => {
    const result = await owner.home.request({
      op: 'edit', id, revision: await revision(), value: '# Incomplete',
    });
    assert.ifError(result.error);
  };
  await breakDesign(id);
  const visitor = await inspect(id);
  assert.equal(visitor.repair, undefined);
  assert.equal(visitor.app, undefined);
  assert.equal((await send({ action: 'read', id, revision: await revision() })).status, 409);

  const local = (await (await send({ ...create, revision: await revision() })).json()).id;
  const apply = async (action, fields) => send({ action, revision: await revision(), id: local, ...fields });
  assert.equal((await apply('addToApps')).status, 200);
  await breakDesign(local);
  assert.deepEqual((await inspect(local)).repair, { pinned: true });
  assert.equal((await apply('removeFromApps')).status, 200);
  assert.equal((await apply('addToApps')).status, 409);
  assert.equal((await (await apply('read')).json()).body, '# Incomplete');
  assert.equal((await apply('save', { body: create.body })).status, 200);
  const repaired = await inspect(local);
  assert.equal(repaired.repair, undefined);
  assert.equal(repaired.app.pinned, false);
  assert.equal(repaired.app.pages[0].title, 'Birds');
});

test('Web Atlas centers a tag on just its matches and returns to Meta', { timeout: 45000 }, async t => {
  const { home } = await profile(t);
  const { rows, revision } = await home.request({ op: 'read' });
  const library = rows[0].id;
  const url = new URL(home.url);
  let current = revision;
  for (const title of ['Dewdrop', 'Observatory', 'Night sky']) {
    const item = await home.request({
      op: 'create', id: library, revision: current, value: { title, garden: title === 'Observatory' },
    });
    assert.ifError(item.error);
    current = item.revision;
    if (title === 'Night sky') continue;
    const tag = await fetch(url.origin + '/api/shelf', {
      method: 'POST', headers: {
        Origin: url.origin, Authorization: 'Bearer ' + url.hash.slice(1), 'Content-Type': 'application/json',
      },
      body: JSON.stringify({ op: 'syncTags', id: item.focus, parent: library, text: 'mist', revision: current }),
    });
    assert.equal(tag.status, 200);
    current = (await tag.json()).revision;
  }
  // Leave the initial shelf paged so the old list cannot double as a local filter.
  const files = Array.from({ length: 98 }, (_, i) => ({ path: 'Rain-' + i + '.txt', size: 1 }));
  const drop = await fetch(url.origin + '/api/drop', {
    method: 'POST', headers: { Origin: url.origin, Authorization: 'Bearer ' + url.hash.slice(1),
      'Content-Type': 'application/octet-stream' },
    body: JSON.stringify({ id: library, revision: current, files }) + '\n' + 'x'.repeat(files.length),
  });
  assert.equal(drop.status, 201);
  const browser = await visitBrowser(t);
  t.after(() => closeVisitBrowser(browser));
  const page = await browser.newPage(interactive);
  page.setDefaultTimeout(8000);
  await openHome(page, home);
  const atlas = page.getByRole('region', { name: 'Atlas', exact: true });
  await click(page, 'Atlas');
  await click(atlas, 'Browse');
  await click(atlas, 'Dewdrop');
  const hold = Promise.withResolvers();
  await page.route('**/api/shelf?**', async route => {
    if (new URL(route.request().url()).searchParams.get('query') === '#mist') await hold.promise;
    await route.continue();
  });
  try {
    const request = page.waitForRequest(r => new URL(r.url()).searchParams.get('query') === '#mist');
    await click(atlas, '#mist');
    await request;
    assert.equal(await atlas.locator('button.pearl:not(.core)').count(), 0);
  } finally {
    hold.resolve();
  }
  await button(atlas, 'Inspect #mist').waitFor();
  await button(atlas, 'Observatory').waitFor();
  await button(atlas, 'Dewdrop').waitFor();
  assert.equal(await button(atlas, 'Night sky').count(), 0);
  await click(atlas, 'Back');
  await button(atlas, '#mist').waitFor();
  await atlas.getByRole('heading', { name: 'Dewdrop' }).waitFor();
});

test('Web Atlas shows a file on page two and returns to the filtered graph', { timeout: 45000 }, async t => {
  const { home } = await profile(t);
  const { rows, revision } = await home.request({ op: 'read' });
  const library = rows[0].id;
  const url = new URL(home.url);
  const headers = { Origin: url.origin, Authorization: 'Bearer ' + url.hash.slice(1) };
  const files = Array.from({ length: 102 }, (_, i) => ({ path: 'Petal-' + i + '.txt', size: 1 }));
  const drop = await fetch(url.origin + '/api/drop', {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/octet-stream' },
    body: JSON.stringify({ id: library, revision, files }) + '\n' + 'x'.repeat(files.length),
  });
  assert.equal(drop.status, 201);
  const second = await (await fetch(url.origin + '/api/shelf?view=files&id=' + library + '&start=96',
    { headers })).json();
  assert.equal(second.shelf.ids.length, 6);
  const target = second.items.find(row => row.id === second.shelf.ids.at(-1));
  const browser = await visitBrowser(t);
  t.after(() => closeVisitBrowser(browser));
  const page = await browser.newPage({ ...interactive, viewport: { width: 1040, height: 620 } });
  page.setDefaultTimeout(8000);
  await openHome(page, home);
  const atlas = page.getByRole('region', { name: 'Atlas', exact: true });
  const search = page.getByLabel('Search Files', { exact: true });
  await search.fill(target.title);
  await page.locator('.match-title').filter({ hasText: target.title }).waitFor();
  await click(page, 'Atlas');
  await click(atlas, target.title);
  await click(atlas, 'Details');
  await click(atlas, 'Show in folder');
  const indicated = page.locator('button.row[aria-current="true"]:focus');
  await indicated.waitFor();
  assert.equal(await indicated.innerText(), target.title);
  assert.ok(await indicated.evaluate(el => {
    const box = el.getBoundingClientRect();
    return document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)?.closest('button') === el;
  }));
  await page.getByText('97–102 of 102').waitFor();
  await click(page, 'Back');
  await button(atlas, 'Open in Files').waitFor();
  assert.equal(await button(atlas, 'Details').getAttribute('aria-pressed'), 'true');
  await click(atlas, 'Forward');
  await indicated.waitFor();
  await click(page, 'Back');
  await click(atlas, 'Back');
  await button(atlas, target.title).waitFor();
  assert.equal(await search.inputValue(), target.title);
  await click(atlas, target.title);
  await click(atlas, 'Show in folder');
  await indicated.waitFor();
  await click(page, 'Previous');
  await page.getByText('1–96 of 102').waitFor();
  assert.equal(await page.locator('button.row[aria-current="true"]').count(), 0);
});

test('Web Atlas rechecks a named result after a move without opening a namesake', { timeout: 45000 }, async t => {
  const { home } = await profile(t);
  const { ids } = await home.navigate({ v: 1, id: 1, op: 'hello' });
  let { revision } = await home.request({ op: 'read' });
  async function create(id, title, garden) {
    const item = await home.request({ op: 'create', id, revision, value: { title, garden } });
    assert.ifError(item.error);
    revision = item.revision;
    return item.focus;
  }
  const lab = await create(ids.library, 'Lab', true);
  const notes = await create(lab, 'Notes', true);
  const subject = await create(notes, 'Workshop', false);
  const studio = await create(ids.library, 'Studio', true);
  await create(await create(studio, 'Notes', true), 'Workshop', false);
  const browser = await visitBrowser(t);
  t.after(() => closeVisitBrowser(browser));
  const page = await browser.newPage(interactive);
  page.setDefaultTimeout(8000);
  await openHome(page, home);
  await click(page, 'Atlas');
  const atlas = page.getByRole('region', { name: 'Atlas', exact: true });
  await click(atlas, 'Find in Atlas');
  const finder = atlas.getByRole('region', { name: 'Find in Atlas', exact: true });
  await finder.getByRole('textbox').fill('Workshop');
  await click(finder, 'Find');
  await button(finder, 'Workshop · Library › Studio › Notes').waitFor();
  // Change the real placement between choosing a result and resolving it.
  let moved;
  await page.route('**/api/atlas?**', async route => {
    const params = new URL(route.request().url()).searchParams;
    if (!moved && params.get('id') === subject &&
        params.get('address') === '/garden/' + notes + '/crux/' + subject) {
      moved = await home.request({ op: 'move', id: subject, expectedParent: notes, value: lab, revision });
    }
    await route.continue();
  });
  await click(finder, 'Workshop · Library › Lab › Notes');
  await atlas.getByRole('alert').filter({ hasText: /unavailable on this Home/ }).waitFor();
  assert.ifError(moved.error);
  assert.equal(await button(atlas, 'Open in Files').count(), 0);
  await click(atlas, 'Back');
  await click(atlas, 'Find in Atlas');
  await finder.getByRole('textbox').fill('Workshop');
  await click(finder, 'Find');
  await click(finder, 'Workshop · Library › Lab');
  await click(atlas, 'Address');
  assert.equal(await atlas.locator('.atlas-address').textContent(), '/garden/' + lab + '/crux/' + subject);
  await click(atlas, 'Show in folder');
  await page.locator('button.row[aria-current="true"]').filter({ hasText: 'Workshop' }).waitFor();
  const again = await home.request({
    op: 'move', id: subject, expectedParent: lab, value: notes, revision: moved.revision,
  });
  assert.ifError(again.error);
  await page.getByText('That item is no longer available in this folder.').waitFor();
  assert.equal(await page.locator('button.row[aria-current="true"]').count(), 0);
  await click(page, 'Back');
  await atlas.getByRole('alert').filter({ hasText: /unavailable on this Home/ }).waitFor();
});

test('Web Atlas opens tools only by installed role and explicit user action', { timeout: 45000 }, async (t) => {
  const { home } = await profile(t);
  const { ids } = await home.navigate({ v: 1, id: 1, op: 'hello' });
  const { revision } = await home.request({ op: 'read' });
  const address = role => '[[/garden/' + (role === 'gyro' ? ids.home : ids.apps) + '/crux/' + ids[role] + ']]';
  const shortcuts = await home.request({
    op: 'create', id: ids.library, revision,
    value: { title: 'Calendar', description: ['My shortcuts', ...['calendar','smartHome','visit','gyro','migrate','games','photos','music','films','books'].map(address)].join('\n') },
  });
  assert.ifError(shortcuts.error);
  const categories = [
    ['Photos', 'lake.JPEG'], ['Music', 'wind.flac'], ['Films', 'snow.MP4'], ['Books', 'sky.pdf'],
  ];
  const url = new URL(home.url);
  const rows = categories.map(([, name]) => ({ path: 'Imports/' + name, size: 1 }));
  const drop = await fetch(url.origin + '/api/drop', {
    method: 'POST',
    headers: { Origin: url.origin, Authorization: 'Bearer ' + url.hash.slice(1),
      'Content-Type': 'application/octet-stream' },
    body: JSON.stringify({ id: ids.library, revision: shortcuts.revision, files: rows }) + '\n1234',
  });
  assert.ok(drop.ok, String(drop.status));
  const browser = await visitBrowser(t);
  t.after(() => closeVisitBrowser(browser));
  const page = await browser.newPage(interactive);
  page.setDefaultTimeout(8000);
  await openHome(page, home);
  const files = page.getByRole('region', { name: 'Files' });
  const atlas = page.getByRole('region', { name: 'Atlas', exact: true });
  const links = page.getByRole('group', { name: 'Note links' });
  await click(files, 'Calendar');
  await click(page, 'Atlas');
  await atlas.getByRole('heading', { name: 'Calendar', exact: true }).waitFor();
  assert.equal(await button(atlas, 'Open Calendar').count(), 0);
  await click(atlas, 'Find in Atlas');
  const finder = atlas.getByRole('region', { name: 'Find in Atlas', exact: true });
  const find = finder.getByRole('textbox');
  await find.fill('Calendar');
  await click(finder, 'Find');
  const personal = button(finder, 'Calendar · Library');
  const installed = button(finder, 'Calendar · Apps');
  await installed.waitFor();
  await personal.waitFor();
  assert.notEqual(await personal.locator('svg path').getAttribute('d'),
    await installed.locator('svg path').getAttribute('d'));
  await find.fill('Moonless');
  assert.equal(await installed.count(), 0);
  await find.press('Enter');
  await finder.getByText('No matching items.').waitFor();
  await find.fill('Calendar');
  await find.press('Enter');
  await installed.click();
  await button(atlas, 'Open Calendar').waitFor();
  assert.equal(await page.getByRole('dialog').count(), 0);
  await click(atlas, 'Address');
  assert.equal(await atlas.locator('.atlas-address').textContent(), address('calendar').slice(2, -2));
  await click(atlas, 'Back');
  await button(atlas, 'Open in Files').waitFor();
  assert.equal(await button(atlas, 'Open Calendar').count(), 0);
  await click(atlas, 'Forward');
  await button(atlas, 'Open Calendar').waitFor();
  assert.equal(await page.getByRole('dialog').count(), 0);
  await click(atlas, 'Back');
  await click(atlas, 'Open in Files');
  const lightRequests = [];
  await page.route('**/api/lights', route => {
    lightRequests.push(route.request().postDataJSON().op);
    return route.fulfill({ json: {
      connected: true, revision: 1, thermostats: [], failedIds: [], applied: 0,
      lights: [{ id: 'light.study', name: 'Study', state: 'off', failed: false }],
    } });
  });
  for (const [target, action, title] of [
    ['Gyro', 'Ask about a timer', 'Calendar'],
    ['Gyro', 'Ask about Smart Home', 'Smart Home'],
    ['Calendar', 'Open Calendar', 'Calendar'],
    ['Smart Home', 'Open Smart Home', 'Smart Home'],
    ['Connect', 'Visit family', 'Visit'],
  ]) {
    await click(links, target);
    await button(atlas, action).waitFor();
    assert.equal(await page.getByRole('dialog').count(), 0);
    await click(atlas, action);
    const tool = page.getByRole('dialog', { name: title, exact: true });
    await tool.waitFor();
    if (target === 'Gyro') {
      const prompt = title === 'Calendar' ? 'Timer request' : 'Smart Home request';
      const field = tool.getByRole('textbox', { name: prompt });
      await field.waitFor();
      assert.equal(await field.inputValue(), '');
      assert.ok(await field.evaluate(input => document.activeElement === input));
      if (title === 'Smart Home') {
        await field.fill('Turn on the Study light');
        await click(tool, 'Review');
        await button(tool, 'Turn on Study').waitFor();
      }
    } else if (title === 'Smart Home') {
      await tool.getByRole('switch', { name: 'Study' }).waitFor();
      assert.equal(await tool.getByRole('textbox', { name: 'Smart Home request' }).count(), 0);
    }
    await page.keyboard.press('Escape');
    await tool.waitFor({ state: 'hidden' });
    await atlas.getByRole('heading', { name: target, exact: true }).waitFor();
    await click(atlas, 'Back');
    await links.waitFor();
  }
  assert.deepEqual(lightRequests, ['status', 'status']);
  for (const [role, name] of categories) {
    await click(links, role);
    await click(atlas, 'Browse in Library');
    await files.getByText(name, { exact: true }).waitFor();
    await button(files, 'Clear filter').waitFor();
    assert.equal(await files.locator('.match-title').count(), 1);
    const search = files.getByRole('searchbox', { name: 'Search ' + role, exact: true });
    assert.equal(await search.inputValue(), '');
    // There is a match for this word elsewhere in Library, outside this category.
    await search.fill(role === 'Photos' ? 'wind' : 'lake');
    await files.getByText('No results', { exact: true }).waitFor();
    const term = name.split('.')[0];
    await search.fill(term);
    await files.getByText(name, { exact: true }).waitFor();
    await files.getByText(name, { exact: true }).click();
    await page.goBack();
    await files.getByText(name, { exact: true }).waitFor();
    assert.equal(await search.inputValue(), term);
    await search.fill('');
    await page.goBack();
    await button(atlas, 'Browse in Library').waitFor();
    await click(atlas, 'Back');
    await links.waitFor();
  }
  await click(links, 'Games');
  await atlas.getByText('Games · Desktop only').waitFor();
  await click(atlas, 'Back');
  await click(links, 'Migrate');
  await click(atlas, 'Import files');
  await click(files, 'Imports');
  const uploads = [];
  page.on('request', request => {
    if (request.url().endsWith('/api/drop')) uploads.push(request.method());
  });
  const prompts = [];
  page.on('dialog', dialog => {
    prompts.push(dialog.message());
    return prompts.length === 1 ? dialog.dismiss() : dialog.accept();
  });
  const pick = async name => {
    const chooser = page.waitForEvent('filechooser');
    await click(files, 'Import files');
    await (await chooser).setFiles({ name, mimeType: 'text/plain', buffer: Buffer.from('Green') });
  };
  await pick('.private');
  await page.getByText(/Remove hidden items/).waitFor();
  assert.equal(prompts.length, 0);
  await pick('Spring.txt');
  await page.getByText(/Preparing files|Importing into/).waitFor({ state: 'hidden' });
  assert.deepEqual(uploads, []);
  await pick('Spring.txt');
  await button(files, 'Spring.txt').waitFor();
  assert.equal(prompts.length, 2);
  for (const prompt of prompts) assert.match(prompt, /Import 1 file into Imports/);
  assert.deepEqual(uploads, ['POST']);
  await click(files, 'Back');
  await button(files, 'Imports').waitFor();
  await click(files, 'Back');
  await button(atlas, 'Import files').waitFor();
});
