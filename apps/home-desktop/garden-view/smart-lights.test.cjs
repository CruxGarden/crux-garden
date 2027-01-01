const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const { createLights } = require('./smart-lights.cjs');

const token = 'synthetic-secret-123';
const disconnected = {
  connected: false,
  lights: [],
  thermostats: [],
  failedIds: [],
  applied: 0,
};
const lamp = (id, state = 'off', attrs = {}) => ({
  entity_id: 'light.' + id,
  state,
  attributes: { friendly_name: id, ...attrs },
});

async function fixture(t, respond, options) {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    const data = [];
    for await (const part of req) data.push(part);
    const call = {
      path: req.url,
      method: req.method,
      payload: data.length ? JSON.parse(Buffer.concat(data)) : undefined,
    };
    requests.push(call);
    if (req.headers.authorization !== 'Bearer ' + token) {
      res.writeHead(401);
      res.end();
      return;
    }
    const reply = await respond(call, res);
    if (reply === undefined || res.destroyed) return;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(reply));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const { run, appliances } = createLights(options);
  const endpoint = 'http://127.0.0.1:' + server.address().port;
  const inspect = (extra = {}) =>
    run({ op: 'inspect', endpoint, token, ...extra });
  return { requests, inspect, run, endpoint, appliances };
}

test('inspect is read-only and projects light IDs, safe labels and states only', async (t) => {
  const s = await fixture(t, () => [
    lamp('desk', 'off', { friendly_name: 'Desk\n\u202e lamp', private: token }),
    lamp('closet', 'unavailable', { friendly_name: token }),
    lamp('study', 'invalid'),
    { entity_id: 'switch.light', state: 'on' },
    lamp('../door'),
    lamp('one,light.two'),
    lamp('foo/bar'),
    lamp('bad?key'),
  ]);
  assert.deepEqual(await s.run({ op: 'status' }), disconnected);
  const view = await s.inspect({
    endpoint: s.endpoint.replace('127.0.0.1', 'localhost') + '/',
  });
  assert.deepEqual(view.lights, [
    { id: 'light.desk', name: 'Desk lamp', state: 'off', failed: false },
    {
      id: 'light.closet',
      name: 'light.closet',
      state: 'unavailable',
      failed: false,
    },
    { id: 'light.study', name: 'study', state: 'unknown', failed: false },
  ]);
  assert.equal(view.connected, true);
  assert.deepEqual(Object.keys(view.locations), view.lights.map((row) => row.id));
  assert.match(view.locations['light.desk'], /^\/garden\/[0-9a-f-]{36}\/crux\/[0-9a-f-]{36}$/);
  assert.deepEqual((await s.run({ op: 'status' })).locations, view.locations);
  assert.ok(!JSON.stringify(view).includes(token));
  assert.ok(!JSON.stringify(view).includes('127.0.0.1'));
  view.lights[0].state = 'on';
  assert.equal((await s.run({ op: 'status' })).lights[0].state, 'off');
  assert.deepEqual(s.requests, [
    { method: 'GET', path: '/api/states', payload: undefined },
  ]);
  assert.deepEqual(await createLights().run({ op: 'status' }), disconnected);
  assert.deepEqual(await s.run({ op: 'disconnect' }), disconnected);
  assert.notEqual((await s.inspect()).locations['light.desk'], view.locations['light.desk']);
});

test('fixed scene uses hardware capabilities and verifies the actual light before success', async (t) => {
  const rows = [
    lamp('shade', 'off', { supported_color_modes: ['color_temp'] }),
    lamp('reading', 'off', { supported_color_modes: ['brightness'] }),
    lamp('simple', 'off', { supported_color_modes: ['onoff'] }),
    lamp('warm', 'off', {
      supported_color_modes: ['color_temp'],
      max_color_temp_kelvin: 2400,
    }),
    lamp('other'),
  ];
  let reads = 0;
  const s = await fixture(t, ({ path, method }) => {
    if (path === '/api/states') return rows;
    if (method === 'POST') return [lamp('other', 'on')];
    if (path.endsWith('shade') && ++reads <= 2) return lamp('shade', 'off');
    return lamp(path.split('.').at(-1), 'on', { brightness: 90 });
  });
  await s.inspect();
  const result = await s.run({
    op: 'evening',
    ids: rows.slice(0, 4).map((r) => r.entity_id),
    domain: 'lock',
    service: 'unlock',
    brightness_pct: 100,
    token: 'ignored',
  });
  assert.equal(result.applied, 4);
  assert.deepEqual(result.failedIds, []);
  assert.equal(result.lights[4].state, 'off');
  assert.equal(reads, 3); // One preflight and two observations.
  const calls = s.requests.filter((r) => r.method === 'POST');
  assert.ok(calls.every((r) => r.path === '/api/services/light/turn_on'));
  assert.deepEqual(
    calls
      .map((x) => x.payload)
      .sort((a, b) => a.entity_id.localeCompare(b.entity_id)),
    [
      { entity_id: 'light.reading', brightness_pct: 35 },
      { entity_id: 'light.shade', brightness_pct: 35, color_temp_kelvin: 2700 },
      { entity_id: 'light.simple' },
      { entity_id: 'light.warm', brightness_pct: 35, color_temp_kelvin: 2400 },
    ],
  );
  await assert.rejects(s.run({ op: 'retry' }), { code: 'LIGHTS_SELECTION' });
});

test('Evening uses the latest lamp limits and keeps them through a sparse switch read', async (t) => {
  const id = 'light.desk';
  const row = lamp('desk', 'off', {
    supported_color_modes: ['color_temp'],
    min_color_temp_kelvin: 2000,
    max_color_temp_kelvin: 4000,
  });
  const writes = [];
  const s = await fixture(t, ({ path, method, payload }) => {
    if (path === '/api/states') return [row];
    if (method === 'GET') return row;
    writes.push(payload);
    row.state = path.endsWith('turn_off') ? 'off' : 'on';
    return [];
  });
  const address = (await s.inspect()).locations[id];
  await assert.rejects(
    s.run({ op: 'setLight', id, address: address + 'x', on: true }),
    { code: 'LIGHTS_SELECTION' },
  );
  assert.equal(s.requests.length, 1);
  row.attributes.min_color_temp_kelvin = 3200;
  const scene = { op: 'evening', ids: [id] };
  const warm = { entity_id: id, brightness_pct: 35, color_temp_kelvin: 3200 };
  assert.equal((await s.run(scene)).applied, 1);
  assert.deepEqual(writes[0], warm);

  // A switch has no scene settings. A partial state response from it
  // should neither remove dimming nor undo the last known Kelvin limit.
  row.attributes = { friendly_name: 'desk' };
  await s.run({ op: 'setLight', id, address, on: false });
  await s.run(scene);
  assert.deepEqual(writes.slice(1), [{ entity_id: id }, warm]);

  row.attributes.supported_color_modes = ['brightness'];
  await s.run(scene);
  assert.deepEqual(writes[3], { entity_id: id, brightness_pct: 35 });
});

test('power alone cannot verify Evening when the lamp no longer supports dimming', async (t) => {
  const id = 'light.desk';
  const row = lamp('desk', 'off', { supported_color_modes: ['brightness'] });
  const writes = [];
  const s = await fixture(t, ({ path, method, payload }) => {
    if (path === '/api/states') return [row];
    if (method === 'GET') return row;
    writes.push(payload);
    row.state = 'on';
    row.attributes.supported_color_modes = ['onoff'];
    return [];
  });
  await s.inspect();
  const first = await s.run({ op: 'evening', ids: [id] });
  assert.equal(first.lights[0].state, 'on');
  assert.equal(first.applied, 0);
  assert.deepEqual(first.failedIds, [id]);
  assert.deepEqual(writes, [{ entity_id: id, brightness_pct: 35 }]);

  delete row.attributes.supported_color_modes;
  const retry = await s.run({ op: 'retry' });
  assert.equal(retry.applied, 1);
  assert.deepEqual(writes[1], { entity_id: id });
});

test('stale state, failed services and missing lights are visible; only failures retry', async (t) => {
  let recovered = false;
  const writes = [];
  const s = await fixture(t, ({ path, method, payload }, res) => {
    if (path === '/api/states')
      return [
        lamp('desk'),
        lamp('hall'),
        lamp('absent'),
        lamp('dim', 'on', { supported_color_modes: ['brightness'] }),
      ];
    if (method === 'POST') {
      writes.push(payload.entity_id);
      if (payload.entity_id === 'light.hall' && !recovered) {
        res.writeHead(500);
        res.end(token);
        return;
      }
      return [];
    }
    if (path.endsWith('absent') && !recovered) return lamp('other', 'on');
    if (path.endsWith('dim') && !recovered)
      return lamp('dim', 'on', { brightness: 200 });
    return lamp(path.split('.').at(-1), 'on');
  });
  const inventory = await s.inspect();
  const result = await s.run({
    op: 'evening',
    ids: inventory.lights.map((row) => row.id),
  });
  assert.equal(result.applied, 1);
  assert.equal(result.lights[1].state, 'on');
  assert.equal(result.lights[2].state, 'unknown');
  assert.deepEqual(result.failedIds, [
    'light.hall',
    'light.absent',
    'light.dim',
  ]);
  assert.deepEqual(await s.run({ op: 'status' }), result);
  assert.ok(!JSON.stringify(result).includes(token));
  result.failedIds.push('light.desk');
  writes.length = 0;
  recovered = true;
  const retry = await s.run({ op: 'retry', ids: ['light.desk'] });
  assert.deepEqual(writes.sort(), ['light.absent', 'light.dim', 'light.hall']);
  assert.equal(retry.applied, 3);
  assert.deepEqual(retry.failedIds, []);
  assert.ok(retry.lights.every((r) => r.state === 'on' && !r.failed));
});

test('Evening and a phone retry skip lamps that changed after review', async (t) => {
  const rows = [lamp('desk'), lamp('porch'), lamp('hall')];
  const ids = rows.map((row) => row.entity_id);
  const writes = [];
  let accept = false;
  const s = await fixture(
    t,
    ({ path, method, payload }, res) => {
      if (path === '/api/states') return rows;
      if (method === 'GET')
        return rows.find((row) => path.endsWith(row.entity_id));
      writes.push(payload.entity_id);
      if (!accept) {
        res.writeHead(500).end();
        return;
      }
      rows.find((row) => row.entity_id === payload.entity_id).state = 'on';
      return [];
    },
    { requireReview: true },
  );
  const initial = await s.inspect();
  s.appliances.share({ id: 'phone', ids, revision: initial.revision });
  const phone = s.appliances.lookup('phone');
  const { revision } = await s.run({ op: 'status' }, phone);
  rows[1].state = 'unavailable';
  const first = await s.run({ op: 'evening', ids, revision }, phone);
  assert.deepEqual(first.failedIds, ids);
  assert.deepEqual(writes.sort(), ['light.desk', 'light.hall']);

  // The same ID now identifies a differently named lamp. Retry must
  // independently verify each failed lamp before sending any change.
  rows[0].attributes.friendly_name = 'Replacement';
  writes.length = 0;
  accept = true;
  const retry = await s.run({ op: 'retry', revision: first.revision }, phone);
  assert.deepEqual(writes, ['light.hall']);
  assert.equal(retry.applied, 1);
  assert.deepEqual(retry.failedIds, ids.slice(0, 2));
  assert.equal(retry.lights[0].state, 'unknown');
  assert.equal(retry.lights[0].name, 'desk');
  assert.equal(retry.lights[1].state, 'unavailable');

  // A refresh can show the new name, but cannot transfer an old retry.
  rows[1].state = 'off';
  const refreshed = await s.run({ op: 'refresh' }, phone);
  assert.equal(refreshed.lights[0].name, 'Replacement');
  assert.deepEqual(refreshed.failedIds, ['light.porch']);
  await s.run({ op: 'retry', revision: refreshed.revision }, phone);
  assert.deepEqual(writes, ['light.hall', 'light.porch']);
  s.appliances.clear();
});

test('a different lamp observed after a write cannot confirm the reviewed change', async (t) => {
  const id = 'light.desk';
  const row = lamp('desk');
  const s = await fixture(t, ({ path, method }) => {
    if (path === '/api/states') return [row];
    if (method === 'GET') return row;
    row.attributes.friendly_name += ' replacement';
    row.state = 'on';
    return [];
  });
  await s.inspect();
  const scene = await s.run({ op: 'evening', ids: [id] });
  assert.equal(scene.applied, 0);
  assert.equal(scene.lights[0].state, 'unknown');
  assert.deepEqual(scene.failedIds, [id]);
  assert.deepEqual((await s.run({ op: 'refresh' })).failedIds, []);
  const manual = await s.run({ op: 'setLight', id, on: true });
  assert.equal(manual.applied, 0);
  assert.equal(manual.lights[0].state, 'unknown');
  assert.equal(manual.lights[0].failed, true);
  assert.equal(s.requests.filter((r) => r.method === 'POST').length, 2);
});

test('reject malformed addresses, public destinations and credentials before any request', async (t) => {
  const s = await fixture(t, () => []);
  for (const endpoint of [
    '',
    null,
    'file:///tmp/mock',
    'https://example.org:8123',
    'http://8.8.8.8',
    'http://169.254.169.254',
    'http://172.32.0.5',
    'http://0.0.0.0',
    'http://192.168.1.1@example.org',
    'http://[::ffff:808:808]',
    'http://[2001:db8::1]',
    'http://2130706433',
    'http://127.1',
    'http://127.0.0.1:65536',
    s.endpoint + '#token',
    s.endpoint + '/api',
    s.endpoint + '?id=1',
    s.endpoint.replace('http://', 'http://user:password@'),
  ])
    await assert.rejects(s.inspect({ endpoint }), { code: 'LIGHTS_ADDRESS' });
  for (const invalid of [
    '',
    null,
    token + '\r\nInjected: value',
    'x'.repeat(4097),
  ])
    await assert.rejects(s.inspect({ token: invalid }), {
      code: 'LIGHTS_TOKEN',
    });
  assert.equal(s.requests.length, 0);
});

test('reject the entire selection before any write, and discard the grant on disconnect', async (t) => {
  const s = await fixture(t, () =>
    Array.from({ length: 17 }, (_, i) => lamp('a' + i)),
  );
  const all = (await s.inspect()).lights.map((row) => row.id);
  for (const ids of [
    [all[0], 'light.other'],
    ['all'],
    [all[0], all[0]],
    ['switch.a1'],
    [],
    ['light.a0/../switch.a1'],
    all,
    all[0],
    [null],
    new Array(2),
  ])
    await assert.rejects(s.run({ op: 'evening', ids }), {
      code: 'LIGHTS_SELECTION',
    });
  await assert.rejects(s.run({ op: 'call_service' }), {
    code: 'LIGHTS_ACTION',
  });
  assert.deepEqual(await s.run({ op: 'disconnect' }), disconnected);
  await assert.rejects(s.run({ op: 'evening', ids: [all[0]] }), {
    code: 'LIGHTS_DISCONNECTED',
  });
  assert.equal(s.requests.length, 1);
});

test('do not follow redirects, echo errors or retain previous credentials after a failed inspection', async (t) => {
  let status = 200;
  const s = await fixture(t, (_, res) => {
    if (status === 200) return [lamp('first')];
    res.writeHead(status, { Location: s.endpoint + '/trap' });
    res.end('private ' + token);
  });
  await s.inspect();
  for (status of [302, 401, 403, 500]) {
    await assert.rejects(s.inspect(), (error) => {
      assert.equal(error.safeMessage, error.message);
      assert.ok(!error.message.includes(token));
      assert.equal(
        error.code,
        [401, 403].includes(status) ? 'LIGHTS_TOKEN' : 'LIGHTS_UNREACHABLE',
      );
      return true;
    });
    assert.deepEqual(await s.run({ op: 'status' }), disconnected);
  }
  assert.equal(s.requests.length, 5);
});

test('failed parsing, oversized responses and ambiguous inventories fail closed', async (t) => {
  let data = null;
  const s = await fixture(t, () => data);
  for (data of [{}, [lamp('same'), lamp('same')], 'x'.repeat(8 * 1024 * 1024)])
    await assert.rejects(s.inspect(), { code: 'LIGHTS_REPLY' });
  assert.deepEqual(await s.run({ op: 'status' }), disconnected);
});

test('disconnect cancels in-flight control without racing a new connection', async (t) => {
  const started = Promise.withResolvers();
  const s = await fixture(t, ({ method, path }) => {
    if (path === '/api/states') return [lamp('desk')];
    if (method === 'GET') return lamp('desk');
    started.resolve();
  });
  await s.inspect();
  const pending = s.run({ op: 'evening', ids: ['light.desk'] });
  await started.promise;
  await assert.rejects(s.run({ op: 'inspect' }), { code: 'LIGHTS_BUSY' });
  assert.deepEqual(await s.run({ op: 'disconnect' }), disconnected);
  const fresh = s.inspect();
  await assert.rejects(pending, { code: 'LIGHTS_DISCONNECTED' });
  assert.equal((await fresh).connected, true);
  assert.deepEqual(s.requests.map((request) => request.path), [
    '/api/states',
    '/api/states/light.desk',
    '/api/services/light/turn_on',
    '/api/states',
  ]);
});

test(
  'deadline covers a stalled body even after successful response headers',
  { timeout: 6000 },
  async (t) => {
    const s = await fixture(t, (_, res) => {
      res.write('[');
    });
    await assert.rejects(s.inspect(), { code: 'LIGHTS_UNREACHABLE' });
    assert.deepEqual(await s.run({ op: 'status' }), disconnected);
  },
);

test('refresh rechecks the original connection and keeps retries scoped to failed lights', async (t) => {
  let rows = [lamp('desk'), lamp('porch')];
  const writes = [];
  const s = await fixture(t, ({ path, method, payload }, res) => {
    if (path === '/api/states') return rows;
    if (method === 'POST') {
      writes.push(payload.entity_id);
      if (payload.entity_id === 'light.porch' && writes.length <= 2) {
        res.writeHead(500);
        res.end();
        return;
      }
      return [];
    }
    return lamp(path.split('.').at(-1), 'on');
  });
  await assert.rejects(s.run({ op: 'refresh' }), {
    code: 'LIGHTS_DISCONNECTED',
  });
  await s.inspect();
  const ids = ['light.desk', 'light.porch'];
  const result = await s.run({ op: 'evening', ids });
  assert.deepEqual(result.failedIds, ['light.porch']);
  rows = [lamp('desk', 'off'), lamp('bedroom')];
  const refreshed = await s.run({
    op: 'refresh',
    endpoint: 'https://example.invalid',
    token: 'ignored',
  });
  assert.equal(refreshed.lights[0].state, 'off');
  assert.deepEqual(refreshed.failedIds, ['light.porch']);
  assert.deepEqual(refreshed.lights.at(-1), {
    id: 'light.porch',
    name: 'porch',
    state: 'unavailable',
    failed: true,
  });
  await s.run({ op: 'retry' });
  assert.equal(writes.length, 2);
  rows.push(lamp('porch'));
  await s.run({ op: 'refresh' });
  assert.equal((await s.run({ op: 'retry' })).applied, 1);
  assert.equal(writes.length, 3);
  assert.equal(writes.at(-1), 'light.porch');
});

const thermostat = (name = 'office', state = 'heat', extra = {}) => ({
  entity_id: 'climate.' + name,
  state,
  attributes: {
    friendly_name: name,
    temperature_unit: '°C',
    supported_features: 1,
    hvac_modes: ['heat', 'cool', 'off'],
    min_temp: 15,
    max_temp: 28,
    target_temp_step: 0.5,
    current_temperature: 20.8,
    temperature: 21,
    ...extra,
  },
});

test('individual On and Off are explicit and never replay an older scene choice', async (t) => {
  let state = 'on',
    reject = true;
  const s = await fixture(t, ({ path, method }, res) => {
    if (path === '/api/states') return [lamp('desk', state), thermostat()];
    if (method === 'GET') return lamp('desk', state);
    if (reject) {
      res.writeHead(500);
      res.end();
      return;
    }
    state = path.endsWith('turn_off') ? 'off' : 'on';
    return [];
  });
  await s.inspect();
  for (const input of [
    { id: 'light.desk', on: 'false' },
    { id: 'light.unknown', on: true },
    { id: 'light.desk', on: 1 },
    { id: 'climate.office', on: false },
    { id: 'light.desk', on: null },
  ])
    await assert.rejects(s.run({ op: 'setLight', ...input }), {
      code: 'LIGHTS_SELECTION',
    });
  assert.equal(s.requests.length, 1);
  const scene = await s.run({ op: 'evening', ids: ['light.desk'] });
  assert.deepEqual(scene.failedIds, ['light.desk']);
  const manual = (on) =>
    s.run({
      op: 'setLight',
      id: 'light.desk',
      on,
      service: 'toggle',
      brightness: 255,
    });
  const failedOff = await manual(false);
  assert.equal(failedOff.applied, 0);
  assert.equal(failedOff.lights[0].failed, true);
  assert.deepEqual(failedOff.failedIds, []);
  await assert.rejects(s.run({ op: 'retry' }), { code: 'LIGHTS_SELECTION' });
  reject = false;
  for (const on of [false, true]) {
    const result = await manual(on);
    assert.equal(result.applied, 1);
    assert.equal(result.lights[0].state, on ? 'on' : 'off');
    assert.equal(result.lights[0].failed, false);
    const get = {
      method: 'GET',
      path: '/api/states/light.desk',
      payload: undefined,
    };
    assert.deepEqual(s.requests.slice(-3), [
      get,
      {
        method: 'POST',
        path: '/api/services/light/' + (on ? 'turn_on' : 'turn_off'),
        payload: { entity_id: 'light.desk' },
      },
      get,
    ]);
  }
});

test('a revoked phone switch cannot leave an older Evening retry for the same lamp', async (t) => {
  const id = 'light.desk';
  const other = 'light.hall';
  const rows = [lamp('desk', 'on'), lamp('hall')];
  const s = await fixture(
    t,
    ({ path, method }, res) => {
      if (path === '/api/states') return rows;
      if (method === 'GET')
        return rows.find((row) => path.endsWith(row.entity_id));
      if (path.endsWith('turn_off')) {
        rows[0].state = 'off';
        s.appliances.revoke('phone');
        return [];
      }
      res.writeHead(500);
      res.end();
    },
    { requireReview: true },
  );
  const initial = await s.inspect();
  s.appliances.share({ id: 'phone', ids: [id], revision: initial.revision });
  const phone = s.appliances.lookup('phone');
  const scene = await s.run({
    op: 'evening',
    ids: [id, other],
    revision: initial.revision,
  });
  assert.deepEqual(scene.failedIds, [id, other]);
  const { revision } = await s.run({ op: 'status' }, phone);
  const review = await s.run(
    { op: 'reviewAppliance', text: 'Turn off the desk light', revision },
    phone,
  );
  await assert.rejects(s.run({ ...review, op: 'setLight' }, phone));
  assert.equal(rows[0].state, 'off');
  const owner = await s.run({ op: 'status' });
  assert.deepEqual(owner.failedIds, [other]);
  assert.equal(owner.lights[0].state, 'unknown');
  assert.equal(owner.lights[0].failed, true);
  await assert.rejects(s.run({ op: 'retry', revision: scene.revision }), {
    code: 'LIGHTS_SELECTION',
  });
  await s.run({ op: 'retry', revision: owner.revision });
  assert.deepEqual(
    s.requests
      .filter((r) => r.method === 'POST')
      .map((r) => r.payload.entity_id),
    [id, other, id, other],
  );
  assert.equal((await s.run({ op: 'refresh' })).lights[0].state, 'off');
});

test('revoking Evening leaves queued lamps and their earlier retries alone', async (t) => {
  const rows = ['a', 'b', 'c', 'd', 'e'].map((name) => lamp(name));
  const ids = rows.map((row) => row.entity_id);
  let interrupt = false;
  const dispatched = [];
  const s = await fixture(
    t,
    ({ path, method, payload }, res) => {
      if (path === '/api/states') return rows;
      if (method === 'GET')
        return rows.find((row) => path.endsWith(row.entity_id));
      if (interrupt) {
        // Hold the first four writes until all workers have passed
        // their preflight checks. Revocation aborts their connections.
        dispatched.push(payload.entity_id);
        if (dispatched.length === 4) s.appliances.revoke('phone');
        return;
      }
      res.writeHead(500);
      res.end();
    },
    { requireReview: true },
  );
  const initial = await s.inspect();
  s.appliances.share({ id: 'phone', ids, revision: initial.revision });
  const phone = s.appliances.lookup('phone');
  await s.run({ op: 'evening', ids, revision: initial.revision });
  interrupt = true;
  s.requests.length = 0;
  const { revision } = await s.run({ op: 'status' }, phone);
  await assert.rejects(s.run({ op: 'evening', ids, revision }, phone));
  assert.deepEqual(dispatched.sort(), ids.slice(0, 4));
  // The fifth lamp was still queued when access ended.
  const owner = await s.run({ op: 'status' });
  assert.deepEqual(owner.failedIds, [ids[4]]);
  assert.deepEqual(
    owner.lights.map((row) => row.state),
    ['unknown', 'unknown', 'unknown', 'unknown', 'off'],
  );
  assert.ok(!s.requests.some((r) => r.payload?.entity_id === ids[4]));
});

test('a revoked thermostat change leaves no confirmed setpoint until refresh', async (t) => {
  const row = thermostat();
  const id = row.entity_id;
  const s = await fixture(
    t,
    ({ path, method, payload }) => {
      if (path === '/api/states') return [row];
      if (method === 'GET') return row;
      row.attributes.temperature = payload.temperature;
      s.appliances.revoke('phone');
      return [];
    },
    { requireReview: true },
  );
  const initial = await s.inspect();
  s.appliances.share({ id: 'phone', ids: [id], revision: initial.revision });
  const phone = s.appliances.lookup('phone');
  const { revision } = await s.run({ op: 'status' }, phone);
  await assert.rejects(
    s.run({ op: 'temperature', id, target: 22, revision }, phone),
  );
  assert.equal(row.attributes.temperature, 22);
  const owner = await s.run({ op: 'status' });
  assert.notEqual(owner.revision, initial.revision);
  assert.equal(owner.thermostats[0].target, null);
  assert.equal(owner.thermostats[0].adjustable, false);
  assert.equal(owner.thermostats[0].failed, true);
  assert.equal((await s.run({ op: 'refresh' })).thermostats[0].target, 22);
  assert.equal(s.requests.filter((r) => r.method === 'POST').length, 1);
});

test('single setpoint control reads before and after writing, without mode changes', async (t) => {
  let current = thermostat();
  const s = await fixture(t, ({ path, method, payload }) => {
    if (path === '/api/states') return [current, lamp('desk')];
    if (method === 'GET') return current;
    current = thermostat('office', 'heat', {
      temperature: payload.temperature,
    });
    return [];
  });
  const initial = await s.inspect();
  assert.deepEqual(initial.thermostats, [
    {
      id: 'climate.office',
      name: 'office',
      state: 'heat',
      current: 20.8,
      target: 21,
      min: 15,
      max: 28,
      step: 0.5,
      unit: '°C',
      adjustable: true,
      failed: false,
    },
  ]);
  initial.thermostats[0].max = 100;
  const run = (target, id = 'climate.office') =>
    s.run({
      op: 'temperature',
      id,
      target,
      hvac_mode: 'cool',
      entity_id: 'all',
    });
  for (const invalid of [
    14.5,
    28.5,
    100,
    null,
    '21',
    NaN,
    Infinity,
    21.1,
    {},
    [],
  ])
    await assert.rejects(run(invalid), { code: 'LIGHTS_SELECTION' });
  for (const id of ['climate.unknown', 'light.desk', 'climate.office?x=1'])
    await assert.rejects(run(21, id), { code: 'LIGHTS_SELECTION' });
  assert.equal(s.requests.length, 1);
  const reply = await run(21.5);
  assert.equal(reply.applied, 1);
  assert.equal(reply.thermostats[0].target, 21.5);
  assert.equal(reply.thermostats[0].current, 20.8);
  assert.equal(reply.thermostats[0].state, 'heat');
  assert.equal(reply.thermostats[0].failed, false);
  const get = {
    method: 'GET',
    path: '/api/states/climate.office',
    payload: undefined,
  };
  assert.deepEqual(s.requests.slice(1), [
    get,
    {
      method: 'POST',
      path: '/api/services/climate/set_temperature',
      payload: { entity_id: 'climate.office', temperature: 21.5 },
    },
    get,
  ]);
  current = thermostat('office', 'cool', {
    temperature_unit: '°F',
    supported_features: 401,
    min_temp: 62,
    max_temp: 82,
    temperature: 74,
    current_temperature: 73,
    target_temp_step: 1,
  });
  const refreshed = await s.run({ op: 'refresh' });
  assert.equal(refreshed.thermostats[0].unit, '°F');
  assert.equal(refreshed.thermostats[0].adjustable, true);
});

test('missing units, off, auto, dual setpoints, invalid ranges and missing features are read-only', async (t) => {
  const rows = [
    thermostat('dual', 'heat_cool'),
    thermostat('off', 'off'),
    thermostat('auto', 'auto'),
    thermostat('unsupported', 'heat', { supported_features: 0 }),
    thermostat('range', 'heat', { supported_features: 3 }),
    thermostat('low', 'heat', { target_temp_low: 18 }),
    thermostat('no_unit', 'cool', { temperature_unit: undefined }),
    thermostat('bad_units', 'heat', { temperature_unit: '°K' }),
    thermostat('bad_range', 'heat', { min_temp: 32 }),
    thermostat('bad_step', 'heat', { target_temp_step: 0 }),
    thermostat('no_target', 'heat', { temperature: null }),
    thermostat('wrong_mode', 'heat', { hvac_modes: ['cool'] }),
    thermostat('hidden', 'unavailable', { friendly_name: token }),
  ];
  const s = await fixture(t, () => rows);
  const result = await s.inspect();
  assert.ok(!JSON.stringify(result).includes(token));
  assert.equal(result.thermostats.length, rows.length);
  for (const row of result.thermostats) {
    assert.equal(row.adjustable, false, row.name);
    await assert.rejects(s.run({ op: 'temperature', id: row.id, target: 20 }), {
      code: 'LIGHTS_SELECTION',
    });
  }
  assert.deepEqual(s.requests.map((r) => r.path), ['/api/states', '/api/config']);
});

test('a changed mode, scale, entity or manual setpoint blocks stale writes', async (t) => {
  let latest;
  const s = await fixture(t, ({ path }) =>
    path === '/api/states' ? [thermostat()] : latest,
  );
  await s.inspect();
  for (latest of [
    thermostat('other'),
    thermostat('office', 'cool'),
    thermostat('office', 'heat', { max_temp: 25 }),
    thermostat('office', 'heat', { target_temp_step: 1 }),
    thermostat('office', 'heat', { temperature_unit: '°F' }),
    thermostat('office', 'heat', { temperature: 22 }),
    thermostat('office', 'heat', { friendly_name: 'Different' }),
  ])
    await assert.rejects(
      s.run({ op: 'temperature', id: 'climate.office', target: 20 }),
      { code: 'LIGHTS_SELECTION' },
    );
  assert.ok(s.requests.every((row) => row.method === 'GET'));
});

test('temperature service response alone cannot confirm the actual setpoint', async (t) => {
  const s = await fixture(t, ({ path, method }) => {
    if (path === '/api/states') return [thermostat()];
    if (method === 'POST')
      return [thermostat('office', 'heat', { temperature: 22 })];
    return thermostat();
  });
  await s.inspect();
  const result = await s.run({
    op: 'temperature',
    id: 'climate.office',
    target: 22,
  });
  assert.equal(result.applied, 0);
  assert.equal(result.thermostats[0].failed, true);
  assert.equal(result.thermostats[0].target, 21);
  assert.equal(s.requests.filter((row) => row.method === 'POST').length, 1);
  assert.deepEqual(result.failedIds, []);
});

test('Home Assistant configured units cover a whole inventory and are rechecked around each set', async (t) => {
  const current = thermostat('den', 'heat', {
    temperature_unit: undefined,
    min_temp: 55,
    max_temp: 85,
    temperature: 68,
    current_temperature: 67,
    target_temp_step: 1,
  });
  let unit = '°F';
  const s = await fixture(t, ({ path, payload }) => {
    if (path === '/api/states')
      return [
        current,
        thermostat('other', 'heat', { temperature_unit: undefined }),
        thermostat('explicit'),
        thermostat('bad', 'heat', { temperature_unit: '°K' }),
      ];
    if (path === '/api/config')
      return { unit_system: { temperature: unit }, location_name: token };
    if (path === '/api/states/climate.den') return current;
    if (path === '/api/services/climate/set_temperature') {
      current.attributes.temperature = payload.temperature;
      return [];
    }
  });
  const initial = await s.inspect();
  assert.deepEqual(initial.thermostats.map((x) => x.unit), ['°F', '°F', '°C', '']);
  assert.equal(initial.thermostats[3].adjustable, false);
  assert.ok(!JSON.stringify(initial).includes(token));
  const set = () => s.run({ op: 'temperature', id: 'climate.den', target: 70 });
  assert.equal((await set()).applied, 1);
  assert.deepEqual(s.requests.map((r) => r.path), [
    '/api/states', '/api/config',
    '/api/states/climate.den', '/api/config',
    '/api/services/climate/set_temperature',
    '/api/states/climate.den', '/api/config',
  ]);
  unit = '°C';
  await assert.rejects(set(), { code: 'LIGHTS_SELECTION' });
  assert.equal(s.requests.filter((r) => r.method === 'POST').length, 1);
  const refreshed = await s.run({ op: 'refresh' });
  assert.equal(refreshed.thermostats[0].unit, '°C');
});

test('lost configured units prevent writes and unverified claims while keeping lights available', async (t) => {
  let deny = false;
  const current = thermostat('den', 'heat', { temperature_unit: undefined });
  const s = await fixture(t, ({ path, method, payload }, res) => {
    if (path === '/api/states') return [current, lamp('desk')];
    if (path === '/api/config') {
      if (!deny) return { unit_system: { temperature: '°C' } };
      res.writeHead(403);
      res.end();
      return;
    }
    if (method === 'POST') {
      current.attributes.temperature = payload.temperature;
      deny = true;
      return [];
    }
    return current;
  });
  await s.inspect();
  const set = () => s.run({ op: 'temperature', id: 'climate.den', target: 22 });
  deny = true;
  await assert.rejects(set(), { code: 'LIGHTS_SELECTION' });
  deny = false;
  const result = await set();
  assert.equal(result.applied, 0);
  assert.equal(result.thermostats[0].failed, true);
  assert.equal(result.thermostats[0].adjustable, false);
  assert.equal(s.requests.filter((r) => r.method === 'POST').length, 1);
  const refreshed = await s.run({ op: 'refresh' });
  assert.equal(refreshed.lights[0].id, 'light.desk');
  assert.equal(refreshed.thermostats[0].adjustable, false);
});
