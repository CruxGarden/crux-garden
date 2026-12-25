// Isolated provisioning and loopback only. No household configuration or device.
'use strict';
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { once } = require('node:events');
const { createServer } = require('node:net');
const { Server } = require('node:http');
const {
  createPrivateKey,
  createPublicKey,
  sign,
  verify,
} = require('node:crypto');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { configureMeeting } = require('./visit-meeting.cjs');

function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'tv-pair-')));
  t.after(() => fs.rmSync(root, { force: true, recursive: true }));
  const file = join(root, 'family.json');
  const pair = join(root, 'pair');
  configureMeeting(['--create', file, 'https://family.example:8443']);
  return { root, file, pair };
}

function invoke(args) {
  const proc = spawnSync(
    process.execPath,
    [require.resolve('./visit-meeting.cjs'), ...args],
    {
      encoding: 'utf8',
      timeout: 5000,
    },
  );
  assert.ifError(proc.error);
  return { status: proc.status, output: proc.stdout + proc.stderr };
}

function raw(key) {
  return Buffer.from(key, 'hex').toString('base64url');
}

function checkPair(local, remote) {
  const peer = { kty: 'OKP', crv: 'Ed25519', x: raw(remote.peerKey) };
  const privateKey = createPrivateKey({
    format: 'jwk',
    key: { ...peer, d: raw(local.signingKey) },
  });
  const publicKey = createPublicKey({ format: 'jwk', key: peer });
  const message = Buffer.from('Isolated TV fixture');
  assert.ok(verify(null, message, publicKey, sign(null, message, privateKey)));
}

const posix = { skip: process.platform === 'win32' };

test(
  'two independent TV identities verify each other and never reach the server',
  posix,
  (t) => {
    const { file, pair } = fixture(t);
    const server = {
      ...JSON.parse(fs.readFileSync(file)),
      discovery: 'stun:family.example:3478',
    };
    const original = JSON.stringify(server, null, 2);
    fs.writeFileSync(file, original);
    const result = invoke(['--pair-tvs', file, pair]);
    assert.equal(result.status, 0);
    const duplicate = invoke(['--pair-tvs', file, pair]);
    assert.equal(duplicate.status, 1);
    assert.ok(fs.readFileSync(file, 'utf8') === original);
    assert.equal(fs.statSync(pair).mode & 0o777, 0o700);
    const [first, second] = ['first', 'second'].map((side) => {
      const dir = join(pair, side);
      const profile = join(dir, 'family.json');
      assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
      assert.equal(fs.statSync(profile).mode & 0o777, 0o600);
      const data = JSON.parse(fs.readFileSync(profile));
      const { signingKey, peerKey, ...settings } = data;
      assert.ok(JSON.stringify(settings) === JSON.stringify(server));
      assert.throws(() => configureMeeting(['--serve', profile]));
      assert.throws(() =>
        configureMeeting(['--pair-tvs', profile, join(dir, 'copy')]),
      );
      const invalid = invoke(['--pair-tvs', profile, join(dir, 'copy')]);
      assert.equal(invalid.status, 1);
      for (const key of [signingKey, peerKey, server.token]) {
        assert.ok(/^[a-f0-9]{64}$/.test(key));
        assert.ok(
          !(result.output + duplicate.output + invalid.output).includes(key),
        );
      }
      return data;
    });
    assert.equal(
      new Set([
        first.signingKey,
        second.signingKey,
        first.peerKey,
        second.peerKey,
      ]).size,
      4,
    );
    checkPair(first, second);
    checkPair(second, first);
  },
);

test(
  'rejects unsafe paths, permissions, links and existing output',
  posix,
  (t) => {
    const { root, file, pair } = fixture(t);
    const run = (source = file, out = pair) =>
      configureMeeting(['--pair-tvs', source, out]);
    const alias = join(root, 'alias');
    fs.symlinkSync(file, alias);
    assert.throws(() => run(alias));
    fs.unlinkSync(alias);
    fs.linkSync(file, alias);
    assert.throws(() => run());
    fs.unlinkSync(alias);
    fs.symlinkSync(root, alias, 'dir');
    assert.throws(() => run(join(alias, 'family.json')));
    assert.throws(() => run(file, join(alias, 'pair')));
    assert.throws(() => run(file, alias));
    assert.throws(() => run(file, 'pair'));
    fs.chmodSync(file, 0o644);
    assert.throws(() => run());
    fs.chmodSync(file, 0o600);
    const shared = join(root, 'shared');
    fs.mkdirSync(shared);
    fs.chmodSync(shared, 0o755);
    assert.throws(() => run(file, join(shared, 'pair')));
    assert.ok(!fs.existsSync(pair));
    fs.mkdirSync(pair);
    assert.throws(() => run());
    assert.deepEqual(fs.readdirSync(pair), []);
  },
);

test(
  'reject malformed, ambiguous or non-server files before creating output',
  posix,
  (t) => {
    const { file, pair } = fixture(t);
    const original = fs.readFileSync(file, 'utf8');
    const server = JSON.parse(original);
    for (const source of [
      original.slice(0, -1),
      original.padEnd(4097),
      '{"token":"ambiguous",' + original.slice(1),
      ...[
        { extra: true },
        { origin: 'http://127.0.0.1' },
        { origin: 'https://family.example:0' },
        { origin: 'https://bad-host-.example' },
        { discovery: 'stun:other.example:3478' },
        { discovery: 'stun:family.example:0' },
        { discovery: 'stun:family.example:65536' },
        { token: 'short' },
      ].map((update) => JSON.stringify({ ...server, ...update })),
    ]) {
      fs.writeFileSync(file, source);
      assert.throws(() => configureMeeting(['--pair-tvs', file, pair]));
      assert.ok(!fs.existsSync(pair));
    }
  },
);

test(
  'three TVs get one ordered group and distinct signing keys with no private pair',
  posix,
  (t) => {
    const { root, file, pair: group } = fixture(t);
    const original = fs.readFileSync(file, 'utf8');
    const config = JSON.parse(original);
    fs.writeFileSync(
      file,
      JSON.stringify({ ...config, discovery: 'stun:family.example:3478' }),
    );
    const withLookup = join(root, 'lookup');
    configureMeeting(['--group-tvs', file, withLookup]);
    for (const side of ['first', 'second', 'third']) {
      const member = JSON.parse(
        fs.readFileSync(join(withLookup, side, 'family.json')),
      );
      assert.equal(member.discovery, 'stun:family.example:3478');
      assert.ok(!('relay' in member));
      assert.ok(!('peerKey' in member));
    }
    fs.writeFileSync(file, original);
    const result = invoke(['--group-tvs', file, group]);
    assert.equal(result.status, 0);
    const duplicate = invoke(['--group-tvs', file, group]);
    assert.equal(duplicate.status, 1);
    const names = ['first', 'second', 'third'];
    assert.deepEqual(fs.readdirSync(group).sort(), names);
    assert.equal(fs.statSync(group).mode & 0o777, 0o700);
    const profiles = names.map((side) => {
      const path = join(group, side, 'family.json');
      assert.equal(fs.statSync(join(group, side)).mode & 0o777, 0o700);
      assert.equal(fs.statSync(path).mode & 0o777, 0o600);
      for (const command of ['--pair-tvs', '--group-tvs'])
        assert.throws(() =>
          configureMeeting([command, path, join(group, 'new')]),
        );
      assert.throws(() => configureMeeting(['--serve', path]));
      return JSON.parse(fs.readFileSync(path));
    });
    const roster = profiles[0].groupKeys;
    assert.equal(roster.length, 3);
    assert.equal(new Set(roster).size, 3);
    assert.equal(new Set(profiles.map((p) => p.signingKey)).size, 3);
    for (const [seat, data] of profiles.entries()) {
      const { signingKey, groupKeys, ...settings } = data;
      assert.ok(JSON.stringify(settings) === original);
      assert.ok(JSON.stringify(groupKeys) === JSON.stringify(roster));
      checkPair(data, { peerKey: roster[seat] });
      for (const key of [signingKey, ...roster, config.token]) {
        assert.ok(/^[0-9a-f]{64}$/.test(key));
        assert.ok(!(result.output + duplicate.output).includes(key));
      }
    }
    assert.ok(fs.readFileSync(file, 'utf8') === original);
  },
);

test(
  'owner opts into a same-host lookup without embedding any relay grant',
  posix,
  (t) => {
    const { root } = fixture(t);
    const path = join(root, 'lookup.json');
    const base = ['--create', path, 'https://family.example:8443'];
    for (const address of [
      '',
      'turns:family.example:5349',
      'stun:other.example:3478',
      'stun:family.example:0001',
      'stun:family.example:65536',
      'stun:family.example:0',
      'stun:user@family.example:3478',
      'stun:family.example:3478?transport=tcp',
    ]) {
      assert.throws(() => configureMeeting([...base, address]));
      assert.ok(!fs.existsSync(path));
    }
    for (const host of ['[::1]', 'invalid_host.example']) {
      assert.throws(() =>
        configureMeeting([
          '--create',
          path,
          'https://' + host,
          'stun:' + host + ':3478',
        ]),
      );
      assert.ok(!fs.existsSync(path));
    }
    const result = invoke([...base, 'stun:family.example:3478']);
    assert.equal(result.status, 0);
    const config = JSON.parse(fs.readFileSync(path));
    assert.deepEqual(Object.keys(config).sort(), [
      'discovery',
      'origin',
      'token',
    ]);
    assert.ok(!result.output.includes(config.token));
    assert.equal(config.discovery, 'stun:family.example:3478');
    for (const extra of [
      { relay: 'turns:relay.example:5349' },
      { discovery: 'stun:other.example:3478' },
    ]) {
      fs.writeFileSync(path, JSON.stringify({ ...config, ...extra }));
      assert.throws(() =>
        configureMeeting(['--group-tvs', path, join(root, 'group')]),
      );
      assert.ok(!fs.existsSync(join(root, 'group')));
    }
  },
);

test(
  'two family services bind separate loopback ports and reject each other’s token',
  posix,
  async (t) => {
    const { root, file } = fixture(t);
    const group = join(root, 'group.json');
    configureMeeting(['--create', group, 'https://group.example']);
    const tokens = [file, group].map(
      (path) => JSON.parse(fs.readFileSync(path)).token,
    );
    for (const value of [
      '0',
      '65536',
      '08775',
      '1.5',
      '-1',
      '',
      ' 8775',
      '0.0.0.0',
      '/tmp/socket',
      '8775:8776',
    ])
      assert.throws(() => configureMeeting(['--serve', file, value]));
    const malformed = invoke(['--serve', file, '8775', '0.0.0.0']);
    assert.equal(malformed.status, 1);
    assert.ok(!malformed.output.includes(tokens[0]));

    async function start(path) {
      const reservation = createServer().listen(0, '127.0.0.1');
      await once(reservation, 'listening');
      const port = reservation.address().port;
      await new Promise((resolve) => reservation.close(resolve));
      const server = configureMeeting(['--serve', path, String(port)], {
        listen: true,
      });
      t.after(() => {
        server.closeAllConnections();
        server.close();
      });
      await once(server, 'listening');
      assert.equal(server.address().address, '127.0.0.1');
      assert.equal(server.address().port, port);
      return port;
    }
    const ports = [await start(file), await start(group)];
    assert.notEqual(...ports);
    const busy = invoke(['--serve', group, String(ports[0])]);
    assert.equal(busy.status, 1);
    assert.match(busy.output, /loopback port/);
    assert.ok(tokens.every((token) => !busy.output.includes(token)));

    async function send(index, key, side) {
      return fetch('http://127.0.0.1:' + ports[index] + '/v1/meet', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + tokens[key],
        },
        body: JSON.stringify({
          room: 'a'.repeat(64),
          side,
          data: String(index) + side,
        }),
        signal: AbortSignal.timeout(3000),
      });
    }
    for (let i = 0; i < 2; ++i)
      assert.equal((await send(i, 1 - i, 0)).status, 403);
    const result = await Promise.all([
      send(0, 0, 0),
      send(1, 1, 1),
      send(0, 0, 1),
      send(1, 1, 0),
    ]);
    assert.deepEqual(await Promise.all(result.map((r) => r.json())), [
      { data: '01' },
      { data: '10' },
      { data: '00' },
      { data: '11' },
    ]);
  },
);

test(
  'omitting the local port keeps the original loopback listener',
  posix,
  (t) => {
    const { file } = fixture(t);
    const listen = t.mock.method(Server.prototype, 'listen', () => {});
    configureMeeting(['--serve', file], { listen: true });
    assert.equal(listen.mock.callCount(), 1);
    assert.deepEqual(listen.mock.calls[0].arguments, [8774, '127.0.0.1']);
  },
);
