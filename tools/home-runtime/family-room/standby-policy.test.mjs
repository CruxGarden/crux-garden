import test from 'node:test';
import { EventEmitter, once } from 'node:events';
import { createServer } from 'node:net';
import assert from 'node:assert/strict';
import { Standby } from './standby.mjs';

async function fixture(t) {
  const backup = new Standby();
  const primary = createServer();
  primary.listen(0, '127.0.0.1');
  await once(primary, 'listening');
  const port = primary.address().port;
  const channel = new EventEmitter();
  t.after(() => {
    backup.close();
    primary.close();
  });
  const claim = backup.follow(channel, port);
  function drop() {
    channel.emit('disconnect');
    return claim;
  }
  function release() {
    primary.close();
    return drop();
  }
  const roster = [
    { id: 'Rowan', ticket: 'one' },
    { id: 'Fern', ticket: 'two' },
  ];
  const granted = [];
  function present(id, ticket) {
    const socket = Object.assign(new EventEmitter(), {
      OPEN: 1,
      readyState: 1,
      close() {
        this.readyState = 3;
      },
    });
    const ok = backup.present({ id, ticket }, socket, ({ id }, epoch) =>
      granted.push([id, epoch]),
    );
    return { socket, ok };
  }
  backup.checkpoint({ roster, epoch: 3 });
  return { backup, roster, granted, present, release, drop, port, channel };
}

test('only exclusive control and all current, distinct tickets can open the backup once', async (t) => {
  const { backup, roster, granted, present, release } = await fixture(t);
  assert.equal(present('Rowan', 'one').ok, false);
  backup.checkpoint({
    epoch: 4,
    roster: [{ ...roster[0], ticket: 'new' }, roster[1]],
  });
  await release();
  assert.equal(present('Rowan', 'one').ok, false);
  assert.equal(present('Ash', 'two').ok, false);
  assert.equal(present('Fern', 'two').ok, true);
  assert.equal(present('Fern', 'two').ok, false);
  assert.deepEqual(granted, []);
  assert.equal(present('Rowan', 'new').ok, true);
  assert.deepEqual(granted, [
    ['Rowan', 4],
    ['Fern', 4],
  ]);
  assert.equal(present('Rowan', 'new').ok, false);
});

test('a missing participant times out the whole transfer', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { granted, present, release } = await fixture(t);
  await release();
  const { socket } = present('Fern', 'two');
  t.mock.timers.tick(5001);
  assert.equal(socket.readyState, 3);
  assert.equal(present('Rowan', 'one').ok, false);
  assert.deepEqual(granted, []);
});

test('a withdrawn roster cannot be revived after exit', async (t) => {
  const { backup, roster, present, release } = await fixture(t);
  backup.checkpoint(null);
  await release();
  backup.checkpoint({ epoch: 3, roster });
  assert.equal(present('Fern', 'two').ok, false);
});

test('a checkpoint in flight cannot reauthorize a forgotten Home', async (t) => {
  const { backup, roster, present, release } = await fixture(t);
  backup.revoke('Fern');
  backup.checkpoint({ epoch: 4, roster });
  await release();
  assert.equal(present('Rowan', 'one').ok, false);
  assert.equal(present('Fern', 'two').ok, false);
});

test('losing the checkpoint channel while the primary still owns its port cannot start a competing room', async (t) => {
  const { backup, drop, present, granted, release } = await fixture(t);
  assert.equal(await drop(), false);
  assert.equal(present('Rowan', 'one').ok, false);
  assert.equal(present('Fern', 'two').ok, false);
  // A delayed port release cannot retroactively authorize this transfer.
  assert.equal(await release(), false);
  assert.equal(backup.pinFor('Rowan'), undefined);
  assert.deepEqual(granted, []);
});

test('the standby keeps exclusive ownership after consuming every ticket', async (t) => {
  const { present, release, port } = await fixture(t);
  assert.equal(await release(), true);
  assert.equal(present('Rowan', 'one').ok, true);
  assert.equal(present('Fern', 'two').ok, true);
  const competing = createServer();
  t.after(() => competing.close());
  competing.listen(port, '127.0.0.1');
  await assert.rejects(once(competing, 'listening'), { code: 'EADDRINUSE' });
});

test('a queued checkpoint after channel loss cannot revive a withdrawn roster', async (t) => {
  const { backup, roster, release, channel } = await fixture(t);
  backup.checkpoint(null);
  const result = release();
  channel.emit('message', { snapshot: { epoch: 4, roster } });
  assert.equal(await result, false);
});

test('two standby listeners competing for the same port cannot both take over', async (t) => {
  const { channel, port, roster, release } = await fixture(t);
  const other = new Standby();
  t.after(() => other.close());
  const second = other.follow(channel, port);
  channel.emit('message', { snapshot: { epoch: 4, roster } });
  assert.equal(
    (await Promise.all([release(), second])).filter(Boolean).length,
    1,
  );
});

test('a late last ticket after sleep cannot authorize a transfer before the timeout runs', async (t) => {
  const { release, present, granted } = await fixture(t);
  await release();
  const { socket } = present('Rowan', 'one');
  const now = Date.now();
  const clock = t.mock.method(Date, 'now', () => now + 5001);
  assert.equal(present('Fern', 'two').ok, false);
  clock.mock.restore();
  assert.equal(present('Fern', 'two').ok, false);
  assert.equal(socket.readyState, 3);
  assert.deepEqual(granted, []);
});

test('a failed checkpoint channel cannot authorize takeover even after port release', async (t) => {
  const { channel, release, present } = await fixture(t);
  channel.emit('error', Error('Interrupted checkpoint'));
  assert.equal(await release(), false);
  assert.equal(present('Rowan', 'one').ok, false);
});
