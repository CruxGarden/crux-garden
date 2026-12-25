const assert = require('node:assert/strict');
const { join } = require('node:path');
const { test } = require('node:test');
const { setImmediate: nextTurn } = require('node:timers/promises');
const { runInNewContext } = require('node:vm');
const { buildSync } = require('esbuild');

// Resolve the dynamic room import to the in-memory connection below.
const script = buildSync({
  entryPoints: [join(__dirname, '../../apps/home-web/src/serviceReview.ts')],
  bundle: true,
  external: ['./roomCheck'],
  supported: { 'dynamic-import': false },
  globalName: 'review',
  write: false,
}).outputFiles[0].text;

const id = '12345678-1234-4321-8321-123456789abc';
const url = 'wss://room.example.invalid';

async function group(t, host = 1, lastStatus = { url, canHost: true }) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const calls = [];
  const connected = new Set();
  const start = Promise.withResolvers();
  const verify = Promise.withResolvers();
  const ServiceReview = runInNewContext(script + '\nreview.ServiceReview', {
    AbortController,
    AbortSignal,
    Date,
    crypto,
    setTimeout,
    require(path) {
      assert.equal(path, './roomCheck');
      return {
        async joinCheck(_url, { identity }, signal) {
          assert.ok(!signal.aborted);
          connected.add(identity);
          return () => assert.ok(connected.delete(identity));
        },
      };
    },
    window: { setTimeout, clearTimeout },
    async fetch(path, { headers, method, body, signal }) {
      const seat = Number(headers.Authorization.slice('Bearer '.length));
      const input = JSON.parse(body);
      if (input.op === 'status') {
        // Give every seat host capability to test the volunteer restriction.
        const status = seat === 2 ? await lastStatus : { url, canHost: true };
        return Response.json(status);
      }
      calls.push({ seat, path, method, input, signal });
      if (input.op === 'start') return start.promise;
      if (input.op === 'verify') return verify.promise;
      return Response.json({ stopped: true });
    },
  });
  const queue = [];
  const homes = [0, 1, 2].map(
    (from) =>
      new ServiceReview(
        id,
        from,
        3,
        host,
        (to, frame) => {
          assert.ok(from !== to && (!from || !to));
          queue.push({ from, to, frame: JSON.parse(JSON.stringify(frame)) });
        },
        () => true,
      ),
  );
  t.after(() => homes.forEach((home) => home.close()));
  function flush(drop = () => false) {
    for (let n = 0; queue.length; n++) {
      assert.ok(n < 30, 'Room review did not settle');
      const { from, to, frame } = queue.shift();
      assert.deepEqual(frame.slice(0, 2), [id, 'host-service']);
      if (drop(from, to, frame)) continue;
      homes[to].receive(from, frame[2], frame[3]);
    }
  }
  const attached = homes.map((home, seat) => home.attach(String(seat)));
  await Promise.all(attached.slice(0, 2));
  const phases = () => homes.map((home) => home.snapshot().phase);
  return {
    homes,
    flush,
    phases,
    queue,
    calls,
    start,
    verify,
    connected,
    last: attached[2],
  };
}

test('only the selected volunteer can propose a room check', async (t) => {
  const { homes, queue, phases, calls, last } = await group(t);
  await last;
  homes[0].ask();
  homes[2].ask();
  homes[0].receive(2, 'ask', url);
  homes[1].receive(0, 'ask', url);
  assert.deepEqual(phases(), ['idle', 'idle', 'idle']);
  assert.deepEqual(queue, []);
  assert.deepEqual(calls, []);
});

test('refusal closes every prompt and a late launch cannot reopen it', async (t) => {
  const { homes, flush, phases, calls, last } = await group(t);
  await last;
  homes[1].ask();
  flush();
  assert.deepEqual(phases(), ['asking', 'asking', 'asking']);
  homes[1].receive(0, 'run', null);
  homes[0].answer(true);
  homes[1].answer(true);
  homes[2].answer(false);
  flush();
  homes[2].answer(true);
  homes[1].receive(0, 'run', null);
  homes[1].ask();
  flush();
  assert.deepEqual(phases(), ['declined', 'declined', 'declined']);
  assert.deepEqual(calls, []);
});

test('a late local address mismatch fails the check for everyone', async (t) => {
  const status = Promise.withResolvers();
  const { homes, flush, phases, calls, last } = await group(
    t,
    1,
    status.promise,
  );
  homes[1].ask();
  flush();
  homes.forEach((home) => home.answer(true));
  flush();
  assert.deepEqual(phases(), ['waiting', 'waiting', 'idle']);
  status.resolve({ url: 'wss://other.example.invalid', canHost: true });
  await last;
  flush();
  assert.deepEqual(phases(), ['failed', 'failed', 'failed']);
  assert.deepEqual(calls, []);
});

for (const host of [0, 1]) {
  test(`duplicate approvals cannot start early or repeat the launch on seat ${host}`, async (t) => {
    const { homes, flush, phases, queue, calls, last } = await group(t, host);
    await last;
    homes[host].ask();
    flush();
    homes[0].answer(true);
    homes[1].answer(true);
    queue.push(structuredClone(queue[0]));
    flush();
    assert.deepEqual(phases(), ['waiting', 'waiting', 'asking']);
    assert.deepEqual(calls, []);
    homes[2].answer(true);
    flush();
    homes[0].receive(2, 'allow', null);
    homes[1].receive(0, 'run', null);
    flush();
    assert.deepEqual(phases(), ['joining', 'joining', 'joining']);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].seat, host);
    assert.equal(calls[0].path, '/api/visit-service');
    assert.equal(calls[0].method, 'POST');
    assert.deepEqual(calls[0].input, {
      op: 'start',
      approved: true,
      size: 3,
      id,
    });
  });
}

test('closing during startup stops once and discards a late response', async (t) => {
  const { homes, flush, queue, calls, start, last } = await group(t);
  await last;
  homes[1].ask();
  flush();
  homes.forEach((home) => home.answer(true));
  flush();
  assert.equal(calls[0].signal.aborted, false);
  homes[1].close();
  homes[1].close();
  assert.equal(calls[0].signal.aborted, true);
  assert.equal(calls[1].signal.aborted, false);
  assert.deepEqual(calls[1].input, { op: 'stop', id });
  const tickets = homes.map((_, seat) => ({
    identity: id.slice(0, -1) + seat,
    token: 'synthetic.ticket.' + seat,
  }));
  start.resolve(Response.json({ room: id, sid: 'RM_test', tickets }));
  await nextTurn();
  assert.deepEqual(queue, []);
  assert.deepEqual(
    calls.map(({ seat, input }) => [seat, input.op]),
    [
      [1, 'start'],
      [1, 'stop'],
    ],
  );
});

test('the volunteer ignores a replacement and never forwards its own ticket', async (t) => {
  const { homes, flush, queue, calls, start, last } = await group(t);
  await last;
  homes[1].ask();
  flush();
  homes.forEach((home) => home.answer(true));
  flush();
  const tickets = homes.map((_, seat) => ({
    identity: id.slice(0, -1) + seat,
    token: 'synthetic.ticket.' + seat,
  }));
  homes[1].receive(0, 'join', { room: id, sid: 'RM_other', ...tickets[0] });
  await nextTurn();
  assert.equal(calls.length, 1);
  start.resolve(Response.json({ room: id, sid: 'RM_test', tickets }));
  await nextTurn();
  const sent = queue.find(({ frame }) => frame[2] === 'tickets');
  assert.deepEqual(sent.frame[3].tickets, [tickets[0], null, tickets[2]]);
  assert.ok(!JSON.stringify(queue).includes(tickets[1].token));
});

async function joined(t, host = 1) {
  const state = await group(t, host);
  const { homes, last, flush, calls, phases, start, connected } = state;
  await last;
  homes[host].ask();
  flush();
  homes.forEach((home) => home.answer(true));
  flush();
  const tickets = homes.map((_, seat) => ({
    identity: id.slice(0, -1) + seat,
    token: 'synthetic.ticket.' + seat,
  }));
  start.resolve(Response.json({ room: id, sid: 'RM_test', tickets }));
  for (let i = 0; i < 3; i++) {
    await nextTurn();
    flush();
  }
  assert.deepEqual(phases(), ['joined', 'joined', 'joined']);
  assert.equal(connected.size, 3);
  assert.deepEqual(
    calls.map((c) => c.input.op),
    ['start', 'verify'],
  );
  return state;
}

for (const [from, to] of [
  [0, 1],
  [1, 0],
  [0, 2],
  [2, 0],
]) {
  test(`stalled chat from ${from} to ${to} closes an otherwise live room`, async (t) => {
    const { flush, phases, connected, calls, verify, queue } = await joined(t);
    for (let n = 0; n < 5; n++) {
      t.mock.timers.tick(1000);
      flush((a, b) => a === from && b === to);
    }
    assert.deepEqual(phases(), ['failed', 'failed', 'failed']);
    assert.equal(connected.size, 0);
    assert.equal(calls[1].signal.aborted, true);
    assert.deepEqual(
      calls.map((c) => c.input.op),
      ['start', 'verify', 'stop'],
    );
    verify.resolve(Response.json({ passed: true }));
    await nextTurn();
    t.mock.timers.tick(30000);
    assert.deepEqual(queue, []);
  });
}

test('no probes before the last approval or launch without every round trip', async (t) => {
  const { homes, flush, last, calls, phases, queue } = await group(t);
  await last;
  homes[1].ask();
  flush();
  homes[0].answer(true);
  homes[1].answer(true);
  flush();
  homes[1].receive(0, 'ping', id);
  t.mock.timers.tick(6000);
  assert.deepEqual(queue, []);
  homes[2].answer(true);
  let missing;
  flush((from, to, frame) => {
    if (from === 2 && to === 0 && frame[2] === 'pong') {
      missing = frame[3];
      return true;
    }
    return false;
  });
  assert.ok(missing);
  homes[0].receive(1, 'pong', missing);
  flush();
  assert.deepEqual(calls, []);
  // Simulate resuming with queued messages ahead of a suspended timer.
  t.mock.timers.setTime(Date.now() + 5000);
  homes[0].receive(2, 'pong', missing);
  flush();
  assert.deepEqual(phases(), ['failed', 'failed', 'failed']);
  assert.deepEqual(calls, []);
});

test('replayed responses cannot renew missing chat control', async (t) => {
  const { homes, flush, calls, phases, connected } = await joined(t, 0);
  t.mock.timers.tick(1000);
  let previous;
  flush((from, to, frame) => {
    if (from === 1 && to === 0 && frame[2] === 'pong') previous = frame[3];
  });
  assert.ok(previous);
  for (let i = 0; i < 5; i++) {
    t.mock.timers.tick(1000);
    flush((from, to, frame) => from === 1 && to === 0 && frame[2] === 'pong');
    homes[0].receive(1, 'pong', previous);
    flush();
  }
  assert.deepEqual(phases(), ['failed', 'failed', 'failed']);
  assert.equal(connected.size, 0);
  assert.deepEqual(
    calls.map((c) => c.input.op),
    ['start', 'verify', 'stop'],
  );
});

test('healthy links can outlast a heartbeat timeout, finish and fall silent', async (t) => {
  const { flush, calls, phases, connected, verify, queue } = await joined(t);
  for (let i = 0; i < 9; i++) {
    t.mock.timers.tick(1000);
    flush();
  }
  assert.equal(connected.size, 3);
  verify.resolve(Response.json({ passed: true }));
  await nextTurn();
  flush();
  await nextTurn();
  flush();
  assert.deepEqual(phases(), ['passed', 'passed', 'passed']);
  assert.equal(connected.size, 0);
  t.mock.timers.tick(30000);
  assert.deepEqual(queue, []);
  assert.deepEqual(
    calls.map((c) => c.input.op),
    ['start', 'verify', 'stop'],
  );
});

test('a guest cannot use earlier consent after the same address is set up again', async (t) => {
  const setup = { url, canHost: false, revision: crypto.randomUUID() };
  const { homes, last, flush, start, connected, phases, calls } = await group(
    t,
    1,
    setup,
  );
  await last;
  homes[1].ask();
  flush();
  homes.forEach((home) => home.answer(true));
  flush();
  setup.revision = crypto.randomUUID();
  const tickets = homes.map((_, seat) => ({
    identity: id.slice(0, -1) + seat,
    token: 'synthetic.ticket.' + seat,
  }));
  start.resolve(Response.json({ room: id, sid: 'RM_test', tickets }));
  await nextTurn();
  flush();
  await nextTurn();
  assert.ok(!connected.has(tickets[2].identity));
  flush();
  await nextTurn();
  flush();
  assert.deepEqual(phases(), ['failed', 'failed', 'failed']);
  assert.equal(connected.size, 0);
  assert.deepEqual(
    calls.map(({ input }) => input.op),
    ['start', 'stop'],
  );
});

const moveScript = buildSync({
  entryPoints: [join(__dirname, '../../apps/home-web/src/serviceMove.ts')],
  bundle: true,
  globalName: 'switches',
  write: false,
}).outputFiles[0].text;

function switching(t, routeCurrent = true, video = false) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const document = new EventTarget();
  const ServiceMove = runInNewContext(moveScript + '\nswitches.ServiceMove', {
    Date,
    document,
    window: { setTimeout, clearTimeout },
    MediaStream: class {
      constructor(tracks) {
        this.tracks = tracks;
      }
      addTrack(track) {
        this.tracks.push(track);
      }
      getTracks() {
        return this.tracks;
      }
    },
  });
  const events = [];
  const copy = {
    readyState: 'live',
    enabled: true,
    stop() {
      this.readyState = 'ended';
    },
  };
  let current = true;
  let room;
  const picture = { ...copy };
  const camera = { readyState: 'live', enabled: true, clone: () => picture };
  const move = new ServiceMove(id, {
    video,
    camera,
    allowed: (i) => i !== 1,
    seat: 2,
    size: 3,
    route: {
      url,
      host: 1,
      current: async () => routeCurrent,
      connect(roomId, media) {
        assert.equal(roomId, id);
        assert.deepEqual([...media.video], [false, false, video]);
        assert.deepEqual([...media.stream.getTracks()], video ? [copy, picture] : [copy]);
        if (video) assert.equal(picture.enabled, false);
        assert.equal(copy.enabled, false);
        room = media;
        events.push('joined');
        return { close: () => events.push('closed'), live: () => true };
      },
    },
    microphone: { readyState: 'live', clone: () => copy },
    send: (to, action) => {
      assert.equal(to, 0);
      events.push(action);
    },
    current: () => current,
    show: () => {},
    cancel: () => events.push('cancelled'),
    end: () => {
      move.close();
      events.push('ended');
    },
    commit: () => events.push('commit'),
  });
  move.start();
  return {
    move,
    events,
    document,
    camera,
    picture,
    copy,
    expire: () => {
      current = false;
    },
    arrive: () => {
      room.remote(0, {});
      room.remote(1, {});
      room.arrived();
    },
  };
}

test('a room check, early start and delayed approval cannot authorize moving sound', async (t) => {
  const pending = Promise.withResolvers();
  const { move, events, expire } = switching(t, pending.promise);
  move.receive(0, 'begin');
  const vote = move.approve();
  move.receive(0, 'begin');
  assert.deepEqual(events, []);
  expire();
  pending.resolve(true);
  await vote;
  move.receive(0, 'begin');
  assert.deepEqual(events, ['stop', 'cancelled']);
});

test('hiding a second room before the switch closes the silent copy', async (t) => {
  const { move, events, copy, document, arrive } = switching(t);
  await move.approve();
  move.receive(0, 'begin');
  move.receive(0, 'arm');
  arrive();
  move.receive(0, 'commit');
  assert.deepEqual(events, ['yes', 'joined', 'ready']);
  document.hidden = true;
  document.dispatchEvent(new Event('visibilitychange'));
  move.receive(0, 'arm');
  move.receive(0, 'commit');
  assert.deepEqual(events, [
    'yes',
    'joined',
    'ready',
    'stop',
    'closed',
    'cancelled',
  ]);
  assert.equal(copy.readyState, 'ended');
  assert.equal(copy.enabled, false);
});

test('lost confirmation ends an armed service change without enabling the microphone', async (t) => {
  const { move, events, copy, arrive } = switching(t);
  await move.approve();
  move.receive(0, 'begin');
  arrive();
  move.receive(0, 'arm');
  t.mock.timers.tick(5000);
  move.receive(0, 'commit');
  assert.deepEqual(events, [
    'yes',
    'joined',
    'ready',
    'armed',
    'closed',
    'ended',
  ]);
  assert.equal(copy.readyState, 'ended');
  assert.equal(copy.enabled, false);
});

test('a second host cannot add video to a local audio vote', async (t) => {
  const { move, events } = switching(t, true, true);
  await move.approve(false);
  move.receive(0, [false, false, true]);
  assert.deepEqual(events, ['yes', 'stop', 'cancelled']);
});

test('the second room cannot promote a microphone-only peer', async (t) => {
  const { move, events } = switching(t, true, true);
  await move.approve(true);
  move.receive(0, [false, true, true]);
  assert.deepEqual(events, ['yes-camera', 'stop', 'cancelled']);
});

test('an audio check cannot move an active camera', async (t) => {
  const { move, events } = switching(t);
  await move.approve(true);
  assert.deepEqual(events, ['stop', 'cancelled']);
});

test('camera withdrawal before final confirmation stops both copies', async (t) => {
  const { move, events, copy, camera, picture, arrive } = switching(t, true, true);
  await move.approve(true);
  move.receive(0, [false, false, true]);
  arrive();
  move.receive(0, 'arm');
  camera.readyState = 'ended';
  move.receive(0, 'commit');
  assert.deepEqual(events, ['yes-camera', 'joined', 'ready', 'armed', 'closed', 'ended']);
  for (const track of [copy, picture]) {
    assert.equal(track.enabled, false);
    assert.equal(track.readyState, 'ended');
  }
});
