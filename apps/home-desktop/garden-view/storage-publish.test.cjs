const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { join, resolve } = require('node:path');
const { tmpdir } = require('node:os');
const { createHash } = require('node:crypto');
const { blobStore, packLimit, streamLimit } = require('./object-store.cjs');
const { openFiles } = require('./file-owner.cjs');
const api = resolve(process.env.FILES_API || '../api/build/local-runtime');
const hash = (data) => createHash('sha256').update(data).digest('hex');
const posix = { skip: process.platform === 'win32' };

function profile(t) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'home-publication-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function interruptSync(t, directory) {
  const sync = fs.fsyncSync;
  const target = fs.statSync(directory);
  let blocked = true;
  let attempts = 0;
  t.mock.method(fs, 'fsyncSync', (fd) => {
    const stat = fs.fstatSync(fd);
    if (stat.dev === target.dev && stat.ino === target.ino) {
      attempts++;
      if (blocked) throw Error('Directory sync failed');
    }
    sync(fd);
  });
  return () => {
    assert.ok(attempts > 0);
    blocked = false;
    attempts = 0;
  };
}

test(
  'an upgrade must persist the marker before publishing packed bytes',
  posix,
  async (t) => {
    const dir = profile(t);
    fs.writeFileSync(join(dir, 'files.version'), '1');
    const store = blobStore(api, dir, '1');
    t.after(() => store.close());
    const retry = interruptSync(t, dir);
    const data = Buffer.from('First packed note');
    const key = hash(data);
    await assert.rejects(store.write(key, data), /Directory sync failed/);
    assert.equal(await store.read(key), null);
    retry();
    await store.write(key, data);
    retry();
    assert.deepEqual(await store.read(key), data);
  },
);

for (const streamed of [false, true]) {
  test(
    `a ${streamed ? 'streamed' : 'loose'} original needs a durable name even on retry`,
    posix,
    async (t) => {
      const dir = profile(t);
      const store = blobStore(api, dir, 'creating');
      t.after(() => store.close());
      const data = Buffer.alloc((streamed ? streamLimit : packLimit) + 1, 71);
      const key = hash(data);
      const source = join(dir, 'generated');
      fs.writeFileSync(source, data);
      const write = () =>
        streamed
          ? store.streamIn(source, { sha256: key, size: data.length }, dir)
          : store.write(key, data);
      const objects = join(dir, 'objects');
      const retry = interruptSync(t, objects);
      await assert.rejects(write(), /Directory sync failed/);
      assert.deepEqual(fs.readFileSync(join(objects, key)), data);
      await assert.rejects(write(), /Directory sync failed/);
      retry();
      await write();
      retry();
      assert.deepEqual(await store.read(key), data);
    },
  );
}

test('running out of space during schema creation leaves no live empty graph', async (t) => {
  const dir = profile(t);
  const open = () => openFiles(api, dir, undefined, undefined, false);
  const graph = require(api).LocalGraphRuntime;
  const fault = t.mock.method(graph, 'create', async (path) => {
    fs.closeSync(fs.openSync(path, 'wx', 0o600));
    throw Object.assign(Error('No space'), { code: 'ENOSPC' });
  });
  await assert.rejects(open(), { code: 'ENOSPC' });
  fault.mock.restore();
  assert.equal(fs.existsSync(join(dir, 'files.db')), false);
  assert.deepEqual(fs.readdirSync(dir), ['files.version']);
  const owner = await open();
  await owner.close();
  assert.equal(fs.readFileSync(join(dir, 'files.version'), 'utf8'), '2');
});

test('first graph retries do not consume the space freed for setup', async (t) => {
  const dir = profile(t);
  const open = () => openFiles(api, dir, undefined, undefined, false);
  const link = fs.linkSync;
  const fault = t.mock.method(fs, 'linkSync', (from, to) => {
    if (to !== join(dir, 'files.db')) return link(from, to);
    assert.ok(fs.statSync(from).size > 0);
    throw Object.assign(Error('No space'), { code: 'ENOSPC' });
  });
  for (let i = 0; i < 3; i++) {
    await assert.rejects(open(), { code: 'ENOSPC' });
    assert.deepEqual(fs.readdirSync(dir), ['files.version']);
  }
  fault.mock.restore();
  await (await open()).close();
});

test('first graph publication refuses a competing file, even an empty one', async (t) => {
  const dir = profile(t);
  const open = () => openFiles(api, dir, undefined, undefined, false);
  const file = join(dir, 'files.db');
  const link = fs.linkSync;
  const fault = t.mock.method(fs, 'linkSync', (from, to) => {
    if (to === file) fs.closeSync(fs.openSync(file, 'wx', 0o600));
    link(from, to);
  });
  await assert.rejects(open(), { code: 'EEXIST' });
  fault.mock.restore();
  const before = fs.statSync(file);
  await assert.rejects(open());
  assert.equal(fs.statSync(file).ino, before.ino);
  assert.equal(fs.statSync(file).size, 0);
  assert.equal(fs.existsSync(join(dir, 'objects.db')), false);
});

test('incomplete setup cannot mask unrelated files or a redirected staging path', posix, async (t) => {
  const dir = profile(t);
  const open = () => openFiles(api, dir, undefined, undefined, false);
  const marker = join(dir, 'files.version');
  const other = join(dir, 'unrecognized');
  fs.writeFileSync(marker, 'creating');
  fs.writeFileSync(other, 'preserve me');
  await assert.rejects(open(), /empty/);
  assert.equal(fs.readFileSync(other, 'utf8'), 'preserve me');
  fs.unlinkSync(other);
  fs.symlinkSync(marker, join(dir, 'files.db.initial-' + require('node:crypto').randomUUID()));
  await assert.rejects(open(), /empty/);
  assert.equal(fs.existsSync(join(dir, 'files.db')), false);
  assert.equal(fs.readFileSync(marker, 'utf8'), 'creating');
});

test('a partial restore fails before SQLite opens or recreates missing data', async (t) => {
  const dir = profile(t);
  const open = () => openFiles(api, dir, undefined, undefined, false);
  const owner = await open();
  await owner.close();
  const saved = join(dir, 'saved');
  for (const name of ['objects', 'objects.db', 'files.db', 'files.version']) {
    const target = join(dir, name);
    fs.renameSync(target, saved);
    const before = fs.readdirSync(dir);
    await assert.rejects(open(), /incomplete|missing|empty/);
    assert.deepEqual(fs.readdirSync(dir), before);
    fs.renameSync(saved, target);
  }
  await (await open()).close();
});

test(
  'profile checks reject redirected storage and journals without touching the target',
  posix,
  async (t) => {
    const dir = profile(t);
    const open = () => openFiles(api, dir, undefined, undefined, false);
    await (await open()).close();
    const other = profile(t);
    const file = join(other, 'untouched');
    fs.writeFileSync(file, 'private');
    for (const name of [
      'files.version',
      'files.db',
      'objects.db',
      'objects',
      'files.db-wal',
      'objects.db-shm',
      'files.db-journal',
    ]) {
      const target = join(dir, name);
      const saved = join(dir, 'saved');
      if (fs.existsSync(target)) fs.renameSync(target, saved);
      fs.symlinkSync(name === 'objects' ? other : file, target);
      await assert.rejects(open(), /incomplete/);
      fs.unlinkSync(target);
      if (fs.existsSync(saved)) fs.renameSync(saved, target);
    }
    fs.linkSync(file, join(dir, 'objects.db-journal'));
    await assert.rejects(open(), /incomplete/);
    assert.equal(fs.readFileSync(file, 'utf8'), 'private');
    assert.deepEqual(fs.readdirSync(other), ['untouched']);
  },
);
