const assert = require('node:assert/strict');
const { join } = require('node:path');
const { test } = require('node:test');
const { setImmediate: nextTurn } = require('node:timers/promises');
const { runInNewContext } = require('node:vm');
const { buildSync } = require('esbuild');

// Stop at ticket issuance. No SDK, sockets or real Home are available here.
const script = buildSync({
  entryPoints: [join(__dirname, '../../apps/home-web/src/serviceReview.ts')],
  bundle: true,
  external: ['./roomCheck'],
  globalName: 'review',
  write: false,
}).outputFiles[0].text;

const id = '12345678-1234-4321-8321-123456789abc';
const url = 'wss://room.example.invalid';

async function group(t, host = 1, lastStatus = { url, canHost: true }) {
  const calls = [];
  const start = Promise.withResolvers();
  const ServiceReview = runInNewContext(script + '\nreview.ServiceReview', {
    AbortController,
    AbortSignal,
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
  function flush() {
    for (let n = 0; queue.length; n++) {
      assert.ok(n < 30, 'Room review did not settle');
      const { from, to, frame } = queue.shift();
      assert.deepEqual(frame.slice(0, 2), [id, 'host-service']);
      homes[to].receive(from, frame[2], frame[3]);
    }
  }
  const attached = homes.map((home, seat) => home.attach(String(seat)));
  await Promise.all(attached.slice(0, 2));
  const phases = () => homes.map((home) => home.snapshot().phase);
  return { homes, flush, phases, queue, calls, start, last: attached[2] };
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
