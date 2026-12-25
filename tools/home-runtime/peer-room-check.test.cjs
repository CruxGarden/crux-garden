const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { join } = require('node:path');
const { test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { buildSync } = require('esbuild');
const { AccessToken, RoomServiceClient } = require('livekit-server-sdk');
const { chromium } = require('playwright');

const script = buildSync({
  entryPoints: [join(__dirname, '../../apps/home-web/src/roomCheck.ts')],
  bundle: true,
  globalName: 'check',
  write: false,
}).outputFiles[0].text;

async function client(browser, url, loadHost = true) {
  const page = await browser.newPage();
  // Use the actual loopback health page for a trusted browser context.
  if (loadHost) await page.goto(url.replace('ws:', 'http:'));
  await page.route('**/*', (route) => route.abort());
  await page.evaluate((origin) => {
    window.pcs = [];
    window.opens = window.lost = window.devices = 0;
    window.WebSocket = class extends WebSocket {
      constructor(address, protocols) {
        if (window.blocked || new URL(address).origin !== origin) throw Error();
        super(address, protocols);
        opens++;
      }
    };
    window.RTCPeerConnection = class extends RTCPeerConnection {
      constructor(conf) {
        super(conf);
        pcs.push(this);
      }
      async getStats() {
        const rows = await super.getStats();
        if (window.rechecking) {
          const simulated = new Map(rows);
          for (const row of simulated.values()) {
            if (row.type !== 'transport' || !row.selectedCandidatePairId)
              continue;
            const pair = simulated.get(row.selectedCandidatePairId);
            if (pair) {
              pair.state = 'in-progress';
              window.samples++;
              if (window.rechecking === 'changed') {
                row.selectedCandidatePairId = 'temporary-id';
                simulated.set('temporary-id', pair);
              }
              if (window.rechecking !== 'stuck') window.rechecking = null;
            }
          }
          return simulated;
        }
        if (window.relay) {
          const simulated = new Map(rows);
          for (const row of simulated.values())
            if (row.type === 'remote-candidate') row.candidateType = 'relay';
          return simulated;
        }
        return rows;
      }
    };
    if (navigator.mediaDevices)
      navigator.mediaDevices.getUserMedia =
        navigator.mediaDevices.getDisplayMedia = () => {
          devices++;
          throw Error();
        };
  }, url);
  await page.addScriptTag({ content: script });
  return page;
}

function enter(page, url, ticket, mode) {
  return page.evaluate(
    async ({ url, ticket, mode }) => {
      window.controller = new AbortController();
      if (mode === 'aborted') controller.abort();
      window.relay = mode === 'relay';
      window.blocked = mode === 'blocked';
      try {
        const joining = check.joinCheck(
          url,
          ticket,
          controller.signal,
          () => lost++,
        );
        if (mode === 'cancel') controller.abort();
        window.leave = await joining;
        return true;
      } catch (e) {
        // Never include the endpoint, SDK errors or credentials in the test log.
        return e.message === 'Could not verify the call service.'
          ? false
          : null;
      }
    },
    { url, ticket, mode },
  );
}

test('invalid services and prior cancellation never open a socket', async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const local = 'ws://127.0.0.1:7880';
  const page = await client(browser, local, false);
  const ticket = {
    room: 'room',
    sid: 'sid',
    identity: 'person',
    token: 'fixture',
  };
  for (const url of [
    'ws://127.1:7880',
    'ws://example.invalid:7880',
    'wss://edge.livekit.cloud',
    'wss://edge.livekit.run',
    'wss://livekit.io',
    local + '/path',
    local + '?other=1',
  ])
    assert.equal(await enter(page, url, ticket), false);
  assert.equal(await enter(page, local, ticket, 'aborted'), false);
  assert.deepEqual(
    await page.evaluate(() => [opens, pcs.length, devices, lost]),
    [0, 0, 0, 0],
  );
});

test(
  'three browsers verify a direct media-free LiveKit room and release it',
  { skip: !process.env.LIVEKIT_SERVER, timeout: 40000 },
  async (t) => {
    const { startHost } = await import('./family-room/host.mjs');
    const host = await startHost();
    t.after(host.stop);
    const { url, apiKey, secret } = host;
    const service = new RoomServiceClient(
      url.replace('ws:', 'http:'),
      apiKey,
      secret,
    );
    const { name: room, sid } = await service.createRoom({
      name: randomUUID(),
    });
    async function ticket(canSubscribe = false) {
      const identity = randomUUID();
      const grant = new AccessToken(apiKey, secret, { identity, ttl: 30 });
      grant.addGrant({
        room,
        roomJoin: true,
        canSubscribe,
        canPublish: false,
        canPublishData: false,
        canUpdateOwnMetadata: false,
      });
      return { room, sid, identity, token: await grant.toJwt() };
    }
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const bad = await client(browser, url);
    for (const field of ['room', 'sid', 'identity'])
      assert.equal(
        await enter(bad, url, { ...(await ticket()), [field]: 'wrong' }),
        false,
      );
    assert.equal(await enter(bad, url, await ticket(true)), false);
    assert.equal(await enter(bad, url, await ticket(), 'relay'), false);
    assert.equal(await enter(bad, url, await ticket(), 'cancel'), false);
    assert.equal(await enter(bad, url, await ticket(), 'blocked'), false);
    await bad.waitForFunction(
      () => pcs.every((pc) => pc.connectionState === 'closed'),
      null,
      { timeout: 4000 },
    );
    assert.deepEqual(await bad.evaluate(() => [lost, devices]), [0, 0]);

    // A selected ICE pair can briefly return to in-progress while Chromium
    // refreshes connectivity. A persistent failure must still end the visit.
    // Chromium can report a pending selected pair on the first sample.
    // A different pair must never finish that admission, even if direct.
    for (const mode of ['changed', 'stuck']) {
      const invalid = await client(browser, url);
      await invalid.evaluate(mode => {
        window.samples = 0;
        window.rechecking = mode;
      }, mode);
      assert.equal(await enter(invalid, url, await ticket()), false);
      assert.ok(await invalid.evaluate(() => samples > 0 && !devices));
      await invalid.close();
    }
    const rechecking = await client(browser, url);
    await rechecking.evaluate(() => {
      window.samples = 0;
      window.rechecking = 'once';
    });
    assert.equal(await enter(rechecking, url, await ticket()), true);
    assert.equal(await rechecking.evaluate(() => samples), 1);
    await rechecking.evaluate(() => {
      window.samples = 0;
      window.rechecking = 'once';
    });
    await rechecking.waitForFunction(() => samples > 0, null, { timeout: 3500 });
    await delay(650);
    assert.equal(await rechecking.evaluate(() => lost), 0);
    await rechecking.evaluate(() => {
      window.rechecking = 'stuck';
    });
    await rechecking.waitForFunction(() => lost === 1, null, { timeout: 3500 });
    assert.equal(await rechecking.evaluate(() => devices), 0);

    // A connection that changes to an unapproved route must close even
    // when the room's signaling session is otherwise healthy. Use a clean
    // client, independent of the intentionally broken socket above.
    const changed = await client(browser, url);
    assert.equal(await enter(changed, url, await ticket()), true);
    await changed.evaluate(() => {
      window.relay = true;
    });
    await changed.waitForFunction(
      () => lost === 1 && pcs.every((pc) => pc.connectionState === 'closed'),
      null,
      { timeout: 4000 },
    );
    assert.equal(await changed.evaluate(() => devices), 0);

    const pages = await Promise.all([0, 1, 2].map(() => client(browser, url)));
    const tickets = await Promise.all(pages.map(() => ticket()));
    await Promise.all(
      pages.map(async (page, i) => {
        assert.equal(await enter(page, url, tickets[i]), true);
        assert.ok(
          await page.evaluate(
            () =>
              opens === 1 &&
              pcs.length === 1 &&
              pcs[0].connectionState === 'connected' &&
              !pcs[0].getConfiguration().iceServers.length &&
              !pcs[0].getSenders().some((sender) => sender.track) &&
              !devices,
          ),
        );
      }),
    );
    for (let i = 0; i < 30; i++) {
      const people = await service.listParticipants(room);
      if (
        people.length === 3 &&
        people.every(
          (p) =>
            tickets.some((t) => t.identity === p.identity) &&
            !p.tracks.length &&
            !p.permission.canSubscribe &&
            !p.permission.canPublish &&
            !p.permission.canPublishData,
        )
      )
        break;
      if (i === 29) assert.fail('Unexpected room membership or permissions');
      await delay(100);
    }
    await pages[0].evaluate(() => {
      leave();
      leave();
    });
    await pages[1].evaluate(() => controller.abort());
    await service.deleteRoom(room);
    await pages[2].waitForFunction(() => lost === 1, null, { timeout: 5000 });
    for (const [i, page] of pages.entries()) {
      await page.waitForFunction(
        () => pcs.every((pc) => pc.connectionState === 'closed'),
        null,
        { timeout: 4000 },
      );
      assert.deepEqual(await page.evaluate(() => [opens, lost, devices]), [
        1,
        i === 2 ? 1 : 0,
        0,
      ]);
    }
  },
);
