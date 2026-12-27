import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { createContact } from './contacts.mjs';
import { returnControl } from './return-control.mjs';
import { mediaRoutes } from './routes.mjs';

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

function transferFixture(t) {
  const f = fixture(t);
  const { participants, room, controller, notices } = f;
  room.running = true;
  room.current.epoch = 7;
  participants[0].owner = true;
  for (const seat of participants) {
    seat.approvedBackup = true;
    seat.allowDirect = true;
  }
  const retired = [];
  t.after(() => controller.changed());
  return {
    ...f,
    retired,
    request: (i = 0, epoch = 7) =>
      controller.transfer(participants[i], epoch, () => retired.push(true)),
    answer: (i, key = notices.at(-1).key, allow = true) =>
      controller.vote(participants[i], { type: 'transferVote', key, allow }),
  };
}

test('a named host restriction survives control votes and requires a shared fallback', (t) => {
  const f = transferFixture(t);
  const [a, b] = f.participants;
  assert.equal(mediaRoutes('Hosted'), null);
  assert.equal(mediaRoutes('Auto', 'other'), null);
  assert.equal(mediaRoutes('Hosted', ['Birch']), null);
  assert.deepEqual(mediaRoutes('Direct', 'Both'), {
    allowDirect: true,
    allowed: [],
  });
  Object.assign(a, mediaRoutes('Hosted', 'Both'));
  Object.assign(b, mediaRoutes('Auto', 'Birch'));
  // They agree to Birch. Willow or a direct fallback each have one veto.
  assert.equal(f.request(), false);
  assert.equal(f.notices.length, 0);
  Object.assign(b, mediaRoutes('Hosted', 'Willow'));
  assert.equal(f.request(), true);
  const key = f.notices.at(-1).key;
  f.answer(0, key);
  Object.assign(b, mediaRoutes('Hosted', 'Birch'));
  f.answer(1, key);
  assert.deepEqual(f.retired, []);
});

test('a planned switch needs the organizer, unanimous standby permission and a new vote from everyone', (t) => {
  const f = transferFixture(t);
  assert.equal(f.request(1), false);
  assert.equal(f.request(0, 6), false);
  f.participants[1].approvedBackup = false;
  assert.equal(f.request(), false);
  f.participants[1].approvedBackup = true;
  assert.equal(f.request(), true);
  const first = f.notices[0].key;
  assert.equal(f.notices[0].type, 'transferRequest');
  assert.equal(f.ask(), false);
  f.answer(0);
  f.answer(0);
  f.vote(1, first); // Return votes are a different permission.
  f.answer(0, first, false); // Withdrawal after voting yes.
  f.answer(1, first);
  assert.equal(f.request(), true);
  f.answer(0, first);
  f.answer(1);
  assert.deepEqual(f.retired, []);
  const second = f.notices.at(-1).key;
  f.answer(0, second);
  f.answer(1, second);
  assert.deepEqual(f.retired, [true]);
});

test('a pending gateway switch expires or stops on any change of approval, route or control link', (t) => {
  for (const change of [
    (f) => f.advance(30000),
    (f) => f.controller.changing(),
    (f) => f.controller.changed(),
    (f) => {
      f.participants[0].ws = { readyState: 1 };
    },
    (f) => {
      f.participants[1].approvedBackup = false;
    },
    (f) => {
      f.room.running = false;
    },
    (f) => {
      f.room.current = { ...f.room.current };
    },
  ]) {
    const f = transferFixture(t);
    assert.equal(f.request(), true);
    f.answer(0);
    change(f);
    f.answer(1);
    assert.deepEqual(f.retired, []);
    assert.equal(f.notices.at(-1).type, 'transferClosed');
  }
  const f = transferFixture(t);
  assert.equal(f.request(), true);
  f.answer(0);
  const now = Date.now();
  t.mock.method(Date, 'now', () => now + 30001);
  f.answer(1);
  assert.deepEqual(f.retired, []);
});
