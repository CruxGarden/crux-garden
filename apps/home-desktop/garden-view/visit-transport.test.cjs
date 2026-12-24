'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const http = require('node:http');
const { generateKeyPairSync, randomBytes } = require('node:crypto');
const { once } = require('node:events');
const { createMeeting } = require('./visit-meeting.cjs');
const {
  meetingServer,
} = require('../../../tools/home-runtime/visit-meeting.cjs');

async function listen(t, server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return 'http://127.0.0.1:' + server.address().port;
}

test('two personal owners complete a signed visit request under the installed Node policy', async (t) => {
  const secret = randomBytes(32).toString('base64url');
  const origin = await listen(t, meetingServer(secret, 3000));
  const identity = () =>
    generateKeyPairSync('ed25519').privateKey.export({ format: 'jwk' });
  const first = identity(),
    second = identity();
  const a = createMeeting(origin, secret),
    b = createMeeting(origin, secret);
  const signal = AbortSignal.timeout(7000);
  const ask = a.ring(
    { own: first, peer: second.x },
    { op: 'ring', id: 'a', action: 'ask' },
    signal,
  );
  const receiver = { own: second, peer: first.x };
  const [status, request] = await b.ring(
    receiver,
    { op: 'ring', id: 'b', action: 'wait' },
    signal,
  );
  assert.equal(status, 200);
  const [reply, accepted] = await b.ring(
    receiver,
    { op: 'ring', id: 'b', action: 'accept', review: request.review },
    signal,
  );
  const [result, sent] = await ask;
  assert.equal(reply, 200);
  assert.equal(result, 200);
  assert.equal(sent.attempt, accepted.attempt);
  assert.notEqual(sent.side, accepted.side);
});

test('family signaling refuses redirects and oversized or incomplete replies', async (t) => {
  const calls = [];
  const origin = await listen(
    t,
    http.createServer((req, res) => {
      calls.push(req.url);
      req.resume();
      switch (calls.length) {
        case 1:
          return res.writeHead(307, { Location: '/elsewhere' }).end();
        case 2:
          return res.end(
            ' '.repeat(66001) + JSON.stringify({ data: '2'.repeat(32) }),
          );
        case 3:
          return res.writeHead(200, { 'Content-Length': 500 }).end('{');
        default:
          return res.writeHead(500).end();
      }
    }),
  );
  const meeting = createMeeting(origin, randomBytes(32).toString('base64url'));
  for (let i = 0; i < 3; i++) {
    const [status] = await meeting.exchange(
      { own: { x: 'a' }, peer: 'b' },
      {
        op: 'exchange',
        id: 'a',
        phase: 'ready',
        attempt: '',
        data: '1'.repeat(32),
      },
      AbortSignal.timeout(2500),
    );
    assert.equal(status, 502);
  }
  assert.deepEqual(calls, Array(3).fill('/v1/meet'));
});

test('relinking on the same Home retires the first Qt grant before the next poll', () => {
  const packets = [];
  const sessions = require('./visit-display.cjs').visitDisplays((packet) =>
    packets.push(packet),
  );
  const waitId = randomBytes(16).toString('hex');
  const screen = sessions.begin(waitId, Date.now() + 60000);
  const owner = (action) =>
    sessions.owner({ op: 'display', waitId, action })[0];
  assert.equal(owner('link'), 200);
  assert.equal(owner('home'), 200);
  const first = packets[0].key;
  assert.equal(owner('stop'), 200);
  assert.equal(owner('link'), 200);
  assert.equal(owner('home'), 200);
  assert.deepEqual(
    packets.map((p) => p.stage),
    ['waiting', 'closed', 'waiting'],
  );
  assert.equal(packets[1].key, first);
  assert.notEqual(packets[2].key, first);
  screen.ready(Date.now() + 30000);
  assert.equal(
    sessions.control({ key: first, action: 'decline' }).stage,
    'closed',
  );
  assert.equal(screen.declined(), false);
  assert.equal(
    sessions.control({ key: packets[2].key, action: 'poll' }).stage,
    'request',
  );
  screen.close();
  assert.equal(packets[3].stage, 'closed');
});

test('a personal Home grants only mute and end for one live audio call', () => {
  const packets = [];
  const { visitDisplays } = require('./visit-display.cjs');
  const sessions = visitDisplays((packet) => packets.push(packet));
  const id = randomBytes(16).toString('hex');
  const grant = {
    op: 'callDisplay',
    id,
    action: 'start',
    muted: false,
    video: false,
  };
  const owner = (action, muted = false) =>
    sessions.call({ ...grant, action, muted });
  assert.equal(visitDisplays().call(grant)[0], 403);
  assert.equal(sessions.call({ ...grant, contact: 'private' })[0], 400);
  assert.equal(sessions.call({ ...grant, muted: 1 })[0], 400);
  assert.equal(sessions.call(grant)[0], 200);
  const [{ key }] = packets;
  assert.deepEqual(packets, [{ key, stage: 'live', offer: true }]);
  assert.equal(sessions.call({ ...grant, id: '0'.repeat(32) })[0], 409);
  assert.equal(
    sessions.call({ ...grant, action: 'stop', id: '0'.repeat(32) })[0],
    410,
  );
  const remote = (action) => sessions.control({ key, action })?.stage;
  assert.equal(sessions.viewer('poll', 'Display ' + key), undefined);
  assert.equal(sessions.viewer('end', 'Display ' + key), undefined);
  for (const action of ['unmute', 'start', 'camera', 'approve'])
    assert.equal(remote(action), undefined);
  assert.equal(remote('poll'), 'live');
  assert.equal(remote('mute'), 'muting');
  assert.equal(remote('poll'), 'muting');
  assert.equal(owner('sync')[1].state, 'mute');
  assert.equal(owner('sync', true)[1].state, 'linked');
  assert.equal(remote('poll'), 'muted');
  assert.equal(owner('sync')[1].state, 'linked');
  assert.equal(remote('poll'), 'live');
  assert.equal(remote('end'), 'ending');
  assert.equal(owner('sync')[1].state, 'end');
  assert.equal(owner('stop')[0], 200);
  assert.deepEqual(packets[1], { key, stage: 'closed' });
  const second = { ...grant, id: '1'.repeat(32), muted: true };
  assert.equal(sessions.call(second)[0], 200);
  assert.equal(remote('end'), 'closed');
  assert.equal(owner('stop')[0], 410);
  assert.equal(packets[2].stage, 'muted');
  assert.equal(
    sessions.control({ key: packets[2].key, action: 'leave' }).stage,
    'closed',
  );
  assert.equal(sessions.call({ ...second, action: 'sync' })[0], 410);
});

test('visits and calls share one native screen and a lost owner cannot forward remote presses', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const packets = [];
  const sessions = require('./visit-display.cjs').visitDisplays((packet) =>
    packets.push(packet),
  );
  const waitId = randomBytes(16).toString('hex');
  const screen = sessions.begin(waitId, Date.now() + 60000);
  const home = () =>
    sessions.owner({ op: 'display', waitId, action: 'home' })[0];
  assert.equal(home(), 200);
  assert.equal(home(), 400);
  const grant = {
    op: 'callDisplay',
    id: '1'.repeat(32),
    video: false,
    action: 'start',
    muted: true,
  };
  assert.equal(sessions.call(grant)[0], 409);
  sessions.owner({ op: 'display', waitId, action: 'stop' });
  assert.equal(sessions.call(grant)[0], 200);
  assert.equal(home(), 409);
  const { key } = packets[2];
  t.mock.timers.tick(8001);
  assert.equal(sessions.control({ key, action: 'end' }).stage, 'closed');
  assert.equal(sessions.call({ ...grant, action: 'sync' })[0], 410);
  assert.deepEqual(packets.at(-1), { key, stage: 'closed' });
  assert.equal(home(), 200);
  screen.close();
});

test('video controls cannot enable a microphone or restore video after switching to audio', () => {
  const offers = [];
  const sessions = require('./visit-display.cjs').visitDisplays((packet) =>
    offers.push(packet),
  );
  const id = randomBytes(16).toString('hex');
  const update = (video, muted, action = 'sync') =>
    sessions.call({ op: 'callDisplay', id, action, video, muted });
  assert.equal(update(true, false, 'start')[0], 200);
  const [{ key, stage }] = offers;
  assert.equal(stage, 'liveVideo');
  const remote = (action) => sessions.control({ key, action })?.stage;
  assert.equal(remote('mute'), 'mutingVideo');
  assert.equal(update(true, false)[1].state, 'mute');
  assert.equal(update(true, true)[1].state, 'linked');
  assert.equal(remote('poll'), 'mutedVideo');
  assert.equal(remote('audio'), 'switching');
  assert.equal(update(true, true)[1].state, 'audio');
  assert.equal(remote('poll'), 'switching');
  assert.equal(update(false, true)[1].state, 'linked');
  assert.equal(remote('poll'), 'muted');
  assert.equal(remote('audio'), 'muted');
  assert.equal(update(true, true)[0], 409);
  assert.equal(remote('poll'), 'closed');
});

test('one Home call request needs a fresh private approval for that exact choice', () => {
  const { visitDisplays } = require('./visit-display.cjs');
  const offers = [];
  const sessions = visitDisplays((packet) => offers.push(packet));
  const id = randomBytes(16).toString('hex');
  const request = { op: 'callRequest', id, action: 'start' };
  const owner = (action) => sessions.call({ ...request, action });
  const live = {
    op: 'callDisplay',
    id,
    action: 'start',
    video: true,
    muted: false,
  };
  assert.equal(visitDisplays().call(request)[0], 403);
  assert.equal(sessions.call({ ...request, contact: 'private' })[0], 400);
  assert.equal(owner('start')[0], 200);
  const [{ key }] = offers;
  const press = (action) => sessions.control({ key, action })?.stage;
  assert.deepEqual(offers, [{ key, stage: 'chooseCall', offer: true }]);
  assert.equal(owner('confirmAudio')[0], 409);
  assert.equal(sessions.call(live)[0], 409);
  assert.equal(sessions.call({ ...live, action: 'sync' })[0], 410);
  assert.equal(sessions.viewer('requestVideo', 'Display ' + key), undefined);
  assert.equal(press('confirmVideo'), undefined);
  assert.equal(press('requestAudio'), 'reviewAudio');
  assert.equal(press('poll'), 'reviewAudio');
  assert.deepEqual(owner('sync'), [200, { state: 'requestAudio' }]);
  assert.equal(owner('confirmVideo')[0], 409);
  assert.equal(
    sessions.call({ ...request, id: key, action: 'confirmAudio' })[0],
    410,
  );
  assert.deepEqual(owner('confirmAudio'), [200, { state: 'confirmed' }]);
  assert.equal(owner('confirmAudio')[0], 410);
  assert.equal(press('poll'), 'closed');
  assert.deepEqual(offers.at(-1), { key, stage: 'closed' });

  const fresh = { ...request, id: '5'.repeat(32) };
  assert.equal(sessions.call(fresh)[0], 200);
  const second = offers.at(-1).key;
  assert.notEqual(second, key);
  assert.equal(press('requestAudio'), 'closed');
  assert.equal(
    sessions.control({ key: second, action: 'requestVideo' }).stage,
    'reviewVideo',
  );
  assert.equal(
    sessions.control({ key: second, action: 'leave' }).stage,
    'closed',
  );
  assert.equal(sessions.call({ ...fresh, action: 'confirmVideo' })[0], 410);
  assert.equal(sessions.call(live)[0], 200);
  assert.equal(owner('stop')[0], 410);
  assert.equal(
    sessions.control({ key: offers.at(-1).key, action: 'requestAudio' }).stage,
    'closed',
  );
});

test('a stale request, a second choice or a lost screen cannot start a call', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const offers = [];
  const sessions = require('./visit-display.cjs').visitDisplays((p) =>
    offers.push(p),
  );
  for (const failure of ['expiry', 'remote', 'owner', 'repeat', 'cancel']) {
    const id = randomBytes(16).toString('hex');
    const owner = (action) => sessions.call({ op: 'callRequest', id, action });
    assert.equal(owner('start')[0], 200);
    const key = offers.at(-1).key;
    const remote = (action) => sessions.control({ key, action }).stage;
    assert.equal(remote('requestVideo'), 'reviewVideo');
    if (failure === 'repeat') assert.equal(remote('requestAudio'), 'closed');
    else if (failure === 'cancel') assert.equal(owner('stop')[0], 200);
    else {
      const count = failure === 'expiry' ? 14 : 1;
      for (let i = 0; i < count; i++) {
        t.mock.timers.tick(4000);
        if (failure !== 'owner') assert.equal(owner('sync')[0], 200);
        if (failure !== 'remote') assert.equal(remote('poll'), 'reviewVideo');
      }
      t.mock.timers.tick(4000);
    }
    assert.equal(owner('confirmVideo')[0], 410);
    assert.equal(remote('poll'), 'closed');
  }
});

test('incoming call controls only offer the permitted answers for this invitation', () => {
  const offers = [];
  const sessions = require('./visit-display.cjs').visitDisplays((p) =>
    offers.push(p),
  );
  for (const incoming of [
    'incomingAudio',
    'incomingVideo',
    'incomingBoth',
    'start',
  ]) {
    for (const action of ['requestAudio', 'requestVideo', 'declineCall']) {
      const id = randomBytes(16).toString('hex');
      const owner = (action) =>
        sessions.call({ op: 'callRequest', id, action });
      assert.equal(owner(incoming)[0], 200);
      const { key, stage } = offers.at(-1);
      assert.equal(stage, incoming === 'start' ? 'chooseCall' : incoming);
      const response = sessions.control({ key, action });
      if (
        (action === 'requestAudio' && incoming === 'incomingVideo') ||
        (action === 'requestVideo' && incoming === 'incomingAudio') ||
        (action === 'declineCall' && incoming === 'start')
      ) {
        assert.equal(response.stage, 'closed');
      } else if (action === 'declineCall') {
        assert.equal(response.stage, 'decliningCall');
        assert.deepEqual(owner('sync'), [200, { state: 'declined' }]);
      } else {
        const kind = action.slice(7);
        assert.equal(response.stage, 'review' + kind);
        assert.deepEqual(owner('sync'), [200, { state: action }]);
        assert.deepEqual(owner('confirm' + kind), [
          200,
          { state: 'confirmed' },
        ]);
      }
      assert.equal(owner('sync')[0], 410);
      assert.equal(sessions.control({ key, action: 'poll' }).stage, 'closed');
    }
  }
});
