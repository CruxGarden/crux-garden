'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { randomBytes } = require('node:crypto');
const { tvConnectServer } = require('./tv-connect-server.cjs');
const {
  tvGardens,
} = require('../../apps/home-desktop/garden-view/tv-gardens.cjs');

const { readPortableContent } = require('./content.cjs');
const file = (tv) => join(tv.home, '.crux-tv-gardens');
const snapshot = (tv) => JSON.parse(fs.readFileSync(file(tv), 'utf8'));
async function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'home-tv-pair-')));
  const grants = join(root, 'grants');
  fs.mkdirSync(grants, { mode: 0o700 });
  const server = tvConnectServer({
    key: randomBytes(32),
    relay: { address: 'turns:connect.crux.garden:5349', grants },
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + server.address().port;
  const requests = [];
  const running = new Set();
  async function send(body) {
    requests.push(body);
    const res = await fetch(url + '/v1/tv', {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'content-type': 'application/json' },
    });
    if (!res.ok)
      throw Object.assign(new Error('fixture request'), { status: res.status });
    return res.json();
  }
  async function settle() {
    await Promise.allSettled([...running]);
  }
  const clients = [];
  t.after(async () => {
    clients.forEach((c) => c.close());
    await settle();
    server.closeAllConnections();
    server.close();
    fs.rmSync(root, { force: true, recursive: true });
  });
  function client(id) {
    const home = join(root, id);
    if (!fs.existsSync(home)) fs.mkdirSync(home, { mode: 0o700 });
    let task,
      delay,
      offset = 0;
    const endpoint = {
      home,
      views: [],
      launches: [],
      get view() {
        return this.views.at(-1);
      },
      async act(action, fields = {}) {
        const attempt =
          action === 'finished'
            ? this.launches.at(-1)?.attempt
            : randomBytes(16).toString('hex');
        await instance.action({ action, attempt, ...fields });
      },
      get delay() {
        return delay;
      },
      sleep(ms) {
        offset += ms;
      },
      async step() {
        assert.ok(task, 'No scheduled action in ' + this.view.state);
        const f = task;
        task = null;
        delay = undefined;
        await f();
      },
      close() {
        instance.close();
      },
      request: send,
    };
    function post(body) {
      const r = endpoint.request(body);
      running.add(r);
      r.then(
        () => running.delete(r),
        () => running.delete(r),
      );
      return r;
    }
    const instance = tvGardens(
      home,
      id.repeat(64),
      (p) => {
        if (p.view) {
          assert.doesNotMatch(
            JSON.stringify(p.view),
            /ticket|secret|signingKey|peerKey|credential|token/,
          );
          endpoint.views.push(p.view);
        } else endpoint.launches.push(p.launch);
      },
      post,
      () => Date.now() + offset,
      (f, ms) => {
        task = f;
        delay = ms;
        return {};
      },
    );
    instance.action({ action: 'init' });
    clients.push(endpoint);
    return endpoint;
  }
  const a = client('a'),
    b = client('b');
  async function pair(first = a, second = b, label = 'Lake House') {
    const a = first,
      b = second;
    const count = a.view.contacts.length;
    for (const tv of [a, b]) await tv.act('enable');
    await a.act('create');
    assert.equal(a.view.state, 'invite');
    await b.act('join', { code: a.view.code });
    await a.step();
    await b.step();
    assert.equal(a.view.state, 'verify');
    const safety = a.view.safety;
    assert.match(safety, /^\d{8}$/);
    assert.equal(b.view.safety, safety);
    await a.act('confirm', { name: 'River House', avatar: 1, safety: 'stale' });
    assert.equal(a.view.state, 'verify');
    await a.act('confirm', { name: 'River House', avatar: 1, safety });
    await a.step();
    assert.equal(a.view.state, 'confirming');
    assert.equal(a.view.contacts.length, count);
    await b.act('confirm', { name: label, avatar: 5, safety });
    await a.step();
    await b.step();
    assert.equal(a.view.contacts.at(-1).name, 'River House');
    assert.equal(b.view.contacts.at(-1).name, label);
    assert.doesNotMatch(
      JSON.stringify(requests),
      /River House|Lake House|signingKey|avatar/,
    );
  }
  return { a, b, client, pair, requests, send, settle, grants };
}

for (const choice of ['direct', 'allow once', 'caller only', 'saved caller'])
  test('one-call fallback | ' + choice, async (t) => {
    const { a, b, pair, client, settle, grants, requests } = await fixture(t);
    await pair();
    const saved = choice === 'saved caller';
    const allowed = saved || choice === 'allow once';
    if (saved) await a.act('relay', { value: true });
    await a.act(
      choice === 'direct' || saved ? 'call' : 'call-fallback',
      savedId(a),
    );
    assert.equal(a.view.state, 'calling');
    await b.step();
    assert.equal(b.view.state, 'incoming');
    assert.equal(b.view.relay, false);
    assert.equal(b.view.relayOffered, choice !== 'direct');
    const answer = { ...savedId(b), inviteId: b.view.inviteId };
    await b.act('answer-fallback', { ...answer, inviteId: 'old' });
    if (choice === 'direct') await b.act('answer-fallback', answer);
    assert.equal(b.view.state, 'incoming');
    assert.equal(
      requests.some((r) => r.action === 'answer'),
      false,
    );
    await b.act(allowed ? 'answer-fallback' : 'answer', answer);
    await a.step();
    for (const tv of [a, b]) {
      assert.equal(!!tv.launches[0].profile.pass, allowed);
      assert.equal(tv.view.relay, tv === a && saved);
    }
    assert.equal(fs.readdirSync(grants).length, allowed ? 2 : 0);
    for (const tv of [a, b]) await tv.act('finished', { ok: true });
    await settle();
    assert.equal(fs.readdirSync(grants).length, 0);
    for (const tv of [a, b]) tv.close();
    const left = client('a');
    const right = client('b');
    assert.equal(left.view.relay, saved);
    assert.equal(right.view.relay, false);
    await left.act('call', savedId(left));
    await right.step();
    assert.equal(right.view.relayOffered, saved);
    await right.act('answer', {
      ...savedId(right),
      inviteId: right.view.inviteId,
    });
    await left.step();
    assert.ok(
      !left.launches[0].profile.pass && !right.launches[0].profile.pass,
    );
  });

for (const direct of ['caller', 'receiver'])
  test(
    'one-call direct override for ' + direct + ' keeps both defaults',
    async (t) => {
      const { a, b, pair, requests, grants } = await fixture(t);
      await pair();
      for (const tv of [a, b]) await tv.act('relay', { value: true });
      await a.act(direct === 'caller' ? 'call-direct' : 'call', savedId(a));
      await b.step();
      assert.equal(b.view.state, 'incoming');
      assert.equal(b.view.relayOffered, direct === 'receiver');
      await b.act(direct === 'receiver' ? 'answer-direct' : 'answer', {
        ...savedId(b),
        inviteId: b.view.inviteId,
      });
      await a.step();
      assert.equal(requests.find((r) => r.action === 'answer')?.relay, false);
      assert.equal(fs.readdirSync(grants).length, 0);
      for (const tv of [a, b]) {
        assert.equal(tv.view.relay, true);
        assert.equal(tv.launches.length, 1);
        assert.equal(tv.launches[0].profile.pass, undefined);
      }
    },
  );

for (const mode of ['direct', 'one relay opt-in', 'two relay opt-ins'])
  test(
    'remote-only TV pairing, restart, answer and hangup | ' + mode,
    async (t) => {
      const { a, b, client, pair, requests, grants, settle } = await fixture(t);
      assert.equal(requests.length, 0);
      await pair();
      b.close();
      const guest = client('b');
      assert.equal(guest.view.contacts[0].avatar, 5);
      if (mode !== 'direct') await a.act('relay', { value: true });
      if (mode === 'two relay opt-ins')
        await guest.act('relay', { value: true });
      await a.act('call', { id: a.view.contacts[0].id });
      assert.equal(a.view.state, 'calling');
      await guest.step();
      assert.equal(guest.view.state, 'incoming');
      const id = guest.view.contactId,
        inviteId = guest.view.inviteId;
      await guest.act('answer', { id, inviteId: 'old' });
      assert.equal(guest.view.state, 'incoming');
      assert.equal(guest.launches.length, 0);
      await guest.act('answer', { id, inviteId });
      await a.step();
      const host = a.launches[0],
        other = guest.launches[0];
      assert.ok(host.host && !other.host);
      assert.equal(host.profile.token, other.profile.token);
      assert.notEqual(host.profile.signingKey, other.profile.signingKey);
      assert.equal(
        host.profile.peerKey,
        requests.find((r) => r.action === 'join').key,
      );
      if (mode === 'two relay opt-ins') {
        assert.notEqual(host.profile.pass.user, other.profile.pass.user);
        assert.equal(fs.readdirSync(grants).length, 2);
      } else {
        assert.ok(!other.profile.pass && !host.profile.pass);
        assert.equal(fs.readdirSync(grants).length, 0);
      }
      await guest.act('finished', { ok: true });
      await a.act('finished', { ok: true });
      await settle();
      assert.equal(fs.readdirSync(grants).length, 0);
      assert.equal(a.view.state, 'idle');
      await guest.act('forget', { id });
      guest.close();
      assert.equal(client('b').view.contacts.length, 0);
    },
  );

test('reject forged and repeated rings, stale answers, withdrawn calls and late poll results', async (t) => {
  const { a, b, client, pair, send, settle, requests } = await fixture(t);
  await pair();
  let saved;
  b.request = async (body) => {
    const result = await send(body);
    if (body.action !== 'poll') return result;
    saved = result;
    return { ...result, relay: !result.relay };
  };
  await a.act('call', { id: a.view.contacts[0].id });
  await b.step();
  assert.equal(b.view.state, 'idle');
  b.request = send;
  await b.step();
  assert.equal(b.view.state, 'incoming');
  const args = { id: b.view.contactId, inviteId: b.view.inviteId };
  await b.act('decline', args);
  assert.ok(!b.view.missed);
  await settle();
  await a.step();
  assert.equal(a.view.state, 'error');
  await a.act('cancel');
  b.close();
  const c = client('b');
  c.request = async () => saved;
  await c.step();
  assert.equal(c.view.state, 'idle');
  c.request = send;
  await a.act('call', { id: a.view.contacts[0].id });
  await c.step();
  assert.equal(c.view.state, 'incoming');
  await c.act('answer', args);
  assert.equal(c.view.state, 'incoming');
  await a.act('cancel');
  await settle();
  await c.step();
  assert.equal(c.view.state, 'idle');
  assert.equal(c.view.missed, true);
  assert.equal(c.view.inviteId, '');
  assert.equal(c.view.contactId, '');
  assert.ok(!a.view.missed);
  assert.doesNotMatch(JSON.stringify(requests), /missed/);
  let complete;
  c.request = () =>
    new Promise((resolve) => {
      complete = resolve;
    });
  const before = c.step();
  await c.act('disable');
  complete(saved);
  await before;
  assert.equal(c.view.enabled, false);
  assert.equal(c.view.contacts.length, 0);
  assert.equal(c.launches.length, 0);
});
test('abandoned code, offline recovery, private storage and do not disturb', async (t) => {
  const { a, b, client, send, requests, pair, settle } = await fixture(t);
  await a.act('enable');
  await a.act('create');
  const code = a.view.code;
  await a.act('cancel');
  await settle();
  await b.act('enable');
  await b.act('join', { code });
  assert.equal(b.view.state, 'error');
  await b.act('cancel');
  await pair();
  b.request = async () => {
    throw Error('offline');
  };
  await b.step();
  assert.equal(b.view.online, false);
  b.request = send;
  await b.step();
  assert.equal(b.view.online, true);
  await b.act('availability', { value: false });
  b.close();
  const count = requests.length;
  const silent = client('b');
  assert.equal(silent.view.available, false);
  assert.equal(requests.length, count);
  const path = join(b.home, '.crux-tv-gardens');
  assert.equal(fs.statSync(path).mode & 0o077, 0);
  fs.chmodSync(path, 0o644);
  const unsafe = client('b');
  assert.equal(unsafe.view.state, 'error');
  await unsafe.act('enable');
  assert.equal(unsafe.view.enabled, false);
  assert.equal(requests.length, count);
});

test('a local name collision cannot confirm or rename a different TV', async (t) => {
  const { b, client, pair, requests } = await fixture(t);
  const c = client('c');
  await pair();
  await c.act('enable');
  await c.act('create');
  await b.act('join', { code: c.view.code });
  await c.step();
  await b.step();
  const safety = b.view.safety;
  const before = requests.length;
  await b.act('confirm', { name: '  lake   HOUSE ', avatar: 6, safety });
  assert.equal(b.view.state, 'verify');
  assert.equal(b.view.safety, safety);
  assert.equal(requests.length, before);
  await b.act('confirm', { name: 'Hill House', avatar: 6, safety });
  await c.act('confirm', { name: 'Lake House', avatar: 2, safety });
  await b.step();
  assert.equal(b.view.contacts.length, 2);
  const rows = b.view.contacts;
  const id = rows[1].id;
  await b.act('rename', { id, name: 'Lake House', avatar: 2 });
  assert.deepEqual(b.view.contacts, rows);
  await b.act('rename', { id, name: 'HILL HOUSE', avatar: 4 });
  assert.equal(b.view.contacts[1].name, 'HILL HOUSE');
  assert.doesNotMatch(
    JSON.stringify(requests),
    /Hill House|lake   HOUSE|HILL HOUSE/,
  );
});

test('editing a saved TV changes only local presentation, even after restart', async (t) => {
  const { a, b, client, pair, requests } = await fixture(t);
  await pair();
  const { id } = a.view.contacts[0];
  const count = requests.length;
  const read = () => snapshot(a);
  const before = read();
  for (const change of [
    { id: 'missing' },
    { name: '\n' },
    { name: ' ' },
    { name: 'x'.repeat(33) },
    { avatar: -1 },
    { avatar: 8 },
  ])
    await a.act('rename', { id, name: 'Test', avatar: 2, ...change });
  assert.deepEqual(read(), before);
  await a.act('rename', {
    id,
    name: '  Nana  ',
    avatar: 7,
    ticket: 'changed',
    peerKey: 'changed',
    last: 100,
  });
  const after = read();
  const entry = after.content.entries[0];
  assert.deepEqual(
    readPortableContent(after.content.garden, entry, 'tv-contact'),
    {
      id: before.content.entries[0].crux.id,
      parent: before.content.garden.id,
      value: { name: 'Nana', avatar: 7 },
    },
  );
  const expected = structuredClone(before);
  expected.content.entries[0].value = { name: 'Nana', avatar: 7 };
  assert.deepEqual(after, expected);
  assert.doesNotMatch(
    JSON.stringify(after.content),
    /ticket|signingKey|peerKey|silenced|room|relay/,
  );
  assert.doesNotMatch(JSON.stringify(after.transport), /Nana|avatar/);
  a.close();
  const other = client('a');
  assert.deepEqual(other.view.contacts, [
    { id, name: 'Nana', avatar: 7, silenced: false },
  ]);
  assert.equal(requests.length, count);
  await b.act('call', { id: b.view.contacts[0].id });
  await other.step();
  assert.equal(other.view.state, 'incoming');
  assert.equal(other.view.contactId, id);
  await other.act('rename', { id, name: 'Replacement', avatar: 0 });
  assert.equal(other.view.contacts[0].name, 'Nana');
  assert.equal(other.launches.length, 0);
  assert.doesNotMatch(JSON.stringify(requests), /Nana/);
});

test('a failed incoming status check releases the invitation and never blocks the next call', async (t) => {
  const { a, b, pair, send, settle } = await fixture(t);
  await pair();
  const id = a.view.contacts[0].id;
  await a.act('call', { id });
  await b.step();
  const first = { id: b.view.contactId, inviteId: b.view.inviteId };
  assert.equal(b.view.state, 'incoming');
  b.request = async (body) => {
    if (body.action === 'status') throw Error('lost network');
    return send(body);
  };
  await b.step();
  await settle();
  assert.equal(b.view.state, 'idle');
  assert.equal(b.view.online, false);
  await b.act('answer', first);
  assert.equal(b.launches.length, 0);
  b.request = send;
  await a.step();
  await a.act('cancel');
  await a.act('call', { id });
  await b.step();
  assert.equal(b.view.state, 'incoming');
  assert.notEqual(b.view.inviteId, first.inviteId);
  await b.act('answer', first);
  assert.equal(b.launches.length, 0);
  assert.equal(b.view.online, true);
});

test('an unanswered outgoing call cannot leave Home unavailable while the error screen is hidden', async (t) => {
  const { a, b, pair, settle } = await fixture(t);
  await pair();
  await a.act('call', { id: a.view.contacts[0].id });
  await b.step();
  await b.act('decline', { id: b.view.contactId, inviteId: b.view.inviteId });
  await settle();
  await a.step();
  assert.equal(a.view.state, 'error');
  await b.act('call', { id: b.view.contacts[0].id });
  await a.step();
  assert.equal(a.view.state, 'incoming');
  assert.equal(a.launches.length, 0);
});

test('silence only one saved TV, including in-flight rings and restarts, while others can still call', async (t) => {
  const { a, b, pair, client, requests, send, settle } = await fixture(t);
  const c = client('c');
  await pair();
  await pair(c, b, 'Hill House');
  const [one, two] = b.view.contacts;
  await a.act('call', { id: a.view.contacts[0].id });
  const gate = Promise.withResolvers();
  b.request = async (body) => {
    if (body.action === 'poll') await gate.promise;
    return send(body);
  };
  const waiting = b.step();
  await b.act('silence', { id: one.id, value: true });
  gate.resolve();
  await waiting;
  assert.equal(b.view.state, 'idle');
  assert.equal(b.view.contacts[0].silenced, true);
  b.close();
  const tv = client('b');
  assert.deepEqual(tv.view.contacts, [{ ...one, silenced: true }, two]);
  await c.act('call', { id: c.view.contacts[0].id });
  await tv.step();
  assert.equal(requests.at(-1).tickets.length, 1);
  assert.equal(tv.view.contactId, two.id);
  await tv.act('decline', { id: two.id, inviteId: tv.view.inviteId });
  await a.act('cancel');
  await settle();
  await tv.act('silence', { id: two.id, value: true });
  const before = requests.length;
  await tv.step(); // queued callback was canceled by the settings change
  assert.equal(requests.length, before);
  await tv.act('call', { id: one.id });
  await a.step();
  assert.equal(a.view.state, 'incoming');
  await a.act('decline', { id: a.view.contactId, inviteId: a.view.inviteId });
  await settle();
  await tv.act('cancel');
  await tv.act('availability', { value: false });
  await tv.act('silence', { id: one.id, value: false });
  assert.equal(tv.view.available, false);
  assert.equal(tv.view.contacts[0].silenced, false);
  await tv.act('availability', { value: true });
  await a.act('call', { id: a.view.contacts[0].id });
  await tv.step();
  assert.equal(tv.view.contactId, one.id);
  assert.doesNotMatch(JSON.stringify(requests), /silenced|silence/);
});

test('incoming call preferences cannot be smuggled through a rename or invalid command', async (t) => {
  const { pair, a } = await fixture(t);
  await pair();
  const { id } = a.view.contacts[0];
  await a.act('silence', { id, value: true });
  await a.act('silence', { id, value: 'false' });
  await a.act('silence', { id: 'missing', value: false });
  await a.act('rename', { id, name: 'Family', avatar: 1, silenced: false });
  assert.equal(a.view.contacts[0].silenced, true);
});

test('a stale ring cannot hide a second household that is calling', async (t) => {
  const { a, b, client, pair, send } = await fixture(t);
  const c = client('c');
  await pair();
  await pair(c, b, 'Hill House');
  const [one, two] = b.view.contacts;
  await a.act('call', { id: a.view.contacts[0].id });
  await b.step();
  assert.equal(b.view.contactId, one.id);
  // A lost hangup leaves the broker offering the already seen invitation.
  b.request = async (body) =>
    body.action === 'end' ? { state: 'ended' } : send(body);
  await b.act('decline', { id: one.id, inviteId: b.view.inviteId });
  await c.act('call', { id: c.view.contacts[0].id });
  await b.step();
  assert.equal(b.view.state, 'idle');
  await b.step();
  assert.equal(b.view.contactId, two.id);
  assert.equal(b.views.filter((v) => v.state === 'incoming').length, 2);
  assert.equal(b.launches.length, 0);
});

test('one failed hang-up cannot keep another interrupted room and its passes open', async (t) => {
  const { a, b, client, pair, send, settle, grants } = await fixture(t);
  const c = client('c');
  await pair();
  await pair(c, b, 'Hill House');
  const stale = new Set();
  b.request = async (body) => {
    if (body.action !== 'end') return send(body);
    stale.add(body.id);
    throw Error('offline');
  };
  for (const caller of [a, c]) {
    await caller.act('call-fallback', savedId(caller));
    await b.step();
    assert.equal(b.view.state, 'incoming');
    await b.act('answer-fallback', { id: b.view.contactId, inviteId: b.view.inviteId });
    await caller.step();
    assert.equal(caller.launches.length, 1);
    await b.act('finished', { ok: true });
    await settle();
  }
  assert.equal(stale.size, 2);
  assert.equal(fs.readdirSync(grants).length, 4);
  b.close();
  const tv = client('b');
  const [first] = stale;
  let rejectFirst = true;
  let attempts = 0;
  tv.request = async (body) => {
    if (body.action === 'end') {
      attempts++;
      if (rejectFirst && body.id === first) throw Error('unavailable');
    }
    return send(body);
  };
  for (const remaining of [4, 2, 2, 0]) {
    if (!remaining) rejectFirst = false;
    const before = attempts;
    await tv.step();
    await settle();
    assert.equal(attempts, before + 1);
    assert.equal(fs.readdirSync(grants).length, remaining);
    assert.equal(tv.view.state, 'idle');
  }
  await tv.step();
  await settle();
  assert.equal(attempts, 4);
  assert.equal(tv.launches.length, 0);
});

test('after both TVs go offline mid-call, a restart and redial clear only the old room', async (t) => {
  const { a, b, client, pair, send, settle, grants, requests } =
    await fixture(t);
  await pair();
  const id = a.view.contacts[0].id;
  for (const tv of [a, b]) await tv.act('relay', { value: true });
  await a.act('call', { id });
  await b.step();
  await b.act('answer', { id: b.view.contactId, inviteId: b.view.inviteId });
  await a.step();
  assert.equal(fs.readdirSync(grants).length, 2);
  const oldRoom = a.launches[0].profile.token;
  for (const tv of [a, b]) {
    tv.request = async () => {
      throw Error('network lost');
    };
    tv.close();
  }
  await settle();
  const caller = client('a');
  const guest = client('b');
  // Redial before the next idle poll. Relay consent has changed.
  await caller.act('relay', { value: false });
  await caller.act('call', { id });
  assert.equal(caller.view.state, 'calling');
  assert.equal(fs.readdirSync(grants).length, 0);
  const oldEnd = requests.find((r) => r.action === 'end');
  assert.ok(oldEnd);
  assert.ok(!JSON.stringify(caller.views).includes(oldEnd.id));
  await guest.step();
  assert.equal(guest.view.state, 'incoming');
  assert.equal(guest.launches.length, 0);
  await guest.act('answer', {
    id: guest.view.contactId,
    inviteId: guest.view.inviteId,
  });
  await caller.step();
  await send(oldEnd);
  assert.equal(caller.view.state, 'active');
  assert.notEqual(caller.launches[0].profile.token, oldRoom);
  assert.equal(
    caller.launches[0].profile.token,
    guest.launches[0].profile.token,
  );
  assert.equal(caller.launches[0].profile.pass, undefined);
  assert.equal(guest.launches[0].profile.pass, undefined);
});

for (const scenario of ['private', 'group', 'offline', 'pending'])
  test('forget after a lost hang-up | ' + scenario, async (t) => {
    const group = scenario === 'group';
    const env = group ? await savedTrio(t) : await fixture(t);
    const { a, b, client, send, settle, grants } = env;
    if (!group) await env.pair();
    const tvs = group ? env.all : [a, b];
    await a.act(group ? 'call-group-relay' : 'call-fallback', savedId(a));
    await b.step();
    if (group) {
      await tvs[2].step();
      await answerGroup(b, true);
      await answerGroup(tvs[2], true);
      await b.step();
    } else {
      await b.act('answer-fallback', {
        ...savedId(b),
        inviteId: b.view.inviteId,
      });
    }
    await a.step();
    assert.equal(fs.readdirSync(grants).length, tvs.length);
    for (const tv of tvs) {
      tv.request = async () => {
        throw Error('offline');
      };
      tv.close();
    }
    await settle();

    // Only one TV returns. Forget must work without another poll, even
    // offline. An in-flight cleanup can finish after the row vanishes.
    const tv = client('b');
    const saved = savedId(tv);
    const hold = Promise.withResolvers();
    const ends = [];
    tv.request = async (body) => {
      if (body.action === 'end') {
        ends.push(body);
        if (scenario === 'offline') throw Error('offline');
        if (scenario === 'pending') await hold.promise;
      }
      return send(body);
    };
    if (scenario === 'pending') await tv.step();
    else await tv.act('availability', { value: false });
    await tv.act('forget', saved);
    assert.deepEqual(tv.view.contacts, []);
    assert.equal(tv.view.state, 'idle');
    hold.resolve();
    await settle();
    assert.equal(ends.length, 1);
    if (scenario !== 'offline') assert.deepEqual(fs.readdirSync(grants), []);
    await tv.act('forget', saved);
    assert.equal(ends.length, 1);
    tv.close();
    assert.deepEqual(client('b').view.contacts, []);
  });

test('interrupted TV cleanup respects silence and a cancelled redial', async (t) => {
  const { a, b, client, pair, requests, send, settle } = await fixture(t);
  await pair();
  const id = a.view.contacts[0].id;
  await a.act('call', { id });
  await b.step();
  await b.act('answer', { id: b.view.contactId, inviteId: b.view.inviteId });
  await a.step();
  a.request = async () => {
    throw Error('offline');
  };
  await a.act('finished', { ok: true });
  await settle();
  await a.act('silence', { id, value: true });
  a.close();
  const tv = client('a');
  const before = requests.length;
  assert.equal(tv.view.contacts[0].silenced, true);
  await tv.act('availability', { value: false });
  assert.equal(requests.length, before);
  let unblock;
  const barrier = new Promise((resolve) => {
    unblock = resolve;
  });
  tv.request = async (body) => {
    assert.equal(body.action, 'end');
    await barrier;
    return send(body);
  };
  const redial = tv.act('call', { id });
  assert.equal(tv.view.contactId, id);
  await tv.act('cancel');
  unblock();
  await redial;
  assert.equal(tv.view.state, 'idle');
  assert.equal(requests.length, before + 1);
  assert.equal(requests.at(-1).action, 'end');
  assert.equal(tv.launches.length, 0);
});

test('a lost confirmation or pairing reply still saves the same relationship on both TVs', async (t) => {
  const { a, b, pair, send, requests } = await fixture(t);
  let confirmLost = false,
    ticketLost = false;
  b.request = async (body) => {
    const result = await send(body);
    if (body.action === 'confirm' && !confirmLost) {
      confirmLost = true;
      throw Error('reply lost after approval');
    }
    if (result.state === 'paired' && !ticketLost) {
      ticketLost = true;
      throw Object.assign(Error('proxy interrupted'), { status: 502 });
    }
    return result;
  };
  await pair();
  assert.ok(confirmLost && ticketLost);
  for (const action of ['create', 'join'])
    assert.equal(requests.filter((r) => r.action === action).length, 1);
  for (const tv of [a, b]) {
    assert.equal(tv.view.contacts.length, 1);
    assert.equal(tv.launches.length, 0);
  }
  await a.act('call', { id: a.view.contacts[0].id });
  await b.step();
  assert.equal(b.view.state, 'incoming');
});

test('a lost answer and caller status reply reuse a single approved call and relay pass pair', async (t) => {
  const { a, b, pair, send, requests, grants } = await fixture(t);
  await pair();
  for (const tv of [a, b]) await tv.act('relay', { value: true });
  await a.act('call', { id: a.view.contacts[0].id });
  await b.step();
  for (const tv of [a, b]) {
    let lost = false;
    tv.request = async (body) => {
      const result = await send(body);
      if (result.state === 'connected' && !lost) {
        lost = true;
        throw Error('lost connected reply');
      }
      return result;
    };
  }
  await b.act('answer', { id: b.view.contactId, inviteId: b.view.inviteId });
  await a.step();
  for (const tv of [a, b]) assert.equal(tv.launches.length, 1);
  assert.equal(a.launches[0].profile.token, b.launches[0].profile.token);
  assert.equal(fs.readdirSync(grants).length, 2);
  assert.equal(requests.filter((r) => r.action === 'ring').length, 1);
  for (const action of ['answer', 'status']) {
    const sent = requests.filter((r) => r.action === action);
    assert.equal(sent.length, 2);
    assert.deepEqual(sent[0], sent[1]);
  }
});

test('Back while recovering a lost answer stops the retry and launches nothing', async (t) => {
  const { a, b, pair, send, requests, settle } = await fixture(t);
  await pair();
  await a.act('call', { id: a.view.contacts[0].id });
  await b.step();
  let dropped;
  const lost = new Promise((resolve) => {
    dropped = resolve;
  });
  b.request = async (body) => {
    const result = await send(body);
    if (body.action === 'answer') {
      dropped();
      throw Error('no answer reply');
    }
    return result;
  };
  const pickingUp = b.act('answer', {
    id: b.view.contactId,
    inviteId: b.view.inviteId,
  });
  await lost;
  await new Promise((resolve) => setImmediate(resolve));
  await b.act('cancel');
  await pickingUp;
  await settle();
  await a.step();
  assert.equal(b.view.state, 'idle');
  assert.equal(a.view.state, 'error');
  assert.equal(requests.filter((r) => r.action === 'answer').length, 1);
  assert.equal(a.launches.length + b.launches.length, 0);
});

test('network loss leaves time to ring after Wi-Fi returns without a manual check', async (t) => {
  const { a, b, pair, send, requests } = await fixture(t);
  await pair();
  b.request = async () => {
    throw Object.assign(Error('offline'), { code: 'ENETUNREACH' });
  };
  for (const delay of [8000, 16000, 16000, 16000]) {
    await b.step();
    assert.equal(b.delay, delay);
  }
  assert.equal(b.view.online, false);
  await a.act('call', savedId(a));
  b.request = send;
  await b.step();
  assert.equal(b.view.state, 'incoming');
  assert.equal(b.launches.length, 0);
  assert.equal(
    requests.some((r) => ['check', 'answer'].includes(r.action)),
    false,
  );
});

test('network sleep cannot surface a stale ring after the caller hung up', async (t) => {
  const { a, b, pair, send, settle } = await fixture(t);
  await pair();
  await a.act('call', savedId(a));
  b.request = async (body) => {
    const result = await send(body);
    if (body.action === 'poll') {
      await a.act('cancel');
      b.sleep(61000);
    }
    return result;
  };
  await b.step();
  assert.equal(b.view.state, 'idle');
  assert.equal(b.delay, 4000);
  b.request = send;
  await settle();
  await a.act('call', savedId(a));
  await b.step();
  assert.equal(b.view.state, 'incoming');
  assert.equal(b.launches.length, 0);
});

test('a delayed poll leaves a live ring available for a fresh read', async (t) => {
  const { a, b, pair, send } = await fixture(t);
  await pair();
  await a.act('call', savedId(a));
  b.request = async (body) => {
    const result = await send(body);
    b.sleep(8001);
    return result;
  };
  await b.step();
  assert.equal(b.view.state, 'idle');
  b.request = send;
  await b.step();
  assert.equal(b.view.state, 'incoming');
  assert.equal(b.launches.length, 0);
});

for (const recovery of ['dial', 'pair'])
  test('successful ' + recovery + ' resets the listener after an outage', async (t) => {
    const { a, b, client, pair, send, settle } = await fixture(t);
    await pair();
    b.request = async () => {
      throw Object.assign(Error('busy'), { status: 429 });
    };
    for (let i = 0; i < 4; i++) await b.step();
    assert.equal(b.delay, 60000);
    b.request = send;
    if (recovery === 'dial') {
      await b.act('call', savedId(b));
      await b.act('cancel');
    } else {
      await pair(client('c'), b, 'Summer House');
    }
    await settle();
    assert.equal(b.delay, 4000);
    await a.act('call', savedId(a));
    await b.step();
    assert.equal(b.view.state, 'incoming');
    assert.equal(b.launches.length, 0);
  });

test('a successful service check resumes polling promptly after a long outage', async (t) => {
  const { a, b, pair, requests, send } = await fixture(t);
  await pair();
  b.request = async () => {
    throw Error('offline');
  };
  for (let i = 0; i < 4; i++) await b.step();
  assert.equal(b.delay, 60000);
  await a.act('call', savedId(a));
  await b.act('check');
  assert.equal(b.delay, 60000);
  b.request = send;
  await b.act('check');
  assert.equal(b.view.serviceCheck, 'relay');
  assert.equal(requests.at(-1).action, 'check');
  assert.equal(b.delay, 4000);
  await b.step();
  assert.equal(b.view.state, 'incoming');
  assert.equal(b.launches.length, 0);
  assert.equal(requests.filter((r) => r.action === 'ring').length, 1);
});

test('a simultaneous service check leaves an in-flight poll alone', async (t) => {
  const { a, b, pair, send } = await fixture(t);
  await pair();
  b.request = async () => {
    throw Error('offline');
  };
  await b.step();
  await a.act('call', savedId(a));
  const gate = Promise.withResolvers();
  b.request = async (body) => {
    if (body.action === 'poll') await gate.promise;
    return send(body);
  };
  const reading = b.step();
  await b.act('check');
  assert.equal(b.delay, undefined);
  gate.resolve();
  await reading;
  assert.equal(b.view.state, 'incoming');
  assert.equal(b.delay, 1500);
});

for (const action of ['answer', 'status']) {
  test(
    'sleep across a saved call deadline during ' +
      action +
      ' cannot open the helper',
    async (t) => {
      const { a, b, pair, send, settle, grants } = await fixture(t);
      await pair();
      const suspended = action === 'answer' ? b : a;
      suspended.request = async (body) => {
        const result = await send(body);
        if (body.action === action && result.state === 'connected')
          suspended.sleep(60001);
        return result;
      };
      await a.act('call-fallback', savedId(a));
      await b.step();
      await b.act('answer-fallback', {
        ...savedId(b),
        inviteId: b.view.inviteId,
      });
      if (action === 'status') await a.step();
      await settle();
      assert.equal(suspended.launches.length, 0);
      assert.equal(suspended.view.state, 'error');
      assert.deepEqual(fs.readdirSync(grants), []);
    },
  );
}

for (const [action, kind] of [
  ['create', 'pair'],
  ['create-trio', 'direct'],
  ['create-relay-trio', 'relay'],
  ['create-saved-trio', 'save'],
]) {
  test('invitation keeps the original clock and purpose | ' + action, async (t) => {
    const { a, send } = await fixture(t);
    await a.act('enable');
    a.request = async (body) => {
      const response = await send(body);
      if (body.action === action) a.sleep(90000);
      return response;
    };
    const started = Date.now();
    await a.act(action);
    assert.equal(a.view.codeKind, kind);
    assert.ok(a.view.codeUntil >= started + 300000);
    assert.ok(a.view.codeUntil <= Date.now() + 300000);
    await a.act('cancel');
    assert.equal(a.view.codeUntil, undefined);
    assert.equal(a.view.codeKind, undefined);
  });
}

for (const action of ['create', 'create-saved-trio']) {
  test(
    'an invitation delayed across sleep never shows a stale code | ' + action,
    async (t) => {
      const { a, send, requests } = await fixture(t);
      await a.act('enable');
      a.request = async (body) => {
        const reply = await send(body);
        if (body.action === action) a.sleep(300001);
        return reply;
      };
      await a.act(action);
      assert.equal(a.view.state, 'error');
      assert.equal(a.view.message, 'That code expired. Get a new one.');
      assert.equal(
        a.views.some((v) => !!v.code),
        false,
      );
      assert.equal(requests.at(-1).action, 'cancel');
    },
  );
}

test('confirm after sleep cannot send an expired comparison', async (t) => {
  const { a, b, requests } = await fixture(t);
  for (const tv of [a, b]) await tv.act('enable');
  await a.act('create');
  await b.act('join', { code: a.view.code });
  await a.step();
  assert.equal(a.view.state, 'verify');
  a.sleep(300001);
  await a.act('confirm', { name: 'One', avatar: 1, safety: a.view.safety });
  assert.equal(a.view.state, 'error');
  assert.equal(
    requests.some((r) => r.action === 'confirm'),
    false,
  );
});

test('an expired comparison cannot accept delayed credentials', async (t) => {
  const { a, b, send, requests } = await fixture(t);
  for (const tv of [a, b]) await tv.act('enable');
  await a.act('create');
  await b.act('join', { code: a.view.code });
  await a.step();
  await b.step();
  const safety = a.view.safety;
  await a.act('confirm', { name: 'One', avatar: 1, safety });
  await b.act('confirm', { name: 'Two', avatar: 2, safety });
  a.request = async (body) => {
    const reply = await send(body);
    if (body.action === 'pair') a.sleep(300001);
    return reply;
  };
  await a.step();
  assert.equal(a.view.contacts.length, 0);
  assert.equal(a.view.state, 'error');
  assert.equal(requests.filter((r) => r.action === 'confirm').length, 2);
});

test('TV connection check is explicit, anonymous and independent of call permissions', async (t) => {
  const { a, b, pair, requests, grants } = await fixture(t);
  await a.act('check');
  assert.equal(requests.length, 0);
  await a.act('enable');
  await a.act('check');
  assert.equal(a.view.serviceCheck, 'relay');
  assert.deepEqual(requests, [{ action: 'check' }]);
  assert.deepEqual(fs.readdirSync(grants), []);
  assert.equal(a.view.relay, false);
  await pair();
  await b.act('availability', { value: false });
  const count = requests.length;
  await b.act('check', { id: b.view.contacts[0].id, relay: true });
  assert.deepEqual(requests.slice(count), [{ action: 'check' }]);
  assert.equal(b.view.available, false);
  assert.equal(b.view.relay, false);
  assert.equal(b.launches.length, 0);
});

test('TV connection check reports only fixed outcomes and cannot overwrite a call or disabled profile', async (t) => {
  const { a, b, pair, send } = await fixture(t);
  await pair();
  for (const [reply, result] of [
    [{ time: Date.now(), relay: false }, 'direct'],
    [{ time: Date.now() - 300000, relay: true }, 'clock'],
    [{ time: 'PRIVATE', relay: true }, 'offline'],
    [403, 'restricted'],
    [429, 'busy'],
    [502, 'offline'],
  ]) {
    a.request = async () => {
      if (typeof reply === 'number')
        throw Object.assign(Error('PRIVATE'), { status: reply });
      return reply;
    };
    await a.act('check');
    assert.equal(a.view.serviceCheck, result);
    assert.doesNotMatch(JSON.stringify(a.view), /PRIVATE/);
  }
  let resolve,
    checks = 0;
  a.request = (body) =>
    body.action === 'check'
      ? new Promise((done) => {
          checks++;
          resolve = done;
        })
      : send(body);
  const pending = a.act('check');
  await a.act('check');
  assert.equal(checks, 1);
  assert.equal(a.view.serviceCheck, 'checking');
  await b.act('call', { id: b.view.contacts[0].id });
  await a.step();
  assert.equal(a.view.state, 'incoming');
  resolve({ time: Date.now(), relay: true });
  await pending;
  assert.equal(a.view.state, 'incoming');
  assert.ok(!a.view.serviceCheck);
  await a.act('decline', { id: a.view.contactId, inviteId: a.view.inviteId });
  const late = a.act('check');
  await a.act('disable');
  resolve({ time: Date.now(), relay: false });
  await late;
  assert.equal(a.view.enabled, false);
  assert.ok(!a.view.serviceCheck);
});

test('a one-time trio needs three matching approvals and leaves no saved relationships', async (t) => {
  const { a, b, client, send, requests } = await fixture(t);
  const c = client('c');
  const all = [a, b, c];
  for (const tv of all) await tv.act('enable');
  await a.act('create-trio');
  assert.equal(a.view.state, 'trioInvite');
  const code = a.view.code;
  const key = randomBytes(32).toString('hex');
  await assert.rejects(send({ action: 'join', key, code }), { status: 410 });
  await b.act('join-trio', { code });
  await a.step();
  assert.equal(a.view.state, 'trioInvite');
  await c.act('join-trio', { code });
  await assert.rejects(send({ action: 'join-trio', key, code }), {
    status: 410,
  });
  for (const tv of all) await tv.step();
  const safety = a.view.safety;
  assert.match(safety, /^\d{8}$/);
  const approve = (tv) =>
    tv.act('approve-trio', { id: tv.view.contactId, safety });
  for (const tv of all) {
    assert.equal(tv.view.state, 'trioVerify');
    assert.equal(tv.view.safety, safety);
    await tv.act('approve-trio', { id: 'old', safety });
    assert.equal(tv.view.state, 'trioVerify');
  }
  await approve(a);
  await approve(b);
  await a.step();
  assert.equal(a.view.state, 'trioWaiting');
  assert.equal(a.launches.length, 0);
  await approve(c);
  const keys = requests
    .filter(
      (r) => ['create-trio', 'join-trio'].includes(r.action) && r.key !== key,
    )
    .map((r) => r.key);
  for (const tv of all) {
    await tv.step();
    assert.equal(tv.view.state, 'active');
    assert.equal(tv.launches.length, 1);
    const { profile, trio } = tv.launches[0];
    assert.equal(trio, true);
    assert.deepEqual(profile.groupKeys, keys);
    assert.equal(profile.token, a.launches[0].profile.token);
    assert.equal(profile.pass, undefined);
    assert.equal(profile.peerKey, undefined);
  }
  for (const tv of all) {
    await tv.act('finished', { ok: true });
    assert.equal(tv.view.state, 'idle');
    assert.deepEqual(tv.view.contacts, []);
  }
  assert.equal(
    new Set(all.map((tv) => tv.launches[0].profile.signingKey)).size,
    3,
  );
});

test('each TV pins its temporary relay decision independently of saved preferences', async (t) => {
  const { a, b, client, send, settle } = await fixture(t);
  const c = client('c');
  for (const tv of [a, b, c]) await tv.act('enable');
  for (const change of ['upgrade', 'downgrade', 'missing', 'other']) {
    const relay = change !== 'upgrade';
    await a.act(relay ? 'create-relay-trio' : 'create-trio');
    for (const tv of [b, c]) await tv.act('join-trio', { code: a.view.code });
    for (const tv of [a, b, c]) {
      await tv.step();
      const { state, contactId, safety } = tv.view;
      assert.equal(state, relay ? 'relayVerify' : 'trioVerify');
      await tv.act(relay ? 'approve-trio' : 'approve-relay-trio', {
        id: contactId,
        safety,
      });
      assert.equal(tv.view.state, state);
      await tv.act(relay ? 'approve-relay-trio' : 'approve-trio', {
        id: contactId,
        safety,
      });
    }
    a.request = async (body) => {
      const result = await send(body);
      if (body.action === 'trio') {
        assert.equal(result.state, 'ready');
        if (change === 'upgrade') result.relay = true;
        if (change === 'downgrade') delete result.relay;
        if (change === 'missing' || change === 'downgrade') delete result.pass;
        if (change === 'other')
          result.pass.address = 'turns:elsewhere.example:5349';
      }
      return result;
    };
    await a.step();
    await settle();
    assert.equal(a.view.state, 'error');
    assert.equal(a.launches.length, 0);
    a.request = send;
    for (const tv of [a, b, c]) await tv.act('cancel');
    await settle();
  }
});

test('Back at trio review revokes the invitation for everyone', async (t) => {
  const { a, b, client, settle } = await fixture(t);
  const c = client('c');
  for (const tv of [a, b, c]) await tv.act('enable');
  await a.act('create-trio');
  for (const tv of [b, c]) await tv.act('join-trio', { code: a.view.code });
  for (const tv of [a, b, c]) await tv.step();
  await a.act('approve-trio', { id: a.view.contactId, safety: a.view.safety });
  await b.act('cancel');
  await settle();
  await a.step();
  await c.step();
  assert.equal(a.view.state, 'error');
  assert.equal(c.view.state, 'error');
  for (const tv of [a, b, c]) assert.equal(tv.launches.length, 0);
});

test('temporary approval cannot authorize a changed roster or survive a cancelled reply', async (t) => {
  const { a, b, client, send, settle } = await fixture(t);
  const c = client('c');
  for (const tv of [a, b, c]) await tv.act('enable');
  await a.act('create-trio');
  for (const tv of [b, c]) await tv.act('join-trio', { code: a.view.code });
  for (const tv of [a, b, c]) await tv.step();
  const approve = (tv) =>
    tv.act('approve-trio', { id: tv.view.contactId, safety: tv.view.safety });
  for (const tv of [a, b, c]) await approve(tv);
  // Hold a valid final response until Back has retired this attempt.
  const ready = Promise.withResolvers();
  const reply = Promise.withResolvers();
  a.request = async (body) => {
    const result = await send(body);
    if (body.action === 'trio') {
      ready.resolve();
      await reply.promise;
    }
    return result;
  };
  const delayed = a.step();
  await ready.promise;
  b.request = async (body) => {
    const result = await send(body);
    if (body.action === 'trio') result.roster.reverse();
    return result;
  };
  await b.step();
  assert.equal(b.view.state, 'error');
  await a.act('cancel');
  reply.resolve();
  await delayed;
  await settle();
  await c.step();
  assert.equal(c.view.state, 'error');
  assert.equal(a.view.state, 'idle');
  for (const tv of [a, b, c]) assert.equal(tv.launches.length, 0);
});

async function savedTrio(t) {
  const env = await fixture(t);
  const { a, b, client, requests } = env;
  const all = [a, b, client('c')];
  for (const tv of all) await tv.act('enable');
  await a.act('create-saved-trio');
  assert.equal(a.view.state, 'trioInvite');
  for (const tv of all.slice(1))
    await tv.act('join-trio', { code: a.view.code });
  for (const tv of all) await tv.step();
  for (const tv of all) {
    assert.equal(tv.view.state, 'saveTrioVerify');
    assert.equal(tv.view.safety, a.view.safety);
    const fields = { id: tv.view.contactId, safety: tv.view.safety };
    await tv.act('approve-trio', fields);
    assert.equal(tv.view.state, 'saveTrioVerify');
    await tv.act('save-trio', fields);
    assert.equal(tv.view.contacts.length, 0);
  }
  for (const tv of all) {
    await tv.step();
    assert.equal(tv.view.state, 'idle');
    assert.equal(tv.view.contacts[0].group, true);
    assert.equal(tv.launches.length, 0);
    assert.doesNotMatch(
      JSON.stringify(tv.views),
      /ticket|signingKey|groupKeys/,
    );
  }
  assert.doesNotMatch(
    JSON.stringify(requests),
    /Family group|signingKey|avatar/,
  );
  return { ...env, all };
}
const savedId = (tv) => ({ id: tv.view.contacts[0].id });
const answerGroup = (tv, relay = false) =>
  tv.act(relay ? 'answer-group-relay' : 'answer-group', {
    ...savedId(tv),
    inviteId: tv.view.inviteId,
  });

for (const group of [false, true])
  test(
    'a missing ring receipt recovers one invitation for a saved ' +
      (group ? 'group' : 'pair'),
    async (t) => {
      const env = group ? await savedTrio(t) : await fixture(t);
      const { a, b, send, requests, grants } = env;
      if (!group) await env.pair();
      const host = group ? env.all[2] : a;
      const ring = group ? 'ring-group' : 'ring';
      host.request = async (body) => {
        const result = await send(body);
        if (body.action === ring) throw Error('Wi-Fi dropped after sending');
        return result;
      };
      await host.act(group ? 'call-group-relay' : 'call', savedId(host));
      assert.equal(host.view.state, 'calling');
      assert.equal(requests.filter((r) => r.action === ring).length, 1);
      assert.equal(requests.filter((r) => r.action === 'find-ring').length, 1);
      await b.step();
      assert.equal(b.view.state, 'incoming');
      if (group) {
        await a.step();
        await answerGroup(b, true);
        await host.step();
        assert.equal(host.view.state, 'calling');
        assert.equal(fs.readdirSync(grants).length, 0);
        await answerGroup(a, true);
        await b.step();
      } else
        await b.act('answer', { ...savedId(b), inviteId: b.view.inviteId });
      await host.step();
      for (const tv of group ? env.all : [a, b]) {
        assert.equal(tv.launches.length, 1);
        assert.equal(
          tv.launches[0].profile.token,
          host.launches[0].profile.token,
        );
      }
      assert.equal(fs.readdirSync(grants).length, group ? 3 : 0);
    },
  );

for (const delay of ['ring', 'find-ring'])
  test(
    'Back during ' + delay + ' withdraws that invitation and starts no call',
    async (t) => {
      const { a, b, pair, send, settle, requests } = await fixture(t);
      await pair();
      const delayed = Promise.withResolvers();
      const release = Promise.withResolvers();
      a.request = async (body) => {
        const result = await send(body);
        if (body.action === delay) {
          delayed.resolve();
          await release.promise;
        }
        if (body.action === 'ring') throw Error('dropped response');
        return result;
      };
      const pending = a.act('call', savedId(a));
      await Promise.race([delayed.promise, pending]);
      assert.equal(a.view.state, 'calling');
      await b.step();
      assert.equal(b.view.state, 'incoming');
      await a.act('cancel');
      release.resolve();
      await pending;
      await settle();
      // The caller withdraws first. The receiver also acknowledges cleanup
      // after noticing the withdrawn invitation on its next status check.
      assert.equal(requests.filter((r) => r.action === 'end').length, 1);
      await b.step();
      for (const tv of [a, b]) {
        assert.equal(tv.launches.length, 0);
        assert.equal(tv.view.state, 'idle');
      }
    },
  );

test('ring lookup cannot create a missed invitation or retry a denial', async (t) => {
  const { a, b, pair, requests, send } = await fixture(t);
  await pair();
  for (const status of [504, 403]) {
    a.request = async (body) => {
      if (body.action === 'ring')
        throw Object.assign(Error('lost'), { status });
      return send(body);
    };
    await a.act('call', savedId(a));
    assert.equal(a.view.state, 'error');
    assert.equal(requests.filter((r) => r.action === 'find-ring').length, 1);
    await b.step();
    assert.equal(b.view.state, 'idle');
    await a.act('cancel');
  }
});

test('crossed private calls present the signed invitation and require a new route decision', async (t) => {
  const { a, b, client, pair, requests, grants } = await fixture(t);
  await pair(client('c'), b, 'Hill House');
  await pair();
  const id = b.view.contacts[1].id;
  await a.act('call-fallback', savedId(a));
  await b.act('call-fallback', { id });
  assert.equal(b.view.state, 'incoming');
  assert.equal(b.view.contactId, id);
  assert.equal(b.view.relayOffered, true);
  assert.equal(requests.at(-1).action, 'poll');
  assert.deepEqual(requests.at(-1).tickets, [requests.at(-2).ticket]);
  assert.equal(b.launches.length, 0);
  assert.equal(
    requests.some((r) => r.action === 'answer'),
    false,
  );
  await b.act('answer', { id, inviteId: b.view.inviteId });
  await a.step();
  for (const tv of [a, b]) {
    assert.equal(tv.launches.length, 1);
    assert.equal(!!tv.launches[0].profile.pass, false);
  }
  assert.equal(fs.readdirSync(grants).length, 0);
});

test('crossed group calls preserve the first caller, route and both approvals', async (t) => {
  const {
    a,
    b,
    all: [, , c],
  } = await savedTrio(t);
  await c.act('call-group-relay', savedId(c));
  await a.act('call-group', savedId(a));
  await b.step();
  for (const tv of [a, b]) {
    assert.equal(tv.view.state, 'incoming');
    assert.equal(tv.view.callerSeat, 3);
    assert.equal(tv.view.groupRelay, true);
  }
  await answerGroup(a);
  await answerGroup(b, true);
  await c.step();
  assert.equal(c.launches.length, 0);
  await answerGroup(a, true);
  await b.step();
  await c.step();
  for (const tv of [a, b, c]) assert.equal(tv.launches.length, 1);
});

for (const scenario of [
  'silenced',
  'unavailable',
  'bad index',
  'changed offer',
  'expired poll',
  'sleep across call',
  'cancel',
  'offline',
]) {
  test('crossed calls respect ' + scenario, async (t) => {
    const { a, b, pair, send, requests } = await fixture(t);
    await pair();
    if (scenario === 'silenced')
      await b.act('silence', { ...savedId(b), value: true });
    if (scenario === 'unavailable')
      await b.act('availability', { value: false });
    await a.act('call', savedId(a));
    const start = requests.length;
    b.request = async (body) => {
      const reply = await send(body);
      if (body.action === 'poll') {
        if (scenario === 'bad index') reply.index = 1;
        if (scenario === 'changed offer') reply.relay = true;
        if (scenario === 'expired poll') b.sleep(8001);
        if (scenario === 'sleep across call') b.sleep(60001);
        if (scenario === 'cancel') await b.act('cancel');
        if (scenario === 'offline') throw Error('offline');
      }
      return reply;
    };
    await b.act('call', savedId(b));
    assert.deepEqual(
      requests.slice(start).map((r) => r.action),
      ['silenced', 'unavailable'].includes(scenario)
        ? ['ring']
        : ['ring', 'poll'],
    );
    assert.equal(b.view.state, scenario === 'cancel' ? 'idle' : 'error');
    assert.equal(b.launches.length, 0);
    assert.equal(
      b.views.some((v) => v.state === 'incoming'),
      false,
    );
  });
}

test('only the current TV attempt can finish a saved group after redial', async (t) => {
  const { all, requests, settle } = await savedTrio(t);
  const [a, b, c] = all;
  for (let i = 0; i < 2; i++) {
    const attempt = randomBytes(16).toString('hex');
    await a.act('call-group', { ...savedId(a), attempt });
    for (const guest of [b, c]) {
      await guest.step();
      await answerGroup(guest);
    }
    await a.step();
    await b.step();
    const launch = a.launches[i];
    const stale = i ? a.launches[0].attempt : '0'.repeat(32);
    await a.act('finished', { attempt: stale, ok: false });
    await a.act('cancel', { attempt: stale });
    assert.equal(a.view.state, 'active');
    assert.equal(launch.attempt, attempt);
    assert.ok(launch.until > Date.now());
    assert.ok(
      !JSON.stringify([a.views, requests, launch.profile]).includes(attempt),
    );
    // Cancel while the native window is still starting on the first try.
    await a.act(i ? 'finished' : 'cancel', { attempt, ok: true });
    assert.equal(a.view.state, 'idle');
    for (const guest of [b, c]) await guest.act('finished', { ok: true });
    await settle();
  }
});

test('only private anonymous seats belong to a saved group, never another relationship', async (t) => {
  const { all, client, pair } = await savedTrio(t);
  const [a] = all;
  await pair(a, client('d'));
  const { content, transport } = snapshot(a);
  assert.equal(content.entries.length, 2);
  const group = readPortableContent(
    content.garden,
    content.entries[0],
    'tv-group',
  );
  assert.deepEqual(group.value, { name: 'Family group', avatar: 3 });
  assert.equal(content.seats.length, 3);
  assert.equal(content.memberships.length, 3);
  const ids = new Set();
  for (const [i, member] of content.seats.entries()) {
    const seat = readPortableContent(content.garden, member, 'tv-seat');
    ids.add(seat.id);
    assert.deepEqual(seat.value, {
      seat: i + 1,
      mine: i + 1 === a.view.contacts[0].seat,
    });
    const edge = content.memberships[i];
    assert.deepEqual(edge, {
      id: edge.id,
      sourceId: group.id,
      targetId: seat.id,
      type: 'graft',
      kind: 'tv-member',
    });
  }
  assert.equal(ids.size, 3);
  assert.doesNotMatch(
    JSON.stringify(content),
    /ticket|signingKey|groupKeys|lastBySeat|[a-f0-9]{64}/,
  );
  assert.doesNotMatch(
    JSON.stringify(transport),
    /Family group|River House|avatar/,
  );
  await a.act('forget', savedId(a));
  const retained = snapshot(a);
  assert.deepEqual(retained.content.entries, [content.entries[1]]);
  assert.deepEqual(retained.transport.contacts, [transport.contacts[1]]);
  assert.deepEqual(retained.content.memberships, []);
  assert.deepEqual(retained.content.seats, []);
});

test('a failed TV adoption leaves the private file intact and no listener, then retries once', async (t) => {
  const { all, client, requests } = await savedTrio(t);
  const [a] = all;
  const original = snapshot(a);
  const { profile, transport, content } = original;
  const old = {
    profile,
    ...transport,
    contacts: [
      {
        ...transport.contacts[0],
        ...content.entries[0].value,
        silenced: true,
        lastBySeat: [12, 23, 34],
      },
    ],
  };
  a.close();
  const path = file(a);
  fs.writeFileSync(path, JSON.stringify(old));
  const count = requests.length;
  const rename = fs.renameSync;
  const interruption = t.mock.method(fs, 'renameSync', (from, to) => {
    if (to === path) throw Error('storage unavailable');
    rename(from, to);
  });
  const interrupted = client('a');
  assert.equal(interrupted.view.state, 'error');
  assert.equal(interrupted.delay, undefined);
  assert.deepEqual(snapshot(a), old);
  assert.deepEqual(fs.readdirSync(a.home), ['.crux-tv-gardens']);
  interruption.mock.restore();
  const adopted = client('a');
  assert.equal(adopted.view.contacts[0].silenced, true);
  assert.equal(adopted.view.contacts[0].seat, a.view.contacts[0].seat);
  const updated = snapshot(a);
  assert.deepEqual(updated.content, content);
  assert.deepEqual(updated.transport.contacts[0], {
    ...transport.contacts[0],
    silenced: true,
    lastBySeat: [12, 23, 34],
  });
  assert.equal(fs.statSync(path).mode & 0o777, 0o600);
  const ino = fs.statSync(path).ino;
  adopted.close();
  assert.deepEqual(client('a').view.contacts, adopted.view.contacts);
  assert.equal(fs.statSync(path).ino, ino);
  assert.equal(requests.length, count);
});

test('all 32 saved trios fit after adoption and a restart', async (t) => {
  const { all, client, requests } = await savedTrio(t);
  const [a] = all;
  a.close();
  const { profile, transport } = snapshot(a);
  const count = requests.length;
  const contacts = Array.from({ length: 32 }, (_, index) => ({
    ...transport.contacts[0],
    id: randomBytes(32).toString('base64url'),
    name: '家'.repeat(30) + String(index).padStart(2, '0'),
    avatar: 7,
    silenced: true,
  }));
  fs.writeFileSync(
    file(a),
    JSON.stringify({ profile, ...transport, contacts }),
  );
  const adopted = client('a');
  assert.equal(adopted.view.contacts.length, 32);
  adopted.close();
  const { content } = snapshot(a);
  assert.equal(content.seats.length, 96);
  assert.equal(content.memberships.length, 96);
  assert.equal(new Set(content.entries.map((item) => item.crux.id)).size, 32);
  assert.deepEqual(client('a').view.contacts, adopted.view.contacts);
  assert.equal(requests.length, count);
});

test('a damaged TV graph cannot poll, launch, or rewrite its private file', async (t) => {
  const { all, client, requests } = await savedTrio(t);
  const [a, b] = all;
  const original = snapshot(a);
  a.close();
  const count = requests.length;
  for (const damage of [
    (s) => (s.content = snapshot(b).content),
    (s) => (s.content.entries[0].dimension.type = 'graft'),
    (s) => (s.content.entries[0].value.signingKey = 'injected'),
    (s) => (s.content.seats[0].value.mine = !s.content.seats[0].value.mine),
    (s) => s.content.memberships.pop(),
    (s) =>
      (s.content.memberships[0].targetId = s.content.memberships[1].targetId),
    (s) => (s.transport.contacts[0].id = 'x'.repeat(43)),
    (s) => (s.transport.contacts[0].name = 'Conflicting name'),
    (s) => (s.transport.contacts[0].lastBySeat = [-1, 0, 0]),
  ]) {
    const altered = structuredClone(original);
    damage(altered);
    fs.writeFileSync(file(a), JSON.stringify(altered));
    const locked = client('a');
    assert.equal(locked.view.state, 'error');
    await locked.act('call-group', savedId(a));
    assert.equal(locked.delay, undefined);
    assert.deepEqual(locked.launches, []);
    assert.deepEqual(snapshot(a), altered);
  }
  assert.equal(requests.length, count);
});

test('a saved group survives restarts and can ring from any seat, only with two explicit answers', async (t) => {
  const { all, client, settle } = await savedTrio(t);
  all.forEach((tv) => tv.close());
  const tvs = ['a', 'b', 'c'].map(client);
  for (const [i, host] of tvs.entries()) {
    const relay = i === 1;
    const [b, c] = tvs.filter((tv) => tv !== host);
    await host.act('call', savedId(host));
    assert.equal(host.view.state, 'idle');
    await host.act(relay ? 'call-group-relay' : 'call-group', savedId(host));
    for (const guest of [b, c]) {
      await guest.step();
      assert.equal(guest.view.state, 'incoming');
      assert.equal(guest.view.groupRelay, relay);
      assert.equal(guest.view.callerSeat, i + 1);
      assert.equal(host.view.contacts[0].seat, i + 1);
      await answerGroup(guest, !relay);
      assert.equal(guest.view.state, 'incoming');
    }
    await answerGroup(b, relay);
    await host.step();
    await b.step();
    assert.equal(b.view.state, 'starting');
    assert.equal(host.view.state, 'calling');
    await answerGroup(c, relay);
    await b.step();
    await host.step();
    for (const tv of tvs) {
      assert.equal(tv.view.state, 'active');
      const { trio, profile } = tv.launches[i];
      assert.equal(trio, true);
      assert.equal(profile.groupKeys.length, 3);
      assert.equal(profile.token, host.launches[i].profile.token);
      assert.equal(!!profile.pass, relay);
      assert.equal(tv.view.relay, false);
      await tv.act('finished', { ok: true });
    }
    await settle();
  }
});
for (const interruption of ['cancel', 'sleep']) {
  test(
    'last group answer lost during ' +
      interruption +
      ' retires all passes before redial',
    async (t) => {
      const { all, send, settle, requests, grants } = await savedTrio(t);
      const [a, b, c] = all;
      await a.act('call-group-relay', savedId(a));
      await b.step();
      await c.step();
      await answerGroup(b, true);
      const stale = c.view.inviteId;
      const committed = Promise.withResolvers();
      const deliver = Promise.withResolvers();
      c.request = async (body) => {
        const response = await send(body);
        if (body.action === 'answer') {
          committed.resolve();
          await deliver.promise;
          if (interruption === 'cancel') throw Error('interrupted');
        }
        return response;
      };
      const answering = answerGroup(c, true);
      await committed.promise;
      assert.equal(fs.readdirSync(grants).length, 3);
      if (interruption === 'cancel') await c.act('cancel');
      else c.sleep(60001);
      deliver.resolve();
      await answering;
      await settle();
      assert.deepEqual(fs.readdirSync(grants), []);
      await a.step();
      await b.step();
      await settle();
      assert.equal(requests.filter((r) => r.action === 'answer').length, 2);
      for (const tv of all) {
        assert.equal(tv.launches.length, 0);
        await tv.act('cancel');
      }
      c.request = send;
      await a.act('call-group', savedId(a));
      await b.step();
      await c.step();
      assert.equal(c.view.state, 'incoming');
      assert.notEqual(c.view.inviteId, stale);
      await c.act('answer-group', { ...savedId(c), inviteId: stale });
      assert.equal(c.view.state, 'incoming');
      await answerGroup(b);
      await answerGroup(c);
      await a.step();
      await b.step();
      for (const tv of all) {
        assert.equal(tv.launches.length, 1);
        assert.equal(tv.launches[0].profile.pass, undefined);
      }
    },
  );
}

test('silencing or forgetting a group stops incoming calls and a decline retires everyone’s pending ring', async (t) => {
  const {
    all: [a, b, c],
    settle,
    requests,
  } = await savedTrio(t);
  await a.act('call-group', savedId(a));
  await b.step();
  await c.step();
  await answerGroup(b);
  await c.act('decline', { ...savedId(c), inviteId: c.view.inviteId });
  await settle();
  await a.step();
  await b.step();
  for (const tv of [a, b, c]) {
    assert.equal(tv.launches.length, 0);
    await tv.act('cancel');
  }
  await b.act('silence', { ...savedId(b), value: true });
  await c.act('forget', savedId(c));
  assert.equal(c.view.contacts.length, 0);
  await a.act('call-group', savedId(a));
  const n = requests.length;
  await b.step();
  await c.step();
  assert.equal(requests.length, n);
  assert.equal(b.view.state, 'idle');
  assert.equal(c.view.state, 'idle');
});

test('saved group invitations pin the caller and route, prevent replay on restart, and reject a relay downgrade', async (t) => {
  const {
    all: [a, b, c],
    client,
    send,
  } = await savedTrio(t);
  await a.act('call-group-relay', savedId(a));
  let captured;
  for (const key of ['relay', 'caller']) {
    b.request = async (body) => {
      const result = await send(body);
      if (body.action === 'poll') {
        captured = result;
        return { ...result, [key]: key === 'relay' ? false : 2 };
      }
      return result;
    };
    await b.step();
    assert.equal(b.view.state, 'idle');
  }
  b.request = send;
  await b.step();
  assert.equal(b.view.state, 'incoming');
  await c.step();
  await answerGroup(b, true);
  c.request = async (body) => {
    const result = await send(body);
    if (body.action === 'answer') delete result.pass;
    return result;
  };
  await answerGroup(c, true);
  assert.equal(c.view.state, 'error');
  assert.equal(c.launches.length, 0);
  b.close();
  const back = client('b');
  back.request = async (body) =>
    body.action === 'poll' ? captured : send(body);
  await back.step();
  assert.equal(back.view.state, 'idle');
  assert.equal(back.launches.length, 0);
});

for (const scenario of ['sleep', 'cancel', 'denied', 'lost twice']) {
  test(
    'a redial cannot ring after interrupted cleanup · ' + scenario,
    async (t) => {
      const { a, b, pair, settle, send, client } = await fixture(t);
      await pair();
      await a.act('call', savedId(a));
      await b.step();
      await b.act('answer', { ...savedId(b), inviteId: b.view.inviteId });
      await a.step();
      for (const tv of [a, b]) {
        tv.request = async () => {
          throw Error('offline');
        };
        tv.close();
      }
      await settle();
      const caller = client('a');
      const seen = [];
      caller.request = async (body) => {
        seen.push(body);
        if (body.action !== 'end') return send(body);
        if (scenario === 'sleep') {
          const reply = await send(body);
          caller.sleep(60001);
          return reply;
        }
        if (scenario === 'cancel') await caller.act('cancel');
        if (scenario === 'denied')
          throw Object.assign(Error(), { status: 403 });
        throw Error('connection lost');
      };
      await caller.act('call', savedId(caller));
      assert.deepEqual(
        seen.map((r) => r.action),
        scenario === 'lost twice' ? ['end', 'end'] : ['end'],
      );
      assert.deepEqual(seen.at(-1), seen[0]);
      assert.equal(caller.view.state, scenario === 'cancel' ? 'idle' : 'error');
      assert.equal(caller.launches.length, 0);
    },
  );
}

test('a saved group recovers after three interrupted owners and requires fresh answers', async (t) => {
  const { all, client, send, settle } = await savedTrio(t);
  const [a, b, c] = all;
  await c.act('call-group-relay', savedId(c));
  await a.step();
  await b.step();
  const old = a.view.inviteId;
  await answerGroup(a, true);
  await answerGroup(b, true);
  await c.step();
  await a.step();
  for (const tv of all) {
    assert.equal(tv.view.state, 'active');
    tv.request = async (body) => {
      if (body.action === 'end') throw Error('offline');
      return send(body);
    };
    tv.close();
  }
  await settle();
  const [first, second, third] = ['a', 'b', 'c'].map(client);
  const cleanup = [];
  third.request = async (request) => {
    cleanup.push(request);
    const reply = await send(request);
    if (cleanup.length === 1) throw Error('lost end receipt');
    return reply;
  };
  await third.act('call-group', savedId(third));
  assert.deepEqual(
    cleanup.map((r) => r.action),
    ['end', 'end', 'ring-group'],
  );
  assert.deepEqual(cleanup[0], cleanup[1]);
  for (const tv of [first, second]) {
    await tv.step();
    assert.equal(tv.view.state, 'incoming');
    assert.equal(tv.view.groupRelay, false);
    assert.equal(tv.view.callerSeat, 3);
    await tv.act('answer-group', { ...savedId(tv), inviteId: old });
    assert.equal(tv.view.state, 'incoming');
    await answerGroup(tv);
  }
  await first.step();
  await third.step();
  for (const tv of [first, second, third]) {
    assert.equal(tv.view.state, 'active');
    assert.equal(tv.launches[0].profile.pass, undefined);
    assert.notEqual(tv.launches[0].profile.token, a.launches[0].profile.token);
  }
});
