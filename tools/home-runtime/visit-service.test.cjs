const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { createService } = require('./visit-service.cjs');
const { RoomRequests } = require('./visit-forwarder.cjs');

function config(t, value) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'cg-room-access-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'owner');
  fs.writeFileSync(file, JSON.stringify(value), { mode: 0o600 });
  return file;
}
const request = () => ({
  op: 'start',
  size: 3,
  approved: true,
  id: randomUUID(),
});
const live = { skip: !process.env.LIVEKIT_SERVER, timeout: 30000 };
async function fixture(t) {
  const { startHost } = await import('./family-room/host.mjs');
  const host = await startHost();
  const { url, apiKey, secret } = host;
  const service = createService(config(t, { url, apiKey, secret }));
  t.after(async () => {
    await service.close();
    await host.stop();
  });
  return {
    service,
    host,
    rooms: new RoomRequests(host, AbortSignal.timeout(30000)),
  };
}

async function browserPage(t, service) {
  const { chromium } = require('playwright');
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  const local = service.url.replace('ws:', 'http:');
  await page.route('**/*', (route) =>
    new URL(route.request().url()).origin === local
      ? route.continue()
      : route.abort(),
  );
  await page.goto(service.url.replace('ws:', 'http:') + '/');
  await page.addScriptTag({
    path: join(
      __dirname,
      '../../node_modules/livekit-client/dist/livekit-client.umd.js',
    ),
  });
  return page;
}
async function joinSeats(page, service, result) {
  const joined = await page.evaluate(
    async ({ url, tickets }) => {
      window.clients = tickets.map(() => new LivekitClient.Room());
      return Promise.all(
        clients.map(async (room, i) => {
          try {
            await room.connect(url, tickets[i].token, {
              autoSubscribe: false,
              rtcConfig: { iceServers: [] },
            });
            return (
              room.localParticipant.identity === tickets[i].identity &&
              room.localParticipant.trackPublications.size === 0
            );
          } catch {
            return false;
          }
        }),
      );
    },
    { url: service.url, tickets: result.tickets },
  );
  assert.deepEqual(joined, [true, true, true]);
}

test(
  'three actual browser joins verify only for this empty-media room and exact identities',
  // Playwright's HTTP client requires WebAssembly. CI also runs this file
  // under normal Node, keeping the owner-only checks on the jitless runtime.
  { ...live, skip: live.skip || typeof WebAssembly === 'undefined' },
  async (t) => {
    const { TokenVerifier } = require('livekit-server-sdk');
    const { service, host, rooms } = await fixture(t);
    const page = await browserPage(t, service);
    const begin = request();
    const { id } = begin;
    const [status, result] = await service.handle(begin);
    assert.equal(status, 200);
    assert.equal(result.tickets.length, 3);
    const verifier = new TokenVerifier(host.apiKey, host.secret);
    for (const { identity, token } of result.tickets) {
      const claims = await verifier.verify(token);
      assert.equal(claims.sub, identity);
      assert.ok(claims.exp <= Math.floor(Date.now() / 1000) + 30);
      assert.deepEqual(claims.video, {
        room: result.room,
        roomJoin: true,
        canPublish: false,
        canSubscribe: false,
        canPublishData: false,
        canUpdateOwnMetadata: false,
      });
    }
    assert.deepEqual(await service.handle({ op: 'verify', id }), [
      200,
      { passed: false },
    ]);
    await joinSeats(page, service, result);
    assert.equal((await service.handle({ op: 'renew', id }))[0], 409);
    const verify = () => service.handle({ op: 'verify', id });
    for (let i = 0; i < 25; i++) {
      if ((await verify())[1].passed) break;
      await delay(100);
    }
    assert.deepEqual(await verify(), [200, { passed: true }]);
    const send = RoomRequests.prototype.request;
    let altered;
    const changed = t.mock.method(
      RoomRequests.prototype,
      'request',
      async function (method, data) {
        const value = await send.call(this, method, data);
        if (method === 'ListParticipants')
          Object.assign(value.participants[1], altered);
        return value;
      },
    );
    for (altered of [
      { identity: randomUUID() },
      { sid: randomUUID() },
      { state: 'JOINING' },
      { permission: { can_publish: true } },
      { tracks: [{}] },
      { data_tracks: [{}] },
    ]) {
      assert.deepEqual(await verify(), [200, { passed: false }]);
    }
    changed.mock.restore();
    assert.deepEqual(await verify(), [200, { passed: true }]);
    assert.deepEqual(await service.handle({ op: 'stop', id }), [
      200,
      { stopped: true },
    ]);
    assert.equal((await rooms.listRooms()).length, 0);
    assert.equal((await service.handle(begin))[0], 409);
  },
);

test('settings are private and only an exact normalized service origin can be shared', async (t) => {
  const file = config(t, { url: 'wss://Room.Family.Example:443/' });
  const service = createService(file);
  assert.deepEqual(await service.handle({ op: 'status' }), [
    200,
    { url: 'wss://room.family.example', canHost: false },
  ]);
  assert.equal((await service.handle(request()))[0], 503);
  for (const url of [
    'wss://name:pass@host',
    'wss://example.test/a',
    'wss://example.test?query',
    'wss://example.test#private',
    'ws://localhost:9000',
    'ws://127.1:9000',
    'ws://127.0.0.1',
    'ws://127.0.0.1:0',
    'ws://10.0.0.1:1234',
    'wss://2130706433',
    'wss://site.livekit.cloud',
    'wss://site.livekit.run',
    'wss://site.livekit.io',
    'wss://bad..domain',
    'wss://%65xample.test',
    'wss://a.example:99999',
  ]) {
    fs.writeFileSync(file, JSON.stringify({ url }));
    assert.equal(createService(file).url, undefined);
  }
  fs.writeFileSync(file, JSON.stringify({ url: 'wss://family.example' }));
  fs.symlinkSync(file, file + '.link');
  for (const path of [undefined, 'relative', file + '.link'])
    assert.equal(createService(path).url, undefined);
  fs.chmodSync(file, 0o644);
  assert.deepEqual(await createService(file).handle({ op: 'status' }), [
    200,
    {},
  ]);
});

test('only explicit approval can contact the configured origin and a redirect is refused', async (t) => {
  const requests = [];
  const server = require('node:http').createServer((req, res) => {
    requests.push(req.url);
    req.resume();
    res.writeHead(307, { Location: '/redirected' });
    res.end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const url = 'ws://127.0.0.1:' + server.address().port;
  const service = createService(
    config(t, { url, apiKey: 'example', secret: 's'.repeat(32) }),
  );
  assert.deepEqual(await service.handle({ op: 'status' }), [
    200,
    { url, canHost: true },
  ]);
  for (const change of [
    { approved: false },
    { approved: 1 },
    { size: 2 },
    { size: 9 },
    { id: 'invalid' },
  ]) {
    assert.equal((await service.handle({ ...request(), ...change }))[0], 400);
  }
  assert.equal((await service.handle(request(), AbortSignal.abort()))[0], 503);
  for (const action of [
    { op: 'status' },
    request(),
    { op: 'verify', id: randomUUID() },
    { op: 'stop', id: randomUUID() },
  ]) {
    assert.equal(
      (await service.handle({ ...action, url: 'wss://other.example' }))[0],
      400,
    );
  }
  assert.deepEqual(requests, []);
  assert.deepEqual(await service.handle(request()), [503, {}]);
  assert.equal(requests[0], '/twirp/livekit.RoomService/CreateRoom');
  assert.ok(!requests.includes('/redirected'));
  await service.close();
});

test(
  'a single active room is cleaned up on abort and shutdown',
  live,
  async (t) => {
    const { service, rooms } = await fixture(t);
    const controller = new AbortController();
    const begin = request();
    const creating = service.handle(begin, controller.signal);
    assert.equal((await service.handle(request()))[0], 409);
    assert.equal((await creating)[0], 200);
    assert.equal(
      (await service.handle({ op: 'stop', id: randomUUID() }))[0],
      409,
    );
    assert.equal((await rooms.listRooms()).length, 1);
    controller.abort();
    const until = performance.now() + 4000;
    while ((await rooms.listRooms()).length && performance.now() < until)
      await delay(25);
    assert.equal((await rooms.listRooms()).length, 0);
    assert.deepEqual(await service.handle({ op: 'stop', id: begin.id }), [
      200,
      { stopped: true },
    ]);
    assert.equal((await service.handle({ ...request(), size: 8 }))[0], 200);
    await service.close();
    assert.equal((await rooms.listRooms()).length, 0);
    assert.equal((await service.handle(request()))[0], 503);
  },
);

test('the consent deadline removes an abandoned room after thirty seconds', async (t) => {
  const service = createService(
    config(t, {
      url: 'wss://family.example',
      apiKey: 'owner',
      secret: 's'.repeat(32),
    }),
  );
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  let room;
  t.mock.method(RoomRequests.prototype, 'request', async (method, data) => {
    if (method === 'CreateRoom')
      return (room = {
        name: data.name,
        sid: 'RM_test',
        maxParticipants: data.maxParticipants,
      });
    if (method === 'ListRooms') return { rooms: room ? [room] : [] };
    if (method === 'DeleteRoom' && data.room === room.name) {
      room = undefined;
      return {};
    }
    throw Error();
  });
  const begin = request();
  assert.equal((await service.handle(begin))[0], 200);
  t.mock.timers.tick(29999);
  assert.ok(room);
  t.mock.timers.tick(1);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(room, undefined);
  assert.deepEqual(await service.handle({ op: 'stop', id: begin.id }), [
    200,
    { stopped: true },
  ]);
  await service.close();
});

test('owner setup is session-only, requires approval and rejects stale room requests', async () => {
  const service = createService();
  const { handle } = service;
  const status = { op: 'status' };
  const url = 'wss://calls.example.org';
  const guest = { op: 'configure', url, approved: true };
  const host = { ...guest, apiKey: 'synthetic', secret: 'a'.repeat(32) };
  for (const change of [
    { approved: false },
    { url: 'ws://127.0.0.1:9000' },
    { url: 'wss://example.org:99999' },
    { url: 'wss://user@example.org' },
    { url: 'wss://example.org/room' },
    { url: 'wss://livekit.cloud' },
    { apiKey: host.apiKey },
    { secret: host.secret },
    { apiKey: ' ', secret: host.secret },
    { ...host, secret: 'short' },
    { room: 'ignored' },
  ])
    assert.deepEqual(await handle({ ...guest, ...change }), [400, {}]);
  assert.equal(service.url, undefined);
  assert.deepEqual(await handle(guest), [200, {}]);
  assert.equal(service.url, url);
  const [, first] = await handle(status);
  assert.match(first.revision, /^[0-9a-f-]{36}$/);
  assert.deepEqual(first, { url, canHost: false, revision: first.revision });
  assert.deepEqual(await handle(host), [409, {}]);
  const forget = { op: 'forget', approved: true, revision: first.revision };
  assert.deepEqual(await handle({ ...forget, approved: false }), [400, {}]);
  assert.deepEqual(await handle(forget), [200, {}]);
  assert.equal(service.url, undefined);
  assert.deepEqual(await handle(host), [200, {}]);
  const [, second] = await handle(status);
  assert.deepEqual(second, { url, canHost: true, revision: second.revision });
  assert.notEqual(first.revision, second.revision);
  assert.deepEqual(await handle(forget), [409, {}]);
  assert.deepEqual(await handle({ ...request(), revision: first.revision }), [
    409,
    {},
  ]);
  assert.deepEqual(await handle(request()), [409, {}]);
  assert.deepEqual(await createService().handle(status), [200, {}]);
  await service.close();
  assert.equal(service.url, undefined);
});

test('private file policy cannot be replaced in the browser, even if misconfigured', async (t) => {
  for (const file of [
    'relative',
    config(t, { url: 'wss://private.example' }),
  ]) {
    const service = createService(file);
    assert.equal((await service.handle({ op: 'setup' }))[1].managed, true);
    assert.deepEqual(
      await service.handle({
        op: 'configure',
        approved: true,
        url: 'wss://other.example',
      }),
      [409, {}],
    );
    assert.deepEqual(
      await service.handle({
        op: 'forget',
        approved: true,
        revision: randomUUID(),
      }),
      [409, {}],
    );
  }
});

test(
  'call tickets restrict each source, then a live roster can renew until a seat leaves',
  { ...live, skip: live.skip || typeof WebAssembly === 'undefined' },
  async (t) => {
    const { TokenVerifier } = require('livekit-server-sdk');
    const { service, host, rooms } = await fixture(t);
    const page = await browserPage(t, service);
    const video = [false, true, false];
    const begin = { ...request(), op: 'startCall', video };
    const { id } = begin;
    const [status, result] = await service.handle(begin);
    assert.equal(status, 200);
    const verifier = new TokenVerifier(host.apiKey, host.secret);
    for (const [seat, { identity, token }] of result.tickets.entries()) {
      const claims = await verifier.verify(token);
      assert.equal(claims.sub, identity);
      assert.ok(claims.exp <= Math.floor(Date.now() / 1000) + 30);
      assert.deepEqual(claims.video, {
        room: result.room,
        roomJoin: true,
        canSubscribe: true,
        canPublish: true,
        canPublishSources: video[seat]
          ? ['microphone', 'camera']
          : ['microphone'],
        canPublishData: false,
        canUpdateOwnMetadata: false,
      });
    }
    const renew = () => service.handle({ op: 'renew', id });
    assert.equal((await renew())[0], 409);
    await joinSeats(page, service, result);
    const verify = () => service.handle({ op: 'verify', id });
    for (let i = 0; i < 25; i++) {
      if ((await verify())[1].passed) break;
      await delay(100);
    }
    assert.deepEqual(await verify(), [200, { passed: true }]);
    // Silence and canvas pixels only, with no real device or capture API.
    await page.evaluate(async (choices) => {
      const context = new AudioContext();
      const canvas = document.createElement('canvas');
      const stream = canvas.captureStream(10);
      canvas.getContext('2d').fillRect(0, 0, 32, 32);
      const source = LivekitClient.Track.Source;
      await Promise.all(
        clients.map(async (room, i) => {
          const local = room.localParticipant;
          const [mic] = context
            .createMediaStreamDestination()
            .stream.getAudioTracks();
          await local.publishTrack(mic, { source: source.Microphone });
          if (choices[i])
            await local.publishTrack(stream.getVideoTracks()[0], {
              source: source.Camera,
              simulcast: false,
            });
        }),
      );
    }, video);
    assert.deepEqual(await verify(), [200, { passed: false }]);
    assert.deepEqual(await renew(), [200, { passed: true }]);
    await page.evaluate(async () => {
      const local = clients[1].localParticipant;
      await local.unpublishTrack(
        local.getTrackPublication(LivekitClient.Track.Source.Camera).track,
      );
    });
    assert.deepEqual(await renew(), [200, { passed: true }]);
    await page.evaluate(() => clients[0].disconnect());
    for (let n = 0; n < 30; n++) {
      const { participants } = await rooms.request('ListParticipants', {
        room: result.room,
      });
      if (participants.length === 2) break;
      await delay(50);
    }
    assert.deepEqual(await renew(), [200, { passed: false }]);
    assert.deepEqual(await service.handle({ op: 'stop', id }), [
      200,
      { stopped: true },
    ]);
    assert.equal((await rooms.listRooms()).length, 0);
  },
);

test('only a verified live call can extend the lease, with the same setup, seats and media grants', async (t) => {
  const service = createService();
  const { handle } = service;
  await handle({
    op: 'configure',
    approved: true,
    url: 'wss://calls.example.org',
    apiKey: 'owner',
    secret: 's'.repeat(32),
  });
  const [, { revision }] = await handle({ op: 'status' });
  const video = [false, true, false];
  const startCall = { ...request(), op: 'startCall', video, revision };
  const { id } = startCall;
  const verify = () => handle({ op: 'verify', id, revision });
  const renew = () => handle({ op: 'renew', id, revision });
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  let room;
  let participants;
  t.mock.method(RoomRequests.prototype, 'request', async (method, data) => {
    switch (method) {
      case 'CreateRoom':
        return (room = {
          sid: 'RM_synthetic',
          name: data.name,
          maxParticipants: data.maxParticipants,
        });
      case 'ListRooms':
        return { rooms: room ? [room] : [] };
      case 'ListParticipants':
        return { participants };
      case 'DeleteRoom':
        room = undefined;
        return {};
      default:
        throw Error();
    }
  });
  for (const change of [
    { approved: false },
    { video: [true, false] },
    { video: [true, false, 1] },
    { video: true },
    { video: null },
    { op: 'start' },
    { url: 'wss://other.example.org' },
  ])
    assert.equal((await handle({ ...startCall, ...change }))[0], 400);
  assert.equal(
    (await handle({ ...startCall, revision: randomUUID() }))[0],
    409,
  );
  assert.equal(room, undefined);
  const [status, { tickets }] = await handle(startCall);
  assert.equal(status, 200);
  participants = tickets.map(({ identity }, seat) => ({
    identity,
    sid: 'PA_' + seat,
    state: 'ACTIVE',
    tracks: [],
    permission: {
      canPublish: true,
      canSubscribe: true,
      canPublishSources: video[seat]
        ? ['CAMERA', 'MICROPHONE']
        : ['MICROPHONE'],
    },
  }));
  for (const change of [
    { canPublishData: true },
    { canSubscribe: false },
    { canPublishSources: [] },
    { canPublishSources: ['CAMERA', 'MICROPHONE'] },
    { canPublishSources: ['SCREEN_SHARE'] },
  ]) {
    const original = participants[0].permission;
    participants[0].permission = { ...original, ...change };
    assert.deepEqual(await verify(), [200, { passed: false }]);
    participants[0].permission = original;
  }
  assert.equal((await renew())[0], 409);
  participants.reverse();
  assert.deepEqual(await verify(), [200, { passed: true }]);
  assert.equal(
    (await handle({ op: 'renew', id, revision: randomUUID() }))[0],
    409,
  );
  assert.equal(
    (await handle({ op: 'renew', id, revision, approved: true }))[0],
    400,
  );
  for (const p of participants)
    p.tracks.push({ sid: 'TR_' + p.sid, type: 'AUDIO', source: 'MICROPHONE' });
  const camera = { sid: 'TR_video', type: 'VIDEO', source: 'CAMERA' };
  participants[1].tracks.push(camera);
  t.mock.timers.tick(29000);
  assert.deepEqual(await renew(), [200, { passed: true }]);
  t.mock.timers.tick(29999);
  assert.ok(room);
  participants[1].tracks.pop();
  assert.deepEqual(await renew(), [200, { passed: true }]);
  participants[1].tracks.push(camera);
  assert.deepEqual(await renew(), [200, { passed: false }]);
  assert.equal(room, undefined);
  assert.equal((await renew())[0], 409);
  assert.equal((await handle(startCall))[0], 409);
  await service.close();
});
