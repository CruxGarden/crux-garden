// CG_TV_CALL_EXCHANGE must point to check-exchange, never the installed
// helper. Only a generated token and loopback meeting server are used.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { createHash, generateKeyPairSync, randomBytes } = require('node:crypto');
const { once } = require('node:events');
const { createServer } = require('node:http');
const { createInterface } = require('node:readline');
const { test } = require('node:test');
const {
  meetingServer,
} = require('../../../tools/home-runtime/visit-meeting.cjs');

const fixture = process.env.CG_TV_CALL_EXCHANGE;
const options = { skip: !fixture, timeout: 15000 };
const relay = 'turn:127.0.0.1:50944?transport=tcp';

async function listen(t, server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return server.address().port;
}

async function screen(t, port, token, mode = '--serve', env = {}) {
  const child = spawn(fixture, [mode, String(port)], {
    env: {
      ...process.env,
      CG_TV_TEST_MEETING_TOKEN: token,
      CG_TV_TEST_RELAY_ADDRESS: relay,
      CG_TV_TEST_DISCOVERY: '',
      CG_TV_TEST_SIGNING_KEY: undefined,
      CG_TV_TEST_GROUP_KEYS: undefined,
      CG_TV_TEST_PEER_KEY: undefined,
      ...env,
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  t.after(() => child.kill());
  const [host] = await once(createInterface({ input: child.stdout }), 'line');
  assert.match(host, /^127\.0\.0\.1:\d+$/);
  const origin = 'http://' + host;
  return async (action, fields = {}, expected = 200) => {
    const response = await fetch(origin + '/exchange', {
      method: 'POST',
      headers: { origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, ...fields }),
    });
    assert.equal(response.status, expected, action);
    return response.json();
  };
}

function code(type, kinds) {
  const candidates = kinds.map(
    (kind, i) =>
      'a=candidate:' +
      (i + 1) +
      ' 1 udp 1234 ' +
      (kind === 'relay' ? '127.0.0.1' : '192.168.1.4') +
      ' 54444 typ ' +
      kind,
  );
  const data = {
    type,
    sdp: ['v=0', ...candidates, ''].join('\r\n'),
    until: Date.now() + 60000,
  };
  return 'crux-visit-1.' + Buffer.from(JSON.stringify(data)).toString('base64');
}

function check({ code }, kind) {
  const { sdp } = JSON.parse(Buffer.from(code.split('.')[1], 'base64'));
  if (kind === 'relay') assert.match(sdp, /127\.0\.0\.1 54444 typ relay/);
  const expected =
    kind === 'lookup' ? ['typ host', 'typ srflx'] : ['typ ' + kind];
  assert.deepEqual(sdp.match(/typ \w+/g), expected);
}

test(
  'TVs can only meet on matching, independently selected routes',
  options,
  async (t) => {
    const token = randomBytes(32).toString('hex');
    const server = meetingServer(token, 1100);
    let requests = 0;
    server.on('request', () => requests++);
    const port = await listen(t, server);
    const [a, b] = await Promise.all([
      screen(t, port, token),
      screen(t, port, token),
    ]);
    const family = '127.0.0.1:' + port;
    assert.deepEqual(await a('options'), { family, relay });
    assert.deepEqual(await b('options'), { family, relay });
    const offer = code('offer', ['host', 'relay', 'srflx']);
    const answer = code('answer', ['host', 'relay', 'srflx']);
    await a('family-join', { family: 'other.example' }, 403);
    await a(
      'family-join',
      { family, discovery: 'stun:other.example:3478' },
      403,
    );
    await a('family-join', { family, relay: 'turns:other.example:5349' }, 403);
    await a(
      'family-host',
      { family, relay, code: code('offer', ['host']) },
      400,
    );
    const invalidLoopback = (kind, ip) => {
      const data = JSON.parse(
        Buffer.from(code('offer', [kind]).split('.')[1], 'base64'),
      );
      data.sdp = data.sdp.replace(/(?:127\.0\.0\.1|192\.168\.1\.4)/, ip);
      return (
        'crux-visit-1.' + Buffer.from(JSON.stringify(data)).toString('base64')
      );
    };
    await a(
      'family-host',
      { family, code: invalidLoopback('host', '127.0.0.1') },
      400,
    );
    await a(
      'family-host',
      { family, relay, code: invalidLoopback('relay', '127.0.0.2') },
      400,
    );
    assert.equal(requests, 0);
    await Promise.all([
      a('family-host', { family, code: offer }, 409),
      b('family-join', { family, relay }, 409),
    ]);
    assert.equal(requests, 2);
    for (const mode of [{ family }, { family, relay }]) {
      await a('options');
      await b('options');
      const pending = a('family-host', { ...mode, code: offer });
      const kind = mode.relay ? 'relay' : 'host';
      check(await b('family-join', mode), kind);
      await b('family-reply', { code: answer });
      check(await pending, kind);
      await b('family-reply', { code: answer }, 409);
    }
    assert.equal(requests, 14);
    await a('options');
    const sent = once(server, 'request');
    const waiting = a('family-join', { family }, 409);
    await sent;
    await a('stop');
    await waiting;
  },
);

test(
  'a family meeting redirect cannot send the token elsewhere',
  options,
  async (t) => {
    let forwarded = 0;
    const target = await listen(
      t,
      createServer((req, res) => {
        forwarded++;
        res.end();
      }),
    );
    const port = await listen(
      t,
      createServer((req, res) => {
        res
          .writeHead(307, {
            Location: 'http://127.0.0.1:' + target + '/v1/meet',
          })
          .end();
      }),
    );
    const call = await screen(t, port, randomBytes(32).toString('hex'));
    const { family } = await call('options');
    await call('family-join', { family }, 409);
    assert.equal(forwarded, 0);
  },
);

function listener(t, port, token, env = {}, mode = '--listen') {
  const child = spawn(fixture, [mode, String(port)], {
    env: {
      ...process.env,
      CG_TV_TEST_MEETING_TOKEN: token,
      CG_TV_TEST_DISCOVERY: '',
      CG_TV_TEST_SIGNING_KEY: undefined,
      CG_TV_TEST_GROUP_KEYS: undefined,
      CG_TV_TEST_PEER_KEY: undefined,
      ...env,
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  t.after(() => child.kill());
  let output = '';
  child.stdout.on('data', (chunk) => (output += chunk));
  return once(child, 'close').then(([status]) => {
    assert.equal(status, 0);
    return output;
  });
}

test(
  'one knock after an idle poll, followed by an independent visit',
  options,
  async (t) => {
    const token = randomBytes(32).toString('hex');
    const server = meetingServer(token, 500);
    const port = await listen(t, server);
    const family = '127.0.0.1:' + port;
    const a = await screen(t, port, token);
    const requests = [];
    server.on('request', (req) => {
      let body = '';
      req.on('data', (chunk) => (body += chunk));
      req.on('end', () => requests.push(JSON.parse(body)));
    });
    await a('ring', { family }, 403);
    assert.deepEqual(await a('options'), { family, relay });
    await a('ring', { family: 'other.example' }, 403);
    for (const extra of [
      { relay: 'turns:other.example:5349' },
      { relay: '' },
      { relay: null },
      { relay, discovery: 'stun:other:3478' },
      { relay, extra: true },
      { discovery: 'stun:other:3478' },
      { code: code('offer', ['host']) },
    ])
      await a('ring', { family, ...extra }, 403);
    assert.equal(requests.length, 0);
    const first = once(server, 'request');
    const waiting = listener(t, port, token);
    await first;
    await once(server, 'request');
    assert.deepEqual(await a('ring', { family }), {});
    assert.equal(await waiting, 'RING\n');
    assert.equal(requests.length, 5);
    assert.equal(requests[0].room, requests[1].room);
    assert.notEqual(requests[0].data, requests[1].data);
    for (const packet of requests)
      assert.match(packet.data, /^(listen|knock|confirm)\.[a-f0-9]{32}$/);
    const b = await screen(t, port, token, '--answer');
    assert.deepEqual(await b('options'), { family, relay, answerDirect: true });
    assert.deepEqual(await b('options'), { family, relay });
    const pending = a('family-host', { family, code: code('offer', ['host']) });
    check(await b('family-join', { family }), 'host');
    await b('family-reply', { code: code('answer', ['host']) });
    check(await pending, 'host');
    assert.notEqual(requests[0].room, requests[5].room);
  },
);

test(
  'failed or cancelled outgoing requests never retry or notify a late listener',
  options,
  async (t) => {
    const token = randomBytes(32).toString('hex');
    const server = meetingServer(token, 500);
    const port = await listen(t, server);
    const a = await screen(t, port, token);
    let requests = 0;
    server.on('request', () => requests++);
    const { family } = await a('options');
    await a('ring', { family }, 409);
    assert.equal(requests, 1);
    const started = once(server, 'request');
    const pending = a('ring', { family }, 409);
    await started;
    await a('ring', { family }, 409);
    await a('stop');
    await pending;
    assert.equal(requests, 2);
    assert.equal(
      await listener(t, port, token, { CG_TV_TEST_RING_MS: '250' }),
      'FAILED\n',
    );
    assert.equal(requests, 3);
  },
);

test(
  'listening closes on a revoked profile, bad reply or non-idle error',
  options,
  async (t) => {
    const token = randomBytes(32).toString('hex');
    let requests = 0;
    const server = createServer((req, res) => {
      requests++;
      if (requests === 1) return; // Stay pending until the token disappears.
      if (requests === 2) return res.writeHead(503).end();
      res.writeHead(200).end(JSON.stringify({ data: 'knock.unknown' }));
    });
    const port = await listen(t, server);
    assert.equal(
      await listener(t, port, token, { CG_TV_TEST_REVOKE_MS: '180' }),
      'FAILED\n',
    );
    assert.equal(await listener(t, port, token), 'FAILED\n');
    assert.equal(await listener(t, port, token), 'FAILED\n');
    assert.equal(requests, 3);
  },
);

test(
  'a prior knock cannot satisfy the fresh confirmation',
  options,
  async (t) => {
    const token = randomBytes(32).toString('hex');
    const seen = [];
    const port = await listen(
      t,
      createServer(async (req, res) => {
        let body = '';
        for await (const chunk of req) body += chunk;
        const { data, room } = JSON.parse(body);
        seen.push(room);
        const value = data.startsWith('listen.')
          ? 'knock.' + 'a'.repeat(32)
          : 'confirm.' + 'b'.repeat(32);
        res
          .writeHead(200, { 'Content-Type': 'application/json' })
          .end(JSON.stringify({ data: value }));
      }),
    );
    assert.equal(await listener(t, port, token), 'FAILED\n');
    assert.equal(await listener(t, port, token), 'FAILED\n');
    assert.equal(seen.length, 4);
    assert.equal(seen[0], seen[2]);
    assert.notEqual(seen[1], seen[3]);
  },
);

test(
  'relay ring reaches only the listener on the approved relay, then answers once',
  options,
  async (t) => {
    const token = randomBytes(32).toString('hex');
    const server = meetingServer(token, 2000);
    const port = await listen(t, server);
    const family = '127.0.0.1:' + port;
    const a = await screen(t, port, token);
    const packets = [];
    server.on('request', (req) => {
      let body = '';
      req.on('data', (chunk) => (body += chunk));
      req.on('end', () => packets.push(JSON.parse(body)));
    });
    await a('ring', { family, relay }, 403);
    assert.deepEqual(await a('options'), { family, relay });
    const unprovisioned = await screen(t, port, token, '--serve', {
      CG_TV_TEST_RELAY_ADDRESS: '',
    });
    assert.deepEqual(await unprovisioned('options'), { family });
    await unprovisioned('ring', { family, relay }, 403);
    assert.equal(packets.length, 0);
    const waiting = [];
    for (const address of ['', relay.replace('50944', '50945'), relay]) {
      const started = once(server, 'request');
      waiting.push(
        listener(
          t,
          port,
          token,
          {
            CG_TV_TEST_RELAY_ADDRESS: address,
            CG_TV_TEST_RING_MS: '1500',
          },
          address ? '--listen-relay' : '--listen',
        ),
      );
      await started;
    }
    assert.deepEqual(await a('ring', { family, relay }), {});
    assert.equal(await waiting[2], 'RING\n');
    assert.equal(packets.length, 6);
    assert.equal(new Set(packets.slice(0, 3).map(({ room }) => room)).size, 3);
    assert.equal(packets[2].room, packets[3].room);
    for (const packet of packets) {
      assert.deepEqual(Object.keys(packet).sort(), ['data', 'room', 'side']);
      assert.match(packet.data, /^(listen|knock|confirm)\.[a-f0-9]{32}$/);
    }
    const b = await screen(t, port, token, '--answer-relay');
    assert.deepEqual(await b('options'), { family, relay, answerRelay: relay });
    assert.deepEqual(await b('options'), { family, relay });
    const pending = a('family-host', {
      family,
      relay,
      code: code('offer', ['host', 'relay']),
    });
    check(await b('family-join', { family, relay }), 'relay');
    await b('family-reply', { code: code('answer', ['host', 'relay']) });
    check(await pending, 'relay');
    assert.deepEqual(await Promise.all(waiting), [
      'FAILED\n',
      'FAILED\n',
      'RING\n',
    ]);
  },
);

test(
  'removing or replacing a pass cancels relay invitations and never selects direct',
  options,
  async (t) => {
    const token = randomBytes(32).toString('hex');
    const server = meetingServer(token, 5000);
    const port = await listen(t, server);
    const family = '127.0.0.1:' + port;
    for (const env of [
      { CG_TV_TEST_REVOKE_RELAY_MS: '200' },
      { CG_TV_TEST_REPLACE_RELAY_MS: '200' },
    ]) {
      const b = await screen(t, port, token, '--answer-relay', env);
      const started = once(server, 'request');
      const waiting = listener(
        t,
        port,
        token,
        {
          ...env,
          CG_TV_TEST_RELAY_ADDRESS: relay,
        },
        '--listen-relay',
      );
      await started;
      assert.equal(await waiting, 'FAILED\n');
      assert.deepEqual(await b('options'), {});
      assert.deepEqual(
        await b('options'),
        env.CG_TV_TEST_REVOKE_RELAY_MS ? { family } : { family, relay },
      );
    }
  },
);

test(
  'lookup rings and call descriptions require the same explicit STUN choice',
  options,
  async (t) => {
    const token = randomBytes(32).toString('hex');
    const server = meetingServer(token, 1200);
    const port = await listen(t, server);
    const family = '127.0.0.1:' + port;
    const discovery = 'stun:127.0.0.1:3478';
    const other = 'stun:127.0.0.1:3479';
    const env = { CG_TV_TEST_DISCOVERY: discovery };
    const a = await screen(t, port, token, '--serve', env);
    let requests = 0;
    server.on('request', () => requests++);
    await a('ring', { family, discovery }, 403);
    assert.deepEqual(await a('options'), { family, discovery, relay });
    for (const fields of [
      { discovery: other },
      { discovery: '' },
      { discovery: null },
      { discovery: 'stun:other.example:3478' },
      { discovery, relay },
      { discovery, code: code('offer', ['srflx']) },
    ])
      await a('ring', { family, ...fields }, 403);
    assert.equal(requests, 0);
    const waiting = [];
    for (const [mode, address] of [
      ['--listen', discovery],
      ['--listen-relay', discovery],
      ['--listen-lookup', other],
      ['--listen-lookup', discovery],
    ]) {
      const started = once(server, 'request');
      waiting.push(
        listener(
          t,
          port,
          token,
          {
            CG_TV_TEST_DISCOVERY: address,
            CG_TV_TEST_RELAY_ADDRESS: relay,
            CG_TV_TEST_RING_MS: '1500',
          },
          mode,
        ),
      );
      await started;
    }
    assert.deepEqual(await a('ring', { family, discovery }), {});
    assert.equal(await waiting[3], 'RING\n');
    const b = await screen(t, port, token, '--answer-lookup', env);
    assert.deepEqual(await b('options'), {
      family,
      discovery,
      relay,
      answerDiscovery: discovery,
    });
    assert.deepEqual(await b('options'), { family, discovery, relay });
    const offer = code('offer', ['relay', 'srflx']);
    const pending = a('family-host', { family, discovery, code: offer });
    check(await b('family-join', { family, discovery }), 'srflx');
    await b('family-reply', { code: code('answer', ['relay', 'srflx']) });
    check(await pending, 'srflx');
    assert.deepEqual(await Promise.all(waiting), [
      'FAILED\n',
      'FAILED\n',
      'FAILED\n',
      'RING\n',
    ]);
    await a('options');
    await b('options');
    await Promise.all([
      a(
        'family-host',
        { family, discovery, code: code('offer', ['host', 'srflx']) },
        409,
      ),
      b('family-join', { family }, 409),
    ]);
  },
);

test(
  'revoking lookup cancels a pending ring and its one-use answer',
  options,
  async (t) => {
    const token = randomBytes(32).toString('hex');
    const server = meetingServer(token, 5000);
    const port = await listen(t, server);
    const family = '127.0.0.1:' + port;
    const env = {
      CG_TV_TEST_DISCOVERY: 'stun:127.0.0.1:3478',
      CG_TV_TEST_REVOKE_LOOKUP_MS: '200',
    };
    const b = await screen(t, port, token, '--answer-lookup', env);
    const started = once(server, 'request');
    const waiting = listener(t, port, token, env, '--listen-lookup');
    await started;
    assert.equal(await waiting, 'FAILED\n');
    assert.deepEqual(await b('options'), {});
    assert.deepEqual(await b('options'), { family, relay });
  },
);

function pairKeys() {
  const key = () => {
    const { d, x } = generateKeyPairSync('ed25519').privateKey.export({
      format: 'jwk',
    });
    return {
      seed: Buffer.from(d, 'base64url').toString('hex'),
      pub: Buffer.from(x, 'base64url').toString('hex'),
    };
  };
  const [a, b] = [key(), key()];
  return [
    { CG_TV_TEST_SIGNING_KEY: a.seed, CG_TV_TEST_PEER_KEY: b.pub },
    { CG_TV_TEST_SIGNING_KEY: b.seed, CG_TV_TEST_PEER_KEY: a.pub },
  ];
}

// Keep the real rendezvous server, but allow a test to replace its response.
// Each round exchanges one packet per side. Never print keys or token data.
async function pairServer(t) {
  const token = randomBytes(32).toString('hex');
  const server = meetingServer(token, 800);
  const port = await listen(t, server);
  const pair = {
    token,
    port,
    family: '127.0.0.1:' + port,
    keys: pairKeys(),
    replies: [[], []],
    packets: [],
  };
  server.prependListener('request', (req, res) => {
    let body = '',
      receiver;
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      receiver = JSON.parse(body).side;
      pair.packets.push(body);
    });
    const send = res.end;
    res.end = function (payload, ...args) {
      if (payload && res.statusCode === 200) {
        const { data } = JSON.parse(payload);
        const index = pair.replies[receiver].push(data) - 1;
        if (pair.change)
          payload = JSON.stringify({
            data: pair.change(receiver, index, data),
          });
      }
      return send.call(this, payload, ...args);
    };
  });
  return pair;
}

test(
  'paired TVs verify the ring, offer, answer and empty receipts without exposing keys',
  options,
  async (t) => {
    const pair = await pairServer(t);
    const { token, port, family, keys } = pair;
    const a = await screen(t, port, token, '--serve', keys[0]);
    const visible = { family, relay, paired: true };
    assert.deepEqual(await a('options'), visible);
    const waiting = listener(t, port, token, keys[1]);
    assert.deepEqual(await a('ring', { family }), {});
    assert.equal(await waiting, 'RING\n');
    const b = await screen(t, port, token, '--answer', keys[1]);
    assert.deepEqual(await b('options'), { ...visible, answerDirect: true });
    for (const route of [{ family }, { family, relay }]) {
      assert.deepEqual(await a('options'), visible);
      assert.deepEqual(await b('options'), visible);
      const kind = route.relay ? 'relay' : 'host';
      const offer = code('offer', [kind]),
        answer = code('answer', [kind]);
      const pending = a('family-host', { ...route, code: offer });
      assert.deepEqual(await b('family-join', route), {
        code: offer,
        verifiedPair: true,
      });
      assert.deepEqual(await b('family-reply', { code: answer }), {
        verifiedPair: true,
      });
      assert.deepEqual(await pending, { code: answer, verifiedPair: true });
    }
    t.diagnostic('ASSISTED_ROLE pair-host');
    t.diagnostic('ASSISTED_ROLE pair-guest');
    assert.equal(pair.packets.length, 20);
    for (const body of pair.packets) {
      assert.ok(
        !keys.some((key) =>
          Object.values(key).some((value) => body.includes(value)),
        ),
      );
      assert.match(JSON.parse(body).data, /^[a-zA-Z0-9+/]{86}==\./);
    }
  },
);

test(
  'partial, invalid and self identities are never treated as an unpaired TV',
  options,
  async (t) => {
    const { token, port, keys } = await pairServer(t);
    const [a, b] = keys;
    for (const invalid of [
      { CG_TV_TEST_SIGNING_KEY: a.CG_TV_TEST_SIGNING_KEY },
      { CG_TV_TEST_PEER_KEY: a.CG_TV_TEST_PEER_KEY },
      { ...a, CG_TV_TEST_SIGNING_KEY: 'a'.repeat(63) },
      { ...a, CG_TV_TEST_SIGNING_KEY: token },
      { ...a, CG_TV_TEST_PEER_KEY: 'F'.repeat(64) },
      { ...a, CG_TV_TEST_PEER_KEY: '0'.repeat(64) },
      { ...a, CG_TV_TEST_PEER_KEY: b.CG_TV_TEST_PEER_KEY },
    ]) {
      const client = await screen(t, port, token, '--serve', invalid);
      assert.deepEqual(await client('options'), {});
    }
  },
);

test(
  'mismatched peers, unsigned peers and revoked pair profiles cannot ring',
  options,
  async (t) => {
    const pair = await pairServer(t);
    const { token, port, family, keys } = pair;
    const a = await screen(t, port, token, '--serve', keys[0]);
    await a('options');
    for (const other of [pairKeys()[1], {}]) {
      const waiting = listener(t, port, token, {
        ...other,
        CG_TV_TEST_RING_MS: '1200',
      });
      await a('ring', { family }, 409);
      assert.equal(await waiting, 'FAILED\n');
    }
    const b = await screen(t, port, token, '--answer', {
      ...keys[1],
      CG_TV_TEST_REVOKE_PAIR_MS: '200',
    });
    const waiting = listener(t, port, token, {
      ...keys[1],
      CG_TV_TEST_REVOKE_PAIR_MS: '200',
    });
    assert.equal(await waiting, 'FAILED\n');
    assert.deepEqual(await b('options'), {});
  },
);

test(
  'an old signed ring confirmation cannot satisfy a new nonce pair',
  options,
  async (t) => {
    const pair = await pairServer(t);
    const { token, port, family, keys } = pair;
    const a = await screen(t, port, token, '--serve', keys[0]);
    await a('options');
    const first = listener(t, port, token, keys[1]);
    await a('ring', { family });
    assert.equal(await first, 'RING\n');
    pair.change = (side, index, data) =>
      index === 3 ? pair.replies[side][1] : data;
    const second = listener(t, port, token, keys[1]);
    await a('ring', { family }, 409);
    assert.equal(await second, 'FAILED\n');
  },
);

test(
  'tampered SDP or a signature from an earlier empty receipt fails closed',
  options,
  async (t) => {
    for (const direction of ['offer', 'answer', 'receipt']) {
      const pair = await pairServer(t);
      const { token, port, family, keys } = pair;
      const a = await screen(t, port, token, '--serve', keys[0]);
      const b = await screen(t, port, token, '--serve', keys[1]);
      await a('options');
      await b('options');
      const offer = code('offer', ['host']),
        answer = code('answer', ['host']);
      // Substitute an otherwise valid description with a different candidate.
      const replace = (wire) => {
        const [signature, tag, encoded] = wire.split('.');
        const value = JSON.parse(Buffer.from(encoded, 'base64'));
        value.sdp = value.sdp.replace('54444', '54445');
        return [
          signature,
          tag,
          Buffer.from(JSON.stringify(value)).toString('base64'),
        ].join('.');
      };
      pair.change = (side, index, data) => {
        if (direction === 'offer' && side === 1 && index === 2)
          return replace(data);
        if (direction === 'answer' && side === 0 && index === 3)
          return replace(data);
        if (direction === 'receipt' && side === 1 && index === 3)
          return pair.replies[1][1];
        return data;
      };
      const pending = a(
        'family-host',
        { family, code: offer },
        direction === 'receipt' ? 200 : 409,
      );
      if (direction === 'offer') {
        assert.deepEqual(await b('family-join', { family }, 409), {});
      } else {
        assert.deepEqual(await b('family-join', { family }), {
          code: offer,
          verifiedPair: true,
        });
        const receipt = await b(
          'family-reply',
          { code: answer },
          direction === 'receipt' ? 409 : 200,
        );
        assert.deepEqual(
          receipt,
          direction === 'receipt' ? {} : { verifiedPair: true },
        );
      }
      assert.deepEqual(
        await pending,
        direction === 'receipt' ? { code: answer, verifiedPair: true } : {},
      );
    }
  },
);

test(
  'replaying signed readiness and confirmation cannot solicit a new offer',
  options,
  async (t) => {
    const pair = await pairServer(t);
    const { token, port, family, keys } = pair;
    const a = await screen(t, port, token, '--serve', keys[0]);
    const b = await screen(t, port, token, '--serve', keys[1]);
    for (const replay of [false, true]) {
      await a('options');
      await b('options');
      const start = pair.packets.length;
      if (replay) pair.change = (side, index) => pair.replies[side][index - 4];
      const pending = a(
        'family-host',
        { family, code: code('offer', ['host']) },
        replay ? 409 : 200,
      );
      const invitation = await b('family-join', { family }, replay ? 409 : 200);
      if (replay) {
        assert.deepEqual(invitation, {});
        assert.deepEqual(await pending, {});
        assert.equal(pair.packets.length - start, 4);
        assert.ok(
          !pair.packets
            .slice(start)
            .some((data) => data.includes('crux-visit-1.')),
        );
      } else {
        assert.equal(invitation.verifiedPair, true);
        await b('family-reply', { code: code('answer', ['host']) });
        assert.equal((await pending).verifiedPair, true);
      }
    }
  },
);

function groupKeys() {
  const keys = Array.from({ length: 3 }, () => {
    const { d, x } = generateKeyPairSync('ed25519').privateKey.export({
      format: 'jwk',
    });
    return {
      seed: Buffer.from(d, 'base64url').toString('hex'),
      pub: Buffer.from(x, 'base64url').toString('hex'),
    };
  });
  const roster = keys.map(({ pub }) => pub).join(',');
  return keys.map(({ seed }) => ({
    CG_TV_TEST_SIGNING_KEY: seed,
    CG_TV_TEST_GROUP_KEYS: roster,
  }));
}

async function groupScreen(t, server, identities, groupSeat, overrides = {}) {
  const post = await screen(t, server.port, server.token, '--serve', {
    CG_TV_TEST_RELAY_ADDRESS: '',
    ...identities[groupSeat],
    ...overrides,
  });
  const expected = { family: server.family, groupSeat };
  if (overrides.CG_TV_TEST_DISCOVERY)
    expected.discovery = overrides.CG_TV_TEST_DISCOVERY;
  if (overrides.CG_TV_TEST_RELAY_ADDRESS)
    expected.relay = overrides.CG_TV_TEST_RELAY_ADDRESS;
  assert.deepEqual(await post('options'), expected);
  return post;
}

async function groupExchange(family, screens, low, high, route = {}) {
  const expected = route.relay ? 'relay' : route.discovery ? 'lookup' : 'host';
  const a = screens[low],
    b = screens[high];
  const offer = code('offer', ['host', 'relay', 'srflx']);
  const answer = code('answer', ['host', 'relay', 'srflx']);
  const pending = a('group-host', {
    family,
    ...route,
    other: high,
    code: offer,
  });
  const invitation = await b('group-join', { family, ...route, other: low });
  assert.equal(invitation.verifiedPair, true);
  check(invitation, expected);
  await b('group-reply', { other: high, code: answer }, 403);
  await b('family-reply', { code: answer }, 403);
  assert.deepEqual(await b('group-reply', { other: low, code: answer }), {
    verifiedPair: true,
  });
  const response = await pending;
  assert.equal(response.verifiedPair, true);
  check(response, expected);
}

test(
  'three TVs visit each approved peer once in seat order, without family fallback',
  options,
  async (t) => {
    const server = await pairServer(t);
    const { family } = server;
    const identities = groupKeys();
    const screens = await Promise.all(
      identities.map((_, seat) => groupScreen(t, server, identities, seat)),
    );
    const [a, b] = screens;
    const offer = code('offer', ['host']);
    await a('options', {}, 409);
    await a('ring', { family }, 403);
    await a('family-host', { family, code: offer }, 403);
    await b('family-join', { family }, 403);
    await a('group-join', { family, other: 1 }, 403);
    await b('group-host', { family, other: 0, code: offer }, 403);
    for (const other of [0, 2, 3, '1', true, 1.2, null])
      await a('group-host', { family, other, code: offer }, 403);
    for (const extra of [
      { family: 'other.example' },
      { relay },
      { discovery: 'stun:127.0.0.1:3478' },
    ])
      await a('group-host', { family, other: 1, code: offer, ...extra }, 403);
    assert.equal(server.packets.length, 0);
    for (const [low, high] of [
      [0, 1],
      [0, 2],
      [1, 2],
    ]) {
      await groupExchange(family, screens, low, high);
      await screens[low](
        'group-host',
        { family, other: high, code: offer },
        403,
      );
      await screens[high]('group-join', { family, other: low }, 403);
    }
    assert.equal(server.packets.length, 24);
    const rooms = server.packets.map((body) => JSON.parse(body).room);
    assert.equal(new Set(rooms).size, 12);
    for (const {
      CG_TV_TEST_SIGNING_KEY: seed,
      CG_TV_TEST_GROUP_KEYS: roster,
    } of identities)
      assert.ok(
        [seed, ...roster.split(',')].every(
          (key) => !server.packets.some((body) => body.includes(key)),
        ),
      );
    t.diagnostic('ASSISTED_ROLE group');
    await a('stop');
    await a('options', {}, 409);
    await a('family-join', { family }, 403);
  },
);

test(
  'a malformed TV group cannot become an ordinary pair',
  options,
  async (t) => {
    const server = await pairServer(t);
    const { token, port, family } = server;
    const [a] = groupKeys();
    const [first, second, third] = a.CG_TV_TEST_GROUP_KEYS.split(',');
    for (const extra of [
      { CG_TV_TEST_PEER_KEY: second },
      { CG_TV_TEST_DISCOVERY: 'stun:other.example:3478' },
      { CG_TV_TEST_SIGNING_KEY: undefined },
      { CG_TV_TEST_SIGNING_KEY: randomBytes(32).toString('hex') },
      { CG_TV_TEST_GROUP_KEYS: [first, second].join(',') },
      { CG_TV_TEST_GROUP_KEYS: [first, second, second].join(',') },
      { CG_TV_TEST_GROUP_KEYS: [first, second, third, third].join(',') },
      { CG_TV_TEST_GROUP_KEYS: [first, second, 'a'.repeat(63)].join(',') },
    ]) {
      const post = await screen(t, port, token, '--serve', { ...a, ...extra });
      assert.deepEqual(await post('options'), {});
      await post(
        'group-host',
        { family, other: 1, code: code('offer', ['host']) },
        403,
      );
      await post('family-join', { family }, 403);
    }
    assert.equal(await listener(t, port, token, a), 'FAILED\n');
    assert.equal(server.packets.length, 0);
  },
);

test(
  'a different third member prevents even the first group exchange',
  options,
  async (t) => {
    const server = await pairServer(t);
    const { family } = server;
    const ids = groupKeys();
    const a = await groupScreen(t, server, ids, 0);
    const roster = ids[0].CG_TV_TEST_GROUP_KEYS.split(',');
    roster[2] = groupKeys()[0].CG_TV_TEST_GROUP_KEYS.split(',')[2];
    const b = await groupScreen(t, server, ids, 1, {
      CG_TV_TEST_GROUP_KEYS: roster.join(','),
    });
    const host = { family, other: 1, code: code('offer', ['host']) };
    await Promise.all([
      a('group-host', host, 409),
      b('group-join', { family, other: 0 }, 409),
    ]);
    assert.equal(server.packets.length, 2);
    assert.notEqual(
      JSON.parse(server.packets[0]).room,
      JSON.parse(server.packets[1]).room,
    );
    await a('group-host', host, 403);
    await a('options', {}, 409);
    await a('family-host', { family, code: host.code }, 403);
  },
);

test(
  'a change of seat order between peers invalidates the remaining visit',
  options,
  async (t) => {
    const server = await pairServer(t);
    const ids = groupKeys();
    const b = await groupScreen(t, server, ids, 1);
    const a = await groupScreen(t, server, ids, 0, {
      CG_TV_TEST_CHANGE_ROSTER_MS: '1000',
    });
    await groupExchange(server.family, [a, b], 0, 1);
    await new Promise((resolve) => setTimeout(resolve, 1200));
    await a(
      'group-host',
      { family: server.family, other: 2, code: code('offer', ['host']) },
      403,
    );
    await a('options', {}, 409);
    assert.equal(server.packets.length, 8);
  },
);

const lookup = 'stun:127.0.0.1:3478';
const routes = {
  CG_TV_TEST_DISCOVERY: lookup,
  CG_TV_TEST_RELAY_ADDRESS: relay,
};

test(
  'three TVs stay on one chosen route and filter every description accordingly',
  options,
  async (t) => {
    for (const selected of [{ discovery: lookup }, { relay }, {}]) {
      const server = await pairServer(t);
      const { family } = server;
      const ids = groupKeys();
      const screens = await Promise.all(
        ids.map((_, seat) => groupScreen(t, server, ids, seat, routes)),
      );
      const [a, b] = screens;
      const offer = code('offer', ['host', 'relay', 'srflx']);
      for (const extra of [
        { discovery: lookup, relay },
        { discovery: lookup + '0' },
        { relay: relay.replace('50944', '50945') },
        { relay: null },
      ]) {
        await a('group-host', { family, other: 1, code: offer, ...extra }, 403);
        await b('group-join', { family, other: 0, ...extra }, 403);
      }
      assert.equal(server.packets.length, 0);
      await groupExchange(family, screens, 0, 1, selected);
      for (const change of [{ discovery: lookup }, { relay }, {}]) {
        if (
          change.discovery === selected.discovery &&
          change.relay === selected.relay
        )
          continue;
        await a(
          'group-host',
          { family, other: 2, code: offer, ...change },
          403,
        );
        await b(
          'group-host',
          { family, other: 2, code: offer, ...change },
          403,
        );
      }
      assert.equal(server.packets.length, 8);
      await groupExchange(family, screens, 0, 2, selected);
      await groupExchange(family, screens, 1, 2, selected);
      assert.equal(server.packets.length, 24);
    }
  },
);

test(
  'three-TV relay mode cannot send a direct-only offer',
  options,
  async (t) => {
    const server = await pairServer(t);
    const a = await groupScreen(t, server, groupKeys(), 0, routes);
    const invite = {
      family: server.family,
      other: 1,
      code: code('offer', ['host', 'srflx']),
    };
    await a('group-host', { ...invite, relay }, 400);
    await a('group-host', invite, 403);
    assert.equal(server.packets.length, 0);
  },
);

test(
  'three-TV lookup and relay rooms require identical endpoints',
  options,
  async (t) => {
    for (const useRelay of [true, false]) {
      const server = await pairServer(t);
      const { family } = server;
      const ids = groupKeys();
      const a = await groupScreen(t, server, ids, 0, routes);
      const otherRelay = relay.replace('50944', '50945');
      const otherLookup = lookup.replace('3478', '3479');
      const b = await groupScreen(t, server, ids, 1, {
        CG_TV_TEST_DISCOVERY: otherLookup,
        CG_TV_TEST_RELAY_ADDRESS: otherRelay,
      });
      await Promise.all([
        a(
          'group-host',
          {
            family,
            other: 1,
            code: code('offer', ['host', 'relay', 'srflx']),
            ...(useRelay ? { relay } : { discovery: lookup }),
          },
          409,
        ),
        b(
          'group-join',
          {
            family,
            other: 0,
            ...(useRelay ? { relay: otherRelay } : { discovery: otherLookup }),
          },
          409,
        ),
      ]);
      assert.equal(server.packets.length, 2);
      assert.notEqual(
        JSON.parse(server.packets[0]).room,
        JSON.parse(server.packets[1]).room,
      );
    }
  },
);

test(
  'three-TV proofs from a lookup cannot be replayed on a relay',
  options,
  async (t) => {
    const server = await pairServer(t);
    const { family } = server;
    const ids = groupKeys();
    const fresh = () =>
      Promise.all(
        [0, 1].map((seat) => groupScreen(t, server, ids, seat, routes)),
      );
    await groupExchange(family, await fresh(), 0, 1, { discovery: lookup });
    const [a, b] = await fresh();
    server.change = (side) => server.replies[side][0];
    await Promise.all([
      a(
        'group-host',
        { family, relay, other: 1, code: code('offer', ['relay']) },
        409,
      ),
      b('group-join', { family, relay, other: 0 }, 409),
    ]);
    assert.equal(server.packets.length, 10);
  },
);

test(
  'revoked lookup and replaced relay passes cancel the second group link',
  options,
  async (t) => {
    for (const [change, selected] of [
      [{ CG_TV_TEST_REVOKE_LOOKUP_MS: '1000' }, { discovery: lookup }],
      [{ CG_TV_TEST_REPLACE_RELAY_MS: '1000' }, { relay }],
    ]) {
      const server = await pairServer(t);
      const { family } = server;
      const ids = groupKeys();
      const b = await groupScreen(t, server, ids, 1, routes);
      const a = await groupScreen(t, server, ids, 0, { ...routes, ...change });
      await groupExchange(family, [a, b], 0, 1, selected);
      await new Promise((resolve) => setTimeout(resolve, 1200));
      const offer = {
        family,
        other: 2,
        code: code('offer', ['host', 'relay', 'srflx']),
      };
      await a('group-host', { ...offer, ...selected }, 403);
      await a('group-host', offer, 403);
      assert.equal(server.packets.length, 8);
    }
  },
);

function guestProfile(ids, seat) {
  const digest = createHash('sha256')
    .update(
      Buffer.from(ids[seat].CG_TV_TEST_GROUP_KEYS.replaceAll(',', ''), 'hex'),
    )
    .digest('hex');
  return {
    ...routes,
    ...ids[seat],
    CG_TV_TEST_GROUP_TAG: 'group:' + (seat + 1) + ':' + digest,
  };
}

test(
  'only the first TV rings both approved guests, then visits on the same route',
  options,
  async (t) => {
    for (const [suffix, selected, answer] of [
      ['', {}, { answerDirect: true }],
      ['-lookup', { discovery: lookup }, { answerDiscovery: lookup }],
      ['-relay', { relay }, { answerRelay: relay }],
    ]) {
      const server = await pairServer(t);
      const { family, port, token } = server;
      const ids = groupKeys();
      const host = await groupScreen(t, server, ids, 0, routes);
      const wrong = selected.relay ? { discovery: lookup } : { relay };
      await host('group-ring', { family, relay, discovery: lookup }, 403);
      await host('group-ring', { family, other: 1 }, 403);
      const waiting = [1, 2].map((seat) =>
        listener(
          t,
          port,
          token,
          guestProfile(ids, seat),
          '--listen-group' + suffix,
        ),
      );
      assert.deepEqual(await host('group-ring', { family, ...selected }), {
        verifiedGroup: true,
      });
      assert.deepEqual(await Promise.all(waiting), ['RING\n', 'RING\n']);
      assert.equal(server.packets.length, 20);
      await host('group-ring', { family, ...selected }, 403);
      await host(
        'group-host',
        { family, ...wrong, other: 1, code: code('offer', ['host', 'relay']) },
        403,
      );
      const screens = [host];
      for (const seat of [1, 2]) {
        const guest = await screen(
          t,
          port,
          token,
          '--answer-group' + suffix,
          guestProfile(ids, seat),
        );
        assert.deepEqual(await guest('options'), {
          family,
          groupSeat: seat,
          discovery: lookup,
          relay,
          ...answer,
        });
        await guest('options', {}, 409);
        await guest('group-ring', { family, ...selected }, 403);
        await guest('group-join', { family, ...wrong, other: 0 }, 403);
        screens.push(guest);
      }
      for (const [lo, hi] of [
        [0, 1],
        [0, 2],
        [1, 2],
      ])
        await groupExchange(family, screens, lo, hi, selected);
    }
  },
);

test(
  'absent or wrong-route group guests cannot cause a partial ring',
  options,
  async (t) => {
    const server = await pairServer(t);
    const { family, port, token } = server;
    const ids = groupKeys();
    const host = await groupScreen(t, server, ids, 0, {
      ...routes,
      CG_TV_TEST_RING_MS: '600',
    });
    const guest = await groupScreen(t, server, ids, 2, routes);
    await guest('group-ring', { family }, 403);
    assert.equal(server.packets.length, 0);
    const waiting = [1, 2].map((seat) =>
      listener(
        t,
        port,
        token,
        { ...guestProfile(ids, seat), CG_TV_TEST_RING_MS: '1200' },
        seat === 1 ? '--listen-group' : '--listen-group-relay',
      ),
    );
    assert.deepEqual(await host('group-ring', { family }, 409), {});
    assert.deepEqual(await Promise.all(waiting), ['FAILED\n', 'FAILED\n']);
    await host('group-ring', { family }, 403);
    await host(
      'group-host',
      { family, other: 1, code: code('offer', ['host']) },
      403,
    );
  },
);

test(
  'a cancelled or revoked group ring cannot succeed later',
  options,
  async (t) => {
    for (const revoke of [false, true]) {
      const server = await pairServer(t);
      const { family, port, token } = server;
      const ids = groupKeys();
      const host = await groupScreen(t, server, ids, 0, {
        ...routes,
        ...(revoke ? { CG_TV_TEST_REVOKE_RELAY_MS: '350' } : {}),
      });
      const waiting = listener(
        t,
        port,
        token,
        { ...guestProfile(ids, 1), CG_TV_TEST_RING_MS: '1500' },
        '--listen-group-relay',
      );
      const pending = host('group-ring', { family, relay }, 409);
      if (!revoke) {
        await new Promise((resolve) => setTimeout(resolve, 160));
        await host('stop');
      }
      assert.deepEqual(await pending, {});
      assert.equal(await waiting, 'FAILED\n');
      await host(
        'group-host',
        { family, relay, other: 1, code: code('offer', ['relay']) },
        403,
      );
    }
  },
);

test(
  'one replayed group receipt prevents both prompts and a success report',
  options,
  async (t) => {
    const server = await pairServer(t);
    const { family, port, token } = server;
    const ids = groupKeys();
    let old;
    for (const replay of [false, true]) {
      const host = await groupScreen(t, server, ids, 0);
      let receipts = 0;
      server.change = (side, index, data) => {
        if (side === 0 && data.endsWith('.received')) {
          receipts++;
          if (replay && receipts === 2) return old;
          if (!replay && receipts === 2) old = data;
        }
        return data;
      };
      const waiting = [1, 2].map((seat) =>
        listener(t, port, token, guestProfile(ids, seat), '--listen-group'),
      );
      assert.deepEqual(
        await host('group-ring', { family }, replay ? 409 : 200),
        replay ? {} : { verifiedGroup: true },
      );
      assert.equal(receipts, 2);
      assert.deepEqual(
        await Promise.all(waiting),
        replay ? ['FAILED\n', 'FAILED\n'] : ['RING\n', 'RING\n'],
      );
    }
  },
);

test(
  'answer or listen requires the exact guest tag, and a rotated roster cancels pre-approval',
  options,
  async (t) => {
    const server = await pairServer(t);
    const { port, token } = server;
    const ids = groupKeys();
    const otherTag = guestProfile(ids, 2).CG_TV_TEST_GROUP_TAG;
    for (const mode of ['--listen-group', '--answer-group']) {
      const helper = spawn(fixture, [mode, String(port)], {
        env: {
          ...process.env,
          ...guestProfile(ids, 1),
          CG_TV_TEST_MEETING_TOKEN: token,
          CG_TV_TEST_GROUP_TAG: otherTag,
        },
        stdio: ['ignore', 'pipe', 'inherit'],
      });
      t.after(() => helper.kill());
      let output = '';
      helper.stdout.on('data', (chunk) => (output += chunk));
      assert.deepEqual(await once(helper, 'close'), [2, null]);
      assert.equal(output, '');
    }
    const guest = await screen(t, port, token, '--answer-group', {
      ...guestProfile(ids, 1),
      CG_TV_TEST_CHANGE_ROSTER_MS: '160',
    });
    await new Promise((resolve) => setTimeout(resolve, 320));
    assert.deepEqual(await guest('options'), {});
    await guest('options', {}, 409);
    assert.equal(server.packets.length, 0);
  },
);
