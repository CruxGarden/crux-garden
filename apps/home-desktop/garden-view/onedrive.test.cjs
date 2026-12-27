const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { createHash } = require('node:crypto');
const { Readable } = require('node:stream');
const reader = require('./onedrive.cjs');
const history = require('./cloud-page.cjs');

const scope = { homeId: 'home', authorId: 'author' };
const cursor =
  'https://graph.microsoft.com/v1.0/drives/D/items/F/children?$skiptoken=opaque';
const bytes = Buffer.from('garden');
const hash = (algorithm, body = bytes) =>
  createHash(algorithm).update(body).digest('hex');
function row(overrides = {}) {
  return {
    id: 'D!23',
    name: 'Garden.txt',
    size: bytes.length,
    eTag: '"version,1"',
    parentReference: { id: 'F', driveId: 'D' },
    file: { hashes: { sha1Hash: hash('sha1').toUpperCase() } },
    '@microsoft.graph.downloadUrl':
      'https://example.invalid/private-read-grant',
    ...overrides,
  };
}

function fixture() {
  const log = [];
  const settings = new Map();
  const db = {
    async get(sql, [key] = []) {
      if (sql.startsWith('SELECT value FROM settings'))
        return { value: settings.get(key) };
      assert.match(sql, /sqlite_master/);
    },
    async commitCloudPage(key, previous, next) {
      assert.match(key, /^files:onedrive:1:[a-f0-9]{64}$/);
      assert.equal(settings.get(key) ?? null, previous);
      settings.set(key, next);
    },
  };
  const client = {
    identity: 'onedrive:user:D',
    closed: false,
    async folder() {
      return { id: 'F', name: 'Crux Garden' };
    },
    async children(folder, token) {
      assert.equal(folder, 'F');
      log.push(token);
      return { items: [row()], next: null };
    },
    async metadata(folder, id) {
      assert.deepEqual([folder, id], ['F', 'D!23']);
      log.push('metadata');
      return row();
    },
    async read(folder, id, tag) {
      assert.deepEqual([folder, id, tag], ['F', 'D!23', '"version,1"']);
      log.push('read');
      return {
        metadata: row(),
        body: Readable.from([bytes.subarray(0, 1), bytes.subarray(1)]),
      };
    },
  };
  return {
    client,
    log,
    db,
    page: () => reader.page(client, db, scope),
    commit: (page) =>
      history.finish(db, scope, page.checkpoint, [], page.outcomes, {}),
  };
}

test('manual folder reviews advance only on approval and restart after the last page', async () => {
  const { client, log, page, commit } = fixture();
  client.children = async (id, token) => {
    log.push([id, token]);
    return {
      items: [row(token ? { id: 'D!24', name: 'New.txt' } : {})],
      next: token ? null : cursor,
    };
  };
  const first = await page();
  assert.equal(first.checkpoint.more, true);
  assert.deepEqual(await page(), first);
  assert.equal(first.items[0].hash, hash('sha1'));
  assert.doesNotMatch(
    JSON.stringify(first),
    /private-read-grant|onedrive:user/,
  );
  await commit(first);
  const second = await page();
  assert.equal(second.checkpoint.more, false);
  assert.notEqual(first.items[0].object, second.items[0].object);
  await commit(second);
  const repeated = await page();
  assert.deepEqual(first.items, repeated.items);
  assert.deepEqual(log, [
    ['F', null],
    ['F', null],
    ['F', cursor],
    ['F', null],
  ]);
});

test('a fresh terminal marker distinguishes repeated approval from replay', async () => {
  const { client, page, commit } = fixture();
  const first = await page();
  await commit(first);
  client.children = async () => ({
    items: [row({ name: 'Renamed.txt', eTag: '"v2"' })],
    next: null,
  });
  const next = await page();
  assert.notEqual(next.checkpoint.cursor, first.checkpoint.cursor);
  assert.equal(next.items[0].object, first.items[0].object);
  assert.equal(next.items[0].versionKey, first.items[0].versionKey);
  client.children = async () => ({
    items: [row({ file: { hashes: { sha1Hash: '0'.repeat(40) } } })],
    next: null,
  });
  assert.notEqual(
    (await page()).items[0].versionKey,
    first.items[0].versionKey,
  );
});

test('only an explicit rejected continuation may restart an interrupted scan', async () => {
  const { client, page, commit } = fixture();
  client.children = async () => ({ items: [], next: cursor });
  await commit(await page());
  client.children = async (_, token) => {
    if (token) throw Error('offline');
    return { items: [], next: null };
  };
  await assert.rejects(page, /offline/);
  client.children = async (_, token) => {
    if (token)
      throw Object.assign(Error(), { code: 'ONEDRIVE_CURSOR_REJECTED' });
    return { items: [], next: null };
  };
  const reset = await page();
  assert.equal(reset.checkpoint.restarted, true);
  assert.equal(reset.checkpoint.previous, cursor);
  await commit(reset);
});

test('skip subfolders and defer packages, shares and missing checksums without downloading', async () => {
  const { client, page, log } = fixture();
  const items = [
    row({ folder: {}, file: undefined }),
    row({ id: 'book', name: 'Notebook', package: {}, file: undefined }),
    row({ id: 'share', name: 'Shared', remoteItem: {} }),
    row({
      id: 'weak',
      name: 'Unverified',
      file: { hashes: { quickXorHash: 'only' } },
    }),
  ];
  client.children = async () => ({ items, next: null });
  const result = await page();
  assert.deepEqual(result.items, []);
  assert.deepEqual(
    result.issues.map((i) => i.path),
    ['Notebook', 'Shared', 'Unverified'],
  );
  assert.equal(result.checkpoint.blocked, 3);
  assert.equal(result.outcomes.length, 3);
  assert.ok(result.outcomes.every((i) => i.kind === 'defer'));
  assert.deepEqual(log, []);
});

test('reject foreign cursors, unsafe paths and ambiguous or unbounded pages', async () => {
  const { client, page } = fixture();
  for (const next of [
    undefined,
    cursor.replace('D/items', 'other/items'),
    cursor.replace('/F/', '/other/'),
    'https://example.invalid/?token',
  ]) {
    client.children = async () => ({ items: [], next });
    await assert.rejects(page);
  }
  for (const items of [
    [row(), row()],
    [row(), row({ id: 'other', name: 'garden.TXT' })],
    [row({ name: '../escape' })],
    [row({ name: 'folder/nested' })],
    [row({ name: 'CON.txt' })],
    [row({ size: 256 * 1024 ** 3 + 1 })],
    [row({ eTag: 'bad\r\nheader' })],
    [row({ parentReference: { id: 'F', driveId: 'other' } })],
    [row({ parentReference: { id: 'outside', driveId: 'D' } })],
    [row({ file: { hashes: { sha1Hash: 'invalid' } } })],
    Array.from({ length: 201 }, (_, i) =>
      row({ id: String(i), name: String(i) }),
    ),
  ]) {
    client.children = async () => ({ items, next: null });
    await assert.rejects(page);
  }
});

test('pending exports use the current authorized user, drive, folder and Home', async () => {
  const { client } = fixture();
  const original = await reader.account(client);
  const expected = history.key(scope, original, 'onedrive');
  const db = {
    async get(sql, [key] = []) {
      if (sql.includes('sqlite_master')) return { exists: 1 };
      if (sql.includes('count(*)')) return { n: Number(key === expected) };
      assert.equal(key, expected);
      return { display: 'Notebook', state: 'pending' };
    },
  };
  const report = () => reader.exportReport(db, scope, client, 0);
  assert.equal((await report()).issue.path, 'Notebook');
  for (const identity of ['onedrive:user:other', 'onedrive:other:D']) {
    client.identity = identity;
    assert.equal((await report()).total, 0);
  }
  client.identity = 'onedrive:user:D';
  client.folder = async () => ({ id: 'newFolder', name: 'Crux Garden' });
  assert.equal((await report()).total, 0);
  client.folder = async () => ({ id: 'F', name: 'another folder' });
  await assert.rejects(report);
  client.closed = true;
  await assert.rejects(report);
});

test('a disconnected session cannot return a pending document or finish a listing', async () => {
  const { client, page } = fixture();
  const db = {
    async get() {
      client.closed = true;
    },
  };
  await assert.rejects(reader.exportReport(db, scope, client, 0));
  client.closed = false;
  client.children = async () => {
    client.closed = true;
    return { items: [row()], next: null };
  };
  await assert.rejects(page);
});

async function transfer(t) {
  const base = fs.realpathSync(
    fs.mkdtempSync(join(tmpdir(), 'onedrive-test-')),
  );
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const root = join(base, 'OneDrive');
  fs.mkdirSync(root, { mode: 0o700 });
  const { client, page, log } = fixture();
  const [file] = (await page()).items;
  return {
    client,
    log,
    file,
    local: join(root, file.path),
    copy: (service, signal) =>
      reader.download(client, root, file, service, signal),
    clean() {
      assert.deepEqual(fs.readdirSync(base), ['OneDrive']);
      assert.deepEqual(fs.readdirSync(root), []);
    },
  };
}

test('approved originals require the exact SHA-1 and return local SHA-256, including on reuse', async (t) => {
  const { copy, log, local } = await transfer(t);
  assert.deepEqual(log, [null]);
  assert.equal(await copy(), hash('sha256'));
  assert.deepEqual(fs.readFileSync(local), bytes);
  assert.deepEqual(log, [null, 'metadata', 'read', 'metadata']);
  log.length = 0;
  assert.equal(await copy(), hash('sha256'));
  assert.deepEqual(log, ['metadata', 'metadata']);
  fs.writeFileSync(local, Buffer.alloc(bytes.length));
  await assert.rejects(copy);
  assert.equal(fs.existsSync(local), false);
  assert.equal(await copy(), hash('sha256'));
  assert.deepEqual(fs.readFileSync(local), bytes);
});

test('a changed version, cancellation or replacement during cache checks preserves unrelated bytes', async (t) => {
  const { client, copy, local } = await transfer(t);
  await copy();
  const bad = Buffer.alloc(bytes.length);
  fs.writeFileSync(local, bad);
  const original = client.metadata;
  let calls = 0;
  client.metadata = async () => row(++calls === 2 ? { eTag: 'changed' } : {});
  await assert.rejects(copy);
  assert.equal(calls, 2);
  assert.deepEqual(fs.readFileSync(local), bad);
  client.metadata = original;
  const stop = new AbortController();
  await assert.rejects(copy(() => stop.abort(), stop.signal));
  assert.deepEqual(fs.readFileSync(local), bad);
  await assert.rejects(
    copy(() => {
      fs.renameSync(local, local + '-moved');
      fs.writeFileSync(local, bytes);
    }),
  );
  assert.deepEqual(fs.readFileSync(local), bytes);
  assert.deepEqual(fs.readFileSync(local + '-moved'), bad);
});

test('an occupied or replaced download.partial is never removed by a failed stream', async (t) => {
  const { local, copy } = await transfer(t);
  const partial = join(local, '..', '..', 'download.partial');
  fs.writeFileSync(partial, 'occupied');
  await assert.rejects(copy);
  assert.equal(fs.readFileSync(partial, 'utf8'), 'occupied');
  fs.unlinkSync(partial);
  await assert.rejects(
    copy(() => {
      fs.renameSync(partial, partial + '-moved');
      fs.writeFileSync(partial, bytes);
    }),
  );
  assert.deepEqual(fs.readFileSync(partial), bytes);
  assert.equal(fs.existsSync(local), false);
});

test('a changed copy, account, location or revision cannot publish bytes', async (t) => {
  const { client, copy, clean } = await transfer(t);
  const read = client.read;
  for (const data of [
    Buffer.alloc(bytes.length),
    bytes.subarray(1),
    Buffer.alloc(bytes.length + 1),
  ]) {
    client.read = async () => ({
      metadata: row(),
      body: Readable.from([data]),
    });
    await assert.rejects(copy);
    clean();
  }
  let body;
  client.read = async () => ({
    metadata: row({ eTag: 'changed' }),
    body: (body = Readable.from([bytes])),
  });
  await assert.rejects(copy);
  assert.equal(body.destroyed, true);
  clean();
  client.read = read;
  for (const change of [
    { size: 4 },
    { name: 'Renamed' },
    { eTag: 'changed' },
    { parentReference: { driveId: 'D', id: 'outside' } },
    { remoteItem: {} },
  ]) {
    let count = 0;
    client.metadata = async () => row(++count === 2 ? change : {});
    await assert.rejects(copy);
    assert.equal(count, 2);
    clean();
  }
  client.identity = 'onedrive:other:D';
  await assert.rejects(copy);
  clean();
});

test('pause clears partial downloads and leaves the reviewed file retryable', async (t) => {
  const { copy, clean } = await transfer(t);
  const control = new AbortController();
  await assert.rejects(copy(() => control.abort(), control.signal));
  clean();
  assert.equal(await copy(), hash('sha256'));
});
