import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { TokenVerifier } from 'livekit-server-sdk';
import { FamilyRoom, direct } from './coordinator.mjs';

const ids = ['Birch', 'Willow', 'Fern'];
const hosts = ids.slice(0, 2);
function fixture(t, options) {
  const room = new FamilyRoom(
    hosts.map((id) => ({
      id,
      online: true,
      willing: true,
      uploadMbps: 100,
      load: 0.2,
      links: Object.fromEntries(
        ids.map((key) => [
          key,
          { rttMs: id === 'Birch' ? 20 : 65, loss: 0.001 },
        ]),
      ),
      apiKey: randomUUID(),
      secret: randomUUID(),
      url: 'ws://127.0.0.1',
    })),
    options,
  );
  t.after(() => room.close());
  const inbox = new Map(ids.map((id) => [id, []]));
  function join(id, extra = {}) {
    return room.join({
      id,
      video: id !== 'Willow',
      owner: id === 'Birch',
      allowed: hosts,
      allowDirect: false,
      send: (message) => inbox.get(id).push(message),
      ...extra,
    });
  }
  const last = (id, type) => inbox.get(id).findLast((m) => m.type === type);
  const ready = (id, epoch) => room.receive(id, { type: 'ready', epoch });
  const move = (host, id = 'Birch') => room.receive(id, { type: 'move', host });
  async function prepared() {
    const epoch = room.pending?.epoch;
    assert.ok(epoch);
    await until(() =>
      room.roster().every(({ id }) => last(id, 'prepare')?.epoch === epoch),
    );
    return epoch;
  }
  async function commit() {
    const epoch = await prepared();
    for (const { id } of room.roster()) ready(id, epoch);
    assert.equal(room.current?.epoch, epoch);
    return epoch;
  }
  async function grant(id) {
    const message = last(id, 'prepare');
    const host = room.hosts.find((h) => h.id === message.host);
    const claims = await new TokenVerifier(host.apiKey, host.secret).verify(
      message.token,
    );
    assert.equal(claims.sub, id);
    assert.equal(claims.video.roomJoin, true);
    assert.equal(claims.video.canPublishData, false);
    assert.ok(!claims.video.roomAdmin);
    return claims.video;
  }
  return { room, join, last, ready, move, prepared, commit, grant };
}

async function until(condition) {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (condition()) return;
    await delay(5);
  }
  assert.fail('Timed out waiting for a room message');
}

test('a conflicting invitation cannot replace a live pair or obtain a ticket', async (t) => {
  const { room, join, commit, last, grant, move } = fixture(t);
  assert.ok(join('Birch', { allowed: ['Birch'] }));
  assert.ok(join('Willow'));
  const epoch = await commit();
  assert.equal(join('Willow', { owner: true }), false);
  assert.equal(join('Fern', { allowed: ['Willow'] }), false);
  move('Willow');
  assert.equal(last('Birch', 'notice')?.type, 'notice');
  assert.ok(!last('Fern', 'prepare'));
  assert.ok(!room.pending);
  assert.equal(room.current.epoch, epoch);
  assert.deepEqual((await grant('Willow')).canPublishSources, ['microphone']);
  assert.deepEqual((await grant('Birch')).canPublishSources, [
    'microphone',
    'camera',
  ]);
});

test('commit needs all three members of the same offer including the late arrival', async (t) => {
  const { room, join, commit, prepared, ready, last } = fixture(t);
  join('Birch');
  join('Willow');
  const previous = await commit();
  assert.ok(join('Fern'));
  // A guessed epoch cannot commit before the server finishes the offer.
  const guessed = room.pending.epoch;
  for (const id of ids) ready(id, guessed);
  assert.equal(room.current.epoch, previous);
  const epoch = await prepared();
  for (const id of ['Fern', 'Fern', 'Willow', 'stranger']) ready(id, epoch);
  ready('Birch', previous);
  assert.equal(room.current.epoch, previous);
  assert.ok(!last('Fern', 'commit'));
  ready('Birch', epoch);
  assert.ok(!room.pending);
  for (const id of ids) assert.equal(last(id, 'commit')?.epoch, epoch);
});

test('only the owner can move the call and an offline host cannot be selected', async (t) => {
  const { room, join, commit, move, last } = fixture(t);
  for (const id of ids) join(id);
  await commit();
  move('Willow', 'Fern');
  move('Willow', 'stranger');
  move('untrusted');
  assert.ok(!room.pending);
  move('Willow');
  await commit();
  assert.equal(room.current.host, 'Willow');
  room.offline('Willow');
  assert.equal(last('Fern', 'lost')?.host, 'Willow');
  assert.ok(!room.current);
  await commit();
  assert.equal(room.current.host, 'Birch');
  move('Willow');
  assert.ok(!room.pending);
  room.offline('Birch');
  assert.ok(!room.pending && !room.current);
  assert.equal(last('Fern', 'notice')?.type, 'notice');
});

test('a move timeout leaves the healthy call in place and discards late replies', async (t) => {
  const { room, join, commit, move, prepared, ready, last } = fixture(t, {
    timeout: 200,
  });
  for (const id of ids) join(id);
  const original = await commit();
  move('Willow');
  const stalled = await prepared();
  ready('Fern', stalled);
  await until(() => last('Fern', 'abort')?.epoch === stalled);
  assert.equal(room.current?.epoch, original);
  move('Willow');
  const retry = await prepared();
  for (const id of ids) ready(id, stalled);
  room.receive('Birch', { type: 'failed', epoch: stalled });
  assert.equal(room.current?.epoch, original);
  assert.equal(room.pending?.epoch, retry);
  await commit();
  assert.equal(room.current.host, 'Willow');
});

test('failed admission clears an incomplete group and leaving issues a new room grant', async (t) => {
  const { room, join, commit, prepared, grant, last } = fixture(t);
  join('Birch');
  join('Willow');
  await commit();
  join('Fern');
  room.receive('Fern', { type: 'failed', epoch: await prepared() });
  const retry = await prepared();
  assert.equal(room.pending.host, 'Willow');
  room.receive('Fern', { type: 'failed', epoch: retry });
  assert.ok(!room.current && !room.pending);
  for (const id of ids) assert.ok(last(id, 'clear'));
  room.receive('Birch', { type: 'move', host: 'Auto' });
  const before = await commit();
  const original = (await grant('Fern')).room;
  room.leave('Fern');
  assert.ok(!room.current);
  await commit();
  assert.equal(last('Fern', 'prepare').epoch, before);
  const next = (await grant('Birch')).room;
  assert.ok(next && next !== original);
  assert.equal((await grant('Willow')).room, next);
  assert.deepEqual(
    room.roster().map((m) => m.id),
    ['Birch', 'Willow'],
  );
});

test('direct signalling requires consent and is scoped to the pending offer and recipient', async (t) => {
  const { room, join, prepared, commit, move, last } = fixture(t);
  for (const id of ids) join(id, { video: false, allowDirect: true });
  const epoch = await prepared();
  assert.equal(last('Willow', 'prepare').host, direct);
  assert.ok(!last('Willow', 'prepare').token);
  const signal = {
    type: 'signal',
    epoch,
    to: 'Fern',
    from: 'Willow',
    sdp: { type: 'offer', sdp: 'synthetic' },
  };
  room.receive('stranger', signal);
  room.receive('Birch', { ...signal, epoch: epoch - 1 });
  assert.ok(!last('Fern', 'signal'));
  room.receive('Birch', signal);
  assert.equal(last('Fern', 'signal')?.from, 'Birch');
  assert.ok(!last('Willow', 'signal'));
  await commit();
  room.leave('Fern');
  await commit();
  assert.ok(join('Fern', { allowDirect: false }));
  await commit();
  move(direct);
  assert.ok(!room.pending);
  assert.equal(room.current.host, 'Birch');
});

test('Auto moves a direct pair to forwarding and returns to direct if both hosts fail', async (t) => {
  const { room, join, commit, prepared, ready, last } = fixture(t);
  join('Birch', { allowDirect: true });
  join('Willow', { allowDirect: true });
  await commit();
  assert.equal(room.current.host, direct);
  join('Fern', { allowDirect: true });
  await commit();
  assert.equal(room.current.host, 'Birch');
  room.offline('Birch');
  const interrupted = await prepared();
  assert.equal(last('Willow', 'prepare').host, 'Willow');
  ready('Willow', interrupted);
  room.offline('Willow');
  assert.equal(last('Willow', 'abort')?.epoch, interrupted);
  await commit();
  assert.equal(room.current.host, direct);
  assert.ok(!last('Willow', 'prepare').token);
});
