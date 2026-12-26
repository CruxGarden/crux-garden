'use strict';
const test = require('node:test');
const { once } = require('node:events');
const { Server } = require('node:http');
const { spawnSync } = require('node:child_process');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const fs = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const {
  tvConnectServer,
  configureTvConnect,
} = require('./tv-connect-server.cjs');

const publicKey = () => randomBytes(32).toString('hex');
const random = () => randomBytes(32).toString('base64url');
const minute = 60000;
const idPattern = /^[a-zA-Z0-9_-]{43}$/;
const ticketPattern = /^[a-zA-Z0-9_-]{86}$/;
function privateDir(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'connect-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

async function fixture(
  t,
  { key = randomBytes(32), relay, operator, proxy = {} } = {},
) {
  let now = Date.now();
  const server = operator
    ? configureTvConnect(operator)
    : tvConnectServer({ key, relay, now: () => now }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const origin = 'http://127.0.0.1:' + server.address().port;
  async function post(data, code = 200, path = '/v1/tv', headers = {}) {
    const res = await fetch(origin + path, {
      method: 'POST',
      body: typeof data === 'string' ? data : JSON.stringify(data),
      headers: { 'Content-Type': 'application/json', ...proxy, ...headers },
      signal: AbortSignal.timeout(3000),
    });
    if (Array.isArray(code)) {
      assert.ok(code.includes(res.status));
      code = res.status;
    }
    assert.equal(res.status, code);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    if (code !== 200) {
      assert.equal(await res.text(), '');
      return res.status;
    }
    return res.json();
  }
  const send = (action, data, code) => post({ action, ...data }, code);
  async function start() {
    const a = publicKey(),
      b = publicKey();
    const first = await send('create', { key: a });
    assert.match(first.code, /^\d{8}$/);
    assert.match(first.secret, idPattern);
    const { secret } = await send('join', { key: b, code: first.code });
    assert.match(secret, idPattern);
    assert.notEqual(first.secret, secret);
    return [
      { secret: first.secret, peerKey: b },
      { secret, peerKey: a },
    ];
  }
  async function finish(sides) {
    for (const side of sides) assert.deepEqual(await send('confirm', side), {});
    return Promise.all(
      sides.map(async ({ secret, peerKey }) => {
        const result = await send('pair', { secret });
        assert.deepEqual(result, {
          state: 'paired',
          peerKey,
          ticket: result.ticket,
        });
        assert.match(result.ticket, ticketPattern);
        return result.ticket;
      }),
    );
  }
  const pair = async () => finish(await start());
  const proof = (relay = false) => ({
    stamp: now,
    proof: randomBytes(64).toString('base64url'),
    nonce: random(),
    relay,
  });
  const ring = (ticket, relay = false, code) =>
    send('ring', { ticket, ...proof(relay) }, code);
  const meet = (token, side, data, code) =>
    post({ room: 'd'.repeat(64), side, data }, code, '/v1/meet', {
      Authorization: 'Bearer ' + token,
    });
  return {
    post,
    send,
    pair,
    finish,
    ring,
    proof,
    meet,
    advance(ms) {
      now += ms;
    },
  };
}

test('temporary trio isolates the roster, approvals, meeting and expiry from saved contacts', async (t) => {
  const { send, advance, meet } = await fixture(t);
  const roster = [publicKey(), publicKey(), publicKey()];
  const host = await send('create-trio', { key: roster[0] });
  const { code, secret } = host;
  await send('approve-trio', { secret, roster }, 409);
  await send('join-trio', { code, key: roster[0] }, 409);
  const guests = [];
  for (const key of roster.slice(1))
    guests.push(await send('join-trio', { key, code }));
  await send('approve-relay-trio', { secret, roster }, 409);
  await send('pair', { secret }, 409);
  await send('confirm', { secret, peerKey: roster[1] }, 409);
  await send('approve-trio', { secret, roster: roster.slice().reverse() }, 409);
  await send('approve-trio', { secret, roster, relay: true }, 400);
  for (const side of [host, host, guests[0]])
    await send('approve-trio', { secret: side.secret, roster });
  assert.deepEqual(await send('trio', { secret }), { state: 'verify', roster });
  await send('approve-trio', { secret: guests[1].secret, roster });
  const room = await send('trio', { secret });
  assert.match(room.token, idPattern);
  await send('approve-trio', { secret, roster });
  assert.deepEqual(await send('trio', guests[1]), room);
  await Promise.all([meet(room.token, 0, 'one'), meet(room.token, 1, 'two')]);
  advance(5 * minute);
  await send('trio', { secret }, 410);
  await meet(room.token, 0, 'late', 403);
});

test('one-time code freezes two keys and needs both explicit, peer-bound confirmations', async (t) => {
  const { send, advance } = await fixture(t);
  const a = publicKey(),
    b = publicKey();
  const { code, secret } = await send('create', { key: a });
  assert.deepEqual(await send('pair', { secret }), { state: 'waiting' });
  await send('confirm', { secret, peerKey: b }, 409);
  await send('join', { code, key: a }, 409);
  const guest = await send('join', { code, key: b });
  await send('join', { code, key: publicKey() }, 410);
  await send('confirm', { secret, peerKey: publicKey() }, 409);
  await send('confirm', { secret }, 400);
  await send('confirm', { secret, peerKey: b });
  assert.deepEqual(await send('pair', { secret }), {
    state: 'verify',
    peerKey: b,
  });
  assert.deepEqual(await send('pair', guest), { state: 'verify', peerKey: a });
  await send('confirm', { ...guest, peerKey: a });
  const caller = await send('pair', { secret });
  const answerer = await send('pair', guest);
  assert.notEqual(caller.ticket, answerer.ticket);
  await send('confirm', { secret, peerKey: b });
  assert.deepEqual(await send('pair', { secret }), caller);
  assert.deepEqual(await send('cancel', guest), {});
  await send('pair', { secret }, 410);
  await send('pair', guest, 410);
  const pending = await send('create', { key: a });
  advance(5 * minute);
  await send('join', { key: b, code: pending.code }, 410);
  await send('pair', { secret: pending.secret }, 410);
});

test('ring lookup returns only the original caller receipt without renewing or answering', async (t) => {
  const { send, proof, pair, advance } = await fixture(t);
  const [a, b] = await pair();
  const [other] = await pair();
  const invite = proof();
  const lookup = { ticket: a, nonce: invite.nonce };
  const ended = { state: 'ended' };
  assert.deepEqual(await send('find-ring', lookup), ended);
  const receipt = await send('ring', { ticket: a, ...invite });
  for (const ticket of [b, other])
    assert.deepEqual(await send('find-ring', { ...lookup, ticket }), ended);
  assert.deepEqual(
    await send('find-ring', { ticket: a, nonce: random() }),
    ended,
  );
  await send('find-ring', { ...lookup, relay: true }, 400);
  advance(minute - 1);
  assert.deepEqual(await send('find-ring', lookup), receipt);
  advance(1);
  assert.deepEqual(await send('find-ring', lookup), ended);
  const next = proof();
  const second = await send('ring', { ticket: a, ...next });
  await send('answer', { ticket: b, id: second.id, relay: false });
  assert.deepEqual(await send('find-ring', lookup), ended);
  assert.deepEqual(
    await send('find-ring', { ticket: a, nonce: next.nonce }),
    second,
  );
  await send('end', { ticket: a, id: second.id });
  assert.deepEqual(
    await send('find-ring', { ticket: a, nonce: next.nonce }),
    ended,
  );
});

test('tickets persist across restarts with the same key and never authorize the other side', async (t) => {
  const key = randomBytes(32);
  const [a, b] = await (await fixture(t, { key })).pair();
  const { send, proof, pair, advance } = await fixture(t, { key });
  const [c] = await pair();
  const invite = proof(true);
  await send('ring', { ticket: a, relay: true }, 400);
  await send('ring', { ticket: a, ...invite, proof: 'short' }, 400);
  await send(
    'ring',
    { ticket: a, ...invite, stamp: invite.stamp - 2 * minute - 1 },
    410,
  );
  const { id } = await send('ring', { ticket: a, ...invite });
  assert.match(id, idPattern);
  assert.deepEqual(await send('poll', { tickets: [a, c] }), {
    state: 'waiting',
  });
  assert.deepEqual(await send('poll', { tickets: [c, b] }), {
    state: 'ringing',
    index: 1,
    id,
    ...invite,
  });
  await send('answer', { ticket: a, id, relay: true }, 403);
  await send('ring', { ticket: b, ...proof() }, 409);
  await send('end', { ticket: c, id });
  assert.deepEqual(await send('status', { ticket: b, id }), {
    state: 'ringing',
    id,
  });
  const { token } = await send('answer', { ticket: b, id, relay: true });
  assert.match(token, idPattern);
  assert.deepEqual(await send('status', { ticket: a, id }), {
    state: 'connected',
    id,
    token,
  });
  assert.deepEqual(await send('poll', { tickets: [b] }), { state: 'waiting' });
  await send('end', { ticket: a, id });
  await send('ring', { ticket: a, ...invite }, 409);
  const next = await send('ring', { ticket: b, ...proof() });
  await send('end', { ticket: a, id });
  assert.deepEqual(await send('answer', { ticket: b, id, relay: false }), {
    state: 'ended',
    id,
  });
  assert.deepEqual(await send('status', { ticket: a, id: next.id }), next);
  advance(minute);
  assert.deepEqual(await send('status', { ticket: b, id: next.id }), {
    state: 'ended',
    id: next.id,
  });
  await send(
    'poll',
    { tickets: [a, randomBytes(64).toString('base64url')] },
    403,
  );
  await (await fixture(t)).send('poll', { tickets: [a] }, 403);
});

test(
  'identical meeting rooms stay isolated, hangup cancels a pending offer and expired tokens cannot be reused',
  { timeout: 10000 },
  async (t) => {
    const { send, pair, ring, meet, advance } = await fixture(t);
    const [a, b] = await pair(),
      [c, d] = await pair();
    const first = await ring(a),
      second = await ring(c);
    const { token: x } = await send('answer', {
      ticket: b,
      id: first.id,
      relay: false,
    });
    const { token: y } = await send('answer', {
      ticket: d,
      id: second.id,
      relay: false,
    });
    assert.notEqual(x, y);
    await meet(a, 0, 'data', 403);
    assert.deepEqual(
      await Promise.all([
        meet(x, 0, 'a'),
        meet(y, 1, 'd'),
        meet(y, 0, 'c'),
        meet(x, 1, 'b'),
      ]),
      [{ data: 'b' }, { data: 'c' }, { data: 'd' }, { data: 'a' }],
    );
    // Either request may arrive first. Once one receives 409 the other
    // must be queued and is released on hangup.
    const pending = ['a', 'again'].map((data) => meet(x, 0, data, [409, 410]));
    assert.equal(await Promise.race(pending), 409);
    await send('end', { ticket: b, id: first.id });
    assert.deepEqual((await Promise.all(pending)).sort(), [409, 410]);
    await meet(x, 1, 'late', 403);
    advance(4 * 60 * minute);
    await meet(y, 1, 'late', 403);
  },
);

const relayConfig = (t) => ({
  grants: privateDir(t),
  address: 'turns:family.invalid:5349',
});
test('relay group codes need all three approvals and expire on missed pickup, hangup or timeout', async (t) => {
  const roster = [publicKey(), publicKey(), publicKey()];
  const plain = await fixture(t);
  await plain.send('create-relay-trio', { key: roster[0] }, 503);
  const relay = relayConfig(t);
  const { send, advance } = await fixture(t, { relay });
  const count = () => fs.readdirSync(relay.grants).length;
  for (const end of ['missed', 'hangup', 'timeout']) {
    const collect = end !== 'missed';
    const { code, secret } = await send('create-relay-trio', {
      key: roster[0],
    });
    const seats = [{ secret }];
    for (const key of roster.slice(1))
      seats.push(await send('join-trio', { code, key }));
    for (const seat of seats) {
      assert.deepEqual(await send('trio', seat), {
        state: 'verify',
        roster,
        relay: true,
      });
      await send('approve-trio', { ...seat, roster }, 409);
      assert.equal(count(), 0);
      await send('approve-relay-trio', { ...seat, roster });
    }
    const rooms = [];
    for (const seat of seats.slice(0, collect ? 3 : 2)) {
      const room = await send('trio', seat);
      assert.equal(room.relay, true);
      assert.equal(room.pass.address, relay.address);
      await send('approve-relay-trio', { ...seat, roster });
      assert.deepEqual(await send('trio', seat), room);
      rooms.push(room);
    }
    assert.equal(count(), 3);
    assert.equal(new Set(rooms.map((r) => r.pass.user)).size, rooms.length);
    assert.equal(new Set(rooms.map((r) => r.token)).size, 1);
    advance(5 * minute);
    await send('trio', { secret }, 410);
    assert.equal(count(), collect ? 3 : 0);
    if (end === 'hangup') {
      await send('cancel', seats[1]);
      assert.equal(count(), 0);
      await send('cancel', seats[2], 410);
    }
    if (end === 'timeout') {
      advance(4 * 60 * minute);
      await send('check', {});
      assert.equal(count(), 0);
    }
  }
});

test('only mutual consent issues independent, limited Pion passes, retries keep the same grants and ending revokes both', async (t) => {
  const relay = relayConfig(t);
  const { pair, ring, send, advance } = await fixture(t, { relay });
  const [a, b] = await pair();
  for (const [left, right] of [
    [true, false],
    [false, true],
    [false, false],
    [true, true],
  ]) {
    const { id } = await ring(a, left);
    const answer = { ticket: b, id, relay: right };
    const guest = await send('answer', answer);
    assert.deepEqual(await send('answer', answer), guest);
    await send('answer', { ...answer, relay: !right }, 409);
    const host = await send('status', { ticket: a, id });
    assert.equal(host.token, guest.token);
    if (left && right) {
      assert.notEqual(host.pass.user, guest.pass.user);
      assert.notEqual(host.pass.credential, guest.pass.credential);
      for (const { pass } of [host, guest]) {
        const { format, address, ...record } = pass;
        assert.equal(format, 'crux-family-relay-1');
        assert.equal(address, relay.address);
        assert.match(record.user, /^[a-f0-9]{32}$/);
        assert.match(record.credential, /^[a-f0-9]{64}$/);
        const file = join(relay.grants, record.user + '.json');
        assert.deepEqual(JSON.parse(fs.readFileSync(file)), record);
        assert.equal(fs.statSync(file).mode & 0o777, 0o600);
      }
    } else {
      assert.equal(host.pass, undefined);
      assert.equal(guest.pass, undefined);
      assert.deepEqual(fs.readdirSync(relay.grants), []);
    }
    await send('end', { ticket: b, id });
    assert.deepEqual(fs.readdirSync(relay.grants), []);
  }
  const { id } = await ring(b, true);
  await send('answer', { ticket: a, id, relay: true });
  advance(4 * 60 * minute);
  await send('status', { ticket: a, id });
  assert.deepEqual(fs.readdirSync(relay.grants), []);
});

test('uncollected answers expire after 90 seconds even if the guest keeps polling', async (t) => {
  const relay = relayConfig(t);
  const { pair, ring, send, advance } = await fixture(t, { relay });
  const [host, guest] = await pair();
  for (const pickup of [false, true]) {
    const { id } = await ring(host, true);
    await send('answer', { ticket: guest, id, relay: true });
    advance(89000);
    await send('status', { ticket: pickup ? host : guest, id });
    advance(1000);
    assert.equal(
      (await send('status', { ticket: host, id })).state,
      pickup ? 'connected' : 'ended',
    );
    assert.equal(fs.readdirSync(relay.grants).length, pickup ? 2 : 0);
  }
});

test('a relay trio leaves room for one pair and refuses excess groups without a route change', async (t) => {
  const relay = relayConfig(t);
  const { send, pair, ring } = await fixture(t, { relay });
  async function group(expected) {
    const roster = [publicKey(), publicKey(), publicKey()];
    const { code, secret } = await send('create-relay-trio', {
      key: roster[0],
    });
    const b = await send('join-trio', { code, key: roster[1] });
    const c = await send('join-trio', { code, key: roster[2] });
    for (const seat of [{ secret }, b])
      await send('approve-relay-trio', { ...seat, roster });
    await send('approve-relay-trio', { ...c, roster }, expected);
    return { secret };
  }
  const first = await group(200);
  const [a, b] = await pair();
  const { id } = await ring(a, true);
  assert.ok((await send('answer', { ticket: b, id, relay: true })).pass);
  const busy = await group(429);
  await send('trio', busy, 410);
  assert.equal(fs.readdirSync(relay.grants).length, 5);
  await send('cancel', first);
  assert.equal(fs.readdirSync(relay.grants).length, 2);
  await send('cancel', await group(200));
  await send('end', { ticket: a, id });
  assert.deepEqual(fs.readdirSync(relay.grants), []);
});

test('relay grants are bounded per service even across independent pairings', async (t) => {
  const relay = relayConfig(t);
  const { send, pair, ring, advance } = await fixture(t, { relay });
  const live = [];
  for (let index = 0; index < 5; index++) {
    const [a, b] = await pair();
    const { id } = await ring(a, true);
    const answer = { ticket: b, id, relay: true };
    live.push(answer);
    const result = await send('answer', answer);
    assert.equal(Boolean(result.pass), index < 4);
  }
  assert.equal(fs.readdirSync(relay.grants).length, 8);
  for (const { ticket, id } of live) await send('end', { ticket, id });
  let a, b;
  for (let index = 4; index < 17; index++) {
    if (index % 4 === 0) [a, b] = await pair();
    const { id } = await ring(a, true);
    const result = await send('answer', { ticket: b, id, relay: true });
    assert.equal(Boolean(result.pass), index < 16);
    await send('end', { ticket: a, id });
  }
  assert.deepEqual(fs.readdirSync(relay.grants), []);
  advance(60 * minute);
  const { id } = await ring(a, true);
  await send('answer', { ticket: b, id, relay: true });
  assert.equal(fs.readdirSync(relay.grants).length, 2);
});

test('relay allowance is shared by both directions, independent per pair and rolls off after one hour', async (t) => {
  const relay = relayConfig(t);
  const { pair, send, advance, ring } = await fixture(t, { relay });
  async function visit([host, guest], allowed) {
    const { id } = await ring(host, true);
    const answer = { ticket: guest, id, relay: true };
    const result = await send('answer', answer);
    assert.equal(result.state, 'connected');
    assert.equal(Boolean(result.pass), allowed);
    assert.deepEqual(await send('answer', answer), result);
    assert.equal(
      Boolean((await send('status', { ticket: host, id })).pass),
      allowed,
    );
    assert.equal(fs.readdirSync(relay.grants).length, allowed ? 2 : 0);
    await send('end', { ticket: host, id });
  }
  const [a, b] = await pair();
  await visit([a, b], true);
  advance(minute);
  await visit([b, a], true);
  await visit([a, b], true);
  await visit([b, a], true);
  await visit([b, a], false);
  await visit(await pair(), true);
  advance(59 * minute);
  await visit([a, b], true);
  await visit([b, a], false);
});

test('replacing the grants folder cannot redirect writes or upgrade an approved direct-only answer', async (t) => {
  const dir = privateDir(t);
  const relay = {
    address: 'turns:relay.invalid:5349',
    grants: join(dir, 'grants'),
  };
  fs.mkdirSync(relay.grants, { mode: 0o700 });
  const { pair, ring, send } = await fixture(t, { relay });
  const [a, b] = await pair();
  const { id } = await ring(a, true);
  const answer = { ticket: b, id, relay: true };
  const saved = join(dir, 'saved');
  fs.renameSync(relay.grants, saved);
  fs.mkdirSync(relay.grants, { mode: 0o700 });
  const first = await send('answer', answer);
  assert.equal(first.pass, undefined);
  assert.deepEqual(fs.readdirSync(relay.grants), []);
  fs.renameSync(relay.grants, join(dir, 'other'));
  fs.renameSync(saved, relay.grants);
  assert.deepEqual(await send('answer', answer), first);
  assert.deepEqual(fs.readdirSync(relay.grants), []);
});

test('prepare a private TV pilot without opening a listener or replacing existing identities', (t) => {
  const dir = join(privateDir(t), 'setup');
  const args = ['--prepare-pilot', dir];
  const invoke = (input) =>
    spawnSync(
      process.execPath,
      [require.resolve('./tv-connect-server.cjs'), ...args],
      {
        input,
        encoding: 'utf8',
        timeout: 5000,
      },
    );
  for (const input of [
    '',
    '192.0.2.3/24',
    '2001:db8::1\n2001:0db8::1',
    '0.0.0.0',
    '*',
    'x'.repeat(4097),
  ]) {
    const failed = invoke(input);
    assert.equal(failed.status, 1);
    assert.equal(fs.existsSync(dir), false);
    assert.ok(!failed.stderr.includes(dir));
  }
  const addresses = ['192.0.2.3', '2001:db8::2'];
  const result = invoke(addresses.join('\r\n') + '\r\n');
  assert.equal(result.status, 0);
  assert.equal(result.stdout, '');
  assert.equal(result.stderr, '');
  const key = join(dir, 'tv.key');
  const policy = join(dir, 'pilot.json');
  const grants = join(dir, 'grants');
  for (const path of [dir, grants])
    assert.equal(fs.statSync(path).mode & 0o777, 0o700);
  for (const path of [key, policy])
    assert.equal(fs.statSync(path).mode & 0o777, 0o600);
  const original = fs.readFileSync(key);
  const pilot = JSON.parse(fs.readFileSync(policy));
  assert.deepEqual(pilot.addresses, addresses);
  assert.match(pilot.proxyKey, idPattern);
  assert.equal(original.length, 32);
  assert.notEqual(pilot.proxyKey, original.toString('base64url'));
  assert.equal(invoke('192.0.2.9').status, 1);
  assert.deepEqual(fs.readFileSync(key), original);
  assert.deepEqual(JSON.parse(fs.readFileSync(policy)), pilot);
  assert.deepEqual(fs.readdirSync(grants), []);
  const check = ['--check-pilot', dir];
  t.mock.method(Server.prototype, 'listen', () =>
    assert.fail('preflight attempted to listen'),
  );
  assert.equal(configureTvConnect(check), undefined);
  assert.equal(configureTvConnect([...check, '--relay']), undefined);
  assert.throws(() => configureTvConnect([...check, '--other']));
  fs.chmodSync(grants, 0o755);
  assert.throws(() => configureTvConnect([...check, '--relay']));
  assert.equal(configureTvConnect(check), undefined);
  fs.chmodSync(policy, 0o644);
  assert.throws(() => configureTvConnect(check));
});

test('starting the preconfigured pilot keeps relay use off unless requested', async (t) => {
  const { dir, policy, pilot } = operatorFiles(t);
  const address = '192.0.2.7';
  fs.writeFileSync(policy, JSON.stringify({ ...pilot, addresses: [address] }));
  const operator = ['--serve-pilot', dir];
  assert.throws(() => configureTvConnect([...operator, '--relay']));
  assert.throws(() => configureTvConnect([...operator, '--unknown']));
  const listen = Server.prototype.listen;
  const mock = t.mock.method(Server.prototype, 'listen', function (port, host) {
    assert.equal(host, '127.0.0.1');
    assert.equal(port, 8776);
    return listen.call(this, 0, host);
  });
  const proxy = { 'X-Crux-TV-Proxy': pilot.proxyKey, 'X-Crux-TV-IP': address };
  const { post } = await fixture(t, { operator, proxy });
  mock.mock.restore();
  assert.equal((await post({ action: 'check' })).relay, false);
  await post({ action: 'check' }, 403, '/v1/tv', {
    'X-Crux-TV-IP': '192.0.2.8',
  });
});

function operatorFiles(t) {
  const dir = privateDir(t);
  const key = join(dir, 'tv.key');
  const policy = join(dir, 'pilot.json');
  configureTvConnect(['--create', key]);
  configureTvConnect(['--create-pilot', policy]);
  const pilot = JSON.parse(fs.readFileSync(policy, 'utf8'));
  const operator = ['--serve', key, '--pilot', policy];
  return { dir, key, policy, pilot, operator };
}

test('operator must explicitly configure private pilot admission and cannot expose a secret on failure', (t) => {
  const { dir, key, policy, pilot, operator } = operatorFiles(t);
  assert.equal(fs.statSync(key).mode & 0o777, 0o600);
  assert.equal(fs.statSync(policy).mode & 0o777, 0o600);
  assert.match(pilot.proxyKey, idPattern);
  assert.deepEqual(pilot.addresses, []);
  assert.throws(() => configureTvConnect(['--create', key]));
  assert.throws(() => configureTvConnect(['--create-pilot', policy]));
  assert.throws(() => configureTvConnect(['--serve', key, '8776']));
  assert.throws(() => configureTvConnect(operator));
  const address = '192.0.2.7';
  const valid = { ...pilot, addresses: [address] };
  const save = (data) => fs.writeFileSync(policy, JSON.stringify(data));
  for (const addresses of [
    ['*'],
    ['0.0.0.0'],
    ['::'],
    ['::ffff:192.0.2.7'],
    ['192.0.2.0/24'],
    ['fe80::1%lo'],
    ['2001:db8::1', '2001:db8:0::1'],
    [address, address],
    ['localhost'],
    Array.from({ length: 33 }, (_, i) => '192.0.2.' + i),
  ]) {
    save({ ...pilot, addresses });
    assert.throws(() => configureTvConnect(operator));
  }
  for (const proxyKey of [
    undefined,
    '',
    random() + 'x',
    fs.readFileSync(key).toString('base64url'),
  ]) {
    save({ ...valid, proxyKey });
    assert.throws(() => configureTvConnect(operator));
  }
  fs.writeFileSync(policy, '{"addresses":[],' + JSON.stringify(valid).slice(1));
  assert.throws(() => configureTvConnect(operator));
  fs.writeFileSync(policy, '{"bad":' + pilot.proxyKey);
  const failed = spawnSync(
    process.execPath,
    [require.resolve('./tv-connect-server.cjs'), ...operator],
    { encoding: 'utf8', timeout: 3000 },
  );
  assert.equal(failed.status, 1);
  assert.equal(failed.stdout, '');
  assert.ok(
    !failed.stderr.includes(pilot.proxyKey) && !failed.stderr.includes(policy),
  );
  save(valid);
  assert.throws(() => configureTvConnect([...operator, '0']));
  assert.throws(() =>
    configureTvConnect([...operator, '8776', 'turn:127.0.0.1:3478', dir]),
  );
  for (const file of [key, policy]) {
    const link = file + '.link';
    fs.symlinkSync(file, link);
    assert.throws(() =>
      configureTvConnect(
        operator.map((value) => (value === file ? link : value)),
      ),
    );
    fs.chmodSync(file, 0o640);
    assert.throws(() => configureTvConnect(operator));
    fs.chmodSync(file, 0o600);
  }
});

test('both broker endpoints require proxy authentication and exactly one approved household address', async (t) => {
  const { pilot, policy, operator } = operatorFiles(t);
  const ipv4 = '192.0.2.41',
    ipv6 = '2001:db8::9';
  fs.writeFileSync(
    policy,
    JSON.stringify({ ...pilot, addresses: [ipv4, ipv6] }),
  );
  const proxy = { 'X-Crux-TV-Proxy': pilot.proxyKey, 'X-Crux-TV-IP': ipv4 };
  // Substitute an OS-selected port for the fixed pilot port in this test.
  const listen = Server.prototype.listen;
  const mock = t.mock.method(Server.prototype, 'listen', function (port, host) {
    assert.equal(host, '127.0.0.1');
    assert.equal(port, 8776);
    return listen.call(this, 0, host);
  });
  const { post, pair, ring, send } = await fixture(t, { operator, proxy });
  mock.mock.restore();
  const create = { action: 'create', key: publicKey() };
  await post(create, 200, '/v1/tv', { 'X-Crux-TV-IP': '2001:0db8:0::9' });
  const [host, guest] = await pair();
  const { id } = await ring(host);
  const { token } = await send('answer', { ticket: guest, id, relay: false });
  const auth = { Authorization: 'Bearer ' + token };
  const room = { room: publicKey(), data: 'test', side: 0 };
  const ip = 'X-Crux-TV-IP';
  const secret = 'X-Crux-TV-Proxy';
  for (const fields of [
    { [secret]: '' },
    { [secret]: random() },
    { [secret]: pilot.proxyKey + ', ' + pilot.proxyKey },
    { [ip]: '' },
    { [ip]: '192.0.2.40', 'X-Forwarded-For': ipv4, Forwarded: 'for=' + ipv4 },
    { [ip]: ipv4 + ', ' + ipv6 },
    { [ip]: '2001:db8::9%eth0' },
    { [ip]: '::ffff:' + ipv4 },
  ]) {
    await post(create, 403, '/v1/tv', fields);
    await post({ action: 'check' }, 403, '/v1/tv', fields);
    await post(room, 403, '/v1/meet', { ...auth, ...fields });
  }
  const joined = await Promise.all([
    post(room, 200, '/v1/meet', auth),
    post({ ...room, side: 1 }, 200, '/v1/meet', { ...auth, [ip]: ipv6 }),
  ]);
  assert.deepEqual(joined, [{ data: 'test' }, { data: 'test' }]);
});

test('loopback-only endpoints, strict inputs and bounded guesses', async (t) => {
  const { send, post, advance } = await fixture(t);
  const create = { action: 'create', key: publicKey() };
  await post(create, 403, '/v1/tv', { Origin: 'https://example.invalid' });
  await post(create, 403, '/v1/tv?bad');
  await post({ ...create, untrusted: true }, 400);
  await post('{', 400);
  await post(
    '{"action":"pair","action":"create","key":"' + publicKey() + '"}',
    400,
  );
  await post('x'.repeat(4097), 413);
  await send('poll', { tickets: Array(33).fill(random()) }, 400);
  for (let i = 0; i < 24; i++)
    await send('join', { code: '00000000', key: publicKey() }, 410);
  await send('join', { code: '00000000', key: publicKey() }, 429);
  advance(minute);
  await send('join', { code: '00000000', key: publicKey() }, 410);
});

test('TV service check returns only clock and relay configuration and needs no ticket', async (t) => {
  const { post } = await fixture(t);
  const result = await post({ action: 'check' });
  assert.deepEqual(result, { time: result.time, relay: false });
  assert.ok(Number.isSafeInteger(result.time));
  await post({ action: 'check', ticket: random() }, 400);
  await post({ action: 'check' }, 403, '/v1/tv', { Origin: 'https://tv.test' });
});

test('a saved group relay request without an operator relay rings nobody', async (t) => {
  const { send, proof } = await fixture(t);
  const roster = [publicKey(), publicKey(), publicKey()];
  const { code, secret } = await send('create-saved-trio', { key: roster[0] });
  const seats = [{ secret }];
  for (const key of roster.slice(1))
    seats.push(await send('join-trio', { code, key }));
  for (const seat of seats) await send('save-trio', { ...seat, roster });
  const tickets = await Promise.all(
    seats.map(async (seat) => (await send('trio', seat)).ticket),
  );
  await send('ring-group', { ticket: tickets[0], ...proof(true) }, 503);
  assert.deepEqual(await send('poll', { tickets: tickets.slice(1) }), {
    state: 'waiting',
  });
  await send('ring-group', { ticket: tickets[0], ...proof() });
  assert.equal(
    (await send('poll', { tickets: tickets.slice(1) })).state,
    'ringing',
  );
});
test('saved group tickets stay distinct from private calls and cannot outvote an absent TV', async (t) => {
  const relay = relayConfig(t);
  const { send, advance, pair, proof } = await fixture(t, { relay });
  const roster = [publicKey(), publicKey(), publicKey()];
  const { code, secret } = await send('create-saved-trio', { key: roster[0] });
  const seats = [{ secret }];
  for (const key of roster.slice(1))
    seats.push(await send('join-trio', { code, key }));
  for (const seat of seats) {
    assert.deepEqual(await send('trio', seat), {
      state: 'verify',
      roster,
      save: true,
    });
    for (const action of ['approve-trio', 'approve-relay-trio'])
      await send(action, { ...seat, roster }, 409);
    await send('save-trio', { ...seat, roster });
  }
  const tickets = [];
  for (const seat of seats) {
    const result = await send('trio', seat);
    assert.deepEqual(result, {
      state: 'saved',
      save: true,
      roster,
      ticket: result.ticket,
    });
    tickets.push(result.ticket);
  }
  assert.equal(new Set(tickets).size, 3);
  advance(6 * minute);
  const [a, b, c] = tickets;
  const [privateTV] = await pair();
  await send('ring-group', { ticket: privateTV, ...proof() }, 403);
  await send('ring', { ticket: a, ...proof() }, 403);
  const start = async () => send('ring-group', { ticket: b, ...proof(true) });
  const { id } = await start();
  const poll = (ticket) => send('poll', { tickets: [ticket] });
  assert.equal((await poll(a)).caller, 1);
  assert.equal((await poll(c)).caller, 1);
  const answer = (ticket, allow = true, status = 200) =>
    send('answer', { ticket, id, relay: allow }, status);
  await answer(b, true, 403);
  await answer(a, false, 403);
  for (let i = 0; i < 2; i++)
    assert.deepEqual(await answer(a), { state: 'ringing', id });
  assert.deepEqual(await poll(a), { state: 'waiting' });
  assert.equal((await poll(c)).state, 'ringing');
  assert.equal(fs.readdirSync(relay.grants).length, 0);
  const last = await answer(c);
  assert.deepEqual(last, await answer(c));
  assert.equal(fs.readdirSync(relay.grants).length, 3);
  // Missing host pickup cannot keep the group or its passes busy for four hours.
  advance(90000);
  assert.equal((await send('status', { ticket: b, id })).state, 'ended');
  assert.equal(fs.readdirSync(relay.grants).length, 0);
  const next = await start();
  await send('end', { id, ticket: c });
  assert.equal((await poll(a)).id, next.id);
  await send('end', { id: next.id, ticket: c });
  assert.deepEqual(await poll(a), { state: 'waiting' });
});
