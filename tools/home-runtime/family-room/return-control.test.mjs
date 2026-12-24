import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { createContact } from './contacts.mjs';
import { returnControl } from './return-control.mjs';

function fixture(t) {
  let now = 0;
  const id = 'Fern';
  const contact = createContact(id);
  const pass = {
    id,
    pin: contact.pin,
    returnPass: randomBytes(32).toString('base64url'),
  };
  const participants = ['Rowan', 'Ash'].map((name) => ({
    id: name,
    ws: { readyState: 1 },
  }));
  const sessions = new Map(participants.map((p) => [p.id, p]));
  const notices = [],
    decisions = [];
  const room = {
    members: new Map(sessions),
    current: { ids: [...sessions.keys()] },
    broadcast: (msg) => notices.push(msg),
  };
  const controller = returnControl(room, sessions, () => now);
  controller.departed(pass);
  const finish = (result) => decisions.push(result);
  t.after(() => controller.cancel(finish));
  function ask(home = contact) {
    const url = 'wss://127.0.0.1/room';
    const nonce = randomBytes(32).toString('base64url');
    const request = { id, returning: pass.returnPass };
    return controller.ask(
      url,
      nonce,
      { ...request, proof: home.prove(url, nonce, request) },
      finish,
    );
  }
  function vote(index, key = notices[0].key) {
    controller.vote(participants[index], { key, allow: true });
  }
  return {
    ask,
    vote,
    decisions,
    notices,
    controller,
    participants,
    room,
    finish,
    advance: (n) => (now += n),
  };
}

test('only the departing Home can ask and every current caller has a distinct vote', (t) => {
  const f = fixture(t);
  assert.equal(f.ask(createContact('Fern')), false);
  assert.equal(f.notices.length, 0);
  assert.equal(f.ask(), true);
  f.vote(0);
  f.vote(0);
  f.vote(1, 'stale');
  assert.equal(f.decisions.length, 0);
  f.vote(1);
  assert.ok(f.controller.valid(f.decisions[0]));
  assert.equal(f.ask(), false);
  f.participants[1].ws = { readyState: 1 };
  assert.equal(f.controller.valid(f.decisions[0]), false);
});

test('the one-minute return window and both thirty-second decisions expire independently', (t) => {
  const expired = fixture(t);
  expired.advance(60000);
  assert.equal(expired.ask(), false);
  const missed = fixture(t);
  assert.equal(missed.ask(), true);
  missed.vote(0);
  missed.advance(30000);
  missed.vote(1);
  assert.deepEqual(missed.decisions, [null]);
  const late = fixture(t);
  assert.equal(late.ask(), true);
  late.vote(0);
  late.vote(1);
  late.advance(30000);
  assert.equal(late.controller.valid(late.decisions[0]), false);
});

test('withdrawal, cancellation, loss of control and route changes each stop a pending return', (t) => {
  for (const interrupt of [
    (f) => f.controller.revoke('Fern'),
    (f) => f.controller.cancel(f.finish),
    (f) => f.controller.changed(),
    (f) => f.controller.changing(),
    (f) => {
      f.room.current = { ...f.room.current };
      f.controller.settled();
    },
    (f) => {
      f.participants[0].ws = null;
    },
  ]) {
    const f = fixture(t);
    assert.equal(f.ask(), true);
    f.vote(0);
    interrupt(f);
    f.vote(1);
    assert.deepEqual(f.decisions, [null]);
    assert.equal(f.notices.at(-1).type, 'returnClosed');
  }
});

test('waiting through a move never extends the return vote deadline', (t) => {
  const f = fixture(t);
  f.room.pending = { host: 'Willow' };
  assert.ok(f.ask());
  f.controller.changing();
  assert.equal(f.notices.length, 0);
  f.advance(29000);
  f.room.pending = null;
  f.controller.settled();
  assert.equal(f.notices[0].type, 'returnRequest');
  f.vote(0);
  f.advance(1000);
  f.vote(1);
  assert.deepEqual(f.decisions, [null]);
  assert.equal(f.notices.at(-1).type, 'returnClosed');
});
