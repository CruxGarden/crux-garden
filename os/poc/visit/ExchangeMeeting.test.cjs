// CG_TV_CALL_EXCHANGE must point to check-exchange, never the installed
// helper. Only a generated token and loopback meeting server are used.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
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

async function screen(t, port, token) {
  const child = spawn(fixture, ['--serve', String(port)], {
    env: {
      ...process.env,
      CG_TV_TEST_MEETING_TOKEN: token,
      CG_TV_TEST_RELAY_ADDRESS: relay,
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
  assert.deepEqual(sdp.match(/typ \w+/g), ['typ ' + kind]);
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
