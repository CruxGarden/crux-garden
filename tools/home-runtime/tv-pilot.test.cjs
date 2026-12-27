// No external service, real address, camera, microphone or certificate.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { execFileSync } = require('node:child_process');
const { once } = require('node:events');
const { randomBytes } = require('node:crypto');
const dgram = require('node:dgram');
const https = require('node:https');
const tls = require('node:tls');
const ownerFixture = require('./tv-owners.fixture.cjs');
const { prepare, start } = require('./tv-pilot.cjs');
const host = '127.0.0.1';
const servername = 'connect.crux.garden';

function setup(t, address = host) {
  const root = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'pilot-')));
  const dir = join(root, 'trial');
  const owners = new Set();
  const cert = join(dir, 'fullchain.pem');
  const key = join(dir, 'private.key');
  t.after(() => {
    for (const child of owners) child.kill();
    fs.rmSync(root, { recursive: true, force: true });
  });
  execFileSync(
    process.execPath,
    [require.resolve('./tv-connect-server.cjs'), '--prepare-pilot', dir],
    { input: address + '\n' },
  );
  for (const file of ['tv-stun', 'family-relay']) {
    fs.copyFileSync(join(process.env.TV_PILOT_BIN, file), join(dir, file));
    fs.chmodSync(join(dir, file), 0o700);
  }
  function certificate(name) {
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-days',
        '1',
        '-keyout',
        key,
        '-out',
        cert,
        '-subj',
        '/CN=' + name,
        '-addext',
        'subjectAltName=DNS:' + name,
      ],
      { stdio: 'ignore' },
    );
    for (const path of [cert, key]) fs.chmodSync(path, 0o600);
  }
  certificate(servername);
  return {
    root,
    dir,
    cert,
    owners,
    certificate,
    client: {
      host,
      servername,
      ca: fs.readFileSync(cert),
      rejectUnauthorized: true,
    },
  };
}

async function post(options, path, body, headers = {}, expected = 200) {
  const data = JSON.stringify(body);
  const request = https.request({
    ...options,
    path,
    agent: false,
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(data),
      ...headers,
    },
  });
  const response = once(request, 'response');
  request.end(data);
  const [res] = await response;
  const chunks = [];
  for await (const chunk of res) chunks.push(chunk);
  assert.equal(res.statusCode, expected);
  if (expected === 200) return JSON.parse(Buffer.concat(chunks));
}

async function launch(t, dir, relay) {
  const udp = dgram.createSocket('udp4');
  udp.bind(0, host);
  await once(udp, 'listening');
  const lookup = udp.address().port;
  udp.close();
  await once(udp, 'close');
  const pilot = prepare(['--start', dir, host, ...(relay ? ['--relay'] : [])]);
  const service = await start(pilot, { https: 0, lookup, turn: 0 });
  t.after(service.stop);
  return { ...service, lookup };
}

function binding() {
  return Buffer.concat([
    Buffer.from('000100002112a442', 'hex'),
    randomBytes(12),
  ]);
}

async function checkLookup(port, allowed) {
  const udp = dgram.createSocket('udp4');
  try {
    const request = binding();
    const reply = once(udp, 'message', {
      signal: AbortSignal.timeout(allowed ? 2500 : 300),
    });
    udp.send(request, port, host);
    if (!allowed) return await assert.rejects(reply, { name: 'AbortError' });
    const [answer] = await reply;
    assert.equal(answer.readUInt16BE(0), 0x101);
    assert.ok(answer.subarray(4, 20).equals(request.subarray(4)));
  } finally {
    udp.close();
  }
}

test('preflight refuses unsafe listeners and wrong certificates before binding', (t) => {
  const { dir, certificate } = setup(t);
  const args = ['--check', dir, host];
  const command = require.resolve('./tv-pilot.cjs');
  execFileSync(process.execPath, [command, ...args]);
  assert.throws(() => prepare([...args, '--fallback']));
  for (const address of ['::', '0.0.0.0', 'localhost', '0:0:0:0:0:0:0:0'])
    assert.throws(() => prepare(['--start', dir, address]));
  fs.unlinkSync(join(dir, 'family-relay'));
  assert.throws(() => prepare([...args, '--relay']));
  execFileSync(process.execPath, [command, ...args]);
  certificate('wrong.invalid');
  assert.throws(() => prepare(args));
});

test(
  'the private operator restricts HTTPS, lookup and relay to actual approved peers',
  { timeout: 12000 },
  async (t) => {
    const { dir, client } = setup(t, '192.0.2.1');
    const { proxyKey } = JSON.parse(fs.readFileSync(join(dir, 'pilot.json')));
    const service = await launch(t, dir, true);
    await post(
      { ...client, port: service.https },
      '/v1/tv',
      { action: 'check' },
      {
        'x-crux-tv-ip': '192.0.2.1',
        'x-crux-tv-proxy': proxyKey,
        'x-forwarded-for': '192.0.2.1',
      },
      403,
    );
    await checkLookup(service.lookup, false);
    const stream = tls.connect({ ...client, port: service.turn });
    t.after(() => stream.destroy());
    await once(stream, 'secureConnect');
    const end = once(stream, 'end');
    stream.write(binding());
    await end;
    assert.equal(stream.readableLength, 0);
  },
);

test(
  'two packaged owners pair, restart, call back through native HTTPS and exchange over the approved path',
  { timeout: 60000 },
  async (t) => {
    const { dir, root, cert, client, owners } = setup(t);
    let service = await launch(t, dir, false);
    assert.equal(service.turn, undefined);
    await checkLookup(service.lookup, true);
    const owner = ownerFixture(
      root,
      cert,
      owners,
      () => service.https,
      servername,
    );
    const a = owner('a'),
      b = owner('b');
    for (const tv of [a, b]) {
      assert.equal((await tv.start()).enabled, false);
      tv.act('enable');
      await tv.read('idle');
    }
    a.act('check');
    assert.equal((await a.read('idle')).serviceCheck, 'checking');
    assert.equal((await a.read('idle')).serviceCheck, 'direct');
    a.act('create');
    b.act('join', { code: (await a.read('invite')).code });
    const { safety } = await a.read('verify');
    assert.ok(safety && safety === (await b.read('verify')).safety);
    for (const tv of [a, b])
      tv.act('confirm', { safety, avatar: 1, name: 'Family' });
    const ca = (await a.read('idle')).contacts[0];
    const cb = (await b.read('idle')).contacts[0];

    async function call(caller, callee, from, to, relay) {
      caller.act(relay ? 'call-fallback' : 'call', { id: from.id });
      const invite = await callee.read('incoming');
      assert.ok(invite.contactId === to.id && invite.relayOffered === relay);
      callee.act(relay ? 'answer-fallback' : 'answer', {
        id: to.id,
        inviteId: invite.inviteId,
      });
      const [left, right] = await Promise.all([
        caller.read('launch'),
        callee.read('launch'),
      ]);
      assert.ok(
        left.host && !right.host && left.profile.token === right.profile.token,
      );
      assert.equal(!!left.profile.pass, relay);
      assert.equal(!!right.profile.pass, relay);
      const exchange = (side) =>
        post(
          { ...client, port: service.https },
          '/v1/meet',
          { room: 'b'.repeat(64), side, data: side ? 'second' : 'first' },
          { Authorization: 'Bearer ' + left.profile.token },
        );
      const result = await Promise.all([exchange(0), exchange(1)]);
      assert.deepEqual(result, [{ data: 'second' }, { data: 'first' }]);
      assert.equal(fs.readdirSync(join(dir, 'grants')).length, relay ? 2 : 0);
      for (const tv of [caller, callee]) {
        tv.act('finished', { ok: true });
        await tv.read('idle');
        await tv.close();
      }
    }
    await call(a, b, ca, cb, false);
    service.stop();
    assert.equal(await service.stopped, false);
    service = await launch(t, dir, true);
    const turn = tls.connect({ ...client, port: service.turn });
    t.after(() => turn.destroy());
    await once(turn, 'secureConnect');
    const request = binding();
    turn.write(request);
    const [answer] = await once(turn, 'data');
    assert.ok(
      answer.readUInt16BE(0) === 0x101 &&
        answer.subarray(4, 20).equals(request.subarray(4)),
    );
    turn.destroy();
    const nextA = owner('a'),
      nextB = owner('b');
    assert.ok((await nextA.start()).contacts[0].id === ca.id);
    assert.ok((await nextB.start()).contacts[0].id === cb.id);
    await call(nextB, nextA, cb, ca, true);
    assert.deepEqual(fs.readdirSync(join(dir, 'grants')), []);
  },
);
