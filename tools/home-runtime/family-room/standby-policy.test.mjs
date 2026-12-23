import test from 'node:test';
import { EventEmitter } from 'node:events';
import assert from 'node:assert/strict';
import { Standby } from './standby.mjs';

function fixture(t) {
  const backup = new Standby();
  t.after(() => backup.close());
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
  return { backup, roster, granted, present };
}

test('only a confirmed exit and all current, distinct tickets can open the backup once', (t) => {
  const { backup, roster, granted, present } = fixture(t);
  assert.equal(present('Rowan', 'one').ok, false);
  backup.checkpoint({
    epoch: 4,
    roster: [{ ...roster[0], ticket: 'new' }, roster[1]],
  });
  backup.primaryExited();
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

test('a missing participant times out the whole transfer', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { backup, granted, present } = fixture(t);
  backup.primaryExited();
  const { socket } = present('Fern', 'two');
  t.mock.timers.tick(5001);
  assert.equal(socket.readyState, 3);
  assert.equal(present('Rowan', 'one').ok, false);
  assert.deepEqual(granted, []);
});

test('a withdrawn roster cannot be revived after exit', (t) => {
  const { backup, roster, present } = fixture(t);
  backup.checkpoint(null);
  backup.primaryExited();
  backup.checkpoint({ epoch: 3, roster });
  assert.equal(present('Fern', 'two').ok, false);
});

test('a checkpoint in flight cannot reauthorize a forgotten Home', (t) => {
  const { backup, roster, present } = fixture(t);
  backup.revoke('Fern');
  backup.checkpoint({ epoch: 4, roster });
  backup.primaryExited();
  assert.equal(present('Rowan', 'one').ok, false);
  assert.equal(present('Fern', 'two').ok, false);
});
