// Three isolated browser contexts. The optional native fixture checks actual
// signatures on loopback. In CI browser-only runs the exchange is simulated.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { join } = require('node:path');
const { once } = require('node:events');
const { createInterface } = require('node:readline');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const { configureMeeting, meetingServer } = require('./visit-meeting.cjs');

const { addressHelper, familyRelay } = require('./tv-call-fixtures.cjs');

async function setup(t, options) {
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
      const child = spawn(
        process.env.CG_TV_CALL_EXCHANGE,
        ['--serve', String(service.address().port)],
        {
          env: {
            ...process.env,
            CG_TV_TEST_MEETING_TOKEN: token,
            CG_TV_TEST_DISCOVERY: options.discovery,
            CG_TV_TEST_RELAY_ADDRESS: options.relay,
            CG_TV_TEST_SIGNING_KEY: signingKey,
            CG_TV_TEST_GROUP_KEYS: groupKeys.join(','),
          },
          stdio: ['ignore', 'pipe', 'inherit'],
        },
      );
      t.after(() => child.kill());
      const [host] = await once(
        createInterface({ input: child.stdout }),
        'line',
      );
      assert.match(host, /^127\.0\.0\.1:\d+$/);
      const origin = 'http://' + host;
      return async (body) => {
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
          });
        else if (body.action !== 'stop') assert.equal(data.verifiedPair, true);
        return data;
      };
    }),
  );
}
function mockExchange(options) {
  const pending = new Map();
  return [0, 1, 2].map((seat) => async ({ action, code, other }) => {
    if (action === 'options')
      return { family: 'family.example', groupSeat: seat, ...options };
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
async function press(page, name) {
  const button = page.getByRole('button', { name, exact: true });
  await button.waitFor();
  for (let i = 0; i < 12; i++) {
    if (await button.evaluate((el) => el === document.activeElement))
      return page.keyboard.press('Enter');
    await page.keyboard.press('ArrowRight');
  }
  throw Error('Unreachable ' + name);
}

for (const scenario of [
  'mixed audio and video',
  'address lookup',
  'expired relay pass',
  ...(process.env.CG_TV_RELAY_BIN ? ['family relay', 'revoked pass'] : []),
  'denied camera',
  'different visit IDs',
  'disconnected TV',
]) {
  test('Three TVs · ' + scenario, { timeout: 70000 }, async (t) => {
    const lookup = scenario === 'address lookup';
    const expired = scenario === 'expired relay pass';
    const relayed = scenario === 'family relay' || scenario === 'revoked pass';
    const helper = await addressHelper(t);
    const { relay, grants, revoke } = relayed
      ? await familyRelay(t, 3)
      : { relay: 'turns:relay.example:5349' };
    const options = { discovery: helper.address, relay };
    const tickets = [0, 0, 0];
    const clients = process.env.CG_TV_CALL_EXCHANGE
      ? await setup(t, options)
      : mockExchange(options);
    const errors = [];
    const browser = await chromium.launch({
      args: [
        '--use-fake-ui-for-media-stream',
        '--use-fake-device-for-media-stream',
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
              return await r.fulfill({ json: await post(body) });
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
            window.requests = [];
            window.tracks = [];
            const Peer = window.RTCPeerConnection;
            window.RTCPeerConnection = class extends Peer {
              constructor(opts) {
                super(opts);
                peers.push(this);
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
        return page;
      }),
    );
    const all = (fn) => Promise.all(pages.map(fn));
    const ended = async (p) => {
      // ICE detects silent relay loss on a different timetable from a clean hangup.
      await p
        .getByRole('alert')
        .waitFor({ timeout: scenario === 'revoked pass' ? 35000 : 14000 });
      await p.waitForFunction(
        () =>
          tracks.every((t) => t.readyState === 'ended') &&
          peers.every((pc) => pc.connectionState === 'closed'),
      );
    };
    assert.equal(helper.clients.size, 0);
    await all((p) => press(p, 'Start together'));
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
        assert.ok(
          await p.evaluate(async () =>
            (
              await Promise.all(
                peers.map(async (pc) => {
                  if (pc.getConfiguration().iceTransportPolicy !== 'relay')
                    return false;
                  const stats = await pc.getStats();
                  const pair = [...stats.values()].find(
                    (item) =>
                      item.type === 'candidate-pair' &&
                      item.nominated &&
                      item.state === 'succeeded',
                  );
                  return (
                    !!pair &&
                    [pair.localCandidateId, pair.remoteCandidateId].every(
                      (id) => stats.get(id)?.candidateType === 'relay',
                    )
                  );
                }),
              )
            ).every(Boolean),
          ),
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
