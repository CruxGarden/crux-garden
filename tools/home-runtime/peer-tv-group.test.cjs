// Three isolated browser contexts. The optional native fixture checks actual
// signatures on loopback. In CI browser-only runs the exchange is simulated.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { launchSimulatedBrowser } = require('./visit-fixtures.cjs');
const { join } = require('node:path');
const { once } = require('node:events');
const { createInterface } = require('node:readline');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const { configureMeeting, meetingServer } = require('./visit-meeting.cjs');

const { addressHelper, familyRelay } = require('./tv-call-fixtures.cjs');

function answerOptions(options, route) {
  if (route === 'relay') return { answerRelay: options.relay };
  if (route === 'lookup') return { answerDiscovery: options.discovery };
  return { answerDirect: true };
}

async function setup(t, options, ring) {
  const dir = fs.mkdtempSync(
    join(fs.realpathSync(require('node:os').tmpdir()), 'tv-group-'),
  );
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const server = join(dir, 'server.json'),
    dest = join(dir, 'group');
  configureMeeting(['--create', server, 'https://family.example']);
  configureMeeting(['--group-tvs', server, dest]);
  const { token } = JSON.parse(fs.readFileSync(server, 'utf8'));
  const service = meetingServer(token);
  service.listen(0, '127.0.0.1');
  await once(service, 'listening');
  t.after(() => {
    service.closeAllConnections();
    service.close();
  });
  return Promise.all(
    ['first', 'second', 'third'].map(async (side, index) => {
      const { signingKey, groupKeys } = JSON.parse(
        fs.readFileSync(join(dest, side, 'family.json'), 'utf8'),
      );
      const guest = ring && index !== 0;
      const suffix = ring === 'direct' ? '' : '-' + ring;
      const env = {
        ...process.env,
        CG_TV_TEST_MEETING_TOKEN: token,
        CG_TV_TEST_DISCOVERY: options.discovery,
        CG_TV_TEST_RELAY_ADDRESS: options.relay,
        CG_TV_TEST_SIGNING_KEY: signingKey,
        CG_TV_TEST_GROUP_KEYS: groupKeys.join(','),
      };
      async function launch(mode) {
        const child = spawn(
          process.env.CG_TV_CALL_EXCHANGE,
          [mode, String(service.address().port)],
          {
            env,
            stdio: ['ignore', 'pipe', 'inherit'],
          },
        );
        t.after(() => child.kill());
        const lines = createInterface({ input: child.stdout });
        const exit = once(child, 'exit');
        const line = await Promise.race([
          once(lines, 'line'),
          once(lines, 'close'),
        ]);
        if (!line.length) throw Error('TV helper exited before ' + mode);
        if (mode.startsWith('--listen')) {
          assert.equal(line[0], 'RING');
          assert.equal((await exit)[0], 0);
        }
        return line[0];
      }
      // Each isolated OS listener must signal an actual invitation before
      // its corresponding guest can launch a call window.
      const ready = guest
        ? launch('--listen-group' + suffix).then(() =>
            launch('--answer-group' + suffix),
          )
        : launch('--serve');
      ready.catch(() => {}); // surfaced below when this TV opens
      return async (body) => {
        const host = await ready;
        assert.match(host, /^127\.0\.0\.1:\d+$/);
        const origin = 'http://' + host;
        const response = await fetch(origin + '/exchange', {
          method: 'POST',
          headers: { origin, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        assert.equal(response.status, 200, body.action);
        const data = await response.json();
        if (body.action === 'options')
          assert.deepEqual(data, {
            family: '127.0.0.1:' + service.address().port,
            groupSeat: index,
            ...options,
            ...(guest && answerOptions(options, ring)),
          });
        else if (body.action === 'group-ring')
          assert.deepEqual(data, { verifiedGroup: true });
        else if (body.action !== 'stop') assert.equal(data.verifiedPair, true);
        return data;
      };
    }),
  );
}
function mockExchange(options, ring) {
  const pending = new Map();
  return [0, 1, 2].map((seat) => async ({ action, code, other }) => {
    if (action === 'options')
      return {
        family: 'family.example',
        groupSeat: seat,
        ...options,
        ...(ring && seat !== 0 && answerOptions(options, ring)),
      };
    if (action === 'group-ring') return { verifiedGroup: true };
    if (action === 'stop') return {};
    const key = [seat, other].sort().join();
    if (!pending.has(key))
      pending.set(key, {
        offer: Promise.withResolvers(),
        reply: Promise.withResolvers(),
      });
    const { offer, reply } = pending.get(key);
    if (action === 'group-host') {
      offer.resolve(code);
      return { verifiedPair: true, code: await reply.promise };
    }
    if (action === 'group-join')
      return { verifiedPair: true, code: await offer.promise };
    if (action === 'group-reply') {
      reply.resolve(code);
      return { verifiedPair: true };
    }
    throw Error('Unexpected exchange');
  });
}
async function press(page, name, hold = false) {
  const button = page.getByRole('button', { name, exact: true });
  await button.waitFor();
  for (let i = 0; i < 12; i++) {
    if (await button.evaluate((el) => el === document.activeElement))
      return hold ? page.keyboard.down('Enter') : page.keyboard.press('Enter');
    await page.keyboard.press('ArrowRight');
  }
  throw Error('Unreachable ' + name);
}

for (const scenario of [
  'mixed audio and video',
  'partial microphone replacement',
  'partial camera replacement',
  'planned departure',
  'planned departure declined',
  'conflicting departure',
  'abrupt organizer loss',
  'silent organizer loss',
  'staggered organizer loss',
  'one-sided organizer loss',
  'unverified departure',
  'brief interruption',
  'interruption during camera approval',
  'two simultaneous interruptions',
  'lost link times out',
  'interrupted roster mismatch',
  'address lookup',
  'ring direct',
  'ring lookup',
  'expired relay pass',
  ...(process.env.CG_TV_RELAY_BIN
    ? [
        'planned departure relay',
        'family relay',
        'revoked pass',
        'ring relay',
        'brief relay interruption',
      ]
    : []),
  ...(process.env.CG_TV_PAUSE_RELAY === '1' && process.env.CG_TV_RELAY_BIN
    ? ['actual relay interruption']
    : []),
  'denied camera',
  'different visit IDs',
  'disconnected TV',
]) {
  test('Three TVs · ' + scenario, { timeout: 70000 }, async (t) => {
    const ring = scenario.startsWith('ring ') ? scenario.slice(5) : '';
    const lookup = scenario === 'address lookup' || ring === 'lookup';
    const notified = Promise.withResolvers();
    const release = Promise.withResolvers();
    const expired = scenario === 'expired relay pass';
    const stall = scenario === 'actual relay interruption';
    const relayed =
      stall ||
      scenario === 'family relay' ||
      scenario === 'planned departure relay' ||
      scenario === 'brief relay interruption' ||
      scenario === 'revoked pass' ||
      ring === 'relay';
    const helper = await addressHelper(t);
    const { relay, grants, revoke, whilePaused } = relayed
      ? await familyRelay(t, 3)
      : { relay: 'turns:relay.example:5349' };
    const options = { discovery: helper.address, relay };
    const tickets = [0, 0, 0];
    const clients = process.env.CG_TV_CALL_EXCHANGE
      ? await setup(t, options, ring)
      : mockExchange(options, ring);
    const errors = [];
    const browser = await launchSimulatedBrowser({
      args: [
        '--use-fake-ui-for-media-stream',
        '--disable-features=WebRtcHideLocalIpsWithMdns',
        ...(lookup
          ? [
              '--force-webrtc-ip-handling-policy=default_public_and_private_interfaces',
            ]
          : []),
        ...(process.env.CG_TV_CALL_SHOTS && scenario === 'mixed audio and video'
          ? []
          : ['--disable-webgl']),
      ],
    });
    t.after(async () => {
      await browser.close();
      assert.deepEqual(errors, []);
    });
    const pages = await Promise.all(
      clients.map(async (post, seat) => {
        const page = await browser.newPage({
          permissions: ['local-network-access', 'camera', 'microphone'],
          reducedMotion: 'reduce',
          viewport: { width: 960, height: 540 },
          deviceScaleFactor: process.env.CG_TV_CALL_SHOTS ? 1 : 0.45,
        });
        page.setDefaultTimeout(14000);
        page.on('pageerror', (e) => errors.push(e.message));
        page.on('dialog', async (d) => {
          tickets[seat]++;
          if (
            (!expired && !relayed) ||
            tickets[seat] !== 1 ||
            d.type() !== 'prompt' ||
            d.defaultValue() !== relay ||
            d.message() !== 'TV family relay'
          ) {
            errors.push('Unexpected grant request');
            return d.dismiss();
          }
          await d.accept(
            JSON.stringify(
              expired
                ? {
                    format: 'crux-family-relay-1',
                    user: 'example',
                    credential: 'expired',
                    address: relay,
                    expires: 1,
                  }
                : grants[seat],
            ),
          );
        });
        const origin = 'http://127.0.0.1:' + (4100 + seat);
        await page.route('**/*', async (r) => {
          const req = r.request(),
            url = new URL(req.url());
          const asset =
            url.pathname === '/' ? 'visit.html' : url.pathname.slice(1);
          if (
            url.origin === origin &&
            ['visit.html', 'visit.css', 'visit.js', 'face.ttf'].includes(asset)
          )
            return r.fulfill({ path: join(process.env.CG_TV_VISIT, asset) });
          if (
            url.origin === origin &&
            asset === 'exchange' &&
            req.method() === 'POST'
          ) {
            const body = req.postDataJSON();
            if (body.action === 'stop') return r.fulfill({ json: {} });
            try {
              if (body.action.startsWith('group-')) {
                assert.equal(
                  body.discovery,
                  lookup && body.action !== 'group-reply'
                    ? options.discovery
                    : undefined,
                );
                assert.equal(
                  body.relay,
                  relayed && body.action !== 'group-reply' ? relay : undefined,
                );
                assert.ok(
                  !expired && !('credential' in body) && !('user' in body),
                );
              }
              const reply = await post(body);
              if (body.action === 'group-ring') {
                assert.equal(seat, 0);
                assert.ok(ring);
                notified.resolve();
                await release.promise;
              }
              return await r.fulfill({ json: reply });
            } catch (e) {
              errors.push(e.message);
              return r.abort();
            }
          }
          errors.push('Unexpected request');
          return r.abort();
        });
        await page.addInitScript(
          ({ deny, mix }) => {
            window.peers = [];
            window.channels = [];
            window.requests = [];
            window.tracks = [];
            const Peer = window.RTCPeerConnection;
            window.RTCPeerConnection = class extends Peer {
              constructor(opts) {
                super(opts);
                peers.push(this);
              }
              createDataChannel(label, opts) {
                const channel = super.createDataChannel(label, opts);
                if (label === 'calls') window.channels.push(channel);
                return channel;
              }
            };
            const get = navigator.mediaDevices.getUserMedia.bind(
              navigator.mediaDevices,
            );
            navigator.mediaDevices.getUserMedia = async (opts) => {
              requests.push(opts);
              if (deny) throw new DOMException('Denied', 'NotAllowedError');
              const stream = await get(opts);
              tracks.push(...stream.getTracks());
              return stream;
            };
            if (mix) {
              const send = RTCDataChannel.prototype.send;
              let first = true;
              RTCDataChannel.prototype.send = function (value) {
                if (first && typeof value === 'string' && value.length === 36) {
                  first = false;
                  value = crypto.randomUUID();
                }
                return send.call(this, value);
              };
            }
          },
          {
            deny: scenario === 'denied camera' && seat === 2,
            mix: scenario === 'different visit IDs' && seat === 0,
          },
        );
        if (ring && seat !== 0) {
          await notified.promise;
          await page.goto(origin);
          await page.getByText(/TV 1 invited TVs 2 and 3/).waitFor();
          assert.equal(await page.locator(':focus').innerText(), 'Return Home');
          assert.equal(await page.locator('[aria-pressed]').count(), 0);
          assert.equal(await page.getByText('Ring both TVs').count(), 0);
          await page
            .getByText(
              relayed
                ? /Encrypted calls go through/
                : lookup
                  ? /for your public address/
                  : /Calls go directly/,
            )
            .waitFor();
          return page;
        }
        await page.goto(origin);
        await press(page, 'Family call');
        await page.getByText('Family call · TV ' + (seat + 1)).waitFor();
        assert.equal(
          await page
            .getByRole('button', { name: 'Direct', exact: true })
            .getAttribute('aria-pressed'),
          'true',
        );
        if (lookup || relayed || expired) {
          const choice = lookup ? 'Address lookup' : 'Family relay';
          await press(page, choice);
          await page
            .locator('button[aria-pressed=true]')
            .filter({ hasText: choice })
            .waitFor();
        }
        assert.equal(await page.evaluate(() => peers.length), 0);
        assert.equal(tickets[seat], 0);
        assert.ok(
          await page
            .locator('dialog')
            .evaluate((el) => el.scrollHeight <= el.clientHeight + 1),
        );
        assert.equal(
          await page.getByText('Ring both TVs').count(),
          seat === 0 ? 1 : 0,
        );
        if (ring) await press(page, 'Ring both TVs');
        return page;
      }),
    );
    const all = (fn) => Promise.all(pages.map(fn));
    const ended = async (p) => {
      // Keep the original cutoff for capture. A silent loss may then
      // spend up to 30 seconds waiting for these same links, devices off.
      const silent =
        scenario === 'disconnected TV' || scenario === 'revoked pass';
      if (silent)
        await p.waitForFunction(
          () =>
            tracks.every((t) => t.readyState === 'ended') &&
            !document.querySelector('figure'),
          undefined,
          { timeout: scenario === 'revoked pass' ? 35000 : 14000 },
        );
      if (scenario === 'disconnected TV') {
        // Both TVs must independently observe the loss. Let the fresh
        // consent screen expire without answering on either TV.
        await p.getByText(/TV 3 disconnected/).waitFor({ timeout: 26000 });
        assert.equal(await p.locator(':focus').innerText(), 'Return Home');
      }
      await p.getByRole('alert').waitFor({ timeout: silent ? 32000 : 14000 });
      await p.waitForFunction(
        () =>
          tracks.every((t) => t.readyState === 'ended') &&
          peers.every((pc) => pc.connectionState === 'closed'),
      );
    };
    assert.equal(helper.clients.size, 0);
    if (ring) {
      await pages[0].getByText(/Ringing TVs 2 and 3/).waitFor();
      for (const p of pages)
        assert.deepEqual(
          await p.evaluate(() => [requests.length, peers.length]),
          [0, 0],
        );
      assert.deepEqual(tickets, [0, 0, 0]);
      release.resolve();
      await pages[0].getByText(/Both invitations delivered/).waitFor();
      for (const p of pages.slice(1)) await press(p, 'Start together');
    } else await all((p) => press(p, 'Start together'));
    if (expired) {
      await all(ended);
      assert.deepEqual(tickets, [1, 1, 1]);
      for (const p of pages)
        assert.deepEqual(
          await p.evaluate(() => [requests.length, peers.length]),
          [0, 0],
        );
      assert.equal(helper.clients.size, 0);
      return;
    }
    if (scenario === 'different visit IDs') {
      await all(ended);
      for (const p of pages)
        assert.deepEqual(await p.evaluate(() => requests), []);
      return;
    }
    await all(async (p) => {
      await p.getByText(/All three TVs verified/).waitFor();
      assert.equal(await p.locator(':focus').innerText(), 'Return Home');
      const expected = lookup ? [options.discovery] : relayed ? [relay] : [];
      assert.deepEqual(
        await p.evaluate(() =>
          peers.map((pc) =>
            pc.getConfiguration().iceServers.flatMap((s) => s.urls),
          ),
        ),
        [expected, expected],
      );
      if (relayed) {
        // Both channels can open before Chromium publishes both ICE
        // reports. Missing rows may settle, a non-relay path must fail now.
        await p.waitForFunction(
          async () => {
            if (peers.length !== 2) throw Error('Expected two TV links');
            const ready = await Promise.all(
              peers.map(async (pc) => {
                if (pc.getConfiguration().iceTransportPolicy !== 'relay')
                  throw Error('Unexpected ICE policy');
                const stats = await pc.getStats();
                const pair = [...stats.values()].find(
                  (s) =>
                    s.type === 'candidate-pair' &&
                    s.nominated &&
                    s.state === 'succeeded',
                );
                if (!pair) return false;
                const ends = [pair.localCandidateId, pair.remoteCandidateId].map(
                  (id) => stats.get(id),
                );
                if (ends.some((row) => row && row.candidateType !== 'relay'))
                  throw Error('Expected both TV candidates to be relayed');
                return ends.every(Boolean);
              }),
            );
            return ready.every(Boolean);
          },
          undefined,
          { polling: 100, timeout: 3000 },
        );
      }
    });
    assert.deepEqual(tickets, relayed ? [1, 1, 1] : [0, 0, 0]);
    if (lookup) assert.ok(helper.clients.size >= 6);
    else assert.equal(helper.clients.size, 0);
    const [a, b, c] = pages;
    await press(a, 'Share video');
    await press(b, 'Audio only');
    for (const p of pages)
      assert.deepEqual(await p.evaluate(() => requests), []);
    await press(c, 'Share video');
    if (scenario === 'denied camera') {
      await all(ended);
      for (const p of pages)
        assert.equal(await p.locator('.tv-tiles').count(), 0);
      return;
    }
    await all(async (p, i) => {
      await p.getByText('End for everyone').waitFor();
      assert.deepEqual(await p.evaluate(() => requests), [
        { audio: true, video: i !== 1 },
      ]);
      assert.equal(await p.locator('figure').count(), 2);
      await p.waitForFunction(() =>
        Array.from(
          document.querySelectorAll('figure video,figure audio'),
        ).every(
          (el) =>
            el.currentTime > 0 &&
            !el.paused &&
            (!el.videoWidth || el.videoHeight > 0),
        ),
      );
      await p.waitForFunction(async () =>
        (
          await Promise.all(
            peers.map(async (pc) => {
              const rows = Array.from((await pc.getStats()).values());
              return rows.some(
                (r) =>
                  r.type === 'inbound-rtp' &&
                  r.kind === 'audio' &&
                  r.packetsReceived > 0,
              );
            }),
          )
        ).every(Boolean),
      );
      assert.equal(await p.locator('video').count(), i === 1 ? 2 : 1);
      await p.waitForFunction(() =>
        [...document.querySelectorAll('video')].every((v) => v.videoWidth > 0),
      );
      assert.ok(
        await p
          .locator('dialog')
          .evaluate((el) => el.scrollHeight <= el.clientHeight + 1),
      );
    });
    if (/departure|organizer loss/.test(scenario)) {
      const recovered = scenario === 'one-sided organizer loss';
      const staggered = recovered || scenario === 'staggered organizer loss';
      const silent = staggered || scenario === 'silent organizer loss';
      const abrupt = silent || scenario === 'abrupt organizer loss';
      if (scenario === 'unverified departure') {
        // One guest cannot announce the organizer's departure on its own.
        await c.evaluate(() =>
          channels[1].send('pair:0:lost:' + crypto.randomUUID()),
        );
        await b
          .getByText(/Checking who is still here/)
          .waitFor({ timeout: 3000 });
        assert.equal(
          await b.getByText('Audio only', { exact: true }).count(),
          0,
        );
        assert.equal(
          await b.evaluate(() => tracks.every((t) => t.readyState === 'ended')),
          true,
        );
        await b.keyboard.press('Escape');
        return;
      }
      if (silent) {
        // The pause or departure from TV 2 arrives before TV 3's ICE
        // event. Accelerate the timeouts but keep their relative order and
        // the real authenticated data channel between guests.
        for (const p of [b, c])
          await p.evaluate(() => {
            const schedule = window.setTimeout;
            window.setTimeout = (fn, ms, ...args) =>
              schedule(fn, ms >= 10000 ? ms / 10 : ms, ...args);
            channels[0].send = () => {};
            window.loseHost = () => {
              const pc = peers[0];
              Object.defineProperty(pc, 'connectionState', {
                configurable: true,
                get: () =>
                  pc.signalingState === 'closed' ? 'closed' : 'disconnected',
              });
              pc.dispatchEvent(new Event('connectionstatechange'));
            };
          });
        await a.evaluate(() => {
          // Neither guest receives a response from the isolated organizer.
          for (const ch of channels) ch.send = () => {};
          for (const track of tracks) track.stop();
        });
        if (staggered) {
          // TV 2 sees a hard close. TV 3 only sees a sustained outage.
          await a.evaluate(() => peers[0].close());
          await c.getByText(/Checking who is still here/).waitFor();
        } else {
          await b.evaluate(() => loseHost());
          await c.getByText(/Call paused/).waitFor();
        }
        for (const p of [b, c]) {
          assert.ok(
            await p.evaluate(() =>
              tracks.every((t) => t.readyState === 'ended'),
            ),
          );
          assert.equal(await p.locator('figure').count(), 0);
          assert.equal(await p.getByText(/Continue with TV/).count(), 0);
        }
        // Keep the clocks apart even on fast hosts. A single group-wide
        // pause deadline must not preempt the later local disconnect.
        if (!staggered) await c.waitForTimeout(300);
        await c.evaluate(() => loseHost());
        if (recovered) {
          // TV 3's original link recovers before ICE declares a loss. No
          // common membership exists. Neither guest can become a pair.
          await c.evaluate(() => {
            delete peers[0].connectionState;
            peers[0].dispatchEvent(new Event('connectionstatechange'));
          });
          await Promise.all([ended(b), ended(c)]);
          for (const p of [b, c])
            assert.equal(await p.evaluate(() => requests.length), 1);
          return;
        }
      } else if (abrupt) {
        // Take away the organizer's connections with no departure message.
        await a.evaluate(() => peers.forEach((pc) => pc.close()));
      } else {
        if (scenario === 'conflicting departure') {
          await a.evaluate(() => {
            const send = channels[1].send.bind(channels[1]);
            channels[1].send = (value) =>
              send(
                value.startsWith('depart:')
                  ? 'depart:' + crypto.randomUUID()
                  : value,
              );
          });
        }
        await a
          .getByRole('button', { name: 'Leave call' })
          .waitFor({ timeout: 2000 });
        await press(a, 'Leave call');
        await ended(a);
        if (scenario === 'conflicting departure') {
          await Promise.all([ended(b), ended(c)]);
          return;
        }
      }
      for (const [p, other] of [
        [b, 3],
        [c, 2],
      ]) {
        await p
          .getByText(abrupt ? /TV 1 disconnected/ : /TV 1 left/)
          .waitFor({ timeout: 6000 });
        await p.getByText(new RegExp('Continue with TV ' + other)).waitFor();
        assert.equal(await p.locator(':focus').innerText(), 'Return Home');
        assert.deepEqual(
          await p.evaluate(() => [
            requests.length,
            tracks.every((t) => t.readyState === 'ended'),
            peers.map((pc) => pc.connectionState),
          ]),
          [1, true, ['closed', 'connected']],
        );
      }
      await press(b, 'Share video');
      assert.equal(await b.evaluate(() => requests.length), 1);
      if (scenario === 'planned departure declined') {
        await c.keyboard.press('Escape');
        await ended(b);
        assert.equal(await b.evaluate(() => requests.length), 1);
        return;
      }
      await press(c, 'Audio only');
      for (const p of [b, c]) {
        await p.getByText(/Muted · Camera/).waitFor();
        assert.equal(await p.locator('figure').count(), 1);
        assert.deepEqual(
          await p.evaluate(() => [
            requests.slice(1),
            peers.length,
            peers[1].getSenders()[0].track.enabled,
          ]),
          [[{ audio: true, video: p === b }], 2, false],
        );
        assert.equal(
          await p.getByRole('button', { name: 'Leave call' }).count(),
          0,
        );
      }
      await c.waitForFunction(
        () => document.querySelector('figure video')?.videoWidth > 0,
      );
      await press(c, 'Unmute');
      await c.waitForFunction(() => peers[1].getSenders()[0].track.enabled);
      assert.deepEqual(tickets, relayed ? [1, 1, 1] : [0, 0, 0]);
      await press(b, 'End for everyone');
      await Promise.all([ended(b), ended(c)]);
      return;
    }
    if (scenario === 'revoked pass') {
      revoke(1);
      await all(ended);
      assert.deepEqual(tickets, [1, 1, 1]);
      assert.equal(helper.clients.size, 0);
      for (const p of pages) {
        assert.deepEqual(
          await p.evaluate(() => [requests.length, peers.length]),
          [1, 2],
        );
      }
      return;
    }
    if (scenario === 'disconnected TV') {
      await c.close();
      await Promise.all([ended(a), ended(b)]);
      for (const p of [a, b])
        assert.deepEqual(
          await p.evaluate(() => [requests.length, peers.length]),
          [1, 2],
        );
      return;
    }
    if (/interruption|lost link|interrupted roster/.test(scenario)) {
      // The stall case pauses our loopback relay process. For deterministic
      // ordering in the other cases inject only ICE state transitions. Keep
      // the real data channels, connections and media for every case.
      const network = (p, down) =>
        p.evaluate((down) => {
          const pc = peers[0];
          if (down)
            Object.defineProperty(pc, 'connectionState', {
              configurable: true,
              get() {
                return pc.signalingState === 'closed'
                  ? 'closed'
                  : 'disconnected';
              },
            });
          else delete pc.connectionState;
          pc.dispatchEvent(new Event('connectionstatechange'));
        }, down);
      await press(b, 'Mute');
      await press(c, 'Stop video');
      await a.getByText('TV 3 · Audio only').waitFor();
      if (scenario === 'interrupted roster mismatch') {
        await b.evaluate(() => {
          const send = RTCDataChannel.prototype.send;
          let tamper = true;
          RTCDataChannel.prototype.send = function (value) {
            if (tamper && typeof value === 'string' && value.length === 110) {
              tamper = false;
              value = crypto.randomUUID() + value.slice(36);
            }
            return send.call(this, value);
          };
        });
      }
      if (scenario === 'lost link times out')
        await a.evaluate(() => {
          const timeout = window.setTimeout;
          window.setTimeout = (fn, ms, ...args) =>
            timeout(fn, ms === 30000 ? 1500 : ms, ...args);
        });
      const pendingCamera = scenario === 'interruption during camera approval';
      if (pendingCamera) {
        await c.evaluate(() => {
          const get = navigator.mediaDevices.getUserMedia;
          navigator.mediaDevices.getUserMedia = (opts) => {
            navigator.mediaDevices.getUserMedia = get;
            return new Promise((resolve) => {
              window.allowLate = () => resolve(get(opts));
            });
          };
        });
        await press(c, 'Start video');
        await c.waitForFunction(() => !!window.allowLate);
      }
      const both = scenario === 'two simultaneous interruptions';
      if (!stall)
        await Promise.all([network(a, true), both && network(c, true)]);
      if (scenario === 'interrupted roster mismatch') {
        await network(a, false);
        await all(ended);
        for (const p of pages)
          assert.equal(await p.evaluate(() => requests.length), 1);
        return;
      }
      const paused = async (p) => {
        await p
          .getByText(/Call paused/)
          .waitFor({ timeout: stall ? 20000 : 3500 });
        assert.equal(await p.locator('figure').count(), 0);
        assert.equal(
          await p.getByText('Audio only', { exact: true }).count(),
          0,
        );
        assert.equal(await p.locator(':focus').innerText(), 'Return Home');
        assert.deepEqual(
          await p.evaluate(() => [
            tracks.every((t) => t.readyState === 'ended'),
            requests.length,
            peers.length,
          ]),
          [true, 1, 2],
        );
      };
      if (stall) {
        await whilePaused(async () => {
          await all(paused);
          for (const p of pages)
            await p.waitForFunction(() =>
              peers.every((pc) => pc.connectionState === 'disconnected'),
            );
        });
      } else await all(paused);
      if (scenario === 'lost link times out') {
        await all(ended);
        return;
      }
      if (!stall) await network(a, false);
      if (both) {
        await all(paused);
        await network(c, false);
      }
      await all(async (p) => {
        await p
          .getByText(/All three TVs verified/)
          .waitFor({ timeout: stall ? 15000 : 5000 });
        if (stall)
          assert.ok(
            await p.evaluate(() =>
              peers.every((pc) => pc.connectionState === 'connected'),
            ),
          );
        assert.equal(await p.locator(':focus').innerText(), 'Return Home');
      });
      await press(a, 'Audio only');
      await press(b, 'Share video');
      for (const p of pages)
        assert.equal(await p.evaluate(() => requests.length), 1);
      await press(c, 'Audio only');
      await all(async (p, i) => {
        await p.getByText(/Muted · Camera/).waitFor({ timeout: 7000 });
        assert.equal(await p.locator('video').count(), i === 1 ? 0 : 1);
        assert.deepEqual(
          await p.evaluate(() => [
            requests.slice(1),
            peers.length,
            peers.every((pc) =>
              pc
                .getSenders()
                .some(
                  (s) =>
                    s.track?.kind === 'audio' &&
                    s.track.readyState === 'live' &&
                    !s.track.enabled,
                ),
            ),
          ]),
          [[{ audio: true, video: i === 1 }], 2, true],
        );
      });
      if (pendingCamera) {
        // A delayed decision belongs to the previous round, even when
        // the same three TVs already approved a new audio-only stream.
        await c.evaluate(() => window.allowLate());
        await c.waitForFunction(
          () =>
            requests.length === 3 &&
            tracks.length === 4 &&
            tracks.at(-1).readyState === 'ended',
        );
        await c.getByText('Muted · Camera off').waitFor();
        for (const p of [a, b])
          await p.getByText('TV 3 · Audio only').waitFor();
        assert.deepEqual(
          await c.evaluate(() =>
            tracks
              .filter((t) => t.readyState === 'live')
              .map((t) => [t.kind, t.enabled]),
          ),
          [['audio', false]],
        );
      }
      await press(b, 'Unmute');
      // Validate fresh inbound audio on all six legs, even when muted
      // tracks are producing silence. A surviving tile is insufficient.
      if (stall)
        await all(async (p) => {
          await p.waitForFunction(
            async () => {
              const counts = await Promise.all(
                peers.map(async (pc) => {
                  const stats = Array.from((await pc.getStats()).values());
                  return stats.find(
                    (s) => s.type === 'inbound-rtp' && s.kind === 'audio',
                  )?.packetsReceived;
                }),
              );
              const last = window.afterPause;
              window.afterPause = counts;
              return last && counts.every((count, i) => count > last[i]);
            },
            undefined,
            { polling: 300, timeout: 7000 },
          );
        });
      await a.waitForFunction(
        () => document.querySelector('figure video')?.videoWidth > 0,
      );
      assert.ok(
        await b.evaluate(() =>
          peers.every((pc) =>
            pc
              .getSenders()
              .some((s) => s.track?.kind === 'audio' && s.track.enabled),
          ),
        ),
      );
      assert.deepEqual(tickets, relayed ? [1, 1, 1] : [0, 0, 0]);
      if (both) {
        // No earlier decision survives a second interruption, even with
        // both of the other TVs ready and a Back instead of a third vote.
        await network(b, true);
        await all((p) => p.getByText(/Call paused/).waitFor());
        await network(b, false);
        await all((p) => p.getByText(/All three TVs verified/).waitFor());
        await press(a, 'Share video');
        await press(b, 'Audio only');
        await c.keyboard.press('Escape');
        await Promise.all([ended(a), ended(b)]);
        await c.waitForFunction(
          () =>
            document.title === 'Visit ended' &&
            tracks.every((t) => t.readyState === 'ended'),
        );
        for (const p of [a, b])
          assert.equal(await p.evaluate(() => requests.length), 2);
        return;
      }
      await press(b, 'End for everyone');
      await all(ended);
      return;
    }
    if (scenario === 'partial camera replacement') {
      await press(b, 'Mute');
      await b
        .getByRole('button', { name: 'Start video' })
        .waitFor({ timeout: 2000 });
      await b.evaluate(() => {
        const sender = peers[1].getTransceivers()[1].sender;
        const replace = sender.replaceTrack.bind(sender);
        sender.replaceTrack = async (track) => {
          if (track.enabled) throw Error('Camera started too soon');
          sender.replaceTrack = replace;
          throw Error('Simulated second video sender failure');
        };
      });
      await press(b, 'Start video');
      await b.getByText('Muted · Camera unavailable').waitFor();
      assert.deepEqual(
        await b.evaluate(() =>
          tracks.map((t) => [t.kind, t.readyState, t.enabled]),
        ),
        [
          ['audio', 'live', false],
          ['video', 'ended', false],
        ],
      );
      for (const p of [a, c]) await p.getByText('TV 2 · Audio only').waitFor();
      await press(b, 'Reconnect camera');
      await b.getByText('Muted · Camera on').waitFor();
      for (const p of [a, c])
        await p.waitForFunction(() => {
          const videos = [...document.querySelectorAll('figure video')];
          return (
            videos.length === 2 &&
            videos.every((el) => el.videoWidth && el.currentTime > 0)
          );
        });
      await press(b, 'Stop video');
      for (const p of [a, c]) await p.getByText('TV 2 · Audio only').waitFor();
      assert.deepEqual(
        await b.evaluate(() => [
          requests.slice(1),
          tracks[0].enabled,
          tracks.at(-1).readyState,
        ]),
        [[{ video: true }, { video: true }], false, 'ended'],
      );
      // A delayed permission must not capture after the other TV hangs up.
      await b.evaluate(() => {
        const get = navigator.mediaDevices.getUserMedia;
        navigator.mediaDevices.getUserMedia = (opts) =>
          new Promise((resolve) => {
            window.allow = () => resolve(get(opts));
          });
      });
      await press(b, 'Start video');
      await b.waitForFunction(() => !!window.allow);
      await press(a, 'End for everyone');
      await b.getByRole('alert').waitFor();
      await b.evaluate(() => window.allow());
      await b.waitForFunction(
        () =>
          tracks.length === 4 && tracks.every((t) => t.readyState === 'ended'),
      );
      await all(ended);
      return;
    }
    if (scenario === 'partial microphone replacement') {
      await c.evaluate(() => {
        const mic = tracks.find((track) => track.kind === 'audio');
        mic.stop();
        mic.dispatchEvent(new Event('ended'));
        const sender = peers[1].getSenders().find((s) => s.track === mic);
        const replace = sender.replaceTrack.bind(sender);
        sender.replaceTrack = async () => {
          sender.replaceTrack = replace;
          throw Error('Simulated sender failure');
        };
      });
      await press(c, 'Reconnect mic');
      await c.getByText(/Microphone unavailable · Camera on/).waitFor();
      assert.deepEqual(
        await c.evaluate(() => [
          tracks.filter((t) => t.readyState === 'live').map((t) => t.kind),
          peers.map(
            (p) =>
              p.getSenders().find((s) => s.track?.kind === 'audio').track
                .readyState,
          ),
        ]),
        [['video'], ['ended', 'ended']],
      );
      await press(c, 'Reconnect mic');
      await c.getByText(/Muted · Camera on/).waitFor();
      assert.deepEqual(
        await c.evaluate(() => [
          requests.slice(1),
          peers.map((p) =>
            p
              .getSenders()
              .some(
                (s) =>
                  s.track === tracks.at(-1) &&
                  s.track.readyState === 'live' &&
                  !s.track.enabled,
              ),
          ),
        ]),
        [
          [{ audio: true }, { audio: true }],
          [true, true],
        ],
      );
      await press(a, 'End for everyone');
      await all(ended);
      return;
    }
    if (process.env.CG_TV_CALL_SHOTS && scenario === 'mixed audio and video')
      await b.screenshot({
        path: join(process.env.CG_TV_CALL_SHOTS, 'three-tvs.png'),
      });
    await press(a, 'Mute');
    await a.waitForFunction(() =>
      peers.every(
        (pc) =>
          pc.getSenders().find((s) => s.track?.kind === 'audio').track
            .enabled === false,
      ),
    );
    await press(a, 'Unmute');
    await press(a, 'Stop video');
    await a.waitForFunction(
      () => tracks.find((t) => t.kind === 'video').readyState === 'ended',
    );
    await b.getByText('TV 1 · Audio only').waitFor();
    assert.equal(await b.locator('video').count(), 1);
    await press(b, 'End for everyone');
    await all(ended);
  });
}

// No simulated peer is available in these cases. Even a delayed answer
// after Back must not request a pass, an ICE route or any devices.
test(
  'Three TVs reject ambiguous, expired and cancelled invitations',
  { timeout: 45000 },
  async (t) => {
    const browser = await launchSimulatedBrowser({
      args: ['--disable-webgl'],
    });
    t.after(() => browser.close());
    for (const mode of [
      'ambiguous',
      'stale',
      'wrong seat',
      'private',
      'expired',
      'declined',
      'late',
      'missing receipt',
      'review again',
      'review home',
      'review failed cleanup',
      'review delivered',
      'review left',
      'review timeout',
      'selected host',
      'selected guest',
      'selected incoming',
      'selected private',
      'selected invalid',
      'selected revoked',
      'invited direct',
      'invited relay',
    ]) {
      const page = await browser.newPage({ reducedMotion: 'reduce' });
      page.setDefaultTimeout(5000);
      const review = mode.startsWith('review ');
      const receiver = !review && !['late', 'missing receipt'].includes(mode);
      const events = [];
      const calls = [];
      const cleanup = Promise.withResolvers();
      const releaseCleanup = Promise.withResolvers();
      const origin = 'http://127.0.0.1:3116';
      const reply = Promise.withResolvers();
      const requested = Promise.withResolvers();
      const relay = 'turns:relay.example:5349';
      const options = {
        family: 'family.example',
        groupSeat: receiver ? 2 : 0,
        relay,
        ...(receiver && { answerRelay: relay }),
        ...(review && { groupOnly: true }),
      };
      const invited = mode.startsWith('invited ');
      if (invited) {
        options.groupOnly = true;
        options.temporary = true;
        options.groupSeat = 0;
        delete options.answerRelay;
        if (mode === 'invited direct') delete options.relay;
      }
      if (mode === 'ambiguous') options.answerDirect = true;
      if (mode === 'stale') options.answerRelay = 'turns:other.example:5349';
      if (mode === 'wrong seat') options.groupSeat = 0;
      if (mode === 'private') options.paired = true;
      if (mode.startsWith('selected')) {
        options.groupOnly = mode !== 'selected invalid';
        if (mode !== 'selected incoming') delete options.answerRelay;
        if (mode === 'selected host') options.groupSeat = 0;
        if (mode === 'selected private') {
          delete options.groupSeat;
          options.paired = true;
        }
      }
      page.on('pageerror', (e) => events.push(e.message));
      page.on('dialog', async (d) => {
        events.push('relay prompt');
        await d.dismiss();
      });
      await page.route('**/*', async (r) => {
        const req = r.request(),
          url = new URL(req.url());
        const asset =
          url.pathname === '/' ? 'visit.html' : url.pathname.slice(1);
        if (
          url.origin === origin &&
          ['visit.html', 'visit.js', 'visit.css', 'face.ttf'].includes(asset)
        )
          return r.fulfill({ path: join(process.env.CG_TV_VISIT, asset) });
        if (
          url.origin === origin &&
          asset === 'exchange' &&
          req.method() === 'POST'
        ) {
          const body = req.postDataJSON();
          if (body.action === 'options' && mode === 'selected revoked')
            return r.fulfill({ status: 403 });
          if (body.action === 'options') return r.fulfill({ json: options });
          if (body.action === 'stop') {
            if (review) {
              calls.push('stop');
              cleanup.resolve();
              await releaseCleanup.promise;
              if (mode === 'review failed cleanup')
                return r.fulfill({ status: 403 });
            }
            return r.fulfill({ json: {} });
          }
          if (!receiver && body.action === 'group-ring') {
            calls.push('ring');
            assert.deepEqual(body, {
              family: 'family.example',
              action: 'group-ring',
              relay,
            });
            requested.resolve();
            return r.fulfill({ json: await reply.promise });
          }
        }
        events.push('Unexpected request');
        return r.abort();
      });
      await page.addInitScript(() => {
        window.opened = 0;
        window.connections = 0;
        window.RTCPeerConnection = class {
          constructor() {
            window.connections++;
            throw Error();
          }
        };
        navigator.mediaDevices.getUserMedia = async () => {
          window.opened++;
          throw Error();
        };
      });
      await page.clock.install();
      await page.goto(origin);
      if (invited) {
        await press(page, 'Start together');
        const alert = await page.getByRole('alert').innerText();
        assert.match(alert, /saved group/i);
        assert.match(alert, /Try a relay/);
        assert.match(alert, /code/i);
        await press(page, 'Return Home');
        await page.waitForFunction(() => document.title === 'Visit ended');
      } else if (mode.startsWith('selected')) {
        if (mode === 'selected host' || mode === 'selected guest') {
          const host = mode === 'selected host';
          await page.getByText('Family call · TV ' + (host ? 1 : 3)).waitFor();
          assert.equal(
            await page.getByRole('button', { name: 'Start together' }).count(),
            1,
          );
          assert.equal(
            await page.getByText('Ring both TVs').count(),
            host ? 1 : 0,
          );
        } else {
          await page.getByRole('alert').waitFor();
          assert.equal(await page.getByText('Start together').count(), 0);
        }
        assert.equal(await page.locator(':focus').innerText(), 'Return Home');
        assert.equal(
          await page
            .getByText(/Host a visit|Join a visit|Another home/)
            .count(),
          0,
        );
        await page.keyboard.press('Enter');
        await page.waitForFunction(() => document.title === 'Visit ended');
      } else if (review) {
        const retry = page.getByRole('button', { name: 'Review group again' });
        await press(page, 'Family relay');
        await press(page, 'Ring both TVs', mode === 'review again');
        await requested.promise;
        assert.equal(await retry.count(), 0);
        if (mode === 'review timeout') await page.clock.fastForward(121000);
        else reply.resolve({ verifiedGroup: mode === 'review delivered' });
        await cleanup.promise;
        await page.getByRole('alert').waitFor();
        assert.equal(await retry.count(), 0);
        assert.equal(await page.locator(':focus').innerText(), 'Return Home');
        if (mode === 'review left') await page.keyboard.press('Escape');
        releaseCleanup.resolve();
        if (mode === 'review timeout') reply.resolve({ verifiedGroup: true });
        if (mode === 'review failed cleanup' || mode === 'review delivered') {
          await page.clock.fastForward(1000);
          assert.equal(await retry.count(), 0);
          await page.keyboard.press('Enter');
        } else if (mode !== 'review left') {
          await retry.waitFor();
          assert.match(
            await page.getByRole('alert').innerText(),
            /stop waiting.*wait again/i,
          );
          assert.equal(await page.locator(':focus').innerText(), 'Return Home');
          if (mode === 'review home') await page.keyboard.press('Enter');
          else {
            await page.keyboard.press('ArrowRight');
            assert.equal(
              await page.locator(':focus').innerText(),
              'Review group again',
            );
            if (mode === 'review again') {
              // A held OK key from Ring must not activate the new action.
              await page.keyboard.down('Enter');
              await page.keyboard.up('Enter');
            }
            await retry.evaluate((el) => el.click());
            assert.equal(await page.title(), 'Visit family');
            assert.deepEqual(calls, ['ring', 'stop']);
            await page.keyboard.press('Enter');
          }
        }
        const title = ['review again', 'review timeout'].includes(mode)
          ? 'Review group again'
          : 'Visit ended';
        await page.waitForFunction(
          (expected) => document.title === expected,
          title,
        );
        assert.equal(await page.locator('#visit > *').count(), 0);
        assert.deepEqual(calls, ['ring', 'stop']);
      } else if (!receiver) {
        await press(page, 'Family call');
        await press(page, 'Family relay');
        await press(page, 'Ring both TVs');
        await requested.promise;
        if (mode === 'late') {
          await page.keyboard.press('Escape');
          await page.waitForFunction(() => document.title === 'Visit ended');
          reply.resolve({ verifiedGroup: true });
        } else {
          reply.resolve({ verifiedPair: true });
          await page.getByRole('alert').waitFor();
        }
      } else if (mode === 'expired' || mode === 'declined') {
        await page.getByText(/TV 1 invited TVs 2 and 3/).waitFor();
        assert.equal(await page.locator(':focus').innerText(), 'Return Home');
        if (mode === 'expired') {
          await page.clock.fastForward(41000);
          await page.getByText(/invitation expired/).waitFor();
          assert.equal(await page.getByText('Start together').count(), 0);
        } else {
          await page.keyboard.press('Enter');
          await page.waitForFunction(() => document.title === 'Visit ended');
        }
      } else {
        await page.getByRole('alert').waitFor();
        assert.equal(await page.locator(':focus').innerText(), 'Return Home');
        assert.equal(await page.getByText('Family call').count(), 0);
        assert.equal(await page.getByText('Start together').count(), 0);
      }
      await page.clock.fastForward(1000);
      assert.equal(await page.getByText('Review group again').count(), 0, mode);
      assert.equal(await page.evaluate(() => window.opened), 0, mode);
      assert.equal(
        await page.evaluate(() => window.connections),
        mode === 'invited direct' ? 1 : 0,
        mode,
      );
      assert.deepEqual(
        events,
        mode === 'review delivered' || mode === 'invited relay'
          ? ['relay prompt']
          : [],
        mode,
      );
      await page.close();
    }
  },
);
