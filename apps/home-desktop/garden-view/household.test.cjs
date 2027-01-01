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

async function fixture(t, calendarChanged) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'household-'));
  let home,
    serial = 0;
  t.after(async () => {
    await home?.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  async function restart() {
    await home?.close();
    home = await startHome(runtime, dir, { loopbackPairing: true, calendarChanged });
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
  async function quit(enabled, requestedAt) {
    const active = home;
    home = undefined;
    return active.close(enabled, requestedAt);
  }
  return { native, request, web, restart, key, dir, quit, origin: new URL(home.url).origin };
}

test('only the authenticated local browser can watch anonymous Calendar changes', { timeout: 12000 }, async (t) => {
  const { native, request, web, origin, key } = await fixture(t);
  const changes = 'agenda/changes';
  const unauthenticated = await request(changes, null, { method: 'GET', token: '' });
  assert.equal(unauthenticated.status, 401);
  assert.equal((await request(changes, {})).status, 405);
  const { call, token } = await pairPhone(web);
  const [phone] = (await web('devices')).devices;
  await web('devices', { op: 'calendar', id: phone.id, enabled: true });
  assert.equal((await call('/api/' + changes, token)).status, 403);
  const listen = async () => {
    const response = await fetch(origin + '/api/' + changes, {
      headers: { Authorization: 'Bearer ' + key() },
      signal: AbortSignal.timeout(8000),
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const reader = response.body.getReader();
    t.after(() => reader.cancel().catch(() => {}));
    const read = async () => assert.deepEqual([...(await reader.read()).value], [10]);
    await read();
    return read;
  };
  const one = await listen();
  const two = await listen();
  assert.equal((await request(changes, null, { method: 'GET' })).status, 429);
  await native('agenda', { op: 'add', title: 'Private', kind: 'task', at: Date.now() + 30000 });
  await Promise.all([one(), two()]);
  await web('agenda', { op: 'tick', alerts: true });
  const saved = await call('/api/agenda', token, { op: 'timer', seconds: 90, nonce: '200-3' });
  assert.equal(saved.status, 200);
  await Promise.all([one(), two()]);
});

test('native and browser use the same persisted owner agenda across restarts', async (t) => {
  const { native, web, request, key, restart } = await fixture(t);
  const start = {
    op: 'add',
    kind: 'reminder',
    at: Date.now() - 60_000,
    title: 'Feed the birds',
    creationId: '1709000000000-1',
  };
  const initial = await native('agenda', start);
  assert.deepEqual(await web('agenda', start), initial);
  assert.doesNotMatch(JSON.stringify(initial), /creation|fingerprint|1709000000000-1/);
  const [{ id, occurrence }] = initial.due;
  const { savedId, ...snapshot } = initial;
  assert.equal(savedId, id);
  assert.deepEqual(await web('agenda', list), snapshot);
  assert.deepEqual(await native('agenda', { op: 'tick' }), {
    count: 1,
    reminders: [{ id, at: start.at, due: true }],
  });
  assert.deepEqual(await web('agenda', { op: 'tick' }), { count: 1 });
  assert.deepEqual(await web('agenda', { op: 'tick', alerts: true }), {
    count: 1,
    reminders: [{ id, at: start.at, due: true }],
  });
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
  assert.deepEqual(await native('agenda', { op: 'tick' }), {
    count: 0,
    reminders: [{ id, at: future, due: false }],
  });
  assert.deepEqual(await web('agenda', { op: 'tick' }), { count: 0 });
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
    creationId: '1709000000000-3',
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
          res.on('end', () => {
            const reply = { status: res.statusCode, body };
            const path = res.headers['x-home-location'];
            if (path) Object.defineProperty(reply, 'location', { value: path });
            resolve(reply);
          });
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
  const draft = {
    op: 'add',
    creationId: '1709000000000-2',
    kind: 'task',
    title: 'Water herbs',
    at: Date.now() - 1000,
  };
  const result = await agenda(draft);
  assert.deepEqual(await agenda(draft), result);
  assert.doesNotMatch(result.body, /creation|fingerprint|1709000000000-2/);
  assert.equal(result.status, 200);
  const { savedId, ...snapshot } = JSON.parse(result.body);
  assert.deepEqual(snapshot, await native('agenda', list));
  const [{ id, occurrence }] = snapshot.due;
  assert.equal(savedId, id);
  // A separate Files grant cannot enumerate or address private Calendar
  // placements, even while the scheduled task is still active.
  const shelf = await second.call('/api/shelf?view=files', second.token);
  assert.equal(shelf.status, 200);
  assert.ok(!shelf.body.includes(id) && !shelf.body.includes(draft.title));
  const place = await second.call('/api/atlas?compact=1&place=1&id=' + id, second.token);
  assert.deepEqual(place, { status: 404, body: '' });
  assert.equal((await agenda({ op: 'complete', id })).status, 400);
  const complete = { op: 'complete', id, occurrence };
  const both = await Promise.all([agenda(complete), agenda(complete)]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 400]);
  assert.equal((await web('agenda', list)).history.length, 1);
  await web('devices', { ...grant, enabled: false });
  assert.deepEqual(await agenda(), denied);
  assert.deepEqual(await agenda(draft), denied);
  assert.equal((await call('/api/shelf', token)).status, 200);
  await restart();
  assert.deepEqual(await agenda(), denied);
  await web('devices', grant);
  await web('devices', { op: 'revoke', id: phone.id });
  assert.deepEqual(await agenda(), denied);
  assert.deepEqual(await call('/api/shelf', token), denied);
});

// Stall only the Calendar record transaction. Other content on this owner
// must remain usable while a phone grant changes or the clock advances.
function observeAgenda(t, hooks) {
  const agenda = require('./agenda.cjs');
  const { createAgenda } = agenda;
  t.mock.method(agenda, 'createAgenda', (config) => {
    const { graph } = config;
    assert.ok(graph && config.parentId);
    return createAgenda({
      ...config, now: hooks.now,
      graph: {
        async read(...args) {
          const result = await graph.read(...args);
          await hooks.afterRead?.();
          return result;
        },
        replace(...args) {
          hooks.beforeWrite?.();
          return graph.replace(...args);
        },
      },
    });
  });
}

test('withdrawing Calendar during a storage read blocks a queued write even after immediate re-grant', async (t) => {
  const hooks = {};
  observeAgenda(t, hooks);
  const { web, native } = await fixture(t);
  const { call, token } = await pairPhone(web);
  const [phone] = (await web('devices')).devices;
  const grant = (enabled) =>
    web('devices', { op: 'calendar', id: phone.id, enabled });
  await grant(true);
  let interrupted = false;
  hooks.afterRead = async () => {
    if (interrupted) return;
    interrupted = true;
    await grant(false);
    await grant(true);
  };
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

async function sharedHome(t) {
  const owner = await fixture(t);
  const { web, dir } = owner;
  const paired = await pairPhone(web, false);
  const second = await pairPhone(web);
  const devices = (await web('devices')).devices;
  const rows = [
    {
      entity_id: 'light.study',
      state: 'off',
      attributes: { friendly_name: 'Study' },
    },
    {
      entity_id: 'light.table',
      state: 'off',
      attributes: { friendly_name: 'Table' },
    },
    {
      entity_id: 'light.private',
      state: 'off',
      attributes: { friendly_name: 'Nursery' },
    },
    {
      entity_id: 'climate.hall',
      state: 'heat',
      attributes: {
        friendly_name: 'Hall',
        temperature: 68,
        current_temperature: 66,
        temperature_unit: '°F',
        min_temp: 55,
        max_temp: 80,
        target_temp_step: 1,
        supported_features: 1,
      },
    },
  ];
  const secret = randomBytes(28).toString('hex');
  const writes = [],
    ignore = new Set();
  let beforeRead;
  const server = http.createServer(async (req, res) => {
    if (req.headers.authorization !== 'Bearer ' + secret)
      return res.writeHead(401).end();
    res.setHeader('Content-Type', 'application/json');
    if (req.method === 'POST') {
      let body = '';
      for await (const chunk of req) body += chunk;
      const packet = JSON.parse(body);
      writes.push(packet);
      const row = rows.find((r) => r.entity_id === packet.entity_id);
      if (!ignore.has(packet.entity_id)) {
        if (req.url.endsWith('set_temperature'))
          row.attributes.temperature = packet.temperature;
        else row.state = req.url.endsWith('turn_off') ? 'off' : 'on';
      }
      return res.end('[]');
    }
    if (beforeRead) {
      const callback = beforeRead;
      beforeRead = undefined;
      await callback();
    }
    res.end(
      JSON.stringify(
        req.url === '/api/states'
          ? rows
          : rows.find((row) => req.url === '/api/states/' + row.entity_id),
      ),
    );
  });
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const inspect = () =>
    web('lights', {
      op: 'inspect',
      token: secret,
      endpoint: 'http://127.0.0.1:' + server.address().port,
    });
  await inspect();
  async function share(ids, index = 0) {
    const { revision } = await web('lights', status);
    const result = await web('devices', {
      op: 'appliances',
      id: devices[index].id,
      ids,
      revision,
    });
    assert.ok(
      !fs
        .readFileSync(join(dir, 'paired-devices.json'), 'utf8')
        .includes('appliances'),
    );
    return result.devices[index].appliances;
  }
  const call = (packet = status, phone = paired) =>
    phone.call('/api/lights', phone.token, packet);
  async function ok(packet, phone) {
    const response = await call(packet, phone);
    assert.equal(response.status, 200, response.body);
    for (const forbidden of [secret, 'Nursery', 'light.private', '127.0.0.1'])
      assert.ok(!response.body.includes(forbidden));
    return JSON.parse(response.body);
  }
  return {
    ...owner,
    devices,
    paired,
    second,
    call,
    ok,
    share,
    inspect,
    rows,
    writes,
    ignore,
    interrupt: (fn) => {
      beforeRead = fn;
    },
  };
}

test('selected controls require their own live approval and do not grant management rights', async (t) => {
  const {
    paired,
    second,
    call,
    ok,
    web,
    request,
    devices,
    share,
    writes,
    inspect,
    restart,
  } = await sharedHome(t);
  const denied = { status: 403, body: '' };
  const id = devices[0].id;
  const light = 'light.study',
    zone = 'climate.hall';
  const grant = {
    op: 'appliances',
    id,
    ids: [light],
    revision: (await web('lights', status)).revision,
  };
  await web('devices', { op: 'calendar', id, enabled: true });
  assert.deepEqual(await call(), denied);
  assert.deepEqual(
    await paired.call('/api/devices', paired.token, grant),
    denied,
  );
  for (const bad of [
    { id: 'unknown' },
    { revision: -1 },
    { ids: ['light.absent'] },
    { ids: [light, light] },
    { ids: null },
  ])
    assert.equal((await request('devices', { ...grant, ...bad })).status, 400);
  assert.deepEqual(await call(), denied);
  const approval = await share([light, zone]);
  const initial = await ok({ op: 'refresh' });
  const revision = initial.revision;
  assert.equal(typeof revision, 'string');
  assert.equal((await ok()).revision, revision);
  assert.deepEqual(
    initial.lights.map((row) => row.id),
    [light],
  );
  assert.deepEqual(
    initial.thermostats.map((row) => row.id),
    [zone],
  );
  assert.equal(initial.until, approval.until);
  assert.deepEqual(Object.keys(initial.locations).sort(), [light, zone].sort());
  assert.deepEqual((await ok()).locations, initial.locations);
  assert.deepEqual(await call(status, second), denied);
  for (const packet of [
    { op: 'disconnect' },
    { op: 'inspect' },
    { op: 'setLight', id: 'light.private', on: true },
    { op: 'evening', ids: [light, 'light.table'] },
    { op: 'temperature', id: 'climate.hidden', target: 70 },
  ])
    assert.deepEqual(await call({ ...packet, revision }), denied);
  assert.deepEqual(writes, []);
  assert.equal(
    (await ok({ op: 'setLight', revision, id: light, on: true })).applied,
    1,
  );
  const temperature = { op: 'temperature', revision, id: zone, target: 70 };
  assert.equal((await call(temperature)).status, 400);
  const fresh = (await ok()).revision;
  const set = await ok({ ...temperature, revision: fresh });
  assert.equal(set.thermostats[0].target, 70);
  assert.equal((await web('lights', status)).thermostats[0].target, 70);
  assert.deepEqual(writes, [
    { entity_id: light },
    { entity_id: zone, temperature: 70 },
  ]);
  await share([]);
  assert.deepEqual(await call(), denied);
  assert.equal(
    (await paired.call('/api/agenda', paired.token, list)).status,
    200,
  );
  await share([zone]);
  assert.equal(
    (await call({ ...temperature, revision: set.revision })).status,
    400,
  );
  await inspect();
  assert.deepEqual(await call(), denied);
  await share([zone]);
  await web('lights', { op: 'disconnect' });
  assert.deepEqual(await call(), denied);
  await inspect();
  await share([zone]);
  await restart();
  await inspect();
  assert.deepEqual(await call(), denied);
  await share([zone]);
  await web('devices', { op: 'revoke', id });
  assert.deepEqual(await call(), denied);
  assert.equal(writes.length, 2);
});

test('phone temperature review resolves only shared thermostats and needs separate confirmation', async (t) => {
  const { rows, web, share, call, ok, second, writes } = await sharedHome(t);
  const id = 'climate.hall';
  const hall = rows.find((row) => row.entity_id === id);
  // A real second thermostat must be invisible both to the resolver and
  // to the error returned when the user asks for it by name.
  rows.push({
    ...hall,
    entity_id: 'climate.loft',
    attributes: { ...hall.attributes, friendly_name: 'Loft' },
  });
  const owner = await web('lights', { op: 'refresh' });
  assert.equal(owner.thermostats.length, 2);
  await share([id, 'climate.loft']);
  const both = {
    op: 'reviewTemperature',
    text: 'Gyro, set the temperature to 70 degrees',
    revision: (await ok()).revision,
  };
  assert.equal((await call(both)).status, 400);
  assert.deepEqual(
    await ok({ ...both, text: 'Set the Loft thermostat to 69 degrees' }),
    { id: 'climate.loft', target: 69, unit: '°F', revision: both.revision },
  );
  assert.deepEqual(writes, []);
  await share([id]);
  const { revision } = await ok();
  const request = { ...both, revision };
  // Even a phone with permission to manage Files cannot borrow this grant.
  assert.deepEqual(await call(request, second), { status: 403, body: '' });
  const proposal = await ok(request);
  assert.deepEqual(proposal, { id, target: 70, unit: '°F', revision });
  assert.equal((await ok()).revision, revision);
  const named = (name) =>
    call({ ...request, text: 'Set the ' + name + ' thermostat to 70 degrees' });
  const hidden = await named('Loft');
  assert.ok([400, 403].includes(hidden.status));
  assert.doesNotMatch(hidden.body, /loft/i);
  assert.deepEqual(hidden, await named('Attic'));
  for (const text of [
    null,
    70,
    '',
    'Set a timer for 70 seconds',
    'Set the thermostat to 70 then open Files',
    'Set the temperature to 54 degrees',
    'Set the temperature to 81 degrees',
    'Set the temperature to 70.5 degrees',
    'Set the temperature to 70 Celsius',
  ]) {
    const reply = await call({ ...request, text });
    assert.equal(reply.status, 400);
    assert.doesNotMatch(reply.body, /loft/i);
  }
  assert.equal(hall.attributes.temperature, 68);
  assert.deepEqual(writes, []);
  const confirmed = await ok({
    op: 'temperature',
    id: proposal.id,
    target: proposal.target,
    revision: proposal.revision,
  });
  assert.equal(confirmed.applied, 1);
  assert.deepEqual(writes, [{ entity_id: id, temperature: 70 }]);
});

test('refresh, revocation and a new grant invalidate previous phone temperature reviews', async (t) => {
  const { share, call, ok, writes } = await sharedHome(t);
  const id = 'climate.hall';
  const request = {
    op: 'reviewTemperature',
    text: 'Set the Hall thermostat to 70 degrees Fahrenheit',
  };
  const denied = { status: 403, body: '' };
  assert.deepEqual(await call(request), denied);
  await share([id]);
  const { revision } = await ok();
  const stale = { ...request, revision };
  await ok({ op: 'refresh' });
  assert.equal((await call(stale)).status, 400);
  assert.equal((await call(request)).status, 400);
  const review = { ...request, revision: (await ok()).revision };
  const result = await ok(review);
  const confirm = {
    op: 'temperature',
    id,
    target: result.target,
    revision: result.revision,
  };
  await share([]);
  assert.deepEqual(await call(review), denied);
  assert.deepEqual(await call(confirm), denied);
  await share([id]);
  assert.equal((await call(review)).status, 400);
  assert.equal((await call(confirm)).status, 400);
  const fresh = (await ok()).revision;
  assert.notEqual(fresh, result.revision);
  assert.deepEqual(await ok({ ...request, revision: fresh }), {
    id,
    target: 70,
    unit: '°F',
    revision: fresh,
  });
  assert.deepEqual(writes, []);
});

test('revocation while Home rechecks a thermostat prevents the pending write and response', async (t) => {
  const { share, ok, call, interrupt, writes } = await sharedHome(t);
  const id = 'climate.hall';
  await share([id]);
  const { revision } = await ok();
  let revoke;
  interrupt(() => (revoke = share([])));
  assert.deepEqual(
    await call({ op: 'temperature', id, target: 70, revision }),
    { status: 403, body: '' },
  );
  assert.ok(revoke);
  await revoke;
  assert.deepEqual(writes, []);
  assert.deepEqual(await call(), { status: 403, body: '' });
});

test('phone Evening retry uses only the failed lamp’s current capabilities', async (t) => {
  const { rows, writes, share, ok, ignore, inspect } = await sharedHome(t);
  const study = 'light.study', table = 'light.table';
  const lamp = rows.find((row) => row.entity_id === table);
  lamp.attributes.supported_color_modes = ['color_temp'];
  await inspect();
  await share([study, table]);
  const { revision } = await ok();
  ignore.add(table);
  const first = await ok({ op: 'evening', ids: [study, table], revision });
  assert.deepEqual(first.failedIds, [table]);
  assert.equal(first.applied, 1);
  assert.deepEqual(writes.find((row) => row.entity_id === table),
    { entity_id: table, brightness_pct: 35, color_temp_kelvin: 2700 });

  // The integration now reports a plain switch at the same entity ID.
  // Never replay unsupported settings or send another command to Study.
  lamp.attributes.supported_color_modes = ['onoff'];
  ignore.clear();
  const retry = await ok({ op: 'retry', revision: first.revision });
  assert.deepEqual(writes.slice(2), [{ entity_id: table }]);
  assert.equal(retry.applied, 1);
  assert.deepEqual(retry.failedIds, []);
});

test('Evening retry belongs to the requesting client and a later switch cancels its intent', async (t) => {
  const { web, second, share, ok, call, writes, ignore } = await sharedHome(t);
  const a = 'light.study',
    b = 'light.table';
  await share([a, b]);
  await share([a, b], 1);
  ignore.add(b);
  const first = await ok({
    op: 'evening',
    ids: [a, b],
    revision: (await ok()).revision,
  });
  assert.deepEqual(first.failedIds, [b]);
  assert.deepEqual((await ok(status, second)).failedIds, []);
  assert.deepEqual((await web('lights', status)).failedIds, []);
  ignore.clear();
  const retry = await ok({ op: 'retry', revision: first.revision });
  assert.deepEqual(retry.failedIds, []);
  assert.deepEqual(
    writes.map((w) => w.entity_id),
    [a, b, b],
  );
  await ok({ op: 'setLight', id: b, on: false, revision: retry.revision });
  ignore.add(b);
  const again = await ok({
    op: 'evening',
    ids: [b],
    revision: (await ok()).revision,
  });
  assert.deepEqual(again.failedIds, [b]);
  ignore.clear();
  await ok(
    {
      op: 'setLight',
      id: b,
      on: false,
      revision: (await ok(status, second)).revision,
    },
    second,
  );
  const count = writes.length;
  const original = await ok();
  assert.deepEqual(original.failedIds, []);
  assert.equal(
    (await call({ op: 'retry', revision: original.revision })).status,
    400,
  );
  assert.equal(writes.length, count);
  assert.equal(original.lights.find((l) => l.id === b).state, 'off');
});

test('one-hour appliance permissions expire and cannot be extended by a poll', () => {
  let now = 100;
  const grants = require('./appliance-grants.cjs').applianceGrants({
    now: () => now,
  });
  const lights = new Map(
    Array.from({ length: 17 }, (_, i) => ['light.' + i, { state: 'on' }]),
  );
  const session = { lights, thermostats: new Map() };
  assert.throws(() => grants.share('one', [...lights.keys()], session));
  lights.set('light.unavailable', { state: 'unavailable' });
  session.thermostats.set('climate.readonly', { adjustable: false });
  for (const id of ['light.unavailable', 'climate.readonly'])
    assert.throws(() => grants.share('one', ['light.0', id], session));
  grants.share('one', ['light.0'], session);
  const old = grants.lookup('one');
  now += 3599999;
  assert.ok(old.allowed());
  assert.equal(old.until, 3600100);
  now++;
  assert.equal(old.allowed(), false);
  assert.equal(old.controller.signal.aborted, true);
  assert.deepEqual(grants.summary('one'), {});
  grants.share('one', ['light.0'], session);
  assert.equal(old.allowed(), false);
  grants.clear();
});

test('Gyro uses one saved countdown and never turns a compound request into a timer', async (t) => {
  const { timerRequest } = require('./GyroRequests.js');
  for (const [line, seconds] of [
    ['Gyro, set a one-hour timer', 3600],
    ['set a timer for an hour', 3600],
    ['Set a timer for 1 hour.', 3600],
    ['Start a twenty-five minute timer', 1500],
    ['create a 24 hour timer', 86400],
    ['Set a 5 second timer', 5],
  ])
    assert.equal(timerRequest(line).seconds, seconds);
  for (const line of [
    'set a timer for 0 seconds',
    'set a 25 hour timer',
    'set a timer for 1 hour and 2 minutes',
    'set a timer for one',
    'start a -5 minute timer',
  ])
    assert.equal(timerRequest(line).invalid, true);
  assert.equal(timerRequest('What is a timer?'), null);
  const { native, web, restart } = await fixture(t);
  const command = { op: 'timer', seconds: 3600, nonce: '200-1' };
  const begin = Date.now();
  const result = await native('agenda', command);
  const [timer] = result.items;
  assert.ok(timer.at >= begin + 3600000 && timer.at <= Date.now() + 3600000);
  assert.equal(timer.title, '1-hour timer');
  assert.ok(!('nonce' in timer));
  await restart();
  assert.deepEqual(await native('agenda', command), result);
  assert.deepEqual(await web('agenda', { op: 'tick' }), {
    count: 0,
    timerAt: timer.at,
    timers: [{ id: timer.id, at: timer.at, due: false }],
  });
  const cancelled = await web('agenda', {
    op: 'cancel',
    id: timer.id,
    occurrence: timer.occurrence,
    revision: timer.revision,
  });
  assert.equal(cancelled.items.length, 0);
  assert.deepEqual(await native('agenda', command), cancelled);
  for (const seconds of [0, 1.5, -1, 86401, '50'])
    assert.ok((await native('agenda', { ...command, seconds })).error);
});

test('a phone can start and stop timers only while Calendar is shared', async (t) => {
  const wakes = [];
  const { web, native } = await fixture(t, (...args) => wakes.push(args));
  const { call, token } = await pairPhone(web);
  const [phone] = (await web('devices')).devices;
  const share = (enabled) =>
    web('devices', { op: 'calendar', id: phone.id, enabled });
  const post = (body) => call('/api/agenda', token, body);
  const hour = { op: 'timer', seconds: 3600, nonce: '921-1' };
  const denied = { status: 403, body: '' };
  const review = { op: 'reviewTimer', text: 'Gyro, set a one-hour timer' };
  assert.deepEqual(await post(hour), denied);
  assert.deepEqual(await post(review), denied);
  await share(true);
  assert.equal((await post({ op: 'tick', occurrence: 1, alerts: true })).status, 400);
  for (const text of [
    null,
    'Set a timer for ten',
    'Set a timer for 25 hours',
    'Set a timer for an hour and turn on Study',
    'Set the temperature to 70 degrees',
  ]) {
    assert.equal((await post({ ...review, text })).status, 400);
  }
  assert.equal(
    (await post({ ...review, ...hour, op: 'reviewTimer' })).status,
    400,
  );
  const preview = await post(review);
  assert.equal(preview.status, 200);
  assert.deepEqual(JSON.parse(preview.body), {
    seconds: 3600,
    label: '1 hour',
  });
  assert.deepEqual(await web('agenda', list), {
    items: [],
    due: [],
    history: [],
  });
  await share(false);
  assert.deepEqual(await post(review), denied);
  assert.deepEqual(await post(hour), denied);
  await share(true);
  assert.equal((await post({ ...hour, seconds: 0 })).status, 400);
  assert.equal((await post({ ...hour, nonce: '' })).status, 400);
  assert.deepEqual(wakes, []);
  const first = await post(hour);
  assert.equal(first.status, 200);
  assert.deepEqual(await post(hour), first);
  // A conflicting retry cannot look successful on another device.
  assert.equal((await post({ ...hour, seconds: 1800 })).status, 400);
  assert.deepEqual(await post(hour), first);
  assert.deepEqual(wakes, [[]]);
  const [timer] = JSON.parse(first.body).items;
  const short = await native('agenda', {
    op: 'timer',
    seconds: 300,
    nonce: '921-2',
  });
  const tick = () => native('agenda', { op: 'tick' });
  assert.equal(short.items.length, 2);
  assert.deepEqual(
    (await tick()).timers,
    short.items.map(({ id, at, due }) => ({ id, at, due })),
  );
  const stop = {
    op: 'cancel',
    id: timer.id,
    occurrence: timer.occurrence,
    revision: timer.revision,
  };
  assert.equal(
    (await post({ ...stop, occurrence: timer.occurrence + 100 })).status,
    400,
  );
  await share(false);
  assert.deepEqual(await post(stop), denied);
  assert.deepEqual(await post({ ...hour, nonce: '921-3' }), denied);
  assert.equal((await tick()).timers.length, 2);
  await share(true);
  assert.equal((await post(stop)).status, 200);
  assert.equal((await tick()).timers.length, 1);
  assert.equal((await tick()).timerAt, short.items[0].at);
  // Only committed external changes wake Qt. No timer or grant details travel
  // with the signal. Denials, stale decisions and reads never cause a loop.
  assert.deepEqual(wakes, [[], []]);
  await web('agenda', list);
  await web('agenda', { op: 'tick' });
  assert.deepEqual(wakes, [[], []]);
  await web('agenda', { op: 'add', kind: 'reminder', title: 'Tea', at: Date.now()+5000 });
  assert.deepEqual(wakes, [[], [], []]);
  assert.deepEqual(await call('/api/lights', token, status), denied);
});

test('paired due count needs Calendar, reveals only a number and leaves the local chime available', async (t) => {
  let now = Date.now();
  const agenda = require('./agenda.cjs');
  const { createAgenda } = agenda;
  t.mock.method(agenda, 'createAgenda', (config) =>
    createAgenda({ ...config, now: () => now }),
  );
  const { web, native } = await fixture(t);
  const { call, token } = await pairPhone(web);
  const [phone] = (await web('devices')).devices;
  const share = (enabled) =>
    web('devices', { op: 'calendar', id: phone.id, enabled });
  const poll = (extra = {}) => call('/api/agenda', token, { op: 'dueCount', ...extra });
  const denied = { status: 403, body: '' };
  assert.deepEqual(await poll(), denied);
  await share(true);
  assert.deepEqual(await poll(), { status: 200, body: '{"count":0}' });
  assert.equal((await poll({ alerts: true })).status, 400);
  assert.equal((await poll({ occurrence: 1 })).status, 400);
  const at = now + 2000;
  for (const kind of ['reminder', 'task', 'event']) {
    await native('agenda', {
      op: 'add', title: 'Private', kind, at: kind === 'event' ? at + 60000 : at,
    });
  }
  now = at;
  const due = { status: 200, body: '{"count":2}' };
  assert.deepEqual(await Promise.all([poll(), poll()]), [due, due]);
  const snapshot = await web('agenda', list);
  assert.equal(snapshot.due.length, 2);
  assert.deepEqual(await poll(), due);
  assert.deepEqual(await web('agenda', list), snapshot);
  const { id } = snapshot.due.find((item) => item.kind === 'reminder');
  assert.deepEqual(await native('agenda', { op: 'chime', deadlines: [{ id, at }] }), { play: true });
  await share(false);
  assert.deepEqual(await poll(), denied);
});

test('one local chime across desktop and browser, never claimed by a paired phone', async (t) => {
  let now = Date.now();
  const agenda = require('./agenda.cjs');
  const { createAgenda } = agenda;
  t.mock.method(agenda, 'createAgenda', (config) =>
    createAgenda({ ...config, now: () => now }),
  );
  const { web, native, request } = await fixture(t);
  const { call, token } = await pairPhone(web);
  const [phone] = (await web('devices')).devices;
  await web('devices', { op: 'calendar', id: phone.id, enabled: true });
  const at = now + 2000;
  for (const kind of ['task', 'reminder', 'reminder']) {
    await native('agenda', { op: 'add', title: 'Private', kind, at });
  }
  const { items } = await web('agenda', list);
  const packet = (rows) => ({
    op: 'chime',
    deadlines: rows.map(({ id, at }) => ({ id, at })),
  });
  const reminders = items.filter((item) => item.kind === 'reminder');
  const command = packet(reminders);
  const quiet = { play: false };
  assert.deepEqual(await native('agenda', command), quiet);
  now = at;
  assert.deepEqual(await native('agenda', command), quiet); // no delivery yet
  const { due } = await web('agenda', list);
  assert.equal(due.length, 3);
  assert.equal((await call('/api/agenda', token, command)).status, 403);
  assert.equal((await request('agenda', { ...command, title: 'No' })).status, 400);
  assert.deepEqual(await native('agenda', packet(items.filter((i) => i.kind === 'task'))), quiet);
  assert.deepEqual(await web('agenda', packet([{ ...reminders[0], at: at - 1 }])), quiet);
  const results = await Promise.all([
    native('agenda', command), web('agenda', command), web('agenda', command),
  ]);
  assert.deepEqual(results.map(r => r.play).sort(), [false, false, true]);
  assert.deepEqual(await native('agenda', packet([reminders[1]])), quiet);
  assert.deepEqual((await web('agenda', list)).due, due);
  const { id, occurrence } = reminders[0];
  const { revision } = due.find((item) => item.id === id);
  const snooze = { op: 'snooze', id, occurrence, revision, seconds: 600 };
  assert.equal((await call('/api/agenda', token, snooze)).status, 200);
  const delayed = (await native('agenda', list)).items.find((item) => item.id === id);
  assert.equal(delayed.at, now + 600000);
  assert.deepEqual(await native('agenda', packet([delayed])), quiet);
  now = delayed.at;
  const later = (await web('agenda', list)).due.find(item => item.id === id);
  assert.deepEqual(await web('agenda', command), quiet);
  assert.deepEqual(await web('agenda', packet([later])), { play: true });
  assert.deepEqual(await native('agenda', packet([later])), quiet);
  assert.equal((await call('/api/agenda', token, snooze)).status, 400);
  const create = async () => {
    const { items } = await native('agenda', { op:'add', kind:'reminder', title:'Another', at: ++now });
    return items.find(item => item.at === now);
  };
  const cancelled = await create();
  await native('agenda', { op:'dismiss', id:cancelled.id, occurrence:cancelled.occurrence });
  assert.deepEqual(await web('agenda', packet([cancelled])), quiet);
  const late = await create();
  now += 15001;
  assert.deepEqual(await web('agenda', packet([late])), quiet);
  // Re-establishing the correct clock cannot bring that stale notification
  // back on a different client. A distinct delivery still has its own window.
  now -= 15000;
  assert.deepEqual(await native('agenda', packet([late])), quiet);
  const fresh = await create();
  now += 15000;
  assert.deepEqual(await native('agenda', packet([fresh])), { play: true });
  assert.deepEqual(await web('agenda', packet([fresh])), quiet);
});

test('desktop and web chime once even when each observes a different reminder at the same instant', async (t) => {
  const agenda = require('./agenda.cjs');
  const { createAgenda } = agenda;
  let now = Date.now();
  t.mock.method(agenda, 'createAgenda', (config) =>
    createAgenda({ ...config, now: () => now }),
  );
  const { web, native } = await fixture(t);
  const at = now + 2000;
  await native('agenda', { op: 'timer', seconds: 2, nonce: '305-1' });
  await web('agenda', { op: 'add', kind: 'reminder', title: 'Tea', at });
  await web('agenda', { op: 'add', kind: 'reminder', title: 'Next', at: at + 1 });
  now = at;
  const { due } = await native('agenda', list);
  assert.equal(due.length, 2);
  const packet = ({ id, at }) => ({ op: 'chime', deadlines: [{ id, at }] });
  const claims = await Promise.all([
    native('agenda', packet(due[0])),
    web('agenda', packet(due[1])),
  ]);
  assert.deepEqual(claims.map((claim) => claim.play).sort(), [false, true]);
  assert.deepEqual((await web('agenda', list)).due, due);
  // A genuinely separate deadline remains audible even within the same second.
  now++;
  const next = (await web('agenda', list)).due.find((item) => item.at === now);
  assert.deepEqual(await native('agenda', packet(next)), { play: true });
});

test('nearby timers survive concurrent phone, browser and desktop checks and a restart', async (t) => {
  // Advance only Calendar. TLS, device authorization and the machine's
  // clock must continue using real time throughout this integration test.
  let now = Date.now();
  const agenda = require('./agenda.cjs');
  const { createAgenda } = agenda;
  t.mock.method(agenda, 'createAgenda', (config) =>
    createAgenda({ ...config, now: () => now }),
  );
  const { web, native, restart } = await fixture(t);
  const { call, token } = await pairPhone(web);
  const [phone] = (await web('devices')).devices;
  await web('devices', { op: 'calendar', id: phone.id, enabled: true });
  const post = (packet) => call('/api/agenda', token, packet);
  const hour = { op: 'timer', seconds: 3600, nonce: '302-1' };
  const next = { ...hour, seconds: 3601, nonce: '302-2' };
  const [received] = await Promise.all([
    post(hour),
    native('agenda', next),
    web('agenda', hour),
  ]);
  assert.equal(received.status, 200);
  const before = await web('agenda', list);
  assert.deepEqual(
    before.items.map((item) => item.at - now),
    [3600000, 3601000],
  );
  now += 3600000;
  const [view, tick, paired] = await Promise.all([
    web('agenda', list),
    native('agenda', { op: 'tick' }),
    post(list),
  ]);
  assert.equal(tick.count, 1);
  assert.equal(view.history.length, 1);
  assert.equal(paired.status, 200);
  assert.deepEqual(JSON.parse(paired.body), view);
  const [{ id, occurrence, revision }] = view.due;
  const dismiss = { op: 'dismiss', id, occurrence, revision };
  const replies = await Promise.all([post(dismiss), post(dismiss)]);
  assert.deepEqual(replies.map((r) => r.status).sort(), [200, 400]);
  await restart();
  now += 1000;
  // A delayed retry from the client that lost the first response must
  // not restart the dismissed timer or acknowledge its neighbor.
  const replay = await post(hour);
  assert.equal(replay.status, 200);
  const after = JSON.parse(replay.body);
  assert.deepEqual(
    after.items.map((item) => item.id),
    [before.items[1].id],
  );
  assert.deepEqual(after.due, after.items);
  assert.deepEqual(
    after.history.map((h) => h.state),
    ['due', 'dismissed'],
  );
  assert.deepEqual(await native('agenda', list), after);
});

test('Gyro light reviews are scoped, revocable, read-only and tied to the named lamp', async (t) => {
  const { rows, share, call, ok, second, writes } = await sharedHome(t);
  const id = 'light.study';
  const ask = (text, revision) => ({ op: 'reviewAppliance', text, revision });
  const words = 'Gyro, turn on the Study light';
  const denied = { status: 403, body: '' };
  assert.deepEqual(await call(ask(words, 'unknown')), denied);
  await share([id, 'climate.hall']);
  const { revision } = await ok();
  const review = ask(words, revision);
  assert.deepEqual(await call(review, second), denied);
  const hidden = await call(ask('Turn on the Nursery light', revision));
  assert.equal(hidden.status, 400);
  assert.deepEqual(
    hidden,
    await call(ask('Turn on the Garage light', revision)),
  );
  assert.doesNotMatch(hidden.body, /Nursery|private/);
  for (const text of [
    null,
    'Open Files',
    'Turn on all lights',
    'Turn on Study light then turn off Table lamp',
  ]) {
    assert.equal((await call(ask(text, revision))).status, 400);
  }
  assert.deepEqual(
    await ok(ask('Set the temperature to 70 degrees', revision)),
    {
      kind: 'temperature',
      id: 'climate.hall',
      unit: '°F',
      target: 70,
      revision,
    },
  );
  const expected = { kind: 'light', id, on: true, revision };
  assert.deepEqual(await ok(review), expected);
  assert.deepEqual(writes, []);
  const confirm = { op: 'setLight', id, on: true, revision };
  await share([]);
  assert.deepEqual(await call(review), denied);
  assert.deepEqual(await call(confirm), denied);
  await share([id]);
  assert.equal((await call(review)).status, 400);
  assert.equal((await call(confirm)).status, 400);
  const fresh = (await ok()).revision;
  assert.deepEqual(await ok(ask(words, fresh)), {
    ...expected,
    revision: fresh,
  });
  // External rename after review, before the service's fresh observation.
  rows[0].attributes.friendly_name = 'Porch';
  assert.equal((await call({ ...confirm, revision: fresh })).status, 400);
  assert.deepEqual(writes, []);
  const changed = (await ok({ op: 'refresh' })).revision;
  assert.equal((await call(ask(words, changed))).status, 400);
  const porch = await ok(ask('Turn on the Porch lamp', changed));
  assert.equal(porch.id, id);
  assert.equal((await ok({ ...confirm, revision: porch.revision })).applied, 1);
  assert.deepEqual(writes, [{ entity_id: id }]);
  const off = await ok(
    ask('Switch the Porch light off', (await ok()).revision),
  );
  assert.equal(off.on, false);
  assert.equal(
    (await ok({ ...confirm, on: off.on, revision: off.revision })).lights[0]
      .state,
    'off',
  );
  assert.equal(writes.length, 2);
});

test('a clean quit covers several weekdays without manufacturing Calendar history', async (t) => {
  const { native, web, restart, quit } = await fixture(t);
  const first = new Date(new Date().getFullYear() + 1, 2, 1, 9);
  first.setDate(first.getDate() + (5 - first.getDay() + 7) % 7);
  const onDay = (offset) => {
    const date = new Date(first);
    return date.setDate(first.getDate() + offset);
  };
  const row = { op: 'add', title: 'Private', kind: 'reminder', at: onDay(0) };
  await web('agenda', { ...row, repeat: 'daily', condition: 'weekdays' });
  await native('agenda', { ...row, repeat: 'weekly' });
  await web('agenda', { ...row, at: onDay(1) });
  const before = await web('agenda', list);
  assert.equal(await quit(false), undefined);
  await restart();
  const expected = [onDay(0), onDay(1)];
  for (let i = 3; expected.length < 32; i++)
    if (i % 7 !== 1 && i % 7 !== 2) expected.push(onDay(i));
  assert.deepEqual(await quit(true), expected.map((at) => at / 1000));
  await restart();
  assert.deepEqual(await web('agenda', list), before);
});

test('only opted-in shutdown exports coalesced upcoming deadlines after final edits', async t => {
  const {native,web,restart,quit} = await fixture(t);
  const future=Date.now()+120000;
  const add=(at,kind='reminder') => web('agenda',{op:'add',title:'Private',kind,at});
  await add(future,'task');
  await add(future+3000,'event');
  const recent=await add(Date.now()-2000);
  const overdue=recent.due[0];
  await add(future+5000);
  await add(future+5000);
  const last=await add(future+6000);
  const id=last.items.find(item=>item.at===future+6000).id;
  await web('agenda',{op:'cancel',id});
  const started=await native('agenda',{op:'timer',seconds:600,nonce:'1234567890123-1'});
  const timer=started.items.find(item=>item.timerSeconds);
  assert.equal(await quit(false),undefined);
  await restart();
  await web('agenda',{op:'snooze',id:overdue.id,occurrence:overdue.occurrence,at:future+2000});
  const times=await quit(true);
  assert.deepEqual(times,[future+2000,future+5000,timer.at].map(at=>Math.ceil(at/1000)));
  await restart();
  assert.equal((await web('agenda',list)).due.length,0);
});

test('opted-in shutdown keeps deadlines crossed during the final drain exactly once', async (t) => {
  const start = Math.floor(Date.now() / 1000) * 1000;
  let clock = start - 60000;
  const agenda = require('./agenda.cjs');
  const { createAgenda } = agenda;
  t.mock.method(agenda, 'createAgenda', (config) =>
    createAgenda({ ...config, now: () => clock }),
  );
  const { web, native, quit, restart, request } = await fixture(t);
  const add = (offset, kind = 'reminder') =>
    native('agenda', { op: 'add', title: 'Private', kind, at: start + offset });
  // A past reminder in the same UTC second as quit must stay in history.
  await add(100);
  await add(200);
  await add(450);
  await add(600);
  await add(1100);
  // Only one of two simultaneous reminders is in the browser's claim.
  await add(1100);
  await add(1800, 'task');
  await add(2300, 'event');
  await add(9000);
  clock = start + 500;
  await native('agenda', {
    op: 'timer',
    seconds: 3,
    nonce: '1234567890123-81',
  });
  const requestedAt = start + 550;
  clock = start + 1500;
  const { due } = await web('agenda', list);
  const { id, at } = due.find((row) => row.at === start + 1100);
  assert.deepEqual(
    await web('agenda', { op: 'chime', deadlines: [{ id, at }] }),
    { play: true },
  );
  assert.equal(
    (await request('agenda', { op: 'quitAlerts', requestedAt })).status,
    400,
  );
  // A final save can arrive after the chime but before the owner closes.
  // Keep the new reminder without exporting a second alert for that instant.
  await add(1100);
  clock = start + 3700;
  const instants = await quit(true, requestedAt);
  assert.deepEqual(
    instants,
    [1, 4, 9].map((seconds) => start / 1000 + seconds),
  );
  await restart();
  const restored = await web('agenda', list);
  assert.equal(restored.due.length, 10);
  assert.equal(restored.due.filter((item) => item.at === start + 1100).length, 3);
  assert.equal(
    restored.history.filter((item) => item.state === 'due').length,
    10,
  );
  assert.deepEqual(await quit(true, clock), [start / 1000 + 9]);

  // The old deadlines pass again during shutdown after a clock
  // correction. Even the browser's earlier chime is still marked due.
  clock = start - 1000;
  await restart();
  assert.equal((await web('agenda', list)).due.length, 10);
  clock = start + 5500;
  assert.deepEqual(await quit(true, start + 550), [start / 1000 + 9]);

  // A snooze of a restored reminder can still cross the next shutdown.
  await restart();
  const previous = await web('agenda', list);
  const snoozed = previous.due.find((item) => item.at === start + 600);
  await native('agenda', {
    op: 'snooze',
    id: snoozed.id,
    occurrence: snoozed.occurrence,
    at: start + 7000,
  });
  clock = start + 7500;
  assert.deepEqual(await quit(true, start + 6500), [
    start / 1000 + 7,
    start / 1000 + 9,
  ]);
});

test('reopening after a quit alert cannot export that same timer after a clock rollback', async (t) => {
  const at = Date.UTC(2026, 11, 24, 9);
  let clock = at - 60000;
  const agenda = require('./agenda.cjs');
  const { createAgenda } = agenda;
  t.mock.method(agenda, 'createAgenda', (config) =>
    createAgenda({ ...config, now: () => clock }),
  );
  const { native, restart, quit } = await fixture(t);
  const slots = (...offsets) => offsets.map((seconds) => at / 1000 + seconds);
  await native('agenda', { op: 'timer', seconds: 60, nonce: '1234567890123-1' });
  for (const offset of [1000, 3000, 9000])
    await native('agenda', { op: 'add', title: 'Private', kind: 'reminder', at: at + offset });
  assert.deepEqual(await quit(true, clock), slots(0, 1, 3, 9));

  // The OS can deliver the first two slots without changing the saved
  // schedule. Home learns that they are due on its first ordinary read.
  clock = at + 1000;
  await restart();
  assert.equal((await native('agenda', { op: 'tick' })).count, 2);
  const { due } = await native('agenda', list);
  const { id, occurrence } = due.find((item) => item.at === at + 1000);
  await native('agenda', { op: 'snooze', id, occurrence, at: at + 4000 });

  // After a clock correction the next shutdown crosses the old timer,
  // a new reminder and the snooze. Keep both fresh deliveries and the
  // future slot. The earlier timer must stay in Calendar without replay.
  clock = at - 1000;
  assert.equal((await native('agenda', { op: 'tick' })).count, 1);
  const cutoff = clock;
  clock = at + 4500;
  assert.deepEqual(await quit(true, cutoff), slots(3, 4, 9));
  await restart();
  assert.deepEqual(
    (await native('agenda', list)).due.map((item) => item.at),
    [at, at + 3000, at + 4000],
  );
});

test('a failed startup save cannot rearm a closed-app reminder after clock correction', async (t) => {
  const at = Date.UTC(2026, 11, 24, 9);
  let clock = at - 60000;
  const hooks = { now: () => clock };
  observeAgenda(t, hooks);
  const { native, web, restart, quit } = await fixture(t);
  for (const offset of [0, 1000, 2000, 3000])
    await native('agenda', { op: 'add', kind: 'reminder', title: 'Private', at: at + offset });
  const slots = (...offsets) => offsets.map((s) => at / 1000 + s);
  assert.deepEqual(await quit(true, clock), slots(0, 1, 2, 3));
  await restart();

  // The OS still owns the first two slots while saving the first due
  // receipt stalls, then fails. The user corrects the clock before Retry.
  hooks.beforeWrite = () => {
    clock = at + 1000;
    throw Error('Interrupted save');
  };
  clock = at;
  assert.ok((await native('agenda', { op: 'tick' })).error);
  hooks.beforeWrite = undefined;
  clock = at - 500;
  const retry = await native('agenda', list);
  assert.deepEqual(retry.due, []);
  assert.deepEqual(retry.history, []);
  clock = at + 2000;
  const { due } = await web('agenda', list);
  assert.equal(due.length, 3);
  const claim = ({ id, at }) => native('agenda', { op: 'chime', deadlines: [{ id, at }] });
  // Leave the second old instant unclaimed to check the next quit plan.
  const old = await claim(due[0]);
  const fresh = await claim(due[2]);
  const plan = await quit(true, at - 500);
  assert.deepEqual({ old, fresh, plan }, {
    old: { play: false }, fresh: { play: true }, plan: slots(3),
  });
});

test('a failed background save cannot replay stale alerts on the web, desktop or quit', async (t) => {
  const at = Date.UTC(2026, 11, 24, 9);
  let clock = at - 60000;
  const hooks = { now: () => clock };
  observeAgenda(t, hooks);
  const { native, web, quit } = await fixture(t);
  for (const offset of [0, 1000, 1001, 3000])
    await native('agenda', { op: 'add', kind: 'reminder', title: 'Private', at: at + offset });

  // A running owner tries to save the first due receipt. The write
  // fails after sleep. The next browser poll sees a corrected clock.
  hooks.beforeWrite = () => {
    clock = at + 16001;
    throw Error('Interrupted save');
  };
  clock = at;
  assert.ok((await native('agenda', { op: 'tick' })).error);
  hooks.beforeWrite = undefined;
  clock = at + 1001;
  const { due } = await web('agenda', list);
  assert.equal(due.length, 3);
  // Leave the second expired reminder unclaimed to test the OS plan.
  const request = {
    op: 'chime',
    deadlines: [due[0], due[2]].map(({ id, at }) => ({ id, at })),
  };
  // Preserve the exact 15-second boundary. The other two remain due in
  // Calendar but cannot authorize playback or reach the next OS plan.
  const browser = await web('agenda', request);
  const desktop = await native('agenda', request);
  const plan = await quit(true, at - 1);
  assert.deepEqual({ browser, desktop, plan }, {
    browser: { play: true, approvedAt: [at + 1001] },
    desktop: { play: false },
    plan: [at / 1000 + 3],
  });
});

test('a slow startup read leaves crossed alerts with the OS but keeps later reminders audible', async (t) => {
  const at = Date.UTC(2026, 11, 24, 9);
  let clock = at - 60000;
  const hooks = { now: () => clock };
  observeAgenda(t, hooks);
  const { native, web, restart, quit } = await fixture(t);
  const add = (offset) =>
    native('agenda', { op: 'add', kind: 'reminder', title: 'Private', at: at + offset });
  await add(0);
  await add(5000);
  const { items } = await add(9000);
  const slots = (...offsets) => offsets.map((seconds) => at / 1000 + seconds);
  assert.deepEqual(await quit(true, clock), slots(0, 5, 9));

  // The old OS plan remains armed until the first snapshot arrives.
  // Suspend during the SQLite read, then correct the clock after waking.
  clock = at - 100;
  await restart();
  let finishAt = at + 1000;
  hooks.afterRead = () => { clock = finishAt; };
  const first = await native('agenda', { op: 'tick' });
  clock = finishAt = at - 500;
  const afterCorrection = await native('agenda', list);

  // A second slow poll crosses a known pending reminder. This time Home
  // owns the deadline. It must confirm the delivery and allow just one chime.
  clock = at + 4900;
  finishAt = at + 5100;
  const latest = await web('agenda', { op: 'tick', alerts: true });
  const claim = ({ id, at }) =>
    native('agenda', { op: 'chime', deadlines: [{ id, at }] });
  const firstClaim = await claim(items[0]);
  const secondClaim = await claim(items[1]);
  const plan = await quit(true, at - 500);
  assert.deepEqual({
    atOpen: first.count, afterCorrection: afterCorrection.due.length,
    afterPoll: latest.count, firstClaim, secondClaim, plan,
  }, {
    atOpen: 1, afterCorrection: 1, afterPoll: 2,
    firstClaim: { play: false }, secondClaim: { play: true }, plan: slots(9),
  });
});

test('private pipe returns only the requested alarm instants at EOF', async t => {
  const {native,quit,dir}=await fixture(t);
  const at=Date.now()+3600000;
  await native('agenda',{op:'add',kind:'reminder',title:'Private',at});
  await quit(false);
  const {spawnSync}=require('node:child_process');
  // The final child starts with its clock just past the pending deadline.
  // Its private quit request predates that instant by just one millisecond.
  const crossing = JSON.stringify({op:'quitAlerts', requestedAt:at-1})+'\n';
  for (const input of ['', '{"op":"quitAlerts"}\n', crossing]) {
    const run=spawnSync(process.execPath,['-e',`
      console.log=console.info=console.debug=console.error;
      if (process.argv[3]) Date.now = () => Number(process.argv[3]);
      const {startHome,serve}=require('./home.cjs');
      startHome(process.argv[1],process.argv[2]).then(serve);
    `,runtime,dir,input===crossing ? String(at+1000) : ''],{cwd:__dirname,input,encoding:'utf8',timeout:20000});
    assert.equal(run.status,0,run.stderr);
    assert.equal(run.stdout,input ? JSON.stringify({quitAlerts:[Math.ceil(at/1000)]})+'\n':'');
  }
});

test('profile members and Shared have separate revocable phone grants, independent of AI', async t => {
  const location=fs.mkdtempSync(join(tmpdir(),'people-api-'));
  const index=require('./people.cjs').openPeople(location);
  const launch=index.control({op:'create',name:'Maya',pin:'642057'});
  fs.mkdirSync(launch.directory,{mode:0o700});
  const person=index.session(launch.directory,launch.ticket);
  const home=await startHome(runtime,launch.directory,{person,loopbackPairing:true,access:()=> 'off'});
  let edges;
  t.after(async()=>{edges?.close();await home.close();index.close();fs.rmSync(location,{recursive:true,force:true})});
  const {origin,hash}=new URL(home.url);
  const post=(area,body)=>fetch(origin+'/api/'+area,{method:'POST',headers:{
    Origin:origin,'Content-Type':'application/json',Authorization:'Bearer '+hash.slice(1),
  },body:JSON.stringify(body)});
  const web=async(area,body)=>{
    const r=await post(area,body);assert.equal(r.status,200);return r.json();
  };
  const atlas=await (await fetch(origin+'/api/atlas?place=1',{headers:{Authorization:'Bearer '+hash.slice(1)}})).json();
  const scope=atlas.place.library;
  assert.ok(scope);
  const directory=await fetch(origin+'/api/locations',{headers:{Authorization:'Bearer '+hash.slice(1)}});
  const {locations}=await directory.json();
  const hello=await home.navigate({ op:'hello',v:1,id:28 });
  assert.deepEqual(locations,hello.locations);
  for (const [key, place] of Object.entries(hello.places)) {
    const expected=key==='home' ? '/garden/'+place.id : '/garden/'+place.parentId+'/crux/'+place.id;
    assert.equal(locations[key],expected);
  }
  assert.equal(locations.files,locations.library);
  assert.equal(locations.lights,locations.smartHome);
  assert.equal(locations.agenda,locations.calendar);
  assert.equal((await fetch(origin+'/api/locations')).status,401);
  // Observe the actual private placements behind the HTTP and native responses.
  // Return only their verified panel titles to Parity.
  const {DatabaseSync}=require('node:sqlite');
  edges=new DatabaseSync(join(location,'Profiles-v1','people.db'),{readOnly:true});
  const link=edges.prepare(`SELECT 1 FROM dimensions
    WHERE source_id=? AND target_id=? AND type=? AND kind=? AND deleted IS NULL`);
  const titles=[];
  for (const [area,title] of Object.entries({agenda:'Calendar',lights:'Smart Home',shared:'Shared',people:'Profile',devices:'Devices',offline:'Offline Wikipedia',account:'Account',visits:'Saved conversations'})) {
    const scope=locations[area].split('/').pop();
    const packet={op:'send',scope,to:'home',text:'At '+area,requestId:require('node:crypto').randomUUID()};
    const sent=await web('people',packet);
    assert.ok(sent.room,area);
    const {author,scope:privateScope}=edges.prepare('SELECT author,scope FROM room WHERE id=?').get(sent.room);
    assert.equal(author,launch.id);
    assert.ok(link.get(author,privateScope,'garden','private-content'));
    assert.ok(link.get(privateScope,sent.room,'gate','conversation'));
    assert.ok(link.get(sent.room,author,'gate','creator'));
    assert.ok(link.get(sent.room,sent.messages[0].id,'garden','private-content'));
    assert.ok(link.get(sent.messages[0].id,author,'gate','sender'));
    const scoped=await web('people',{op:'list',scope});
    assert.equal(scoped.threads.length,1);
    assert.equal(scoped.threads[0].scopeTitle,title);
    const native=await home.navigate({op:'household',v:1,id:'household-81',area:'people',value:{op:'list',scope}});
    assert.equal(native.result.threads[0].room,sent.room);
    assert.equal(native.location,locations.people);
    if (['agenda','lights','shared','offline'].includes(area))
      titles.push(native.result.threads[0].scopeTitle);
  }
  console.log("PANEL_SCOPES "+JSON.stringify(titles));
  const scoped=await web('people',{op:'send',scope,to:'home',text:'Library discussion',requestId:require('node:crypto').randomUUID()});
  assert.ok(scoped.room);
  assert.equal((await web('people',{op:'list',scope})).threads[0].scopeTitle,'Library');
  assert.equal((await web('people',{op:'read',room:scoped.room,to:'home'})).messages[0].text,'Library discussion');
  assert.ok((await web('people',{op:'list',scope:'missing'})).error);
  const roster=await web('people',list);
  assert.deepEqual(roster.me,{name:'Maya',id:launch.id});
  assert.equal(JSON.stringify(roster).includes(launch.ticket),false);
  const {call,token}=await pairPhone(web);
  const d=(await (await fetch(origin+'/api/devices',{headers:{Authorization:'Bearer '+hash.slice(1)}})).json()).devices[0];
  for(const area of ['people','shared']) {
    const path='/api/'+area;
    assert.equal((await call(path,token,list)).status,403);
    await web('devices',{op:area,id:d.id,enabled:true});
    const r=await call(path,token,list);
    assert.equal(r.status,200);
    assert.ok(JSON.parse(r.body)[area==='people'?'people':'rows']);
    await web('devices',{op:area,id:d.id,enabled:false});
    assert.equal((await call(path,token,list)).status,403);
  }
  assert.equal((await call('/api/locations',token)).status,403);
  await web('devices',{op:'people',id:d.id,enabled:true});
  const privateHistory=await call('/api/visits',token,list);
  assert.equal(privateHistory.status,403);
  assert.equal(privateHistory.location,undefined);
  const panelThreads=async area=>JSON.parse((await call('/api/people',token,
    {op:'list',scope:locations[area].split('/').pop()})).body);
  for(const area of ['account','devices','offline','shared','visits','calendar','smartHome'])
    assert.ok((await panelThreads(area)).error,area);
  await web('devices',{op:'calendar',id:d.id,enabled:true});
  assert.deepEqual((await panelThreads('calendar')).threads.map(item=>item.scopeTitle),['Calendar']);
  await web('devices',{op:'calendar',id:d.id,enabled:false});
  assert.ok((await panelThreads('calendar')).error);
  await web('devices',{op:'shared',id:d.id,enabled:true});
  const accepted=await call('/api/shared',token,list);
  assert.equal(accepted.location,locations.shared);
  assert.equal((await panelThreads('shared')).threads[0].scopeTitle,'Shared');
  await web('devices',{op:'shared',id:d.id,enabled:false});
  assert.equal((await call('/api/shared',token,list)).location,undefined);
  assert.ok((await panelThreads('shared')).error);
  await web('devices',{op:'people',id:d.id,enabled:false});
  const patch={op:'preferences',homeName:"Will's House",mood:{light:'day'}};
  assert.equal((await call('/api/people',token,patch)).status,403);
  await web('devices',{op:'people',id:d.id,enabled:true});
  assert.equal((await web('people',{op:'preferences',webGuide:'note'})).profile.webGuide,'note');
  for (const name of ['desktopGuide','webGuide']) {
    assert.equal((await call('/api/people',token,{...patch,[name]:'done'})).status,403);
    for (const op of ['profile','list']) {
      const result=JSON.parse((await call('/api/people',token,{op})).body);
      assert.ok(result.profile);
      assert.equal(result.profile[name],undefined);
    }
  }
  assert.equal((await call('/api/people',token,patch)).status,200);
  assert.equal((await web('people',{op:'profile'})).profile.webGuide,'note');
  for (const path of ['/api/shelf?view=files','/api/atlas?place=1&compact=1']) {
    const page=JSON.parse((await call(path,token)).body);
    assert.equal(page.profileSettings.homeName,patch.homeName);
    assert.equal(page.profileSettings.mood.light,'day');
    assert.equal(page.profileSettings.admins,undefined);
  }
  assert.equal((await call('/api/people',token,{op:'manage',pin:'642057'})).status,403);
  const add={op:'addProfile',name:'New member',pin:'129847',pinForCurrent:'642057',role:'member'};
  assert.equal((await call('/api/people',token,add)).status,403);
  const member=await web('people',add);
  assert.deepEqual(Object.keys(member).sort(),['id','name','ok']);
  assert.equal((await web('people',list)).me.id,launch.id);
  const reader=await pairPhone(web,false);
  const state=await (await fetch(origin+'/api/devices',{headers:{Authorization:'Bearer '+hash.slice(1)}})).json();
  const device=state.devices.find(item=>item.id!==d.id);
  await web('devices',{op:'people',id:device.id,enabled:true});
  assert.equal((await reader.call('/api/people',reader.token,patch)).status,403);
  assert.equal((await reader.call('/api/people',reader.token,list)).status,200);
  const result=await home.navigate({op:'household',v:1,id:'household-17',area:'people',
    value:{op:'send',to:'home',text:'Set a timer for five minutes',requestId:require('node:crypto').randomUUID()}});
  assert.equal(result.result.messages[0].name,'Maya');
  assert.equal((await web('people',{op:'read',to:'home'})).messages.length,1);
  assert.equal((await web('agenda',list)).items.length,0);
  assert.equal((await call('/api/gyro',token,list)).status,403);
  index.control({op:'unlock',id:launch.id,pin:'642057'});
  assert.equal((await post('people',list)).status,403);
  assert.equal((await post('shared',list)).status,403);
});

test('Two Homes connect only the selected profiles. A child needs approval for that specific contact',async t=>{
  const open=require('./people.cjs').openPeople;
  const homes=[];
  t.after(async()=>{for(const h of homes){await h.owner?.close();h.index.close();fs.rmSync(h.root,{recursive:true,force:true})}});
  async function start(name,child) {
    const root=fs.mkdtempSync(join(tmpdir(),'two-homes-')),index=open(root);
    const h={root,index};
    homes.push(h);
    const admin=index.control({op:'create',name:'Admin',pin:'642057'});
    const profile=index.control({op:'create',name,pin:'958304',authorizer:admin.id,
      pinForCurrent:'642057',role:child?'child':'member'});
    async function login(person) {
      await h.owner?.close();
      const launch=index.control({op:'unlock',id:person.id,pin:person===admin?'642057':'958304'});
      fs.mkdirSync(launch.directory,{mode:0o700,recursive:true});
      h.owner=await startHome(runtime,launch.directory,{person:index.session(launch.directory,launch.ticket),
        loopbackPairing:true,access:()=> 'drafts'});
      const {origin,hash}=new URL(h.owner.url);
      return async(input,status=200,area='visit-contacts',location)=>{
        const r=await fetch(origin+'/api/'+area,{method:'POST',headers:{
          Origin:origin,'Content-Type':'application/json',Authorization:'Bearer '+hash.slice(1)
        },body:JSON.stringify(input)});
        const body=await r.text();
        assert.equal(r.status,status,area+' '+input.op);
        if(location) assert.equal(r.headers.get('X-Home-Location'),location);
        return body&&JSON.parse(body);
      };
    }
    return {admin,profile,login,call:await login(profile),
      hello:()=>h.owner.navigate({op:'hello',v:1,id:28})};
  }
  const a=await start('River',true),b=await start('Skye',false);
  const local=await a.call({op:'offer',name:'Skye'}),remote=await b.call({op:'offer',name:'River'});
  assert.deepEqual(Object.keys(local).sort(),['card','id']);
  await a.call({op:'save',id:local.id,card:remote.card});
  await b.call({op:'save',id:remote.id,card:local.card});
  const approval={op:'approveContact',authorizer:a.admin.id,pin:'642057',contact:local.id,approved:true};
  assert.equal((await a.call(list)).items[0].approved,false);
  assert.equal((await a.call(list)).items[0].peerCard,remote.card);
  assert.equal((await b.call(list)).items[0].peerCard,undefined);
  await a.call({op:'listGroups'},403);
  await a.call(list,403,'shared');
  await a.call(list,403,'jam');
  await a.call({action:'claim'},403,'builder-project');
  await a.call({op:'login'},403,'account');
  await b.call({op:'portal'},403,'account');
  await a.call({op:'list'},403,'gyro');
  assert.ok((await a.call({...approval,pin:'958304'},200,'people')).error);
  const seal={op:'seal',id:local.id,invitation:null,code:'Y29kZQ=='};
  await a.call(seal,403);
  assert.ok((await a.call(approval,200,'people')).ok);
  assert.equal((await a.call(list)).items[0].approved,true);
  // Local saved messages keep their own scope even under supervision.
  const lines=[{mine:false,body:'Private greeting',at:Date.now()}];
  const saved=await a.call({op:'save',title:'Hello',lines},200,'visits');
  const {visits}=(await a.hello()).locations;
  assert.ok(visits);
  assert.equal((await a.call(list,200,'visits',visits)).items[0].id,saved.id);
  assert.deepEqual((await a.call({op:'open',id:saved.id},200,'visits',visits)).lines,lines);
  const scope=visits.split('/').pop();
  const sent=await a.call({op:'send',scope,to:a.admin.id,text:'Here',requestId:require('node:crypto').randomUUID()},200,'people');
  assert.ok(sent.room);
  const {threads}=await a.call({...list,scope},200,'people');
  assert.equal(threads[0].scopeTitle,'Saved conversations');
  await a.call({...list,scope},403,'gyro');
  const {proof}=await a.call(seal);
  const check={...seal,op:'open',id:remote.id,proof};
  assert.ok((await b.call(check)).ok);
  const other=await b.login(b.admin);
  assert.deepEqual((await other(list)).items,[]);
  await other(check,404);
  const back=await b.login(b.profile);
  assert.ok((await back(check)).ok);
  await a.call({...approval,approved:false},200,'people');
  await a.call(seal,403);
  const roster=await a.call(list,200,'people');
  assert.deepEqual(roster.people.map(x=>x.name),['Admin','River']);
});
