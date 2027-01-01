const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const runtime = process.env.HOME_RUNTIME;
const { startHome } = require(join(runtime, 'home.cjs'));
async function session(t, options = {}) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'garden-'));
  let home,
    changes = 0;
  async function open() {
    home = await startHome(runtime, dir, {
      ...options,
      changed: () => changes++,
    });
    const url = new URL(home.url);
    const endpoint = url.origin + '/api/files';
    const headers = {
      Authorization: 'Bearer ' + url.hash.slice(1),
      'Content-Type': 'application/json',
    };
    const get = () => fetch(endpoint, { headers }).then((r) => r.json());
    const post = (data) =>
      fetch(endpoint, { headers, method: 'POST', body: JSON.stringify(data) });
    return {
      dir,
      home,
      url,
      endpoint,
      headers,
      get,
      post,
      changes: () => changes,
      restart: async (prepare) => {
        await home.close();
        if (prepare) {
          home = null;
          const db = await require(runtime).LocalGraphRuntime.open(
            join(dir, 'files.db'),
          );
          try {
            await prepare(db);
          } finally {
            await db.close();
          }
        }
        return open();
      },
    };
  }
  t.after(async () => {
    await home?.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return open();
}
test('a closed profile copy reopens named Gyro history and both kinds of originals offline', async (t) => {
  const base = fs.mkdtempSync(join(tmpdir(), 'home-recovery-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const working = join(base, 'working');
  const restored = join(base, 'restored');
  const source = join(base, 'generated');
  fs.mkdirSync(working);
  fs.mkdirSync(source);
  const originals = [
    ['short.txt', Buffer.from('A small packed original')],
    ['large.bin', Buffer.alloc(1024 * 1024 + 17, 37)],
  ];
  for (const [name, data] of originals)
    fs.writeFileSync(join(source, name), data);

  // Let the writer process exit entirely before copying the closed profile.
  async function write() {
    const [, runtime, dir, source] = process.argv;
    const { startHome } = require(
      require('node:path').join(runtime, 'home.cjs'),
    );
    const assert = require('node:assert/strict');
    const provider = 'lmstudio',
      model = 'fixture';
    const home = await startHome(runtime, dir, {
      access: () => 'drafts',
      localInference: {
        discoverModels: async () => [model],
        streamChat: async ({ onText }) => {
          onText('The garden.');
          return 'The garden.';
        },
      },
    });
    try {
      await home.chat({ op: 'models', provider });
      const connected = await home.chat({ op: 'connect', provider, model });
      assert.equal(connected.connected, true);
      const answer = await home.chat({
        op: 'send',
        provider,
        model,
        name: 'Restoration',
        prompt: 'Where?',
      });
      assert.ifError(answer.error);
      const start = await home.request({ op: 'read' });
      const id = start.rows[0].id;
      const review = await home.request({
        op: 'inspect',
        id,
        revision: start.revision,
        value: {
          folder: true,
          urls: [require('node:url').pathToFileURL(source).href],
        },
      });
      assert.ifError(review.error);
      const imported = await home.request({
        op: 'migrate',
        id,
        revision: review.revision,
      });
      assert.ifError(imported.error);
      assert.equal(imported.migration, null);
    } finally {
      await home.close();
    }
  }
  require('node:child_process').execFileSync(
    process.execPath,
    [
      '-e',
      '(' +
        write.toString() +
        ')().catch(e => { console.error(e); process.exitCode = 1 })',
      runtime,
      working,
      source,
    ],
    { timeout: 30000 },
  );
  fs.cpSync(working, restored, { recursive: true });
  for (const dir of [source, working]) fs.rmSync(dir, { recursive: true });
  const home = await startHome(runtime, restored, { access: () => 'drafts' });
  try {
    const history = await home.chat({ op: 'history' });
    assert.equal(history.topic.name, 'Restoration');
    assert.deepEqual(history.topic.turns, ['Where?', 'The garden.']);
    let files = await home.request({ op: 'read' });
    assert.equal(
      files.rows.filter((r) => r.file === 'original').length,
      originals.length,
    );
    for (const [name, bytes] of originals) {
      const row = files.rows.find((r) => r.title === name);
      const destination = join(base, name);
      const copy = await home.request({
        op: 'export',
        id: row.id,
        revision: files.revision,
        value: require('node:url').pathToFileURL(destination).href,
      });
      assert.ifError(copy.error);
      assert.deepEqual(fs.readFileSync(destination), bytes);
      files = await home.request({ op: 'read' });
    }
  } finally {
    await home.close();
  }
});

test('one empty profile, two transports, durable notes and stale-write protection', async (t) => {
  const { get, post, home, changes, restart, headers } = await session(t);
  const initial = await get();
  assert.equal(initial.items.length, 1);
  const parent = initial.items[0].id;
  const created = await home.request({
    op: 'create',
    revision: initial.revision,
    id: parent,
    value: { title: 'Lagoon', garden: true },
  });
  const fresh = await get();
  assert.equal(fresh.items[1].title, 'Lagoon');
  assert.equal(fresh.revision, created.revision);
  const request = {
    op: 'create',
    id: created.focus,
    garden: false,
    title: 'Night',
    text: 'Rain',
    revision: fresh.revision,
  };
  const [first, second] = await Promise.all([post(request), post(request)]);
  assert.deepEqual([first.status, second.status].sort(), [200, 409]);
  assert.equal(changes(), 1);
  const desktop = await home.request({ op: 'read' });
  const note = desktop.rows[2];
  assert.equal(note.description, 'Rain');
  assert.equal(note.parent, 1);
  const edit = await home.request({
    op: 'edit',
    id: note.id,
    value: 'Leaves',
    revision: desktop.revision,
  });
  assert.equal((await get()).items[2].text, 'Leaves');
  assert.equal(
    (
      await post({
        op: 'edit',
        id: note.id,
        text: 'Lost',
        revision: desktop.revision,
      })
    ).status,
    409,
  );
  assert.equal(
    (
      await post({
        op: 'edit',
        id: note.id,
        text: 'Mist',
        revision: edit.revision,
      })
    ).status,
    200,
  );
  assert.equal(
    (await home.request({ op: 'read' })).rows[2].description,
    'Mist',
  );
  const next = await restart();
  assert.equal((await next.get()).items[2].text, 'Mist');
  assert.equal((await fetch(next.endpoint, { headers })).status, 401);
});
test('only same-origin clients with a current grant can read or write', async (t) => {
  const { get, post, home, url, headers, endpoint } = await session(t);
  assert.equal(url.hostname, '127.0.0.1');
  const index = await fetch(url.origin);
  assert.ok(
    index.headers
      .get('content-security-policy')
      .includes("frame-ancestors 'none'"),
  );
  assert.equal((await index.text()).includes(url.hash.slice(1)), false);
  assert.equal((await fetch(endpoint)).status, 401);
  assert.equal(
    (
      await fetch(endpoint, {
        headers: { ...headers, Origin: 'https://example.com' },
      })
    ).status,
    403,
  );
  assert.equal((await fetch(url.origin + '/home.cjs')).status, 404);
  assert.equal(
    (
      await fetch(endpoint, {
        method: 'POST',
        headers,
        body: 'x'.repeat(82000),
      })
    ).status,
    413,
  );
  const initial = await get();
  for (const op of [
    'inspect',
    'migrate',
    'export',
    'gyro',
    'trash',
    'read',
    '__proto__',
  ])
    assert.equal(
      (
        await post({
          op,
          id: initial.items[0].id,
          text: '',
          revision: initial.revision,
        })
      ).status,
      400,
    );
  const sub = await home.request({
    op: 'create',
    id: initial.items[0].id,
    revision: initial.revision,
    value: { title: 'Sub', garden: true },
  });
  const child = await home.request({
    op: 'create',
    id: sub.focus,
    revision: sub.revision,
    value: { title: 'Secret', description: 'Private' },
  });
  const trash = await home.request({
    op: 'trash',
    id: sub.focus,
    revision: child.revision,
  });
  assert.equal(trash.error, undefined);
  assert.equal((await get()).items.length, 1);
  assert.equal(
    (
      await post({
        op: 'edit',
        id: child.focus,
        text: '',
        revision: trash.revision,
      })
    ).status,
    404,
  );
});

test('only the local Files editor can check a draft against its live Note or folder', async (t) => {
  const { home, post } = await session(t);
  const { ids } = await home.navigate({ v: 1, id: 1, op: 'hello' });
  const initial = await home.request({ op: 'read' });
  const create = await home.request({
    op: 'create',
    id: initial.rows[0].id,
    revision: initial.revision,
    value: { title: 'Source', garden: false, description: 'A private note' },
  });
  const note = create.rows.find((x) => x.title === 'Source').id;
  const check = (fields = {}) =>
    home.request({
      op: 'checkDraft',
      id: note,
      editing: true,
      revision: create.revision,
      windowed: true,
      ...fields,
    });
  assert.deepEqual(await check(), {
    revision: create.revision,
    draftAllowed: true,
  });
  assert.equal(
    (await check({ id: initial.rows[0].id, editing: false })).draftAllowed,
    true,
  );
  for (const bad of [
    { id: ids.apps, editing: false },
    { id: ids.settings },
    { id: 'missing' },
    { editing: false },
    { revision: initial.revision },
    { browser: true },
  ])
    assert.equal((await check(bad)).draftAllowed, false);
  assert.equal(
    (await post({ op: 'checkDraft', id: note, revision: create.revision }))
      .status,
    400,
  );
  const trashed = await home.request({
    op: 'trash',
    id: note,
    value: null,
    expectedParent: initial.rows[0].id,
    revision: create.revision,
  });
  assert.equal(trashed.error, undefined);
  assert.equal(
    (await check({ revision: trashed.revision })).draftAllowed,
    false,
  );
  // A writable destination and a fresh revision cannot substitute for
  // access to the original, even after a conflict during review.
  const denied = await home.request({
    op: 'create',
    windowed: true,
    id: initial.rows[0].id,
    revision: trashed.revision,
    draftSource: { id: note, editing: true },
    value: { title: 'Recovered copy', garden: false, description: 'Private' },
  });
  assert.match(denied.error, /Draft unavailable/);
  assert.equal(
    denied.rows.some((row) => row.title === 'Recovered copy'),
    false,
  );
});

test('only the personal owner can approve a check of the configured local service', async (t) => {
  const { url, headers } = await session(t);
  const endpoint = url.origin + '/api/visit-forwarder';
  const post = (body, changes = {}, suffix = '') =>
    fetch(endpoint + suffix, {
      method: 'POST', headers: { ...headers, ...changes }, body: JSON.stringify(body),
    });
  const read = { op: 'status' };
  const check = { op: 'check', approved: true };
  assert.equal((await post(check, { Authorization: 'Bearer viewer' })).status, 401);
  assert.equal((await post(check, { Origin: 'http://other.invalid' })).status, 403);
  assert.equal((await fetch(endpoint, { headers })).status, 405);
  assert.equal((await post(check, {}, '?approved=true')).status, 400);
  for (const body of [{ op: 'check' }, { op: 'check', approved: 1 },
    { op: 'check', approved: false }, { ...read, approved: true },
    { ...check, binary: process.execPath }, { ...check, address: 'http://other.invalid' },
    { ...check, room: 'someone' }, { op: 'start' }]) {
    assert.equal((await post(body)).status, 400);
  }
  assert.deepEqual(await (await post(read)).json(), { configured: false });
  assert.deepEqual(await (await post(check)).json(), { passed: false });
  const personal = await session(t, { forwarderBinary: process.execPath });
  // Only query status. Configuring an executable must never run it.
  const status = await fetch(personal.url.origin + '/api/visit-forwarder', {
    method: 'POST', headers: personal.headers, body: JSON.stringify(read),
  });
  assert.equal(status.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await status.json(), { configured: true });
});

test('a room check requires a private owner session and local configuration', async (t) => {
  const { url, headers } = await session(t);
  const endpoint = url.origin + '/api/visit-service';
  const post = (input, override = {}) => fetch(endpoint, {
    method: 'POST', headers: { ...headers, ...override }, body: JSON.stringify(input),
  });
  const read = { op: 'status' };
  assert.equal((await post(read, { Authorization: 'Bearer viewer' })).status, 401);
  assert.equal((await post(read, { Origin: 'http://other.invalid' })).status, 403);
  assert.equal((await fetch(endpoint, { headers })).status, 405);
  assert.deepEqual(await (await post(read)).json(), {});
  assert.equal((await post({ op: 'start', id: crypto.randomUUID(), approved: true, size: 3 })).status, 503);
  assert.doesNotMatch((await fetch(url.origin)).headers.get('content-security-policy'), /wss?:/);
});

test('only a personal owner can set up a room, forget it or reload with its exact address', async t => {
  const owner = await session(t);
  function client({ url, headers }) {
    return {
      post: (body, override = {}) => fetch(url.origin + '/api/visit-service', {
        method: 'POST', headers: { ...headers, ...override }, body: JSON.stringify(body),
      }),
      policy: async () => (await fetch(url.origin)).headers.get('content-security-policy'),
    };
  }
  const {post, policy} = client(owner);
  const url = 'wss://calls.example.org';
  const save = {op:'configure', approved:true, url, apiKey:'synthetic', secret:'x'.repeat(32)};
  assert.equal((await post(save, {Authorization:'Bearer viewer'})).status, 401);
  assert.equal((await post(save, {Origin:'https://other.invalid'})).status, 403);
  assert.doesNotMatch(await policy(), /wss?:/);
  assert.deepEqual(await (await post(save)).json(), {});
  const read = await post({op:'setup'});
  assert.equal(read.headers.get('cache-control'), 'no-store');
  const info = await read.json();
  assert.deepEqual(info, {managed:false,url,canHost:true,revision:info.revision});
  assert.ok((await policy()).endsWith("connect-src 'self' " + url));
  const second = { alternate:true };
  const other = 'wss://second.example.org';
  assert.equal((await post({...save,...second,url:other},{Authorization:'Bearer viewer'})).status,401);
  assert.equal((await post({...save,...second,url:other,approved:false})).status,400);
  assert.equal((await post({op:'configure',approved:true,url:other,...second})).status,200);
  const detail = await (await post({op:'setup',...second})).json();
  assert.deepEqual(detail,{managed:false,url:other,canHost:false,revision:detail.revision});
  assert.notEqual(detail.revision,info.revision);
  assert.ok((await policy()).endsWith("connect-src 'self' " + url + ' ' + other));
  assert.equal((await post({op:'forget',approved:true,...second,revision:info.revision})).status,409);
  assert.equal((await post({op:'forget',approved:true,...second,revision:detail.revision})).status,200);
  assert.deepEqual(await (await post({op:'setup'})).json(), info);
  assert.equal((await post({op:'forget', approved:true, revision:info.revision})).status, 200);
  assert.doesNotMatch(await policy(), /wss?:/);
  assert.equal((await post(save)).status, 200);
  const next = client(await owner.restart());
  assert.deepEqual(await (await next.post({op:'setup'})).json(), {managed:false});
  assert.doesNotMatch(await next.policy(), /wss?:/);
});

test('the shared TV session cannot inherit private Visit or mint a display link', async (t) => {
  if (process.platform === 'win32') return t.skip('Linux TV profile');
  const root = fs.mkdtempSync(join(tmpdir(), 'tv-visit-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = join(root, '.local', 'share', 'Crux Garden Home', 'Home-v1');
  fs.mkdirSync(dir, { recursive: true });
  const offers = [];
  const home = await startHome(runtime, dir, { tvHome: root, offerDisplay: p => offers.push(p) });
  t.after(() => home.close());
  const url = new URL(home.url);
  const headers = {
    Authorization: 'Bearer ' + url.hash.slice(1),
    'Content-Type': 'application/json',
  };
  // Establish that the shell credential actually works on this profile.
  assert.equal((await fetch(url.origin + '/api/files', { headers })).status, 200);
  for (const [path, input] of [
    ['/api/visit-contacts', { op: 'list' }],
    ['/api/visit-forwarder', { op: 'status' }],
    ['/api/visit-service', { op: 'status' }],
    ['/api/visit-service', { op: 'setup' }],
    ['/api/visit-service', { op: 'configure', approved: true, url: 'wss://calls.example.org' }],
    ['/api/visit-service', { op: 'forget', approved: true }],
    ['/api/visit-service', { op: 'start', approved: true }],
    ['/api/visit-forwarder', { op: 'check', approved: true }],
    ['/api/visit-contacts', { op: 'tvLink', action:'hosts' }],
    ['/api/visit-contacts', { op: 'tvVisit', waitId:'d'.repeat(32), id:'e'.repeat(32) }],
    ['/api/visit-contacts', { op: 'tvRequest', action:'start', id:'d'.repeat(32) }],
    ['/api/visit-contacts', { op: 'ring', action: 'ask', id: 'a'.repeat(32) }],
    ['/api/visit-contacts', { op: 'display', action: 'link', waitId: 'b'.repeat(32) }],
    ['/api/visit-contacts', { op: 'display', action: 'home', waitId: 'b'.repeat(32) }],
    ['/api/visit-contacts', { op: 'callRequest', action: 'start', id: 'c'.repeat(32) }],
    ['/api/visit-contacts', { op: 'callDisplay', action: 'start', id: 'c'.repeat(32), muted: false, video: true }],
    ['/api/visits', { op: 'list' }],
    ['/api/visit-file', { op: 'offer' }],
  ]) {
    const res = await fetch(url.origin + path, {
      method: 'POST', headers, body: JSON.stringify(input),
    });
    assert.equal(res.status, 403, path);
  }
  for (const path of ['/visit-display', '/display.js', '/visit-control/claim'])
    assert.equal((await fetch(url.origin + path, { headers })).status, 404, path);
  assert.deepEqual(offers, []);
  assert.equal(fs.existsSync(join(dir, 'visit-contacts')), false);
});

for (const name of ['files.version', '.crux-home-profile']) {
  test('first TV setup retries after a short write to ' + name, async (t) => {
    if (process.platform === 'win32') return t.skip('Linux TV profile');
    const root = fs.mkdtempSync(join(tmpdir(), 'tv-first-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const dir = join(root, '.local', 'share', 'Crux Garden Home', 'Home-v1');
    const pin = join(root, '.crux-home-profile');
    const marker = name === 'files.version' ? join(dir, name) : pin;
    fs.mkdirSync(dir, { recursive: true });
    const open = () => startHome(runtime, dir, { tvHome: root });
    const write = fs.writeFileSync;
    let attempted;
    const fault = t.mock.method(fs, 'writeFileSync', (file, data, options) => {
      if (typeof file !== 'string' || !file.startsWith(marker))
        return write(file, data, options);
      attempted = data;
      write(file, data.slice(0, 3), options);
      throw Object.assign(Error('No space'), { code: 'ENOSPC' });
    });
    await assert.rejects(open(), { code: 'ENOSPC' });
    fault.mock.restore();
    assert.equal(fs.existsSync(marker), false);
    const home = await open();
    await home.close();
    if (marker === pin) assert.equal(home.profile, attempted);
    assert.equal(fs.readFileSync(pin, 'utf8'), home.profile);
    const cold = await open();
    await cold.close();
    assert.equal(cold.profile, home.profile);
  });
}

test('first TV setup resumes after process exit during each publication', async (t) => {
  if (process.platform === 'win32') return t.skip('Linux TV profile');
  const { spawnSync } = require('node:child_process');
  const root = fs.mkdtempSync(join(tmpdir(), 'tv-power-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = join(root, '.local', 'share', 'Crux Garden Home', 'Home-v1');
  const pin = join(root, '.crux-home-profile');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(join(dir, 'owner.lock'), 'fixture');
  const steps = [join(dir, 'files.version'), join(dir, 'files.db'), pin];
  for (const target of steps) {
    const child = spawnSync(
      process.execPath,
      [
        '-e',
        `const [runtime, root, dir, stop] = process.argv.slice(1);
        const fs = require('node:fs');
        const link = fs.linkSync;
        fs.linkSync = (from, to) => {
          link(from, to);
          if (to === stop) process.exit(79);
        };
        require(require('node:path').join(runtime, 'home.cjs'))
          .startHome(runtime, dir, { tvHome: root })
          .then(() => process.exit(1));`,
        runtime, root, dir, target,
      ],
      { encoding: 'utf8', timeout: 15000 },
    );
    assert.ifError(child.error);
    assert.equal(child.status, 79, child.stderr);
    assert.equal(fs.statSync(target).nlink, 2);
  }
  const identity = fs.readFileSync(pin, 'utf8');
  const home = await startHome(runtime, dir, { tvHome: root });
  await home.close();
  assert.equal(home.profile, identity);
  for (const file of steps) assert.equal(fs.statSync(file).nlink, 1);
});

test('first TV setup retries a failed pin directory flush before accepting the library', async (t) => {
  if (process.platform === 'win32') return t.skip('Linux TV profile');
  const root = fs.mkdtempSync(join(tmpdir(), 'tv-flush-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = join(root, '.local', 'share', 'Crux Garden Home', 'Home-v1');
  fs.mkdirSync(dir, { recursive: true });
  const open = () => startHome(runtime, dir, { tvHome: root });
  const sync = fs.fsyncSync;
  const target = fs.statSync(root);
  const fault = t.mock.method(fs, 'fsyncSync', (fd) => {
    const info = fs.fstatSync(fd);
    if (info.dev === target.dev && info.ino === target.ino)
      throw Error('Directory sync failed');
    sync(fd);
  });
  await assert.rejects(open(), /Directory sync failed/);
  const identity = fs.readFileSync(join(root, '.crux-home-profile'), 'utf8');
  await assert.rejects(open(), /Directory sync failed/);
  fault.mock.restore();
  const home = await open();
  await home.close();
  assert.equal(home.profile, identity);
});

test('the TV refuses a missing or substituted library across complete owner exits', async (t) => {
  if (process.platform === 'win32') return t.skip('Linux TV profile');
  const { spawnSync } = require('node:child_process');
  const root = fs.mkdtempSync(join(tmpdir(), 'tv-restart-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const directory = join(root, '.local', 'share', 'Crux Garden Home', 'Home-v1');
  const saved = join(root, 'saved');
  const pin = join(root, '.crux-home-profile');
  function boot(expected, folder = directory) {
    // Qt creates the directory and takes its lock before the owner starts.
    fs.mkdirSync(folder, { recursive: true });
    const env = { ...process.env, CRUX_OS_SESSION: '1', HOME: root };
    delete env.CRUX_HOME_EXPECTED_PROFILE;
    if (expected) env.CRUX_HOME_EXPECTED_PROFILE = expected;
    const child = spawnSync(
      process.execPath,
      [join(runtime, 'home.cjs'), folder, 'off', 'home', 'device:'],
      {
        env,
        encoding: 'utf8',
        timeout: 15000,
        input: '{"navigation":{"v":1,"id":1,"op":"hello"}}\n{"op":"read"}\n',
      },
    );
    assert.ifError(child.error);
    if (child.status !== 0) {
      assert.equal(child.status, 1);
      assert.equal(child.stdout.length, 0);
      return null;
    }
    const packets = child.stdout.trim().split('\n').map(JSON.parse);
    assert.ok(packets.some((p) => p.navigation?.event === 'ready'));
    return { identity: packets[0].profile, rows: packets.find((p) => p.rows).rows };
  }
  // Simulate an upgrade from an image with no persistent identity yet.
  fs.mkdirSync(directory, { recursive: true });
  const first = await startHome(runtime, directory);
  let note;
  try {
    const initial = await first.request({ op: 'read' });
    const result = await first.request({
      op: 'create',
      revision: initial.revision,
      id: initial.rows[0].id,
      value: { title: 'Still here', garden: false, description: 'Offline' },
    });
    assert.ifError(result.error);
    note = result.focus;
  } finally {
    await first.close();
  }
  assert.equal(boot().identity, first.profile);
  fs.renameSync(directory, saved);
  assert.equal(boot(), null);
  assert.deepEqual(fs.readdirSync(directory), []);
  const different = await startHome(runtime, directory);
  await different.close();
  assert.notEqual(different.profile, first.profile);
  assert.equal(boot(), null);
  assert.equal(boot(different.profile), null);
  fs.renameSync(directory, join(root, 'other'));
  fs.renameSync(saved, directory);
  assert.equal(fs.readFileSync(pin, 'utf8'), first.profile);
  assert.equal(fs.statSync(pin).mode & 0o777, 0o600);
  assert.equal(boot().rows.find((row) => row.id === note).description, 'Offline');
  assert.equal(boot(undefined, join(root, 'wrong')), null);
  fs.chmodSync(pin, 0o644);
  assert.equal(boot(), null);
  fs.chmodSync(pin, 0o600);
  fs.writeFileSync(pin, '');
  assert.equal(boot(), null);
  assert.equal(fs.statSync(pin).size, 0);
  fs.writeFileSync(pin, first.profile);
  fs.linkSync(pin, join(root, 'copy'));
  assert.equal(boot(), null);
  fs.unlinkSync(pin);
  fs.symlinkSync(join(root, 'copy'), pin);
  assert.equal(boot(), null);
  fs.unlinkSync(pin);
  fs.renameSync(directory, join(root, 'parked'));
  const fresh = boot();
  assert.notEqual(fresh.identity, first.profile);
  assert.equal(fs.readFileSync(pin, 'utf8'), fresh.identity);
});

test('a browser save wakes the Qt pipe with no schedule data or duplicate wake', { timeout: 20000 }, async (t) => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'home-calendar-pipe-'));
  const child = require('node:child_process').spawn(
    process.execPath, [join(runtime, 'home.cjs'), dir, 'off', 'home'],
    { stdio: ['pipe', 'pipe', 'ignore'] },
  );
  const closed = require('node:events').once(child, 'close');
  t.after(async () => {
    child.stdin.end();
    await closed;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const lines = require('node:readline')
    .createInterface({ input: child.stdout })
    [Symbol.asyncIterator]();
  const next = async () => {
    const line = await lines.next();
    assert.ok(!line.done);
    return JSON.parse(line.value);
  };
  const url = new URL((await next()).web);
  const add = async () => {
    const response = await fetch(url.origin + '/api/agenda', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + url.hash.slice(1),
        'Content-Type': 'application/json',
        Origin: url.origin,
      },
      body: JSON.stringify({ op: 'timer', seconds: 60, nonce: '900-1' }),
    });
    assert.equal(response.status, 200);
    return (await response.json()).items[0];
  };
  const timer = await add();
  assert.deepEqual(await next(), { calendarChanged: true });
  assert.deepEqual(await add(), timer);
  const navigation = {
    v: 1, id: 'household-1', op: 'household', area: 'agenda', value: { op: 'tick' },
  };
  child.stdin.write(JSON.stringify({ navigation }) + '\n');
  const reply = await next();
  assert.equal(reply.navigation?.id, navigation.id);
  assert.deepEqual(reply.navigation.result.timers, [
    { id: timer.id, at: timer.at, due: false },
  ]);
  // The bundled owner must hand Qt only timestamps, including repeats
  // after the first one. No client needs to run while Home is closed.
  const start = new Date(Date.now() + 86400000);
  start.setHours(12, 0, 0, 0);
  navigation.id = 'household-2';
  navigation.value = {
    op: 'add', kind: 'reminder', title: 'Private', at: start.getTime(), repeat: 'weekly',
  };
  child.stdin.write(JSON.stringify({ navigation }) + '\n');
  assert.equal((await next()).navigation?.id, navigation.id);
  child.stdin.end('{"op":"quitAlerts"}\n');
  const weekly = Array.from({ length: 31 }, (_, i) => {
    const date = new Date(start);
    return date.setDate(start.getDate() + 7 * i) / 1000;
  });
  assert.deepEqual(await next(), { quitAlerts: [Math.ceil(timer.at / 1000), ...weekly] });
});

test('the Qt pipe refuses a changed profile before reporting any browser URL or accepting a command', async (t) => {
  const { spawnSync } = require('node:child_process');
  const root = fs.mkdtempSync(join(tmpdir(), 'home-retry-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const pipe = (folder, pin) => {
    const dir = join(root, folder);
    fs.mkdirSync(dir, { recursive: true });
    const env = { ...process.env };
    delete env.CRUX_HOME_EXPECTED_PROFILE;
    if (pin !== undefined) env.CRUX_HOME_EXPECTED_PROFILE = pin;
    const result = spawnSync(
      process.execPath,
      [join(runtime, 'home.cjs'), dir, 'off', 'home'],
      {
        env,
        encoding: 'utf8',
        timeout: 15000,
        input: '{"navigation":{"v":1,"id":1,"op":"hello"}}\n{"op":"read"}\n',
      },
    );
    assert.ifError(result.error);
    if (result.status !== 0) {
      assert.equal(result.status, 1);
      assert.equal(result.stdout.length, 0);
      return null;
    }
    const packets = result.stdout.trim().split('\n').map(JSON.parse);
    assert.ok(packets[0].web);
    assert.ok(packets.some((x) => x.navigation?.event === 'ready'));
    assert.ok(packets.some((x) => x.revision));
    return packets[0].profile;
  };
  const pin = pipe('original');
  assert.match(pin, /^[0-9a-f]{64}$/);
  assert.equal(pipe('original', pin), pin);
  const second = pipe('different');
  assert.notEqual(second, pin);
  assert.equal(pipe('different', pin), null);
  assert.equal(pipe('different', second), second);
  assert.equal(pipe('absent', pin), null);
  assert.deepEqual(fs.readdirSync(join(root, 'absent')), []);
  // Reject each change independently, even if the other IDs still match.
  for (const [folder, expected] of [
    ['original', pin],
    ['different', second],
  ]) {
    const db = await require(runtime).LocalGraphRuntime.open(
      join(root, folder, 'files.db'),
    );
    try {
      const replacement = require('node:crypto').randomUUID();
      if (folder === 'original') {
        const plan = (await db.listSettings()).find(
          (x) => x.key === 'home:destinations:1',
        );
        const catalog = JSON.parse(plan.value);
        catalog.ids.apps = replacement;
        await db.putSetting(plan.key, JSON.stringify(catalog));
      } else {
        await db.putSetting('cruxgarden:local:authorId', replacement);
      }
    } finally {
      await db.close();
    }
    assert.equal(pipe(folder, expected), null);
  }
});

test('desktop navigation follows browser edits and shares the Files undo stack', async (t) => {
  const { home, get, post } = await session(t);
  let serial = 0;
  const send = (op, fields = {}) =>
    home.navigate({ v: 1, id: ++serial, op, ...fields });
  const open = async (fields) => (await send('open', fields)).result;
  const {
    shortcuts: [homeId, root],
  } = await send('hello');
  const initial = await open({ gardenId: root });
  assert.equal(initial.garden.id, root);
  assert.deepEqual(initial.items, []);
  const {
    result: { id: gardenId },
  } = await send('create', {
    gardenId: root,
    revision: initial.revision,
    title: 'Weather',
  });
  assert.ok(gardenId);
  const garden = await open({ gardenId });
  assert.deepEqual(
    garden.chain.map((x) => x.id),
    [homeId, root, gardenId],
  );
  assert.equal(
    (
      await send('create', {
        gardenId: root,
        revision: initial.revision,
        title: 'Stale',
      })
    ).result.id,
    undefined,
  );
  for (let i = 0; i < 5; i++) {
    const response = await post({
      op: 'create',
      id: gardenId,
      garden: false,
      title: 'Rain ' + i,
      text: 'Blue',
      revision: (await get()).revision,
    });
    assert.ok(response.ok);
  }
  const first = await open({ gardenId });
  assert.equal(first.items.length, 4);
  const last = await open({ gardenId, after: first.next });
  assert.equal(last.items.length, 1);
  assert.equal(last.next, null);
  const cruxId = last.items[0].id;
  const detail = await open({ gardenId, cruxId });
  assert.equal(detail.cruxId, cruxId);
  assert.equal(detail.teaser, 'Blue');
  const moved = await home.request({
    op: 'move',
    id: cruxId,
    value: root,
    expectedParent: gardenId,
    revision: detail.revision,
  });
  assert.equal((await open({ gardenId, cruxId })).garden.id, root);
  const trash = await home.request({
    op: 'trash',
    id: gardenId,
    value: true,
    revision: moved.revision,
  });
  assert.equal((await open({ gardenId })).status, 'unavailable');
  assert.equal(
    (await open({ cruxId: first.items[0].id })).status,
    'unavailable',
  );
  await home.request({ op: 'undo', revision: trash.revision });
  assert.equal((await open({ gardenId })).status, 'ready');
});

test('Home offers local games and Jellyfin on TV and desktop with GOG codes only on TV', async (t) => {
  const encode = require('./signin-qr.cjs');
  for (const device of [false, true]) {
    const { home } = await session(t, { device });
    const catalog = await home.navigate({ v: 1, id: 1, op: 'hello' });
    assert.deepEqual(catalog.companions, {
      games: ['gog', 'gogLibrary', 'heroic', 'steam', 'retroarch'],
      films: ['jellyfin'],
      music: ['jellyfin'],
      ...(!device && { books: ['kiwix'] }),
    });
    if (device) {
      assert.deepEqual(catalog.gameCodes, {
        gog: encode('https://www.gog.com/en/'),
        gogLibrary: encode('https://www.gog.com/account'),
      });
    } else {
      assert.equal(catalog.gameCodes, undefined);
    }
  }
});

test('Home is a Garden with durable destinations, Gates, Grafts and marked Growth', async (t) => {
  const { home, get, restart } = await session(t);
  let id = 0;
  const send = (op, args = {}, owner = home) =>
    owner.navigate({ v: 1, id: ++id, op, ...args });
  const hello = await send('hello');
  const [root, library, apps] = hello.shortcuts;
  const files = hello.ids.files;
  assert.ok(files && files !== library);
  const alias = async (gardenId) =>
    (await send('map', {
      revision: (await get()).revision,
      address: { cruxId: files, gardenId },
    })).result.resolved;
  assert.equal(await alias(apps), library);
  assert.equal(await alias(root), null);
  assert.ok(!hello.apps.some((x) => x.id === files || x.role === 'files'));
  assert.ok(hello.apps.some((x) => x.role === 'migrate'));
  assert.equal(hello.places.files, undefined);
  assert.equal(hello.places.home.id, hello.ids.home);
  assert.deepEqual(
    Object.keys(hello.places).sort(),
    Object.keys(hello.ids).filter((key) => key !== 'files').sort(),
  );
  for (const [role, place] of Object.entries(hello.places)) {
    assert.equal(place.id, hello.ids[role]);
    if (role === 'home') continue;
    assert.equal(
      place.parentId,
      hello.apps.some((x) => x.id === place.id) ? apps : hello.ids.home,
    );
    assert.ok(place.title);
  }
  const page = async (gardenId) => (await send('open', { gardenId })).result;
  const catalog = await page(apps);
  assert.equal(catalog.chain[0].id, root);
  assert.ok(!catalog.items.some((x) => x.id === files));
  assert.equal((await send('open', { cruxId: files })).result.garden.id, apps);
  const state = await get();
  assert.deepEqual(
    state.items.map((r) => r.id),
    [library],
  );
  const note = await home.request({
    op: 'create',
    id: library,
    revision: state.revision,
    value: { title: 'Apps', description: 'One' },
  });
  const cruxId = note.focus;
  assert.equal((await send('open', { cruxId })).result.role, undefined);
  const {
    result: { snapshotId },
  } = await send('mark', { cruxId, title: 'First', revision: note.revision });
  assert.ok(snapshotId);
  const {
    result: { nodes, edges },
  } = await send('map');
  assert.ok(nodes.find((n) => n.id === snapshotId && n.version));
  assert.ok(
    edges.find(
      (e) => e.src === cruxId && e.dst === snapshotId && e.type === 'growth',
    ),
  );
  assert.ok(!nodes.some((n) => n.id === files));
  assert.ok(!edges.some((e) => e.src === files || e.dst === files));
  for (const [role, title, parent] of [
    ['mood', 'Mood', root],
    ['visit', 'Connect', apps],
    ['migrate', 'Migrate', apps],
  ]) {
    const managed = nodes.find((n) => n.id === hello.ids[role]);
    assert.equal(managed.title, title);
    assert.equal(managed.modifiable, false);
    assert.ok(edges.some((e) => e.src === parent && e.dst === managed.id && e.placement));
    assert.equal((await send('open', { cruxId: managed.id })).result.role, role);
  }
  assert.equal(nodes.filter((n) => n.id === library).length, 1);
  assert.ok(
    edges.find((e) => e.src === library && e.dst === cruxId && e.placement),
  );
  const again = await restart();
  assert.deepEqual(await send('hello', {}, again.home), hello);
  const revision = (await again.get()).revision;
  const address = { gardenId: library, cruxId, gateId: library, growthId: snapshotId };
  assert.equal((await send('map', { address, revision }, again.home)).result.resolved, snapshotId);
  for (const invalid of [
    { ...address, cruxId: apps },
    { ...address, growthId: cruxId },
    { ...address, graftId: snapshotId },
    { gardenId: library, cruxId: snapshotId },
  ])
    assert.equal((await send('map', { address: invalid, revision }, again.home)).result.resolved, null);
  assert.equal(
    (await send('version', { cruxId, snapshotId, revision }, again.home)).result
      .text,
    'One',
  );
  const preview = async () =>
    (await send('atlasPreview', { cruxId: snapshotId, revision }, again.home))
      .result;
  assert.equal((await preview()).detail.text, 'One');
  assert.equal(
    (
      await send(
        'version',
        { cruxId: library, snapshotId, revision },
        again.home,
      )
    ).result.status,
    'unavailable',
  );
  // Losing the live Growth link invalidates even a cached version node.
  const proto = require(process.env.HOME_RUNTIME).LocalGraphRuntime.prototype;
  const read = proto.readFileContent;
  t.mock.method(proto, 'readFileContent', async function (...args) {
    const saved = await read.apply(this, args);
    await this.run(
      "UPDATE dimensions SET deleted=updated WHERE target_id=? AND type='growth'",
      [snapshotId],
    );
    return saved;
  });
  assert.equal((await preview()).status, 'unavailable');
});

test('native and web writes respect installation-owned Crux identities', async (t) => {
  const { home, get, post } = await session(t);
  const { ids } = await home.navigate({ id: 1, v: 1, op: 'hello' });
  let id = 2;
  for (const role of ['home', 'apps', 'files', 'settings', 'gyro', 'library']) {
    const target = ids[role];
    const { result: page } = await home.navigate({
      id: id++,
      v: 1,
      op: 'open',
      cruxId: target,
    });
    assert.equal(page.role, role);
    assert.equal(page.modifiable, false);
    assert.equal(page.canCreate, role === 'library');
    for (const op of ['trash', 'rename', 'move', 'duplicate', 'grow']) {
      const reply = await home.request({
        op,
        id: target,
        revision: (await get()).revision,
        value: 'Updated',
        modifiable: true,
      });
      assert.ok(reply.error, role + ' ' + op);
    }
    if (role === 'library') continue;
    const revision = (await get()).revision;
    assert.equal(
      (
        await post({
          op: 'create',
          id: target,
          title: 'Bad',
          garden: true,
          text: '',
          revision,
        })
      ).status,
      404,
    );
    assert.equal(
      (
        await home.navigate({
          id: id++,
          v: 1,
          op: 'create',
          gardenId: target,
          title: 'Bad',
          revision,
        })
      ).result.status,
      'unavailable',
    );
  }
  assert.equal((await get()).items.length, 1);
});

test('Atlas named collections keep visible references across changes and never own the file', async (t) => {
  let profile = await session(t),
    serial = 0;
  const first = await profile.get();
  let revision = first.revision;
  const send = async (collection, cruxId, extra = {}) =>
    (
      await profile.home.navigate({
        v: 1,
        id: ++serial,
        op: 'atlasSaved',
        revision,
        collection,
        cruxId,
        ...extra,
      })
    ).result;
  const write = async (op, id, title) => {
    const r = await profile.home.request({
      op,
      id,
      revision,
      value: title ? { title } : undefined,
    });
    assert.ifError(r.error);
    revision = r.revision;
    return r.focus;
  };
  const denied = { status: 'unavailable' };
  assert.deepEqual((await send({})).items, []);
  for (const invalid of [
    null,
    [],
    { action: 'create', title: ' ' },
    { id: 'unknown' },
    { action: 'drop' },
    { sort: 'title DESC' },
    { sort: ['added'] },
    { action: 'add' },
  ])
    assert.deepEqual(await send(invalid), denied);
  const make = async (title) =>
    (await send({ action: 'create', title })).collection.id;
  const id = await make(' Vacation ');
  const other = await make('Print');
  assert.equal(
    (await send({ action: 'create', title: 'VACATION' })).conflict,
    true,
  );
  assert.equal(
    (await send({ id, action: 'rename', title: 'print' })).conflict,
    true,
  );
  assert.equal(
    (await send({ id, action: 'rename', title: 'Vacation 1986' })).collection
      .title,
    'Vacation 1986',
  );
  const ids = [];
  for (let i = 0; i < 27; i++)
    ids.push(await write('create', first.items[0].id, 'Photo ' + i));
  const add = { id, action: 'add' };
  assert.deepEqual(
    await send(add, ids[0], { revision: first.revision }),
    denied,
  );
  assert.deepEqual(await send(add, ids[0], { saved: true }), denied);
  assert.deepEqual(await send(add, 'invisible'), denied);
  for (const invalid of [
    [],
    [ids[0], 'hidden'],
    [ids[0], null],
    Array(129).fill(ids[0]),
  ])
    assert.deepEqual(await send({ ...add, ids: invalid }), denied);
  assert.equal((await send({ id })).total, 0);
  assert.equal((await send({ ...add, ids })).total, 27);
  for (const crux of ids) assert.equal((await send(add, crux)).current, true);
  const target = ids[24];
  assert.equal((await send(add, target)).total, 27);
  await send({ id: other, action: 'add' }, target);
  await send(undefined, target, { saved: true });
  assert.equal((await send({ id })).items.length, 24);
  assert.equal((await send({ id, anchors: [target] })).start, 24);
  const recent = await send({ id, sort: 'newest', anchors: [ids[0]] });
  assert.equal(recent.start, 24);
  assert.deepEqual(
    recent.items.map((item) => item.id),
    ids.slice(0, 3).reverse(),
  );
  const nameOrder = await send({ id, sort: 'name', anchors: [ids[9]] });
  assert.equal(nameOrder.start, 24);
  assert.equal(nameOrder.items.at(-1).id, ids[9]);
  const filtered = await send({
    id,
    sort: 'name',
    query: 'photo 1',
    anchors: [ids[9], ids[1]],
  });
  assert.equal(filtered.total, 11);
  assert.equal(filtered.items[0].id, ids[1]);
  assert.equal((await send({ id })).items[0].id, ids[0]);
  await write('rename', target, 'Beach');
  await write('create', first.items[0].id, 'Photo 24');
  profile = await profile.restart();
  revision = (await profile.get()).revision;
  const page = await send({ id, query: 'beach' }, target);
  assert.equal(page.total, 1);
  assert.equal(page.items[0].id, target);
  assert.equal(page.items[0].title, 'Beach');
  assert.equal((await send({ id, query: 'Photo 24' })).total, 0);
  await write('trash', ids[0]);
  const shifted = await send({ id, anchors: [ids[0], target] }, target, {
    offset: 24,
  });
  assert.equal(shifted.total, 26);
  assert.equal(shifted.start, 0);
  assert.equal(shifted.items[23].id, target);
  const sorted = await send(
    { id, sort: 'name', anchors: [ids[0], target] },
    target,
    { offset: 24 },
  );
  assert.equal(sorted.total, 26);
  assert.equal(sorted.start, 0);
  assert.equal(sorted.items[0].id, target);
  assert.ok(!sorted.items.some((r) => r.id === ids[0]));
  const remove = { id, action: 'remove' };
  assert.equal((await send(remove, target)).current, false);
  assert.equal((await send(remove, target)).total, 25);
  assert.equal((await send(add, target)).total, 26);
  assert.equal((await send({ id, action: 'delete' })).total, 1);
  assert.deepEqual(await send({ id }), denied);
  assert.deepEqual(await send(add, target), denied);
  assert.equal((await send({ id: other }, target)).current, true);
  assert.equal((await send(undefined, target)).current, true);
  assert.equal((await profile.get()).revision, revision);
  assert.notEqual(await make('Vacation 1986'), id);
  profile = await session(t);
  revision = (await profile.get()).revision;
  assert.deepEqual(await send({ id: other }), denied);
  assert.equal((await send({})).total, 0);
});

test('Atlas saves local identities and rechecks titles, membership and scope on every read', async (t) => {
  let profile = await session(t);
  let serial = 0;
  async function send(op, fields = {}) {
    return profile.home.navigate({ v: 1, id: ++serial, op, ...fields });
  }
  const { ids } = await send('hello');
  const initial = await profile.get();
  const parent = initial.items[0].id;
  let revision = initial.revision;
  async function write(op, id, title) {
    const r = await profile.home.request({
      op,
      id,
      revision,
      value: title ? { title } : undefined,
    });
    assert.ifError(r.error);
    revision = r.revision;
    return r.focus;
  }
  async function saved(fields = {}) {
    return (await send('atlasSaved', { revision, ...fields })).result;
  }
  const denied = { status: 'unavailable' };
  const original = await write('create', parent, 'First');
  const pin = { cruxId: original, saved: true };
  assert.deepEqual((await saved()).items, []);
  assert.deepEqual(await saved({ saved: true }), denied);
  assert.deepEqual(await saved({ ...pin, saved: 'false' }), denied);
  assert.deepEqual(await saved({ ...pin, revision: initial.revision }), denied);
  assert.deepEqual(await saved({ ...pin, cruxId: '#trip' }), denied);
  assert.equal((await saved(pin)).current, true);
  assert.equal((await saved(pin)).total, 1);
  assert.equal((await saved({ cruxId: ids.apps, saved: true })).total, 2);
  assert.equal((await profile.get()).revision, revision);
  await write('rename', original, 'Renamed');
  const other = await write('create', parent, 'First');
  profile = await profile.restart();
  revision = (await profile.get()).revision;
  const page = await saved({ cruxId: original });
  assert.equal(page.current, true);
  assert.deepEqual(
    page.items.map((r) => r.id),
    [ids.apps, original],
  );
  assert.equal(page.items[1].title, 'Renamed');
  assert.equal((await saved({ cruxId: other })).current, false);
  await write('trash', original);
  assert.deepEqual(await saved(pin), denied);
  assert.deepEqual(await saved({ cruxId: original }), denied);
  const remaining = await saved();
  assert.equal(remaining.total, 1);
  assert.deepEqual(
    remaining.items.map((r) => r.id),
    [ids.apps],
  );
  assert.ok(!JSON.stringify(remaining).includes('Renamed'));
  assert.equal((await saved({ cruxId: ids.apps, saved: false })).total, 0);
  assert.equal((await saved({ cruxId: ids.apps, saved: false })).total, 0);
  assert.equal(
    (await send('open', { gardenId: ids.apps })).result.status,
    'ready',
  );
  profile = await session(t);
  revision = (await profile.get()).revision;
  assert.deepEqual(await saved(pin), denied);
  assert.equal((await saved()).total, 0);
});

test('Atlas saved pages count only reachable references and stay bounded', async (t) => {
  const profile = await session(t);
  const { home } = profile;
  const initial = await profile.get();
  let revision = initial.revision;
  const create = async (id, title, garden = false) => {
    const row = await home.request({
      op: 'create',
      id,
      revision,
      value: { title, garden },
    });
    assert.ifError(row.error);
    revision = row.revision;
    return row.focus;
  };
  const folder = await create(initial.items[0].id, 'Private', true);
  const ids = [];
  for (let i = 0; i < 26; i++) ids.push(await create(folder, 'Note ' + i));
  let serial = 0;
  const saved = async (args = {}) =>
    (
      await home.navigate({
        v: 1,
        id: ++serial,
        op: 'atlasSaved',
        revision,
        ...args,
      })
    ).result;
  await Promise.all(ids.map((cruxId) => saved({ cruxId, saved: true })));
  const first = await saved();
  assert.equal(first.total, 26);
  assert.equal(first.items.length, 24);
  assert.ok(first.items.every((entry) => entry.location === 'Private'));
  const last = await saved({ offset: 24 });
  assert.equal(last.start, 24);
  assert.deepEqual(
    last.items.map((r) => r.id),
    [ids[1], ids[0]],
  );
  const removed = await home.request({ op: 'trash', id: folder, revision });
  assert.ifError(removed.error);
  revision = removed.revision;
  assert.deepEqual(await saved({ offset: 24 }), {
    revision,
    current: false,
    total: 0,
    start: 0,
    items: [],
  });
});

// A reference can outlive a placement. Only the current Home's relationships
// may resolve it, even if both endpoint identities still exist locally.
for (const kind of ['membership', 'growth']) {
  test(
    'Home ignores a foreign ' + kind + ' relationship on reopen',
    async (t) => {
      const dir = fs.mkdtempSync(join(tmpdir(), 'home-edge-'));
      let home = await startHome(runtime, dir);
      t.after(async () => {
        await home?.close();
        fs.rmSync(dir, { recursive: true, force: true });
      });
      let serial = 0;
      const send = async (op, fields = {}) =>
        (await home.navigate({ v: 1, id: ++serial, op, ...fields })).result;
      const read = () => home.request({ op: 'read' });
      const initial = await read();
      const library = initial.rows[0].id;
      const note = await home.request({
        op: 'create',
        revision: initial.revision,
        id: library,
        value: { title: 'Arrival', description: 'Only this Home' },
      });
      assert.ifError(note.error);
      const cruxId = note.focus;
      const { snapshotId } = await send('mark', {
        cruxId,
        revision: note.revision,
        title: 'First',
      });
      assert.ok(snapshotId);
      await home.close();
      home = null;
      const db = await require(runtime).LocalGraphRuntime.open(
        join(dir, 'files.db'),
      );
      const uuid = require('node:crypto').randomUUID;
      try {
        if (kind === 'growth') {
          await db.run(
            "UPDATE dimensions SET home_id=? WHERE target_id=? AND type='growth'",
            [uuid(), snapshotId],
          );
        } else {
          // A second placement in another Home cannot break a valid local folder.
          await db.run(
            `INSERT INTO dimensions(id,source_id,target_id,type,kind,home_id,author_id,created,updated)
          SELECT ?,source_id,target_id,type,kind,?,author_id,created,updated FROM dimensions
          WHERE target_id=? AND kind='membership'`,
            [uuid(), uuid(), cruxId],
          );
        }
      } finally {
        await db.close();
      }
      home = await startHome(runtime, dir);
      const { revision, rows } = await read();
      assert.equal(rows.filter((r) => r.id === cruxId).length, 1);
      const graph = await send('map');
      assert.equal(
        graph.edges.filter((e) => e.dst === cruxId && e.placement).length,
        1,
      );
      const args = { revision, cruxId, snapshotId };
      if (kind === 'growth') {
        assert.ok(!graph.nodes.some((n) => n.id === snapshotId));
        for (const op of ['version', 'restoreVersion'])
          assert.deepEqual(await send(op, args), { status: 'unavailable' });
        for (const op of ['atlasPreview', 'atlasSaved'])
          assert.deepEqual(await send(op, { revision, cruxId: snapshotId }), {
            status: 'unavailable',
          });
      } else {
        assert.equal((await send('version', args)).text, 'Only this Home');
      }
      assert.equal((await read()).revision, revision);
    },
  );
}

test('Atlas drops both directions of a lost link without hiding the remaining conversation attachment', async (t) => {
  const first = await session(t);
  const library = (await first.get()).items[0].id;
  const [photo, person, conversation] = Array.from({ length: 3 }, () =>
    require('node:crypto').randomUUID(),
  );
  let profile = await first.restart(async (db) => {
    const { home_id: homeId, author_id: authorId } = await db.get(
      'SELECT home_id,author_id FROM cruxes WHERE id=?',
      [library],
    );
    for (const [id, title] of [
      [photo, 'Photo 0437.png'],
      [person, 'Mira'],
      [conversation, 'Planning the trip'],
    ])
      await db.createCrux({
        homeId,
        authorId,
        id,
        title,
        slug: id,
        gardenId: library,
        kind: 'page',
      });
    for (const [sourceId, targetId] of [
      [photo, person],
      [person, conversation],
      [conversation, photo],
    ])
      await db.createDimension({ sourceId, targetId, type: 'graft', homeId });
  });
  let serial = 0;
  const send = async (op, args) =>
    (await profile.home.navigate({ v: 1, id: ++serial, op, ...args })).result;
  const inspect = async (id, compact) => {
    const url = new URL('/api/atlas', profile.url);
    url.searchParams.set('id', id);
    if (compact) url.searchParams.set('compact', '1');
    const response = await fetch(url, { headers: profile.headers });
    assert.equal(response.status, 200);
    return response.json();
  };
  const absent = (value) =>
    assert.doesNotMatch(JSON.stringify(value), new RegExp(person + '|Mira'));
  const checkLinks = async (visible) => {
    const map = await send('map', { windowed: true, focus: photo });
    assert.equal(
      map.edges.filter(
        (e) =>
          e.type === 'graft' && [photo, person, conversation].includes(e.src),
      ).length,
      visible ? 3 : 1,
    );
    if (!visible) absent(map);
    for (const [focus, other] of [
      [photo, conversation],
      [conversation, photo],
    ]) {
      const branch = await inspect(focus, false);
      const compact = await inspect(focus, true);
      const linked = compact.items
        .filter((item) => item.linked)
        .map((item) => item.id);
      const expected = new Set(visible ? [person, other] : [other]);
      assert.equal(branch.window.focus, focus);
      assert.equal(compact.focus, focus);
      assert.equal(branch.window.total, expected.size);
      assert.equal(compact.shelf.total, expected.size);
      assert.deepEqual(new Set(branch.window.ids), expected);
      assert.deepEqual(new Set(linked), expected);
      if (!visible) absent([branch, compact]);
    }
  };
  await checkLinks(true);
  const { revision } = await profile.get();
  assert.equal(
    (await send('atlasSaved', { revision, cruxId: person, saved: true }))
      .current,
    true,
  );
  const { collection } = await send('atlasSaved', {
    revision,
    collection: { action: 'create', title: 'Trip' },
  });
  const selected = await send('atlasSaved', {
    revision,
    collection: { id: collection.id, action: 'add', ids: [person, photo] },
  });
  assert.equal(selected.total, 2);
  // Keep the Grafts and placement intact. Only the middle record changes
  // owner, as distinct from Trash, which is recoverable by this profile.
  profile = await profile.restart((db) =>
    db.run('UPDATE cruxes SET author_id=? WHERE id=?', [
      require('node:crypto').randomUUID(),
      person,
    ]),
  );
  await checkLinks(false);
  const current = (await profile.get()).revision;
  const args = { revision: current, cruxId: person };
  for (const op of ['open', 'atlasSaved', 'atlasPreview'])
    assert.deepEqual(await send(op, args), { status: 'unavailable' });
  const saved = await send('atlasSaved', { revision: current });
  assert.equal(saved.total, 0);
  const members = await send('atlasSaved', {
    revision: current,
    collection: { id: collection.id, anchors: [person, photo] },
  });
  assert.equal(members.total, 1);
  assert.equal(members.items[0].id, photo);
  const filtered = await send('atlasSaved', {
    revision: current,
    collection: { id: collection.id, query: 'Mira' },
  });
  assert.equal(filtered.total, 0);
  absent([
    members,
    filtered,
    saved,
    await inspect(person, false),
    await inspect(person, true),
  ]);
});

test('Atlas resolves a saved identity after name reuse and denies it outside its profile or after removal', async (t) => {
  const first = await session(t);
  const initial = await first.get();
  const gardenId = initial.items[0].id;
  const title = 'Photo 0437';
  const original = await first.home.request({
    op: 'create',
    revision: initial.revision,
    id: gardenId,
    value: { title, description: 'Original' },
  });
  assert.ifError(original.error);
  const cruxId = original.focus;
  const saved = { gardenId, cruxId };
  const renamed = await first.home.request({
    op: 'rename',
    revision: original.revision,
    id: cruxId,
    value: { title: 'Arrival' },
  });
  assert.ifError(renamed.error);
  const replacement = await first.home.request({
    op: 'create',
    revision: renamed.revision,
    id: gardenId,
    value: { title, description: 'New' },
  });
  assert.ifError(replacement.error);
  assert.notEqual(replacement.focus, cruxId);

  let serial = 0;
  const send = async (home, op, fields) =>
    (await home.navigate({ v: 1, id: ++serial, op, ...fields })).result;
  const reopened = await first.restart();
  const page = await send(reopened.home, 'open', saved);
  assert.equal(page.cruxId, cruxId);
  assert.equal(page.item.title, 'Arrival');
  assert.equal(page.teaser, 'Original');
  assert.deepEqual(
    await send(reopened.home, 'map', {
      revision: page.revision,
      address: saved,
    }),
    { revision: page.revision, resolved: cruxId },
  );
  const deny = async ({ home, get }) => {
    const { revision } = await get();
    for (const address of [saved, { cruxId }])
      assert.deepEqual(await send(home, 'map', { revision, address }), {
        revision,
        resolved: null,
      });
    for (const [op, fields] of [
      ['open', saved],
      ['open', { cruxId }],
      ['atlasPreview', { revision, cruxId }],
    ])
      assert.deepEqual(await send(home, op, fields), { status: 'unavailable' });
    const graph = await send(home, 'map', { windowed: true, focus: cruxId });
    assert.ok(graph.nodes.every((node) => node.id !== cruxId));
    assert.ok(
      graph.edges.every((edge) => edge.src !== cruxId && edge.dst !== cruxId),
    );
  };
  await deny(await session(t));
  const removed = await reopened.home.request({
    op: 'trash',
    id: cruxId,
    revision: page.revision,
  });
  assert.ifError(removed.error);
  await deny(reopened);
  const stillThere = await send(reopened.home, 'open', {
    gardenId,
    cruxId: replacement.focus,
  });
  assert.equal(stillThere.teaser, 'New');
});

test('Atlas accepts a reachable Gate Crux, never an edge ID or an unrelated Crux', async (t) => {
  const first = await session(t);
  const library = (await first.get()).items[0].id;
  const { randomUUID } = require('node:crypto');
  const [cruxId, gateId, other] = [randomUUID(), randomUUID(), randomUUID()];
  let edge;
  const profile = await first.restart(async (db) => {
    const { home_id: homeId, author_id: authorId } = await db.get(
      'SELECT home_id,author_id FROM cruxes WHERE id=?',
      [library],
    );
    for (const id of [cruxId, gateId, other])
      await db.createCrux({
        homeId, authorId, id, title: 'Same name', slug: id, gardenId: library, kind: 'page',
      });
    await db.createDimension({ sourceId: cruxId, targetId: gateId, type: 'gate', homeId });
    await db.createDimension({ sourceId: other, targetId: cruxId, type: 'graft', homeId });
    edge = (await db.get("SELECT id FROM dimensions WHERE source_id=? AND type='gate'", [cruxId])).id;
  });
  const { revision } = await profile.get();
  let serial = 0;
  async function resolve(address) {
    return (await profile.home.navigate({ v: 1, id: ++serial, op: 'map', address, revision })).result.resolved;
  }
  const path = { gardenId: library, cruxId };
  assert.equal(await resolve(path), cruxId);
  assert.equal(await resolve({ ...path, gateId }), cruxId);
  assert.equal(await resolve({ ...path, gateId: library }), cruxId);
  for (const denied of [other, edge, randomUUID(), ''])
    assert.equal(await resolve({ ...path, gateId: denied }), null);
  assert.equal(await resolve({ ...path, gateId, graftId: other }), cruxId);
  const localPath = '/garden/' + library + '/crux/' + cruxId + '?gate=' + gateId + '&graft=' + other;
  const response = await fetch(new URL('/api/atlas?place=1&address=' + encodeURIComponent(localPath), profile.url),
    { headers: profile.headers });
  assert.equal(response.status, 200);
  const { place } = await response.json();
  assert.equal(place.address, localPath);
  assert.equal(place.exact, true);
  assert.equal(place.graft, undefined); // A general Graft is not an Apps launch.
  // All three have the same title. Only the owner knows which direction
  // the Gate runs, and neither direction of a Graft changes the parent.
  for (const compact of [0, 1]) {
    const related = async (from, to) => {
      const url = new URL('/api/atlas?place=1&compact=' + compact + '&id=' + from, profile.url);
      const result = await fetch(url, { headers: profile.headers });
      assert.equal(result.status, 200);
      const body = await result.json();
      const item = (compact ? body.items : body.nodes).find(n => n.id === to);
      assert.ok(item);
      if (item.linkedAddress) {
        const follow = new URL('/api/atlas?place=1&id=' + to, profile.url);
        follow.searchParams.set('address', item.linkedAddress);
        const opened = await fetch(follow, { headers: profile.headers });
        assert.equal(opened.status, 200);
        assert.equal((await opened.json()).place.address, item.linkedAddress);
      }
      return item.linkedAddress;
    };
    const base = '/garden/' + library + '/crux/';
    assert.equal(await related(gateId, cruxId), base + cruxId + '?gate=' + gateId);
    assert.equal(await related(cruxId, gateId), undefined);
    assert.equal(await related(other, cruxId), base + cruxId + '?graft=' + other);
    assert.equal(await related(cruxId, other), base + other + '?graft=' + cruxId);
    assert.equal(await related(library, cruxId), undefined);
    assert.equal(await related(cruxId, library), undefined);
  }
  assert.equal(await resolve({ ...path, graftId: gateId }), null);
  assert.equal(await resolve({ ...path, gateId, graftId: other, growthId: other }), null);
  assert.equal(await resolve({ cruxId, gateId }), null);
  assert.equal(await resolve({ ...path, cruxId: gateId, gateId: cruxId }), null);
});

test('Atlas resolves mixed-case identities through one placement, Gate, Graft and Growth', async t => {
  const first = await session(t);
  const state = await first.get();
  const gardenId = state.items[0].id;
  const note = await first.home.request({
    op: 'create', revision: state.revision, id: gardenId,
    value: { title: 'First light', description: 'A note' },
  });
  const cruxId = note.focus;
  await first.home.navigate({ v: 1, op: 'hello', id: 1 });
  const { result: { snapshotId: growthId } } = await first.home.navigate({
    v: 1, op: 'mark', id: 2, revision: note.revision, cruxId, title: 'Morning',
  });
  const { randomUUID } = require('node:crypto');
  const gateId = randomUUID(), graftId = randomUUID();
  const profile = await first.restart(async db => {
    const { home_id: homeId, author_id: authorId } = await db.get(
      'SELECT home_id,author_id FROM cruxes WHERE id=?', [gardenId],
    );
    for (const id of [gateId, graftId])
      await db.createCrux({ id, homeId, authorId, title: 'Other', slug: id, gardenId, kind: 'page' });
    await db.createDimension({ sourceId: cruxId, targetId: gateId, type: 'gate', homeId });
    await db.createDimension({ sourceId: graftId, targetId: cruxId, type: 'graft', homeId });
  });
  const address = { gardenId, cruxId, gateId, graftId, growthId };
  const mixed = Object.fromEntries(Object.entries(address).map(([key, value]) => [key, value.toUpperCase()]));
  const raw = '/garden/' + mixed.gardenId + '/crux/' + cruxId +
    '?growth=' + mixed.growthId + '&graft=' + mixed.graftId + '&gate=' + mixed.gateId;
  const canonical = '/garden/' + gardenId + '/crux/' + cruxId +
    '?gate=' + gateId + '&graft=' + graftId + '&growth=' + growthId;
  const revision = (await profile.get()).revision;
  const map = async (fields, serial) => (await profile.home.navigate({
    op: 'map', id: serial, v: 1, address: fields, revision,
  })).result.resolved;
  assert.equal(await map(address, 1), growthId);
  assert.equal(await map(mixed, 2), growthId);
  const read = path => fetch(new URL(path, profile.url), { headers: profile.headers });
  const targets = await read('/api/note-targets?query=' + encodeURIComponent(raw));
  assert.equal((await targets.json()).items[0].path, canonical);
  for (const compact of [0, 1]) {
    const open = route => read('/api/atlas?place=1&compact=' + compact + '&address=' + encodeURIComponent(route));
    const result = await open(raw);
    assert.equal(result.status, 200);
    const page = await result.json();
    assert.equal((compact ? page : page.window).focus, growthId);
    assert.equal(page.place.exact, true);
    assert.equal(page.place.address, canonical);
    for (const bad of [raw.replace('graft=', 'gate='), raw.replace('gate=', 'Gate='),
      raw.replace(mixed.gateId, graftId), raw.replace(mixed.graftId, gateId),
      raw.replace(mixed.growthId, cruxId), raw.replace(mixed.gardenId, gateId)])
      assert.equal((await open(bad)).status, 404);
  }
});

test('Atlas inspects one reachable item without opening, mutating or disclosing source paths', async (t) => {
  const { home, get, changes } = await session(t);
  const initial = await get();
  const library = initial.items[0].id;
  const folder = await home.request({
    op: 'create',
    id: library,
    revision: initial.revision,
    value: { title: 'Tide pools', garden: true },
  });
  const note = await home.request({
    op: 'create',
    id: folder.focus,
    revision: folder.revision,
    value: { title: 'Observation', description: 'Sea stars' },
  });
  let serial = 0;
  const inspect = async (cruxId, revision = note.revision) =>
    (
      await home.navigate({
        v: 1,
        id: ++serial,
        op: 'atlasPreview',
        cruxId,
        revision,
      })
    ).result;
  const before = changes();
  const detail = (await inspect(note.focus)).detail;
  assert.equal(detail.text, 'Sea stars');
  assert.equal(detail.location, 'Tide pools');
  assert.deepEqual(
    detail.ancestors.map((r) => r.title),
    ['Home', 'Library', 'Tide pools'],
  );
  const resolveAddress = async (address, revision = note.revision) =>
    (await home.navigate({ v: 1, id: ++serial, op: 'map', address, revision }))
      .result;
  const revisit = async (within, revision) =>
    (
      await home.navigate({
        v: 1,
        id: ++serial,
        op: 'map',
        windowed: true,
        focus: library,
        within,
        revision,
      })
    ).result;
  const allowed = await revisit(folder.focus, note.revision);
  assert.equal(allowed.window.focus, library);
  assert.equal(allowed.scopeUnavailable, undefined);
  for (const denied of [note.focus, 'unknown', null]) {
    const result = await revisit(denied, note.revision);
    assert.equal(result.scopeUnavailable, true);
    assert.equal(result.window.focus, library);
  }
  const target = { cruxId: note.focus };
  assert.equal((await resolveAddress({})).resolved, detail.ancestors[0].id);
  assert.equal(
    (await resolveAddress({ gardenId: folder.focus })).resolved,
    folder.focus,
  );
  assert.equal((await resolveAddress(target)).resolved, note.focus);
  assert.equal(
    (await resolveAddress({ ...target, gardenId: folder.focus })).resolved,
    note.focus,
  );
  for (const invalid of [
    null,
    [],
    { cruxId: '' },
    { cruxId: 123 },
    { gardenId: note.focus },
    { ...target, gardenId: library },
    { ...target, unexpected: 'secret' },
    { cruxId: 'unknown' },
  ]) {
    assert.deepEqual(await resolveAddress(invalid), {
      revision: note.revision,
      resolved: null,
    });
  }
  assert.deepEqual(await resolveAddress(target, folder.revision), {
    revision: note.revision,
    resolved: null,
  });
  assert.equal(detail.size, 9);
  const garden = (await inspect(folder.focus)).detail;
  assert.equal(garden.children, 1);
  assert.equal(garden.items[0].title, 'Observation');
  assert.equal((await inspect(library)).detail.role, 'library');
  assert.equal(
    (await inspect(note.focus, folder.revision)).status,
    'unavailable',
  );
  assert.equal((await inspect('unknown')).status, 'unavailable');
  assert.equal(changes(), before);
  assert.equal((await get()).revision, note.revision);
  const trash = await home.request({
    op: 'trash',
    id: folder.focus,
    revision: note.revision,
  });
  assert.ifError(trash.error);
  assert.equal(
    (await inspect(note.focus, trash.revision)).status,
    'unavailable',
  );

  const removedScope = await revisit(folder.focus, trash.revision);
  assert.equal(removedScope.scopeUnavailable, true);
  assert.doesNotMatch(
    JSON.stringify(removedScope),
    /Observation|Sea stars|Tide pools/,
  );
  assert.deepEqual(await resolveAddress(target, trash.revision), {
    revision: trash.revision,
    resolved: null,
  });
  const dir = fs.mkdtempSync(join(tmpdir(), 'atlas-preview-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const urls = ['photo.png', 'large.txt', 'binary'].map((name, i) => {
    const file = join(dir, name);
    fs.writeFileSync(
      file,
      [
        Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
          'base64',
        ),
        Buffer.alloc(131073, 97),
        Buffer.from([0, 1]),
      ][i],
    );
    return require('node:url').pathToFileURL(file).href;
  });
  const plan = await home.request({
    op: 'inspect',
    id: library,
    revision: trash.revision,
    value: { folder: false, urls },
  });
  const result = await home.request({
    op: 'migrate',
    id: library,
    revision: plan.revision,
  });
  assert.ifError(result.error);
  for (const title of ['photo.png', 'large.txt', 'binary']) {
    const row = result.rows.find((item) => item.title === title);
    const { detail } = await inspect(row.id, result.revision);
    if (title === 'large.txt') {
      assert.equal(detail.text, 'a'.repeat(4096));
      assert.equal(detail.truncated, true);
    } else assert.equal(detail.text, undefined);
    assert.equal(detail.size, row.size);
    assert.equal(detail.source, undefined);
    assert.equal(JSON.stringify(detail).includes(dir), false);
    if (title === 'photo.png')
      assert.match(detail.image, /^data:image\/png;base64,/);
    else assert.equal(detail.image, undefined);
  }
});

test('Atlas offers bounded image previews and keeps metadata when an image is unsafe or incomplete', async (t) => {
  const { crc32, deflateSync } = require('node:zlib');
  const { pathToFileURL } = require('node:url');
  const { home, get } = await session(t);
  const initial = await get();
  const id = initial.items[0].id;
  const dir = fs.mkdtempSync(join(tmpdir(), 'atlas-images-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64',
  );
  // A synthetic 16 by 12 gray frame. No external codec needed by the tests.
  const jpeg = Buffer.from(
    '/9j/4AAQSkZJRgABAgAAAQABAAD//gAPTGF2YzYxLjMuMTAwAP/bAEMACAQEBAQEBQUFBQUFBgYGBgYGBgYGBgYGBgcHBwgICAcHBwYGBwcICAgICQkJCAgICAkJCgoKDAwLCw4ODhERFP/EAEoAAQAAAAAAAAAAAAAAAAAAAAABAQAAAAAAAAAAAAAAAAAAAAAQAQAAAAAAAAAAAAAAAAAAAAARAQAAAAAAAAAAAAAAAAAAAAD/wAARCAAMABADASIAAhEAAxEA/9oADAMBAAIRAxEAPwAAD//Z',
    'base64',
  );
  const progressive = Buffer.from(
    '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wgALCAADAAQBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAABP/aAAgBAQAAAAEn/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABBQJ//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQAGPwJ//8QAFhAAAwAAAAAAAAAAAAAAAAAAAAER/9oACAEBAAE/IYj/2gAIAQEAAAAQf//EABcQAAMBAAAAAAAAAAAAAAAAAAABETH/2gAIAQEAAT8QUsP/2Q==',
    'base64',
  );
  function chunk(name, payload) {
    const bytes = Buffer.alloc(12 + payload.length);
    bytes.writeUInt32BE(payload.length);
    bytes.write(name, 4);
    payload.copy(bytes, 8);
    bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), bytes.length - 4);
    return bytes;
  }
  // Valid flat images have tiny files even at millions of pixels.
  function flat(width, height) {
    const header = Buffer.alloc(13);
    header.writeUInt32BE(width);
    header.writeUInt32BE(height, 4);
    header[8] = 1;
    const pixels = Buffer.alloc((1 + Math.ceil(width / 8)) * height);
    return Buffer.concat([
      png.subarray(0, 8),
      chunk('IHDR', header),
      chunk('IDAT', deflateSync(pixels)),
      png.subarray(-12),
    ]);
  }
  const frame = jpeg.indexOf(Buffer.from([0xff, 0xc0]));
  function jpegSize(width, height) {
    const bytes = Buffer.from(jpeg);
    bytes.writeUInt16BE(height, frame + 5);
    bytes.writeUInt16BE(width, frame + 7);
    return bytes;
  }
  const brokenCrc = Buffer.from(png);
  brokenCrc[47] ^= 1;
  const brokenLength = Buffer.from(jpeg);
  brokenLength.writeUInt16BE(65535, 4);
  // Put padding after the header. A frame beyond the prefix must not
  // trigger a second read or be inferred from markers inside metadata.
  const padding = chunk('tEXt', Buffer.alloc(140 * 1024, 65));
  const paddedPng = (bytes) =>
    Buffer.concat([bytes.subarray(0, 33), padding, bytes.subarray(33)]);
  const badHeader = Buffer.from(png);
  badHeader[32] ^= 1;
  const comment = Buffer.alloc(50002, 65);
  comment.set([0xff, 0xfe, 0xc3, 0x50]);
  jpeg.copy(comment, 4, frame, frame + 19);
  const paddedJpeg = (bytes, at) =>
    Buffer.concat([
      bytes.subarray(0, at),
      comment,
      comment,
      comment,
      bytes.subarray(at),
    ]);
  const samples = [
    ['large.png', paddedPng(png), null, 1, 1],
    ['large-crc.png', paddedPng(badHeader)],
    ['large-zero.png', paddedPng(flat(0, 1))],
    ['large.jpg', paddedJpeg(jpeg, frame + 19), null, 16, 12],
    [
      'large.jpeg',
      paddedJpeg(
        progressive,
        progressive.indexOf(Buffer.from([0xff, 0xc2])) + 13,
      ),
      null,
      4,
      3,
    ],
    ['large-exif.jpg', paddedJpeg(jpeg, 2)],
    ['large-invalid.jpg', paddedJpeg(brokenLength, frame + 19)],
    ['large-disguised.jpg', paddedPng(png)],
    ['large-disguised.txt', paddedPng(png)],
    ['small.png', png, 'png', 1, 1],
    ['gray.jpg', jpeg, 'jpeg', 16, 12],
    ['progressive.jpg', progressive, 'jpeg', 4, 3],
    ['edge.png', flat(4096, 1), 'png', 4096, 1],
    ['limit.png', flat(2048, 2048), 'png', 2048, 2048],
    [
      'animated.png',
      Buffer.concat([
        png.subarray(0, 33),
        chunk('acTL', Buffer.alloc(8)),
        png.subarray(33),
      ]),
    ],
    ['tall.png', flat(1, 4097)],
    ['many.png', flat(2048, 2049)],
    ['zero.png', flat(0, 1)],
    ['crc.png', brokenCrc],
    ['header.png', png.subarray(0, 8)],
    ['partial.png', png.subarray(0, -12)],
    ['wide.jpg', jpegSize(4097, 1)],
    ['many.jpg', jpegSize(4096, 4096)],
    ['zero.jpg', jpegSize(16, 0)],
    ['broken.jpg', brokenLength],
    ['partial.jpg', jpeg.subarray(0, -2)],
    ['header.jpg', jpeg.subarray(0, 3)],
    ['extra.jpg', Buffer.concat([jpeg, jpeg])],
    [
      'duplicate.jpg',
      Buffer.concat([jpeg.subarray(0, frame + 19), jpeg.subarray(frame)]),
    ],
  ];
  const urls = samples.map(([title, bytes]) => {
    const file = join(dir, title);
    fs.writeFileSync(file, bytes);
    return pathToFileURL(file).href;
  });
  const plan = await home.request({
    op: 'inspect',
    id,
    revision: initial.revision,
    value: { folder: false, urls },
  });
  const result = await home.request({
    op: 'migrate',
    id,
    revision: plan.revision,
  });
  assert.ifError(result.error);
  let serial = 0;
  for (const [title, bytes, mime, width, height] of samples) {
    const row = result.rows.find((r) => r.title === title);
    assert.ok(row, title);
    const {
      result: { detail },
    } = await home.navigate({
      v: 1,
      id: ++serial,
      op: 'atlasPreview',
      cruxId: row.id,
      revision: result.revision,
    });
    assert.equal(detail.title, title);
    assert.equal(detail.size, bytes.length);
    assert.equal(detail.text, undefined);
    assert.equal(detail.unreadable, undefined);
    assert.equal(JSON.stringify(detail).includes(dir), false);
    if (mime) {
      assert.equal(
        detail.image,
        'data:image/' + mime + ';base64,' + bytes.toString('base64'),
      );
      assert.equal(detail.pixelWidth, width);
      assert.equal(detail.pixelHeight, height);
    } else {
      assert.equal(detail.image, undefined, title);
      if (title.startsWith('large')) {
        assert.equal(detail.pixelWidth, width, title);
        assert.equal(detail.pixelHeight, height, title);
      }
      if (title === 'many.png') {
        assert.equal(detail.pixelWidth, 2048);
        assert.equal(detail.pixelHeight, 2049);
      }
    }
  }
});

test('Home routes address real imported media only, regardless of personal titles', async (t) => {
  const { home } = await session(t);
  const { ids, apps } = await home.navigate({ id: 1, v: 1, op: 'hello' });
  const media = apps.filter((app) => app.collection);
  const dir = fs.mkdtempSync(join(tmpdir(), 'media-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const urls = [
    'one.JPG',
    'two.flac',
    'three.mp4',
    'four.epub',
    'five.ics',
    'six.bin',
  ].map((name) => {
    const file = join(dir, name);
    fs.writeFileSync(file, 'metadata only');
    return require('node:url').pathToFileURL(file).href;
  });
  const read = await home.request({ op: 'read' });
  const plan = await home.request({
    op: 'inspect',
    revision: read.revision,
    id: ids.library,
    value: { folder: false, urls },
  });
  assert.ifError(plan.error);
  const result = await home.request({
    op: 'migrate',
    revision: plan.revision,
    id: ids.library,
  });
  assert.ifError(result.error);
  const roles = result.rows
    .map((r) => r.collection)
    .filter(Boolean)
    .sort();
  assert.deepEqual(roles, ['books', 'calendar', 'films', 'music', 'photos']);
  assert.deepEqual(media.map((r) => r.role).sort(), roles);
  let id = 1;
  for (const app of apps) {
    const { result: page } = await home.navigate({
      id: ++id,
      v: 1,
      op: 'open',
      cruxId: app.id,
    });
    assert.equal(page.role, app.role);
    assert.equal(page.garden.id, ids.apps);
  }
  const personal = await home.request({
    op: 'create',
    id: ids.library,
    revision: result.revision,
    value: { title: 'Photos.JPG', description: 'A note' },
  });
  assert.ifError(personal.error);
  assert.equal(
    personal.rows.find((row) => row.id === personal.focus).collection,
    undefined,
  );
  const { result: page } = await home.navigate({
    id: ++id,
    v: 1,
    op: 'open',
    cruxId: personal.focus,
  });
  assert.equal(page.role, undefined);
});

test('browser placement is scoped, revision-bound and restore is one-way', async (t) => {
  const { get, post, home } = await session(t);
  const { ids } = await home.navigate({ v: 1, id: 1, op: 'hello' });
  const make = async (id, title, garden) =>
    (
      await (
        await post({
          op: 'create',
          id,
          title,
          garden,
          text: '',
          revision: (await get()).revision,
        })
      ).json()
    ).focus;
  const first = await make(ids.library, 'First', true);
  const second = await make(first, 'Second', true);
  const note = await make(first, 'Note', false);
  const send = async (op, id, parent, fields = {}) =>
    post({ op, id, parent, revision: (await get()).revision, ...fields });
  assert.equal(
    (await send('move', first, ids.library, { to: second })).status,
    422,
  );
  assert.equal((await send('move', note, first, { to: ids.apps })).status, 400);
  assert.equal(
    (await send('move', note, second, { to: ids.library })).status,
    404,
  );
  assert.equal(
    (await send('rename', ids.library, ids.home, { title: 'x' })).status,
    404,
  );
  const revision = (await get()).revision;
  assert.equal(
    (await send('rename', note, first, { title: 'Moon' })).status,
    200,
  );
  assert.equal((await send('trash', note, first, { revision })).status, 409);
  assert.equal((await send('move', note, first, { to: second })).status, 200);
  assert.equal((await send('trash', note, second)).status, 200);
  assert.equal((await send('trash', note, second)).status, 404);
  assert.equal((await send('trash', first, ids.library)).status, 200);
  assert.equal((await send('restore', note, second)).status, 404);
  assert.equal((await send('restore', first, ids.library)).status, 200);
  assert.equal((await send('restore', note, second)).status, 200);
  assert.equal((await send('restore', note, second)).status, 404);
  const recovered = (await get()).items.find((item) => item.id === note);
  assert.equal(recovered.title, 'Moon');
  assert.equal(recovered.parent, second);
});

test('Growth restores only the reviewed note, with undo, redo and durable content', async (t) => {
  const { home, get, post, restart } = await session(t);
  const initial = await get();
  const library = initial.items[0].id;
  async function create(title) {
    return (
      await home.request({
        op: 'create',
        id: library,
        revision: (await get()).revision,
        value: { title, description: 'First draft' },
      })
    ).focus;
  }
  const note = await create('Journal');
  const other = await create('Other');
  let id = 0;
  async function send(op, args = {}, owner = home) {
    return (await owner.navigate({ v: 1, id: ++id, op, cruxId: note, ...args }))
      .result;
  }
  const { snapshotId } = await send('mark', {
    revision: (await get()).revision,
    title: 'Original',
  });
  const edit = async (text) => {
    const res = await post({
      op: 'edit',
      id: note,
      revision: (await get()).revision,
      text,
    });
    assert.equal(res.status, 200);
    return (await res.json()).revision;
  };
  const earlier = await edit('Working draft');
  const preview = await send('version', { revision: earlier, snapshotId });
  assert.equal(preview.text, 'First draft');
  const snapshot = await send('atlasPreview', {
    revision: earlier,
    cruxId: snapshotId,
  });
  assert.equal(snapshot.detail.text, 'First draft');
  assert.equal(snapshot.detail.parent, note);
  const revision = await edit('Newer browser edit');
  const restore = { revision, snapshotId };
  for (const invalid of [
    { revision: earlier },
    { cruxId: other },
    { cruxId: library },
    { snapshotId: other },
  ]) {
    assert.equal(
      (await send('restoreVersion', { ...restore, ...invalid })).status,
      'unavailable',
    );
  }
  assert.equal(
    (await post({ op: 'restoreVersion', ...restore, id: note, text: '' }))
      .status,
    400,
  );
  const text = (state) => state.items.find((r) => r.id === note).text;
  assert.equal(text(await get()), 'Newer browser edit');
  assert.equal((await send('restoreVersion', restore)).id, note);
  const after = await get();
  assert.notEqual(after.revision, revision);
  assert.equal(text(after), 'First draft');
  assert.equal((await send('restoreVersion', restore)).status, 'unavailable');
  const undo = await home.request({ op: 'undo', revision: after.revision });
  assert.equal(text(await get()), 'Newer browser edit');
  await home.request({ op: 'redo', revision: undo.revision });
  assert.equal(text(await get()), 'First draft');
  const again = await restart();
  const current = await again.get();
  assert.equal(text(current), 'First draft');
  assert.equal(
    (
      await send(
        'version',
        { snapshotId, revision: current.revision },
        again.home,
      )
    ).text,
    'First draft',
  );
  const trash = await again.home.request({
    op: 'trash',
    id: note,
    expectedParent: library,
    revision: current.revision,
  });
  assert.equal(trash.error, undefined);
  assert.equal(
    (
      await send(
        'restoreVersion',
        { snapshotId, revision: trash.revision },
        again.home,
      )
    ).status,
    'unavailable',
  );
});

test('bulk Trash rejects the entire selection for protected entries, history or a selected Mood', async (t) => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'home-batch-'));
  const db = await require(runtime).LocalGraphRuntime.create(
    join(dir, 'files.db'),
  );
  t.after(async () => {
    await db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const root = (await db.enterLocalGarden()).id;
  const settings = Object.fromEntries(
    (await db.listSettings()).map((s) => [s.key, s.value]),
  );
  const scope = {
    homeId: settings['cruxgarden:local:homeId'],
    authorId: settings['cruxgarden:local:authorId'],
  };
  const make = async (title, meta = {}) =>
    db.createCrux({
      ...scope,
      slug: title,
      title,
      kind: 'page',
      gardenId: root,
      meta,
    });
  const a = await make('first'),
    b = await make('second'),
    protectedItem = await make('keep');
  const trash = (...ids) =>
    db.execute(({ lifecycle }) => lifecycle.trashMany(ids));
  const count = async () =>
    (await db.get('SELECT count(*) n FROM cruxes WHERE deleted IS NOT NULL')).n;
  await assert.rejects(trash(a, root), /entry cannot be deleted/);
  await assert.rejects(trash(a, a), /distinct/);
  await assert.rejects(trash(a, 'missing'), /live Crux/);
  const derived = await make('derived', { parentCruxId: protectedItem });
  await make('recovery', { merge: { baseId: derived } });
  await assert.rejects(trash(a, b, protectedItem), /recovery copy/);
  await db.run(
    `INSERT INTO dimensions(id,source_id,target_id,type,kind,home_id,author_id,created,updated)
   SELECT ?,id,?,'graft','mood',home_id,author_id,created,updated FROM cruxes WHERE id=?`,
    [require('node:crypto').randomUUID(), b, root],
  );
  await assert.rejects(trash(a, b), /Mood/);
  assert.equal(await count(), 0);
  const c = await make('third');
  await trash(a, c);
  assert.equal(await count(), 2);
});

test('readers keep their revision through review and copy while writes are refused', async (t) => {
  const base = fs.mkdtempSync(join(tmpdir(), 'library-read-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const dir = join(base, 'profile'),
    source = join(base, 'sample');
  fs.mkdirSync(dir);
  fs.mkdirSync(source);
  for (let i = 0; i < 520; i++)
    fs.writeFileSync(join(source, i + '.md'), 'note ' + i);
  const observed = {};
  let home, root, revision;
  const progress = (done, total) => {
    const stage = total ? 'copy' : 'review';
    if (observed[stage]) return;
    const url = new URL(home.url);
    const headers = {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + url.hash.slice(1),
    };
    const request = () => fetch(url.origin + '/api/files', { headers });
    observed[stage] = Promise.all([
      home.navigate({ v: 1, id: 10, op: 'map', focus: root, windowed: true }),
      home.navigate({ v: 1, id: 11, op: 'open', gardenId: root }),
      home.request({ op: 'read', windowed: true, shelf: { id: root } }),
      request().then((r) => r.json()),
      home.request({
        op: 'create',
        id: root,
        revision,
        value: { title: 'Blocked', garden: true },
      }),
      fetch(url.origin + '/api/files', {
        method: 'POST',
        headers,
        body: JSON.stringify({ op: 'trash' }),
      }),
    ]);
  };
  home = await startHome(runtime, dir, { progress });
  try {
    const first = await home.request({ op: 'read', windowed: true });
    root = first.rows[0].id;
    revision = first.revision;
    for (const [op, stage] of [
      ['inspect', 'review'],
      ['migrate', 'copy'],
    ]) {
      const response = await home.request({
        op,
        revision,
        id: root,
        windowed: true,
        value: {
          folder: true,
          urls: [require('node:url').pathToFileURL(source).href],
        },
      });
      assert.ifError(response.error);
      const [map, opened, files, web, write, post] = await observed[stage];
      for (const view of [map.result, opened.result, files, web])
        assert.equal(view.revision, revision);
      assert.equal(opened.result.items.length, 0);
      assert.equal(files.rows.length, 1);
      assert.equal(web.items.length, 1);
      assert.ok(!map.result.nodes.some((n) => n.title === 'sample'));
      assert.match(write.error, /active import/);
      assert.equal(post.status, 409);
      revision = response.revision;
    }
    const final = await home.request({ op: 'read', windowed: true });
    assert.equal(final.rows.length, 522);
    assert.equal(final.migration, null);
  } finally {
    await home.close();
  }
});

test(
  'the packaged Qt pipe serves Atlas and Files before the transfer reply, and still pauses',
  { timeout: 30000 },
  async (t) => {
    const base = fs.mkdtempSync(join(tmpdir(), 'library-pipe-'));
    const dir = join(base, 'profile'),
      source = join(base, 'media');
    fs.mkdirSync(dir);
    fs.mkdirSync(source);
    for (let i = 0; i < 128; i++)
      fs.writeFileSync(join(source, i + '.txt'), 'file ' + i);
    const child = require('node:child_process').spawn(
      process.execPath,
      ['--jitless', join(runtime, 'home.cjs'), dir, 'off', 'home'],
      { stdio: ['pipe', 'pipe', 'ignore'] },
    );
    t.after(async () => {
      if (child.exitCode === null && child.signalCode === null) {
        const ended = require('node:events').once(child, 'close');
        child.stdin.end();
        await ended;
      }
      fs.rmSync(base, { recursive: true, force: true });
    });
    const replies = require('node:readline')
      .createInterface({ input: child.stdout })
      [Symbol.asyncIterator]();
    const send = (msg) =>
      child.stdin.write(JSON.stringify({ ...msg, windowed: true }) + '\n');
    const replay = [];
    async function read(untilProgress = false) {
      for (;;) {
        const line = await replies.next();
        assert.ok(!line.done);
        const packet = JSON.parse(line.value);
        if ('rechecking' in packet) {
          replay.push(packet.rechecking);
          continue;
        }
        if (untilProgress && packet.total && packet.done >= 16) return packet;
        if (!('done' in packet || 'web' in packet)) return packet;
      }
    }
    send({ op: 'read' });
    const first = await read(),
      id = first.rows[0].id;
    send({
      op: 'inspect',
      id,
      background: true,
      revision: first.revision,
      value: {
        folder: 'incoming',
        urls: [require('node:url').pathToFileURL(source).href],
      },
    });
    const plan = await read();
    assert.equal(plan.importResult, 'inspect');
    const revision = plan.revision;
    send({ op: 'migrate', id, background: true, revision });
    send({ navigation: { op: 'map', id: 8, v: 1, windowed: true, focus: id } });
    send({ op: 'read', revision });
    assert.equal((await read()).navigation.result.revision, revision);
    assert.equal((await read()).revision, revision);
    // Pause only after enough entries exist to see the intermediate checks.
    assert.ok((await read(true)).done >= 16);
    assert.deepEqual(replay, []);
    send({ op: 'pause', revision });
    const paused = await read();
    assert.equal(paused.importResult, 'migrate');
    assert.ok(paused.migration.completed < paused.migration.total);
    send({ op: 'migrate', id, background: true, revision: paused.revision });
    const copied = await read();
    assert.ifError(copied.error);
    assert.equal(copied.migration, null);
    assert.equal(replay[0], 0);
    assert.equal(replay.at(-1), 100);
    assert.ok(replay.length > 2 && replay.length <= 101);
    assert.ok(
      replay.every((n, i) => Number.isInteger(n) && (!i || n > replay[i - 1])),
    );
    send({
      op: 'transferHistory',
      id,
      revision: copied.revision,
      value: { index: 0 },
    });
    const receipt = await read();
    assert.equal(receipt.receipt.verified, 128);
    const check = {
      op: 'checkCopies',
      id,
      revision: copied.revision,
      value: { index: 0, stamp: receipt.stamp },
    };
    send(check);
    send({ op: 'pause', revision: copied.revision });
    assert.match((await read()).error, /stopped/);
    send(check);
    const complete = await read();
    assert.equal(complete.copies.verified, 128);
    assert.equal(complete.importResult, undefined);
    assert.equal(complete.revision, copied.revision);
  },
);

test(
  'note saves during copy share one revision and keep partial folders invisible',
  { timeout: 30000 },
  async (t) => {
    const base = fs.mkdtempSync(join(tmpdir(), 'home-concurrent-'));
    const dir = join(base, 'home'),
      source = join(base, 'transfer');
    fs.mkdirSync(dir);
    fs.mkdirSync(source);
    for (let n = 0; n < 180; n++)
      fs.writeFileSync(join(source, n + '.txt'), 'body' + n);
    let active = true,
      checks,
      note,
      revision;
    const home = await startHome(runtime, dir, {
      progress(done, total) {
        if (!total || done !== 2) return;
        checks = (async () => {
          const saved = await home.request({
            op: 'edit',
            id: note,
            revision,
            windowed: true,
            value: 'First save',
          });
          const url = new URL(home.url);
          const post = (rev, text) =>
            fetch(url.origin + '/api/files', {
              method: 'POST',
              headers: {
                Authorization: 'Bearer ' + url.hash.slice(1),
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                op: 'edit',
                id: note,
                revision: rev,
                text,
              }),
            });
          const stale = await post(revision, 'Conflict');
          const result = await post(saved.revision, 'Second save');
          const snapshot = await result.json();
          const view = await home.navigate({
            op: 'map',
            id: 6,
            v: 1,
            windowed: true,
            focus: note,
          });
          return {
            saved,
            snapshot,
            view,
            active,
            stale: stale.status,
            status: result.status,
          };
        })().catch((error) => ({ error }));
      },
    });
    t.after(async () => {
      await home.close();
      fs.rmSync(base, { recursive: true, force: true });
    });
    const initial = await home.request({ op: 'read' }),
      id = initial.rows[0].id;
    const created = await home.request({
      op: 'create',
      id,
      revision: initial.revision,
      value: { title: 'Journal', description: 'Start' },
    });
    note = created.focus;
    const review = await home.request({
      op: 'inspect',
      id,
      windowed: true,
      revision: created.revision,
      value: {
        folder: true,
        urls: [require('node:url').pathToFileURL(source).href],
      },
    });
    revision = review.revision;
    const final = await home.request({
      op: 'migrate',
      windowed: true,
      revision,
      id,
    });
    active = false;
    assert.ifError(final.error);
    const result = await checks;
    assert.ifError(result.error);
    assert.ifError(result.saved.error);
    assert.ok(result.active);
    assert.equal(result.stale, 409);
    assert.equal(result.status, 200);
    assert.equal(result.snapshot.items.length, 2);
    assert.equal(
      result.snapshot.items.find((x) => x.id === note).text,
      'Second save',
    );
    assert.ok(!result.view.result.nodes.some((n) => n.title === 'transfer'));
    assert.equal(final.rows.length, 183);
    assert.equal(
      final.rows.find((r) => r.id === note).description,
      'Second save',
    );
  },
);

test('browser shelves and Atlas use bounded authenticated reads, preserve tags and hide deleted selections', async (t) => {
  const { home, url, headers, get } = await session(t);
  const origin = url.origin;
  const source = fs.mkdtempSync(join(tmpdir(), 'home-shelf-'));
  t.after(() => fs.rmSync(source, { recursive: true, force: true }));
  for (let i = 0; i < 108; i++)
    fs.writeFileSync(join(source, 'Entry ' + i + '.txt'), 'Body ' + i);
  const initial = await get(),
    root = initial.items[0].id;
  const plan = await home.request({
    op: 'inspect',
    id: root,
    windowed: true,
    revision: initial.revision,
    value: {
      folder: true,
      urls: [require('node:url').pathToFileURL(source).href],
    },
  });
  assert.ifError(plan.error);
  const copy = await home.request({
    op: 'migrate',
    windowed: true,
    id: root,
    revision: plan.revision,
  });
  assert.ifError(copy.error);
  for (const route of ['shelf', 'atlas', 'destinations']) {
    assert.equal((await fetch(origin + '/api/' + route)).status, 401);
    assert.equal(
      (await fetch(origin + '/api/' + route + '?start=-1', { headers })).status,
      400,
    );
  }
  const request = async (path, input, status = 200) => {
    const response = await fetch(origin + '/api/' + path, {
      headers,
      method: input ? 'POST' : 'GET',
      body: input && JSON.stringify(input),
    });
    assert.equal(response.status, status);
    if (status === 200) return response.json();
  };
  const top = await request('shelf');
  assert.equal(top.items.length, 2);
  const parent = top.shelf.ids[0];
  const compact = (start) =>
    request('atlas?compact=1&id=' + parent + '&start=' + start);
  const head = await compact(0),
    tail = await compact(96);
  assert.equal(head.shelf.total, 108);
  assert.equal(head.shelf.ids.length, 24);
  assert.equal(tail.shelf.ids.length, 12);
  assert.ok(tail.shelf.ids.every((id) => !head.shelf.ids.includes(id)));
  assert(head.items.length <= 26);
  assert(!JSON.stringify(head).includes(source));
  const first = await request('shelf?id=' + parent);
  const last = await request('shelf?id=' + parent + '&start=96');
  assert.equal(first.shelf.ids.length, 96);
  assert.equal(last.shelf.ids.length, 12);
  assert.ok(last.shelf.ids.every((x) => !first.shelf.ids.includes(x)));
  const list = { op: 'list', folder: parent, start: 0, query: '' };
  const choices = await request('visit-file', list);
  const more = await request('visit-file', { ...list, start: 96 });
  assert.equal(choices.parent, root);
  assert.deepEqual(
    choices.items.map((file) => file.id),
    first.shelf.ids,
  );
  assert.deepEqual(
    more.items.map((file) => file.id),
    last.shelf.ids,
  );
  assert(!JSON.stringify(choices).includes(source));
  assert(!JSON.stringify(choices).includes('Body '));
  const id = last.shelf.ids[0];
  await request('visit-file', { ...list, folder: id }, 409);
  const input = {
    op: 'syncTags',
    text: 'Dawn, #dawn',
    id,
    parent,
    revision: top.revision,
  };
  const saved = await request('shelf', input);
  await request('shelf', input, 409);
  const filtered = await request('shelf?query=%23dawn');
  assert.deepEqual(filtered.shelf.ids, [id]);
  const tagged = await request('visit-file', { ...list, query: '#dawn' });
  assert.deepEqual(
    tagged.items.map((item) => item.id),
    [id],
  );
  const file = more.items[0];
  await request(
    'visit-file',
    {
      op: 'read',
      id,
      revision: more.revision,
      name: file.name,
      size: file.size,
    },
    409,
  );
  const graph = await request('atlas?id=' + id);
  assert.equal(graph.detail.id, id);
  assert.deepEqual(graph.detail.tags, ['dawn']);
  assert.equal(graph.detail.location, require('node:path').basename(source));
  assert.ok(!JSON.stringify(graph).includes(source));
  const phone = await request('atlas?compact=1&id=' + id);
  assert.deepEqual(phone.detail.ancestors, graph.detail.ancestors);
  assert.equal(phone.detail.ancestors.at(-1).id, parent);
  for (const field of ['created', 'updated', 'mimeType', 'modified'])
    assert.equal(phone.detail[field], graph.detail[field], field);
  assert.ok(Date.parse(phone.detail.created));
  assert.ok(!JSON.stringify(phone).includes(source));
  assert.ok(!JSON.stringify(phone).includes('Body '));
  await request('atlas', { op: 'trash', id }, 405);
  await request('shelf', { op: 'migrate', id, revision: saved.revision }, 400);
  const trash = await request('shelf', {
    op: 'trash',
    id,
    parent,
    revision: saved.revision,
  });
  const after = await request('atlas?id=' + id);
  assert.ok(!after.nodes.some((node) => node.id === id));
  assert.notEqual(after.detail.id, id);
  await request('shelf', {
    op: 'restore',
    id,
    parent,
    revision: trash.revision,
  });
  assert.deepEqual((await request('shelf?query=%23dawn')).shelf.ids, [id]);
});

async function phoneSession(
  t,
  { manage = false, driveClient, devicesChanged, offerDisplay } = {},
) {
  const https = require('node:https');
  const { createHash } = require('node:crypto');
  const dir = fs.mkdtempSync(join(tmpdir(), 'home-pair-'));
  let home;
  t.after(async () => {
    await home?.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const launch = async () => {
    home = await startHome(runtime, dir, {
      loopbackPairing: true,
      offerDisplay,
      devicesChanged,
      driveClient,
    });
  };
  await launch();
  async function devices(body) {
    const url = new URL(home.url);
    const res = await fetch(url.origin + '/api/devices', {
      method: body ? 'POST' : 'GET',
      body: body && JSON.stringify(body),
      headers: {
        Authorization: 'Bearer ' + url.hash.slice(1),
        'Content-Type': 'application/json',
      },
    });
    assert.equal(res.status, 200);
    return res.json();
  }
  const invite = await devices({
    op: 'invite',
    host: '127.0.0.1',
    name: 'Phone',
    manage,
    edit: true,
  });
  const [, host, port, pin, code] = invite.code.split(':');
  function call(path, token, data, ticket, head = false, range) {
    return new Promise((resolve, reject) => {
      const r = https.request(
        {
          host,
          port,
          path,
          method: head ? 'HEAD' : data ? 'POST' : 'GET',
          rejectUnauthorized: false,
          agent: false,
          headers: {
            ...(range ? { Range: range } : {}),
            ...(ticket ? { 'X-Home-History': ticket } : {}),
            Authorization: 'Bearer ' + token,
            'Content-Type': 'application/json',
          },
        },
        (res) => {
          let body = '';
          res.on('data', (c) => (body += c));
          res.on('end', () =>
            resolve({
              status: res.statusCode,
              ...(range ? { body, range: res.headers['content-range'] } : body ? JSON.parse(body) : {}),
            }),
          );
        },
      );
      r.on('error', reject);
      r.on('socket', (s) =>
        s.once('secureConnect', () => {
          if (
            createHash('sha256')
              .update(s.getPeerCertificate().raw)
              .digest('hex') !== pin
          )
            return r.destroy(Error('wrong certificate'));
          r.end(data ? JSON.stringify(data) : undefined);
        }),
      );
    });
  }

  return {
    get home() {
      return home;
    },
    dir,
    devices,
    call,
    host,
    code,
    restart: async () => {
      await home.close();
      await launch();
    },
  };
}
test('Atlas inspects current device grants only in local Settings without changing them', async (t) => {
  let changes = 0;
  const { home, dir, devices, code, call, host } = await phoneSession(t, {
    manage: true,
    devicesChanged: () => changes++,
  });
  const { ids } = await home.navigate({ v: 1, id: 1, op: 'hello' });
  const { revision } = await home.request({ op: 'read' });
  const inspect = async (extra = {}) =>
    (
      await home.navigate({
        v: 1,
        id: 2,
        op: 'atlasDevices',
        cruxId: ids.settings,
        revision,
        ...extra,
      })
    ).result;
  const empty = { revision, devices: [], pairAgain: false, sharing: false };
  // An outstanding invitation stays private and usable.
  assert.deepEqual(await inspect(), empty);
  assert.equal(changes, 0);
  const phone = await call('/api/pair', code, {});
  assert.equal(phone.status, 200);
  assert.equal(changes, 1);
  const path = join(dir, 'paired-devices.json');
  const before = fs.readFileSync(path);
  const expected = {
    ...empty,
    sharing: true,
    devices: [{ name: 'Phone', access: 'organize' }],
  };
  assert.deepEqual(await inspect(), expected);
  assert.deepEqual(await inspect({ input: { op: 'stop' } }), expected);
  for (const bad of [
    { revision: 'stale' },
    { cruxId: ids.smartHome },
    { cruxId: ids.home },
    { v: 0 },
  ])
    assert.deepEqual(await inspect(bad), { status: 'unavailable' });
  assert.equal(changes, 1);
  assert.deepEqual(fs.readFileSync(path), before);
  assert.equal((await call('/api/devices', phone.token)).status, 403);
  const another = await devices({ op: 'invite', host, name: 'Tablet' });
  assert.equal(
    (await call('/api/pair', another.code.split(':').at(-1), {})).status,
    200,
  );
  assert.equal(changes, 2);
  await devices({ op: 'revoke', id: another.devices[0].id });
  assert.equal(changes, 3);
  assert.deepEqual(await inspect(), {
    ...empty,
    sharing: true,
    devices: [{ name: 'Tablet', access: 'read' }],
  });
  await devices({ op: 'stop' });
  assert.equal(changes, 4);
  assert.deepEqual(await inspect(), empty);
});
test('Paired device labels use the private panel and never grant access or carry credentials', async (t) => {
  const session = await phoneSession(t);
  const grant = await session.call('/api/pair', session.code, {});
  assert.equal(grant.status, 200);
  const { locations } = await session.home.navigate({ v: 1, id: 1, op: 'hello' });
  const parent = locations.devices.split('/').at(-1);
  const path = join(session.dir, 'paired-devices.json');
  const saved = () => JSON.parse(fs.readFileSync(path, 'utf8'));
  const initial = saved();
  const [{ record, ...transport }] = initial.devices;
  const { readPortableContent } = require('./content.cjs');
  const { garden } = require('../../apps/home-desktop/garden-view/portable-content.cjs');
  const item = readPortableContent(garden(parent), record, 'paired-device');
  assert.equal(item.id, transport.id);
  assert.deepEqual(item.value, { name: 'Phone' });
  assert.equal(record.address, '/garden/' + parent + '/crux/' + item.id);
  assert.equal(record.dimension.type, 'garden');
  assert.equal(transport.name, undefined);
  assert.equal((await session.call('/api/devices', grant.token)).status, 403);

  // Simulate the earlier file. Adoption keeps the ID, scope and original
  // credentials. No new invitation is needed and no extra right is granted.
  const old = { ...initial, devices: [{ ...transport, name: 'Phone' }] };
  fs.writeFileSync(path, JSON.stringify(old));
  await session.restart();
  assert.deepEqual(saved(), initial);
  const roster = await session.devices();
  assert.equal(roster.devices[0].id, item.id);
  assert.equal(roster.devices[0].name, 'Phone');
  assert.equal((await session.call('/api/agenda', grant.token, { op: 'list' })).status, 403);
  await session.devices({ op: 'calendar', id: item.id, enabled: true });
  assert.equal((await session.call('/api/agenda', grant.token, { op: 'list' })).status, 200);
  assert.deepEqual(saved().devices[0].record, record);

  const foreign = saved();
  foreign.devices[0].record.dimension.sourceId = require('node:crypto').randomUUID();
  fs.writeFileSync(path, JSON.stringify(foreign));
  await session.restart();
  assert.deepEqual((await session.devices()).devices, []);
  assert.deepEqual(saved(), foreign);
});

test('a restored phone grant belongs to the issuing Home and owner', async (t) => {
  const first = await phoneSession(t);
  const second = await phoneSession(t);
  const grant = await first.call('/api/pair', first.code, {});
  assert.equal(grant.status, 200);
  const file = (profile) => join(profile.dir, 'paired-devices.json');
  const saved = fs.readFileSync(file(first), 'utf8');
  // Simulate restoring the wrong pairing file alongside another database.
  await first.devices({ op: 'stop' });
  await second.devices({ op: 'cancel' });
  const check = async (profile, data) => {
    fs.writeFileSync(file(profile), data, { mode: 0o600 });
    await profile.restart();
    const roster = await profile.devices();
    assert.equal(roster.active, false);
    assert.equal(roster.devices.length, 0);
    assert.equal(roster.pairAgain, true);
    assert.equal(roster.host, undefined);
    const { ids } = await profile.home.navigate({ v: 1, id: 1, op: 'hello' });
    const { revision } = await profile.home.request({ op: 'read' });
    const { result } = await profile.home.navigate({
      v: 1,
      id: 2,
      op: 'atlasDevices',
      cruxId: ids.settings,
      revision,
    });
    assert.deepEqual(result, {
      revision,
      devices: [],
      sharing: false,
      pairAgain: true,
    });
    assert.equal(fs.readFileSync(file(profile), 'utf8') === data, true);
  };
  await check(second, saved);
  // Either identity changing must invalidate an otherwise valid grant.
  const original = JSON.parse(saved);
  for (const key of ['authorId', 'homeId']) {
    await check(
      first,
      JSON.stringify({
        ...original,
        [key]: require('node:crypto').randomUUID(),
      }),
    );
  }
  delete original.authorId;
  delete original.homeId;
  await check(first, JSON.stringify(original));
  const invite = await first.devices({
    op: 'invite',
    host: first.host,
    name: 'New phone',
  });
  assert.equal(invite.pending, true);
  assert.equal(invite.devices.length, 0);
  await first.devices({ op: 'stop' });
  assert.equal(fs.existsSync(file(first)), false);
});

test('paired Atlas keeps the nearest three authorized folders and no note content', async (t) => {
  const { devices, call, code, host } = await phoneSession(t);
  const { token } = await call('/api/pair', code, {});
  const invitation = await devices({
    op: 'invite',
    name: 'Reader',
    host,
    edit: false,
  });
  const reader = await call('/api/pair', invitation.code.split(':').pop(), {});
  let page = await call('/api/shelf', token);
  let id = page.items[0].id;
  const folders = [];
  for (const title of ['Hidden by depth', 'Books', 'Field', 'Notes', 'Herons']) {
    const garden = title !== 'Herons';
    page = await call('/api/shelf', token, {
      op: 'create',
      revision: page.revision,
      title,
      id,
      garden,
      text: garden ? '' : 'Private body',
    });
    assert.equal(page.status, 200);
    id = page.focus;
    assert.ok(id);
    if (garden) folders.push({ id, title });
  }
  const read = (key) => call('/api/atlas?compact=1&id=' + key, reader.token);
  const matches = await call('/api/note-targets?query=Herons', reader.token);
  assert.equal(matches.status, 200);
  assert.equal(matches.items[0].id, id);
  assert.equal(matches.items[0].location, 'Books › Field › Notes');
  assert.doesNotMatch(JSON.stringify(matches), /Hidden by depth|Private body/);
  const leaf = await read(id);
  assert.equal(leaf.status, 200);
  assert.deepEqual(leaf.detail.ancestors, folders.slice(-3));
  assert.equal(leaf.detail.note, true);
  assert.doesNotMatch(JSON.stringify(leaf), /Hidden by depth|Private body/);
  for (const folder of leaf.detail.ancestors) {
    const result = await read(folder.id);
    assert.equal(result.focus, folder.id);
    assert.equal(result.items[0].title, folder.title);
    assert.equal(result.detail.children, 1);
  }
});

test('revocation takes effect during a paired Atlas inspection', (t) =>
  revokeDuringRead(t, false));
test('revocation hides an in-flight folder, its contents and the return to Atlas', (t) =>
  revokeDuringRead(t, true));

async function revokeDuringRead(t, folder) {
  const { devices, call, code, host } = await phoneSession(t);
  const { token } = await call('/api/pair', code, {});
  const invite = await devices({
    op: 'invite',
    name: 'Other phone',
    host,
    edit: false,
  });
  const reader = await call('/api/pair', invite.code.split(':').pop(), {});
  const shelf = await call('/api/shelf', token);
  const parent = await call('/api/shelf', token, {
    op: 'create',
    id: shelf.items[0].id,
    title: 'Trip',
    garden: true,
    text: '',
    revision: shelf.revision,
  });
  assert.ok(parent.focus);
  const { focus } = await call('/api/shelf', token, {
    op: 'create',
    id: parent.focus,
    title: 'Private subject',
    garden: false,
    text: 'Draft',
    revision: parent.revision,
  });
  assert.ok(focus);
  const meta = '/api/atlas?compact=1&id=' + focus;
  const address = folder ? '/api/shelf?view=files&id=' + parent.focus : meta;
  assert.equal((await call(meta, token)).items[0].title, 'Private subject');
  const prototype = require(runtime).LocalGraphRuntime.prototype;
  const method = folder ? 'all' : 'get';
  const read = prototype[method];
  const started = Promise.withResolvers(),
    resume = Promise.withResolvers();
  // Stop after reading the item but before constructing the HTTP response.
  t.mock.method(prototype, method, async function (sql, values) {
    const row = await read.call(this, sql, values);
    const reached = folder
      ? row.some((r) => r.id === focus && r.title === 'Private subject')
      : row?.title === 'Private subject' && Object.hasOwn(row, 'descendants');
    if (reached) {
      started.resolve();
      await resume.promise;
    }
    return row;
  });
  const reading = call(address, token);
  const timeout = AbortSignal.timeout(5000);
  const deadline = new Promise((_, reject) =>
    timeout.addEventListener(
      'abort',
      () => reject(Error('Revocation blocked by the active read')),
      { once: true },
    ),
  );
  try {
    await Promise.race([
      started.promise,
      deadline,
      reading.then(() => assert.fail('Did not hold the inspection')),
    ]);
    const result = await Promise.race([
      devices({ op: 'revoke', id: invite.devices[0].id }),
      deadline,
    ]);
    assert.equal(result.devices.length, 1);
  } finally {
    resume.resolve();
  }
  assert.deepEqual(await reading, { status: 403 });
  assert.deepEqual(await call(address, token), { status: 403 });
  assert.deepEqual(await call(meta, token), { status: 403 });
  assert.equal(
    (await call(meta, reader.token)).items[0].title,
    'Private subject',
  );
  if (folder)
    assert.deepEqual((await call(address, reader.token)).shelf.ids, [focus]);
}

test('a Files manager on a paired phone cannot control even one call invitation', async (t) => {
  const offers = [];
  const { call, code } = await phoneSession(t, {
    manage: true, offerDisplay: packet => offers.push(packet),
  });
  const { token } = await call('/api/pair', code, {});
  assert.ok(token);
  for (const body of [{ op: 'status' }, { op: 'check', approved: true }])
    assert.equal((await call('/api/visit-forwarder', token, body)).status, 403);
  for (const op of ['setup', 'configure', 'forget', 'status', 'start', 'verify', 'stop'])
    assert.equal((await call('/api/visit-service', token, { op })).status, 403);
  for (const op of ['tvLink','tvControl','tvRequest','tvVisit','tvPlayback'])
    assert.equal((await call('/api/visit-contacts', token, {op, action:'hosts'})).status,403);
  for (const action of ['start', 'incomingBoth', 'confirmVideo']) {
    const response = await call('/api/visit-contacts', token, {
      op: 'callRequest', id: 'a'.repeat(32), action,
    });
    assert.equal(response.status, 403);
  }
  assert.deepEqual(offers, []);
});

test('phone grants are scoped, one-use and revocable across restarts', async (t) => {
  const { devices, call, host, code, restart } = await phoneSession(t);
  const { token } = await call('/api/pair', code, {});
  assert.ok(token);
  assert.equal((await call('/api/pair', code, {})).status, 403);
  assert.equal((await call('/api/devices', token)).status, 403);
  assert.equal((await call('/api/account',token,{op:'status'})).status,403);
  assert.equal((await call('/api/drop', token, {})).status, 403);
  const shelf = await call('/api/shelf', token);
  const make = {
    op: 'create',
    id: shelf.items[0].id,
    title: 'Moon',
    garden: false,
    text: 'first',
    revision: shelf.revision,
  };
  const created = await call('/api/shelf', token, make);
  assert.equal(created.status, 200);
  const edit = {
    op: 'edit',
    id: created.focus,
    text: 'second',
    revision: created.revision,
  };
  assert.equal((await call('/api/shelf', token, edit)).status, 200);
  assert.equal((await call('/api/shelf', token, edit)).status, 409);
  await restart();
  assert.equal((await call('/api/shelf', token)).items[1].text, 'second');
  const second = await devices({
    op: 'invite',
    name: 'Reader',
    host,
    edit: false,
    manage: true,
  });
  const reader = await call('/api/pair', second.code.split(':').pop(), {});
  assert.equal(reader.manage, false);
  assert.equal((await call('/api/shelf', reader.token, edit)).status, 403);

  const rights = await devices({
    op: 'invite',
    name: 'Organizer',
    host,
    edit: true,
    manage: true,
  });
  const full = await call('/api/pair', rights.code.split(':').pop(), {});
  assert.equal(full.manage, true);
  const owner = full.token;
  const root = make.id,
    id = edit.id;
  for (const restricted of [reader.token, token]) {
    for (const op of ['rename', 'move', 'trash', 'restore']) {
      assert.equal(
        (await call('/api/shelf', restricted, { op, id })).status,
        403,
      );
    }
    assert.equal(
      (await call('/api/destinations?id=' + root, restricted)).status,
      403,
    );
    assert.equal((await call('/api/trash', restricted)).status, 403);
  }
  assert.equal((await call('/api/files', owner)).status, 403);
  assert.equal((await call('/api/devices', owner)).status, 403);
  const read = (q = '') => call('/api/shelf?view=files&' + q, owner);
  let page = await read('query=SECOND');
  assert.deepEqual(page.shelf.ids, [id]);
  const save = async (op, fields = {}) => {
    const next = await call('/api/shelf', owner, {
      op,
      id,
      parent: root,
      revision: page.revision,
      ...fields,
    });
    assert.equal(next.status, 200, op);
    page = next;
  };
  await save('syncTags', { text: 'Dawn, field-notes' });
  assert.deepEqual((await read('query=%23dawn')).shelf.ids, [id]);
  await save('rename', { title: 'First light' });
  const graph = await call('/api/atlas?id=' + id, reader.token);
  assert.equal(graph.detail.title, 'First light');
  assert.equal(graph.window.focus, id);
  const compact = await call('/api/atlas?compact=1&id=' + id, owner);
  assert.equal(compact.detail.note, true);
  assert.equal(compact.items[0].id, id);
  assert(compact.items.some((n) => n.id === root));

  await save('create', {
    id: root,
    garden: true,
    title: 'Observatory',
    text: '',
  });
  const folder = (
    await call('/api/destinations?id=' + root + '&exclude=' + id, owner)
  ).directory.items.find((d) => d.title === 'Observatory').id;
  await save('move', { to: folder });
  assert.deepEqual((await read('id=' + folder)).shelf.ids, [id]);
  await save('move', { parent: folder, to: root });
  await save('trash');
  await read();
  assert.deepEqual((await call('/api/trash', owner)).items, [
    { id, parent: root, title: 'First light' },
  ]);
  assert.deepEqual((await read('query=second')).shelf.ids, []);
  await restart();
  const bin = await call('/api/trash', owner);
  assert.deepEqual(bin.items, [{ id, parent: root, title: 'First light' }]);
  page = bin;
  await save('restore');
  assert.deepEqual((await read('query=%23dawn')).shelf.ids, [id]);
  assert.deepEqual((await call('/api/trash', owner)).items, []);
  const reveal = '/api/shelf?view=files&id=' + root + '&reveal=' +
    encodeURIComponent('/garden/' + root + '/crux/' + id);
  assert.equal((await call(reveal, token)).shelf?.revealed, id);
  for (const extra of ['&start=96', '&query=light', '&reveal=x', '?growth=' + id])
    assert.deepEqual(await call(reveal + extra, token), { status: 400 });
  for (const extra of ['?gate=' + id, '?growth=' + id])
    assert.deepEqual(await call(reveal + encodeURIComponent(extra), token), { status: 404 });
  assert.deepEqual(await call(reveal.replace('id=' + root, 'id=' + id), token), { status: 404 });
  // Revisit the same saved addresses on the revoked device and one that
  // still has access. Denial must carry no details, counts or relationships.
  const addresses = [
    reveal,
    '/api/atlas?id=' + id,
    '/api/atlas?compact=1&id=' + id,
    '/api/atlas?place=1&compact=1&address=' +
      encodeURIComponent('/garden/' + root + '/crux/' + id + '?gate=' + root),
    '/api/shelf?view=files&query=%23dawn',
    '/api/note-targets?query=First%20light',
  ];
  const revisit = async (credential) => {
    for (const address of addresses) {
      const result = await call(address, credential);
      assert.equal(result.status, 200);
      if (address.includes('compact=1')) assert.equal(result.items[0].id, id);
      else if (address.startsWith('/api/atlas'))
        assert.equal(result.detail.title, 'First light');
      else if (address.startsWith('/api/note-targets')) {
        assert.equal(result.items[0].id, id);
        assert.equal(result.items[0].title, 'First light');
        assert.equal(result.items[0].kind, 'note');
        assert.equal(result.items[0].text, undefined);
      } else if (address === reveal) {
        assert.equal(result.focus, root);
        assert.equal(result.shelf.revealed, id);
        assert.ok(result.shelf.ids.includes(id));
      } else assert.deepEqual(result.shelf.ids, [id]);
    }
  };
  await revisit(token);
  await devices({ op: 'revoke', id: second.devices[0].id });
  const denied = async () => {
    for (const address of ['/api/shelf', ...addresses])
      assert.deepEqual(await call(address, token), { status: 403 });
    await revisit(reader.token);
  };
  await denied();
  await restart();
  await denied();
  await devices({ op: 'stop' });
  assert.equal((await devices()).active, false);
});

test('browser drop imports binary trees from bytes only and rejects stale or unsafe paths', async (t) => {
  const { url, headers, get, home } = await session(t);
  const { revision, items } = await get();
  const drop = (path, rev = revision, visit = false) =>
    fetch(url.origin + '/api/drop', {
      method: 'POST',
      headers: {
        ...headers, 'Content-Type': 'application/octet-stream',
        ...(visit ? { 'X-Garden-Visit': 'single' } : {}),
      },
      body: Buffer.concat([
        Buffer.from(
          JSON.stringify({
            id: items[0].id,
            revision: rev,
            files: [
              { path, size: 4 },
              { path: 'empty.txt', size: 0 },
            ],
          }) + '\n',
        ),
        Buffer.from([0, 255, 60, 10]),
      ]),
    });
  for (const path of [
    '../outside',
    '/abs',
    'dir/../../x',
    '.hidden',
    'file://host',
  ])
    assert.equal((await drop(path)).status, 400);
  // A visit save cannot smuggle a batch through the single-file path.
  assert.equal((await drop('Light.bin', revision, true)).status, 400);
  assert.equal((await drop('Film/Light.bin')).status, 201);
  assert.equal((await drop('Again')).status, 409);
  const state = await home.request({ op: 'read' });
  assert.equal(state.rows.find((x) => x.title === 'Light.bin').size, 4);
  assert.equal(state.rows.find((x) => x.title === 'empty.txt').size, 0);
  assert.equal(state.migration, null);
});

test('the Home clock watches metadata on the owner without auto-copying or exposing a folder to HTTP', async (t) => {
  const base = fs.mkdtempSync(join(tmpdir(), 'watch-test-'));
  const dir = join(base, 'owner'),
    folder = join(base, 'watched-location'),
    file = join(folder, 'A.txt');
  fs.mkdirSync(dir);
  fs.mkdirSync(folder);
  fs.writeFileSync(file, 'river');
  let home,
    tick,
    updates = 0;
  const open = async () => {
    home = await startHome(runtime, dir, {
      scheduleFolderCheck: (fn, ms) => {
        assert.equal(ms, 900000);
        tick = fn;
        return { unref() {} };
      },
      changed: () => updates++,
    });
  };
  t.after(async () => {
    await home?.close();
    fs.rmSync(base, { recursive: true, force: true });
  });
  await open();
  const read = () => home.request({ op: 'read', windowed: true });
  const id = (await read()).rows[0].id;
  const send = async (op, value) => {
    const state = await home.request({
      op,
      id,
      windowed: true,
      revision: (await read()).revision,
      value,
    });
    assert.ifError(state.error);
    return state;
  };
  const review = () => send('inspect', { folder: 'watched' });
  const waitStatus = async (state) => {
    for (let i = 0; i < 100; i++) {
      if ((await read()).watch?.state === state) return;
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.fail('Did not reach ' + state);
  };
  await tick();
  assert.equal((await read()).watch, null);
  await send('inspect', {
    folder: 'incoming',
    urls: [require('node:url').pathToFileURL(folder).href],
  });
  const first = await send('migrate', { watch: true });
  assert.equal(first.watch.state, 'current');
  await tick();
  assert.equal(updates, 0);
  fs.writeFileSync(file, 'changed');
  await Promise.all([tick(), tick()]);
  assert.equal(updates, 1);
  await waitStatus('changed');
  const status = await read();
  assert.equal(status.revision, first.revision);
  assert.equal(status.migration, null);
  assert.deepEqual(status.rows, first.rows);
  const url = new URL(home.url),
    headers = { Authorization: 'Bearer ' + url.hash.slice(1) };
  const web = await fetch(url.origin + '/api/files', { headers }).then((r) =>
    r.json(),
  );
  assert.ok(!('watch' in web));
  assert.ok(!JSON.stringify(web).includes(base));
  for (const op of ['unwatch', 'inspect', 'migrate']) {
    const denied = await fetch(url.origin + '/api/files', {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        op,
        id,
        revision: web.revision,
        value: { folder: 'watched' },
      }),
    });
    assert.ok(denied.status >= 400);
  }
  await home.close();
  await open();
  await waitStatus('changed');
  assert.equal((await review()).migration.incoming.changed, 1);
  await send('cancel');
  await tick();
  await waitStatus('changed');
  await review();
  await send('migrate');
  await tick();
  await waitStatus('current');
  fs.renameSync(folder, join(base, 'before'));
  await tick();
  await waitStatus('unavailable');
  fs.symlinkSync(join(base, 'before'), folder, 'dir');
  await tick();
  await waitStatus('unavailable');
  fs.unlinkSync(folder);
  fs.renameSync(join(base, 'before'), folder);
  await tick();
  await waitStatus('current');
  fs.writeFileSync(file, 'later');
  await Promise.all([tick(), send('unwatch')]);
  assert.equal((await read()).watch, null);
  await home.close();
  await open();
  await tick();
  assert.equal((await read()).watch, null);
  assert.equal(
    (await read()).rows.filter((r) => r.title === 'A.txt').length,
    2,
  );
});

test('a reviewed Dropbox page becomes ordinary Library files in the packaged Home API, never an HTTP account control', async (t) => {
  const sha = (data) =>
    require('node:crypto').createHash('sha256').update(data).digest();
  const body = Buffer.from('From the cloud');
  const entry = {
    '.tag': 'file',
    id: 'id:privateObject',
    name: 'Foam.txt',
    path_display: '/Foam.txt',
    size: body.length,
    rev: 'afeffeaaaac',
    content_hash: sha(sha(body)).toString('hex'),
  };
  let calls = 0,
    reads = 0;
  const dropboxClient = {
    identity: 'dropbox:dbid:privateAccount:home:734',
    account: async () => ({
      account_id: 'dbid:privateAccount',
      root_info: { home_namespace_id: '734' },
    }),
    async list() {
      calls++;
      return {
        entries: [
          entry,
          { '.tag': 'deleted', path_lower: '/only-for-owner.txt' },
        ],
        has_more: false,
        cursor: 'unpublished-cursor',
      };
    },
    metadata: async () => entry,
    read: async () => {
      reads++;
      return { metadata: entry, body: [body] };
    },
  };
  const { home, get, post, restart } = await session(t, { dropboxClient });
  const initial = await get();
  const request = {
    op: 'inspect',
    id: initial.items[0].id,
    revision: initial.revision,
    value: { folder: 'dropbox' },
  };
  assert.ok((await post(request)).status >= 400);
  assert.equal(calls, 0);
  const reviewed = await home.request({ ...request, windowed: true });
  assert.ifError(reviewed.error);
  assert.equal(reviewed.migration.cloud.provider, 'Dropbox');
  assert.equal((await get()).items.length, initial.items.length);
  assert.equal(reviewed.migration.cloud.issue.path, 'only-for-owner.txt');
  const detail = await post({
    ...request,
    op: 'dropboxIssue',
    value: { review: reviewed.migration.cloud.review, index: 0 },
  });
  assert.ok(detail.status >= 400);
  assert.doesNotMatch(
    JSON.stringify(await get()),
    /only-for-owner|unpublished-cursor|privateAccount/,
  );
  const value = {
    approve: reviewed.migration.cloud.review,
    downloadBytes: body.length,
    keepLocal: true,
  };
  assert.ok((await post({ ...request, op: 'migrate', value })).status >= 400);
  assert.equal(reads, 0);
  const result = await home.request({
    value,
    op: 'migrate',
    id: request.id,
    windowed: true,
    revision: reviewed.revision,
  });
  assert.ifError(result.error);
  assert.equal(reads, 1);
  assert.equal(result.migration, null);
  const observed = await get();
  const original = observed.items.find((i) => i.title === 'Foam.txt');
  assert.ok(original);
  assert.equal(
    observed.items.find((i) => i.id === original.parent).title,
    'Dropbox',
  );
  assert.doesNotMatch(
    JSON.stringify(observed),
    /privateObject|privateAccount|unpublished-cursor|staging/,
  );
  const reopened = await restart();
  assert.ok((await reopened.get()).items.some((i) => i.id === original.id));
  assert.equal(calls, 1);
});

test('owner Dropbox transport renews one grant and pins the personal namespace across review, copy and cursor reset', async (t) => {
  const { connectDropbox } = require(join(runtime, 'home.cjs'));
  const { client, file, page, reads, cursors } =
    require('./dropbox-fixture.cjs').dropboxFixture();
  const item = file('a', 'Autumn.txt', 'amber');
  page('first', [item]);
  let clock = 0,
    renewals = 0,
    token = 'sample-access',
    label = '100',
    reset = false;
  const grant = {
    access_token: token,
    refresh_token: 'sample-renew',
    scope: 'account_info.read files.metadata.read files.content.read',
    expires_in: 120,
  };
  const calls = [];
  async function request(url, options) {
    const { headers, body, signal } = options;
    assert.equal(options.redirect, 'error');
    assert.equal(options.method, 'POST');
    assert.equal(options.credentials, 'omit');
    assert.equal(signal.aborted, false);
    calls.push(url);
    if (url === 'https://api.dropboxapi.com/oauth2/token') {
      assert.equal(headers.Authorization, undefined);
      const args = new URLSearchParams(body);
      assert.equal(args.get('client_id'), 'sample');
      assert.equal(args.get('grant_type'), 'refresh_token');
      assert.equal(args.get('refresh_token'), 'sample-renew');
      token = 'sample-new-' + ++renewals;
      return Response.json({ access_token: token, expires_in: 120 });
    }
    assert.equal(headers.Authorization, 'Bearer ' + token);
    assert.equal(headers['Dropbox-API-Path-Root'], '{".tag":"home"}');
    if (url === 'https://content.dropboxapi.com/2/files/download') {
      assert.equal(body, undefined);
      const args = JSON.parse(headers['Dropbox-API-Arg']);
      assert.deepEqual(args, { path: item.id, rev: item.rev });
      const r = await client.read(args);
      return new Response(r.body, {
        headers: {
          'Dropbox-API-Result': JSON.stringify(r.metadata),
          'Content-Length': '5',
        },
      });
    }
    const args = JSON.parse(body);
    switch (url) {
      case 'https://api.dropboxapi.com/2/users/get_current_account':
        assert.equal(args, null);
        return Response.json({
          account_id: 'dbid:synthetic',
          root_info: { home_namespace_id: label },
        });
      case 'https://api.dropboxapi.com/2/files/list_folder':
        assert.deepEqual(args, {
          path: '',
          recursive: true,
          include_deleted: true,
          limit: 500,
        });
        return Response.json(await client.list(args));
      case 'https://api.dropboxapi.com/2/files/list_folder/continue':
        assert.deepEqual(args, { cursor: 'first' });
        assert.ok(reset);
        return Response.json({ error: { '.tag': 'reset' } }, { status: 409 });
      case 'https://api.dropboxapi.com/2/files/get_metadata':
        assert.deepEqual(args, { path: item.id, include_deleted: false });
        return Response.json(await client.metadata(args.path));
      default:
        throw Error('unexpected route');
    }
  }
  const reader = await connectDropbox({
    grant,
    clientId: 'sample',
    request,
    now: () => clock,
  });
  const { home } = await session(t, { dropboxClient: reader });
  const initial = await home.request({ op: 'read' });
  const id = initial.rows[0].id;
  const inspect = (revision) =>
    home.request({ op: 'inspect', id, revision, value: { folder: 'dropbox' } });
  const review = await inspect(initial.revision);
  assert.ifError(review.error);
  assert.deepEqual(reads, []);
  assert.doesNotMatch(JSON.stringify(review), /sample-|synthetic|dbid:/);
  clock = 110000;
  await Promise.all([reader.account(), reader.account()]);
  assert.equal(renewals, 1);
  const copied = await home.request({
    op: 'migrate',
    id,
    revision: review.revision,
    value: { approve: review.migration.cloud.review, downloadBytes: item.size },
  });
  assert.ifError(copied.error);
  assert.deepEqual(reads, [item.id]);
  assert.equal(copied.rows.at(-1).title, 'Autumn.txt');
  reset = true;
  page('second', [item]);
  const renewed = await inspect(copied.revision);
  assert.ifError(renewed.error);
  assert.equal(renewed.migration.cloud.restarted, true);
  assert.equal(renewed.migration.bytes, 0);
  assert.deepEqual(cursors, [null, null]);
  label = '200';
  clock = 220000;
  const n = calls.length;
  await assert.rejects(reader.metadata(item.id), /Reconnect/);
  assert.equal(renewals, 2);
  assert.deepEqual(calls.slice(n), [
    'https://api.dropboxapi.com/oauth2/token',
    'https://api.dropboxapi.com/2/users/get_current_account',
  ]);
  await assert.rejects(reader.account(), /Reconnect/);
  assert.equal(calls.length, n + 2);
});

test('owner Dropbox transport refuses excess grants, redirects, denied access and unbound content without leaking credentials', async () => {
  const { connectDropbox } = require(join(runtime, 'home.cjs'));
  const scope = 'account_info.read files.metadata.read files.content.read';
  const grant = { scope, access_token: 'private-grant', expires_in: 3600 };
  const account = {
    account_id: 'dbid:synthetic',
    root_info: { home_namespace_id: '100' },
  };
  let response,
    calls = 0;
  const request = async () =>
    ++calls === 1 ? Response.json(account) : response();
  const create = (extra) =>
    connectDropbox({
      clientId: 'sample',
      grant: { ...grant, ...extra },
      request,
    });
  for (const scopes of [
    undefined,
    'account_info.read',
    scope + ' files.content.write',
  ])
    await assert.rejects(create({ scope: scopes }), /Reconnect/);
  assert.equal(calls, 0);
  const reader = await create();
  response = () => Response.redirect('https://example.invalid/private-grant');
  await assert.rejects(
    reader.list({}),
    /^Error: Could not verify the Dropbox response/,
  );
  response = () =>
    new Response('private-grant', { headers: { 'Dropbox-API-Result': '{}' } });
  await assert.rejects(
    reader.read({ path: 'id:a', rev: 'aabcdef123' }),
    /^Error: Could not verify the Dropbox response/,
  );
  response = () => {
    throw Error('private-grant');
  };
  await assert.rejects(
    reader.account(),
    /^Error: Could not verify the Dropbox response/,
  );
  response = () => new Response('private-grant', { status: 401 });
  await assert.rejects(reader.list({ cursor: 'abc' }), /Reconnect/);
  const n = calls;
  await assert.rejects(reader.account(), /Reconnect/);
  assert.equal(n, calls);
});

test('disconnecting the Dropbox reader aborts a pending stream and closes the session', async () => {
  const { connectDropbox } = require(join(runtime, 'home.cjs'));
  const grant = {
    scope: 'account_info.read files.metadata.read files.content.read',
    access_token: 'sample-ephemeral',
    expires_in: 3600,
  };
  const item = { id: 'id:a', rev: 'abced1234', size: 2 };
  let cancelled = false;
  const reader = await connectDropbox({
    grant,
    clientId: 'sample',
    request: async (url) => {
      if (url.endsWith('users/get_current_account'))
        return Response.json({
          account_id: 'dbid:sample',
          root_info: { home_namespace_id: '100' },
        });
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array([1]));
          },
          cancel() {
            cancelled = true;
          },
        }),
        { headers: { 'dropbox-api-result': JSON.stringify(item) } },
      );
    },
  });
  const { body } = await reader.read({ path: item.id, rev: item.rev });
  const stream = body[Symbol.asyncIterator]();
  assert.equal((await stream.next()).value.length, 1);
  reader.close();
  await assert.rejects(stream.next(), { name: 'AbortError' });
  assert.equal(cancelled, true);
  await assert.rejects(reader.account(), /Reconnect/);
});

test('Dropbox sign-in is native only, uses a one-time loopback callback and keeps access out of HTTP and SQLite', async (t) => {
  const {
    config,
    urls,
    callback,
    requests,
    reads,
    file,
    page,
    cursors,
    client,
  } = require('./dropbox-fixture.cjs').signInFixture();
  const options = { dropboxSignIn: config };
  const dir = fs.mkdtempSync(join(tmpdir(), 'home-signin-'));
  let local = await startHome(runtime, dir, options);
  t.after(async () => {
    await local.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const leak =
    /test-auth-code|test-auth-token|test-renewal-token|code_verifier|code_challenge/;
  const command = async (op, value = null, signal) => {
    const state = await local.request({ op: 'read' });
    const reply = await local.request(
      {
        op,
        revision: state.revision,
        id: state.rows[0].id,
        value,
        windowed: true,
      },
      signal,
    );
    assert.doesNotMatch(JSON.stringify(reply), leak);
    return reply;
  };
  const begin = () => command('connectDropbox');
  const inspect = () => command('inspect', { folder: 'dropbox' });
  const approve = (review) => ({
    approve: review.migration.cloud.review,
    downloadBytes: review.migration.bytes,
  });
  const connect = async () => {
    const waiting = await begin();
    assert.ifError(waiting.error);
    assert.equal(waiting.dropboxState, 'waiting');
    const result = await fetch(callback());
    assert.match(await result.text(), /Dropbox connected/);
    const connected = await command('read');
    assert.equal(connected.dropboxState, 'connected');
    assert.equal(connected.dropboxConnected, true);
  };
  const url = new URL(local.url);
  const http = async (op) =>
    fetch(url.origin + '/api/files', {
      method: op ? 'POST' : 'GET',
      headers: {
        Authorization: 'Bearer ' + url.hash.slice(1),
        'Content-Type': 'application/json',
      },
      body: op ? JSON.stringify({ op }) : undefined,
    });
  for (const op of ['connectDropbox', 'disconnectDropbox'])
    assert.ok((await http(op)).status >= 400);
  assert.ok((await command('connectDropbox', { clientId: 'injected' })).error);
  assert.equal(urls.length, 0);
  assert.equal((await begin()).dropboxState, 'waiting');
  const first = urls[0],
    params = first.searchParams;
  assert.equal(
    first.origin + first.pathname,
    'https://www.dropbox.com/oauth2/authorize',
  );
  assert.equal(params.get('code_challenge_method'), 'S256');
  assert.equal(params.has('code_verifier'), false);
  assert.equal(params.has('client_secret'), false);
  assert.equal(
    params.get('scope'),
    'account_info.read files.metadata.read files.content.read',
  );
  assert.equal(params.get('response_type'), 'code');
  assert.match(params.get('state'), /^[a-f0-9]{64}$/);
  assert.ok((await begin()).error);
  for (const scenario of ['state', 'duplicate', 'path', 'method']) {
    const bad = callback();
    if (scenario === 'state') bad.searchParams.set('state', 'wrong');
    if (scenario === 'duplicate')
      bad.searchParams.append('state', params.get('state'));
    if (scenario === 'path') bad.pathname = '/';
    const reply = await fetch(bad, {
      method: scenario === 'method' ? 'POST' : 'GET',
    });
    assert.equal(reply.status, 400);
    assert.equal(reply.headers.get('cache-control'), 'no-store');
    assert.doesNotMatch(await reply.text(), leak);
  }
  const denied = callback();
  denied.searchParams.set('error', 'access_denied');
  assert.match(await (await fetch(denied)).text(), /incomplete/);
  assert.equal((await command('read')).dropboxState, 'failed');
  assert.deepEqual(requests, []);
  await connect();
  assert.notEqual(urls.at(-1).searchParams.get('state'), params.get('state'));
  assert.ok((await http('disconnectDropbox')).status >= 400);
  assert.doesNotMatch(
    await (await http()).text(),
    /dropbox|test-auth|test-renewal/i,
  );
  page('signed-page', [file('a', 'Water.txt', 'drop')]);
  const review = await inspect();
  assert.ifError(review.error);
  assert.deepEqual(reads, []);
  const pause = new AbortController();
  pause.abort();
  const stopped = await command('migrate', approve(review), pause.signal);
  assert.equal(stopped.migration.started, true);
  assert.equal((await command('disconnectDropbox')).dropboxConnected, false);
  assert.ok((await command('migrate')).error);
  await local.close();
  for (const name of fs
    .readdirSync(dir)
    .filter((name) => name.startsWith('files.db')))
    assert.doesNotMatch(
      fs.readFileSync(join(dir, name)).toString('latin1'),
      leak,
    );
  local = await startHome(runtime, dir, options);
  const pending = await command('read');
  assert.equal(pending.dropboxState, 'available');
  assert.equal(pending.migration.started, true);
  assert.ok((await command('migrate')).error);
  const original = client.account;
  client.account = async () => ({
    account_id: 'dbid:different',
    root_info: { home_namespace_id: '100' },
  });
  await connect();
  assert.match((await command('migrate')).error, /original Dropbox account/);
  assert.deepEqual(reads, []);
  await command('disconnectDropbox');
  client.account = original;
  await connect();
  const saved = await command('migrate');
  assert.ifError(saved.error);
  assert.deepEqual(reads, ['id:a']);
  assert.equal(saved.rows.at(-1).title, 'Water.txt');
  const offline = await command('disconnectDropbox');
  assert.equal(offline.dropboxState, 'available');
  assert.equal(offline.rows.at(-1).title, 'Water.txt');
  assert.ok((await inspect()).error);
  await connect();
  page('next', []);
  assert.equal((await inspect()).migration.count, 0);
  assert.deepEqual(cursors, [null, 'signed-page']);
  await command('cancel');
});

test('Dropbox callback cancellation, expiry and repeated requests cannot install a late grant', async (t) => {
  const { config, urls, callback } =
    require('./dropbox-fixture.cjs').signInFixture();
  const request = config.request;
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  config.request = async (...args) => {
    const result = await request(...args);
    started.resolve();
    await release.promise;
    return result;
  };
  const { home } = await session(t, { dropboxSignIn: config });
  const state = await home.request({ op: 'read' });
  const cmd = (op) =>
    home.request({ op, id: state.rows[0].id, revision: state.revision });
  assert.equal((await cmd('connectDropbox')).dropboxState, 'waiting');
  const url = callback();
  const pending = fetch(url).catch(() => null);
  await started.promise;
  assert.equal((await fetch(url)).status, 400);
  assert.equal((await cmd('disconnectDropbox')).dropboxState, 'available');
  release.resolve();
  await pending;
  assert.equal((await cmd('read')).dropboxConnected, false);
  assert.equal(urls.length, 1);
  const other = await session(t, { dropboxSignIn: { ...config, timeout: 30 } });
  const initial = await other.home.request({ op: 'read' });
  await other.home.request({
    op: 'connectDropbox',
    id: initial.rows[0].id,
    revision: initial.revision,
  });
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(
    (await other.home.request({ op: 'read' })).dropboxState,
    'failed',
  );
  await assert.rejects(fetch(callback()));
});

test('Dropbox waits for Retry-After, retries one zero-delay read and never replays a consumed body', async () => {
  const { connectDropbox } = require(join(runtime, 'home.cjs'));
  const { config, file, page, requests } =
    require('./dropbox-fixture.cjs').signInFixture();
  const grant = {
    access_token: 'test-auth-token',
    scope: 'account_info.read files.metadata.read files.content.read',
    expires_in: 120,
  };
  const item = file('a', 'Snow.txt', 'snow');
  page('snow', [item]);
  let now = 0,
    delays = ['3', '0'],
    attempts = 0;
  const reader = await connectDropbox({
    clientId: config.clientId,
    grant,
    now: () => now,
    request: async (url, options) => {
      if (!url.endsWith('users/get_current_account')) {
        attempts++;
        if (delays.length)
          return new Response(null, {
            status: 429,
            headers: { 'retry-after': delays.shift() },
          });
      }
      return config.request(url, options);
    },
  });
  await assert.rejects(reader.list({}));
  assert.equal(reader.retrySeconds, 3);
  now = 2999;
  await assert.rejects(reader.account());
  assert.equal(requests.length, 1);
  now = 3000;
  assert.equal((await reader.list({})).cursor, 'snow');
  assert.equal(attempts, 3);
  delays = ['0', '0', '0'];
  await assert.rejects(reader.read({ path: item.id, rev: item.rev }));
  assert.equal(attempts, 5);
  assert.equal(reader.retrySeconds, 1);
  reader.close();
});

test('packaged --jitless Home completes a Dropbox connection and download through the native HTTPS path', async (t) => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'jitless-signin-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const script = `
    const assert=require('node:assert/strict');
    const fixture=require(process.argv[1]).offlineProvider();
    fixture.page('first',[fixture.file('a','Rain.txt','quiet')]);
    (async()=>{
      const home=await require(process.argv[2]+'/home.cjs').startHome(process.argv[2],process.argv[3],{dropboxSignIn:fixture.config});
      try{
        const send=async(op,value)=>{
          const current=await home.request({op:'read'});
          const reply=await home.request({op,value,id:current.rows[0].id,revision:current.revision});
          assert.ifError(reply.error);
          return reply;
        };
        assert.equal((await send('connectDropbox')).dropboxState,'waiting');
        assert.match(await fixture.complete(),/Dropbox connected/);
        const {migration}=await send('inspect',{folder:'dropbox'});
        assert.deepEqual(fixture.reads,[]);
        const copied=await send('migrate',{approve:migration.cloud.review,downloadBytes:migration.bytes});
        assert.deepEqual(fixture.reads,['id:a']);
        assert.equal(copied.rows.at(-1).title,'Rain.txt');
      }finally{await home.close()}
    })().catch(e=>{console.error(e);process.exitCode=1});
  `;
  await require('node:util').promisify(require('node:child_process').execFile)(
    process.execPath,
    [
      '--jitless',
      '-e',
      script,
      require.resolve('./dropbox-fixture.cjs'),
      runtime,
      dir,
    ],
    { timeout: 30000 },
  );
});

test('Dropbox pending exports survive a packaged service restart and stay private to the native owner', async (t) => {
  const { client, page, file, reads, cursors } =
    require('./dropbox-fixture.cjs').dropboxFixture();
  const { home, get, restart } = await session(t, { dropboxClient: client });
  const initial = await get();
  const id = initial.items[0].id;
  page(
    'private-token',
    [{ ...file('doc', 'Private.paper', 'body'), is_downloadable: false }],
    true,
  );
  const plan = await home.request({
    op: 'inspect',
    id,
    revision: initial.revision,
    value: { folder: 'dropbox' },
  });
  assert.ifError(plan.error);
  const copied = await home.request({
    op: 'migrate',
    id,
    revision: plan.revision,
    value: {
      approve: plan.migration.cloud.review,
      downloadBytes: 0,
      deferExports: 1,
    },
  });
  assert.ifError(copied.error);
  assert.equal(copied.migration, null);
  const reopened = await restart();
  const files = await reopened.get();
  assert.equal(files.items.length, initial.items.length);
  const request = {
    op: 'dropboxExports',
    id,
    revision: files.revision,
    value: { index: 0 },
  };
  const refused = await reopened.post(request);
  assert.ok(refused.status >= 400);
  assert.doesNotMatch(
    JSON.stringify(files) + (await refused.text()),
    /Private[.]paper|private-token/,
  );
  const report = await reopened.home.request(request);
  assert.ifError(report.error);
  assert.equal(report.total, 1);
  assert.equal(report.issue.path, 'Private.paper');
  assert.deepEqual(reads, []);
  assert.deepEqual(cursors, [null]);
});

async function driveSession(t) {
  const fixture = require('./drive-fixture.cjs').driveFixture();
  let current = await session(t, { driveClient: fixture.client });
  const initial = await current.get(),
    id = initial.items[0].id;
  let revision = initial.revision,
    cloud,
    bytes;
  const request = async (op, value, signal) => {
    const result = await current.home.request(
      { op, id, revision, value, windowed: true, shelf: { id, start: 0 } },
      signal,
    );
    revision = result.revision;
    return result;
  };
  const inspect = async () => {
    const plan = await request('inspect', { folder: 'drive' });
    assert.ifError(plan.error);
    ({ cloud, bytes } = plan.migration);
    assert.equal(cloud.provider, 'Google Drive');
    return plan.migration;
  };
  const approve = (extra = {}, signal) =>
    request(
      'migrate',
      { approve: cloud.review, downloadBytes: bytes, ...extra },
      signal,
    );
  const copy = async (extra) => {
    const result = await approve(extra);
    assert.ifError(result.error);
    assert.equal(result.migration, null);
    return result;
  };
  return {
    ...fixture,
    id,
    initial,
    inspect,
    approve,
    copy,
    request,
    http: () => current,
    restart: async () => {
      current = await current.restart();
      revision = (await current.get()).revision;
    },
  };
}
test('Drive owner captures a baseline before listing, preserves duplicate names, exports four formats and follows changes after restart', async (t) => {
  const {
    file,
    pages,
    inspect,
    copy,
    approve,
    reads,
    requests,
    restart,
    http,
    delta,
    initial,
    id,
  } = await driveSession(t);
  const folder = file('folder', 'Writing', '', 'folder');
  const a = file('a', 'Rain.txt', 'rain', '', folder.id),
    b = file('b', 'Rain.txt', 'mist', '', folder.id);
  pages.push({ files: [folder, a, b], nextPageToken: 'second' });
  assert.ok(
    (
      await http().post({
        op: 'inspect',
        id,
        revision: initial.revision,
        value: { folder: 'drive' },
      })
    ).status >= 400,
  );
  assert.equal(requests.length, 0);
  const first = await inspect();
  assert.equal(first.count, 2);
  assert.equal(first.bytes, 8);
  assert.ok(first.cloud.more);
  const paths = requests.map((r) => r[0]);
  assert.ok(
    paths.indexOf('/changes/startPageToken') >= 0 &&
      paths.indexOf('/changes/startPageToken') < paths.indexOf('/files'),
  );
  assert.deepEqual(reads, []);
  assert.equal((await http().get()).items.length, 1);
  const copied = await copy();
  assert.equal(
    new Set(
      copied.rows.filter((r) => r.title.startsWith('Rain')).map((r) => r.title),
    ).size,
    2,
  );
  await restart();
  const types = ['document', 'spreadsheet', 'presentation', 'drawing'];
  pages.push({
    files: types.map((type, i) => file('draft' + i, 'Plan', 'test data', type)),
  });
  const second = await inspect();
  assert.equal(
    requests.filter((r) => r[0] === '/files').at(-1)[1].pageToken,
    'second',
  );
  assert.equal(second.bytes, 4 * 10000000);
  assert.deepEqual(second.cloud.formats, ['DOCX', 'PPTX', 'SVG', 'XLSX']);
  assert.ok((await approve()).error);
  assert.ok((await approve({ formats: ['DOCX'] })).error);
  assert.equal(reads.length, 2);
  const result = await copy({ formats: second.cloud.formats });
  for (const ext of ['.docx', '.xlsx', '.pptx', '.svg'])
    assert.ok(result.rows.some((r) => r.title.endsWith(ext)));
  assert.equal(
    reads.filter(([path, q]) => path.endsWith('/export') && q.mimeType).length,
    4,
  );
  assert.equal(
    requests.filter((r) => r[0] === '/changes/startPageToken').length,
    1,
  );
  await restart();
  const updated = file('a', 'Rain.txt', 'rain again', '', folder.id, '2');
  pages.push(delta(updated, b));
  const follow = await inspect();
  assert.equal(
    requests.filter((r) => r[0] === '/changes').at(-1)[1].pageToken,
    'baseline',
  );
  assert.equal(follow.incoming.changed, 1);
  assert.equal(follow.incoming.unchanged, 1);
  const changed = follow.cloud.issue;
  assert.equal(changed.kind, 'changed');
  assert.equal(changed.local.renamed, false);
  assert.match(changed.local.folder, /^Writing /);
  assert.ok(
    copied.rows.some(
      (r) => r.id === changed.local.id && r.title === changed.local.title,
    ),
  );
  const browser = await http().get();
  assert.doesNotMatch(
    JSON.stringify(browser),
    /folderReview|conflicts|driveVersion|incoming|migration/,
  );
  for (const op of ['driveIssue', 'folderChange', 'remainingFiles']) {
    const rejected = await http().post({
      op,
      id,
      revision: browser.revision,
      value: { index: 0, start: 0, review: follow.cloud.review },
    });
    assert.ok(rejected.status >= 400);
  }
  await copy();
  assert.equal(reads.length, 7);
  assert.doesNotMatch(
    JSON.stringify(await http().get()),
    /baseline|home_root|drive:owner/,
  );
});

test('Drive keeps shortcuts, restricted files and unverified originals visible across pages and isolates accounts', async (t) => {
  const {
    pages,
    file,
    request,
    inspect,
    copy,
    reads,
    restart,
    client,
    http,
    initial,
    id,
    approve,
  } = await driveSession(t);
  const shortcut = file('link', 'Shortcut', 'unused', 'shortcut');
  const locked = file('lock', 'Private', 'locked');
  locked.capabilities.canDownload = false;
  const unknown = file('unknown', 'Mystery', 'unverified');
  delete unknown.sha256Checksum;
  pages.push({ files: [shortcut, locked, unknown] });
  const plan = await inspect();
  assert.equal(plan.count, 0);
  assert.equal(plan.cloud.blocked, 3);
  assert.equal(plan.cloud.issue.kind, 'shortcut');
  assert.equal(
    (await request('driveIssue', { index: 1, review: plan.cloud.review })).issue
      .kind,
    'restricted',
  );
  assert.ok(
    (await request('dropboxIssue', { index: 1, review: plan.cloud.review }))
      .error,
  );
  assert.ok((await approve({ deferExports: 2 })).error);
  await copy({ deferExports: 3 });
  await restart();
  const report = () => request('driveExports', { index: 0 });
  assert.equal((await report()).total, 3);
  assert.ok(
    (
      await http().post({
        op: 'driveExports',
        revision: initial.revision,
        id,
        value: { index: 0 },
      })
    ).status >= 400,
  );
  assert.doesNotMatch(
    JSON.stringify(await http().get()),
    /Mystery|Private|Shortcut/,
  );
  const identity = client.identity;
  client.identity = 'drive:other:home_root';
  assert.equal((await report()).total, 0);
  assert.ok((await request('inspect', { folder: 'drive' })).error);
  client.identity = identity;
  pages.push({
    changes: [{ fileId: 'unknown', removed: true }],
    newStartPageToken: 'removed',
  });
  assert.equal((await inspect()).cloud.removed, 1);
  assert.ok((await approve()).error);
  await copy({ keepLocal: true });
  assert.equal((await report()).issue.kind, 'unavailable');
  assert.deepEqual(reads, []);
  const original = file('unknown', 'Recovered.txt', 'yes');
  pages.push({
    changes: [{ fileId: 'unknown', file: original }],
    newStartPageToken: 'recovered',
  });
  await inspect();
  await copy();
  assert.equal((await report()).total, 2);
  assert.equal(reads.length, 1);
});

test('Drive relists only a rejected listing continuation, holds ambiguous pages and commits the cursor only after approval', async (t) => {
  const { pages, file, request, inspect, copy, requests, reads } =
    await driveSession(t);
  pages.push({ files: [], nextPageToken: 'resume' });
  await inspect();
  await copy();
  const orphan = file('orphan', 'Lost.txt', 'orphan');
  orphan.parents = ['a', 'b'];
  const cycle = file('cycle', 'Loop', '', 'folder', 'cycle');
  const child = file('child', 'Leaf.txt', 'leaf', '', cycle.id);
  const d = file('d', 'D.txt', 'data');
  for (const bad of [
    new Error('unauthorized'),
    { files: [d], incompleteSearch: true },
    { files: [d, d] },
    { files: [orphan] },
    { files: [child] },
    { files: [], nextPageToken: 'resume' },
  ]) {
    pages.push(bad);
    assert.ok((await request('inspect', { folder: 'drive' })).error);
    assert.equal(
      requests.filter((r) => r[0] === '/files').at(-1)[1].pageToken,
      'resume',
    );
  }
  assert.equal(
    requests.filter((r) => r[0] === '/changes/startPageToken').length,
    1,
  );
  pages.push(
    Object.assign(new Error(), { code: 'DRIVE_LIST_TOKEN_REJECTED' }),
    { files: [d] },
  );
  const fresh = await inspect();
  assert.equal(fresh.cloud.restarted, true);
  assert.deepEqual(reads, []);
  assert.ifError((await request('cancel')).error);
  pages.push({ files: [d] });
  await inspect();
  await copy();
  assert.equal(
    requests.filter((r) => r[0] === '/files').at(-1)[1].pageToken,
    'resume',
  );
  pages.push({
    changes: [{ fileId: 'mismatch', file: d }],
    newStartPageToken: 'oops',
  });
  assert.ok((await request('inspect', { folder: 'drive' })).error);
  pages.push({ changes: [], nextPageToken: 'next' });
  await inspect();
  await copy();
  pages.push({ changes: [], newStartPageToken: 'tail' });
  await inspect();
  await copy();
  assert.deepEqual(
    requests.filter((r) => r[0] === '/changes').map((r) => r[1].pageToken),
    ['baseline', 'baseline', 'next'],
  );
});

test('Drive cancels a damaged download without advancing and resumes an approved export only on its original account', async (t) => {
  const {
    pages,
    file,
    inspect,
    approve,
    request,
    restart,
    http,
    client,
    reads,
    payloads,
    requests,
  } = await driveSession(t);
  const a = file('a', 'Rain.txt', 'real');
  const doc = file('b', 'Sky', 'export', 'document');
  pages.push({ files: [a, doc] });
  const { cloud } = await inspect();
  payloads.set('a', Buffer.from('fake'));
  assert.ok((await approve({ formats: cloud.formats })).error);
  assert.equal((await http().get()).items.length, 1);
  await request('cancel');
  payloads.set('a', Buffer.from('real'));
  pages.push({ files: [a, doc] });
  await inspect();
  const pause = new AbortController();
  const original = client.read;
  client.read = async (path, query, signal) => {
    const answer = await original(path, query, signal);
    if (path.endsWith('/export')) pause.abort();
    return answer;
  };
  const paused = await approve({ formats: cloud.formats }, pause.signal);
  assert.ifError(paused.error);
  assert.equal(paused.migration.started, true);
  await restart();
  const identity = client.identity;
  client.identity = 'drive:wrong:home_root';
  assert.match((await request('migrate')).error, /original Google Drive/);
  client.identity = identity;
  client.read = original;
  const done = await request('migrate');
  assert.ifError(done.error);
  assert.equal(done.migration, null);
  assert.equal(
    requests.filter((r) => r[0] === '/changes/startPageToken').length,
    2,
  );
  assert.equal(reads.filter(([url]) => url === '/files/a').length, 2);
  assert.equal(reads.filter(([url]) => url.endsWith('/export')).length, 2);
});
test('Drive rejects changed versions, mislabelled exports and invalid declared lengths before publication', async (t) => {
  const { pages, file, inspect, approve, request, client, http } =
    await driveSession(t);
  const read = client.read;
  for (const mode of ['changed', 'oversize', 'wrong', 'length']) {
    const doc = file('b', 'Sky', 'export', 'document');
    pages.push({ files: [doc] });
    const { cloud } = await inspect();
    client.read = async (...args) => {
      const res = await read(...args);
      if (mode === 'changed') doc.version = '99';
      if (mode === 'oversize') {
        // A response exceeding its smaller advertised length is corrupt.
        // Only an actual size limit qualifies for separate export.
        res.body = [Buffer.alloc(10000001)];
      }
      if (mode === 'wrong') res.mimeType = 'text/html';
      if (mode === 'length') res.size++;
      return res;
    };
    assert.ok((await approve({ formats: cloud.formats })).error, mode);
    assert.equal((await http().get()).items.length, 1);
    await request('cancel');
  }
});

test('Drive HTTPS reads only fixed Google endpoints and refuses redirects, broader grants and expired sessions', async (t) => {
  const { connectDrive } = require(join(runtime, 'home.cjs'));
  const grant = {
    scope: 'https://www.googleapis.com/auth/drive.readonly',
    token_type: 'Bearer',
    access_token: 'synthetic-grant',
    expires_in: 3600,
  };
  const { client, pages, file, reads } =
    require('./drive-fixture.cjs').driveFixture();
  const { Readable } = require('node:stream');
  let now = 0,
    status = 200,
    details,
    calls = 0;
  const request = async (raw, options) => {
    calls++;
    const url = new URL(raw);
    assert.equal(url.origin, 'https://www.googleapis.com');
    assert.ok(url.pathname.startsWith('/drive/v3/'));
    assert.equal(options.method, 'GET');
    assert.equal(options.headers.Authorization, 'Bearer synthetic-grant');
    assert.ok(!raw.includes(grant.access_token));
    const path = url.pathname.slice('/drive/v3'.length);
    const query = Object.fromEntries(url.searchParams.entries());
    const media = query.mimeType || query.alt;
    const result =
      status !== 200
        ? { body: [Buffer.from(JSON.stringify(details ?? {}))] }
        : media
          ? await client.read(path, query)
          : {
              body: [
                Buffer.from(JSON.stringify(await client.json(path, query))),
              ],
            };
    return Object.assign(Readable.from(result.body), {
      statusCode: status,
      headers: {
        'content-type': result.mimeType || 'application/json',
        'content-length': String(result.body[0].length),
      },
    });
  };
  await assert.rejects(
    connectDrive({
      grant: { ...grant, scope: grant.scope + ' write' },
      request,
    }),
  );
  assert.equal(calls, 0);
  const owner = await connectDrive({ grant, request, now: () => now });
  const { home, get } = await session(t, { driveClient: owner });
  const initial = await get(),
    id = initial.items[0].id;
  pages.push({
    files: [
      file('m', 'Moon', 'export', 'presentation'),
      file('p', 'Photo.jpg', 'bytes'),
    ],
  });
  const plan = await home.request({
    op: 'inspect',
    id,
    revision: initial.revision,
    value: { folder: 'drive' },
  });
  assert.ifError(plan.error);
  assert.deepEqual(reads, []);
  const done = await home.request({
    op: 'migrate',
    id,
    revision: plan.revision,
    value: {
      approve: plan.migration.cloud.review,
      downloadBytes: plan.migration.bytes,
      formats: ['PPTX'],
    },
  });
  assert.ifError(done.error);
  assert.equal(reads.length, 2);
  assert.doesNotMatch(
    JSON.stringify(done),
    /synthetic-grant|home_root|drive:owner/,
  );
  const before = calls;
  await assert.rejects(owner.json('//outside.invalid', {}));
  await assert.rejects(owner.read('/files/../bad', { alt: 'media' }));
  assert.equal(calls, before);
  status = 302;
  await assert.rejects(owner.json('/files', {}));
  assert.equal(calls, before + 1);
  status = 400;
  details = {
    error: { errors: [{ location: 'pageToken', reason: 'invalid' }] },
  };
  await assert.rejects(owner.json('/files', { pageToken: 'bad' }), {
    code: 'DRIVE_LIST_TOKEN_REJECTED',
  });
  await assert.rejects(
    owner.json('/changes', { pageToken: 'bad' }),
    (e) => !e.code,
  );
  status = 200;
  now = 3600000;
  assert.ok(owner.closed);
  now = 0;
  assert.ok(owner.closed);
  await assert.rejects(owner.json('/about', {}), /Reconnect/);
  assert.ok(owner.closed);
});

test('Drive copies can be organized through paired Files and Atlas without granting cloud access', async (t) => {
  const fixture = require('./drive-fixture.cjs').driveFixture();
  const { home, call, code, restart } = await phoneSession(t, {
    driveClient: fixture.client,
    manage: true,
  });
  const { token } = await call('/api/pair', code, {});
  const shelf = await call('/api/shelf', token);
  const id = shelf.items[0].id;
  fixture.pages.push({
    files: [
      fixture.file('a', 'Fern.txt', 'leaf'),
      fixture.file('b', 'Moonlight', 'pres', 'presentation'),
      fixture.file('c', 'Private shortcut', 'none', 'shortcut'),
    ],
  });
  const plan = await home.request({
    op: 'inspect',
    id,
    revision: shelf.revision,
    value: { folder: 'drive' },
  });
  assert.ifError(plan.error);
  const { cloud, bytes } = plan.migration;
  const view = () => call('/api/shelf?view=files&query=Moonlight', token);
  const forbidden =
    /drive:owner|home_root|Private shortcut|baseline|driveVersion|Pending exports|cloudChecks|sourceReviews|attempted/;
  const reviewed = await view();
  assert.equal(reviewed.status, 200);
  assert.doesNotMatch(JSON.stringify(reviewed), /Moonlight|Private shortcut/);
  const accept = {
    op: 'migrate',
    id,
    revision: plan.revision,
    value: {
      approve: cloud.review,
      downloadBytes: bytes,
      deferExports: 1,
      formats: ['PPTX'],
    },
  };
  assert.equal((await call('/api/shelf', token, accept)).status, 403);
  assert.deepEqual(fixture.reads, []);
  const copied = await home.request(accept);
  assert.ifError(copied.error);
  assert.equal(
    (
      await call('/api/shelf', token, {
        op: 'driveExports',
        id,
        revision: copied.revision,
        value: { index: 0 },
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await call('/api/shelf', token, {
        op: 'transferHistory',
        id,
        revision: copied.revision,
        value: { index: 0 },
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await call('/api/shelf', token, {
        op: 'cloudCheck',
        id,
        revision: copied.revision,
        value: { provider: 'drive', enabled: true },
      })
    ).status,
    403,
  );
  const selected = await home.request({
    op: 'transferHistory',
    id,
    revision: copied.revision,
    value: { index: 0 },
  });
  const check = {
    op: 'checkCopies',
    id,
    revision: copied.revision,
    value: { index: 0, stamp: selected.stamp },
  };
  assert.equal((await call('/api/shelf', token, check)).status, 403);
  const complete = await home.request(check);
  assert.equal(complete.copies.verified, 2);
  const item = {
    ...check,
    op: 'checkedCopy',
    value: { checkId: complete.checkId, state: 'verified', index: 0 },
  };
  assert.equal((await call('/api/shelf', token, item)).status, 403);
  assert.ok((await home.request(item)).copy.title);
  const after = await view();
  assert.doesNotMatch(JSON.stringify(after), forbidden);
  assert.equal(after.shelf.ids.length, 1);
  const fid = after.shelf.ids[0];
  const graph = await call('/api/atlas?compact=1&id=' + fid, token);
  assert.match(graph.items[0].title, /Moonlight.*pptx$/);
  assert.equal(graph.detail.size, 4);
  assert.doesNotMatch(JSON.stringify(graph), forbidden);
  const saved = await call('/api/shelf', token, {
    op: 'syncTags',
    id: fid,
    parent: graph.items[0].parent,
    revision: after.revision,
    text: 'Dawn',
  });
  assert.equal(saved.status, 200);
  fixture.pages.push(
    fixture.delta(
      fixture.file(
        'b',
        'Moonlight',
        'new slides',
        'presentation',
        undefined,
        '2',
      ),
    ),
  );
  const update = await home.request({
    op: 'inspect',
    id,
    revision: saved.revision,
    value: { folder: 'drive' },
  });
  assert.ifError(update.error);
  const next = update.migration.cloud;
  assert.equal(next.issue.local.id, fid);
  assert.equal(next.issue.local.tagged, true);
  assert.equal(next.issue.local.edited, false);
  assert.equal(
    (
      await call('/api/shelf', token, {
        op: 'folderChange',
        id,
        revision: update.revision,
        value: { index: 0, review: next.review },
      })
    ).status,
    403,
  );
  assert.deepEqual((await view()).shelf.ids, [fid]);
  const published = await home.request({
    ...accept,
    revision: update.revision,
    value: {
      approve: next.review,
      downloadBytes: update.migration.bytes,
      formats: next.formats,
    },
  });
  assert.ifError(published.error);
  const both = await view();
  assert.equal(both.shelf.ids.length, 2);
  assert.doesNotMatch(JSON.stringify(both), forbidden);
  fixture.pages.push(Error('provider unavailable'));
  const failed = await home.request({
    op: 'inspect',
    id,
    revision: published.revision,
    value: { folder: 'drive' },
  });
  assert.equal(failed.sourceReviews[0].outcome, 'failed');
  const retained = await view();
  assert.deepEqual(retained.shelf.ids, both.shelf.ids);
  assert.doesNotMatch(JSON.stringify(retained), forbidden);
  await restart();
  assert.deepEqual(
    (await call('/api/shelf?view=files&query=%23dawn', token)).shelf.ids,
    [fid],
  );
});

async function driveSignIn(t, override = {}) {
  const fixture = require('./drive-fixture.cjs').driveLogin();
  const { config } = fixture;
  Object.assign(config, override);
  const current = await session(t, { driveSignIn: config });
  const initial = await current.get(),
    id = initial.items[0].id;
  let revision = initial.revision;
  async function send(op, value, signal) {
    const result = await current.home.request(
      { op, id, revision, value },
      signal,
    );
    revision = result.revision;
    assert.doesNotMatch(
      JSON.stringify(result),
      /test-desktop-secret|test-drive-|synthetic\.apps|code_verifier|home_root/,
    );
    return result;
  }
  async function login() {
    assert.equal((await send('connectDrive')).driveState, 'waiting');
    const response = await fetch(fixture.callback());
    assert.match(await response.text(), /Google Drive connected/);
    assert.equal((await send('read')).driveState, 'connected');
  }
  return { ...fixture, ...current, id, initial, send, login };
}
test('Drive sign-in binds the loopback callback to one attempt, keeps grants private and resumes only on the same account', async (t) => {
  const {
    id,
    initial,
    send,
    login,
    post,
    get,
    config,
    urls,
    callback,
    calls,
    state,
    pages,
    file,
    reads,
    scope,
  } = await driveSignIn(t);
  for (const op of ['connectDrive', 'disconnectDrive']) {
    assert.ok(
      (await post({ op, id, revision: initial.revision })).status >= 400,
    );
  }
  assert.ok((await send('connectDrive', { clientId: 'other' })).error);
  assert.deepEqual(urls, []);
  assert.equal((await send('connectDrive')).driveState, 'waiting');
  const url = urls[0],
    params = url.searchParams;
  assert.equal(
    url.origin + url.pathname,
    'https://accounts.google.com/o/oauth2/v2/auth',
  );
  assert.equal(params.get('scope'), scope);
  assert.equal(params.get('client_id'), config.clientId);
  assert.equal(params.get('response_type'), 'code');
  assert.equal(params.get('code_challenge_method'), 'S256');
  assert.match(params.get('code_challenge'), /^[A-Za-z0-9_-]{43}$/);
  assert.doesNotMatch(
    url.href,
    /test-desktop-secret|code_verifier|test-drive-/,
  );
  const valid = callback();
  assert.equal(valid.hostname, '127.0.0.1');
  assert.ok(Number(valid.port) > 0);
  for (const tweak of [
    (u) => u.searchParams.set('state', 'unrelated'),
    (u) => u.searchParams.append('state', params.get('state')),
    (u) => (u.pathname = '/callback/dropbox'),
  ]) {
    const bad = new URL(valid);
    tweak(bad);
    assert.equal((await fetch(bad)).status, 400);
  }
  assert.deepEqual(calls, []);
  const response = await fetch(valid);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.match(await response.text(), /Google Drive connected/);
  await assert.rejects(fetch(valid));
  assert.equal((await send('read')).driveConnected, true);
  assert.equal(state.count, 1);
  pages.push({ files: [file('a', 'Journal', 'private words', 'document')] });
  const review = await send('inspect', { folder: 'drive' });
  assert.ifError(review.error);
  const { cloud, bytes } = review.migration;
  const abort = new AbortController();
  abort.abort();
  const paused = await send(
    'migrate',
    { approve: cloud.review, formats: cloud.formats, downloadBytes: bytes },
    abort.signal,
  );
  assert.ok(paused.migration.started);
  assert.equal((await send('disconnectDrive')).driveState, 'available');
  state.owner = 'another';
  await login();
  assert.match((await send('migrate')).error, /original Google Drive/);
  assert.deepEqual(reads, []);
  await send('disconnectDrive');
  state.owner = 'owner';
  await login();
  const finished = await send('migrate');
  assert.ifError(finished.error);
  assert.equal(finished.migration, null);
  assert.equal(reads.length, 1);
  assert.doesNotMatch(
    JSON.stringify(await get()),
    /test-desktop-secret|test-drive-|synthetic\.apps|home_root/,
  );
});

test('Drive releases the callback on cancellation, rejection, timeout or restart and never accepts a wider grant', async (t) => {
  const { send, calls, urls, callback, state, scope, restart } =
    await driveSignIn(t);
  const begin = async () => {
    assert.equal((await send('connectDrive')).driveState, 'waiting');
    return callback();
  };
  const cancelled = await begin();
  assert.equal((await send('disconnectDrive')).driveState, 'available');
  await assert.rejects(fetch(cancelled));
  const denied = await begin();
  denied.searchParams.set('error', 'access_denied');
  assert.match(await (await fetch(denied)).text(), /incomplete/);
  assert.deepEqual(calls, []);
  for (const [status, granted] of [
    [302, scope],
    [200, scope + ' extra'],
    [200, undefined],
  ]) {
    state.scope = granted;
    state.tokenStatus = status;
    assert.match(await (await fetch(await begin())).text(), /incomplete/);
    assert.equal((await send('read')).driveState, 'failed');
  }
  assert.ok(calls.every(([method]) => method === 'POST'));
  const pending = await begin();
  assert.equal(
    new Set(urls.map((u) => u.searchParams.get('state'))).size,
    urls.length,
  );
  const { home } = await restart();
  await assert.rejects(fetch(pending));
  assert.equal((await home.request({ op: 'read' })).driveState, 'available');
  const short = await driveSignIn(t, { timeout: 50 });
  await short.send('connectDrive');
  const late = short.callback();
  await new Promise((resolve) => setTimeout(resolve, 100));
  await assert.rejects(fetch(late));
  assert.equal((await short.send('read')).driveState, 'failed');
  assert.deepEqual(short.calls, []);
});

test(
  'Drive aborts a pending code exchange when the owner cancels',
  { timeout: 10000 },
  async (t) => {
    const started = Promise.withResolvers();
    const { send, callback } = await driveSignIn(t, {
      request: (_, { signal }) => {
        started.resolve(signal);
        return new Promise((_, reject) =>
          signal.addEventListener('abort', () => reject(signal.reason), {
            once: true,
          }),
        );
      },
    });
    await send('connectDrive');
    const stopped = assert.rejects(fetch(callback()));
    const signal = await started.promise;
    assert.equal((await send('disconnectDrive')).driveState, 'available');
    assert.ok(signal.aborted);
    await stopped;
    assert.equal((await send('read')).driveConnected, false);
  },
);

test('Drive refresh checks the account before copying and honors the read cooldown', async (t) => {
  const { send, login, calls, state, pages, file, reads } =
    await driveSignIn(t);
  await login();
  state.now += 3590000;
  state.refreshScope = undefined;
  state.rate = 7;
  pages.push({ files: [file('a', 'Dawn.txt', 'morning')] });
  const inspect = () => send('inspect', { folder: 'drive' });
  assert.match((await inspect()).error, /Google Drive is busy.*7 seconds/);
  assert.equal(state.renewals, 1);
  const n = calls.length;
  state.now += 2000;
  assert.match((await inspect()).error, /5 seconds/);
  assert.equal(calls.length, n);
  state.now += 5001;
  state.rate = 0;
  const review = await inspect();
  assert.ifError(review.error);
  const { cloud, bytes } = review.migration;
  state.now += 3600000;
  state.owner = 'different';
  const result = await send('migrate', {
    approve: cloud.review,
    formats: cloud.formats,
    downloadBytes: bytes,
  });
  assert.ok(result.error);
  assert.equal(state.renewals, 2);
  assert.equal(result.driveState, 'failed');
  assert.deepEqual(reads, []);
});
test('Drive rejects a wider scope on renewal before reading the account', async (t) => {
  const { send, login, calls, state } = await driveSignIn(t);
  await login();
  state.now += 3600000;
  state.refreshScope += ' extra';
  const before = calls.length;
  const result = await send('inspect', { folder: 'drive' });
  assert.ok(result.error);
  assert.equal(result.driveState, 'failed');
  assert.deepEqual(calls.slice(before), [['POST', '/token']]);
});

// Run the actual desktop entry point without the optional Dropbox argument.
// Stub only https. The supervisor still uses a real local browser callback.
test(
  'packaged --jitless Home reads a Google desktop client only on connect and persists no grants',
  { timeout: 30000 },
  async (t) => {
    const base = fs.mkdtempSync(join(tmpdir(), 'drive-launch-'));
    const dir = join(base, 'home'),
      file = join(base, 'config.json'),
      shim = join(base, 'offline.cjs');
    fs.mkdirSync(dir);
    const { config } = require('./drive-fixture.cjs').driveLogin();
    fs.writeFileSync(
      shim,
      `
 const https=require('node:https');
 const { EventEmitter }=require('node:events');
 const {config}=require(${JSON.stringify(require.resolve('./drive-fixture.cjs'))}).driveLogin();
 const write=process.stdout.write.bind(process.stdout);
 process.stdout.write=(message,...rest)=>{
   if(typeof message==='string' && message.startsWith('{"authorizeDrive":'))config.open(JSON.parse(message).authorizeDrive);
   return write(message,...rest);
 };
 https.request=(url,options,done)=>{
   const req=new EventEmitter();
   req.end=body=>config.request(url,{...options,body}).then(done,e=>req.emit('error',e));
   return req;
 };
 https.get=(url,options,done)=>{
   const req=https.request(url,options,done);
   req.end();
   return req;
 };
 `,
    );
    const child = require('node:child_process').spawn(
      process.execPath,
      [
        '--jitless',
        '--require',
        shim,
        join(runtime, 'home.cjs'),
        dir,
        'off',
        'home',
        '',
        'drive',
      ],
      {
        env: { ...process.env, CRUX_GOOGLE_DESKTOP_CLIENT_FILE: file },
        stdio: ['pipe', 'pipe', 'pipe'],
      },
    );
    const ended = require('node:events').once(child, 'close');
    let stderr = '';
    child.stderr.on('data', (d) => (stderr += d));
    t.after(async () => {
      if (child.exitCode === null) child.kill();
      await ended;
      fs.rmSync(base, { recursive: true, force: true });
    });
    const lines = require('node:readline')
      .createInterface({ input: child.stdout })
      [Symbol.asyncIterator]();
    const forbidden = /test-desktop-secret|test-drive-|code_verifier/;
    let id, revision, url;
    async function send(op) {
      child.stdin.write(JSON.stringify({ op, id, revision }) + '\n');
      for (;;) {
        const { done, value } = await lines.next();
        assert.ok(!done);
        assert.doesNotMatch(value, forbidden);
        const packet = JSON.parse(value);
        if (packet.authorizeDrive) url = new URL(packet.authorizeDrive);
        if (!packet.rows) continue;
        id = packet.rows[0].id;
        revision = packet.revision;
        return packet;
      }
    }
    const first = await send('read');
    assert.equal(first.driveState, 'available');
    assert.equal(first.dropboxState, undefined);
    for (const invalid of [
      undefined,
      '{',
      '{"web":{}}',
      '{"installed":{"client_secret":"bad value"}}',
    ]) {
      if (invalid) fs.writeFileSync(file, invalid);
      assert.match(
        (await send('connectDrive')).error,
        /desktop client configuration/,
      );
      assert.equal(url, undefined);
    }
    fs.writeFileSync(
      file,
      JSON.stringify({
        installed: {
          client_id: config.clientId,
          client_secret: config.clientSecret,
        },
      }),
    );
    assert.equal((await send('connectDrive')).driveState, 'waiting');
    const callback = new URL(url.searchParams.get('redirect_uri'));
    assert.equal(callback.hostname, '127.0.0.1');
    callback.searchParams.set('state', url.searchParams.get('state'));
    callback.searchParams.set('code', 'test-drive-code');
    assert.match(
      await (await fetch(callback)).text(),
      /Google Drive connected/,
    );
    assert.equal((await send('read')).driveState, 'connected');
    child.stdin.end();
    assert.equal((await ended)[0], 0);
    assert.doesNotMatch(stderr, forbidden);
    for (const name of fs.readdirSync(dir, { recursive: true })) {
      const path = join(dir, name);
      if (fs.statSync(path).isFile())
        assert.doesNotMatch(fs.readFileSync(path, 'latin1'), forbidden);
    }
  },
);

test('Migrate allows only one browser sign-in at a time across providers', async (t) => {
  const { config } = require('./drive-fixture.cjs').driveLogin();
  const opened = [];
  const { home } = await session(t, {
    driveSignIn: config,
    dropboxSignIn: {
      clientId: 'test-key',
      port: 0,
      open: (url) => opened.push(url),
    },
  });
  const current = await home.request({ op: 'read' });
  const id = current.rows[0].id;
  let revision = current.revision;
  async function send(op) {
    const reply = await home.request({ id, op, revision });
    revision = reply.revision;
    return reply;
  }
  assert.equal((await send('connectDrive')).driveState, 'waiting');
  assert.match((await send('connectDropbox')).error, /pending sign-in/);
  assert.deepEqual(opened, []);
  await send('disconnectDrive');
  assert.equal((await send('connectDropbox')).dropboxState, 'waiting');
  assert.equal(opened.length, 1);
  assert.match((await send('connectDrive')).error, /pending sign-in/);
  await send('disconnectDropbox');
});

test('Drive holds same-page name collisions with a moved Trash item in either order, including a previously held replacement', async (t) => {
  const {
    file,
    pages,
    reads,
    inspect,
    copy,
    approve,
    restart,
    delta,
    id,
    http,
  } = await driveSession(t);
  pages.push({
    files: [
      file('one', 'Old.txt', 'first'),
      file('two', 'Another.txt', 'second'),
    ],
  });
  const initial = await inspect();
  assert.equal(initial.count, 2);
  const imported = await copy();
  const folder = imported.rows.find(
    (r) => r.garden && r.title === 'Google Drive',
  ).id;
  const toggle = async () => {
    const result = await http().home.request({
      op: 'trash',
      id: folder,
      expectedParent: id,
      revision: (await http().get()).revision,
    });
    assert.ifError(result.error);
    await restart();
  };
  await toggle();
  const page = (token, ...files) =>
    pages.push({ ...delta(...files), newStartPageToken: token });
  // Names sort before the per-object suffix. Both pairs collide on
  // case-insensitive filesystems. Only the last file can safely be copied.
  page(
    'moves',
    file('one', 'NEW.txt', 'first'),
    file('three', 'new.txt', 'replacement'),
    file('four', 'FERN.txt', 'other'),
    file('two', 'fern.txt', 'second'),
    file('five', 'Safe.txt', 'safe'),
  );
  const review = await inspect();
  assert.equal(review.incoming.held, 4);
  assert.equal(review.count, 1);
  assert.ok((await approve()).error);
  await copy({ keepLocal: true });
  assert.equal(reads.length, 3);
  await restart();
  page(
    'replacements',
    file('three', 'River.txt', 'replacement'),
    file('six', 'RIVER.txt', 'again'),
  );
  const again = await inspect();
  assert.equal(again.incoming.held, 2);
  assert.equal(again.count, 0);
  await copy({ keepLocal: true });
  await restart();
  page('another-move', file('six', 'Different.txt', 'again'));
  assert.equal((await inspect()).incoming.held, 1);
  await copy({ keepLocal: true });
  assert.equal(reads.length, 3);
  await toggle();
  page('restored', file('six', 'Different.txt', 'again'));
  const restored = await inspect();
  assert.equal(restored.incoming.held, 0);
  assert.equal(restored.count, 1);
  await copy();
  assert.equal(reads.length, 4);
});

test('Drive reviews oversized conversions together across restart before publishing any other copies', async (t) => {
  const {
    client,
    file,
    pages,
    reads,
    inspect,
    copy,
    approve,
    http,
    request,
    restart,
    id,
  } = await driveSession(t);
  const folder = file('dir', 'Hidden', '', 'folder');
  pages.push({
    files: [
      file('b', 'B document', 'b', 'document', folder.id),
      file('a', 'A document', 'a', 'presentation'),
      file('c', 'C song.mp3', 'music'),
      file('d', 'Shortcut', 'd', 'shortcut'),
    ],
  });
  const read = client.read;
  client.read = async (path, q) => {
    const result = await read(path, q);
    if (path.includes('/a/')) return { ...result, size: 10000001 };
    if (path.includes('/b/'))
      return {
        ...result,
        size: undefined,
        body: [Buffer.alloc(10000000), Buffer.of(1)],
      };
    return result;
  };
  const first = await inspect();
  const pending = await approve({
    formats: first.cloud.formats,
    deferExports: 1,
  });
  assert.ifError(pending.error);
  const job = pending.migration;
  assert.equal(job.cloud.oversized, 2);
  assert.equal(job.cloud.blocked, 3);
  assert.notEqual(job.cloud.review, first.cloud.review);
  assert.equal(job.count, 1);
  assert.equal(job.bytes, 5);
  assert.equal(job.total, 2);
  assert.deepEqual(
    job.names.filter((n) => n.includes('document')),
    [],
  );
  assert.equal(job.cloud.issue.kind, 'oversized');
  assert.match(job.cloud.issue.path, /A document/);
  assert.equal(job.cloud.issue.total, 2);
  assert.equal(reads.length, 3);
  assert.equal((await http().get()).items.length, 1);
  assert.doesNotMatch(
    JSON.stringify(await http().get()),
    /document|Hidden|Shortcut|song|oversized/,
  );
  await restart();
  const restored = (await request('read')).migration;
  assert.deepEqual(restored.cloud, job.cloud);
  const review = restored.cloud.review;
  const page = await http().home.request({
    op: 'driveIssue',
    id,
    revision: (await http().get()).revision,
    value: { review, index: 1 },
  });
  assert.match(page.issue.path, /B document/);
  assert.equal(page.issue.total, 2);
  assert.ok(
    (
      await http().post({
        op: 'migrate',
        id,
        revision: page.revision,
        value: { approve: review, deferExports: 2 },
      })
    ).status >= 400,
  );
  for (const value of [
    undefined,
    { approve: first.cloud.review, deferExports: 2 },
    { approve: review, deferExports: 1 },
  ]) {
    assert.match((await request('migrate', value)).error, /Confirm/);
  }
  assert.equal((await http().get()).items.length, 1);
  const finished = await request('migrate', {
    approve: review,
    deferExports: 2,
  });
  assert.ifError(finished.error);
  assert.equal(finished.migration, null);
  assert.equal(reads.length, 3);
  assert.ok(finished.rows.some((r) => r.title.startsWith('C song')));
  assert.ok(
    !finished.rows.some((r) => /Hidden|document|Shortcut/.test(r.title)),
  );
  await restart();
  const report = async () =>
    http().home.request({
      op: 'driveExports',
      id,
      revision: (await http().get()).revision,
      value: { index: 0 },
    });
  assert.equal((await report()).total, 3);
  client.read = read;
  pages.push({
    changes: [
      {
        fileId: 'a',
        file: file('a', 'A document', 'small', 'presentation', undefined, '2'),
      },
    ],
    newStartPageToken: 'after-size',
  });
  const next = await inspect();
  assert.equal(next.count, 1);
  await copy({ formats: next.cloud.formats });
  assert.equal((await report()).total, 2);
});

test('Drive can defer a page of only oversized documents or cancel without advancing its cursor', async (t) => {
  const {
    client,
    file,
    pages,
    inspect,
    approve,
    http,
    request,
    restart,
    requests,
    reads,
    id,
  } = await driveSession(t);
  const doc = file('huge', 'Orchid', 'unused', 'spreadsheet');
  const read = client.read;
  client.read = async (...args) => ({
    ...(await read(...args)),
    size: 10000001,
  });
  for (const cancel of [true, false]) {
    pages.push({ files: [doc], nextPageToken: 'next-list' });
    const { cloud } = await inspect();
    const pending = await approve({ formats: cloud.formats });
    assert.ifError(pending.error);
    const { migration } = pending;
    assert.equal(migration.count, 0);
    assert.equal(migration.total, 0);
    assert.equal(migration.cloud.oversized, 1);
    const result = cancel
      ? await request('cancel')
      : await request('migrate', {
          approve: migration.cloud.review,
          deferExports: 1,
        });
    assert.ifError(result.error);
    assert.equal(result.migration, null);
    await restart();
    const current = await http().get();
    assert.equal(current.items.length, 1);
    const report = await http().home.request({
      op: 'driveExports',
      id,
      revision: current.revision,
      value: { index: 0 },
    });
    assert.equal(report.total, cancel ? 0 : 1);
  }
  pages.push({ files: [] });
  await inspect();
  assert.deepEqual(
    requests
      .filter(([path]) => path === '/files')
      .map(([, query]) => query.pageToken),
    [undefined, undefined, 'next-list'],
  );
  assert.equal(reads.length, 2);
});

test('Drive handles only an explicit provider export size rejection as deferrable', async (t) => {
  const fixture = require('./drive-fixture.cjs').driveLogin();
  const { config, pages, file, callback } = fixture;
  let reason = 'insufficientPermissions';
  const dispatch = config.request;
  config.request = async (raw, opts) => {
    if (new URL(raw).pathname.endsWith('/export'))
      return Object.assign(
        require('node:stream').Readable.from([
          Buffer.from(
            JSON.stringify({ error: { code: 403, errors: [{ reason }] } }),
          ),
        ]),
        { statusCode: 403, headers: {} },
      );
    return dispatch(raw, opts);
  };
  const { home } = await session(t, { driveSignIn: config });
  let current = await home.request({ op: 'read' });
  const id = current.rows[0].id;
  const send = async (op, value) =>
    (current = await home.request({
      id,
      revision: current.revision,
      op,
      value,
    }));
  await send('connectDrive');
  await (await fetch(callback())).text();
  pages.push({ files: [file('a', 'Long', 'doc', 'document')] });
  const { migration } = await send('inspect', { folder: 'drive' });
  const value = {
    approve: migration.cloud.review,
    formats: migration.cloud.formats,
    downloadBytes: migration.bytes,
  };
  const forbidden = await send('migrate', value);
  assert.ok(forbidden.error);
  assert.equal(forbidden.migration.cloud.oversized, undefined);
  reason = 'exportSizeLimitExceeded';
  const retry = await send('migrate');
  assert.ifError(retry.error);
  assert.equal(retry.migration.cloud.oversized, 1);
});

for (const provider of ['drive', 'dropbox']) {
  test(
    provider +
      ' reviews new names before a later page can reveal a move of a local removal',
    async (t) => {
      const drive = provider === 'drive';
      const fixture = drive
        ? require('./drive-fixture.cjs').driveFixture()
        : require('./dropbox-fixture.cjs').dropboxFixture();
      const { file, client, reads } = fixture;
      let current = await session(t, { [provider + 'Client']: client });
      const id = (await current.get()).items[0].id;
      async function send(op, value, extra = {}) {
        const revision = (await current.get()).revision;
        return current.home.request({ op, id, value, revision, ...extra });
      }
      async function review(items, name, more = false) {
        if (drive)
          fixture.pages.push(
            name === 'start'
              ? { files: items }
              : {
                  changes: fixture.delta(...items).changes,
                  ...(more
                    ? { nextPageToken: name }
                    : { newStartPageToken: name }),
                },
          );
        else fixture.page(name, items, more);
        const result = await send('inspect', { folder: provider });
        assert.ifError(result.error);
        const { cloud, bytes } = result.migration;
        return {
          cloud,
          confirm: (extra) =>
            send('migrate', {
              approve: cloud.review,
              downloadBytes: bytes,
              ...extra,
            }),
        };
      }
      const start = await review([file('a', 'Old.txt', 'original')], 'start');
      const copied = await start.confirm();
      assert.ifError(copied.error);
      const folder = copied.rows.find(
        (r) => r.garden && r.title === (drive ? 'Google Drive' : 'Dropbox'),
      );
      assert.ifError(
        (await send('trash', undefined, { id: folder.id, expectedParent: id }))
          .error,
      );
      current = await current.restart();
      const early = await review(
        [file('b', 'New.txt', 'other')],
        'early',
        true,
      );
      assert.equal(early.cloud.reviewNew, 1);
      assert.equal(early.cloud.issue.kind, 'new');
      assert.match(early.cloud.issue.path, /New/);
      assert.match((await early.confirm()).error, /new files/);
      assert.ok((await early.confirm({ reviewNew: 2 })).error);
      assert.equal(reads.length, 1);
      const accepted = await early.confirm({ reviewNew: 1 });
      assert.ifError(accepted.error);
      const saved = accepted.rows.find((r) => r.title.startsWith('New'));
      assert.ok(saved);
      current = await current.restart();
      const late = await review([file('a', 'New.txt', 'original')], 'late');
      assert.equal(late.cloud.issue.kind, 'held');
      const done = await late.confirm({ keepLocal: true });
      assert.ifError(done.error);
      assert.equal(reads.length, 2);
      assert.ok(done.rows.some((r) => r.id === saved.id && !r.trashed));
      const repeat = await review([file('c', 'New.txt', 'latest')], 'repeat');
      assert.equal(repeat.cloud.issue.kind, 'held');
      assert.ifError((await repeat.confirm({ keepLocal: true })).error);
      assert.equal(reads.length, 2);
    },
  );
}

for (const provider of ['drive', 'dropbox']) {
  test(
    provider +
      ' checks only a connected owner’s approved cursor, never downloading or advancing it in the background',
    async (t) => {
      const drive = provider === 'drive';
      const fixture = drive
        ? require('./drive-fixture.cjs').driveFixture()
        : require('./dropbox-fixture.cjs').dropboxFixture();
      const { client, file, reads } = fixture;
      let tick;
      let current = await session(t, {
        [provider + 'Client']: client,
        scheduleFolderCheck(fn, ms) {
          assert.equal(ms, 900000);
          tick = fn;
          return { unref() {} };
        },
      });
      const id = (await current.get()).items[0].id;
      const send = async (op, value) =>
        current.home.request({
          op,
          id,
          value,
          revision: (await current.get()).revision,
        });
      const check = (enabled) => send('cloudCheck', { provider, enabled });
      const status = async () => (await send('read')).cloudChecks?.[provider];
      const start = () => send('inspect', { folder: provider });
      function offer(items, token, more = false) {
        if (drive)
          fixture.pages.push(
            token === 'initial'
              ? { files: items }
              : {
                  changes: fixture.delta(...items).changes,
                  ...(more
                    ? { nextPageToken: token }
                    : { newStartPageToken: token }),
                },
          );
        else fixture.page(token, items, more);
      }
      const cursors = () =>
        drive
          ? fixture.requests
              .filter(([p]) => p === '/changes')
              .map(([, q]) => q.pageToken)
          : fixture.cursors.slice(1);
      const finish = async (plan) => {
        assert.ifError(plan.error);
        const { cloud, bytes } = plan.migration;
        const result = await send('migrate', {
          approve: cloud.review,
          downloadBytes: bytes,
        });
        assert.ifError(result.error);
      };
      assert.ok((await check(true)).error);
      offer([], 'initial');
      await finish(await start());
      assert.equal((await status()).state, 'off');
      assert.ok(
        (
          await current.post({
            op: 'cloudCheck',
            id,
            revision: (await current.get()).revision,
            value: { provider, enabled: true },
          })
        ).status >= 400,
      );
      assert.ok(
        (await send('cloudCheck', { provider, enabled: 'true' })).error,
      );
      await tick();
      assert.deepEqual(cursors(), []);
      assert.ifError((await check(true)).error);
      assert.equal((await status()).state, 'current');
      const baseline = drive ? 'baseline' : 'initial';
      offer([], 'empty');
      await Promise.all([tick(), tick()]);
      assert.deepEqual(cursors(), [baseline]);
      assert.equal((await status()).state, 'current');
      const newer = file('new', 'Only after review.txt', 'private');
      offer([newer], 'hint');
      await tick();
      assert.equal((await status()).state, 'changed');
      await tick();
      assert.deepEqual(cursors(), [baseline, baseline]);
      assert.deepEqual(reads, []);
      assert.doesNotMatch(
        JSON.stringify(await current.get()),
        /Only after|cloudChecks|baseline|hint/,
      );
      offer([newer], 'approved');
      const review = await start();
      await tick();
      assert.deepEqual(cursors(), [baseline, baseline, baseline]);
      assert.deepEqual(reads, []);
      await finish(review);
      assert.equal((await status()).state, 'current');
      assert.equal(reads.length, 1);
      offer([], 'after');
      await tick();
      assert.equal(cursors().at(-1), 'approved');
      assert.ifError((await check(false)).error);
      await tick();
      assert.equal(cursors().length, 4);
      assert.equal((await status()).state, 'off');
      offer([], 'again');
      await finish(await start());
      assert.ifError((await check(true)).error);
      current = await current.restart();
      await tick();
      assert.equal(await status(), undefined);
      assert.equal(cursors().length, 5);
    },
  );
}

test(
  'Drive checks stay off the writer queue and drop late replies after stop or disconnect',
  { timeout: 12000 },
  async (t) => {
    let tick, started, finish;
    const fixture = require('./drive-fixture.cjs').driveLogin();
    const request = fixture.config.request;
    fixture.config.request = async (url, options) => {
      if (new URL(url).pathname.endsWith('/changes')) {
        started.resolve(options.signal);
        await finish.promise;
        throw Error('offline');
      }
      return request(url, options);
    };
    const { home, get, changes } = await session(t, {
      driveSignIn: fixture.config,
      scheduleFolderCheck(fn) {
        tick = fn;
        return { unref() {} };
      },
    });
    const id = (await get()).items[0].id;
    const send = async (op, value) =>
      home.request({ op, id, value, revision: (await get()).revision });
    await send('connectDrive');
    await (await fetch(fixture.callback())).text();
    fixture.pages.push({ files: [] });
    const { migration } = await send('inspect', { folder: 'drive' });
    await send('migrate', {
      approve: migration.cloud.review,
      downloadBytes: 0,
    });
    const toggle = (enabled) =>
      send('cloudCheck', { provider: 'drive', enabled });
    for (const action of ['fail', 'stop', 'disconnect']) {
      if (action !== 'stop') assert.ifError((await toggle(true)).error);
      started = Promise.withResolvers();
      finish = Promise.withResolvers();
      const running = tick();
      const signal = await started.promise;
      const before = changes();
      assert.equal((await get()).items.length, 1);
      if (action === 'stop') await toggle(false);
      if (action === 'disconnect') await send('disconnectDrive');
      assert.equal(signal.aborted, action !== 'fail');
      finish.resolve();
      await running;
      const status = (await send('read')).cloudChecks?.drive;
      assert.equal(
        status?.state,
        action === 'fail'
          ? 'unavailable'
          : action === 'stop'
            ? 'off'
            : undefined,
      );
      assert.equal(changes(), before + Number(action === 'fail'));
    }
    assert.deepEqual(fixture.reads, []);
  },
);

test('Drive keeps only needed ancestors across staging pages and rejects a damaged size review', async (t) => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'drive-trim-'));
  const { client, file, pages } = require('./drive-fixture.cjs').driveFixture();
  const read = client.read;
  client.read = async (path, query) => {
    const r = await read(path, query);
    return query.mimeType ? { ...r, size: 10000001 } : r;
  };
  const home = await startHome(runtime, dir, { driveClient: client });
  t.after(async () => {
    await home.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const request = async (op, value) => {
    const current = await home.request({ op: 'read' });
    return home.request({
      op,
      id: current.rows[0].id,
      revision: current.revision,
      value,
    });
  };
  const parent = file('folder', 'Parent', '', 'folder');
  const docs = Array.from({ length: 260 }, (_, i) =>
    file('x' + i, 'Draft ' + i, 'x', 'document', parent.id),
  );
  const final = file('z', 'Z.txt', 'safe', '', parent.id);
  for (const damage of [true, false]) {
    pages.push({ files: [...docs, final] });
    const {
      migration: { cloud, bytes },
    } = await request('inspect', { folder: 'drive' });
    const paused = await request('migrate', {
      approve: cloud.review,
      downloadBytes: bytes,
      formats: cloud.formats,
    });
    assert.ifError(paused.error);
    const job = paused.migration;
    assert.equal(job.cloud.oversized, 260);
    assert.equal(job.count, 1);
    assert.equal(job.total, 3);
    const last = await request('driveIssue', {
      review: job.cloud.review,
      index: 259,
    });
    assert.equal(last.issue.index, 259);
    assert.ok(JSON.stringify(last).length < 512);
    if (damage) {
      const report = fs
        .readdirSync(dir, { recursive: true })
        .find((p) => p.endsWith('ready-outcomes'));
      assert.ok(report);
      fs.appendFileSync(join(dir, report), ' ');
    }
    const done = await request('migrate', {
      approve: job.cloud.review,
      deferExports: 260,
    });
    if (damage) {
      assert.ok(done.error);
      assert.equal(done.migration.cloud.issue, undefined);
      assert.equal(done.rows.length, 1);
      assert.ifError((await request('cancel')).error);
    } else {
      assert.ifError(done.error);
      assert.equal(done.rows.length, 4);
      const file = done.rows.find((r) => r.title.startsWith('Z '));
      assert.match(done.rows[file.parent].title, /Parent/);
    }
  }
});

test('transfer history keeps cloud counts private across changes, exclusions, zero-copy pages and restart', async (t) => {
  const { file, id, inspect, copy, pages, request, http, restart, delta } =
    await driveSession(t);
  const receipts = async (index = 0) => {
    const report = await request('transferHistory', { index });
    assert.ifError(report.error);
    return report;
  };
  const item = file('first', 'Private', 'paper', 'document');
  const other = file('second', 'Blue.txt', 'blue');
  pages.push({
    files: [item, other, file('secret', 'Missing', 's', 'shortcut')],
  });
  const review = await inspect();
  await copy({ formats: review.cloud.formats, deferExports: 1 });
  const root = (await request('read')).rows.find(
    (r) => r.title === 'Google Drive',
  ).id;
  await restart();
  let report = await receipts();
  assert.equal(report.total, 1);
  assert.equal(report.receipt.source, 'Google Drive');
  assert.equal(report.receipt.deferred, 1);
  assert.equal(report.receipt.verified, 2);
  assert.equal(report.receipt.verifiedBytes, 9);
  assert.equal(report.receipt.converted, 1);
  assert.doesNotMatch(
    JSON.stringify(report),
    /Private|Missing|second|first|secret|Blue|owner|baseline|drive:/,
  );
  pages.push(delta(item, other));
  await inspect();
  await copy();
  assert.equal((await receipts()).receipt.unchanged, 2);
  assert.equal((await receipts()).receipt.verified, 0);
  const view = await http().get();
  const trash = await http().home.request({
    op: 'trash',
    id: root,
    revision: view.revision,
    expectedParent: id,
  });
  assert.ifError(trash.error);
  await restart();
  pages.push({ ...delta(item, other), newStartPageToken: 'newer' });
  await inspect();
  await copy({ keepLocal: true });
  report = await receipts();
  assert.equal(report.total, 3);
  assert.equal(report.receipt.held, 2);
  assert.equal(report.receipt.deferred, 0);
  const selection = { index: 0, stamp: report.stamp };
  const { copies } = await request('checkCopies', selection);
  assert.equal(copies.held, 2);
  assert.equal(copies.skipped, 2);
  assert.equal(copies.pending, 1);
  assert.equal(copies.verified, 0);
  assert.equal(copies.batches, 3);
  assert.ok(
    (
      await http().post({
        op: 'checkCopies',
        id,
        revision: report.revision,
        value: selection,
      })
    ).status >= 400,
  );
  assert.equal((await receipts(2)).receipt.converted, 1);
  assert.ok(
    (
      await http().post({
        op: 'transferHistory',
        id,
        revision: report.revision,
        value: { index: 0 },
      })
    ).status >= 400,
  );
  assert.doesNotMatch(
    JSON.stringify(await http().get()),
    /verifiedBytes|deferred|transferHistory/,
  );
});

test('source check yields to Atlas and web reads, stops between pages and can be rerun', async (t) => {
  const { client, file, page, reads } =
    require('./dropbox-fixture.cjs').dropboxFixture();
  const stop = new AbortController();
  let checking = false,
    observed;
  const pages = [];
  const { home, get, post } = await session(t, {
    dropboxClient: client,
    progress(done, total) {
      if (!checking) return;
      pages.push([done, total]);
      if (done === 0) {
        observed = Promise.all([
          home.navigate({ v: 1, id: 1, op: 'map', focus: id, windowed: true }),
          home.request({ op: 'read', windowed: true, shelf: { id } }),
          get(),
          home.request({
            op: 'create',
            id,
            revision: copied.revision,
            value: { title: 'blocked', garden: true },
          }),
        ]);
      }
      if (done === 64) stop.abort();
    },
  });
  const initial = await get(),
    id = initial.items[0].id;
  page(
    'synthetic',
    Array.from({ length: 71 }, (_, i) =>
      file('i' + i, 'File ' + i + '.txt', 'content ' + i),
    ),
  );
  const plan = await home.request({
    op: 'inspect',
    id,
    revision: initial.revision,
    value: { folder: 'dropbox' },
  });
  assert.ifError(plan.error);
  const copied = await home.request({
    op: 'migrate',
    id,
    revision: plan.revision,
    value: {
      approve: plan.migration.cloud.review,
      downloadBytes: plan.migration.bytes,
    },
  });
  assert.ifError(copied.error);
  const entry = await home.request({
    op: 'transferHistory',
    id,
    revision: copied.revision,
    value: { index: 0 },
  });
  const request = {
    op: 'checkCopies',
    id,
    revision: copied.revision,
    value: { index: 0, stamp: entry.stamp },
  };
  checking = true;
  const cancelled = await home.request(request, stop.signal);
  checking = false;
  assert.match(cancelled.error, /stopped/);
  assert.equal(cancelled.copies, undefined);
  assert.deepEqual(pages, [
    [0, 71],
    [64, 71],
  ]);
  const [map, files, web, blocked] = await observed;
  for (const result of [map.result, files, web])
    assert.equal(result.revision, copied.revision);
  assert.ok(web.items.some((item) => item.title === 'File 1.txt'));
  assert.doesNotMatch(
    JSON.stringify(web),
    /checkCopies|origin|verifiedBytes|synthetic/,
  );
  assert.ok(blocked.error);
  const retried = await home.request(request);
  assert.ifError(retried.error);
  assert.equal(retried.copies.verified, 71);
  const item = {
    ...request,
    op: 'checkedCopy',
    value: { checkId: retried.checkId, state: 'verified', index: 70 },
  };
  const { copy } = await home.request(item);
  assert.equal(copy.total, 71);
  assert.equal(copy.index, 70);
  assert.match(copy.title, /File [0-9]+[.]txt/);
  assert.ok((await home.request({ ...item, browser: true })).error);
  assert.ok((await post(item)).status >= 400);
  assert.doesNotMatch(JSON.stringify(await get()), /checkId|checkedCopy/);
  assert.equal(reads.length, 71);
});

for (const provider of ['drive', 'dropbox'])
  test(
    provider +
      ' source review preserves the last complete scan and approved cursor on failure',
    async (t) => {
      const drive = provider === 'drive';
      const fixture = drive
        ? require('./drive-fixture.cjs').driveFixture()
        : require('./dropbox-fixture.cjs').dropboxFixture();
      let current = await session(t, { [provider + 'Client']: fixture.client });
      const id = (await current.get()).items[0].id;
      const send = async (op, value) =>
        current.home.request({
          op,
          id,
          value,
          revision: (await current.get()).revision,
        });
      const inspect = () => send('inspect', { folder: provider });
      const status = async () => (await send('read')).sourceReviews;
      function fail() {
        if (drive) fixture.pages.push(Error('do-not-store'));
        else fixture.client.page = undefined;
      }
      fail();
      const rejected = await inspect();
      assert.ok(rejected.error);
      assert.doesNotMatch(
        JSON.stringify(rejected),
        /do-not-store|home_root|dbid:|synthetic/,
      );
      assert.equal(rejected.sourceReviews[0].outcome, 'failed');
      assert.equal(rejected.sourceReviews[0].success, null);
      assert.equal((await send('transferHistory', { index: 0 })).total, 0);
      current = await current.restart();
      assert.deepEqual(await status(), rejected.sourceReviews);
      const file = fixture.file('one', 'Original.txt', 'first');
      if (drive) fixture.pages.push({ files: [file] });
      else fixture.page('baseline', [file]);
      const plan = await inspect();
      assert.ifError(plan.error);
      const done = await send('migrate', {
        approve: plan.migration.cloud.review,
        downloadBytes: plan.migration.bytes,
      });
      assert.ifError(done.error);
      const success = done.sourceReviews[0].success;
      assert.ok(success);
      fail();
      const failed = await inspect();
      assert.ok(failed.error);
      assert.equal(failed.sourceReviews[0].success, success);
      assert.equal(failed.sourceReviews[0].outcome, 'failed');
      assert.ok(failed.sourceReviews[0].attempted >= success);
      assert.equal((await send('transferHistory', { index: 0 })).total, 1);
      current = await current.restart();
      assert.deepEqual(await status(), failed.sourceReviews);
      const web = await current.get();
      const original = done.rows.find((row) =>
        row.title.startsWith('Original'),
      );
      assert.ok(original);
      assert.ok(web.items.some((row) => row.id === original.id));
      assert.doesNotMatch(
        JSON.stringify(web),
        /sourceReviews|attempted|baseline|do-not-store/,
      );
      if (drive) fixture.pages.push(fixture.delta());
      else fixture.page('retry', []);
      const retried = await inspect();
      assert.ifError(retried.error);
      assert.equal(retried.sourceReviews[0].outcome, 'complete');
      assert.ok(
        retried.sourceReviews[0].success >= failed.sourceReviews[0].attempted,
      );
      const cursors = drive
        ? fixture.requests
            .filter(([p]) => p === '/changes')
            .map(([, q]) => q.pageToken)
        : fixture.cursors.slice(-2);
      assert.deepEqual(cursors, ['baseline', 'baseline']);
      assert.equal(fixture.reads.length, 1);
    },
  );
test('source review history follows only the connected Drive owner and disappears on disconnect', async (t) => {
  const { login, send, state, pages } = await driveSignIn(t);
  await login();
  pages.push({ files: [] });
  const first = await send('inspect', { folder: 'drive' });
  assert.ifError(first.error);
  assert.equal(first.sourceReviews[0].outcome, 'complete');
  await send('cancel');
  assert.deepEqual((await send('disconnectDrive')).sourceReviews, []);
  state.owner = 'another';
  await login();
  assert.deepEqual((await send('read')).sourceReviews, []);
  state.rate = 10;
  const other = await send('inspect', { folder: 'drive' });
  assert.ok(other.error);
  assert.equal(other.sourceReviews[0].success, null);
  await send('disconnectDrive');
  state.owner = 'owner';
  await login();
  assert.deepEqual((await send('read')).sourceReviews, first.sourceReviews);
});
test('source review interrupted during a Dropbox list survives a process exit without inventing a receipt', async (t) => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'review-exit-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const script = `
 (async()=>{
   const {client}=require(process.argv[1]).dropboxFixture();
   client.list=async()=>process.exit(0);
   const home=await require(process.argv[2]+'/home.cjs').startHome(process.argv[2],process.argv[3],{dropboxClient:client});
   const {revision,rows}=await home.request({op:'read'});
   await home.request({op:'inspect',id:rows[0].id,revision,value:{folder:'dropbox'}});
   process.exit(2);
 })().catch(()=>process.exit(3));`;
  await require('node:util').promisify(require('node:child_process').execFile)(
    process.execPath,
    [
      '--jitless',
      '-e',
      script,
      require.resolve('./dropbox-fixture.cjs'),
      runtime,
      dir,
    ],
    { timeout: 15000 },
  );
  const { client, page, cursors } =
    require('./dropbox-fixture.cjs').dropboxFixture();
  const home = await startHome(runtime, dir, { dropboxClient: client });
  try {
    const { revision, rows, sourceReviews } = await home.request({
      op: 'read',
    });
    const id = rows[0].id;
    assert.equal(sourceReviews[0].outcome, 'interrupted');
    assert.equal(sourceReviews[0].success, null);
    assert.equal(
      (
        await home.request({
          op: 'transferHistory',
          revision,
          id,
          value: { index: 0 },
        })
      ).total,
      0,
    );
    page('again', []);
    const retried = await home.request({
      op: 'inspect',
      revision,
      id,
      value: { folder: 'dropbox' },
    });
    assert.ifError(retried.error);
    assert.deepEqual(cursors, [null]);
    assert.equal(retried.sourceReviews[0].outcome, 'complete');
  } finally {
    await home.close();
  }
});
test('Atlas preparation refuses a different installation before changing any tables', async (t) => {
  const { Worker } = require('node:worker_threads');
  const { once } = require('node:events');
  const dir = fs.mkdtempSync(join(tmpdir(), 'worker-scope-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const home = await startHome(runtime, dir);
  // data_version counts every connection. Stop the valid owner's background
  // indexing and note migration before isolating the mismatched worker.
  const { ids } = await home.navigate({ op: 'hello', id: 1, v: 1 })
    .finally(() => home.close());
  const filename = join(dir, 'files.db');
  const SQLite = require('node:module').createRequire(
    join(runtime, 'index.js'),
  )('better-sqlite3');
  const db = new SQLite(filename, { readonly: true, fileMustExist: true });
  try {
    const settings = db
      .prepare('SELECT value FROM settings WHERE key=?')
      .pluck();
    const scope = {
      homeId: ids.home,
      authorId: settings.get('cruxgarden:local:authorId'),
    };
    const shell = {
      ids: { ...ids, library: 'different' },
      filesRoot: ids.library,
      builtins: new Map(),
    };
    const version = db.pragma('data_version', { simple: true });
    const worker = new Worker(join(runtime, 'atlas-worker.cjs'), {
      workerData: { filename, scope, shell },
    });
    const failure = once(worker, 'error');
    const exit = new Promise((resolve) => worker.once('exit', resolve));
    assert.notEqual(await exit, 0);
    assert.match((await failure)[0].message, /different Home/);
    assert.equal(db.pragma('data_version', { simple: true }), version);
  } finally {
    db.close();
  }
});
test(
  'the Qt pipe returns Home, Apps and Library while a cold Atlas build keeps dependent reads waiting',
  { timeout: 30000 },
  async (t) => {
    const dir = fs.mkdtempSync(join(tmpdir(), 'build-pipe-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const home = await startHome(runtime, dir);
    const { ids } = await home.navigate({ op: 'hello', id: 1, v: 1 });
    await home.close();
    const db = await require(runtime).LocalGraphRuntime.open(
      join(dir, 'files.db'),
    );
    try {
      // A sparse rowid sequence exercises keyset boundaries in both directions.
      await db.run(
        `WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<13000)
 INSERT INTO cruxes(rowid,id,slug,title,kind,author_id,home_id,meta,created,updated)
 SELECT 100000+i*5, 'item-'||i,'item-'||i,'Title '||i,'page',author_id,home_id,'{}',created,updated
 FROM n CROSS JOIN cruxes WHERE id=?`,
        [ids.library],
      );
      await db.run(
        `INSERT INTO dimensions(id,source_id,target_id,type,kind,author_id,home_id,created,updated)
 SELECT 'edge-'||id,?,id,'garden','membership',author_id,home_id,created,updated FROM cruxes WHERE rowid>100000`,
        [ids.library],
      );
    } finally {
      await db.close();
    }
    const child = require('node:child_process').spawn(
      process.execPath,
      ['--jitless', join(runtime, 'home.cjs'), dir, 'off', 'home'],
      { stdio: ['pipe', 'pipe', 'ignore'] },
    );
    const closed = require('node:events').once(child, 'close');
    t.after(async () => {
      child.stdin.end();
      await closed;
    });
    const stream = require('node:readline')
      .createInterface({ input: child.stdout })
      [Symbol.asyncIterator]();
    const next = async () => JSON.parse((await stream.next()).value);
    const send = (id, op, extra = {}) =>
      child.stdin.write(
        JSON.stringify({ navigation: { op, id, v: 1, ...extra } }) + '\n',
      );
    assert.ok((await next()).web);
    // Simulate one long, indivisible SQLite statement. Hold the write
    // slot until all three routes have replied from live membership.
    const SQLite = require('node:module').createRequire(
      join(runtime, 'index.js'),
    )('better-sqlite3');
    const lock = new SQLite(join(dir, 'files.db'), { fileMustExist: true });
    try {
      lock.exec('BEGIN IMMEDIATE');
      send(1, 'map', { windowed: true, focus: ids.library });
      assert.equal((await next()).atlasBuilding, true);
      send(2, 'open', { gardenId: ids.home });
      send(3, 'open', { gardenId: ids.apps });
      send(4, 'open', { gardenId: ids.library });
      send(5, 'map', { windowed: true, focus: ids.library, offset: 12984 });
      for (const [id, role] of [
        [2, 'home'],
        [3, 'apps'],
        [4, 'library'],
      ]) {
        const { navigation } = await next();
        assert.equal(navigation?.id, id);
        assert.equal(navigation.result.role, role);
        assert.equal(navigation.result.status, 'ready');
        if (role === 'library') assert.equal(navigation.result.items.length, 4);
      }
      assert.equal(
        lock.prepare('SELECT * FROM home_atlas_cache WHERE id=1').get(),
        undefined,
      );
    } finally {
      lock.close();
    }
    assert.equal((await next()).atlasBuilding, false);
    const first = (await next()).navigation;
    assert.equal(first.id, 1);
    // Only the 13,000 personal rows belong to this Library.
    assert.equal(first.result.window.total, 13000);
    assert.equal(first.result.window.ids[0], 'item-1');
    const last = (await next()).navigation;
    assert.equal(last.id, 5);
    assert.deepEqual(last.result.window.ids.slice(-2), [
      'item-12999',
      'item-13000',
    ]);
  },
);

for (const phase of ['stream-in', 'manifest verification']) {
  test(
    'the Home clock verifies once and honors native revocation during ' + phase,
    async (t) => {
      const folder = fs.mkdtempSync(join(tmpdir(), 'watched-copies-'));
      t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
      let tick;
      let ctx = await session(t, {
        scheduleFolderCheck(fn, ms) {
          assert.equal(ms, 900000);
          tick = fn;
          return { unref() {} };
        },
      });
      const read = () => ctx.home.request({ op: 'read', windowed: true });
      const id = (await read()).rows[0].id;
      const send = async (op, value) => {
        const state = await ctx.home.request({
          op,
          value,
          id,
          windowed: true,
          revision: (await read()).revision,
        });
        assert.ifError(state.error);
        return state;
      };
      const history = () => send('transferHistory', { index: 0 });
      fs.writeFileSync(join(folder, 'first.txt'), 'river');
      await send('inspect', {
        folder: 'incoming',
        urls: [require('node:url').pathToFileURL(folder).href],
      });
      const first = await send('migrate', { watch: true });
      const value = { enable: true, offer: first.watch.offer };
      assert.ok(value.offer);
      const web = await ctx.get();
      assert.ok(!('watch' in web));
      assert.ok(!JSON.stringify(web).includes(value.offer));
      const denied = await ctx.post({
        op: 'watchAuto',
        id,
        revision: web.revision,
        value,
      });
      assert.ok(denied.status >= 400);
      assert.equal((await send('watchAuto', value)).watch.automatic, true);
      fs.writeFileSync(join(folder, 'second.txt'), 'rain');
      await tick();
      assert.equal((await read()).watch.state, 'changed');
      assert.equal((await history()).total, 1);
      const notices = ctx.changes();
      await Promise.all([tick(), tick()]);
      assert.equal(ctx.changes(), notices + 1);
      await tick();
      assert.equal(ctx.changes(), notices + 1);
      const second = await history();
      assert.equal(second.total, 2);
      assert.equal(second.receipt.verified, 1);
      assert.equal(second.receipt.verifiedBytes, 4);

      // Revoke on the native command pipe during either source streaming
      // or the manifest's final readback, before the Crux transaction.
      const large = join(fs.realpathSync(folder), 'third.bin');
      const bytes = Buffer.alloc(2 * 1024 * 1024, 12);
      fs.writeFileSync(large, bytes);
      const object = join(
        ctx.dir,
        'objects',
        require('node:crypto').createHash('sha256').update(bytes).digest('hex'),
      );
      await tick();
      const { revision } = await read();
      const open = fs.promises.open;
      let opens = 0,
        revoke;
      const hook = t.mock.method(
        fs.promises,
        'open',
        async function (path, ...args) {
          if (
            phase === 'stream-in'
              ? path === large && ++opens === 2
              : path === object && fs.existsSync(object) && !revoke
          )
            revoke = ctx.home.request({
              op: 'watchAuto',
              windowed: true,
              id,
              revision,
              value: { enable: false },
            });
          return open.call(this, path, ...args);
        },
      );
      await tick();
      hook.mock.restore();
      assert.ok(revoke, 'intercepted ' + phase);
      assert.ifError((await revoke).error);
      assert.notEqual((await read()).watch.automatic, true);
      assert.ok((await read()).migration);
      ctx = await ctx.restart(async (db) => {
        const found = await db.get(
          "SELECT count(*) n FROM cruxes WHERE title='third.bin'",
        );
        assert.equal(found.n, 0, 'revoked before the Crux was committed');
      });
      const paused = await read();
      assert.notEqual(paused.watch.automatic, true);
      assert.ok(paused.migration);
      await tick();
      await tick();
      assert.equal((await history()).total, 2);
      await send('migrate');
      assert.equal((await history()).total, 3);
      assert.equal(
        (await history()).receipt.verifiedBytes,
        fs.statSync(large).size,
      );
      assert.notEqual((await read()).watch.automatic, true);
    },
  );
}

test('Files preview serves current originals only within the owner or separate phone grant', async (t) => {
  const { home, call, code, devices, host } = await phoneSession(t);
  const dir = fs.mkdtempSync(join(tmpdir(), 'browser-preview-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const { token } = await call('/api/pair', code, {});
  const { origin, hash } = new URL(home.url);
  const headers = { Authorization: 'Bearer ' + hash.slice(1) };
  const shelf = async () =>
    (await fetch(origin + '/api/shelf', { headers })).json();
  const start = await (await fetch(origin + '/api/files', { headers })).json();
  const id = start.items[0].id;
  const originals = {
    'Map.html': '<img src="outside">secret text',
    'Path.md': 'a'.repeat(4095) + '🌿'.repeat(36000),
    'Hidden.svg': '<svg onload="alert(1)"/>',
    'Fake.docx': '<script>never</script>',
    'Leaf.png': Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64',
    ),
    'Fake.wav': 'not a real wave file',
    'Fake.png': 'not an image',
    'Binary.txt': 'x\0x',
    'Film.bin': Buffer.alloc(16 * 1024 ** 2 + 7, 77),
  };
  const urls = Object.entries(originals).map(([name, bytes]) => {
    const path = join(dir, name);
    fs.writeFileSync(path, bytes);
    return require('node:url').pathToFileURL(path).href;
  });
  const plan = await home.request({
    op: 'inspect',
    id,
    revision: start.revision,
    value: { folder: false, urls },
  });
  assert.ifError(plan.error);
  const result = await home.request({
    op: 'migrate',
    id,
    revision: plan.revision,
  });
  assert.ifError(result.error);
  const { revision } = result;
  const row = (title) => result.rows.find((r) => r.title === title).id;
  const path = (item, rev = revision) =>
    '/api/preview?' + new URLSearchParams({ id: item, revision: rev });
  const read = (url) => fetch(origin + url, { headers });
  const item = row('Map.html');
  const link = path(item);
  const share = (body, auth = headers) =>
    fetch(origin + '/api/visit-file', {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  const list = { op: 'list', folder: id, start: 0, query: '' };
  const selection = {
    op: 'read',
    revision,
    id: item,
    name: 'Map.html',
    size: Buffer.byteLength(originals['Map.html']),
  };
  assert.equal((await share(list, {})).status, 401);
  for (const body of [list, selection])
    assert.equal((await call('/api/visit-file', token, body)).status, 403);
  assert.equal((await read('/api/visit-file')).status, 405);
  const choices = await (await share(list)).json();
  assert.equal(choices.revision, revision);
  assert.ok(
    choices.items.some((i) => i.id === item && i.size === selection.size),
  );
  assert.doesNotMatch(JSON.stringify(choices), /secret text/);
  assert.equal((await share({ ...selection, path: 'original' })).status, 400);
  assert.equal((await share({ ...selection, size: 16777217 })).status, 400);
  for (const patch of [
    { name: 'Other' },
    { size: 0 },
    { id },
    { revision: start.revision },
  ])
    assert.equal((await share({ ...selection, ...patch })).status, 409);
  const copy = await share(selection);
  assert.equal(copy.headers.get('cache-control'), 'no-store');
  assert.equal(copy.headers.get('content-type'), 'application/octet-stream');
  assert.equal(await copy.text(), originals['Map.html']);
  const review = {
    ...selection,
    op: 'prepare',
    id: row('Film.bin'),
    name: 'Film.bin',
    size: originals['Film.bin'].length,
  };
  assert.equal((await call('/api/visit-file', token, review)).status, 403);
  assert.equal((await share({ ...review, op: 'read' })).status, 400);
  assert.equal(
    (await share({ ...review, op: 'stream', ticket: 'missing' })).status,
    409,
  );
  const approved = await share(review);
  assert.equal(approved.status, 200);
  const { ticket } = await approved.json();
  const stream = { ...review, op: 'stream', ticket };
  assert.equal((await call('/api/visit-file', token, stream)).status, 403);
  assert.equal(
    (await share({ ...stream, revision: start.revision })).status,
    409,
  );
  assert.equal((await share({ ...stream, name: 'Other' })).status, 409);
  assert.equal((await share({ ...stream, path: 'Film.bin' })).status, 400);
  const bytes = await share(stream);
  assert.equal(bytes.status, 200);
  assert.equal(bytes.headers.get('cache-control'), 'no-store');
  assert(Buffer.from(await bytes.arrayBuffer()).equals(originals['Film.bin']));
  assert.equal((await share(stream)).status, 409);
  assert.equal((await read(link)).status, 200);
  assert.equal((await fetch(origin + link)).status, 401);
  assert.equal((await call(link, token)).status, 403);
  const document = path(row('Fake.docx'));
  assert.deepEqual(await (await read(document)).json(), { document: true });
  assert.deepEqual(await (await read(document + '&document=text')).json(), {});
  assert.equal((await call(document + '&document=text', token)).status, 403);
  assert.equal((await read(document + '&document=raw')).status, 400);
  assert.equal((await read(document + '&document=text&path=a')).status, 400);
  assert.equal(
    (await read(path(row('Fake.docx'), start.revision) + '&document=text'))
      .status,
    409,
  );
  assert.deepEqual(await (await read(path(row('Fake.wav')))).json(), {});
  assert.equal((await read(link + '&path=original')).status, 400);
  assert.equal((await read(link + '&id=' + id)).status, 400);
  assert.equal((await read(path(item, start.revision))).status, 409);
  assert.equal((await read(path(id))).status, 404);
  const page = await read(link);
  assert.equal(page.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await page.json(), {
    text: originals['Map.html'],
    truncated: false,
  });
  assert.deepEqual(await (await read(path(row('Path.md')))).json(), {
    text: 'a'.repeat(4095),
    truncated: true,
  });
  for (const name of ['Hidden.svg', 'Fake.png', 'Binary.txt'])
    assert.deepEqual(await (await read(path(row(name)))).json(), {});
  assert.doesNotMatch(JSON.stringify(await shelf()), /secret text/);
  assert.doesNotMatch(
    await (await read('/api/atlas?id=' + item)).text(),
    /secret text/,
  );
  const first = (await devices()).devices[0];
  assert.equal(first.previews, undefined);
  const head = () => call(link, token, undefined, undefined, true);
  assert.equal((await head()).status, 403);
  const preview = (enabled) =>
    devices({ op: 'previews', id: first.id, enabled });
  await preview(true);
  const second = await devices({
    op: 'invite',
    name: 'Second',
    host,
    edit: false,
  });
  const stranger = await call('/api/pair', second.code.split(':').at(-1), {});
  assert.equal((await call(link, stranger.token)).status, 403);
  assert.deepEqual(await head(), { status: 204 });
  // A response started under a withdrawn grant cannot use a replacement.
  const prototype = require(runtime).LocalGraphRuntime.prototype;
  const query = prototype.all;
  let replaced = false;
  const pending = t.mock.method(prototype, 'all', async function (sql, args) {
    const rows = await query.call(this, sql, args);
    if (
      !replaced &&
      sql.includes('chain(member,id)') &&
      rows.some((row) => row.member === item)
    ) {
      replaced = true;
      await preview(false);
      await preview(true);
    }
    return rows;
  });
  assert.deepEqual(await call(link, token), { status: 403 });
  assert.equal(replaced, true);
  pending.mock.restore();
  assert.equal((await call(link, token)).text, originals['Map.html']);
  assert.equal((await call(path(row('Leaf.png')), token)).pixelWidth, 1);
  assert.equal((await call(path(row('Path.md')), token)).truncated, true);
  assert.equal((await call(document + '&document=text', token)).status, 403);
  assert.deepEqual(await call(document, token), { status: 200 });
  assert.equal((await call('/api/visit-file', token, selection)).status, 403);
  assert.equal(
    (
      await call('/api/devices', token, {
        op: 'previews',
        id: first.id,
        enabled: true,
      })
    ).status,
    403,
  );
  const shelfPath = '/api/shelf?view=files&id=' + item;
  const webFiles = await (await read(shelfPath)).json();
  assert.equal(Object.hasOwn(webFiles.items.find((r) => r.id === item), 'original'), false);
  const phoneFiles = await call(shelfPath, token);
  assert.equal(phoneFiles.items.find((r) => r.id === item).original, true);
  assert.doesNotMatch(JSON.stringify(phoneFiles), /secret text/);
  await preview(false);
  assert.equal((await head()).status, 403);
  assert.equal((await call(link, token)).status, 403);
  assert.equal((await call('/api/shelf', token)).status, 200);
  await preview(true);
  const trash = await home.request({ op: 'trash', id: item, revision });
  assert.equal((await head()).status, 409);
  assert.equal((await call(path(item, trash.revision), token)).status, 404);
  assert.ifError(trash.error);
  assert.equal((await read(link)).status, 409);
  assert.equal((await read(path(item, trash.revision))).status, 404);
  assert.equal((await share(selection)).status, 409);
  assert.equal(
    (await share({ ...selection, revision: trash.revision })).status,
    409,
  );
});

test('Browser history can only reverse unbroken edits in the same local tab', async (t) => {
  const { home, call, code } = await phoneSession(t);
  const { token } = await call('/api/pair', code, {});
  const { origin, hash } = new URL(home.url);
  const headers = {
    Authorization: 'Bearer ' + hash.slice(1),
    'Content-Type': 'application/json',
  };
  const get = async () =>
    (await fetch(origin + '/api/shelf', { headers })).json();
  const post = (input, ticket = 'start', path = '/api/shelf') =>
    fetch(origin + path, {
      headers: { ...headers, 'X-Home-History': ticket },
      method: 'POST',
      body: JSON.stringify(input),
    });
  let current = await get();
  const root = current.items[0].id;
  async function write(input, ticket = current.history?.ticket) {
    const response = await post(
      { ...input, revision: current.revision },
      ticket,
    );
    assert.equal(response.status, 200);
    current = await response.json();
    assert.ok(current.history.ticket && current.history.ticket !== ticket);
  }
  const leaf = {
    op: 'create',
    id: root,
    title: 'Leaf',
    text: 'Alpha',
    garden: false,
  };
  await write(leaf);
  const id = current.focus,
    old = current.history.ticket;
  assert.equal(current.history.undo, 'create');
  assert.equal((await get()).history, undefined);
  await write({ op: 'edit', id, text: 'Beta' });
  await write({ op: 'rename', id, parent: root, title: 'Petal' });
  const undo = () => ({ op: 'undo', revision: current.revision });
  assert.equal((await call('/api/shelf', token, undo())).status, 403);
  assert.equal((await post(undo(), old)).status, 409);
  assert.equal(
    (await post({ ...undo(), id }, current.history.ticket)).status,
    400,
  );
  assert.equal(
    (await post(undo(), current.history.ticket, '/api/files')).status,
    400,
  );
  await write({ op: 'undo' });
  assert.equal(current.items.find((i) => i.id === id).title, 'Leaf');
  assert.equal(current.history.redo, 'rename');
  await write({ op: 'undo' });
  assert.equal(current.items.find((i) => i.id === id).text, 'Alpha');
  await write({ op: 'undo' });
  assert.ok(!current.items.some((i) => i.id === id));
  assert.equal(current.history.undo, undefined);
  await write({ op: 'redo' });
  assert.equal(current.focus, id);
  await write({ op: 'edit', id, text: 'Gamma' });
  assert.equal(current.history.redo, undefined);
  assert.equal(
    (await post({ ...undo(), op: 'redo' }, current.history.ticket)).status,
    409,
  );
  // Undo the restore independently from the original move to Trash.
  await write({ ...leaf, title: 'Canopy', text: '', garden: true });
  const parent = current.focus;
  const findLeaf = () => current.items.find((item) => item.id === id);
  await write({ op: 'syncTags', id, parent: root, text: 'dawn' });
  await write({ op: 'move', id, parent: root, to: parent });
  await write({ op: 'trash', id, parent });
  assert.equal(findLeaf(), undefined);
  await write({ op: 'restore', id, parent });
  assert.equal(current.history.undo, 'restore');
  assert.equal(findLeaf().parent, parent);
  await write({ op: 'undo' });
  assert.equal(findLeaf(), undefined);
  assert.equal(current.history.undo, 'trash');
  await write({ op: 'undo' });
  assert.equal(findLeaf().parent, parent);
  await write({ op: 'undo' });
  assert.equal(findLeaf().parent, root);
  assert.deepEqual(findLeaf().tags, ['dawn']);
  await write({ op: 'undo' });
  assert.deepEqual(findLeaf().tags ?? [], []);
  await write({ op: 'redo' });
  assert.deepEqual(findLeaf().tags, ['dawn']);
  assert.equal(findLeaf().text, 'Gamma');

  const prior = current.history.ticket;
  await write({ ...leaf, title: 'Other tab' }, 'start');
  assert.equal((await post(undo(), prior)).status, 409);
  await write({ op: 'undo' });
  assert.equal(current.history.undo, undefined);
  assert.equal((await post(undo(), current.history.ticket)).status, 409);
  const desktop = await home.request({
    op: 'edit',
    id,
    revision: current.revision,
    value: 'Native',
  });
  assert.ok(!desktop.error);
  assert.equal(
    (
      await post(
        { op: 'redo', revision: desktop.revision },
        current.history.ticket,
      )
    ).status,
    409,
  );
  assert.equal((await get()).items.find((i) => i.id === id).text, 'Native');
});

test('Files history is scoped to one active organizer, never to another phone or a browser', async (t) => {
  const session = await phoneSession(t, { manage: true });
  const { devices, call, host, code } = session;
  const { token } = await call('/api/pair', code, {});
  const joinPhone = async (name, manage) => {
    const invite = await devices({
      op: 'invite',
      host,
      name,
      manage,
      edit: true,
    });
    return (await call('/api/pair', invite.code.split(':').pop(), {})).token;
  };
  const other = await joinPhone('Other', true),
    editor = await joinPhone('Editor', false);
  const shelf = '/api/shelf';
  const first = await call(shelf, token);
  const create = {
    op: 'create',
    id: first.items[0].id,
    garden: false,
    title: 'Leaf',
    text: 'Green',
    revision: first.revision,
  };
  const saved = await call(shelf, token, create, 'start');
  assert.equal(saved.status, 200);
  assert.equal(saved.history.undo, 'create');
  const { ticket } = saved.history;
  const undo = { op: 'undo', revision: saved.revision };
  assert.equal((await call(shelf, token)).history, undefined);
  assert.equal((await call(shelf, editor, undo, ticket)).status, 403);
  assert.equal((await call(shelf, other, undo, ticket)).status, 409);
  assert.equal((await call(shelf, token, undo)).status, 403);
  assert.equal(
    (await call(shelf, token, { ...undo, id: saved.focus }, ticket)).status,
    400,
  );
  const { origin, hash } = new URL(session.home.url);
  const local = async (body, key) =>
    fetch(origin + shelf, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + hash.slice(1),
        'Content-Type': 'application/json',
        'X-Home-History': key,
      },
      body: JSON.stringify(body),
    });
  assert.equal((await local(undo, ticket)).status, 409);
  const removed = await call(shelf, token, undo, ticket);
  assert.equal(removed.status, 200);
  assert.equal(removed.history.redo, 'create');
  assert.ok(!removed.items.some((row) => row.id === saved.focus));
  const redo = { op: 'redo', revision: removed.revision };
  assert.equal((await call(shelf, token, redo, ticket)).status, 409);
  const restored = await call(shelf, token, redo, removed.history.ticket);
  assert.equal(restored.focus, saved.focus);
  assert.equal(
    restored.items.find((row) => row.id === saved.focus).text,
    'Green',
  );
  const { id } = (await devices()).devices.find((d) => d.name === 'Phone');
  await devices({ op: 'revoke', id });
  const again = await joinPhone('Phone', true);
  const latest = { ...undo, revision: restored.revision };
  assert.equal(
    (await call(shelf, token, latest, restored.history.ticket)).status,
    403,
  );
  assert.equal(
    (await call(shelf, again, latest, restored.history.ticket)).status,
    409,
  );
  const edited = await call(
    shelf,
    editor,
    { op: 'edit', id: saved.focus, text: 'Rain', revision: latest.revision },
    'start',
  );
  assert.equal(edited.status, 200);
  assert.equal(edited.history, undefined);
  const web = await (
    await local(
      { ...create, title: 'Local', revision: edited.revision },
      'start',
    )
  ).json();
  assert.equal(
    (
      await call(
        shelf,
        again,
        { ...undo, revision: web.revision },
        web.history.ticket,
      )
    ).status,
    409,
  );
  assert.equal((await call('/api/agenda', again, { op: 'list' })).status, 403);
  assert.equal((await call('/api/lights', again, { op: 'list' })).status, 403);
});
// The packaged service runs with --jitless. Node's fetch test client
// requires WebAssembly, so use plain HTTP to exercise this exact build.
function vaultRequest(url, headers, payload) {
  return new Promise((resolve, reject) => {
    const method = payload ? 'POST' : 'GET';
    const req = require('node:http').request(url, { headers, method }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (part) => (text += part));
      res.on('error', reject);
      res.on('end', () => resolve({ status: res.statusCode, text }));
    });
    req.on('error', reject);
    req.end(payload && JSON.stringify(payload));
  });
}

test('Home vault sync and external recovery use only native grants, reject a substituted drive and preserve the original', async (t) => {
  const { home, dir, url, headers } = await session(t);
  const base = fs.mkdtempSync(join(tmpdir(), 'vault-test-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const path = join(base, 'drive'),
    output = join(base, 'restore');
  fs.mkdirSync(path);
  fs.mkdirSync(output);
  const pick = (path, restore = false) =>
    home.navigate({
      op: restore ? 'restoreFolder' : 'backupFolder',
      id: restore ? 'restore-folder' : 'backup-folder',
      v: 1,
      path,
    });
  const account = async (op, details = {}, status = 200) => {
    const response = await vaultRequest(url.origin + '/api/account', headers, {op, ...details});
    const value = JSON.parse(response.text);
    assert.equal(response.status, status, JSON.stringify(value));
    assert.doesNotMatch(JSON.stringify(value), /synthetic secret|vault-test-/);
    return value;
  };
  const wait = async () => {
    for (let i = 0; i < 300; i++) {
      const s = await account('status');
      if (!s.busy) return s;
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.fail('Backup timed out');
  };
  const old = await account('status');
  assert.equal(old.drive, false);
  await account('backupFolder', { revision: old.revision, path }, 400);
  assert.equal((await pick(dir)).result.ok, false);
  assert.equal((await pick(path)).result.ok, true);
  assert.equal((await pick(output, true)).result.ok, true);
  await account('list', { revision: old.revision, destination: 'drive' }, 400);
  const { revision } = await account('status');
  const args = {
    revision,
    destination: 'drive',
    passphrase: 'synthetic secret only',
    confirm: true,
    daily: true,
  };
  await account('backup', { ...args, confirm: false }, 400);
  assert.deepEqual(fs.readdirSync(path), []);
  await account('backup', args);
  let state = await wait();
  assert.ok(state.result.id, state.result.error);
  assert.equal(state.daily, 'drive');
  await account('syncNow', { revision, destination: 'drive', confirm: true });
  state = await wait();
  assert.equal(state.daily, 'drive');
  await account('stopDaily', { revision });
  await account('syncNow', args, 400);
  const copies = await account('list', { revision, destination: 'drive' });
  assert.ok(copies.snapshots.length);
  const restore = { ...args, id: copies.snapshots[0].id, external: true };
  await account('restore', {
    ...restore,
    passphrase: 'wrong synthetic phrase',
  });
  assert.match((await wait()).result.error, /restore/i);
  assert.deepEqual(fs.readdirSync(output), []);
  await account('restore', restore);
  const { result, daily } = await wait();
  assert.equal(daily, undefined);
  assert.ok(result.folder, result.error);
  const restored = await startHome(
    runtime,
    join(output, result.folder, 'Home-v1'),
  );
  await restored.close();
  assert.equal(
    (await vaultRequest(url.origin + '/api/files', headers)).status,
    200,
  );
  fs.renameSync(path, join(base, 'away'));
  fs.mkdirSync(path);
  await account('backup', args);
  assert.match((await wait()).result.error, /original drive/);
  assert.deepEqual(fs.readdirSync(path), []);
});

test('Home vault restores a cloud copy over the account transport and handles quota and logout without leaking data', async (t) => {
  const { Readable } = require('node:stream');
  const { homeAccount } = require(join(runtime, 'home.cjs'));
  const objects = new Map(),
    snapshots = [];
  let quota = true;
  const account = homeAccount(async ({ headers, path, body, method }) => {
    const reply = (value, statusCode = 200) =>
      Object.assign(
        Readable.from([
          Buffer.isBuffer(value) ? value : Buffer.from(JSON.stringify(value)),
        ]),
        { statusCode },
      );
    if (path === '/auth/login')
      return reply({
        accessToken: 'mock-only-bearer',
        refreshToken: 'mock-refresh',
        expiresIn: 3600,
      });
    assert.equal(headers.authorization, 'Bearer mock-only-bearer');
    if (path === '/inference/usage')
      return reply({
        planId: 'gardener',
        available: true,
        eligible: true,
        windows: [],
      });
    if (path === '/billing/me')
      return reply({ plan: { id: 'gardener' }, status: 'active' });
    if (path === '/home-backups/usage')
      return reply({
        planId: 'gardener', planName: 'Gardener', storageBytes: 250, usedBytes: 500,
        limitBytes: 1000, hardLimitBytes: 2000, publishedBytes: 100,
        transferBytes: 200, transferLimitBytes: 3000, publishedTransferBytes: 80,
      });
    if (path === '/home-backups/snapshots') {
      if (method === 'GET')
        return reply({
          snapshots,
          usedBytes: 500,
          storageBytes: 250,
          limitBytes: 1000,
        });
      const { id } = JSON.parse(body);
      assert.ok(objects.has(id));
      const receipt = { id, createdAt: new Date().toISOString() };
      snapshots.push(receipt);
      return reply(receipt);
    }
    if (path === '/home-backups/missing')
      return reply({
        missing: JSON.parse(body).ids.filter((id) => !objects.has(id)),
      });
    assert.match(path, /^\/home-backups\/objects\/[a-f0-9]{64}$/);
    const id = path.split('/').pop();
    if (method === 'GET') return reply(objects.get(id));
    assert.equal(method, 'PUT');
    if (quota) return reply({}, 402);
    const boundary = headers['content-type'].split('boundary=')[1];
    const bytes = body.subarray(
      body.indexOf('\r\n\r\n') + 4,
      body.lastIndexOf('\r\n--' + boundary + '--'),
    );
    assert.ok(
      bytes.length > 0 &&
        bytes.length <= 5242880 &&
        !bytes.includes('SQLite format') &&
        !bytes.includes('mock-only-bearer'),
    );
    if (!objects.has(id)) objects.set(id, bytes);
    return reply({ id });
  });
  const { url, headers, dir } = await session(t, {
    account,
    personalOpenAI: true,
  });
  const call = async (op, details = {}, status = 200) => {
    const r = await vaultRequest(url.origin + '/api/account', headers, {op, ...details});
    const text = r.text;
    assert.equal(r.status, status, text);
    assert.doesNotMatch(text, /mock-only-bearer|mock-refresh|synthetic secret/);
    return JSON.parse(text);
  };
  const wait = async () => {
    for (let i = 0; i < 300; i++) {
      const state = await call('status');
      if (!state.busy) return state;
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.fail('Cloud timeout');
  };
  const before = await call('status');
  const { revision } = await call('login', {
    revision: before.revision,
    email: 'owner@example.test',
    code: 'fixture',
  });
  const usage = await call('usage', { revision });
  assert.equal(usage.usage.cloud.storageBytes, 250);
  assert.deepEqual(usage.usage.subscription, { plan: 'gardener', kind: 'active' });
  assert.equal(usage.usage.ai.plan, 'gardener');
  const args = {
    revision,
    passphrase: 'synthetic secret only',
    destination: 'cloud',
    confirm: true,
    daily: true,
  };
  await call('backup', args);
  assert.match((await wait()).result.error, /limit/);
  assert.equal(snapshots.length, 0);
  quota = false;
  await call('backup', args);
  const state = await wait();
  assert.ok(state.result.id, state.result.error);
  assert.equal(state.daily, 'cloud');
  await call('restore', { ...args, id: state.result.id });
  const { result } = await wait();
  assert.ok(result.folder, result.error);
  const output = join(dir, '..', result.folder);
  t.after(() => fs.rmSync(output, { recursive: true, force: true }));
  const copy = await startHome(runtime, join(output, 'Home-v1'));
  await copy.close();
  const signedOut = await call('logout', { revision });
  assert.equal(signedOut.daily, undefined);
  assert.equal(signedOut.email, undefined);
  await call('backup', args, 400);
});

test('Builder saves one real Library Crux, preserves its route and reopens the latest source', async (t) => {
  let profile = await session(t);
  let seq = 0;
  const send = (op, options = {}) =>
    profile.home.navigate({ v: 1, id: ++seq, op, ...options });
  const command = async (value, revision) =>
    (await send('builder', { value, revision })).result;
  const { ids, apps } = await send('hello');
  assert.ok(
    apps.some(
      (a) => a.role === 'builder' && a.parentId === ids.apps && !a.modifiable,
    ),
  );
  assert.equal(apps.at(-1).role, 'visit');
  const list = await command({ action: 'list' });
  assert.deepEqual(list.projects, []);
  const input = {
    action: 'save',
    kind: 'quiz',
    title: 'Builder',
    body: 'Sky? | Blue | Green',
  };
  const saved = await command(input, list.revision);
  assert.ifError(saved.error);
  assert.equal(profile.changes(), 1);
  const { id, parentId } = saved.project;
  assert.notEqual(id, ids.builder);
  assert.equal(parentId, ids.library);
  const address = { cruxId: id, gardenId: ids.library };
  const { result: detail } = await send('open', address);
  assert.equal(detail.builder, true);
  assert.equal(detail.role, undefined);
  assert.equal(detail.teaser, input.body);
  assert.equal(
    (await send('map', { revision: saved.revision, address })).result.resolved,
    id,
  );
  assert.ok((await command(input, list.revision)).error);
  const edit = { ...input, id, body: 'Ocean? | Blue | Green' };
  for (const change of [
    { title: 'Rename' },
    { kind: 'file' },
    { id: ids.builder },
    { id: null },
  ])
    assert.ok((await command({ ...edit, ...change }, saved.revision)).error);
  const edited = await command(edit, saved.revision);
  assert.ifError(edited.error);
  assert.equal(edited.project.id, id);
  assert.equal(profile.changes(), 2);
  const read = () => command({ action: 'read', id });
  assert.deepEqual((await read()).project, edited.project);
  const undone = await profile.home.request({
    op: 'undo',
    revision: edited.revision,
  });
  assert.ifError(undone.error);
  assert.deepEqual((await read()).project, saved.project);
  const fromLibrary = await profile.home.request({
    op: 'edit',
    id,
    revision: undone.revision,
    value: edit.body,
  });
  assert.ifError(fromLibrary.error);
  profile = await profile.restart();
  assert.deepEqual((await send('hello')).ids, ids);
  const reopened = await read();
  assert.deepEqual(reopened.project, edited.project);
  const folder = await profile.home.request({
    op: 'create',
    revision: reopened.revision,
    id: ids.library,
    value: { garden: true, title: 'Games' },
  });
  assert.ifError(folder.error);
  const moved = await profile.home.request({
    op: 'move',
    revision: folder.revision,
    id,
    expectedParent: ids.library,
    value: folder.focus,
  });
  assert.ifError(moved.error);
  const relocated = await read();
  assert.equal(relocated.project.parentId, folder.focus);
  assert.notEqual(relocated.project.parentId, ids.games);
  assert.equal(relocated.parentTitle, 'Games');
  assert.equal(relocated.project.parentTitle, undefined);
  const trashed = await profile.home.request({
    op: 'trash',
    revision: moved.revision,
    id: folder.focus,
    value: true,
  });
  assert.ifError(trashed.error);
  assert.ok((await read()).error);
  assert.ok((await command(edit, trashed.revision)).error);
  assert.deepEqual((await command({ action: 'list' })).projects, []);
  const other = await session(t);
  assert.ok(
    (
      await other.home.navigate({
        v: 1,
        id: 1,
        op: 'builder',
        value: { action: 'read', id },
      })
    ).result.error,
  );
});

test('Builder validates sources, keeps data inert and pages through recent projects without reading bodies', async (t) => {
  const first = await session(t);
  let serial = 0;
  const command = async (value, fields = {}) =>
    (
      await first.home.navigate({
        v: 1,
        id: ++serial,
        op: 'builder',
        value,
        ...fields,
      })
    ).result;
  const list = (offset) => command({ action: 'list', offset });
  let { revision } = await list();
  const save = (kind, body, fields) =>
    command(
      { action: 'save', kind, title: 'Home', body },
      { revision, ...fields },
    );
  const art = Array(16).fill('0123456701234567').join('\n');
  const music = Array(8).fill('0000000000000000').join('\n');
  for (const [kind, body] of [
    ['file', '  '],
    ['file', 'f\0x'],
    ['file', 'a'.repeat(12001)],
    ['file', '\ud800'],
    ['exe', 'run'],
    ['quiz', 'one | two'],
    ['quiz', 'one | two | Two '],
    ['quiz', 'one | | three'],
    ['quiz', ' | two | three'],
    ['quiz', 'one|2|3|4|5|6|7|8'],
    ['quiz', 'one|2|3\n'.repeat(51)],
    ['art', art.slice(1)],
    ['art', art.replace('1', '9')],
    ['music', music + '\n0'],
    ['music', music.replace('0', '2')],
    ['music', music.replace(/^0/gm, '1')],
  ])
    assert.ok((await save(kind, body)).error);
  assert.ok((await list(-1)).error);
  assert.equal(
    (await save('file', 'test', { browser: true })).status,
    'unavailable',
  );
  assert.deepEqual((await list()).projects, []);
  assert.equal(first.changes(), 0);
  const emitted = [];
  for (const [kind, body] of [
    ['quiz', 'One|2|3|4|5|6|7\r\nTwo|Yes|No'],
    ['website', '<script>throw Error()</script>'],
    ['art', art],
    ['music', music],
    ['music', music.replace('0', '1')],
    ...Array.from({ length: 13 }, (_, i) => ['file', 'File ' + i]),
  ]) {
    const result = await save(kind, body);
    assert.ifError(result.error);
    assert.equal(result.project.kind, kind);
    const { id } = result.project;
    assert.equal((await command({ action: 'read', id })).project.body, body);
    emitted.unshift(id);
    revision = result.revision;
  }
  const page1 = await list(0),
    page2 = await list(page1.next);
  assert.equal(page1.next, 16);
  assert.equal(page2.next, undefined);
  const projects = [...page1.projects, ...page2.projects];
  assert.ok(projects.every((p) => !Object.hasOwn(p, 'body')));
  assert.deepEqual(
    projects.map((p) => p.id),
    emitted,
  );
});

test('Builder upgrades existing Homes without adopting personal namesakes or changing other routes', async (t) => {
  const first = await session(t);
  const { ids } = await first.home.navigate({ v: 1, op: 'hello', id: 1 });
  const { revision } = await first.get();
  const note = await first.home.request({
    op: 'create',
    id: ids.library,
    revision,
    value: { title: 'Builder', description: 'My original', builder: 'quiz' },
  });
  assert.ifError(note.error);
  const ready = await first.restart(async (db) => {
    const key = 'home:destinations:1';
    const plan = JSON.parse(
      (await db.listSettings()).find((entry) => entry.key === key).value,
    );
    await db.run('DELETE FROM dimensions WHERE source_id=? OR target_id=?', [
      ids.builder,
      ids.builder,
    ]);
    await db.run('DELETE FROM cruxes WHERE id=?', [ids.builder]);
    delete plan.ids.builder;
    await db.putSetting(key, JSON.stringify(plan));
  });
  const next = await ready.home.navigate({ v: 1, op: 'hello', id: 1 });
  assert.notEqual(next.ids.builder, note.focus);
  assert.deepEqual(next.ids, { ...ids, builder: next.ids.builder });
  assert.equal(next.apps.filter((a) => a.role === 'builder').length, 1);
  const { result } = await ready.home.navigate({
    v: 1,
    op: 'builder',
    id: 2,
    value: { action: 'read', id: note.focus },
  });
  assert.equal(result.project.kind, 'file');
  assert.equal(result.project.body, 'My original');
  const restarted = await ready.restart();
  assert.deepEqual(
    (await restarted.home.navigate({ v: 1, op: 'hello', id: 1 })).ids,
    next.ids,
  );
});

test('Builder reads and edits a single project in a paged Library', async (t) => {
  const first = await session(t);
  const { ids } = await first.home.navigate({ v: 1, id: 1, op: 'hello' });
  const { home } = await first.restart(async (db) => {
    await db.run(
      `WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<10001)
       INSERT INTO cruxes(id,slug,title,kind,author_id,home_id,meta,created,updated)
       SELECT 'seed-'||i,'seed-'||i,'Page '||i,'page',author_id,home_id,'{}',created,updated
       FROM n CROSS JOIN cruxes WHERE id=?`,
      [ids.library],
    );
    await db.run(
      `INSERT INTO dimensions(id,source_id,target_id,type,kind,author_id,home_id,created,updated)
       SELECT 'edge-'||id,?,id,'garden','membership',author_id,home_id,created,updated
       FROM cruxes WHERE id LIKE 'seed-%'`,
      [ids.library],
    );
  });
  let serial = 1;
  const send = async (value, revision) =>
    (
      await home.navigate({
        v: 1,
        id: ++serial,
        op: 'builder',
        value,
        revision,
      })
    ).result;
  const { revision } = await send({ action: 'list' });
  const draft = {
    action: 'save',
    title: 'Landing',
    kind: 'website',
    body: 'First',
  };
  const created = await send(draft, revision);
  assert.ifError(created.error);
  const id = created.project.id;
  const updated = await send(
    { ...draft, id, body: 'Second' },
    created.revision,
  );
  assert.ifError(updated.error);
  assert.equal(updated.project.id, id);
  assert.equal((await send({ action: 'read', id })).project.body, 'Second');
  assert.deepEqual((await send({ action: 'list' })).projects, [
    { id, parentId: ids.library, title: 'Landing', kind: 'website' },
  ]);
});

test('Builder Jam bridges only one consenting owner tab to one native session, without saving', async (t) => {
  const profile = await session(t);
  const { randomUUID } = require('node:crypto');
  const origin = profile.url.origin;
  const web = (frame, headers = {}, path = '/api/jam') =>
    fetch(origin + path, {
      method: 'POST',
      headers: { ...profile.headers, origin, ...headers },
      body: JSON.stringify(frame),
    });
  let serial = 1;
  const native = async (value, fields = {}) =>
    (
      await profile.home.navigate({
        v: 1,
        id: ++serial,
        op: 'jam',
        value,
        ...fields,
      })
    ).result;
  const grid = Array(8).fill('0000000000000000').join('\n');
  const visit = {
    action: 'join',
    bridgeId: randomUUID(),
    voice: 'bell',
    body: grid.replace('0', '1'),
    beatEpoch: Date.now(),
  };
  const qt = { action: 'join', bridgeId: randomUUID(), voice: 1, body: grid };
  const ended = { active: false, ended: true };
  assert.equal(
    (await web(visit, { Authorization: 'Bearer bogus' })).status,
    401,
  );
  assert.equal(
    (await web(visit, { origin: 'https://wrong.invalid' })).status,
    403,
  );
  assert.equal((await web(visit, {}, '/api/jam?q=1')).status, 400);
  assert.equal((await web({ ...visit, body: '0'.repeat(1025) })).status, 413);
  for (const invalid of [
    { voice: 1 },
    { voice: 'unknown' },
    { body: grid.replace(/^0/gm, '1') },
    { body: grid + '\n' },
    { beatEpoch: 0 },
    { bridgeId: randomUUID() + '!' },
    { filename: 'hidden.txt' },
    { action: 'list' },
  ])
    assert.equal((await web({ ...visit, ...invalid })).status, 400);
  assert.deepEqual(await native(qt, { browser: true }), ended);
  assert.deepEqual(await native({ ...qt, voice: 3 }), ended);
  assert.deepEqual(await native({ ...qt, body: '0' }), ended);
  assert.deepEqual(await (await web(visit)).json(), { active: false });
  assert.deepEqual(await native(qt), {
    active: true,
    peerBody: visit.body,
    peerVoice: 2,
    beatEpoch: visit.beatEpoch,
  });
  const second = randomUUID();
  for (const action of ['join', 'poll', 'leave']) {
    const attempt = { action, bridgeId: second };
    assert.deepEqual(
      await (
        await web(action === 'leave' ? attempt : { ...visit, ...attempt })
      ).json(),
      ended,
    );
    assert.deepEqual(
      await native(action === 'leave' ? attempt : { ...qt, ...attempt }),
      ended,
    );
  }
  assert.deepEqual(
    await (
      await web({ ...visit, action: 'poll', voice: 'soft', body: grid })
    ).json(),
    {
      active: true,
      peerBody: grid,
      peerVoice: 'pluck',
    },
  );
  assert.deepEqual(await native({ ...qt, action: 'poll', body: visit.body }), {
    active: true,
    peerBody: grid,
    peerVoice: 0,
    beatEpoch: visit.beatEpoch,
  });
  assert.deepEqual(
    await (await web({ action: 'leave', bridgeId: visit.bridgeId })).json(),
    ended,
  );
  assert.deepEqual(await native({ ...qt, action: 'poll' }), ended);
  assert.deepEqual(await native({ ...qt, bridgeId: second }), {
    active: false,
  });
  assert.equal(
    (await (await web({ ...visit, bridgeId: randomUUID() })).json()).active,
    true,
  );
  assert.deepEqual(await native({ action: 'leave', bridgeId: second }), ended);
  assert.equal(profile.changes(), 0);
  const device = await session(t, { device: true });
  assert.equal(
    (
      await fetch(device.url.origin + '/api/jam', {
        method: 'POST',
        headers: { ...device.headers, origin: device.url.origin },
        body: JSON.stringify(visit),
      })
    ).status,
    403,
  );
  assert.deepEqual(
    (await device.home.navigate({ v: 1, id: 1, op: 'jam', value: qt })).result,
    ended,
  );
});

test('Builder Jam stops both lanes after a silent endpoint and cannot resume by polling', () => {
  const {
    createJam,
  } = require('../../apps/home-desktop/garden-view/builder-jam.cjs');
  const { randomUUID } = require('node:crypto');
  let now = 0;
  const jam = createJam(() => now);
  const body = Array(8).fill('0000000000000000').join('\n');
  const web = {
    action: 'join',
    body,
    beatEpoch: Date.now(),
    voice: 'soft',
    bridgeId: randomUUID(),
  };
  const qt = { action: 'join', body, voice: 0, bridgeId: randomUUID() };
  assert.equal(jam.native(qt).active, false);
  assert.equal(jam.web(web).active, true);
  now = 7999;
  assert.equal(jam.web({ ...web, action: 'poll' }).active, true);
  now = 8000;
  assert.equal(jam.web({ ...web, action: 'poll' }).ended, true);
  assert.equal(jam.native({ ...qt, action: 'poll' }).ended, true);
  jam.close();
});

test('Connect saves an explicitly confirmed local copy and cannot target an existing project', async (t) => {
  const profile = await session(t);
  const { home, url, headers } = profile;
  const request = (frame, extra = {}, target = profile) =>
    fetch(target.url.origin + '/api/builder-project', {
      method: 'POST',
      headers: { ...target.headers, origin: target.url.origin, ...extra },
      body: JSON.stringify(frame),
    });
  const body = Array(8).fill('0000000000000000').join('\n');
  const tune = {
    action: 'save',
    kind: 'music',
    title: 'Vibe',
    body,
    voice: 'bell',
    confirm: true,
  };
  assert.equal(
    (await request(tune, { Authorization: 'Bearer none' })).status,
    401,
  );
  assert.equal(
    (await request(tune, { origin: 'https://wrong.invalid' })).status,
    403,
  );
  assert.equal(
    (await request(tune, { 'Content-Type': 'text/plain' })).status,
    415,
  );
  assert.equal(
    (await request(tune, {}, await session(t, { device: true }))).status,
    403,
  );
  assert.equal(
    (await fetch(url.origin + '/api/builder-project', { headers })).status,
    403,
  );
  assert.equal(
    (await request({ ...tune, body: 'a'.repeat(82000) })).status,
    413,
  );
  for (const invalid of [
    { action: 'read' },
    { action: 'poll' },
    { confirm: false },
    { confirm: undefined },
    { confirm: 'true' },
    { id: null },
    { fromConnect: false },
    { title: 'Report\u202Etxt' },
    { parentId: 'elsewhere' },
    { title: '   ' },
    { title: 'a'.repeat(121) },
    { voice: 2 },
    { voice: 'unknown' },
    { voice: undefined },
    { body: 'instrument: pluck\n' + body },
    { kind: 'file' },
    { kind: 'script', voice: undefined },
    { kind: 'quiz', voice: undefined },
    { kind: 'art', voice: undefined },
    { kind: 'website', voice: undefined, body: 'a'.repeat(12001) },
  ])
    assert.equal((await request({ ...tune, ...invalid })).status, 400);
  assert.equal(profile.changes(), 0);
  let serial = 1;
  const { ids } = await home.navigate({ v: 1, id: ++serial, op: 'hello' });
  const read = async (id) =>
    (
      await home.navigate({
        v: 1,
        id: ++serial,
        op: 'builder',
        value: { action: 'read', id },
      })
    ).result.project;
  const outputs = new Set();
  for (const input of [
    tune,
    { kind: 'file', body: 'hello world' },
    { kind: 'website', body: '🌸'.repeat(6000) },
    { kind: 'quiz', body: 'What? | This | That' },
    { kind: 'art', body: Array(16).fill('0123456701234567').join('\n') },
    tune,
  ]) {
    const packet = {
      action: 'save',
      title: tune.title,
      confirm: true,
      ...input,
    };
    const response = await request(packet);
    assert.equal(response.status, 200);
    const result = await response.json();
    const { id } = result;
    assert.deepEqual(result, { id, parentId: ids.library });
    assert.ok(id && !outputs.has(id));
    outputs.add(id);
    assert.equal((await request({ ...packet, id })).status, 400);
    const project = await read(id);
    assert.deepEqual(project, {
      ...result,
      fromConnect: true,
      title: packet.title,
      kind: packet.kind,
      body: packet.body,
      ...(packet.kind === 'music' && { voice: 2 }),
    });
  }
  assert.equal(profile.changes(), outputs.size);
  const id = outputs.values().next().value;
  const { result } = await home.navigate({
    v: 1, id: ++serial, op: 'builder', value: { action: 'read', id },
  });
  const edited = await home.navigate({
    v: 1, id: ++serial, op: 'builder', revision: result.revision,
    value: { action: 'save', id, kind: 'music', title: tune.title, voice: 1, body },
  });
  assert.equal(edited.result.project.fromConnect, true);
  const reopened = await profile.restart();
  const saved = await reopened.home.navigate({
    v: 1, id: ++serial, op: 'builder', value: { action: 'read', id },
  });
  assert.equal(saved.result.project.fromConnect, true);
  assert.equal(saved.result.project.voice, 1);
});

test('Builder stores music instrument with the grid across edit, undo, restart and Growth restore', async (t) => {
  let profile = await session(t);
  let serial = 0;
  const send = async (op, fields = {}) =>
    (await profile.home.navigate({ v: 1, id: ++serial, op, ...fields })).result;
  const body = Array(8).fill('0000000000000000').join('\n');
  const save = (revision, fields) =>
    send('builder', {
      revision,
      value: {
        action: 'save',
        kind: 'music',
        title: 'Bell',
        body,
        ...fields,
      },
    });
  const { revision } = await send('builder', { value: { action: 'list' } });
  const created = await save(revision, {});
  const { id } = created.project;
  assert.equal(created.project.voice, 0);
  assert.equal(created.project.fromConnect, undefined);
  const read = () => send('builder', { value: { action: 'read', id } });
  const pluck = await save(created.revision, { id, voice: 1 });
  assert.equal(pluck.project.voice, 1);
  assert.equal(pluck.project.body, body);
  assert.equal(
    (await send('open', { cruxId: id })).teaser,
    'instrument: pluck\n' + body,
  );
  const { snapshotId } = await send('mark', {
    cruxId: id,
    title: 'Plucked',
    revision: pluck.revision,
  });
  assert.ok(snapshotId);
  const bell = await save(pluck.revision, { id, voice: 2 });
  assert.equal((await read()).project.voice, 2);
  const undo = await profile.home.request({
    op: 'undo',
    revision: bell.revision,
  });
  assert.ifError(undo.error);
  assert.deepEqual((await read()).project, pluck.project);
  assert.ok((await save(undo.revision, { id, voice: 3 })).error);
  assert.ok((await save(undo.revision, { id, voice: 'bell' })).error);
  assert.ifError((await save(undo.revision, { id, voice: 2 })).error);
  profile = await profile.restart();
  const latest = await read();
  assert.deepEqual(latest.project, bell.project);
  const restored = await send('restoreVersion', {
    cruxId: id,
    snapshotId,
    revision: latest.revision,
  });
  assert.equal(restored.id, id);
  assert.deepEqual((await read()).project, pluck.project);
});

async function atlasVisit(profile) {
  const { home, headers, url } = profile;
  let seq = 0;
  const go = (op, extra) => home.navigate({ v: 1, id: ++seq, op, ...extra });
  const { ids } = await go('hello');
  const builder = async (value, revision) =>
    (await go('builder', { value, revision })).result;
  const revision = async () => (await builder({ action: 'list' })).revision;
  const post = (frame, extra) =>
    fetch(url.origin + '/api/builder-project', {
      method: 'POST',
      headers: { ...headers, origin: url.origin, ...extra },
      body: JSON.stringify(frame),
    });
  const create = async (extra = {}) => {
    const result = await builder(
      {
        action: 'save',
        kind: 'file',
        title: 'Ideas',
        body: 'A new start',
        ...extra,
      },
      await revision(),
    );
    assert.ifError(result.error);
    return result.project;
  };
  const invite = async (id) => {
    const { inviteId, error } = await builder(
      { action: 'invite', id },
      await revision(),
    );
    assert.ifError(error);
    assert.match(inviteId, /^[0-9a-f-]{36}$/);
    return { action: 'claim', inviteId };
  };
  const claim = async (id) => {
    const response = await post(await invite(id));
    assert.equal(response.status, 200);
    return response.json();
  };
  const read = async (id) => (await builder({ action: 'read', id })).project;
  return { ids, go, builder, revision, post, create, invite, claim, read };
}

test('Atlas project saves in the selected Library folder and returns to its address after a visit', async (t) => {
  const profile = await session(t);
  const { ids, revision, builder, create, go, claim, post, read } =
    await atlasVisit(profile);
  const folder = await profile.home.request({
    op: 'create',
    revision: await revision(),
    id: ids.library,
    value: { garden: true, title: 'Sketchbook' },
  });
  assert.ifError(folder.error);
  const parentId = folder.focus;
  const project = await create({ parentId });
  assert.equal(project.parentId, parentId);
  for (const parent of [ids.home, ids.apps, project.id, null, 'absent']) {
    const denied = await builder(
      {
        action: 'save',
        kind: 'file',
        title: 'No',
        body: 'No',
        parentId: parent,
      },
      await revision(),
    );
    assert.ok(denied.error);
  }
  const { id } = project;
  const address = { cruxId: id, gardenId: parentId };
  assert.equal((await go('open', address)).result.builder, true);
  const visit = await claim(id);
  assert.deepEqual(visit.project, {
    title: 'Ideas',
    kind: 'file',
    body: 'A new start',
  });
  assert.deepEqual(Object.keys(visit).sort(), ['grant', 'project']);
  const other = await create();
  const prior = profile.changes();
  const update = {
    action: 'update',
    grant: visit.grant,
    body: 'One 🌱 Two',
    confirm: true,
  };
  assert.deepEqual(await (await post(update)).json(), { saved: true });
  assert.equal(profile.changes(), prior + 1);
  assert.deepEqual(await read(id), { ...project, body: update.body });
  assert.deepEqual(await read(other.id), other);
  assert.equal((await go('open', address)).result.teaser, update.body);
  assert.equal((await post(update)).status, 200);
  assert.equal(profile.changes(), prior + 1);
  assert.equal((await post({ ...update, body: 'Both here' })).status, 200);
  const restart = await atlasVisit(await profile.restart());
  assert.equal((await restart.post(update)).status, 409);
  assert.deepEqual(await restart.read(id), { ...project, body: 'Both here' });
  assert.equal((await restart.go('open', address)).result.teaser, 'Both here');
});

test('Atlas invitation is one-use, local, owner-confirmed and scoped to one project', async (t) => {
  const profile = await session(t);
  const { create, invite, builder, revision, post, read, go } =
    await atlasVisit(profile);
  const { id } = await create({ kind: 'quiz', body: 'Sky? | Blue | Green' });
  const action = { action: 'invite', id };
  assert.ok((await builder(action, 'stale')).error);
  assert.ok(
    (
      await go('builder', {
        browser: true,
        value: action,
        revision: await revision(),
      })
    ).result.error,
  );
  const stale = await invite(id);
  const frame = await invite(id);
  assert.equal((await post(stale)).status, 409);
  assert.equal(
    (await post(frame, { origin: 'https://unrelated.invalid' })).status,
    403,
  );
  assert.equal(
    (await post(frame, { Authorization: 'Bearer none' })).status,
    401,
  );
  const second = await atlasVisit(await session(t));
  assert.equal((await second.post(frame)).status, 409);
  assert.equal((await post({ ...frame, id })).status, 400);
  const attempts = await Promise.all([post(frame), post(frame)]);
  assert.deepEqual(attempts.map((a) => a.status).sort(), [200, 409]);
  const { grant } = await attempts.find((a) => a.ok).json();
  assert.notEqual(frame.inviteId, grant);
  assert.equal((await post({ action: 'claim', inviteId: grant })).status, 409);
  const save = {
    action: 'update',
    grant,
    body: 'Sky? | Pink | Green',
    confirm: true,
  };
  for (const bad of [
    { id },
    { parentId: id },
    { kind: 'file' },
    { title: 'Other' },
    { voice: 'bell' },
    { body: 'not a quiz' },
    { confirm: false },
    { confirm: 1 },
    { confirm: undefined },
  ]) {
    assert.equal((await post({ ...save, ...bad })).status, 400);
  }
  assert.equal((await second.post(save)).status, 409);
  assert.equal(profile.changes(), 1);
  assert.equal((await post(save)).status, 200);
  const release = { action: 'release', grant };
  assert.equal((await post(release)).status, 200);
  assert.equal((await post({ ...save, body: 'Late? | Yes | No' })).status, 409);
  assert.equal((await read(id)).body, save.body);
  assert.equal(profile.changes(), 2);
});

test('Atlas invitation keeps local links and folder identities on the owner', async (t) => {
  const { ids, builder, create, read, revision, claim, post } = await atlasVisit(await session(t));
  const target = await create();
  const path = '/garden/' + ids.library + '/crux/' + target.id;
  for (const seed of [
    { body: 'Notes\n[[' + path + '?gate=' + ids.library + ']]' },
    { kind: 'app', body: '# First page\n= Score\n' + path },
    { title: '/garden/' + ids.home },
    { kind: 'website', body: 'Address ' + encodeURIComponent(path) },
  ]) {
    const original = await create(seed);
    const result = await builder({ action: 'invite', id: original.id }, await revision());
    assert.equal(result.error, 'Remove private links before sharing.');
    assert.equal(result.inviteId, undefined);
    assert.deepEqual(await read(original.id), original);
  }
  const original = await create({ body: 'See /garden/flowers' });
  const { grant } = await claim(original.id);
  const update = { action: 'update', confirm: true, grant, body: '[[' + path + ']]' };
  assert.equal((await post(update)).status, 400);
  const copy = { action: 'save', confirm: true, kind: 'file', title: 'Guest copy', body: update.body };
  assert.equal((await post(copy)).status, 400);
  assert.deepEqual(await read(original.id), original);
  assert.equal((await post({ ...update, body: 'Safe text' })).status, 200);
});

test('Atlas invitation will not expose or overwrite a project after a local change', async (t) => {
  const profile = await session(t);
  const { create, invite, claim, revision, post, read } =
    await atlasVisit(profile);
  const { id } = await create();
  const { grant } = await claim(id);
  const pending = await invite(id);
  const changed = await profile.home.request({
    op: 'edit',
    id,
    revision: await revision(),
    value: 'Local only',
  });
  assert.ifError(changed.error);
  assert.equal((await post(pending)).status, 409);
  assert.equal(
    (await post({ action: 'update', grant, confirm: true, body: 'Old visit' }))
      .status,
    409,
  );
  assert.equal((await read(id)).body, 'Local only');
  const old = await invite(id);
  const removed = await profile.home.request({
    op: 'trash',
    id,
    revision: await revision(),
  });
  assert.ifError(removed.error);
  assert.equal((await post(old)).status, 409);
});

test('Atlas invitation keeps music notes and instrument together', async (t) => {
  const { create, claim, post, read } = await atlasVisit(await session(t));
  const body = Array(8).fill('0000000000000000').join('\n');
  const { id } = await create({ kind: 'music', voice: 2, body });
  const { project, grant } = await claim(id);
  assert.deepEqual(project, {
    title: 'Ideas',
    kind: 'music',
    voice: 'bell',
    body,
  });
  const save = {
    action: 'update',
    grant,
    body: '1' + body.slice(1),
    confirm: true,
  };
  assert.equal((await post(save)).status, 400);
  assert.equal((await post({ ...save, voice: 'pluck' })).status, 200);
  const updated = await read(id);
  assert.equal(updated.voice, 1);
  assert.equal(updated.body, save.body);
});

test('Atlas invitation expires before claim and after use, and stops on Home shutdown', async (t) => {
  const {
    projectVisits,
  } = require('../../apps/home-desktop/garden-view/builder-visit.cjs');
  const project = {
    id: 'only',
    parentId: 'library',
    kind: 'file',
    title: 'Draft',
    body: 'before',
  };
  const owner = {
    currentRevision: () => 'current',
    navigate: async (packet) => {
      assert.equal(packet.value.action, 'read');
      return { result: { project } };
    },
  };
  let now = 0;
  const visits = projectVisits(
    owner,
    () => assert.fail('No edits expected'),
    () => now,
  );
  t.after(() => visits.close());
  const invite = async () => ({
    action: 'claim',
    inviteId: (
      await visits.invite({
        op: 'builder',
        v: 1,
        id: 1,
        value: { action: 'invite', id: 'only' },
        revision: 'current',
      })
    ).inviteId,
  });
  const first = await invite();
  now += 15 * 60_000;
  assert.equal((await visits.web(first)).status, 409);
  const claim = await visits.web(await invite());
  assert.equal(claim.status, 200);
  now += 240 * 60_000;
  assert.equal(
    (
      await visits.web({
        action: 'update',
        grant: claim.result.grant,
        confirm: true,
        body: 'late',
      })
    ).status,
    409,
  );
  const fresh = await invite();
  visits.close();
  assert.equal((await visits.web(fresh)).status, 409);
});

test('Competing Atlas visits cannot overwrite one another, even on simultaneous saves', async (t) => {
  const profile = await session(t);
  const { create, claim, post, read } = await atlasVisit(profile);
  const { id } = await create();
  const tabs = [await claim(id), await claim(id)];
  const results = await Promise.all(
    tabs.map(({ grant }, i) =>
      post({ action: 'update', grant, confirm: true, body: 'Tab ' + i }),
    ),
  );
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  assert.equal((await read(id)).body, 'Tab ' + results.findIndex((r) => r.ok));
  assert.equal(profile.changes(), 2);
});

test('Builder app Grafts launch one live Library Crux and survive a restart', async (t) => {
  let profile = await session(t);
  let seq = 0;
  const send = (op, options = {}) =>
    profile.home.navigate({ v: 1, id: ++seq, op, ...options });
  const command = async (value, revision) =>
    (await send('builder', { value, revision })).result;
  const { ids } = await send('hello');
  const shelf = async () => (await send('open', { gardenId: ids.apps })).result.builderApps;
  const list = await command({ action: 'list' });
  const input = { action: 'save', kind: 'app', title: 'Scores', body: '# Round\n= Teams' };
  assert.ok((await command({ ...input, body: '# Game\n> Unknown' }, list.revision)).error);
  const saved = await command(input, list.revision);
  assert.ifError(saved.error);
  const { id, parentId, pinned } = saved.project;
  assert.equal(parentId, ids.library);
  assert.equal(pinned, false);
  const launch = () => command({ action: 'launch', id });
  const add = { action: 'addToApps', id };
  const remove = { action: 'removeFromApps', id };
  assert.ok((await launch()).error);
  assert.ok((await command(add, list.revision)).error);
  assert.ok((await command({ ...add, id: ids.builder }, saved.revision)).error);
  assert.deepEqual(await shelf(), []);
  const added = await command(add, saved.revision);
  assert.ifError(added.error);
  assert.equal(added.project.pinned, true);
  assert.equal(added.linksChanged, true);
  assert.notEqual(added.revision, saved.revision);
  const retry = await command(add, added.revision);
  assert.equal(retry.revision, added.revision);
  assert.equal(retry.linksChanged, undefined);
  assert.deepEqual(await shelf(), [{ id, role: 'builderApp', title: input.title }]);
  const view = async (focus, options = '', status = 200) => {
    const url = new URL('/api/atlas?place=1&id=' + focus + options, profile.url);
    const res = await fetch(url, { headers: profile.headers });
    assert.equal(res.status, status);
    if (status === 200) return (await res.json()).place;
    assert.equal(await res.text(), '');
  };
  const path = '/garden/' + parentId + '/crux/' + id;
  assert.equal((await view(ids.home)).address, '/garden/' + ids.home);
  assert.deepEqual((await view(ids.apps)).shortcuts, [id]);
  const direct = await view(id);
  assert.equal(direct.address, path);
  assert.equal(direct.app.pages[0].blocks[0].type, 'counter');
  // An explicit visit must never be silently redirected to another place.
  await view(id, '&graft=' + ids.home, 404);
  await view(ids.library, '&graft=' + ids.apps, 404);
  await view(require('node:crypto').randomUUID(), '&compact=1', 404);
  for (const bad of ['&id=' + id, '&place=0', '&graft=', '&gate=' + ids.home,
      '&growth=' + id, '&graft=' + ids.apps + '&graft=' + ids.apps])
    await view(id, bad, 400);
  const shortcut = await view(id, '&compact=1&graft=' + ids.apps);
  assert.deepEqual(shortcut.app, direct.app);
  assert.equal(shortcut.address, path + '?graft=' + ids.apps);
  assert.equal(shortcut.graft, ids.apps);
  const openPath = async (address, suffix = '', status = 200) => {
    const url = new URL('/api/atlas?place=1&address=' + encodeURIComponent(address) + suffix, profile.url);
    const res = await fetch(url, { headers: profile.headers });
    assert.equal(res.status, status);
    if (status === 200) return res.json();
  };
  const viaBoth = path + '?gate=' + parentId + '&graft=' + ids.apps;
  assert.equal((await openPath('/garden/' + ids.home)).window.focus, ids.home);
  const located = await openPath(shortcut.address + '&gate=' + parentId, '&compact=1');
  assert.equal(located.focus, id);
  assert.equal(located.place.address, viaBoth);
  assert.equal(located.place.graft, ids.apps);
  assert.equal(!!located.place.app, true);
  await openPath(path, '&id=' + ids.home, 404);
  await openPath(path, '&graft=' + ids.apps, 400);
  await openPath(path, '?gate=' + ids.home, 400);
  await openPath(path, '&growth=' + id, 400);
  await openPath(path, '&address=' + path, 400);
  await openPath('https://example.invalid/', '', 400);
  for (const bad of [path + '?gate=' + ids.home, path + '?graft=' + ids.home,
      viaBoth + '&gate=' + parentId, path + '?growth=' + id, '/garden/' + id,
      path.replace(parentId, ids.apps), path + '?start=1'])
    await openPath(bad, '', 404);
  assert.equal(shortcut.app.body, undefined);
  const address = { gardenId: parentId, cruxId: id, graftId: ids.apps };
  const resolve = async (revision) => (await send('map', { revision, address })).result.resolved;
  assert.equal(await resolve(added.revision), id);
  const edited = await command({ ...input, id, body: '# New round\n= Teams' }, added.revision);
  assert.ifError(edited.error);
  assert.equal(edited.project.pinned, true);
  profile = await profile.restart();
  await send('hello');
  assert.deepEqual(await shelf(), added.builderApps);
  const launched = await launch();
  assert.deepEqual(launched.project, edited.project);
  assert.equal(await resolve(launched.revision), id);
  const removed = await command(remove, launched.revision);
  assert.ifError(removed.error);
  assert.equal(removed.project.pinned, false);
  assert.deepEqual(await shelf(), []);
  assert.notEqual(await resolve(removed.revision), id);
  await openPath(viaBoth, '&compact=1', 404);
  for (const mode of ['', '&compact=1'])
    await view(id, mode + '&graft=' + ids.apps, 404);
  assert.equal((await view(id)).app.pages[0].title, 'New round');
  assert.ok((await launch()).error);
  assert.deepEqual((await command({ action: 'read', id })).project, removed.project);
  assert.equal((await command({ action: 'list' })).projects.length, 1);
  const again = await command(add, removed.revision);
  assert.equal(again.project.pinned, true);
  const broken = await profile.home.request({
    op: 'edit', id, revision: again.revision, value: '# Incomplete',
  });
  assert.ifError(broken.error);
  assert.equal((await launch()).project.repair, true);
  assert.ok((await command(add, broken.revision)).error);
  const repair = await view(id, '&graft=' + ids.apps);
  assert.deepEqual(repair.repair, { pinned: true });
  assert.equal(repair.app, undefined);
  assert.equal(repair.graft, ids.apps);
  assert.equal(repair.address, shortcut.address);
  assert.deepEqual((await openPath(viaBoth)).place.repair, { pinned: true });
  assert.equal((await view(id, '&compact=1')).repair, undefined);
  assert.equal((await command(remove, broken.revision)).project.pinned, false);
  await view(id, '&graft=' + ids.apps, 404);
  assert.deepEqual((await view(id)).repair, { pinned: false });
});

test('Builder Apps shelf is bounded, private to Home and independent of unrelated Grafts', async (t) => {
  let profile = await session(t);
  let seq = 0;
  const send = async (op, fields) =>
    (await profile.home.navigate({ v: 1, id: ++seq, op, ...fields })).result;
  const { ids } = await profile.home.navigate({ v: 1, id: ++seq, op: 'hello' });
  const list = () => send('builder', { value: { action: 'list' } });
  const shelf = () => send('open', { gardenId: ids.apps });
  let { revision } = await list();
  const command = (action, fields) => send('builder', { value: { action, ...fields }, revision });
  const save = async (kind, title) => {
    const result = await command('save', { kind, title, body: '# A\n[ ] Play' });
    assert.ifError(result.error);
    revision = result.revision;
    return result.project.id;
  };
  const note = await save('file', 'Apps');
  assert.ok((await command('addToApps', { id: note })).error);
  const projects = [];
  for (let i = 0; i < 6; ++i) {
    const id = await save('app', 'App ' + i);
    projects.unshift(id);
    const pinned = await command('addToApps', { id });
    assert.ifError(pinned.error);
    revision = pinned.revision;
  }
  const id = projects[0];
  const recent = async () => (await shelf()).builderApps.map((item) => item.id);
  assert.deepEqual(await recent(), projects.slice(0, 4));
  const page = await send('map', { focus: ids.apps, windowed: true, within: ids.apps, revision });
  assert.deepEqual(page.nodes.filter((node) => node.pinned).map((node) => node.id).sort(),
    projects.slice().sort());
  assert.equal((await send('builder', { browser: true, value: { action: 'launch', id } })).status, 'unavailable');
  assert.ok((await command('launch', { id: projects.at(-1) })).project);
  const trashed = await profile.home.request({ op: 'trash', revision, id, value: true });
  assert.ifError(trashed.error);
  revision = trashed.revision;
  assert.ok((await command('launch', { id })).error);
  assert.deepEqual(await recent(), projects.slice(1, 5));
  const kept = projects[1];
  profile = await profile.restart(async (db) => {
    const { home_id: homeId } = await db.get('SELECT home_id FROM cruxes WHERE id=?', [kept]);
    await db.createDimension({ homeId, sourceId: ids.apps, targetId: kept, type: 'graft', kind: 'reference' });
  });
  revision = (await list()).revision;
  const unpinned = await command('removeFromApps', { id: kept });
  assert.ifError(unpinned.error);
  assert.ok((await command('launch', { id: kept })).error);
  const address = { gardenId: ids.library, cruxId: kept, graftId: ids.apps };
  assert.equal((await send('map', { revision: unpinned.revision, address })).resolved, kept);
  assert.deepEqual(await recent(), projects.slice(2));
});

test('Every installed Atlas destination has a persisted identity, placement and resolvable API address', async (t) => {
  const profile = await session(t);
  const { ids, places } = await profile.home.navigate({
    v: 1,
    id: 1,
    op: 'hello',
  });
  // Compare the public projection to the database, not to a second copy
  // of the shell catalog. Files is an internal alias for Library.
  const again = await profile.restart(async (db) => {
    for (const [role, place] of Object.entries(places)) {
      const row = await db.get(
        'SELECT id, kind, title FROM cruxes WHERE id=? AND deleted IS NULL',
        [place.id],
      );
      assert.equal(row?.id, ids[role], role);
      const parents = await db.all(
        `SELECT source_id FROM dimensions WHERE target_id=? AND deleted IS NULL
          AND type='garden' AND kind='membership'`,
        [place.id],
      );
      if (role === 'home') {
        assert.deepEqual(parents, []);
      } else {
        assert.equal(row.title, place.title, role);
        assert.deepEqual(parents, [{ source_id: place.parentId }], role);
      }
    }
  });
  const reached = new Set([ids.home]);
  for (const [role, place] of Object.entries(places)) {
    const url = new URL('/api/atlas?place=1&id=' + place.id, again.url);
    const res = await fetch(url, { headers: again.headers });
    assert.equal(res.status, 200);
    const branch = await res.json();
    assert.equal(branch.window.focus, place.id, role);
    assert.equal(
      branch.place.address,
      role === 'home'
        ? '/garden/' + place.id
        : '/garden/' + place.parentId + '/crux/' + place.id,
      role,
    );
    assert.ok(!branch.nodes.some((n) => n.id === ids.files));
    if (place.garden) {
      for (const id of branch.window.ids) reached.add(id);
    }
  }
  assert.deepEqual(reached, new Set(Object.values(places).map((p) => p.id)));
});

test('Note versions require separate phone permission and restore only the reviewed revision', async (t) => {
  const { devices, call, code, host, home } = await phoneSession(t);
  const { token } = await call('/api/pair', code, {});
  const shelf = () => call('/api/shelf', token);
  const initial = await shelf();
  const create = async title => call('/api/shelf', token, {
    op: 'create', id: initial.items[0].id, garden: false, title,
    revision: (await shelf()).revision, text: 'Old text',
  });
  const { focus: cruxId } = await create('Draft');
  const other = await create('Other');
  const { revision } = await shelf();
  const mark = { op: 'mark', cruxId, revision, title: 'First' };
  const send = (body, key = token) => call('/api/note-version', key, body);
  const atlas = id => call('/api/atlas?compact=1&id=' + id, token);
  assert.equal((await send(mark)).status, 403);
  assert.equal((await atlas(cruxId)).noteVersions, undefined);
  const [{ id }] = (await devices()).devices;
  const grant = enabled => devices({ op: 'noteVersions', id, enabled });
  await grant(true);
  assert.equal((await atlas(cruxId)).noteVersions, 'edit');
  assert.equal((await send({ ...mark, op: 'open' })).status, 400);
  assert.equal((await send({ ...mark, title: ' ' })).status, 400);
  assert.equal((await send({ ...mark, path: 'note.txt' })).status, 400);
  const saved = await send(mark);
  assert.equal(saved.status, 200);
  const { snapshotId } = saved;
  const edit = async text => call('/api/shelf', token, {
    op: 'edit', id: cruxId, revision: (await shelf()).revision, text,
  });
  const working = await edit('New text');
  const read = { op: 'version', cruxId, snapshotId, revision: working.revision };
  const details = await atlas(snapshotId);
  assert.equal(details.detail.version, true);
  assert.doesNotMatch(JSON.stringify(details), /Old text|New text/);
  assert.equal((await send({ ...read, cruxId: other.focus })).status, 409);
  // A comparison authorized before revocation cannot piggyback on a fresh grant.
  const runtimePrototype = require(runtime).LocalGraphRuntime.prototype;
  const readFile = runtimePrototype.readFileContent;
  let replaced = false;
  const pendingRead = t.mock.method(runtimePrototype, 'readFileContent', async function (request, store) {
    const data = await readFile.call(this, request, store);
    if (!replaced && request.cruxId === snapshotId) {
      replaced = true;
      await grant(false);
      await grant(true);
    }
    return data;
  });
  assert.deepEqual(await send(read), { status: 403 });
  pendingRead.mock.restore();
  assert.ok(replaced);
  const pair = await send(read);
  assert.equal(pair.text, 'Old text');
  assert.equal(pair.current, 'New text');
  const invite = await devices({ op: 'invite', host, name: 'Reader', edit: false });
  const reader = await call('/api/pair', invite.code.split(':').pop(), {});
  const second = (await devices()).devices.find(d => d.name === 'Reader');
  assert.equal((await send(read, reader.token)).status, 403);
  await devices({ op: 'noteVersions', id: second.id, enabled: true });
  assert.equal((await send(read, reader.token)).text, 'Old text');
  const restore = { ...read, op: 'restoreVersion' };
  assert.equal((await send(restore, reader.token)).status, 403);
  assert.equal((await send(mark, reader.token)).status, 403);
  const latest = await edit('Latest text');
  assert.equal((await send(restore)).status, 409);
  restore.revision = latest.revision;
  await grant(false);
  assert.equal((await send(restore)).status, 403);
  assert.equal((await send({ ...read, revision: latest.revision })).status, 403);
  const url = new URL(home.url);
  const owner = body => fetch(url.origin + '/api/note-version', {
    method: 'POST', headers: { Authorization: 'Bearer ' + url.hash.slice(1),
      'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const review = await owner({ ...restore, op: 'version' });
  assert.equal(review.headers.get('cache-control'), 'no-store');
  assert.equal((await review.json()).current, 'Latest text');
  assert.equal((await owner(restore)).status, 200);
  assert.equal((await shelf()).items.find(item => item.id === cruxId).text, 'Old text');
  const choice = await call('/api/note-targets?query=Settings', token);
  const note = 'See\n[[' + choice.items[0].path + ']]';
  const linked = await edit(note);
  const frozen = await owner({ ...mark, title: 'Link', revision: linked.revision });
  const linkId = (await frozen.json()).snapshotId;
  const changed = await edit('Another day');
  const frozenNote = { ...read, snapshotId: linkId, revision: changed.revision };
  assert.deepEqual(await (await owner(frozenNote)).json(), {
    text: 'See\n↗ Settings', current: 'Another day', identical: false,
  });
  assert.equal((await owner({ ...frozenNote, op: 'restoreVersion' })).status, 200);
  assert.equal((await shelf()).items.find(item => item.id === cruxId).text, note);
  assert.equal((await call('/api/atlas-app', token, { action: 'read', id: cruxId, revision })).status, 403);
});

test('Paired Builder requires an explicit grant, previews privately and edits the same Library app', async t => {
  const profile = await phoneSession(t);
  const { devices, call, code, host } = profile;
  const { token } = await call('/api/pair', code, {});
  const { id: device } = (await devices()).devices[0];
  const grant = enabled => devices({ op: 'buildApps', id: device, enabled });
  const send = (body, key = token) => call('/api/atlas-app', key, body);
  const shelf = () => call('/api/shelf', token);
  const first = await shelf();
  const library = first.items[0].id;
  const atlas = (id, key = token) => call('/api/atlas?compact=1&place=1&id=' + id, key);
  const revision = first.revision;
  const body = '# Daylight\n= Sunflowers';
  const create = { action: 'create', title: 'Field journal', body, revision };
  assert.equal((await atlas(library)).canBuildApps, undefined);
  assert.equal((await send(create)).status, 403);
  assert.equal((await grant(true)).devices[0].buildApps, true);
  assert.equal((await atlas(library)).canBuildApps, true);
  assert.equal((await send({ action: 'preview', revision, body: '<script>' })).status, 422);
  const preview = await send({ action: 'preview', revision, body });
  assert.equal(preview.pages[0].title, 'Daylight');
  assert.equal((await shelf()).revision, revision);
  assert.equal((await send({ ...create, fromConnect: false })).status, 400);
  const app = await send(create);
  assert.equal(app.status, 200);
  const id = app.id;
  assert.equal((await send(create)).status, 409);
  const act = async (action, extra = {}, key = token) =>
    send({ action, id, revision: (await shelf()).revision, ...extra }, key);
  assert.equal((await act('read')).body, body);
  assert.equal((await act('addToApps')).pinned, true);
  const next = '# Night\n= Stars';
  assert.equal((await act('save', { body: next })).id, id);
  const saved = await atlas(id);
  assert.equal(saved.place.app.pinned, true);
  assert.equal(saved.place.app.pages[0].title, 'Night');
  assert.equal((await act('removeFromApps')).pinned, false);
  assert.equal((await act('read')).body, next);
  const byName = await call('/api/note-targets?query=Field%20journal', token);
  assert.deepEqual(byName.items.map(item => item.id), [id]);
  await profile.restart();
  assert.equal((await atlas(id)).canBuildApps, true);
  assert.equal((await act('read')).body, next);
  const invitation = await devices({ op: 'invite', host, name: 'Reader', edit: false });
  const other = await call('/api/pair', invitation.code.split(':').pop(), {});
  const reader = (await devices()).devices.find(d => d.name === 'Reader');
  const url = new URL(profile.home.url);
  const forbidden = await fetch(url.origin + '/api/devices', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + url.hash.slice(1), 'Content-Type': 'application/json' },
    body: JSON.stringify({ op: 'buildApps', id: reader.id, enabled: true }),
  });
  assert.equal(forbidden.status, 400);
  assert.equal((await atlas(id, other.token)).canBuildApps, undefined);
  assert.equal((await act('read', {}, other.token)).status, 403);
  await grant(false);
  for (const action of ['read','addToApps','save','removeFromApps'])
    assert.equal((await act(action)).status, 403);
  await profile.restart();
  const player = await atlas(id);
  assert.equal(player.canBuildApps, undefined);
  assert.equal(player.place.app.pages[0].title, 'Night');
  const broken = await profile.home.request({
    op: 'edit', id, revision: player.revision, value: '# Incomplete',
  });
  assert.ifError(broken.error);
  for (const mode of ['', '&compact=1']) {
    const result = await call('/api/atlas?place=1&id=' + id + mode, token);
    assert.equal(result.status, 200);
    assert.equal(result.canBuildApps, undefined);
    assert.equal(result.place.repair, undefined);
    assert.equal(result.place.app, undefined);
  }
  assert.equal((await act('read')).status, 403);
});

test('Original readers isolate phone grants and stream long media with seek and expiry', async t => {
  const { home, call, code, devices } = await phoneSession(t);
  const dir = fs.mkdtempSync(join(tmpdir(), 'original-reader-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const { token } = await call('/api/pair', code, {});
  const { origin, hash } = new URL(home.url);
  const headers = { Authorization: 'Bearer ' + hash.slice(1) };
  const start = await (await fetch(origin + '/api/files', { headers })).json();
  const id = start.items[0].id;
  const size = 129 * 1024 ** 2;
  const urls = Object.entries({
    'Long.wav': 'RIFF....WAVEdata',
    'Field.docx': fs.readFileSync(join(process.env.HOME_RUNTIME,
      '../apps/home-desktop/tests/reader-samples/Field.docx')),
    'Leaf.png': Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'),
    'Book.pdf': '%PDF-1.7\ncontent',
    'Danger.pdf': '<script>oops</script>',
    'Fake.mp4': 'not supported',
    'Map.html': '<img src="outside">',
  }).map(([title, bytes]) => {
    const path = join(dir, title);
    fs.writeFileSync(path, bytes);
    if (title === 'Long.wav') {
      fs.truncateSync(path, size - 3);
      fs.appendFileSync(path, 'end');
    }
    return require('node:url').pathToFileURL(path).href;
  });
  const plan = await home.request({
    op: 'inspect', id, revision: start.revision, value: { folder: false, urls },
  });
  assert.ifError(plan.error);
  const result = await home.request({ op: 'migrate', id, revision: plan.revision });
  assert.ifError(result.error);
  const route = (title, revision = result.revision) =>
    '/api/original?' + new URLSearchParams({ id: result.rows.find(r => r.title === title).id, revision });
  const wav = route('Long.wav');
  const player = () => fetch(origin + wav, { method: 'POST', headers: { ...headers, origin } });
  const phone = () => call(wav + '&describe=1', token);
  const device = (await devices()).devices[0];
  assert.equal(device.originals, undefined);
  const grant = enabled => devices({ op: 'originals', id: device.id, enabled });
  assert.equal((await fetch(origin + wav)).status, 401);
  assert.equal((await phone()).status, 403);
  await devices({ op: 'previews', id: device.id, enabled: true });
  assert.equal((await phone()).status, 403);
  assert.equal((await call('/api/devices', token, { op: 'originals', id: device.id, enabled: true })).status, 403);
  assert.equal((await grant(true)).devices[0].originals, true);
  assert.deepEqual(await phone(), { status: 200, kind: 'audio', size, mime: 'audio/wav' });
  assert.equal((await call(wav, token, undefined, undefined, true)).status, 204);
  assert.equal((await call(wav, token, {})).status, 403);
  assert.deepEqual(await call(wav, token, undefined, undefined, false, 'bytes=8-11'), {
    status: 206, body: 'WAVE', range: 'bytes 8-11/' + size,
  });
  const office = await call(route('Field.docx') + '&describe=1', token);
  assert.equal(office.kind, 'document');
  assert.match(office.text, /Fern & <b>leaf<\/b>/);
  assert.equal((await call(route('Field.docx'), token)).status, 404);
  for (const [title, mime] of [['Leaf.png', 'image/png'], ['Book.pdf', 'application/pdf']]) {
    assert.equal((await call(route(title) + '&describe=1', token)).mime, mime);
    const res = await fetch(origin + route(title), { headers });
    assert.equal(res.headers.get('content-type'), mime);
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), fs.readFileSync(join(dir, title)));
  }
  for (const title of ['Danger.pdf', 'Fake.mp4', 'Map.html'])
    assert.equal((await call(route(title), token)).status, 404);
  await grant(false);
  assert.equal((await phone()).status, 403);
  assert.equal((await call(wav, token, undefined, undefined, true)).status, 403);
  assert.equal((await fetch(origin + route('Leaf.png', 'stale'), { headers })).status, 409);
  const preview = await (await fetch(origin + wav.replace('/original?', '/preview?'), { headers })).json();
  assert.equal(preview.media.size, size);
  const res = await player();
  assert.equal(res.status, 200);
  const { path } = await res.json();
  assert.match(path, /^\/api\/playing\/[0-9a-f]{48}$/);
  const cookie = res.headers.get('set-cookie').split(';')[0];
  const play = (range, method = 'GET') => fetch(origin + path, {
    method, headers: { cookie, 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': 'audio', range },
  });
  assert.equal((await fetch(origin + path)).status, 403);
  const tail = await play('bytes=-3');
  assert.equal(tail.status, 206);
  assert.equal(tail.headers.get('content-range'), 'bytes ' + (size - 3) + '-' + (size - 1) + '/' + size);
  assert.equal(await tail.text(), 'end');
  assert.equal(await (await play('bytes=8-11')).text(), 'WAVE');
  for (const invalid of ['bytes=3-1', 'bytes=-0', 'bytes=1-2,4-5', 'bytes=' + size + '-'])
    assert.equal((await play(invalid)).status, 416);
  assert.equal((await play('bytes=0-1', 'DELETE')).status, 204);
  assert.equal((await play('bytes=0-1')).status, 404);
});

test('private panel addresses survive restarts, stay out of Atlas and do not bypass HTTP grants', async t=>{
 let profile=await session(t);
 const devices=async (headers)=>fetch(profile.url.origin+'/api/devices',{headers});
 const first=await devices(profile.headers);
 assert.equal(first.status,200);
 const location=first.headers.get('X-Home-Location');
 assert.match(location,/^\/garden\/[a-f0-9-]{36}\/crux\/[a-f0-9-]{36}$/);
 const [, , parent, , id]=location.split('/');
 const denied=await devices({});
 assert.notEqual(denied.status,200);
 assert.equal(denied.headers.get('X-Home-Location'),null);
 const map=await profile.home.navigate({op:'map',v:1,id:1});
 assert.equal(JSON.stringify(map).includes(id),false);
 profile=await profile.restart(async db=>{
   const row=await db.get(`SELECT c.kind FROM cruxes c JOIN dimensions d ON c.id=d.target_id
     WHERE d.type='garden' AND d.kind='private-content' AND d.source_id=? AND d.target_id=?
     AND d.deleted IS NULL AND c.deleted IS NULL`,[parent,id]);
   assert.equal(row.kind,'panel');
   assert.equal((await db.navigateGarden({cruxId:id})).status,'unavailable');
 });
 assert.equal((await devices(profile.headers)).headers.get('X-Home-Location'),location);
});

test('saved locations adopt bookmarks and collection order once without reviving missing targets', async (t) => {
  let profile = await session(t);
  const { ids } = await profile.home.navigate({ v: 1, id: 1, op: 'hello' });
  const collection = require('node:crypto').randomUUID();
  let key;
  profile = await profile.restart(async (db) => {
    const { home_id, author_id } = await db.get(
      'SELECT home_id,author_id FROM cruxes WHERE id=?',
      [ids.apps],
    );
    key = 'atlas:saved:' + home_id + ':' + author_id;
    await db.putSetting(key, JSON.stringify([ids.apps, collection, ids.library, ids.apps]));
    await db.run('CREATE TABLE home_atlas_collections(id TEXT PRIMARY KEY,home_id TEXT,author_id TEXT,title TEXT,folded TEXT,deleted TEXT)');
    await db.run('CREATE TABLE home_atlas_members(seq INTEGER PRIMARY KEY,collection_id TEXT,crux_id TEXT,deleted TEXT)');
    await db.run('INSERT INTO home_atlas_collections VALUES(?,?,?,?,?,NULL)', [
      collection, home_id, author_id, 'Trip', 'trip',
    ]);
    for (const id of [ids.library, ids.apps]) {
      await db.run('INSERT INTO home_atlas_members(collection_id,crux_id) VALUES(?,?)', [collection, id]);
    }
  });
  let serial = 1;
  async function read(fields) {
    const { revision } = await profile.get();
    const { result } = await profile.home.navigate({
      v: 1, id: ++serial, op: 'atlasSaved', revision, ...fields,
    });
    return result.items.map((item) => item.id);
  }
  for (let pass = 0; pass < 2; pass++) {
    assert.deepEqual(await read({}), [ids.apps, ids.library]);
    assert.deepEqual(await read({ collection: { id: collection } }), [ids.library, ids.apps]);
    profile = await profile.restart(async (db) => {
      assert.ok(!(await db.get('SELECT 1 FROM settings WHERE key=?', [key])));
      assert.equal((await db.get("SELECT count(*) AS n FROM dimensions WHERE kind IN ('bookmark','collection-item') AND deleted IS NULL")).n, 4);
    });
  }
});
