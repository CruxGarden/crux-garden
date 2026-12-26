'use strict';
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const transport = require('./visit-transport.cjs');
const { visitContacts } = require('./visit-contacts.cjs');

const decode = (code) =>
  JSON.parse(Buffer.from(code, 'base64url').toString('utf8'));
const pack = (value) =>
  Buffer.from(JSON.stringify(value)).toString('base64url');
const names = ['Willow', 'Fern', 'Ash'];
function ok(result) {
  assert.equal(result[0], 200);
  return result[1];
}

function fixture(t, size = 2) {
  const directory = fs.mkdtempSync(join(tmpdir(), 'private-review-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const sensitive = [];
  function home() {
    const root = fs.mkdtempSync(join(directory, 'profile-'));
    const profile = randomBytes(32).toString('hex');
    const restart = () => visitContacts(root, profile);
    sensitive.push(profile, root);
    return { root, restart, run: restart() };
  }
  const owner = home();
  const guests = Array.from({ length: size }, (_, i) => {
    const guest = home();
    const own = ok(owner.run({ op: 'offer', name: 'Private label ' + i }));
    const remote = ok(
      guest.run({ op: 'offer', name: 'Local organizer label' }),
    );
    ok(owner.run({ op: 'save', id: own.id, card: remote.card }));
    ok(guest.run({ op: 'save', id: remote.id, card: own.card }));
    sensitive.push(own.id, remote.id, own.card, remote.card);
    for (const [home, id] of [
      [owner, own.id],
      [guest, remote.id],
    ]) {
      const record = fs.readFileSync(
        join(home.root, 'visit-contacts', id),
        'utf8',
      );
      sensitive.push(JSON.parse(record).own.d);
    }
    return { ...guest, id: remote.id, contact: own.id };
  });
  const group = ok(
    owner.run({
      op: 'createGroup',
      name: 'Local group title',
      members: guests.map((g) => g.contact),
    }),
  );
  sensitive.push(
    group.id,
    group.name,
    'Private label',
    'Local organizer label',
  );
  const begin = (aliases = names) =>
    ok(owner.run({ op: 'beginReview', id: group.id, names: aliases }));
  return { owner, guests, group, sensitive, begin };
}

const inspect = (person, code) =>
  person.run({ op: 'inspectReview', id: person.id, code });
const answer = (person, code, accept = true) =>
  person.run({ op: 'answerReview', id: person.id, code, accept });
const collect = (owner, { review }, reply) =>
  owner.run({ op: 'collectReview', review, reply });
const cancel = (owner, { review }) => owner.run({ op: 'cancelReview', review });

test('a replacement organizer reviews a one-time list with no saved group or old grants', (t) => {
  const { owner, guests, group } = fixture(t);
  ok(owner.run({ op: 'removeGroup', id: group.id }));
  const members = guests.map((guest) => guest.contact);
  const start = { op: 'beginOneTimeReview', members, names };
  for (const invalid of [
    [],
    members.slice(1),
    [...members, members[1]],
    [members[0], members[0]],
    ['other', members[0]],
  ])
    assert.equal(owner.run({ ...start, members: invalid })[0], 400);
  assert.equal(owner.run({ ...start, id: group.id })[0], 400);
  assert.equal(owner.run({ ...start, op: 'beginReview' })[0], 400);
  assert.equal(
    owner.run({ ...start, members: [members[0], 'a'.repeat(32)] })[0],
    404,
  );
  const review = ok(owner.run(start));
  assert.equal(inspect(guests[1], review.invitations[0])[0], 403);
  const replies = guests.map((guest, i) => {
    assert.equal(ok(inspect(guest, review.invitations[i])).seat, i + 1);
    return ok(answer(guest, review.invitations[i])).reply;
  });
  assert.equal(ok(collect(owner, review, replies[0])).state, 'waiting');
  const another = ok(owner.run(start));
  assert.equal(collect(owner, another, replies[0])[0], 403);
  ok(owner.run({ op: 'forget', id: members[0] }));
  assert.equal(collect(owner, review, replies[1])[0], 410);
  assert.deepEqual(ok(owner.run({ op: 'listGroups' })).items, []);
});

test('only explicit aliases cross the two relationship boundaries and each seat must answer once', (t) => {
  const { owner, guests, begin, sensitive } = fixture(t);
  const before = fs.readdirSync(join(owner.root, 'visit-contacts'));
  const review = begin([' Willow ', 'Fern', 'Ash']);
  assert.match(review.digits, /^\d{9}$/);
  assert.deepEqual(Object.keys(review).sort(), [
    'digits',
    'expires',
    'invitations',
    'review',
  ]);
  assert.equal(review.invitations.length, 2);
  assert.notEqual(...review.invitations);
  assert.ok(!review.invitations.includes(review.review));
  const replies = guests.map((guest, i) => {
    const code = review.invitations[i];
    assert.equal(answer(guest, code)[0], 410);
    assert.deepEqual(ok(inspect(guest, code)), {
      names,
      seat: i + 1,
      digits: review.digits,
      expires: review.expires,
    });
    const { reply } = ok(answer(guest, code));
    for (const opaque of [code, reply]) {
      assert.ok(opaque.length <= 1024);
      for (const value of [...sensitive, review.review])
        assert.equal(JSON.stringify(decode(opaque)).includes(value), false);
    }
    assert.equal(answer(guest, code, false)[0], 409);
    assert.equal(inspect(guest, code)[0], 409);
    return reply;
  });
  assert.deepEqual(ok(collect(owner, review, replies[1])), {
    seat: 2,
    approved: 1,
    state: 'waiting',
  });
  assert.equal(collect(owner, review, replies[1])[0], 409);
  assert.deepEqual(ok(collect(owner, review, replies[0])), {
    seat: 1,
    approved: 2,
    state: 'ready',
  });
  assert.equal(collect(owner, review, replies[1])[0], 410);
  assert.deepEqual(fs.readdirSync(join(owner.root, 'visit-contacts')), before);
});

test('wrong recipient, altered invitation, foreign vote and changed decision never advance a review', (t) => {
  const {
    owner,
    guests: [a, b],
    begin,
  } = fixture(t);
  const first = begin(),
    second = begin();
  const code = first.invitations[0];
  assert.notEqual(code, second.invitations[0]);
  assert.equal(inspect(b, code)[0], 403);
  const [nonce, expires, aliases, seat, signature] = decode(code);
  for (const changed of [
    [nonce, expires, [aliases[0], aliases[2], aliases[1]], seat, signature],
    [nonce, expires, aliases, 2, signature],
    [nonce, expires - 100, aliases, seat, signature],
    [decode(second.invitations[0])[0], expires, aliases, seat, signature],
  ])
    assert.equal(inspect(a, pack(changed))[0], 403);
  ok(inspect(a, code));
  assert.equal(answer(a, second.invitations[0])[0], 410);
  const { reply } = ok(answer(a, code, false));
  assert.equal(collect(owner, second, reply)[0], 403);
  const [position, accept, proof] = decode(reply);
  assert.equal(collect(owner, first, pack([position, !accept, proof]))[0], 403);
  assert.equal(collect(owner, first, pack([2, accept, proof]))[0], 403);
  assert.deepEqual(ok(collect(owner, first, reply)), {
    seat: 1,
    approved: 0,
    state: 'declined',
  });
  assert.equal(collect(owner, first, reply)[0], 410);
  assert.deepEqual(ok(cancel(owner, second)), { ok: true });
  assert.equal(collect(owner, second, reply)[0], 410);
});

test('a change anywhere in the saved roster invalidates approvals, including after an interrupted cleanup', (t) => {
  const {
    owner,
    guests: [a, b],
    group,
    begin,
  } = fixture(t);
  const folder = join(owner.root, 'visit-contacts');
  for (const name of [group.id + '.group', a.contact]) {
    const current = begin();
    const first = ok(inspect(a, current.invitations[0]));
    const one = ok(answer(a, current.invitations[0]));
    assert.equal(ok(collect(owner, current, one.reply)).state, 'waiting');
    ok(inspect(b, current.invitations[1]));
    const two = ok(answer(b, current.invitations[1]));
    const file = join(folder, name);
    const saved = fs.readFileSync(file, 'utf8');
    const item = JSON.parse(saved);
    if (name === a.contact) item.peer = randomBytes(32).toString('base64url');
    else item.members.reverse();
    fs.writeFileSync(file, JSON.stringify(item));
    assert.equal(collect(owner, current, two.reply)[0], 410);
    fs.writeFileSync(file, saved);
    assert.equal(collect(owner, current, two.reply)[0], 410);
    assert.equal(first.seat, 1);
  }
});

test('forgetting either side, deleting a group and restarting the owner remove the relevant local reviews', (t) => {
  const {
    owner,
    guests: [a, b],
    group,
    begin,
  } = fixture(t);
  const attempt = begin();
  ok(inspect(a, attempt.invitations[0]));
  ok(inspect(b, attempt.invitations[1]));
  const { reply } = ok(answer(a, attempt.invitations[0]));
  assert.equal(collect({ run: owner.restart() }, attempt, reply)[0], 410);
  ok(b.run({ op: 'forget', id: b.id }));
  assert.equal(answer(b, attempt.invitations[1])[0], 404);
  ok(owner.run({ op: 'removeGroup', id: group.id }));
  assert.equal(collect(owner, attempt, reply)[0], 410);
  const newGroup = ok(
    owner.run({
      op: 'createGroup',
      name: group.name,
      members: [a.contact, b.contact],
    }),
  );
  assert.notEqual(group.id, newGroup.id);
  const next = ok(owner.run({ op: 'beginReview', id: newGroup.id, names }));
  ok(inspect(a, next.invitations[0]));
  const second = ok(answer(a, next.invitations[0]));
  ok(owner.run({ op: 'forget', id: b.contact }));
  assert.equal(collect(owner, next, second.reply)[0], 410);
  assert.equal(
    owner.run({ op: 'beginReview', id: newGroup.id, names })[0],
    404,
  );
});

test('review limits, expiry and delayed timers cannot widen consent', (t) => {
  const {
    owner,
    guests: [a, b],
    group,
    begin,
  } = fixture(t);
  t.mock.timers.enable({ apis: ['Date'], now: 1780000000000 });
  const current = begin();
  assert.equal(current.expires, Date.now() + 300000);
  const code = current.invitations[0];
  ok(inspect(a, code));
  assert.equal(inspect(a, code)[0], 200);
  ok(inspect(b, current.invitations[1]));
  const { reply } = ok(answer(b, current.invitations[1]));
  for (let n = 1; n < 16; n++) begin();
  assert.equal(owner.run({ op: 'beginReview', id: group.id, names })[0], 429);
  t.mock.timers.tick(300000);
  assert.equal(answer(a, code)[0], 410);
  assert.equal(inspect(a, code)[0], 410);
  assert.equal(collect(owner, current, reply)[0], 410);
  const fresh = begin();
  assert.equal(collect(owner, fresh, reply)[0], 403);
});

test('a reply crossing the expiry deadline during the roster recheck cannot complete a review', (t) => {
  const { owner, guests, begin } = fixture(t);
  t.mock.timers.enable({ apis: ['Date'], now: 1780000000000 });
  const current = begin();
  const replies = guests.map((person, index) => {
    const code = current.invitations[index];
    ok(inspect(person, code));
    return ok(answer(person, code)).reply;
  });
  ok(collect(owner, current, replies[0]));
  t.mock.timers.tick(299999);
  const open = fs.openSync;
  t.mock.method(
    fs,
    'openSync',
    (...args) => {
      t.mock.timers.tick(1);
      return open(...args);
    },
    { times: 1 },
  );
  assert.equal(collect(owner, current, replies[1])[0], 410);
});

test('unsafe aliases, unrequested fields, malformed codes and unrelated signature purposes are refused', (t) => {
  const {
    owner,
    guests: [a],
    begin,
    group,
  } = fixture(t);
  const start = { op: 'beginReview', id: group.id, names };
  for (const alias of [
    '',
    'A'.repeat(25),
    '📁',
    '\u202eabc',
    'na\nme',
    'A/B',
    '-A',
    'Ash ',
    'aSh',
    null,
    {},
  ])
    assert.equal(
      owner.run({ ...start, names: ['Alice', alias, 'Ash'] })[0],
      400,
    );
  for (const changes of [
    { names: null },
    { names: ['A', 'B'] },
    { names: [...names, 'Bob'] },
    { id: '../unsafe' },
    { ring: true },
  ])
    assert.equal(owner.run({ ...start, ...changes })[0], 400);
  const review = begin();
  const code = review.invitations[0];
  for (const value of [
    null,
    '',
    'X'.repeat(1025),
    code + '=',
    pack({}),
    pack(decode(code).slice(1)),
  ])
    assert.equal(inspect(a, value)[0], 400);
  ok(inspect(a, code));
  for (const accept of [0, 1, 'true', null])
    assert.equal(answer(a, code, accept)[0], 400);
  assert.equal(
    a.run({ op: 'answerReview', id: a.id, code, accept: true, ring: true })[0],
    400,
  );
  const { reply } = ok(answer(a, code));
  assert.equal(
    owner.run({
      op: 'check',
      id: a.contact,
      local: Array(32).fill('AA').join(':'),
      remote: Array(32).fill('BB').join(':'),
      proof: decode(reply)[2],
    })[0],
    403,
  );
  assert.equal(collect(owner, review, code)[0], 400);
  assert.equal(
    owner.run({
      op: 'collectReview',
      review: review.review,
      reply,
      call: true,
    })[0],
    400,
  );
  assert.equal(collect(owner, review, reply)[0], 200);
});

test('all seven peers see the same digits and must return seven distinct approvals', (t) => {
  const { owner, guests, begin } = fixture(t, 7);
  const labels = Array.from({ length: 8 }, (_, i) => String(i).repeat(24));
  const review = begin(labels);
  assert.equal(review.invitations.length, 7);
  for (const [i, person] of guests.entries()) {
    const code = review.invitations[i];
    assert.ok(code.length <= 1024);
    assert.equal(ok(inspect(person, code)).digits, review.digits);
    const { reply } = ok(answer(person, code));
    const done = ok(collect(owner, review, reply));
    assert.deepEqual(done, {
      seat: i + 1,
      approved: i + 1,
      state: i === 6 ? 'ready' : 'waiting',
    });
  }
});

test('a full inbox keeps replay guards until expiry and rejects excess invitations', (t) => {
  const {
    owner,
    guests: [guest],
    begin,
  } = fixture(t);
  t.mock.timers.enable({ apis: ['Date'], now: 1780000000000 });
  const first = begin();
  const code = first.invitations[0];
  ok(inspect(guest, code));
  ok(answer(guest, code));
  ok(cancel(owner, first));
  for (let i = 1; i < 64; i++) {
    const next = begin();
    ok(inspect(guest, next.invitations[0]));
    ok(cancel(owner, next));
  }
  const extra = begin();
  assert.equal(inspect(guest, extra.invitations[0])[0], 429);
  assert.equal(answer(guest, code, false)[0], 409);
  t.mock.timers.tick(300000);
  ok(inspect(guest, begin().invitations[0]));
});

test('saved contact and one-to-one visit proofs still work and cannot substitute for review approvals', (t) => {
  const {
    owner,
    guests: [a],
    begin,
  } = fixture(t);
  const local = Array(32).fill('AA').join(':');
  const remote = Array(32).fill('BB').join(':');
  const contact = ok(a.run({ op: 'prove', id: a.id, local, remote }));
  ok(
    owner.run({
      op: 'check',
      id: a.contact,
      local: remote,
      remote: local,
      proof: contact.proof,
    }),
  );
  const description = { code: 'QUJD', invitation: null };
  const seal = ok(a.run({ op: 'seal', id: a.id, ...description }));
  ok(
    owner.run({ op: 'open', id: a.contact, ...description, proof: seal.proof }),
  );
  const review = begin();
  for (const { proof } of [contact, seal])
    assert.equal(collect(owner, review, pack([1, true, proof]))[0], 403);
});

const digest = (text) =>
  require('node:crypto').createHash('sha256').update(text).digest('hex');
function room(t) {
  const base = fixture(t);
  const { owner, guests, begin } = base;
  function prepare(approvals = guests.length) {
    const review = begin();
    const votes = guests.map((guest, index) => {
      const code = review.invitations[index];
      ok(inspect(guest, code));
      return ok(answer(guest, code)).reply;
    });
    for (const reply of votes.slice(0, approvals))
      ok(collect(owner, review, reply));
    function seat(number = 1) {
      const guest = guests[number - 1];
      const host = { review: review.review, seat: number };
      const person = { code: review.invitations[number - 1], id: guest.id };
      const offer = digest('group offer payload ' + number);
      const response = digest('group answer payload ' + number);
      return {
        offer: (data = {}) =>
          owner.run({ op: 'offerRoom', ...host, offer, ...data }),
        check: (proof, data = {}) =>
          guest.run({ op: 'checkRoom', ...person, offer, proof, ...data }),
        reply: (proof, data = {}) =>
          guest.run({
            op: 'answerRoom',
            ...person,
            offer,
            proof,
            answer: response,
            ...data,
          }),
        admit: (proof, data = {}) =>
          owner.run({
            op: 'admitRoom',
            ...host,
            answer: response,
            proof,
            ...data,
          }),
      };
    }
    return { review, seat, votes };
  }
  return { ...base, prepare };
}

test('group text requires a unanimous review then a single checked offer and answer for every seat', (t) => {
  const { owner, prepare } = room(t);
  const { review, seat, votes } = prepare(1);
  assert.equal(seat().offer()[0], 409);
  assert.equal(ok(collect(owner, review, votes[1])).state, 'ready');
  for (const i of [2, 1]) {
    const peer = seat(i);
    const invitation = ok(peer.offer());
    assert.match(invitation.proof, /^[a-zA-Z0-9_-]{86}$/);
    assert.equal(peer.offer()[0], 409);
    assert.equal(peer.reply(invitation.proof)[0], 409);
    assert.deepEqual(ok(peer.check(invitation.proof)), { ok: true });
    assert.equal(peer.check(invitation.proof)[0], 409);
    const response = ok(peer.reply(invitation.proof));
    assert.match(response.proof, /^[a-zA-Z0-9_-]{86}$/);
    assert.equal(peer.reply(invitation.proof)[0], 409);
    assert.deepEqual(ok(peer.admit(response.proof)), { ok: true });
    assert.equal(peer.admit(response.proof)[0], 409);
  }
  ok(cancel(owner, review));
  assert.equal(seat().offer()[0], 410);
});

test('room proofs are specific to the approved seat, both exact descriptions and one review', (t) => {
  const { prepare } = room(t);
  const first = prepare(),
    second = prepare();
  const seat = first.seat(),
    other = first.seat(2),
    next = second.seat();
  const invitation = ok(seat.offer()).proof;
  assert.equal(other.check(invitation)[0], 403);
  assert.equal(next.check(invitation)[0], 403);
  assert.equal(seat.check(invitation, { offer: digest('edited') })[0], 403);
  assert.equal(seat.check(decode(first.review.invitations[0])[4])[0], 403);
  ok(seat.check(invitation));
  assert.notEqual(seat.reply(invitation, { offer: digest('edited') })[0], 200);
  assert.notEqual(seat.reply(decode(first.review.invitations[0])[4])[0], 200);
  const response = ok(seat.reply(invitation)).proof;
  const challenge = ok(next.offer()).proof;
  assert.notEqual(challenge, invitation);
  ok(next.check(challenge));
  assert.equal(next.admit(response)[0], 403);
  ok(other.offer());
  assert.equal(other.admit(response)[0], 403);
  assert.equal(seat.admit(invitation)[0], 403);
  assert.equal(seat.admit(response, { answer: digest('edited') })[0], 403);
  ok(seat.admit(response));
});

test('room setup refuses unknown seats, raw codes, other permissions and hash substitutions', (t) => {
  const { prepare } = room(t);
  const { seat } = prepare();
  const peer = seat();
  for (const value of [0, 3, 1.5, '1', null])
    assert.equal(peer.offer({ seat: value })[0], 400);
  const values = [
    'group offer payload',
    '0'.repeat(63),
    'A'.repeat(64),
    null,
    [digest('A')],
  ];
  for (const offer of values) assert.equal(peer.offer({ offer })[0], 400);
  assert.equal(peer.offer({ media: true })[0], 400);
  const { proof } = ok(peer.offer());
  assert.equal(
    seat(2).offer({ offer: digest('group offer payload 1') })[0],
    409,
  );
  assert.equal(peer.check(proof, { files: true })[0], 400);
  for (const offer of values)
    assert.equal(peer.check(proof, { offer })[0], 400);
  for (const invalid of [null, '', proof + '='])
    assert.equal(peer.check(invalid)[0], 400);
  ok(peer.check(proof));
  assert.equal(peer.reply(proof, { call: true })[0], 400);
  for (const answer of [...values, digest('group offer payload 1')])
    assert.equal(peer.reply(proof, { answer })[0], 400);
  const response = ok(peer.reply(proof));
  assert.equal(peer.admit(response.proof, { ring: true })[0], 400);
  for (const answer of values)
    assert.equal(peer.admit(response.proof, { answer })[0], 400);
  ok(peer.admit(response.proof));
});

test('decline and restart cannot reactivate an earlier text proof for the same invitation', (t) => {
  const {
    prepare,
    owner,
    guests: [guest],
  } = room(t);
  const { seat, review, votes } = prepare();
  const peer = seat();
  const { proof } = ok(peer.offer());
  const code = review.invitations[0];
  guest.run = guest.restart();
  assert.equal(peer.check(proof)[0], 410);
  ok(inspect(guest, code));
  assert.equal(peer.check(proof)[0], 403);
  ok(answer(guest, code, false));
  assert.equal(peer.check(proof)[0], 403);
  guest.run = guest.restart();
  ok(inspect(guest, code));
  const { reply } = ok(answer(guest, code));
  assert.notEqual(reply, votes[0]);
  assert.equal(peer.check(proof)[0], 403);
  assert.equal(collect(owner, review, reply)[0], 410);
  owner.run = owner.restart();
  assert.equal(peer.admit(proof)[0], 410);
  assert.equal(seat(2).offer()[0], 410);
});

test('a changed decision or fresh nonce cannot be spliced into a consent reply', (t) => {
  const { prepare, owner } = room(t);
  const { seat, review, votes } = prepare(1);
  const [place, accept, proof, nonce] = decode(votes[1]);
  for (const changed of [
    [place, !accept, proof, nonce],
    [place, accept, proof, randomBytes(16).toString('hex')],
  ]) {
    assert.equal(collect(owner, review, pack(changed))[0], 403);
    assert.equal(seat().offer()[0], 409);
  }
  assert.equal(ok(collect(owner, review, votes[1])).state, 'ready');
});

test('pending admissions die with cancellation, group removal, or forgetting any member', (t) => {
  for (const action of ['cancel', 'group', 'forget', 'guest']) {
    const { prepare, owner, guests, group } = room(t);
    const { seat, review } = prepare();
    const peer = seat();
    const { proof } = ok(peer.offer());
    ok(peer.check(proof));
    if (action === 'guest') {
      ok(guests[0].run({ op: 'forget', id: guests[0].id }));
      assert.equal(peer.reply(proof)[0], 410);
      continue;
    }
    const response = ok(peer.reply(proof));
    if (action === 'cancel') ok(cancel(owner, review));
    if (action === 'group') ok(owner.run({ op: 'removeGroup', id: group.id }));
    if (action === 'forget')
      ok(owner.run({ op: 'forget', id: guests[1].contact }));
    assert.equal(peer.admit(response.proof)[0], 410);
    assert.equal(seat(2).offer()[0], 410);
  }
});

test('changing any saved relationship during a room handshake invalidates the affected review', (t) => {
  const { prepare, owner, guests } = room(t);
  function replace(home, id) {
    const file = join(home.root, 'visit-contacts', id);
    const original = fs.readFileSync(file, 'utf8');
    const item = JSON.parse(original);
    item.peer = randomBytes(32).toString('base64url');
    fs.writeFileSync(file, JSON.stringify(item));
    return () => fs.writeFileSync(file, original);
  }
  const peer = prepare().seat();
  const { proof } = ok(peer.offer());
  ok(peer.check(proof));
  const guest = guests[0];
  const restoreGuest = replace(guest, guest.id);
  assert.equal(peer.reply(proof)[0], 410);
  restoreGuest();
  assert.equal(peer.reply(proof)[0], 410);
  const next = prepare().seat();
  const invitation = ok(next.offer()).proof;
  ok(next.check(invitation));
  const response = ok(next.reply(invitation));
  const restoreOwner = replace(owner, guests[1].contact);
  assert.equal(next.admit(response.proof)[0], 410);
  restoreOwner();
  assert.equal(next.admit(response.proof)[0], 410);
});

test('the original review deadline bounds every setup step, including time spent reading the roster', (t) => {
  const { prepare } = room(t);
  t.mock.timers.enable({ apis: ['Date'], now: 1780000000000 });
  const active = prepare().seat(),
    checked = prepare().seat(),
    awaiting = prepare().seat(),
    pending = prepare().seat();
  t.mock.timers.tick(299999);
  const invitation = ok(active.offer()).proof;
  ok(active.check(invitation));
  const response = ok(active.reply(invitation));
  const signed = ok(checked.offer()).proof;
  ok(checked.check(signed));
  const untouched = ok(awaiting.offer()).proof;
  const open = fs.openSync;
  t.mock.method(
    fs,
    'openSync',
    (...args) => {
      t.mock.timers.tick(1);
      return open(...args);
    },
    { times: 1 },
  );
  assert.equal(active.admit(response.proof)[0], 410);
  t.mock.timers.setTime(Date.now() - 1);
  assert.equal(active.admit(response.proof)[0], 410);
  t.mock.timers.tick(1);
  assert.equal(checked.reply(signed)[0], 410);
  assert.equal(awaiting.check(untouched)[0], 410);
  assert.equal(pending.offer()[0], 410);
});

function admittedRoom(t) {
  const base = room(t);
  const { seat, review } = base.prepare();
  const start = (data = {}) =>
    base.owner.run({ op: 'startRoom', review: review.review, ...data });
  function joinSeat(index) {
    const link = seat(index);
    const { proof } = ok(link.offer());
    ok(link.check(proof));
    const response = ok(link.reply(proof));
    ok(link.admit(response.proof));
  }
  joinSeat(1);
  assert.equal(start()[0], 409);
  joinSeat(2);
  return { ...base, start, review, seat };
}

test('after all links open, startRoom consumes the review exactly once', (t) => {
  const { start, seat, owner, review } = admittedRoom(t);
  assert.equal(start({ video: true })[0], 400);
  assert.deepEqual(ok(start()), { ok: true });
  assert.equal(start()[0], 410);
  assert.equal(seat().offer()[0], 410);
  assert.equal(cancel(owner, review)[0], 410);
});

test('the final start rechecks revocation, every relationship and the deadline even after all admissions', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1780000000000 });
  for (const action of ['forget', 'remove', 'replaced', 'timeout']) {
    const { start, group, owner, guests } = admittedRoom(t);
    const id = guests[0].contact;
    if (action === 'forget') ok(owner.run({ op: 'forget', id }));
    if (action === 'remove') ok(owner.run({ op: 'removeGroup', id: group.id }));
    if (action === 'replaced') {
      const file = join(owner.root, 'visit-contacts', id);
      const record = JSON.parse(fs.readFileSync(file, 'utf8'));
      record.peer = randomBytes(32).toString('base64url');
      fs.writeFileSync(file, JSON.stringify(record));
    }
    if (action === 'timeout') t.mock.timers.tick(300000);
    assert.equal(start()[0], 410);
  }
});

test('changing only the route or relay selection in a payload invalidates its proof', (t) => {
  const { prepare } = room(t);
  const seat = prepare().seat();
  const payload = (sdp, route = 'relay', address = 'relay-a.invalid') =>
    digest(JSON.stringify([route, digest(address), sdp]));
  const offer = payload('b2ZmZXI='),
    answer = payload('YW5zd2Vy');
  const { proof } = ok(seat.offer({ offer }));
  for (const altered of [
    payload('b2ZmZXI=', 'direct'),
    payload('b2ZmZXI=', 'relay', 'relay-b.invalid'),
  ])
    assert.equal(seat.check(proof, { offer: altered })[0], 403);
  ok(seat.check(proof, { offer }));
  const response = ok(seat.reply(proof, { offer, answer }));
  for (const altered of [
    payload('YW5zd2Vy', 'direct'),
    payload('YW5zd2Vy', 'relay', 'relay-b.invalid'),
  ])
    assert.equal(seat.admit(response.proof, { answer: altered })[0], 403);
  ok(seat.admit(response.proof, { answer }));
});

test('group introductions require the saved server and the precise signed seat, and stop on roster loss', async (t) => {
  const { owner, guests, prepare } = room(t);
  const origin = 'http://127.0.0.1:8579';
  const token = randomBytes(32).toString('base64url');
  const id = guests[0].contact;
  const attach = { op: 'attachMeeting', id, origin, token };
  const { setup } = ok(owner.run(attach));
  const { review, seat } = prepare();
  const payload = Buffer.from('synthetic offer').toString('base64');
  const { proof } = ok(seat().offer({ offer: digest(payload) }));
  const input = {
    op: 'exchangeRoom',
    review: review.review,
    seat: 1,
    phase: 'offer',
    data: 'crux-chat-2.' + payload + '.' + proof,
    origin,
    id,
    setup,
  };
  const requests = [];
  t.mock.method(transport, 'post', async (url, { signal, body }) => {
    requests.push({ url, signal, body });
    return new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(Error()), { once: true });
    });
  });
  const exchange = (data) =>
    owner.run({ ...input, ...data }, AbortSignal.timeout(2000));
  assert.equal((await exchange({ seat: 2 }))[0], 403);
  assert.equal((await exchange({ origin: origin + '0' }))[0], 409);
  assert.equal(
    (await exchange({ data: input.data.replace(payload, 'YWJj') }))[0],
    403,
  );
  assert.equal((await exchange({ data: input.data.slice(0, -2) }))[0], 403);
  assert.equal((await exchange({ phase: 'answer', data: '' }))[0], 409);
  assert.equal((await exchange({ url: origin }))[0], 400);
  ok(owner.run({ op: 'removeMeeting', id, setup }));
  const updated = ok(owner.run(attach));
  assert.equal((await exchange({}))[0], 409);
  assert.equal(requests.length, 0);
  input.setup = updated.setup;
  const waiting = exchange({});
  assert.equal(requests.length, 1);
  const [post] = requests;
  assert.equal(post.url, origin + '/v1/meet');
  assert.deepEqual(Object.keys(JSON.parse(post.body)).sort(), [
    'data',
    'room',
    'side',
  ]);
  assert.ok(!post.body.includes(review.invitations[0]));
  assert.equal((await exchange({}))[0], 409);
  ok(owner.run({ op: 'forget', id: guests[1].contact }));
  assert.equal(post.signal.aborted, true);
  assert.equal((await waiting)[0], 410);
  assert.equal((await exchange({}))[0], 410);
  assert.equal(requests.length, 1);
});

test('a declined or unreviewed guest cannot ask the family server for a group offer', async (t) => {
  const { guests, begin } = room(t);
  const guest = guests[0];
  const origin = 'http://127.0.0.1:8579';
  const id = guest.id;
  const { setup } = ok(
    guest.run({
      op: 'attachMeeting',
      id,
      origin,
      token: randomBytes(32).toString('base64url'),
    }),
  );
  const code = begin().invitations[0];
  const post = t.mock.method(transport, 'post', async () => {
    throw Error();
  });
  const ask = async () =>
    (
      await guest.run(
        {
          op: 'exchangeRoom',
          id,
          origin,
          setup,
          code,
          phase: 'offer',
          data: '',
        },
        new AbortController().signal,
      )
    )[0];
  assert.equal(await ask(), 410);
  ok(inspect(guest, code));
  assert.equal(await ask(), 403);
  ok(answer(guest, code, false));
  assert.equal(await ask(), 403);
  assert.equal(post.mock.callCount(), 0);
});

test('temporary review links only receive their own pending invitation on a current roster', (t) => {
  const {
    owner,
    guests: [a, b],
    begin,
  } = fixture(t);
  const offer = begin();
  const deliver = (id) =>
    owner.run({ op: 'deliverReview', id, review: offer.review });
  assert.deepEqual(ok(deliver(a.contact)), { code: offer.invitations[0] });
  assert.deepEqual(ok(deliver(b.contact)), { code: offer.invitations[1] });
  assert.equal(deliver(b.id)[0], 403);
  ok(inspect(a, offer.invitations[0]));
  const reply = ok(answer(a, offer.invitations[0])).reply;
  const collectLinked = (id) =>
    owner.run({ op: 'collectLinkedReview', id, review: offer.review, reply });
  assert.equal(collectLinked(b.contact)[0], 403);
  assert.equal(ok(collectLinked(a.contact)).approved, 1);
  assert.equal(deliver(a.contact)[0], 403);
  ok(owner.run({ op: 'forget', id: a.contact }));
  assert.equal(deliver(b.contact)[0], 410);
});

test('review meetings cannot pair with ordinary visits or follow a changed server', async (t) => {
  const {
    owner,
    guests: [a],
  } = fixture(t);
  const id = a.contact,
    origin = 'http://127.0.0.1:8579';
  const server = {
    op: 'attachMeeting',
    id,
    origin,
    token: randomBytes(32).toString('base64url'),
  };
  const { setup } = ok(owner.run(server));
  const posts = [];
  t.mock.method(transport, 'post', async (url, { body }) => {
    assert.equal(url, origin + '/v1/meet');
    posts.push(JSON.parse(body));
    const response = require('node:stream').Readable.from([
      Buffer.from(JSON.stringify({ data: '2'.repeat(32) })),
    ]);
    response.statusCode = 200;
    return response;
  });
  const packet = {
    id,
    setup,
    phase: 'ready',
    attempt: '',
    data: '1'.repeat(32),
  };
  const run = (input) => owner.run(input, new AbortController().signal);
  const review = { ...packet, op: 'reviewExchange', origin };
  assert.equal((await run({ ...review, origin: origin + '0' }))[0], 409);
  assert.equal((await run({ ...review, data: 'not a nonce' }))[0], 400);
  assert.equal(posts.length, 0);
  const { side } = ok(await run(review));
  ok(await run({ ...packet, op: 'exchange' }));
  assert.notEqual(posts[0].room, posts[1].room);
  assert.equal(posts[0].side, posts[1].side);
  const send = {
    ...review,
    phase: side === 0 ? 'offer' : 'answer',
    attempt: 'a'.repeat(64),
  };
  for (const prefix of ['crux-return-1', 'crux-chat-2'])
    assert.equal(
      (await run({ ...send, data: prefix + '.YWJj.' + 'a'.repeat(86) }))[0],
      400,
    );
  ok(owner.run({ op: 'removeMeeting', id, setup }));
  ok(owner.run(server));
  assert.equal((await run(review))[0], 409);
  assert.equal(posts.length, 2);
});
