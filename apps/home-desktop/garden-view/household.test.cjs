// Exercise the real native dispatcher, owner HTTP server, and scoped
// pairing transport. Every listener and asset is local to this test.
const assert = require('node:assert/strict');
const test = require('node:test');
const { createHash, randomBytes } = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const { Module } = require('node:module');
const { tmpdir } = require('node:os');
const { delimiter, join, resolve } = require('node:path');

// The private pairing certificate uses Home's bundled node-forge.
process.env.NODE_PATH = [
  join(__dirname, '../../../tools/home-runtime/node_modules'),
  process.env.NODE_PATH,
]
  .filter(Boolean)
  .join(delimiter);
Module._initPaths();
const { startHome } = require('./home.cjs');
const runtime = resolve(process.env.FILES_API || '../api/build/local-runtime');
const list = { op: 'list' };
const status = { op: 'status' };

async function fixture(t) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'household-'));
  let home,
    serial = 0;
  t.after(async () => {
    await home?.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  async function restart() {
    await home?.close();
    home = await startHome(runtime, dir, { loopbackPairing: true });
  }
  await restart();
  const key = () => new URL(home.url).hash.slice(1);
  async function native(area, value) {
    const id = 'household-' + ++serial;
    const reply = await home.navigate({
      v: 1,
      id,
      op: 'household',
      area,
      value,
    });
    assert.equal(reply.id, id);
    assert.equal(reply.v, 1);
    return reply.result;
  }
  async function request(
    area,
    body,
    { token = key(), origin, method = 'POST', type = 'application/json' } = {},
  ) {
    const url = new URL(home.url);
    const response = await fetch(url.origin + '/api/' + area, {
      method,
      headers: {
        Origin: origin ?? url.origin,
        'Content-Type': type,
        ...(token && { Authorization: 'Bearer ' + token }),
      },
      body:
        method === 'POST'
          ? typeof body === 'string'
            ? body
            : JSON.stringify(body)
          : undefined,
    });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const text = await response.text();
    assert.ok(!text.includes(key()));
    return { status: response.status, body: text ? JSON.parse(text) : null };
  }
  async function web(area, packet) {
    const result = await request(area, packet, packet ? {} : { method: 'GET' });
    assert.equal(result.status, 200);
    return result.body;
  }
  return { native, request, web, restart, key, dir };
}

test('native and browser use the same persisted owner agenda across restarts', async (t) => {
  const { native, web, request, key, restart } = await fixture(t);
  const start = {
    op: 'add',
    kind: 'reminder',
    at: Date.now() - 60_000,
    title: 'Feed the birds',
  };
  const initial = await native('agenda', start);
  const [{ id, occurrence }] = initial.due;
  assert.deepEqual(await web('agenda', list), initial);
  assert.deepEqual(await native('agenda', { op: 'tick' }), { count: 1 });
  assert.deepEqual(await web('agenda', { op: 'tick' }), { count: 1 });
  assert.equal(initial.history.length, 1);
  const future = Date.now() + 3600000;
  const snoozed = await web('agenda', {
    op: 'snooze',
    id,
    occurrence,
    at: future,
  });
  assert.deepEqual(snoozed.due, []);
  assert.equal(snoozed.history[0].state, 'snoozed');
  const token = key();
  await restart();
  assert.equal((await request('agenda', list, { token })).status, 401);
  assert.deepEqual(await native('agenda', list), snoozed);
  assert.equal(
    (await native('agenda', { op: 'complete', id, occurrence })).items.length,
    0,
  );
  const series = await web('agenda', {
    ...start,
    kind: 'task',
    repeat: 'daily',
  });
  const task = series.due[0];
  const next = await native('agenda', {
    op: 'dismiss',
    id: task.id,
    occurrence: task.occurrence,
  });
  assert.equal(next.due.length, 0);
  assert.ok(next.items[0].at > start.at);
  const cancelled = await web('agenda', { op: 'cancel', id: task.id });
  assert.deepEqual(
    cancelled.history.map((h) => h.state),
    ['cancelled', 'dismissed', 'completed'],
  );
  await restart();
  assert.deepEqual(await native('agenda', list), cancelled);
});

test('household endpoints require an owner, same origin and correct request shape', async (t) => {
  const { native, request } = await fixture(t);
  for (const area of ['agenda', 'lights']) {
    const read = area === 'agenda' ? list : status;
    for (const [body, opts, expected] of [
      [read, { token: null }, 401],
      [read, { token: 'invalid' }, 401],
      [read, { origin: 'https://example.invalid' }, 403],
      [read, { method: 'GET' }, 405],
      [read, { type: 'text/plain' }, 415],
      ['{', {}, 400],
      ['x'.repeat(81921), {}, 413],
      [null, {}, 400],
      ['[]', {}, 400],
      [{ op: 'unsupported' }, {}, 400],
    ]) {
      const response = await request(area, body, opts);
      assert.equal(response.status, expected);
      if (expected === 401 || expected === 403)
        assert.equal(response.body, null);
    }
    assert.ok((await native(area, {})).error);
    assert.ok((await native(area, { op: 'unsupported' })).error);
  }
  const bad = {
    op: 'add',
    kind: 'task',
    title: 'Do not run',
    at: Date.now(),
    script: 'unexpected',
  };
  assert.equal((await request('agenda', bad)).status, 400);
  assert.ok((await native('agenda', bad)).error);
  assert.deepEqual((await native('agenda', list)).items, []);
  assert.equal((await native('lights', status)).connected, false);
});

async function pairPhone(web, edit = true) {
  const invite = await web('devices', {
    op: 'invite',
    host: '127.0.0.1',
    name: 'Test phone',
    edit,
    manage: edit,
    calendar: true, // Attempts to include Calendar at invitation must be ignored.
  });
  const [, host, port, pin, code] = invite.code.split(':');
  assert.equal(host, '127.0.0.1');
  function call(path, token, data) {
    return new Promise((resolve, reject) => {
      const req = https.request(
        {
          host,
          port,
          path,
          agent: false,
          method: data ? 'POST' : 'GET',
          // Trust the exact certificate from this temporary invitation.
          rejectUnauthorized: false,
          headers: {
            Authorization: 'Bearer ' + token,
            'Content-Type': 'application/json',
          },
        },
        (res) => {
          let body = '';
          res.on('data', (part) => (body += part));
          res.on('end', () => resolve({ status: res.statusCode, body }));
        },
      );
      req.on('error', reject);
      req.on('socket', (socket) =>
        socket.once('secureConnect', () => {
          if (
            createHash('sha256')
              .update(socket.getPeerCertificate().raw)
              .digest('hex') !== pin
          )
            return req.destroy(Error('Unexpected test certificate.'));
          req.end(data ? JSON.stringify(data) : undefined);
        }),
      );
    });
  }
  const response = await call('/api/pair', code, {});
  assert.equal(response.status, 200);
  const { token, manage } = JSON.parse(response.body);
  assert.equal(manage, edit);
  return { call, token };
}

test('a paired Files management grant excludes owner-only household actions', async (t) => {
  const { web, request } = await fixture(t);
  const { call, token } = await pairPhone(web);
  assert.equal((await call('/api/shelf', token)).status, 200);
  for (const [area, value] of [
    ['agenda', list],
    ['lights', status],
  ]) {
    assert.deepEqual(await call('/api/' + area, token, value), {
      status: 403,
      body: '',
    });
    assert.equal((await request(area, value, { token })).status, 401);
  }
});

test('Calendar is a separate, persistent per-phone grant and cannot manage peers, Files or appliances', async (t) => {
  const { web, native, request, restart } = await fixture(t);
  const { call, token } = await pairPhone(web, false);
  const second = await pairPhone(web);
  const [phone] = (await web('devices')).devices;
  const grant = { op: 'calendar', id: phone.id, enabled: true };
  const denied = { status: 403, body: '' };
  const agenda = (body = list) => call('/api/agenda', token, body);
  assert.deepEqual(await agenda(), denied);
  assert.deepEqual(await call('/api/devices', token, grant), denied);
  for (const args of [{ enabled: 'true' }, { id: 'missing' }])
    assert.equal((await request('devices', { ...grant, ...args })).status, 400);
  assert.deepEqual(await agenda(), denied);
  assert.equal((await web('devices', grant)).devices[0].calendar, true);
  await restart();
  assert.equal((await web('devices')).devices[0].calendar, true);
  assert.deepEqual(
    await second.call('/api/agenda', second.token, list),
    denied,
  );
  assert.deepEqual(await call('/api/devices', token, grant), denied);
  assert.deepEqual(
    await call('/api/lights', token, {
      op: 'temperature',
      id: 'climate.hall',
      target: 70,
    }),
    denied,
  );
  assert.deepEqual(await call('/api/shelf', token, { op: 'create' }), denied);
  assert.deepEqual(await call('/api/agenda', token), denied);
  const result = await agenda({
    op: 'add',
    kind: 'task',
    title: 'Water herbs',
    at: Date.now() - 1000,
  });
  assert.equal(result.status, 200);
  assert.deepEqual(JSON.parse(result.body), await native('agenda', list));
  const [{ id, occurrence }] = JSON.parse(result.body).due;
  assert.equal((await agenda({ op: 'complete', id })).status, 400);
  const complete = { op: 'complete', id, occurrence };
  const both = await Promise.all([agenda(complete), agenda(complete)]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 400]);
  assert.equal((await web('agenda', list)).history.length, 1);
  await web('devices', { ...grant, enabled: false });
  assert.deepEqual(await agenda(), denied);
  assert.equal((await call('/api/shelf', token)).status, 200);
  await restart();
  assert.deepEqual(await agenda(), denied);
  await web('devices', grant);
  await web('devices', { op: 'revoke', id: phone.id });
  assert.deepEqual(await agenda(), denied);
  assert.deepEqual(await call('/api/shelf', token), denied);
});

test('withdrawing Calendar during a storage read blocks a queued write even after immediate re-grant', async (t) => {
  const { web, native } = await fixture(t);
  const { call, token } = await pairPhone(web);
  const [phone] = (await web('devices')).devices;
  const grant = (enabled) =>
    web('devices', { op: 'calendar', id: phone.id, enabled });
  await grant(true);
  const prototype = require(runtime).LocalGraphRuntime.prototype;
  const get = prototype.get;
  let interrupted = false;
  t.mock.method(prototype, 'get', async function (sql, args) {
    const row = await get.call(this, sql, args);
    if (String(args?.[0]).startsWith('home:agenda:1:') && !interrupted) {
      interrupted = true;
      await grant(false);
      await grant(true);
    }
    return row;
  });
  const pending = await call('/api/agenda', token, {
    op: 'add',
    at: Date.now(),
    kind: 'task',
    title: 'Expired request',
  });
  assert.ok(interrupted);
  assert.deepEqual(pending, { status: 403, body: '' });
  assert.deepEqual((await native('agenda', list)).items, []);
  assert.equal((await call('/api/agenda', token, list)).status, 200);
});

test('Home Assistant tokens and permitted lights remain separate in native and browser sessions', async (t) => {
  const { native, web, request, restart, key, dir } = await fixture(t);
  const local = randomBytes(24).toString('hex'),
    browser = randomBytes(24).toString('hex');
  const active = new Set(),
    writes = [];
  const server = http.createServer(async (req, res) => {
    const token = req.headers.authorization;
    const id =
      token === 'Bearer ' + local
        ? 'light.native'
        : token === 'Bearer ' + browser
          ? 'light.browser'
          : null;
    if (!id) {
      res.writeHead(401);
      res.end();
      return;
    }
    res.setHeader('Content-Type', 'application/json');
    const light = {
      entity_id: id,
      state: active.has(id) ? 'on' : 'off',
      attributes: { friendly_name: id, supported_color_modes: ['brightness'] },
    };
    if (req.url === '/api/states' && req.method === 'GET')
      return res.end(JSON.stringify([light]));
    if (req.url === '/api/states/' + id && req.method === 'GET')
      return res.end(JSON.stringify(light));
    if (req.url === '/api/services/light/turn_on' && req.method === 'POST') {
      let text = '';
      for await (const chunk of req) text += chunk;
      const body = JSON.parse(text);
      writes.push({ id, body });
      if (body.entity_id === id) active.add(id);
      return res.end('[]');
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((resolve, reject) =>
    server.once('error', reject).listen(0, '127.0.0.1', resolve),
  );
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const endpoint = 'http://127.0.0.1:' + server.address().port;
  const inspect = (token) => ({ op: 'inspect', endpoint, token });
  const select = (id) => ({ op: 'evening', ids: [id] });
  const check = (value, id) => {
    assert.deepEqual(
      value.lights.map((light) => light.id),
      [id],
    );
    for (const token of [local, browser, key()])
      assert.ok(!JSON.stringify(value).includes(token));
  };
  const denied = await request('lights', inspect(key()));
  assert.equal(denied.status, 400);
  assert.equal((await web('lights', status)).connected, false);
  check(await native('lights', inspect(local)), 'light.native');
  assert.equal((await web('lights', status)).connected, false);
  const seen = await web('lights', inspect(browser));
  check(seen, 'light.browser');
  const current = await web('lights', inspect(browser));
  assert.notEqual(seen.revision, current.revision);
  for (const revision of [undefined, seen.revision]) {
    const stale = await request('lights', {
      ...select('light.browser'),
      revision,
    });
    assert.equal(stale.status, 400);
    assert.match(stale.body.error, /Refresh and review/);
  }
  assert.ok((await native('lights', select('light.browser'))).error);
  assert.equal(
    (
      await request('lights', {
        ...select('light.native'),
        revision: current.revision,
      })
    ).status,
    400,
  );
  assert.deepEqual(writes, []);
  const [nativeResult, browserResult] = await Promise.all([
    native('lights', select('light.native')),
    web('lights', { ...select('light.browser'), revision: current.revision }),
  ]);
  check(nativeResult, 'light.native');
  check(browserResult, 'light.browser');
  assert.equal(nativeResult.applied, 1);
  assert.equal(browserResult.applied, 1);
  assert.equal(writes.length, 2);
  for (const { id, body } of writes)
    assert.deepEqual(body, { entity_id: id, brightness_pct: 35 });
  await web('lights', { op: 'disconnect' });
  check(await native('lights', status), 'light.native');
  assert.equal((await web('lights', status)).connected, false);
  await web('lights', inspect(browser));
  await restart();
  assert.equal((await native('lights', status)).connected, false);
  assert.equal((await web('lights', status)).connected, false);
  for (const file of fs.readdirSync(dir, { recursive: true })) {
    const path = join(dir, file);
    if (!fs.statSync(path).isFile()) continue;
    const bytes = fs.readFileSync(path);
    for (const token of [local, browser]) assert.ok(!bytes.includes(token));
  }
});
