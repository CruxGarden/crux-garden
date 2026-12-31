const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { join, resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const { openFiles } = require('./file-owner.cjs');
const api = resolve(process.env.FILES_API || '../api/build/local-runtime');
function packed(dir, hash, value) {
  const Database = require('node:module').createRequire(join(api, 'index.js'))(
    'better-sqlite3',
  );
  const db = new Database(join(dir, 'objects.db'), { fileMustExist: true });
  try {
    const key = Buffer.from(hash, 'hex');
    if (value === undefined)
      return db
        .prepare('SELECT data FROM objects WHERE hash=?')
        .pluck()
        .get(key);
    assert.equal(
      db
        .prepare('UPDATE objects SET data=? WHERE hash=?')
        .run(Buffer.from(value), key).changes,
      1,
    );
  } finally {
    db.close();
  }
}
function temp(t) {
  const base = fs.mkdtempSync(join(require('node:os').tmpdir(), 'files-test-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  return base;
}
async function setup(t, progress, client, folderLimits) {
  const base = temp(t),
    dir = join(base, 'profile'),
    source = join(base, 'samples');
  fs.mkdirSync(dir);
  fs.mkdirSync(source);
  const open = (notify) =>
    openFiles(
      api,
      dir,
      notify,
      undefined,
      true,
      undefined,
      client,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      folderLimits,
    );
  let service = await open(progress);
  let data = await service.request({ op: 'read' });
  t.after(async () => {
    if (service) await service.close();
  });
  const get = (i) => data.rows[i];
  async function send(op, i = 0, value, fail = false, override = {}, signal) {
    const { id, parent } = get(i);
    if (op === 'move' || op === 'before' || op === 'duplicate')
      value = get(value).id;
    const reply = await service.request(
      {
        op,
        id,
        value,
        revision: data.revision,
        expectedParent: get(parent)?.id,
        ...override,
      },
      signal,
    );
    if (fail) assert.ok(reply.error);
    else assert.ifError(reply.error);
    if (
      op !== 'saveReceipt' &&
      op !== 'checkCopies' &&
      op !== 'checkedCopy' &&
      op !== 'transferHistory' &&
      op !== 'folderChange' &&
      op !== 'dropboxIssue' &&
      op !== 'dropboxExports'
    )
      data = reply;
    return reply;
  }
  async function restart() {
    await service.close();
    service = null;
    service = await open();
    data = await service.request({ op: 'read' });
  }
  function approve(extra = {}, fail = false, signal) {
    const { cloud, bytes } = data.migration;
    return send(
      'migrate',
      0,
      { approve: cloud.review, downloadBytes: bytes, ...extra },
      fail,
      {},
      signal,
    );
  }
  return { base, source, dir, get, send, restart, approve };
}
const url = (p) => pathToFileURL(p).href;
test('identity, media, layout, cycles, stale moves and subtree trash survive reopening', async (t) => {
  const { get, send, restart } = await setup(t);
  const id = get(2).id,
    description = get(2).description;
  await send('grow', 2);
  await send('move', 7, 2, true, { expectedParent: get(1).id });
  await send('move', 7, 2);
  await send('move', 1, 2, true);
  await send('layout', 2, 'Gallery');
  await send('rename', 2, { title: 'A film' });
  await send('trash', 2);
  await restart();
  assert.equal(get(7).parent, 2);
  assert.equal(get(2).trashed, true);
  await send('trash', 2);
  assert.equal(get(2).id, id);
  assert.equal(get(2).layout, 'Gallery');
  assert.equal(get(2).title, 'A film');
  assert.equal(get(2).description, description);
  await send('move', 7, 6);
  await send('undo');
  assert.equal(get(7).parent, 2);
  await send('trash', 0, null, true);
  await send('create', 0, { title: '  ' }, true);
  await send('rename', 2, { title: 'Wrong' }, true, { revision: -1 });
  assert.equal(get(2).title, 'A film');
});
test('note and file bytes survive copy, promotion, export and refused overwrite', async (t) => {
  const { base, get, send, restart } = await setup(t);
  await send('create', 1, { title: 'New', description: 'Plasma 🌱' });
  await send('duplicate', 27, 6);
  assert.equal(get(28).parent, 6);
  await send('grow', 27);
  await send('star', 27);
  await restart();
  assert.equal(get(27).star, true);
  const target = join(base, 'note.txt');
  await send('export', 27, url(target));
  assert.equal(fs.readFileSync(target, 'utf8'), 'Plasma 🌱');
  fs.writeFileSync(target, 'mine');
  await send('export', 28, url(target), true);
  assert.equal(fs.readFileSync(target, 'utf8'), 'mine');
});
test('Migrate resumes from durable checkpoints without duplicates or touching sources', async (t) => {
  const { base, source, send, get, restart } = await setup(t, (done) => {
    if (done === 2) throw Error('interrupted');
  });
  fs.mkdirSync(join(source, 'album'));
  const file = join(source, 'album', 'one.wav'),
    bytes = Buffer.from([0, 128, 12, 255]);
  fs.writeFileSync(file, bytes);
  fs.writeFileSync(join(source, 'two.md'), 'two');
  await send('inspect', 1, { urls: [url(source)], folder: true });
  await send('migrate', 1, null, true);
  await restart();
  const response = await send('migrate', 1);
  assert.equal(response.rows.length, 31);
  assert.equal(get(27).parent, 1);
  assert.equal(get(28).parent, 27);
  assert.equal(get(29).parent, 28);
  const target = join(base, 'out');
  await send('export', 29, url(target));
  assert.deepEqual(fs.readFileSync(file), bytes);
  assert.deepEqual(fs.readFileSync(target), bytes);
});
test('Migrate rejects symlinks, changed sources and collisions', async (t) => {
  const { source, send } = await setup(t);
  const a = join(source, 'a.txt'),
    b = join(source, 'b.txt');
  fs.writeFileSync(a, 'one');
  fs.symlinkSync(a, b);
  await send('inspect', 1, { urls: [url(source)], folder: true }, true);
  await send('inspect', 1, { urls: [url(a), url(a)], folder: false }, true);
  await send('inspect', 1, { urls: [url(a)], folder: false });
  fs.writeFileSync(a, 'changed');
  const reply = await send('migrate', 1, null, true);
  assert.equal(reply.rows.length, 27);
  await send('cancel');
  assert.equal(fs.readFileSync(a, 'utf8'), 'changed');
});
test('editing a note keeps the same identity, survives reopening and supports undo', async (t) => {
  const { get, send, restart, base, dir } = await setup(t);
  await send('create', 0, { title: 'Draft', description: 'start' });
  const id = get(27).id;
  await send('edit', 27, 'new');
  assert.equal(get(27).description, 'new');
  await send('undo');
  assert.equal(get(27).description, 'start');
  await send('grow', 27);
  await send('edit', 27, 'garden 🌱');
  await send('edit', 27, 'a'.repeat(12001), true);
  await restart();
  assert.equal(get(27).id, id);
  assert.equal(get(27).description, 'garden 🌱');
  const link = join(base, 'alias');
  fs.symlinkSync(dir, link);
  await send('export', 27, url(join(link, 'bad')), true);
  await send('export', 27, url(join(base, 'out')));
  assert.equal(fs.readFileSync(join(base, 'out'), 'utf8'), 'garden 🌱');
});
test('cancel removes private staging, leaving originals and verified copies alone', async (t) => {
  const { dir, source, send, get } = await setup(t, () => {
    throw Error('stopped');
  });
  await send('star', 1);
  const list = ['one', 'two'].map((name) => join(source, name));
  for (const f of list) fs.writeFileSync(f, f);
  await send('inspect', 0, { urls: list.map(url), folder: false });
  await send('migrate', 0, null, true);
  const reply = await send('cancel');
  assert.equal(reply.migration, null);
  assert.equal(reply.canUndo, false);
  assert.equal(reply.rows.length, 28);
  assert.equal(get(27).type, 'File');
  assert.deepEqual(fs.readdirSync(join(dir, 'staging')), []);
  for (const f of list) assert.equal(fs.readFileSync(f, 'utf8'), f);
});
test('preview reads plain text, never renders markup and ignores binary bytes and trash', async (t) => {
  const { source, send } = await setup(t);
  const text = join(source, 'first.txt'),
    binary = join(source, 'second.bin');
  fs.writeFileSync(text, '<b>hello 🌱</b>');
  fs.writeFileSync(binary, Buffer.from([0, 23, 255]));
  await send('inspect', 0, { urls: [url(text), url(binary)], folder: false });
  await send('migrate', 0);
  assert.equal((await send('preview', 27)).text, '<b>hello 🌱</b>');
  assert.equal((await send('preview', 28)).text, null);
  await send('trash', 27);
  await send('preview', 27, null, true);
  const compact = await send('preview', 28, null, false, { contentOnly: true });
  assert.equal(compact.text, null);
  assert.equal(compact.contentOnly, true);
  assert.ok(!('rows' in compact));
});

test('batch operations preflight all members, undo in one step and invalidate redo on edit', async (t) => {
  const { send, get } = await setup(t);
  const move = { op: 'move', ids: [2, 3].map((i) => get(i).id), to: get(6).id };
  await send('batch', 1, { ...move, ids: [get(2).id, get(7).id] }, true);
  assert.equal(get(2).parent, 1);
  await send('batch', 1, move);
  assert.deepEqual([get(2).parent, get(3).parent], [6, 6]);
  assert.ok((await send('undo')).canRedo);
  assert.deepEqual([get(2).parent, get(3).parent], [1, 1]);
  await send('redo');
  assert.deepEqual([get(2).parent, get(3).parent], [6, 6]);
  await send('batch', 6, { op: 'trash', ids: move.ids });
  assert.ok(get(2).trashed && get(3).trashed);
  await send('undo');
  assert.ok(!get(2).trashed && !get(3).trashed);
  await send('rename', 2, { title: 'Changed' });
  await send('redo', 0, null, true);
  await send(
    'batch',
    0,
    { op: 'move', ids: [get(6).id, get(1).id], to: get(6).id },
    true,
  );
  assert.equal(get(1).parent, 0);
});
test('deep copy keeps content, remaps internal references, excludes Trash and survives restart', async (t) => {
  const { send, get, restart } = await setup(t);
  await send('move', 7, 1);
  await send('layout', 1, 'List');
  await send('create', 1, { title: 'Letter', description: 'Keep me' });
  await send('trash', 5);
  const copy = await send('duplicate', 1, 0);
  const at = copy.rows.findIndex((x) => x.id === copy.focus);
  assert.equal(get(at).layout, 'List');
  const items = copy.rows.filter((x) => x.parent === at);
  assert.equal(items.length, 5);
  const film = items.find((x) => x.title === get(2).title);
  assert.notEqual(film.id, get(2).id);
  assert.equal(get(film.uses[0]).parent, at);
  assert.equal(film.uses[1], 12);
  assert.equal(items.find((x) => x.title === 'Letter').description, 'Keep me');
  await send('undo');
  assert.ok(get(at).trashed);
  await send('redo');
  await restart();
  assert.equal(get(at).id, copy.focus);
  assert.equal(get(at).trashed, false);
});
test('folder review excludes dot files and hidden descendants by default', async (t) => {
  const { source, send } = await setup(t);
  fs.writeFileSync(join(source, 'pick.txt'), 'yes');
  fs.mkdirSync(join(source, '.private'));
  fs.writeFileSync(join(source, '.private', 'skip'), 'private');
  fs.writeFileSync(join(source, '.hidden'), 'hidden');
  const review = await send('inspect', 1, {
    urls: [url(source)],
    folder: true,
  });
  assert.equal(review.migration.count, 1);
  assert.equal(review.migration.excluded, 2);
  const result = await send('migrate', 1);
  assert.equal(result.rows.length, 29);
});

test('folder review does not inspect a hidden subtree', async (t) => {
  const { source, send } = await setup(t);
  fs.writeFileSync(join(source, 'pick.txt'), 'hello');
  fs.mkdirSync(join(source, '.private'));
  fs.symlinkSync('../pick.txt', join(source, '.private', 'link'));
  const r = await send('inspect', 1, { urls: [url(source)], folder: true });
  assert.equal(r.migration.excluded, 1);
  assert.equal(r.migration.count, 1);
});
test('load an edited copy as a draft only, allow confirmation and undo, reject links and binary', async (t) => {
  const { source, get, send } = await setup(t);
  await send('create', 1, { title: 'Journal', description: 'Original' });
  const external = join(source, 'draft.txt');
  await send('export', 27, url(external));
  fs.writeFileSync(external, 'Updated 🌱');
  const reply = await send('draft', 27, url(external));
  assert.equal(reply.text, 'Updated 🌱');
  assert.equal(get(27).description, 'Original');
  await send('edit', 27, reply.text);
  assert.equal(get(27).description, 'Updated 🌱');
  await send('undo');
  assert.equal(get(27).description, 'Original');
  assert.equal(fs.readFileSync(external, 'utf8'), 'Updated 🌱');
  const link = join(source, 'link.txt');
  fs.symlinkSync(external, link);
  await send('draft', 27, url(link), true);
  fs.writeFileSync(external, Buffer.from([0, 255]));
  await send('draft', 27, url(external), true);
  fs.writeFileSync(external, 'a'.repeat(12001));
  await send('draft', 27, url(external), true);
});

// Stop the actual owner process after a repository mutation and before
// shutdown can run. Reopen using the public API in the parent process.
async function interruptedOwner() {
  const [, runtime, ownerPath, dir, scenario] = process.argv;
  const { LocalGraphRuntime } = require(runtime);
  const { openFiles } = require(ownerPath);
  const open = LocalGraphRuntime.open.bind(LocalGraphRuntime);
  let db;
  LocalGraphRuntime.open = async (...args) => (db = await open(...args));
  const owner = await openFiles(runtime, dir);
  let snapshot = await owner.request({ op: 'read' });
  const { rows } = snapshot;
  const batch = {
    op: 'batch',
    id: rows[1].id,
    value: {
      op: scenario === 'undo' ? 'trash' : scenario,
      ids: [rows[2].id, rows[3].id],
      to: rows[6].id,
    },
  };
  if (scenario === 'undo') {
    snapshot = await owner.request({ ...batch, revision: snapshot.revision });
    if (snapshot.error) throw Error(snapshot.error);
  }
  const interrupt = (target, key) => {
    const original = target[key].bind(target);
    target[key] = async (...args) => {
      await original(...args);
      process.exit(73);
    };
  };
  // Cover both the individual command path and the transaction services.
  for (const method of ['moveGardenMember', 'setCruxTrashed', 'createCrux'])
    interrupt(db, method);
  const execute = db.execute.bind(db);
  db.execute = (operation) =>
    execute(async (services) => {
      const garden = Object.create(services.garden);
      const lifecycle = Object.create(services.lifecycle);
      interrupt(garden, 'move');
      // Stop on the first actual write inside either Trash path.
      if (lifecycle.trashMany) {
        lifecycle.repository = Object.create(services.lifecycle.repository);
        interrupt(lifecycle.repository, 'setTrashed');
      } else interrupt(lifecycle, 'setTrashed');
      interrupt(lifecycle, 'create');
      return operation({ ...services, garden, lifecycle });
    });
  const result = await owner.request({
    ...(scenario === 'undo' ? { op: 'undo' } : batch),
    revision: snapshot.revision,
  });
  throw Error(result.error || 'No mutation observed');
}

for (const scenario of ['move', 'trash', 'undo', 'duplicate']) {
  test('abrupt exit rolls back the entire group: ' + scenario, async (t) => {
    const { spawnSync } = require('node:child_process');
    const dir = temp(t);
    const seed = await openFiles(api, dir);
    const original = await seed.request({ op: 'read' });
    await seed.close();
    const child = spawnSync(
      process.execPath,
      [
        '-e',
        '(' +
          interruptedOwner.toString() +
          ')().catch(e=>{console.error(e);process.exit(1)})',
        api,
        require.resolve('./file-owner.cjs'),
        dir,
        scenario,
      ],
      { encoding: 'utf8', timeout: 15000 },
    );
    assert.equal(child.status, 73, child.stderr || child.stdout);
    const restored = await openFiles(api, dir);
    t.after(() => restored.close());
    const { rows } = await restored.request({ op: 'read' });
    assert.equal(rows.length, original.rows.length);
    if (scenario === 'undo') {
      original.rows[2].trashed = true;
      original.rows[3].trashed = true;
    }
    assert.deepEqual(rows, original.rows);
  });
}

test('a failed subtree copy leaves no partial copies or Trash entries', async (t) => {
  const { dir, send, get, restart } = await setup(t);
  await send('create', 1, { title: 'Last note', description: 'Test content' });
  const fingerprint = require('node:crypto')
    .createHash('sha256')
    .update('Test content')
    .digest('hex');
  const bytes = packed(dir, fingerprint);
  packed(dir, fingerprint, 'broken');
  const failure = await send('duplicate', 1, 6, true);
  packed(dir, fingerprint, bytes);
  assert.equal(failure.rows.length, 28);
  await restart();
  assert.equal(get(28), undefined);
  assert.equal(get(27).description, 'Test content');
});

test('copies of notes retain separate content heads and inherited layout', async (t) => {
  const { get, send, restart } = await setup(t);
  await send('create', 1, { title: 'Journal', description: 'before' });
  await send('grow', 27);
  await send('layout', 27, 'Gallery');
  await send('duplicate', 27, 6);
  await send('edit', 28, 'after');
  await restart();
  assert.equal(get(28).layout, 'Gallery');
  assert.equal(get(27).description, 'before');
  assert.equal(get(28).description, 'after');
  await send('layout', 28, 'List');
  await send('undo');
  assert.equal(get(28).layout, 'Gallery');
});

test('batch copies preserve imported bytes, remap cross-root links and redo together', async (t) => {
  const { source, base, send, get, restart } = await setup(t);
  const file = join(source, 'sample.bin'),
    bytes = Buffer.from([0, 246, 11, 0, 255]);
  fs.writeFileSync(file, bytes);
  await send('inspect', 1, { urls: [url(file)], folder: false });
  await send('migrate', 1);
  await send('move', 7, 1);
  await send('batch', 1, {
    op: 'duplicate',
    ids: [get(2).id, get(7).id, get(27).id],
    to: get(6).id,
  });
  const copyIds = [28, 29, 30].map((i) => get(i).id);
  assert.deepEqual(get(28).uses, [29, 12]);
  await send('undo');
  assert.ok([28, 29, 30].every((i) => get(i).trashed));
  await send('redo');
  await send('trash', 27);
  await restart();
  assert.deepEqual(
    [28, 29, 30].map((i) => get(i).id),
    copyIds,
  );
  assert.ok([28, 29, 30].every((i) => get(i).parent === 6 && !get(i).trashed));
  const target = join(base, 'out');
  await send('export', 30, url(target));
  assert.deepEqual(fs.readFileSync(target), bytes);
});

async function interruptedMigration() {
  const [, runtime, ownerPath, dir, source] = process.argv;
  const { LocalGraphRuntime } = require(runtime);
  const owner = await require(ownerPath).openFiles(runtime, dir);
  const { rows, revision } = await owner.request({ op: 'read' });
  const id = rows[1].id;
  const plan = await owner.request({
    op: 'inspect',
    id,
    revision,
    value: {
      urls: [require('node:url').pathToFileURL(source).href],
      folder: false,
    },
  });
  if (plan.error) throw Error(plan.error);
  const create = LocalGraphRuntime.prototype.createCrux;
  LocalGraphRuntime.prototype.createCrux = async function (...args) {
    await create.apply(this, args);
    process.exit(74);
  };
  const result = await owner.request({
    op: 'migrate',
    id,
    revision: plan.revision,
  });
  throw Error(result.error || 'No create observed');
}

for (const changed of [false, true]) {
  test(
    'Migrate interrupted after create and before checkpoint: ' +
      (changed ? 'refuse a renamed copy' : 'recover without the source'),
    async (t) => {
      const base = temp(t),
        dir = join(base, 'profile'),
        source = join(base, 'leaf.txt');
      fs.mkdirSync(dir);
      fs.writeFileSync(source, 'original');
      const child = require('node:child_process').spawnSync(
        process.execPath,
        [
          '-e',
          '(' +
            interruptedMigration.toString() +
            ')().catch(e=>{console.error(e);process.exit(1)})',
          api,
          require.resolve('./file-owner.cjs'),
          dir,
          source,
        ],
        { encoding: 'utf8', timeout: 15000 },
      );
      assert.equal(child.status, 74, child.stderr || child.stdout);
      fs.renameSync(source, join(base, 'unplugged'));
      if (changed) {
        const db = await require(api).LocalGraphRuntime.open(
          join(dir, 'files.db'),
        );
        try {
          const row = await db.get('SELECT id FROM cruxes WHERE title=?', [
            'leaf.txt',
          ]);
          await db.updateCrux(row.id, { title: 'Renamed' });
        } finally {
          await db.close();
        }
      }
      const owner = await openFiles(api, dir);
      t.after(() => owner.close());
      const before = await owner.request({ op: 'read' });
      assert.equal(before.migration.completed, 0);
      assert.equal(before.rows.length, 28);
      const after = await owner.request({
        op: 'migrate',
        id: before.rows[1].id,
        revision: before.revision,
      });
      assert.equal(after.rows.length, 28);
      assert.equal(after.rows[27].id, before.rows[27].id);
      if (changed) {
        assert.match(after.error, /changed/);
        assert.equal(after.migration.completed, 0);
        const cancel = await owner.request({
          op: 'cancel',
          revision: after.revision,
        });
        assert.ifError(cancel.error);
        assert.equal(cancel.rows[27].title, 'Renamed');
      } else {
        assert.ifError(after.error);
        assert.equal(after.migration, null);
        const read = await owner.request({
          op: 'preview',
          id: after.rows[27].id,
          revision: after.revision,
        });
        assert.equal(read.text, 'original');
      }
    },
  );
}

for (const code of ['ENOSPC', 'SQLITE_FULL'])
  test(
    'Migrate reports only durable progress after ' + code + ' at checkpoint',
    async (t) => {
      const { source, send, restart, get } = await setup(t);
      const file = join(source, 'one.txt');
      fs.writeFileSync(file, 'original');
      await send('inspect', 1, { urls: [url(file)], folder: false });
      const proto = require(api).LocalGraphRuntime.prototype,
        put = proto.putSetting;
      const stub = t.mock.method(
        proto,
        'putSetting',
        async function (key, value) {
          if (
            key === require('./migrate.cjs').key &&
            JSON.parse(value).completed === 1
          )
            throw Object.assign(Error('disk full'), { code });
          return put.call(this, key, value);
        },
      );
      const result = await send('migrate', 1, null, true);
      stub.mock.restore();
      assert.equal(result.migration.completed, 0);
      assert.match(result.error, /space/i);
      const id = get(27).id;
      await restart();
      assert.equal((await send('read')).migration.completed, 0);
      assert.equal((await send('migrate', 1)).rows.length, 28);
      assert.equal(get(27).id, id);
      assert.equal(fs.readFileSync(file, 'utf8'), 'original');
    },
  );

test('Migrate verifies completed copies before importing remaining sources', async (t) => {
  const { dir, source, send, restart } = await setup(t, () => {
    throw Error('stop');
  });
  const files = ['a.txt', 'b.txt'].map((name) => join(source, name));
  for (const file of files) fs.writeFileSync(file, file);
  await send('inspect', 1, { urls: files.map(url), folder: false });
  const stopped = await send('migrate', 1, null, true);
  assert.equal(stopped.migration.completed, 1);
  const key = require('node:crypto')
    .createHash('sha256')
    .update(files[0])
    .digest('hex');
  assert.equal(packed(dir, key).toString(), files[0]);
  packed(dir, key, 'damaged');
  await restart();
  const retry = await send('migrate', 1, null, true);
  assert.equal(retry.rows.length, 28);
  assert.equal(retry.migration.completed, 1);
  packed(dir, key, files[0]);
  fs.writeFileSync(files[1], 'replacement');
  const changed = await send('migrate', 1, null, true);
  assert.equal(changed.rows.length, 28);
  assert.equal(changed.migration.completed, 1);
  await send('cancel');
  assert.equal(fs.readFileSync(files[1], 'utf8'), 'replacement');
});

test(
  'Migrate pause during copy keeps verified entries and accepts resume in the same child',
  { timeout: 20000 },
  async (t) => {
    const base = temp(t),
      dir = join(base, 'profile');
    fs.mkdirSync(dir);
    const paths = Array.from({ length: 24 }, (_, i) =>
      join(base, 'item-' + i + '.txt'),
    );
    for (const p of paths) fs.writeFileSync(p, p);
    const child = require('node:child_process').spawn(process.execPath, [
      require.resolve('./file-owner.cjs'),
      api,
      dir,
    ]);
    t.after(() => child.kill());
    const lines = require('node:readline')
      .createInterface({ input: child.stdout })
      [Symbol.asyncIterator]();
    const write = (msg) => child.stdin.write(JSON.stringify(msg) + '\n');
    let revision, id;
    const rechecks = [];
    async function request(op, value, progress) {
      write({ op, id, revision, value });
      for (;;) {
        const line = await lines.next();
        assert.equal(line.done, false);
        const reply = JSON.parse(line.value);
        if ('rechecking' in reply) {
          rechecks.push(reply.rechecking);
          continue;
        }
        if ('done' in reply) {
          progress?.(reply.done);
          continue;
        }
        assert.ifError(reply.error);
        revision = reply.revision;
        return reply;
      }
    }
    const first = await request('read');
    id = first.rows[1].id;
    await request('inspect', { urls: paths.map(url), folder: false });
    const firstRevision = revision;
    const partial = await request('migrate', null, (done) => {
      if (done === 1) write({ op: 'pause', revision });
    });
    assert.equal(partial.migration?.started, true);
    const count = partial.migration.completed;
    assert.ok(count >= 1 && count < paths.length);
    assert.equal(partial.rows.length, first.rows.length + count);
    assert.deepEqual(rechecks, []);
    const final = await request('migrate', null, () =>
      write({ op: 'pause', revision: firstRevision }),
    );
    assert.equal(final.migration, null);
    assert.equal(rechecks[0], 0);
    assert.equal(rechecks.at(-1), 100);
    assert.equal(final.rows.length, first.rows.length + paths.length);
    assert.deepEqual(final.rows.slice(0, partial.rows.length), partial.rows);
    const fresh = await request('read');
    assert.equal(fresh.revision, final.revision);
    child.stdin.end();
    const [code] = await require('node:events').once(child, 'close');
    assert.equal(code, 0);
  },
);

test('Migrate pause before copying survives restart and can be dismissed', async (t) => {
  const base = temp(t),
    dir = join(base, 'profile'),
    path = join(base, 'file.txt');
  fs.mkdirSync(dir);
  fs.writeFileSync(path, 'untouched');
  const owner = await openFiles(api, dir);
  try {
    const { rows, revision } = await owner.request({ op: 'read' });
    const id = rows[1].id;
    const plan = await owner.request({
      op: 'inspect',
      id,
      revision,
      value: { urls: [url(path)], folder: false },
    });
    const paused = await owner.request(
      { op: 'migrate', id, revision: plan.revision },
      AbortSignal.abort(),
    );
    assert.ifError(paused.error);
    assert.equal(paused.migration?.completed, 0);
    assert.equal(paused.rows.length, rows.length);
  } finally {
    await owner.close();
  }
  const reopened = await openFiles(api, dir);
  t.after(() => reopened.close());
  const pending = await reopened.request({ op: 'read' });
  assert.equal(pending.migration.started, true);
  const canceled = await reopened.request({
    op: 'cancel',
    revision: pending.revision,
  });
  assert.ifError(canceled.error);
  assert.equal(canceled.migration, null);
  assert.deepEqual(fs.readdirSync(join(dir, 'staging')), []);
  assert.equal(fs.readFileSync(path, 'utf8'), 'untouched');
});

async function withGyro(t, policy) {
  const dir = temp(t);
  let owner = await openFiles(api, dir, undefined, policy);
  t.after(() => owner.close());
  let state = await owner.request({ op: 'read' });
  const gyro = (line) => owner.gyro(line, state.revision);
  const manual = async (op, value, id = state.rows[0].id) => {
    state = await owner.request({ op, value, id, revision: state.revision });
    return state;
  };
  const reopen = async () => {
    await owner.close();
    owner = await openFiles(api, dir, undefined, policy);
    return manual('read');
  };
  return { gyro, manual, reopen };
}

test('AI Off denies Gyro file commands without leaking rows or blocking manual work', async (t) => {
  const { gyro, manual } = await withGyro(t, () => 'off');
  for (const line of [
    'open files',
    'find Estuary',
    'create note Studio',
    'create garden Sound',
    { op: 'read', access: 'drafts' },
  ]) {
    const denial = await gyro(line);
    assert.deepEqual(Object.keys(denial), ['error']);
    assert.match(denial.error, /off/i);
  }
  const elevate = await manual('gyroAccess', 'drafts');
  assert.ok(elevate.error);
  assert.equal(elevate.gyroAccess, 'off');
  const created = await manual('create', {
    title: 'Manual',
    description: 'offline',
  });
  assert.ifError(created.error);
  assert.equal(created.rows.at(-1).description, 'offline');
});

test('Gyro search permission is persistent, bounded by the host and cannot create', async (t) => {
  let ceiling = 'drafts';
  const { gyro, manual, reopen } = await withGyro(t, () => ceiling);
  assert.equal((await manual('gyroAccess', 'search')).gyroAccess, 'search');
  assert.equal((await reopen()).gyroAccess, 'search');
  assert.deepEqual(await gyro('find Estuary'), {
    action: 'find',
    title: 'Estuary',
  });
  assert.deepEqual(await gyro('open files'), { action: 'open' });
  assert.ok((await gyro('create note Studio')).error);
  assert.equal((await manual('gyroAccess', 'drafts')).gyroAccess, 'drafts');
  ceiling = 'search';
  assert.ok((await gyro('create garden Sound')).error);
  assert.ok((await manual('gyroAccess', 'drafts')).error);
  assert.equal((await manual('gyroAccess', 'off')).gyroAccess, 'off');
  ceiling = 'drafts';
  assert.equal((await reopen()).gyroAccess, 'off');
  assert.ok((await gyro('find Estuary')).error);
});

test('Gyro only drafts, then requires a single manual confirmation for the same kind and destination', async (t) => {
  let ceiling = 'drafts';
  const { gyro, manual, reopen } = await withGyro(t, () => ceiling);
  for (const line of [
    'trash Studio',
    'find x\ncreate garden foo',
    'create note ' + 'x'.repeat(121),
    { op: 'export' },
  ])
    assert.ok((await gyro(line)).error);
  const initial = await manual('read');
  const make = async () => {
    const draft = await gyro('create note Studio');
    assert.equal(draft.action, 'draft');
    assert.equal(draft.garden, false);
    assert.ok(draft.token);
    return {
      token: draft.token,
      title: 'Edited',
      description: 'My words',
      garden: false,
    };
  };
  const first = await make();
  assert.equal((await manual('read')).rows.length, initial.rows.length);
  assert.ok((await manual('confirmGyro', { ...first, garden: true })).error);
  assert.ok(
    (await manual('confirmGyro', await make(), initial.rows[1].id)).error,
  );
  const canceled = await make();
  assert.ifError((await manual('discardGyro')).error);
  assert.ok((await manual('confirmGyro', canceled)).error);
  const revoked = await make();
  ceiling = 'off';
  assert.ok((await manual('confirmGyro', revoked)).error);
  ceiling = 'drafts';
  const stale = await make();
  await reopen();
  assert.ok((await manual('confirmGyro', stale)).error);
  const allowed = await make();
  const created = await manual('confirmGyro', allowed);
  assert.ifError(created.error);
  assert.equal(created.rows.at(-1).title, 'Edited');
  assert.equal(created.rows.at(-1).description, 'My words');
  assert.equal(created.rows.at(-1).parent, 0);
  assert.ok((await manual('confirmGyro', allowed)).error);
  assert.equal((await manual('read')).rows.length, initial.rows.length + 1);
  assert.ifError((await manual('undo')).error);
  assert.equal((await manual('read')).rows.at(-1).trashed, true);
});

// Intercept the real transaction after COMMIT and before the owner can
// refresh its projection or send a reply. Keep the exact outgoing request.
async function loseReply() {
  const [, runtime, ownerPath, dir, op, recording] = process.argv;
  const { LocalGraphRuntime } = require(runtime);
  const open = LocalGraphRuntime.open.bind(LocalGraphRuntime);
  let db;
  LocalGraphRuntime.open = async (...args) => (db = await open(...args));
  const owner = await require(ownerPath).openFiles(runtime, dir);
  const { rows, revision } = await owner.request({ op: 'read' });
  const request = {
    op: 'batch',
    revision,
    id: rows[1].id,
    value: { op, ids: [rows[2].id, rows[27].id], to: rows[6].id },
  };
  require('node:fs').writeFileSync(recording, JSON.stringify(request));
  const execute = db.execute.bind(db);
  db.execute = async (operation) => {
    await execute(operation);
    process.exit(75);
  };
  const result = await owner.request(request);
  throw Error(result.error || 'No committed transaction observed');
}

for (const op of ['duplicate', 'trash', 'move']) {
  test(
    'lost reply keeps the committed group and refuses replay: ' + op,
    async (t) => {
      const dir = temp(t);
      const scratch = temp(t);
      const recording = join(scratch, 'request.json');
      const original = join(scratch, 'original.bin');
      const bytes = Buffer.from([0, 255, 0, 167, 13, 10]);
      fs.writeFileSync(original, bytes);
      const seed = await openFiles(api, dir);
      try {
        const { rows, revision } = await seed.request({ op: 'read' });
        const id = rows[1].id;
        const plan = await seed.request({
          op: 'inspect',
          id,
          revision,
          value: { urls: [url(original)], folder: false },
        });
        assert.ifError(plan.error);
        assert.ifError(
          (await seed.request({ op: 'migrate', id, revision: plan.revision }))
            .error,
        );
      } finally {
        await seed.close();
      }
      fs.unlinkSync(original);
      const child = require('node:child_process').spawnSync(
        process.execPath,
        [
          '-e',
          '(' +
            loseReply.toString() +
            ')().catch(e=>{console.error(e);process.exit(1)})',
          api,
          require.resolve('./file-owner.cjs'),
          dir,
          op,
          recording,
        ],
        { encoding: 'utf8', timeout: 15000 },
      );
      assert.equal(child.status, 75, child.stderr || child.stdout);
      const stale = JSON.parse(fs.readFileSync(recording, 'utf8'));
      const restored = await openFiles(api, dir);
      t.after(() => restored.close());
      const snapshot = await restored.request({ op: 'read' });
      const { rows } = snapshot;
      assert.equal(rows.length, op === 'duplicate' ? 30 : 28);
      assert.equal(snapshot.canUndo, false);
      for (const [index, i] of [2, 27].entries()) {
        assert.equal(rows[i].id, stale.value.ids[index]);
        assert.equal(rows[i].parent, op === 'move' ? 6 : 1);
        assert.equal(rows[i].trashed, op === 'trash');
        if (op === 'duplicate') {
          const copy = rows[28 + index];
          assert.notEqual(copy.id, rows[i].id);
          assert.equal(copy.parent, 6);
          assert.equal(copy.title, rows[i].title + ' copy');
        }
      }
      const replay = await restored.request(stale);
      assert.deepEqual(replay.rows, rows);
      assert.ok(replay.error, 'previous request accepted after restart');
      assert.equal(replay.canUndo, false);
      assert.notEqual(snapshot.revision, stale.revision);
      let current = replay;
      if (op === 'trash') {
        current = await restored.request({
          op: 'trash',
          id: rows[27].id,
          revision: current.revision,
        });
        assert.ifError(current.error);
      }
      const output = join(scratch, 'export.bin');
      const exported = await restored.request({
        op: 'export',
        id: rows[op === 'duplicate' ? 29 : 27].id,
        revision: current.revision,
        value: url(output),
      });
      assert.ifError(exported.error);
      assert.deepEqual(fs.readFileSync(output), bytes);
    },
  );
}

for (const replacement of ['missing', 'new folder', 'nested folder', 'link']) {
  test(
    'Migrate pauses safely across source replacement: ' + replacement,
    async (t) => {
      const pause = new AbortController();
      const { source, base, send, restart } = await setup(t, (done) => {
        if (done === 2) pause.abort();
      });
      const nested = join(source, 'album');
      fs.mkdirSync(nested);
      fs.writeFileSync(join(source, 'a.txt'), 'already saved');
      const file = join(nested, 'track.bin');
      const bytes = Buffer.from([7, 0, 255, 10]);
      fs.writeFileSync(file, bytes);
      await send('inspect', 1, { urls: [url(source)], folder: true });
      const paused = await send('migrate', 1, null, false, {}, pause.signal);
      assert.equal(paused.migration.completed, 2);
      assert.equal(paused.rows[28].title, 'a.txt');
      const moved = replacement === 'nested folder' ? nested : source;
      const away = join(base, 'parked');
      fs.renameSync(moved, away);
      const saved = join(
        away,
        ...(moved === source ? ['album'] : []),
        'track.bin',
      );
      if (replacement === 'link') fs.symlinkSync(away, moved, 'dir');
      else if (replacement !== 'missing') {
        // Give the replacement exactly the same bytes, timestamp and file identity.
        fs.mkdirSync(nested, { recursive: true });
        fs.linkSync(saved, file);
      }
      await restart();
      const blocked = await send('migrate', 1, null, true);
      assert.match(blocked.error, /original folder/i);
      assert.equal(blocked.migration.completed, 2);
      assert.deepEqual(blocked.rows, paused.rows);
      if (replacement === 'link') {
        const kept = await send('cancel');
        assert.equal(kept.migration, null);
        assert.deepEqual(kept.rows, paused.rows);
        assert.equal(fs.lstatSync(moved).isSymbolicLink(), true);
        assert.deepEqual(fs.readFileSync(saved), bytes);
        return;
      }
      if (replacement !== 'missing')
        fs.renameSync(moved, join(base, 'replacement'));
      fs.renameSync(away, moved);
      await restart();
      const done = await send('migrate', 1);
      assert.equal(done.migration, null);
      assert.equal(done.rows.length, 31);
      assert.deepEqual(done.rows.slice(0, 29), paused.rows);
      assert.equal(done.rows[29].parent, 27);
      assert.equal(done.rows[30].parent, 29);
      const output = join(base, 'out.bin');
      await send('export', 30, url(output));
      assert.deepEqual(fs.readFileSync(output), bytes);
      assert.deepEqual(fs.readFileSync(file), bytes);
    },
  );
}

test('Migrate retries a restored source after changed bytes with unchanged size and mtime', async (t) => {
  const { source, base, send, restart } = await setup(t);
  const file = join(source, 'entry.txt');
  const write = (value) => {
    fs.writeFileSync(file, value);
    fs.utimesSync(file, 1700000000, 1700000000);
  };
  write('first');
  await send('inspect', 1, { urls: [url(file)], folder: false });
  write('other');
  const blocked = await send('migrate', 1, null, true);
  assert.equal(blocked.rows.length, 27);
  assert.equal(blocked.migration.completed, 0);
  assert.equal(blocked.migration.sourceHint, 'entry.txt');
  assert.equal((await send('read')).migration.sourceHint, undefined);
  write('first');
  await restart();
  const done = await send('migrate', 1);
  assert.equal(done.rows.length, 28);
  assert.equal(done.migration, null);
  const output = join(base, 'out');
  await send('export', 27, url(output));
  assert.equal(fs.readFileSync(output, 'utf8'), 'first');
});

for (const reuse of [false, true]) {
  test(
    'Resume identifies a changed streamed original, existing object ' + reuse,
    async (t) => {
      const { source, send, restart } = await setup(t);
      const file = join(source, 'last.bin');
      const bytes = Buffer.alloc(1024 * 1024 + 7, 18);
      fs.writeFileSync(join(source, 'first.bin'), reuse ? bytes : 'first');
      fs.writeFileSync(file, bytes);
      await send('inspect', 0, { urls: [url(source)], folder: 'drive-export' });
      fs.writeFileSync(file, Buffer.alloc(bytes.length, 23));
      const halted = await send('migrate', 0, null, true);
      assert.equal(halted.migration.verified, 1);
      assert.equal(halted.migration.sourceHint, 'last.bin');
      assert.match(halted.error, /source changed/i);
      assert.ok(!JSON.stringify(halted.migration).includes(source));
      const id = halted.rows.find((row) => row.title === 'first.bin').id;
      await restart();
      assert.equal((await send('read')).migration.sourceHint, undefined);
      assert.equal((await send('transferHistory', 0, { index: 0 })).total, 0);
      fs.writeFileSync(file, bytes);
      const done = await send('migrate');
      assert.equal(done.migration, null);
      assert.deepEqual(
        done.rows.filter((r) => r.title === 'first.bin').map((r) => r.id),
        [id],
      );
      assert.equal(done.rows.filter((r) => r.title === 'last.bin').length, 1);
      const { receipt } = await send('transferHistory', 0, { index: 0 });
      assert.equal(receipt.verified, 2);
      assert.ok(!JSON.stringify(receipt).includes('last.bin'));
    },
  );
}

test('Migrate keeps verified copies if an older checkpoint lacks folder identities', async (t) => {
  const dir = temp(t),
    source = temp(t);
  const paths = ['first', 'second'].map((name) => join(source, name));
  for (const file of paths) fs.writeFileSync(file, 'sample');
  const pause = new AbortController();
  const owner = await openFiles(api, dir, () => pause.abort());
  let snapshot;
  try {
    const { rows, revision } = await owner.request({ op: 'read' });
    const id = rows[1].id;
    const review = await owner.request({
      op: 'inspect',
      id,
      revision,
      value: { urls: paths.map(url), folder: false },
    });
    snapshot = await owner.request(
      { op: 'migrate', id, revision: review.revision },
      pause.signal,
    );
    assert.equal(snapshot.migration.completed, 1);
  } finally {
    await owner.close();
  }
  const db = await require(api).LocalGraphRuntime.open(join(dir, 'files.db'));
  try {
    const { key } = require('./migrate.cjs');
    const checkpoint = JSON.parse(
      (await db.listSettings()).find((x) => x.key === key).value,
    );
    for (const item of checkpoint.entries) delete item.file.folders;
    await db.putSetting(key, JSON.stringify(checkpoint));
  } finally {
    await db.close();
  }
  const fresh = await openFiles(api, dir);
  t.after(() => fresh.close());
  const before = await fresh.request({ op: 'read' });
  const stop = await fresh.request({
    op: 'migrate',
    revision: before.revision,
  });
  assert.match(stop.error, /review the source/i);
  assert.equal(stop.migration.completed, 1);
  const kept = await fresh.request({ op: 'cancel', revision: stop.revision });
  assert.ifError(kept.error);
  assert.equal(kept.migration, null);
  assert.deepEqual(kept.rows, snapshot.rows);
  for (const file of paths)
    assert.equal(fs.readFileSync(file, 'utf8'), 'sample');
});

test('each content head check uses one live owner lookup and still rejects stale selections', async (t) => {
  const { randomUUID } = require('node:crypto');
  const db = await require(api).LocalGraphRuntime.create(
    join(temp(t), 'heads.db'),
  );
  t.after(() => db.close());
  const { id } = await db.enterLocalGarden();
  assert.equal(await db.fileContentHead(id), null);
  const root = 'a'.repeat(64);
  await db.run(
    'INSERT INTO file_content_heads (crux_id,format_version,root,revision) VALUES (?,1,?,1)',
    [id, root],
  );
  const client = db.db.query();
  const queries = [];
  const capture = ({ sql }) => {
    if (/^select\b/i.test(sql)) queries.push(sql);
  };
  const store = {
    read() {
      throw Error('Unexpected object read');
    },
  };
  client.on('query', capture);
  try {
    const expected = await db.fileContentHead(id);
    assert.deepEqual(expected, {
      cruxId: id,
      formatVersion: 1,
      root,
      revision: 1,
    });
    await db.run('UPDATE file_content_heads SET revision=2 WHERE crux_id=?', [
      id,
    ]);
    await assert.rejects(
      db.readFileContent({ cruxId: id, path: 'original', expected }, store),
      /File content changed/,
    );
    await db.run(
      'UPDATE file_content_heads SET revision=1,root=? WHERE crux_id=?',
      ['b'.repeat(64), id],
    );
    await assert.rejects(
      db.lookupFileContent({ cruxId: id, path: 'original', expected }, store),
      /File content changed/,
    );
    await db.run(
      'UPDATE file_content_heads SET format_version=2,root=? WHERE crux_id=?',
      [root, id],
    );
    await assert.rejects(
      db.listFileContent({ cruxId: id, expected }, store),
      /File content changed/,
    );
  } finally {
    client.off('query', capture);
  }
  // A working copy belongs to its parent. A collision must still fail closed.
  const copy = randomUUID();
  const add = (owner, parent) =>
    db.run(
      "INSERT INTO working_copies (id,crux_id,task_id,title,base_state,created,updated) VALUES (?,?,?,'Copy','{}',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",
      [owner, parent, randomUUID()],
    );
  await add(copy, id);
  assert.equal(await db.fileContentHead(copy), null);
  const orphan = randomUUID();
  await add(orphan, randomUUID());
  await assert.rejects(db.fileContentHead(orphan), /Crux not found/);
  await add(id, id);
  await assert.rejects(
    db.fileContentHead(id),
    /Ambiguous content owner identity/,
  );
  assert.equal(queries.length, 4);
  for (const sql of queries) assert.match(sql, /file_content_heads/);
});

test('look up and remove a single Garden membership without scanning its siblings', async (t) => {
  const { randomUUID } = require('node:crypto');
  const db = await require(api).LocalGraphRuntime.create(
    join(temp(t), 'members.db'),
  );
  t.after(() => db.close());
  const homeId = (await db.enterLocalGarden()).id;
  const settings = Object.fromEntries(
    (await db.listSettings()).map((x) => [x.key, x.value]),
  );
  const scope = { homeId, authorId: settings['cruxgarden:local:authorId'] };
  const create = (kind, gardenId) =>
    db.createCrux({
      ...scope,
      kind,
      gardenId,
      slug: randomUUID(),
      title: 'Same name',
    });
  const folder = await create('garden', homeId);
  const sibling = await create('page', folder);

  // Collect the actual statements used by the pinned API. A lookup via
  // source_id revisits all earlier children on every insertion. Check
  // SQLite's plan without using a timing threshold or a huge fixture.
  const queries = [];
  const client = db.db.query();
  const capture = ({ sql, bindings }) => {
    if (
      /^(select|update)\b/i.test(sql) &&
      /\bdimensions\b/i.test(sql) &&
      /\bsource_id\b[`"]?\s*=\s*\?/i.test(sql) &&
      /\btarget_id\b[`"]?\s*=\s*\?/i.test(sql)
    )
      queries.push({ sql, bindings });
  };
  client.on('query', capture);
  try {
    const memberId = await create('page', folder);
    const input = { ...scope, memberId, gardenId: folder };
    const [edge] = await db.gardenParents(memberId);
    assert.equal((await db.addGardenMember(input)).id, edge.edgeId);
    assert.equal((await db.removeGardenMember(homeId, memberId)).removed, 0);
    assert.equal((await db.removeGardenMember(folder, memberId)).removed, 1);
    assert.deepEqual(await db.gardenParents(memberId), []);
    assert.notEqual((await db.addGardenMember(input)).id, edge.edgeId);
    assert.deepEqual(
      (await db.gardenParents(sibling)).map((p) => p.id),
      [folder],
    );
  } finally {
    client.off('query', capture);
  }
  for (const op of ['select', 'update']) {
    const statements = queries.filter(({ sql }) =>
      sql.toLowerCase().startsWith(op),
    );
    assert.ok(statements.length, op);
    for (const { sql, bindings } of statements) {
      const plan = await db.withConnection((c) =>
        c.prepare('EXPLAIN QUERY PLAN ' + sql).all(bindings),
      );
      assert.match(
        plan.map((row) => row.detail).join('\n'),
        /SEARCH dimensions USING INDEX idx_dimensions_target \(target_id=\?\)/,
      );
    }
  }
});

test('an initialized but empty Files profile keeps its root when Home installs destinations', async (t) => {
  const dir = temp(t);
  const { LocalGraphRuntime } = require(api);
  const db = await LocalGraphRuntime.create(join(dir, 'files.db'));
  const { id } = await db.enterLocalGarden();
  await db.putSetting('files:seed:1', JSON.stringify([id]));
  await db.close();
  fs.writeFileSync(join(dir, 'files.version'), '1');
  const owner = await openFiles(api, dir, undefined, undefined, false);
  t.after(() => owner.close());
  const { rows } = await owner.request({ op: 'read' });
  assert.equal(rows[0].id, id);
  assert.equal(rows[0].modifiable, false);
  const { ids } = await owner.navigate({ v: 1, id: 1, op: 'hello' });
  assert.equal(ids.home, id);
  assert.deepEqual(
    rows.map((r) => r.id),
    [id, ids.library],
  );
});

test('large map pages the visible graph by identity and searches beyond loaded branches', () => {
  const { indexMap } = require('./map-window.cjs');
  const nodes = [{ id: 'home', title: 'Home', garden: true }];
  for (let i = 0; i < 100; i++) {
    nodes.push({
      id: 'g' + i,
      parentId: 'home',
      title: 'Folder ' + i,
      garden: true,
    });
    for (let j = 0; j < 99; j++)
      nodes.push({ id: i + '-' + j, parentId: 'g' + i, title: 'Entry ' + j });
  }
  const graft = { src: '0-0', dst: '99-98', type: 'graft' };
  const map = indexMap({ nodes, edges: [graft] });
  const home = map.branch('home', 0);
  assert.equal(home.window.count, 10001);
  assert.equal(home.nodes.length, 101);
  assert.equal(home.nodes[1].descendants, 99);
  assert.equal(
    home.nodes.reduce((n, r) => n + 1 + r.folded, 0),
    10001,
  );
  const all = [];
  for (let start = 0; start < 100; start += 24) {
    const { window, nodes } = map.branch('home', start);
    assert.deepEqual(nodes, home.nodes);
    assert.equal(window.start, start);
    assert.equal(window.total, 100);
    assert.ok(window.ids.length <= 24);
    all.push(...window.ids);
    assert.ok(nodes.length < 150);
  }
  assert.equal(new Set(all).size, 100);
  const search = map.search('ENTRY 98', 96);
  assert.deepEqual(search.matchFields, ['title']);
  assert.equal(search.total, 100);
  assert.equal(search.items.length, 4);
  assert.equal(search.items[3].id, '99-98');
  assert.equal(search.items[3].group, 'Home › Folder 99');
  const leaf = map.branch(search.items[3].id);
  assert.ok(leaf.edges.includes(graft));
  assert.equal(leaf.nodes[0].id, 'home');
  assert.ok(leaf.nodes.some((n) => n.id === 'g99'));
  assert.equal(
    leaf.nodes.reduce((n, r) => n + 1 + r.folded, 0),
    10001,
  );
  assert.equal(map.branch('missing').window.focus, 'home');
  assert.equal(map.search('Entry', -100).start, 0);
});

test('Atlas keeps the last page reachable even with 10,000 siblings', () => {
  const { indexMap } = require('./map-window.cjs');
  const nodes = [{ id: 'root', title: 'Root', garden: true }];
  for (let i = 0; i < 10000; i++)
    nodes.push({ id: String(i), parentId: 'root', title: 'File ' + i });
  const map = indexMap({ nodes, edges: [] });
  const last = map.branch('root', 9984);
  assert.equal(last.window.total, 10000);
  assert.equal(last.window.ids.length, 16);
  assert.equal(last.nodes.length, 17);
  assert.equal(last.nodes[0].folded, 9984);
  assert.equal(last.nodes.at(-1).id, '9999');
  assert.deepEqual(
    map.branch('9999').nodes.map((r) => r.id),
    ['root', '9999'],
  );
  assert.equal(map.branch('root', 10000).window.start, 0);
});

test('Atlas pages across child and Graft boundaries and reuses only the current search', () => {
  const { indexMap } = require('./map-window.cjs');
  const nodes = [
    { id: 'home', title: 'Home' },
    { id: 'folder', title: 'Folder', parentId: 'home' },
  ];
  const edges = [];
  for (let i = 0; i < 200; i++) {
    nodes.push({
      id: String(i),
      title: (i % 4 === 0 ? 'Aurora ' : 'Other ') + i,
      parentId: i < 167 ? 'folder' : 'home',
    });
    if (i >= 166) edges.push({ src: 'folder', dst: String(i), type: 'graft' });
  }
  edges.push(
    { src: 'home', dst: 'folder', type: 'graft' },
    { src: '167', dst: 'folder', type: 'graft' },
  );
  const map = indexMap({ nodes, edges });
  const all = [];
  for (let start = 0; start < 200; start += 24) {
    const page = map.branch('folder', start);
    assert.equal(page.window.total, 200);
    assert.equal(
      page.nodes.reduce((sum, n) => sum + n.folded + 1, 0),
      202,
    );
    all.push(...page.window.ids);
  }
  assert.deepEqual(
    all,
    Array.from({ length: 200 }, (_, i) => String(i)),
  );
  assert.equal(map.search('Aurora', 0).total, 50);
  assert.deepEqual(
    map.search(' aurora ', 48).items.map((hit) => hit.id),
    // Breadth-first order visits Home's direct children before Folder's.
    ['160', '164'],
  );
  assert.equal(map.search('Other', 0).total, 150);
  assert.equal(map.search('missing', 48).total, 0);
  assert.equal(map.search('Aurora', 999).start, 0);
  const ordered = map
    .search('Aurora', 0)
    .items.concat(map.search('Aurora', 24).items);
  assert.deepEqual(map.search('Aurora', 21).items, ordered.slice(21, 45));
});

function batchFixture(dir) {
  const Database = require('node:module').createRequire(join(api, 'index.js'))(
    'better-sqlite3',
  );
  return new Database(join(dir, 'files.db'), { fileMustExist: true });
}

test('folder batches preserve IDs and the full estimate across count and byte boundaries, pause and restart', async (t) => {
  const stop = new AbortController();
  const { source, send, dir, restart } = await setup(
    t,
    (n, total) => {
      if (total && n === 5) stop.abort();
    },
    undefined,
    { entries: 4, bytes: 7 },
  );
  fs.mkdirSync(join(source, 'a'));
  fs.mkdirSync(join(source, 'b'));
  // Batch 1 fills four identities. The third file shares its parent.
  // Its five bytes force b/ and its first leaf together into batch 3.
  for (const [name, bytes] of [
    ['a/one', 1],
    ['a/two', 1],
    ['a/zzz', 5],
    ['b/last', 3],
  ])
    fs.writeFileSync(join(source, name), Buffer.alloc(bytes, 42));
  const review = await send('inspect', 1, {
    urls: [url(source)],
    folder: 'drop',
  });
  const { migration: job } = review;
  assert.deepEqual(
    [job.batches, job.count, job.bytes, job.total],
    [3, 4, 10, 7],
  );
  assert.equal(job.space.required, 128 * 1024 ** 2 + 7 * 16384 + 10);
  assert.equal(job.batchLimits, undefined);
  const paused = await send('migrate', 1, undefined, false, {}, stop.signal);
  assert.deepEqual(
    [paused.migration.completed, paused.migration.verified],
    [5, 3],
  );
  const db = batchFixture(dir);
  let checkpoint;
  try {
    checkpoint = JSON.parse(
      db
        .prepare("SELECT value FROM settings WHERE key='files:migrate:1'")
        .pluck()
        .get(),
    );
  } finally {
    db.close();
  }
  const stage = join(dir, 'staging', checkpoint.job);
  const pages = [0, 1, 2].map((i) =>
    JSON.parse(fs.readFileSync(join(stage, 'page-' + i))),
  );
  assert.deepEqual(
    pages.map((p) => p.length),
    [4, 1, 2],
  );
  assert.equal(pages[1][0].parent, pages[0][1].id);
  assert.equal(pages[2][0].parent, pages[0][0].id);
  assert.equal(pages[2][1].parent, pages[2][0].id);
  await restart();
  const final = await send('migrate', 1);
  assert.equal(final.migration, null);
  assert.equal(final.rows.length, review.rows.length + 7);
  for (const { id, parent } of pages.flat()) {
    const copy = final.rows.find((r) => r.id === id);
    assert.equal(final.rows[copy.parent].id, parent);
  }
  assert.equal(fs.existsSync(stage), false);
  const { total, receipt } = await send('transferHistory', 0, { index: 0 });
  assert.deepEqual(
    [total, receipt.verified, receipt.verifiedBytes, receipt.remaining],
    [1, 4, 10, 0],
  );
});

test('folder batches recheck remaining disk space without charging a shared movie twice', async (t) => {
  let low = false;
  const { source, send, restart } = await setup(
    t,
    (n, total) => {
      if (total && n === 2) low = true;
    },
    undefined,
    { bytes: 2 * 1024 ** 2 },
  );
  const movie = Buffer.alloc(2 * 1024 ** 2, 55);
  for (const name of ['a', 'b'])
    fs.writeFileSync(join(source, name + '.mov'), movie);
  const { migration } = await send('inspect', 1, {
    folder: true,
    urls: [url(source)],
  });
  assert.equal(migration.batches, 2);
  assert.equal(
    migration.space.required,
    128 * 1024 ** 2 + 3 * 16384 + movie.length,
  );
  const stat = fs.statfsSync;
  const mock = t.mock.method(fs, 'statfsSync', (...args) =>
    low ? { bavail: 1n, bsize: 4096n } : stat(...args),
  );
  const paused = await send('migrate', 1, null, true);
  assert.match(paused.error, /disk space/);
  assert.equal(paused.migration.completed, 2);
  assert.equal(paused.migration.space.required, 128 * 1024 ** 2 + 16384);
  mock.mock.restore();
  await restart();
  assert.equal((await send('migrate', 1)).migration, null);
});

test('folder batches stop when the source is replaced and cancellation keeps verified copies', async (t) => {
  const { source, send, restart } = await setup(
    t,
    (n, total) => {
      if (total && n === 2) {
        fs.renameSync(source, source + '-old');
        fs.mkdirSync(source);
        fs.writeFileSync(join(source, 'b.txt'), 'b');
      }
    },
    undefined,
    { entries: 2 },
  );
  for (const name of ['a', 'b'])
    fs.writeFileSync(join(source, name + '.txt'), name);
  const review = await send('inspect', 1, {
    folder: true,
    urls: [url(source)],
  });
  const blocked = await send('migrate', 1, null, true);
  assert.match(blocked.error, /original folder/);
  assert.equal(blocked.migration.verified, 1);
  await restart();
  const kept = await send('cancel');
  assert.equal(kept.rows.length, review.rows.length + 2);
  const { receipt } = await send('transferHistory', 0, { index: 0 });
  assert.deepEqual(
    [receipt.stopped, receipt.verified, receipt.remaining],
    [true, 1, 1],
  );
});

test('folder batches check live destination authorization before the next create', async (t) => {
  let fixture, destination;
  const { source, send, dir, restart, get } = await setup(
    t,
    (n, total) => {
      if (total && n === 2)
        fixture
          .prepare('UPDATE cruxes SET deleted=1 WHERE id=?')
          .run(destination);
    },
    undefined,
    { entries: 2 },
  );
  destination = get(1).id;
  for (const name of ['a', 'b'])
    fs.writeFileSync(join(source, name + '.txt'), name);
  const review = await send('inspect', 1, {
    folder: true,
    urls: [url(source)],
  });
  fixture = batchFixture(dir);
  try {
    const blocked = await send('migrate', 1, null, true);
    assert.match(blocked.error, /no longer available/);
    assert.equal(blocked.migration.completed, 2);
    fixture
      .prepare('UPDATE cruxes SET deleted=NULL WHERE id=?')
      .run(destination);
  } finally {
    fixture.close();
  }
  await restart();
  assert.equal((await send('migrate', 1)).rows.length, review.rows.length + 3);
});

test('folder batches recover a committed last file after a lost acknowledgement without its source', async (t) => {
  const { source, send, dir, restart } = await setup(t, undefined, undefined, {
    entries: 2,
  });
  for (const name of ['a', 'b'])
    fs.writeFileSync(join(source, name + '.txt'), name);
  await send('inspect', 1, { folder: true, urls: [url(source)] });
  const db = batchFixture(dir);
  let stopped;
  try {
    db.exec(`CREATE TRIGGER lose_ack BEFORE INSERT ON settings WHEN NEW.key='files:migrate:1'
      AND json_extract(NEW.value,'$.completed')=3 BEGIN SELECT RAISE(ABORT,'interruption'); END;`);
    stopped = await send('migrate', 1, null, true);
    assert.equal(stopped.migration.completed, 2);
    assert.ok(stopped.rows.some((r) => r.title === 'b.txt'));
    db.exec('DROP TRIGGER lose_ack');
  } finally {
    db.close();
  }
  fs.renameSync(source, source + '-gone');
  await restart();
  const done = await send('migrate', 1);
  assert.deepEqual(
    done.rows.map((r) => r.id),
    stopped.rows.map((r) => r.id),
  );
  assert.equal(
    (await send('transferHistory', 0, { index: 0 })).receipt.verified,
    2,
  );
});

test('folder batches reject indivisible groups and keep other review modes separate', async (t) => {
  const { source, send } = await setup(t, undefined, undefined, {
    entries: 2,
    bytes: 2,
  });
  fs.mkdirSync(join(source, 'sub'));
  fs.writeFileSync(join(source, 'sub', 'a'), '1');
  const urls = [url(source)];
  assert.match(
    (await send('inspect', 0, { folder: true, urls }, true)).error,
    /transfer limits/,
  );
  fs.renameSync(join(source, 'sub', 'a'), join(source, 'a'));
  fs.writeFileSync(join(source, 'a'), '123');
  assert.match(
    (await send('inspect', 0, { folder: true, urls }, true)).error,
    /transfer limits/,
  );
  for (const folder of ['export', 'incoming', 'upload', false]) {
    const review = await send('inspect', 0, {
      folder,
      urls: folder ? urls : [url(join(source, 'a'))],
    });
    assert.equal(review.migration.batches, undefined);
    await send('cancel');
  }
});

test('paged migration persists one compact checkpoint and detects changed inventory after reopen', async (t) => {
  const base = temp(t),
    source = join(base, 'Album'),
    dir = join(base, 'profile');
  fs.mkdirSync(source);
  fs.mkdirSync(dir);
  for (let i = 0; i < 515; i++)
    fs.writeFileSync(
      join(source, 'Frame ' + String(i).padStart(3, '0') + '.txt'),
      'Same bytes',
    );
  const pause = new AbortController();
  const open = (progress) => openFiles(api, dir, progress, undefined, false);
  const reviewed = [];
  let owner = await open((n, total) => {
    if (!total) reviewed.push(n);
    else if (n === 256) pause.abort();
  });
  let state = await owner.request({ op: 'read' });
  const id = state.rows[0].id;
  const send = async (op, signal) => {
    state = await owner.request(
      {
        op,
        id,
        revision: state.revision,
        value: { folder: true, urls: [url(source)] },
      },
      signal,
    );
    return state;
  };
  try {
    await send('inspect');
    assert.ifError(state.error);
    assert.equal(state.migration.count, 515);
    assert.deepEqual(reviewed, [256, 512]);
    assert.equal(state.migration.names.length, 4);
    await send('migrate', pause.signal);
    assert.ifError(state.error);
    assert.equal(state.migration.completed, 256);
    await owner.close();
    const db = await require(api).LocalGraphRuntime.open(join(dir, 'files.db'));
    let job;
    try {
      const value = (await db.listSettings()).find(
        (x) => x.key === require('./migrate.cjs').key,
      ).value;
      assert.ok(value.length < 2048);
      job = JSON.parse(value);
      assert.equal(job.entries, undefined);
      assert.equal(job.completed, 256);
    } finally {
      await db.close();
    }
    const stage = join(dir, 'staging', job.job),
      next = join(stage, 'page-1');
    const saved = fs.readFileSync(next);
    fs.writeFileSync(next, '[]');
    owner = await open();
    await send('read');
    assert.match((await send('migrate')).error, /inventory changed/);
    assert.equal(state.migration.completed, 256);
    assert.equal(state.rows.length, 257);
    fs.writeFileSync(next, saved);
    await send('migrate');
    assert.ifError(state.error);
    assert.equal(state.migration, null);
    assert.equal(new Set(state.rows.map((r) => r.id)).size, 517);
    assert.equal(fs.existsSync(stage), false);
    assert.equal(fs.readdirSync(source).length, 515);
  } finally {
    await owner.close();
  }
});

test('two Atlas panes finish interleaved content scans without resetting each other', async (t) => {
  const owner = await openFiles(api, temp(t), undefined, undefined, false);
  t.after(() => owner.close());
  let page = await owner.request({ op: 'read' });
  const root = page.rows[0].id,
    ids = [];
  for (const description of [
    'fern',
    'moss',
    'fern moss',
    'fern again',
    'moss again',
  ]) {
    page = await owner.request({
      op: 'create',
      id: root,
      revision: page.revision,
      value: { title: 'Note ' + ids.length, garden: false, description },
    });
    assert.ifError(page.error);
    ids.push(page.focus);
  }
  // Make the first read in each pane exceed the 65 ms scan slice. The
  // normal owner still opens the manifest and reads the real note bytes.
  const { FileManifest } = require(api);
  const read = FileManifest.prototype.readFile;
  let waits = 2;
  t.mock.method(FileManifest.prototype, 'readFile', async function (...args) {
    if (waits-- > 0) await new Promise((resolve) => setTimeout(resolve, 85));
    return read.apply(this, args);
  });
  const run = async (secondPane) =>
    (
      await owner.navigate({
        v: 1,
        id: 1,
        op: 'map',
        windowed: true,
        secondPane,
        query: secondPane ? 'type:note text:moss' : 'type:note text:fern',
        within: root,
      })
    ).result.hits;
  assert.ok((await run(false)).progress);
  assert.ok((await run(true)).progress);
  for (const pane of [false, true, false, true]) {
    let hits = await run(pane);
    for (let i = 0; hits.progress && i < 6; i++) hits = await run(pane);
    assert.equal(hits.total, 3);
    assert.deepEqual(
      hits.items.map((r) => r.id),
      (pane ? [1, 2, 4] : [0, 2, 3]).map((i) => ids[i]),
    );
  }
  // Warm searches can reuse verified text. After the private session,
  // both queries must read it again, even with an unchanged graph.
  const finish = async () => {
    const reply = await owner.navigate({ v: 1, id: 7, op: 'endPrivateAtlas' });
    assert.deepEqual(reply.result, { cleared: true });
  };
  await finish();
  waits = 2;
  assert.ok((await run(true)).progress);
  assert.ok((await run(false)).progress);
  // Ending during both scans cannot resume a partial result in another visit.
  await finish();
  for (const pane of [false, true]) {
    let hits = await run(pane);
    for (let i = 0; hits.progress && i < 6; i++) hits = await run(pane);
    assert.equal(hits.total, 3);
  }
  const edit = await owner.request({
    op: 'edit',
    id: ids[2],
    revision: page.revision,
    value: 'orchid',
  });
  assert.ifError(edit.error);
  for (const pane of [true, false]) {
    const hits = await run(pane);
    assert.equal(hits.total, 2);
    assert.ok(hits.items.every((row) => row.id !== ids[2]));
  }
});

test('Atlas type pages agree with Files without replacing either pane’s results', async (t) => {
  const { randomUUID } = require('node:crypto');
  const { atlasPages } = require('./atlas-pages.cjs');
  const { filesPage } = require('./files-page.cjs');
  const { installHome } = require('./home-graph.cjs');
  const db = await require(api).LocalGraphRuntime.create(
    join(temp(t), 'types.db'),
  );
  t.after(() => db.close());
  const root = (await db.enterLocalGarden()).id;
  const settings = Object.fromEntries(
    (await db.listSettings()).map((r) => [r.key, r.value]),
  );
  const scope = {
    homeId: settings['cruxgarden:local:homeId'],
    authorId: settings['cruxgarden:local:authorId'],
  };
  const shell = await installHome(db, scope, root, settings);
  const add = async (title, file = 'original', gardenId = shell.filesRoot) => {
    const id = randomUUID();
    await db.createCrux({
      ...scope,
      id,
      slug: id,
      title,
      gardenId,
      kind: file ? 'page' : 'garden',
      meta: file ? { files: { file } } : {},
    });
    return id;
  };
  const album = await add('Subfolder.csv', null);
  const hidden = await add('Private', null);
  const lost = await add('Hidden.csv', 'original', hidden);
  await db.setCruxTrashed(hidden, true);
  await add('Note.csv', 'note.txt');
  const csv = [];
  for (let i = 0; i < 101; i++)
    csv.push(
      await add(
        'Row ' + i + '.CsV',
        'original',
        i % 2 ? album : shell.filesRoot,
      ),
    );
  const max = 'a'.repeat(24);
  for (const title of [
    '.A_B',
    '岩.℗.a_b',
    'Title.axb',
    'One.A-b',
    'test.7',
    'a_b',
    'missing.',
    'two.' + max,
    'long.' + max + 'x',
    'file.csv.txt',
    'No extension',
  ])
    await add(title);
  const atlas = await atlasPages(db, scope, shell);
  const page = (q, start = 0, anchors, within, second = false) =>
    atlas.searchWindow(q, start, true, anchors, within, second);
  const list = filesPage(db, scope, shell, {}, null, atlas);
  // The first 24 ordered results do not depend on the final count. The
  // second pane must keep its own continuation, including reverse steps.
  const query = 'row type:csv';
  const next = (q, offset, pane) =>
    atlas.searchWindow(q, offset, true, [], undefined, pane, true);
  const quick = await next(query, 0, false);
  assert.equal(quick.counting, true);
  assert.equal(quick.total, undefined);
  assert.deepEqual(quick.matchFields, ['title', 'type']);
  assert.deepEqual(
    quick.items.map((x) => x.id),
    csv.slice(0, 24),
  );
  const otherQuery = 'type:file Row';
  assert.equal((await next(otherQuery, 0, true)).counting, true);
  // Files needs 96 rows of its own while both Atlas panes are pending.
  // Keep complete results for anchors and any scoped or sorted requests.
  const shelfQuery = 'Row type:file';
  const shelf = async (start = 0) =>
    (await list({ query: shelfQuery, start }, true)).shelf;
  const early = await shelf();
  assert.equal(early.counting, true);
  assert.equal(early.total, undefined);
  assert.deepEqual(early.ids, csv.slice(0, 96));
  const lastPage = await shelf(96);
  assert.equal(lastPage.total, 101);
  assert.deepEqual(lastPage.ids, csv.slice(96));
  assert.equal((await shelf()).total, 101);
  assert.deepEqual(await atlas.shelfCount(shelfQuery), { total: 101 });
  assert.equal((await list({ query: 'Hidden type:csv' }, true)).shelf.total, 0);

  for (const [q, pane] of [
    [query, false],
    [otherQuery, true],
  ]) {
    assert.deepEqual(
      (await next(q, 24, pane)).items.map((x) => x.id),
      csv.slice(24, 48),
    );
    assert.deepEqual(await next(q, 0, pane), { ...quick, query: q });
    assert.equal((await atlas.countStep(q, pane)).total, 101);
  }
  assert.deepEqual(
    (await page(query, 0, [lost, csv[98]])).items.map((x) => x.id),
    csv.slice(96),
  );
  assert.equal((await page(query, 0, [], hidden)).total, 0);
  assert.equal((await page(query, 0, [], album)).total, 50);
  assert.equal((await page('Hidden type:csv')).total, 0);
  assert.equal((await page('Note.csv type:file')).total, 0);
  assert.equal((await page('Subfolder.csv type:file')).total, 0);
  // Separators, case and literal wildcards still apply after a suffix
  // probe. A token inside a filename cannot stand in for its extension.
  for (const [term, title] of [
    ['one type:a-b', 'One.A-b'],
    ['test type:7', 'test.7'],
    ['岩.℗ type:a_b', '岩.℗.a_b'],
    ['file.csv type:txt', 'file.csv.txt'],
    ['type:.' + max + ' two', 'two.' + max],
  ]) {
    const found = await next(term, 0, true);
    assert.equal(found.total, 1, term);
    assert.equal(found.items[0].title, title, term);
    const id = found.items[0].id;
    assert.deepEqual((await page(term, 0, [lost, id])).items, found.items);
    assert.deepEqual((await list({ query: term })).shelf.ids, [id]);
    assert.equal((await page(term, 0, [], hidden)).total, 0);
  }
  for (const term of [
    'file.csv type:csv',
    'type:csv type:txt row',
    'Title type:a_b',
    'subfolder type:csv',
    'note type:csv',
    'hidden type:csv',
    'file" OR "row type:csv',
  ]) {
    assert.equal((await next(term, 0, false)).total, 0, term);
    assert.equal((await list({ query: term })).shelf.total, 0, term);
  }
  // Count from the smaller partial index. Compare with the ordinary
  // filter on the same authorized rows, including literal suffixes, mixed
  // roles, repeated predicates and an extension inside a longer name.
  const { indexedFilters } = require('./library-search.cjs');
  for (const term of [
    'row type:file',
    'row type:csv',
    'type:csv row type:file',
    'row type:csv type:txt',
    'row type:note type:file',
    'row type:folder type:csv',
    'note type:file',
    'file.csv type:csv',
    '岩.℗ type:a_b',
    'title type:a_b',
    'two type:' + max,
    'long type:' + max,
    'one type:a-b',
    'test type:7',
  ]) {
    const normal = await indexedFilters(db, term);
    const counted = await indexedFilters(db, term, { countOnly: true });
    const select = (plan) =>
      `SELECT ${plan.seq} FROM ${plan.source} WHERE ${plan.where} ORDER BY ${plan.seq}`;
    assert.deepEqual(
      await db.all(select(counted), counted.args),
      await db.all(select(normal), normal.args),
      term,
    );
    if (!normal.rare) {
      const index = normal.extension ? 'atlas_suffix' : 'atlas_original_seq';
      assert.ok(counted.source.includes('INDEXED BY ' + index), term);
    }
  }
  assert.deepEqual((await list({ query })).shelf.ids, csv.slice(0, 96));
  // Force both Atlas rails to replace their hit tables. Files must still
  // resolve the anchor in its own result set and preserve the late page.
  await atlas.search('Row 1', 0);
  await atlas.search('Row 2', 0, false, [], undefined, true);
  const returned = await list({ query, anchors: [lost, csv[100]] });
  assert.equal(returned.shelf.start, 96);
  assert.equal(returned.shelf.total, 101);
  assert.deepEqual(returned.shelf.ids, csv.slice(96));
  assert.equal((await db.get('SELECT count(*) n FROM temp.atlas_hits')).n, 101);
  assert.equal((await list({ query, sort: true })).shelf.ids[2], csv[10]);
  assert.deepEqual((await list({ query })).shelf.ids, csv.slice(0, 96));
  for (const q of [
    'TYPE:FILE',
    'type:.CSV',
    'type:a_b',
    'type:a-b',
    'type:7',
    'type:' + max,
    'type:' + max + 'x',
    'type:unknown',
    'type:note',
    'type:folder',
    'type:csv type:txt',
    'Row type:csv',
    'type:..csv',
  ]) {
    for (const start of [0, 24, 96, 999]) {
      assert.deepEqual(
        await page(q, start),
        await atlas.search(q, start, true),
        q,
      );
    }
  }
  assert.deepEqual(
    (await page('type:csv', 0, [lost, csv[99]])).items.map((r) => r.id),
    csv.slice(96),
  );
  assert.equal((await page('type:csv', 0, [album, csv[27]])).start, 24);
  assert.equal((await page('type:file', 0, [csv[100]])).start, 96);
  assert.equal((await page('type:csv', 0, [], album)).total, 50);
  assert.deepEqual(
    (await page('type:csv', 0, [], undefined, true)).matchFields,
    ['type'],
  );
  assert.equal((await page('type:csv', 0, [], hidden)).total, 0);
  const ids = async (table) =>
    (await db.all('SELECT seq FROM temp.' + table + ' ORDER BY pos')).map(
      (x) => x.seq,
    );
  await atlas.search('row 1', 0);
  await atlas.search('row 2', 0, false, [], undefined, true);
  const first = await ids('atlas_hits'),
    second = await ids('atlas_hits_second');
  assert.ok(first.length && second.length);
  assert.equal((await page('type:file')).total, 112);
  assert.equal(
    (await page('type:csv', 0, [], undefined, true)).total,
    csv.length,
  );
  assert.deepEqual((await shelf()).ids, csv.slice(0, 96));
  assert.deepEqual((await shelf(96)).ids, csv.slice(96));
  assert.deepEqual(await ids('atlas_hits'), first);
  assert.deepEqual(await ids('atlas_hits_second'), second);
  assert.deepEqual(
    (await list({ query: 'type:csv', start: 96 })).shelf.ids,
    csv.slice(96),
  );
  assert.equal(
    (await list({ query: 'type:csv', sort: true })).shelf.total,
    101,
  );
  // Renaming and then removing a matching file must update the counts in
  // the same session. A search in the other pane must see both edits.
  await db.run('UPDATE cruxes SET title=? WHERE id=?', ['Renamed.wav', csv[0]]);
  assert.ok(await atlas.update([{ op: 'rename', id: csv[0] }], csv[0]));
  const changed = await shelf();
  assert.equal(changed.counting, true);
  assert.deepEqual(changed.ids, csv.slice(1, 97));
  assert.deepEqual(await atlas.shelfCount(shelfQuery), { total: 100 });
  assert.equal((await page('type:csv')).total, 100);
  assert.equal((await page(query)).total, 100);
  assert.equal(
    (await page('type:wav', 0, [], undefined, true)).items[0].id,
    csv[0],
  );
  await db.setCruxTrashed(csv[0], true);
  assert.ok(await atlas.update([{ op: 'trash', id: csv[0] }], shell.filesRoot));
  assert.equal((await page('type:wav')).total, 0);
  assert.equal((await page('type:file', 0, [], undefined, true)).total, 111);

  // Interleave multiple suffixes across two folders and the 96-row boundary.
  const pictures = [];
  for (let i = 0; i < 101; i++) {
    const name = 'Frame ' + i + (i % 2 ? '.JPEG' : '.webp');
    pictures.push(await add(name, 'original', i % 2 ? album : shell.filesRoot));
  }
  const fresh = await atlasPages(db, scope, shell);
  const library = filesPage(db, scope, shell, {}, null, fresh);
  const media = { query: 'media:photos' };
  const firstPhotos = (await library(media)).shelf;
  assert.equal(firstPhotos.total, 101);
  assert.deepEqual(firstPhotos.ids, pictures.slice(0, 96));
  assert.deepEqual((await library({ ...media, start: 96 })).shelf.ids, pictures.slice(96));
  assert.deepEqual((await library({ ...media, anchors: [pictures[99]] })).shelf.ids, pictures.slice(96));
  assert.equal((await fresh.searchWindow('media:music', 0)).total, 0);
});

test('calendar pages and Files anchors agree with an ordered scan across gaps, growth and removals', async (t) => {
  const {
    datePages,
    indexFixedDates,
    extendCalendar,
    removeDates,
  } = require('./atlas-calendar.cjs');
  const db = await require(api).LocalGraphRuntime.create(
    join(temp(t), 'intervals.db'),
  );
  t.after(() => db.close());
  await db.run(
    'CREATE TEMP TABLE atlas_nodes(seq INTEGER PRIMARY KEY, id TEXT UNIQUE,parent TEXT,modified REAL,fallback REAL,version INTEGER)',
  );
  await db.run(
    'CREATE INDEX temp.atlas_live_dates ON atlas_nodes(seq,fallback) WHERE version=0 AND modified IS NULL',
  );
  await db.run(
    'CREATE TEMP TABLE atlas_calendar(id INTEGER PRIMARY KEY,low REAL,high REAL,n INTEGER,low2 REAL,high2 REAL,n2 INTEGER)',
  );
  // A prefix of three system entries, mixed fixed and live dates, versions,
  // and a gap longer than a single owner request.
  async function add(first, length) {
    await db.run(
      `WITH RECURSIVE ids(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM ids WHERE i<?)
      INSERT INTO atlas_nodes SELECT i+?, 'r'||(i+?), NULL,
        CASE WHEN i>3 AND i%5<>0 THEN (i%17)+0.25+(i%2)*100000000000 END, i%13, i%19=0 FROM ids`,
      [length, first, first],
    );
  }
  await add(0, 4101);
  await indexFixedDates(db, 'temp');
  await extendCalendar(db, 0);
  await add(4101, 7);
  await add(600000, 109);
  await extendCalendar(db, 4101);
  async function check(lower, upper) {
    const expected = (
      await db.all(
        `SELECT seq FROM atlas_nodes WHERE version=0
      AND coalesce(modified,fallback)>=? AND coalesce(modified,fallback)<? ORDER BY seq`,
        [lower, upper],
      )
    ).map((row) => row.seq);
    // Files may be the first reader. The three system records can match,
    // but never count toward the extra row or the exact Files total.
    const files = expected.filter((seq) => seq > 3);
    const plain = await datePages(db, { lower, upper });
    const partial = await plain.files(3, 97);
    if (!files.length) assert.ok(partial.progress);
    else {
      assert.equal(partial.counting, true);
      assert.deepEqual(
        (await partial.dates.page(0, 96)).map((r) => r.seq),
        files.slice(0, 96),
      );
    }
    let exact;
    do {
      exact = await plain.files(3, Infinity);
    } while (exact.progress);
    assert.equal(exact.total, files.length);
    assert.equal(exact.counting, false);
    const dates = await datePages(db, { lower, upper });
    const first = await dates.scan(25, true);
    if (expected.length === 0) assert.ok(first.progress);
    else assert.ok(first.total >= 25);
    let result;
    do {
      result = await dates.scan(Infinity, true);
    } while (result.progress);
    assert.equal(result.total, expected.length);
    const shelf = await dates.files(3);
    assert.equal(shelf.total, files.length);
    assert.equal(await shelf.dates.rank('r1'), undefined);
    for (const [source, ids, limit] of [
      [dates, expected, 24],
      [shelf.dates, files, 96],
    ]) {
      for (let i = 0; i < ids.length; i += limit) {
        const page = await source.page(i, limit);
        assert.deepEqual(
          page.map((row) => row.seq),
          ids.slice(i, i + limit),
        );
        assert.equal((await source.rank(page[0].id)).pos, i);
      }
    }
  }
  await check(0, 2.25);
  await check(22, 23);
  await check(1e11, 1e11 + 20);
  await check(1e11 + 3.25, 1e11 + 7.25);
  const removed = await db.all(
    'SELECT seq FROM atlas_nodes WHERE seq IN (17,4102,600007)',
  );
  await db.run('DELETE FROM atlas_nodes WHERE seq IN (17,4102,600007)');
  await removeDates(db, removed);
  await check(0, 20);
  await check(0, 1e11 + 20);
});

test('Atlas uses local calendar boundaries, original times and fresh note dates after edits', async (t) => {
  const { randomUUID } = require('node:crypto');
  const { atlasPages } = require('./atlas-pages.cjs');
  const { installHome } = require('./home-graph.cjs');
  const db = await require(api).LocalGraphRuntime.create(
    join(temp(t), 'calendar.db'),
  );
  t.after(() => db.close());
  const root = (await db.enterLocalGarden()).id;
  const settings = Object.fromEntries(
    (await db.listSettings()).map((r) => [r.key, r.value]),
  );
  const scope = {
    homeId: settings['cruxgarden:local:homeId'],
    authorId: settings['cruxgarden:local:authorId'],
  };
  const shell = await installHome(db, scope, root, settings);
  async function add(name, modified, captured) {
    const id = randomUUID();
    await db.createCrux({
      ...scope,
      id,
      slug: id,
      title: name,
      gardenId: shell.filesRoot,
      kind: 'page',
      meta: {
        files:
          modified === undefined
            ? { file: 'note.txt' }
            : { file: 'original', modified, captured },
      },
    });
    return id;
  }
  const boundary = new Date(1987, 0, 1).getTime();
  const photo = await add('Last.JPG', boundary - 0.25, boundary);
  const first = await add('First.jpg', boundary, boundary - 1);
  const special = await add('岩.℗.A_B', boundary);
  await add('Other.axb', boundary, String(boundary));
  await add('Not an original.a_b');
  await add('A note named photo.jpg');
  await add('Compound.jpeg.txt', boundary);
  const clip = await add('Sample.mKv', boundary);
  const sound = await add('Sample.FLAC', boundary);
  await add('Compound.a_b.txt', boundary);
  await add('Missing dotA_B', boundary);
  const note = await add('Journal');
  await db.run('UPDATE cruxes SET updated=? WHERE id=?', [
    new Date(boundary - 1).toISOString(),
    note,
  ]);
  const atlas = await atlasPages(db, scope, shell);
  const find = async (q) => (await atlas.search(q, 0)).items.map((r) => r.id);
  const calendar = async (q, second = false, within) =>
    atlas.searchWindow(q, 0, false, [], within, second, true);
  const ids = (page) => page.items.map((row) => row.id);
  assert.deepEqual(await atlas.shelfCount(' YEAR:1986 '), { total: 2 });
  assert.deepEqual(await find('captured:1987'), [photo]);
  assert.deepEqual(await find('media:photos'), [photo, first]);
  assert.deepEqual(await find('last media:photos'), [photo]);
  assert.equal((await atlas.shelfFilter('media:photos')).total, 2);
  assert.deepEqual(ids(await calendar('media:photos')), [photo, first]);
  assert.deepEqual(ids(await calendar('media:books')), []);
  assert.deepEqual(ids(await calendar('media:music')), [sound]);
  assert.deepEqual(ids(await calendar('media:films')), [clip]);
  assert.deepEqual(await find('media:films year:1987'), [clip]);
  assert.deepEqual(await find('media:music type:mkv'), []);
  assert.deepEqual(ids(await calendar('media:photos', true, randomUUID())), []);
  assert.match((await calendar('media:constructor')).hint, /media:photos/);
  assert.deepEqual(await find('captured:1986 captured:1987'), []);
  assert.deepEqual(await find('captured:1986 after:1987-01-01'), [first]);
  assert.deepEqual(await find('captured:1987 before:1987-01-01'), [photo]);
  assert.match((await calendar('captured:1987:1')).hint, /YYYY/);
  assert.equal(await atlas.shelfCount('year:1986 type:pdf'), undefined);
  assert.equal(await atlas.shelfCount('year:invalid'), undefined);
  assert.deepEqual(ids(await calendar('year:1986')), [photo, note]);
  assert.deepEqual(ids(await calendar('year:1986', true, shell.filesRoot)), [
    photo,
    note,
  ]);
  assert.equal((await calendar('year:1986', true, randomUUID())).total, 0);
  assert.deepEqual(ids(await calendar('after:1986-01-01 before:1987-01-01')), [
    photo,
    note,
  ]);
  assert.equal((await calendar('year:1986 year:1987')).total, 0);
  assert.match((await calendar('before:1986-02-29')).hint, /date/);
  // A live date can be outside the entire range of original timestamps.
  await db.run('UPDATE cruxes SET updated=? WHERE id=?', [
    new Date(1970, 7, 2).toISOString(),
    note,
  ]);
  assert.ok(await atlas.update([{ op: 'edit', id: note }], note));
  assert.deepEqual(await atlas.shelfCount('year:1986'), { total: 1 });
  assert.deepEqual(ids(await calendar('year:1970', true)), [note]);
  assert.deepEqual(ids(await calendar('year:1986')), [photo]);
  await db.run('UPDATE cruxes SET updated=? WHERE id=?', [
    new Date(boundary - 1).toISOString(),
    note,
  ]);
  assert.ok(await atlas.update([{ op: 'edit', id: note }], note));
  assert.equal((await calendar('year:1970', true)).total, 0);
  assert.deepEqual(await find('year:1986 type:jpg'), [photo]);
  assert.deepEqual(await find('year:1987 type:jpg'), [first]);
  assert.deepEqual(await find('type:.a_b'), [special]);
  assert.deepEqual(await find('type:a_b year:1987'), [special]);
  assert.deepEqual(await find('year:1986 type:note'), [note]);
  await db.run('UPDATE cruxes SET updated=? WHERE id=?', [
    new Date(boundary).toISOString(),
    note,
  ]);
  assert.ok(await atlas.update([{ op: 'edit', id: note }], note));
  assert.deepEqual(await find('year:1986 type:note'), []);
  assert.deepEqual(await find('year:1987 type:note'), [note]);
  const day = new Date(2026, 2, 8).getTime();
  const nextDay = new Date(2026, 2, 9).getTime();
  for (const [name, time] of [
    ['Sunrise', day],
    ['Sunset', nextDay - 1],
    ['Next', nextDay],
  ]) {
    const id = await add(name + '.png', time);
    assert.ok(await atlas.update([{ op: 'create', id: shell.filesRoot }], id));
  }
  const dayHits = await atlas.search(
    'after:2026-03-08 before:2026-03-09 type:png',
    0,
  );
  assert.deepEqual(
    dayHits.items.map((r) => r.title),
    ['Sunrise.png', 'Sunset.png'],
  );
  const query = 'after:2026-03-08 before:2026-03-09';
  const list = require('./files-page.cjs').filesPage(
    db,
    scope,
    shell,
    {},
    null,
    atlas,
  );
  const expected = ids(dayHits);
  assert.deepEqual((await list({ query: 'CAPTURED:1986' })).shelf.ids, [first]);
  assert.deepEqual(ids(await calendar(query)), expected);
  assert.deepEqual((await list({ query })).shelf.ids, expected);
  assert.deepEqual((await list({ query, sort: true })).shelf.ids, expected);
  // A paged date search leaves a complete compound table intact.
  await atlas.search('year:1986 type:jpg', 0);
  await calendar('before:1987-01-01');
  assert.equal((await db.get('SELECT count(*) n FROM temp.atlas_hits')).n, 1);
  const full = 'before:9999-12-31';
  const total = (await atlas.searchWindow(full, 0)).total;
  assert.equal(total, atlas.count);
  await db.setCruxTrashed(photo, true);
  assert.ok(await atlas.update([{ op: 'trash', id: photo }], shell.filesRoot));
  assert.equal((await atlas.searchWindow(full, 0)).total, total - 1);
  assert.equal((await calendar('year:1986')).total, 0);
  assert.match((await atlas.search('after:2026-02-29', 0)).hint, /date/);
});

test('Atlas reopens the same result after earlier insertions, a rename, and removal', async (t) => {
  const { randomUUID } = require('node:crypto');
  const { atlasPages } = require('./atlas-pages.cjs');
  const { installHome } = require('./home-graph.cjs');
  const db = await require(api).LocalGraphRuntime.create(
    join(temp(t), 'photos.db'),
  );
  t.after(() => db.close());
  const root = (await db.enterLocalGarden()).id;
  const settings = Object.fromEntries(
    (await db.listSettings()).map((r) => [r.key, r.value]),
  );
  const scope = {
    homeId: settings['cruxgarden:local:homeId'],
    authorId: settings['cruxgarden:local:authorId'],
  };
  const shell = await installHome(db, scope, root, settings);
  async function add(parent, title, kind = 'page') {
    const id = randomUUID();
    await db.createCrux({
      ...scope,
      id,
      slug: id,
      gardenId: parent,
      kind,
      title,
    });
    return id;
  }
  const album = await add(shell.filesRoot, 'Vacation', 'garden');
  const earlier = [],
    photos = [];
  // Restore ten older records to insert them before the original ordering.
  for (let i = 0; i < 10; i++) {
    const id = await add(album, 'Beach earlier ' + i);
    await db.setCruxTrashed(id, true);
    earlier.push(id);
  }
  for (let i = 1; i <= 2000; i++) photos.push(await add(album, 'Beach ' + i));
  const target = photos[436];
  const person = await add(shell.filesRoot, 'Person');
  const conversation = await add(shell.filesRoot, 'Conversation');
  for (const [sourceId, targetId] of [
    [target, person],
    [person, conversation],
    [conversation, target],
  ]) {
    await db.createDimension({
      sourceId,
      targetId,
      homeId: scope.homeId,
      type: 'graft',
    });
  }
  for (let i = 0; i < 40; i++)
    await db.mergeCruxMeta(photos[i], {
      tags: ['trip-' + String(i).padStart(2, '0')],
    });
  let atlas = await atlasPages(db, scope, shell);
  assert.equal((await atlas.tagIndex(0, ['#absent', '#trip-30'])).start, 24);
  assert.equal((await atlas.tagIndex(24, ['#trip-00'])).start, 0);
  assert.ok((await atlas.branch(target)).window.ids.includes(person));
  assert.ok((await atlas.branch(person)).window.ids.includes(conversation));
  assert.ok((await atlas.branch(conversation)).window.ids.includes(target));
  const trail = [target, photos[437], photos[435]];
  assert.equal((await atlas.branch(album, 432)).window.ids[4], target);
  assert.equal((await atlas.search('Beach', 432)).items[4].id, target);
  assert.equal(
    (await atlas.search('Beach', 0, false, trail, album)).items[4].id,
    target,
  );
  assert.equal((await atlas.tagIndex(0, ['#trip-30'], album)).start, 24);
  assert.equal((await atlas.tagIndex(0, ['#trip-30'], person)).total, 0);
  assert.equal((await atlas.search('Beach', 0, false, trail, person)).total, 0);
  assert.equal(
    (await atlas.search('Beach', 0, false, trail, album)).start,
    432,
  );
  for (const id of earlier) await db.setCruxTrashed(id, false);
  await db.updateCrux(target, { title: 'Beach renamed' });
  const replacement = await add(album, 'Beach 437');
  atlas = await atlasPages(db, scope, shell);
  assert.equal((await atlas.branch(album, 0, trail)).window.ids[14], target);
  assert.equal(
    (await atlas.search('Beach', 0, false, trail)).items[14].id,
    target,
  );
  const { filesPage } = require('./files-page.cjs');
  const files = filesPage(db, scope, shell, {}, null, atlas);
  const shelf = await files({ id: album, start: 0, anchors: trail });
  assert.equal(shelf.shelf.start, 384);
  assert.equal(shelf.shelf.ids[62], target);
  const sorted = await files({
    id: album,
    query: 'Beach',
    sort: true,
    start: 0,
    anchors: trail,
  });
  assert.ok(sorted.shelf.ids.includes(target));
  // An anchor a few places earlier crosses the 24-row boundary.
  assert.equal(
    (await atlas.branch(album, 408, [photos[428]])).window.start,
    432,
  );
  assert.equal(
    (await atlas.search('Beach', 408, false, [photos[428]])).start,
    432,
  );
  assert.equal(
    (await atlas.search('Beach 437', 432, false, trail)).items[0].id,
    replacement,
  );
  assert.ok((await atlas.branch(conversation)).window.ids.includes(target));
  assert.ok(
    !(await atlas.branch(conversation)).window.ids.includes(replacement),
  );
  await db.setCruxTrashed(target, true);
  atlas = await atlasPages(db, scope, shell);
  assert.equal(
    (await atlas.branch(album, 0, trail)).window.ids[14],
    photos[437],
  );
  assert.equal(
    (await atlas.search('Beach', 0, false, trail)).items[14].id,
    photos[437],
  );
  assert.ok(!(await atlas.branch(conversation)).window.ids.includes(target));
  assert.ok(
    !(await atlas.branch(conversation)).window.ids.includes(replacement),
  );
  await db.setCruxTrashed(photos[437], true);
  atlas = await atlasPages(db, scope, shell);
  assert.equal(
    (await atlas.branch(album, 0, trail)).window.ids[13],
    photos[435],
  );
  assert.equal(
    (await atlas.search('Beach', 0, false, trail)).items[13].id,
    photos[435],
  );
  assert.equal(
    (await atlas.branch(album, 24, [target, photos[437]])).window.start,
    24,
  );
  assert.equal(
    (await atlas.branch(shell.filesRoot, 0, trail)).window.ids.includes(target),
    false,
  );
  assert.equal((await atlas.search('Beach renamed', 0, false, trail)).total, 0);
  // A previously known ID cannot grant another author access.
  const denied = await atlasPages(
    db,
    { ...scope, authorId: randomUUID() },
    shell,
  );
  assert.equal((await denied.search('Beach', 432, false, trail)).total, 0);
  assert.equal((await denied.branch(album, 432, trail)).window.focus, root);
  assert.equal(await denied.visible(photos[435]), false);
  assert.equal(await denied.visible(conversation), false);
  assert.equal((await denied.tagIndex(0, ['#trip-30'])).total, 0);
});

test('Atlas memory windows resolve only matching anchors, including tags and links', () => {
  const { indexMap } = require('./map-window.cjs');
  const nodes = [
    { id: 'root', title: 'Home' },
    { id: 'folder', title: 'Trip', parentId: 'root' },
  ];
  for (let i = 0; i < 210; i++)
    nodes.push({
      id: 'p' + i,
      parentId: 'folder',
      title: 'Picture ' + i,
      tags: ['all', 'tag-' + String(i).padStart(3, '0')],
    });
  nodes.push({ id: 'friend', parentId: 'root', title: 'Friend' });
  const atlas = indexMap({
    nodes,
    edges: [{ src: 'folder', dst: 'friend', type: 'graft' }],
  });
  assert.equal(atlas.branch('folder', 0, ['friend']).window.start, 192);
  assert.equal(
    atlas.search('Picture', 0, false, ['friend', 'p189']).start,
    168,
  );
  assert.equal(atlas.search('#all', 0, true, ['p189']).base, 144);
  assert.equal(atlas.tagIndex(0, ['#tag-189']).start, 168);
  assert.equal(
    atlas.search('Picture', 0, false, ['bad', 'bad', 'bad', 'p189']).start,
    0,
  );
  assert.equal(atlas.branch('folder', 24, 'p189').window.start, 24);
});

test('Atlas navigation skips original bytes and large previews avoid whole-file reads', async (t) => {
  const base = temp(t);
  const dir = join(base, 'profile');
  const source = join(base, 'originals');
  fs.mkdirSync(dir);
  fs.mkdirSync(source);
  const sizes = [64, 128 * 1024, 128 * 1024 + 1];
  for (const size of sizes)
    fs.writeFileSync(join(source, size + '.txt'), Buffer.alloc(size, 65));
  let owner = await openFiles(api, dir, undefined, undefined, false);
  try {
    let state = await owner.request({ op: 'read', windowed: true });
    const id = state.rows[0].id;
    for (const op of ['inspect', 'migrate']) {
      state = await owner.request({
        op,
        id,
        windowed: true,
        revision: state.revision,
        value: { folder: true, urls: [url(source)] },
      });
      assert.ifError(state.error);
    }
  } finally {
    await owner.close();
  }

  const open = t.mock.method(require(api).LocalGraphRuntime, 'open');
  owner = await openFiles(api, dir, undefined, undefined, false);
  try {
    const db = await open.mock.calls[0].result;
    const reads = t.mock.method(db, 'readFileContent');
    const navigate = async (params) =>
      (await owner.navigate({ v: 1, id: 1, windowed: true, ...params })).result;
    const home = await navigate({ op: 'map' });
    const ids = sizes.map(
      (size) => home.nodes.find((n) => n.title === size + '.txt').id,
    );
    for (const focus of ids) await navigate({ op: 'map', focus });
    assert.equal(reads.mock.callCount(), 0);
    for (const [i, cruxId] of ids.entries()) {
      reads.mock.resetCalls();
      const { detail } = await navigate({
        op: 'atlasPreview',
        cruxId,
        revision: home.revision,
      });
      assert.equal(detail.size, sizes[i]);
      assert.equal(reads.mock.callCount(), i === 2 ? 0 : 1);
      assert.equal(detail.text?.length, [64, 4096, 4096][i]);
    }
  } finally {
    await owner.close();
  }
});

test('Atlas verifies bounded text prefixes and refuses stale heads and lost ancestor access', async (t) => {
  const base = temp(t),
    dir = join(base, 'profile'),
    source = join(base, 'Example');
  fs.mkdirSync(dir);
  fs.mkdirSync(source);
  const prefix = 16 * 1024;
  const code = Buffer.alloc(2 * 1024 * 1024 + 9, 65);
  code.write('<b>literal code</b>\n');
  code.write('🌱', 4095);
  code.write('🌱', prefix - 2);
  code.write('HIDDEN TAIL', code.length - 20);
  const binary = Buffer.from(code);
  binary[9000] = 0;
  const invalid = Buffer.from(code);
  invalid[80] = 255;
  const samples = {
    'Example.ts': code,
    'Video.mp4': code,
    'Binary.txt': binary,
    'Invalid.md': invalid,
  };
  for (const [name, bytes] of Object.entries(samples))
    fs.writeFileSync(join(source, name), bytes);
  const owner = await openFiles(api, dir, undefined, undefined, false);
  try {
    let state = await owner.request({ op: 'read', windowed: true });
    for (const op of ['inspect', 'migrate']) {
      state = await owner.request({
        op,
        windowed: true,
        id: state.rows[0].id,
        revision: state.revision,
        value: { folder: true, urls: [url(source)] },
      });
      assert.ifError(state.error);
    }
  } finally {
    await owner.close();
  }
  const opened = t.mock.method(require(api).LocalGraphRuntime, 'open');
  const home = await openFiles(api, dir, undefined, undefined, false);
  t.after(() => home.close());
  const db = await opened.mock.calls[0].result;
  const navigate = async (params) =>
    (await home.navigate({ v: 1, id: 1, windowed: true, ...params })).result;
  const full = t.mock.method(db, 'readFileContent');
  const map = await navigate({ op: 'map' });
  const node = (name) => map.nodes.find((n) => n.title === name).id;
  const inspect = (name, revision = map.revision) =>
    navigate({ op: 'atlasPreview', cruxId: node(name), revision });
  const key = require('node:crypto')
    .createHash('sha256')
    .update(code)
    .digest('hex');
  const path = join(dir, 'objects', key);
  const nativeOpen = fs.promises.open;
  let requested = 0,
    fault;
  t.mock.method(fs.promises, 'open', async (file, ...args) => {
    const fd = await nativeOpen(file, ...args);
    if (file === path) {
      const read = fd.read.bind(fd);
      fd.read = async (buffer, offset, length, position) => {
        requested += length;
        if (fault) await fault();
        return read(buffer, offset, length, position);
      };
    }
    return fd;
  });
  assert.equal((await inspect('Example.ts', 'old')).status, 'unavailable');
  assert.equal(requested, 0);
  const { detail } = await inspect('Example.ts');
  assert.equal(detail.text, code.subarray(0, 4095).toString());
  assert.equal(detail.truncated, true);
  assert.equal(detail.size, code.length);
  assert.equal(requested, prefix);
  assert.doesNotMatch(
    JSON.stringify(detail),
    /HIDDEN TAIL|fingerprint|sha256|source|\.db/,
  );
  for (const name of ['Binary.txt', 'Invalid.md', 'Video.mp4']) {
    const { detail: skipped } = await inspect(name);
    assert.equal(skipped.text, undefined);
    assert.equal(skipped.size, code.length);
    assert.equal(skipped.unreadable, undefined);
  }
  assert.equal(requested, prefix);
  fault = () => {
    throw Error('interrupted');
  };
  const failed = await inspect('Example.ts');
  assert.equal(failed.detail.unreadable, true);
  assert.equal(failed.detail.text, undefined);
  fault = null;
  const fd = fs.openSync(path, 'r+');
  try {
    fs.writeSync(fd, Buffer.from('x'), 0, 1, 0);
  } finally {
    fs.closeSync(fd);
  }
  const changed = await inspect('Example.ts');
  assert.equal(changed.detail.unreadable, true);
  assert.equal(changed.detail.text, undefined);
  fs.writeFileSync(path, code);
  const head = db.fileContentHead.bind(db);
  let swapped = false;
  const heads = t.mock.method(db, 'fileContentHead', async (id) => {
    const current = await head(id);
    return swapped ? { ...current, revision: current.revision + 1 } : current;
  });
  fault = () => {
    swapped = true;
  };
  assert.equal((await inspect('Example.ts')).status, 'unavailable');
  heads.mock.restore();
  fault = async () =>
    db.run(
      "UPDATE dimensions SET deleted=CURRENT_TIMESTAMP WHERE target_id=? AND kind='membership'",
      [node('Example')],
    );
  assert.equal((await inspect('Example.ts')).status, 'unavailable');
  const after = requested;
  assert.equal((await inspect('Example.ts')).status, 'unavailable');
  assert.equal(requested, after);
  assert.equal(full.mock.callCount(), 0);
});

test('SQLite Atlas and Files pages agree on placement, literal search, Grafts and hidden ancestors', async (t) => {
  const dir = temp(t);
  const { randomUUID } = require('node:crypto');
  const { atlasPages } = require('./atlas-pages.cjs');
  const { filesPage } = require('./files-page.cjs');
  const { installHome } = require('./home-graph.cjs');
  const db = await require(api).LocalGraphRuntime.create(join(dir, 'test.db'));
  t.after(() => db.close());
  const root = (await db.enterLocalGarden()).id;
  const settings = Object.fromEntries(
    (await db.listSettings()).map((r) => [r.key, r.value]),
  );
  const scope = {
    homeId: settings['cruxgarden:local:homeId'],
    authorId: settings['cruxgarden:local:authorId'],
  };
  const shell = await installHome(db, scope, root, settings);
  async function add(parent, title, kind = 'page') {
    const id = randomUUID();
    await db.createCrux({
      ...scope,
      id,
      slug: id,
      gardenId: parent,
      kind,
      title,
    });
    return id;
  }
  const album = await add(shell.filesRoot, 'Photos', 'garden');
  const other = await add(shell.filesRoot, 'Other', 'garden');
  const hidden = await add(other, 'Hidden specimen');
  const expected = [];
  for (let i = 0; i < 201; i++)
    expected.push(await add(album, 'Specimen "_%" ' + i));
  await db.createDimension({
    sourceId: album,
    targetId: other,
    homeId: scope.homeId,
    type: 'graft',
  });
  await db.mergeCruxMeta(expected[0], { tags: ['field-notes', 'ideas'] });
  await db.mergeCruxMeta(hidden, { tags: ['field-notes', 'private'] });
  const first = await atlasPages(db, scope, shell);
  assert.equal((await first.search('#FIELD-NOTES', 0)).total, 2);
  assert.equal((await first.tagIndex(0)).total, 3);
  const branch = await first.branch(album, 192);
  assert.equal(branch.window.total, 202);
  assert.deepEqual(branch.window.ids, [...expected.slice(192), other]);
  assert.deepEqual(
    (await first.branch(album, 0, [other])).window.ids,
    branch.window.ids,
  );
  // Skip a visible identity outside this branch and fall back to a real child.
  assert.equal(
    (await first.branch(album, 0, [hidden, expected[100]])).window.start,
    96,
  );
  assert.deepEqual((await first.branch(album, 201)).window.ids, [other]);
  assert.deepEqual(
    (await first.detail(album)).items.map((r) => r.title),
    expected.slice(0, 5).map((_, i) => 'Specimen "_%" ' + i),
  );
  assert.equal(
    branch.nodes.reduce((n, r) => n + 1 + r.folded, 0),
    first.count,
  );
  assert.equal((await first.search('SPECIMEN', 0)).total, 202);
  assert.equal((await first.search('"_%"', 0)).total, 201);
  assert.equal((await first.search('_%', 0)).total, 201);
  await db.setCruxTrashed(other, true);
  const atlas = await atlasPages(db, scope, shell);
  assert.equal(await atlas.visible(hidden), false);
  assert.equal((await atlas.search('hidden', 0)).total, 0);
  assert.equal((await atlas.search('Specimen', 192)).items.length, 9);
  assert.equal((await atlas.branch(hidden)).window.focus, root);
  assert.equal((await atlas.branch(album)).window.total, 201);
  assert.deepEqual((await atlas.tagIndex(0)).items, [
    { label: 'field-notes', uses: 1 },
    { label: 'ideas', uses: 1 },
  ]);
  assert.equal((await atlas.search('#private', 0)).total, 0);
  const list = filesPage(db, scope, shell, {}, null, atlas);
  const tagged = await list({ query: '#FIELD-NOTES' });
  assert.deepEqual(tagged.shelf.ids, [expected[0]]);
  assert.deepEqual(tagged.rows.at(-1).tags, ['field-notes', 'ideas']);
  assert.deepEqual((await list({ query: '#ideas', sort: true })).shelf.ids, [
    expected[0],
  ]);
  assert.equal((await list({ query: '#', sort: true })).shelf.total, 1);
  const entries = [];
  for (let start = 0; start < 201; start += 96) {
    const res = await list({ id: album, start });
    assert.ok(res.rows.length <= 98);
    assert.equal(res.shelf.total, 201);
    entries.push(...res.shelf.ids);
  }
  assert.deepEqual(entries, expected);
  assert.deepEqual((await list({ trash: true })).shelf.ids, [other]);
  assert.equal((await list({ id: hidden })).focus, shell.filesRoot);
  assert.equal((await list({ query: 'hidden' })).shelf.total, 0);
  assert.equal((await list({ query: 'specimen' })).shelf.total, 201);
  assert.equal(
    (await list({ query: 'specimen', start: 192 })).shelf.ids.length,
    9,
  );
  // Fill more than a graph window, with a match behind a trashed parent.
  for (const id of expected)
    await db.mergeCruxMeta(id, { tags: ['field-notes'] });
  const taggedAtlas = await atlasPages(db, scope, shell);
  await checkTagWindows(taggedAtlas, expected);

  // Even a second membership under a hidden folder must fail the bulk
  // identity check before an ambiguous graph is traversed or indexed.
  await db.run(
    `INSERT INTO dimensions(id,source_id,target_id,type,kind,author_id,home_id,meta,created,updated)
     SELECT ?,?,target_id,type,kind,author_id,home_id,meta,created,updated
     FROM dimensions WHERE source_id=? AND target_id=? AND type='garden'`,
    [randomUUID(), other, album, expected[0]],
  );
  await assert.rejects(
    atlasPages(db, scope, shell),
    /UNIQUE constraint failed: atlas_nodes.id/,
  );
});

async function checkTagWindows(atlas, expected) {
  const first = await atlas.search('#FIELD-NOTES', 24, true);
  const last = await atlas.search('#field-notes', 192, true);
  assert.equal(first.total, expected.length);
  assert.equal(first.start, 24);
  assert.equal(first.base, 0);
  assert.equal(first.items.length, 144);
  assert.equal(last.base, 144);
  assert.equal(last.start, 192);
  assert.deepEqual(
    [...first.items, ...last.items].map((x) => x.id),
    expected,
  );
  assert.equal((await atlas.search('#field-notes', 0)).items.length, 24);
  assert.equal((await atlas.search('specimen', 0, true)).items.length, 24);
  assert.equal((await atlas.search('#missing', 0, true)).total, 0);
}
test('tag graphs use the same bounded windows in the in-memory index', async () => {
  const { indexMap } = require('./map-window.cjs');
  const children = Array.from({ length: 201 }, (_, i) => ({
    id: 'file-' + i,
    parentId: 'root',
    title: 'Specimen ' + i,
    tags: ['field-notes'],
  }));
  const atlas = indexMap({
    nodes: [{ id: 'root', title: 'Library' }, ...children],
    edges: [],
  });
  await checkTagWindows(
    atlas,
    children.map((x) => x.id),
  );
});

test('Crux tags follow identity across edits, undo and restart without replacing file metadata', async (t) => {
  const { send, get, restart } = await setup(t);
  const before = get(7);
  await send('syncTags', 7, {
    labels: ['#Ecology', 'ecology', 'reading-list'],
  });
  assert.deepEqual(get(7).tags, ['ecology', 'reading-list']);
  await send('undo');
  assert.deepEqual(get(7).tags, []);
  await send('redo');
  await send('syncTags', 7, { labels: ['bad tag'] }, true);
  await send('syncTags', 7, { labels: ['x'.repeat(51)] }, true);
  await send('syncTags', 0, { labels: ['system'] }, true);
  await send('grow', 2);
  await send('move', 7, 2);
  await send('rename', 7, { title: 'New title' });
  await restart();
  assert.equal(get(7).id, before.id);
  assert.equal(get(7).file, before.file);
  assert.equal(get(7).description, before.description);
  assert.deepEqual(get(7).tags, ['ecology', 'reading-list']);
  await send('syncTags', 7, { labels: [] });
  assert.deepEqual(get(7).tags, []);
});
test('Atlas indexes shared tags across parents and pages the tag directory', () => {
  const { indexMap } = require('./map-window.cjs');
  const nodes = [
    { id: 'root', title: 'Home' },
    ...Array.from({ length: 30 }, (_, i) => ({
      id: 'item' + i,
      title: 'Item',
      parentId: 'root',
      tags: ['shared', 'topic-' + i],
    })),
  ];
  const atlas = indexMap({ nodes, edges: [] });
  assert.equal(atlas.tagIndex(24).items.length, 7);
  assert.deepEqual(atlas.tagIndex(0).items[0], { label: 'shared', uses: 30 });
  assert.equal(atlas.search('#SHARED', 24).items.length, 6);
  assert.equal(atlas.search('#share', 0).total, 0);
});

test('the ordinary owner pages edits, folder destinations and content filters beyond 10,000 items', async (t) => {
  const { randomUUID } = require('node:crypto');
  const base = temp(t),
    dir = join(base, 'profile');
  fs.mkdirSync(dir);
  let ordered;
  const building = [];
  const open = (service) =>
    openFiles(
      api,
      dir,
      undefined,
      undefined,
      false,
      service,
      undefined,
      undefined,
      undefined,
      undefined,
      (active) => building.push(active),
    );
  let owner = await open();
  const root = (await owner.request({ op: 'read' })).rows[0].id;
  await owner.close();
  // Fixture only: use the same pinned schema as atlas-scale.cjs. All subsequent
  // creates, imports, reads and mutations use the regular owner and real bytes.
  const db = await require(api).LocalGraphRuntime.open(join(dir, 'files.db'));
  try {
    const now = new Date().toISOString();
    const rows = Array.from({ length: 10030 }, (_, i) => [
      randomUUID(),
      randomUUID(),
      i === 1986 ? 'Winter' : 'Item ' + i,
      i < 30 ? 'garden' : 'page',
    ]);
    // The first range contains two members and then tombstones. Retain
    // both members when widening the prefix before and after indexing.
    rows[0][0] = '00000000-1111-4333-8444-123456789000';
    rows[1][0] = '00000000-1111-4333-8444-123456789001';
    ordered = rows.map((row) => row[0]).sort();
    const denied = Array.from({ length: 130 }, (_, i) => [
      '00000000-1122-4333-8444-' + String(i).padStart(12, '0'),
      randomUUID(),
      'Deleted',
      'page',
    ]);
    rows.push(...denied);
    await db.run(
      `INSERT INTO cruxes(id,slug,title,kind,author_id,home_id,meta,created,updated)
      SELECT j.value->>0,j.value->>0,j.value->>2,j.value->>3,c.author_id,c.home_id,'{}',?,?
      FROM json_each(?) j CROSS JOIN cruxes c ON c.id=?`,
      [now, now, rows, root],
    );
    await db.run(
      `INSERT INTO dimensions(id,source_id,target_id,type,kind,author_id,home_id,created,updated)
      SELECT j.value->>1,c.id,j.value->>0,'garden','membership',c.author_id,c.home_id,?,?
      FROM json_each(?) j CROSS JOIN cruxes c ON c.id=?`,
      [now, now, rows, root],
    );
    await db.run(
      'UPDATE cruxes SET deleted=? WHERE id IN (SELECT value->>0 FROM json_each(?))',
      [now, denied],
    );
  } finally {
    await db.close();
  }
  owner = await open(async () => {});
  t.after(() => owner.close());
  let state;
  const send = async (
    op = 'read',
    id = root,
    value,
    shelf = {},
    extra = {},
  ) => {
    const reply = await owner.request({
      op,
      id,
      value,
      shelf,
      revision: state?.revision,
      windowed: true,
      ...extra,
    });
    assert.ifError(reply.error);
    assert.ok(reply.shelf && reply.rows.length < 150);
    state = reply;
    return reply.commandFocus;
  };
  const map = async (params) =>
    (
      await owner.navigate({
        op: 'map',
        id: 1,
        v: 1,
        windowed: true,
        ...params,
      })
    ).result;
  const find = async (query) => {
    let hits;
    for (let i = 0; i < 100; i++) {
      hits = (await map({ query })).hits;
      if (!hits.progress) return hits.items.map((r) => r.id);
    }
    assert.fail('search did not finish');
  };
  const routes = async () => {
    const { ids } = await owner.navigate({ op: 'hello', v: 1, id: 1 });
    const open = async (gardenId, after) =>
      (await owner.navigate({ op: 'open', v: 1, id: 2, gardenId, after }))
        .result;
    const home = await open(ids.home);
    const apps = await open(ids.apps);
    const expected = (await owner.navigate({ op: 'hello', v: 1, id: 3 }))
      .apps.map((app) => app.id).sort();
    let page = apps;
    for (let offset = 0; offset < expected.length; offset += 4) {
      const slice = expected.slice(offset, offset + 4);
      assert.deepEqual(page.items.map((item) => item.id), slice);
      assert.equal(page.next, expected.length > offset + 4 ? slice.at(-1) : null);
      if (page.next) page = await open(ids.apps, page.next);
    }
    const library = await open(ids.library);
    assert.equal(home.items.length, 4);
    assert.equal(library.items.length, 4);
    assert.ok(library.next);
    const second = await open(ids.library, library.next);
    const tail = await open(ids.library, ordered.at(-4));
    assert.deepEqual(
      [...library.items, ...second.items].map((row) => row.id),
      ordered.slice(0, 8),
    );
    assert.deepEqual(
      tail.items.map((row) => row.id),
      ordered.slice(-3),
    );
    assert.equal(tail.next, null);
    return [home, apps, library, second, tail];
  };
  const coldRoutes = await routes();
  assert.deepEqual(building, []);
  await map({ focus: root });
  assert.deepEqual(building, [true, false]);
  assert.deepEqual(await routes(), coldRoutes);
  // A new title can show a complete first page before the owner has
  // built all title trigrams. There is no invented count or false empty.
  const first = (await map({ query: 'Item', firstRows: true, offset: 0 })).hits;
  assert.deepEqual(first.matchFields, ['title']);
  assert.equal(first.counting, true);
  assert.equal(first.total, undefined);
  assert.equal(first.items.length, 24);
  assert.equal(first.items[0].title, 'Item 0');
  assert.equal(first.items[23].title, 'Item 23');
  // The second pane has no early match and must keep indexing. The
  // exact answer must not get cached as zero from this incomplete slice.
  const lastQuery = { query: 'Item 9999', firstRows: true, secondPane: true };
  const waiting = (await map(lastQuery)).hits;
  assert.ok(waiting.progress.done < waiting.progress.total);
  assert.deepEqual(waiting.items, []);
  const { revision: countRevision } = await map({ focus: root });
  const totalFor = (query, secondPane = false, revision = countRevision) =>
    map({ query, countOnly: true, secondPane, revision });
  const staleCount = await totalFor('Item', false, 'different revision');
  assert.equal(staleCount.status, 'unavailable');
  const piece = (await totalFor('Item')).hits;
  assert.ok(
    piece.progress.done > 0 && piece.progress.done < piece.progress.total,
  );
  assert.equal(piece.total, undefined);
  assert.equal(piece.items, undefined);
  // An unrelated navigation must finish without draining the pending count.
  assert.deepEqual(await routes(), coldRoutes);
  assert.equal((await totalFor('Winter', true)).hits.total, 1);
  const turn = async (offset, secondPane = false, query = 'Item') =>
    (await map({ query, firstRows: true, offset, secondPane })).hits;
  // Reverse a pending page without losing the other pane's position.
  // Do not count the entire match set to move the rail.
  const page2 = await turn(24);
  assert.equal(page2.counting, true);
  assert.equal(page2.total, undefined);
  assert.equal(page2.start, 24);
  assert.equal(page2.items[0].title, 'Item 24');
  assert.equal(page2.items[23].title, 'Item 47');
  assert.equal(page2.items[0].seq, undefined);
  const other = await turn(0, true, 'Ite');
  assert.equal(other.counting, true);
  const page3 = await turn(48);
  assert.equal(page3.items[0].title, 'Item 48');
  assert.equal(page3.counting, true);
  assert.deepEqual(await turn(24), page2);
  assert.equal((await turn(24, true, 'Ite')).counting, true);
  assert.deepEqual(await turn(0), first);
  assert.equal((await turn(0, true, 'Winter')).total, 1);
  // A canceled search must not use an earlier query's page cursor.
  assert.equal((await turn(48, true, 'Ite')).total, 10029);
  const almost = await turn(0, true, 'Item 100');
  assert.equal(almost.counting, true);
  const partial = await turn(24, true, 'Item 100');
  assert.equal(partial.start, 24);
  assert.equal(partial.total, 41);
  assert.equal(partial.items.length, 17);
  assert.equal(partial.items.at(-1).title, 'Item 10029');
  assert.equal((await turn(0, true, 'Item 10')).counting, true);
  assert.equal((await turn(-24, true, 'Item 10')).start, 0);
  const complete = (await totalFor('Item')).hits;
  assert.equal(complete.total, 10029);
  assert.equal(complete.matchFields, undefined);
  assert.equal(complete.items, undefined);
  assert.equal(
    (
      await map({
        query: 'type:csv',
        countOnly: true,
        revision: countRevision,
        within: root,
      })
    ).status,
    'unavailable',
  );
  const exact = (await map({ query: 'Item' })).hits;
  assert.equal((await map(lastQuery)).hits.total, 1);
  assert.equal(exact.total, 10029);
  assert.deepEqual(exact.items, first.items);
  assert.equal(
    (await map({ query: 'Item', firstRows: true })).hits.total,
    exact.total,
  );
  const after = (await map({ query: 'tem', firstRows: true, offset: 24 })).hits;
  assert.equal(after.start, 24);
  assert.equal(after.total, exact.total);
  const anchored = (
    await map({
      query: 'Item ',
      firstRows: true,
      anchors: [after.items[2].id],
    })
  ).hits;
  assert.equal(anchored.start, 24);
  assert.equal(anchored.items[2].id, after.items[2].id);
  const sparse = (await map({ query: 'Winter', firstRows: true })).hits;
  assert.equal(sparse.total, 1);
  assert.equal(sparse.items[0].title, 'Winter');
  assert.equal(
    (await map({ query: 'Missing', firstRows: true })).hits.total,
    0,
  );
  await owner.close();
  owner = await open();
  await send();
  assert.deepEqual(building, [true, false]);
  assert.equal(state.shelf.total, 10030);
  const layout = await owner.request({
    op: 'layout',
    id: root,
    value: 'List',
    layoutOnly: true,
    revision: state.revision,
    windowed: true,
    shelf: { id: root, start: 96 },
  });
  assert.ifError(layout.error);
  assert.equal(layout.layoutOnly, true);
  assert.equal(layout.rows, undefined);
  assert.equal(layout.shelf, undefined);
  assert.equal(layout.focus, root);
  assert.equal(layout.layout, 'List');
  const staleLayout = await owner.request({
    op: 'layout',
    id: root,
    value: 'Gallery',
    layoutOnly: true,
    revision: state.revision,
    windowed: true,
  });
  assert.ok(staleLayout.error);
  assert.equal(staleLayout.layoutOnly, undefined);
  state = staleLayout;
  await send('read', root, null, { id: root, start: 96 });
  assert.equal(state.shelf.start, 96);
  assert.equal(state.rows[0].layout, 'List');
  const folders = async (start) =>
    (
      await owner.request({
        op: 'folders',
        id: root,
        windowed: true,
        revision: state.revision,
        start,
        exclude: [],
      })
    ).directory;
  const a = (await folders(0)).items[0].id,
    b = (await folders(24)).items[0].id;
  assert.notEqual(a, b);
  const note = await send('create', a, {
    garden: false,
    title: 'Red wood',
    description: 'Amber needle',
  });
  assert.deepEqual(await find('text:amber needle'), [note]);
  await send('syncTags', note, { labels: ['cedar', 'green'] });
  assert.deepEqual(await find('type:note #cedar #green text:needle'), [note]);
  await send('edit', note, 'Spring bud');
  assert.deepEqual(await find('text:amber needle'), []);
  await send('rename', note, { title: 'Old trees' });
  assert.deepEqual(await find('Red wood'), []);
  assert.deepEqual(await find('old trees'), [note]);
  await send('read', root, null, { query: '#green type:note text:spring' });
  assert.deepEqual(state.shelf.ids, [note]);
  // A history target from a different Home must never re-run its private
  // query, position or selection against this Home's default location.
  await send();
  const firstPage = state.shelf.ids;
  await send('read', root, null, {
    id: require('node:crypto').randomUUID(),
    query: '#green type:note text:spring',
    anchors: [note],
    start: 96,
  });
  assert.equal(state.focus, root);
  assert.equal(state.shelf.start, 0);
  assert.deepEqual(state.shelf.ids, firstPage);
  assert.equal(state.shelf.unavailable, true);
  assert.equal((await map({ focus: a })).window.total, 1);
  const second = await send('create', a, {
    garden: false,
    title: 'Second',
    description: 'Fern',
  });
  const group = [note, second];
  await send('batch', a, { op: 'move', ids: group, to: b });
  assert.equal((await map({ focus: a })).window.total, 0);
  assert.deepEqual((await map({ focus: b })).window.ids, group);
  const stale = state.revision;
  await send('undo');
  assert.deepEqual((await map({ focus: a })).window.ids, group);
  await send('redo');
  const rejected = await owner.request({
    op: 'trash',
    id: b,
    revision: stale,
    windowed: true,
  });
  assert.match(rejected.error, /changed/);
  state = rejected;
  await send('batch', b, { op: 'duplicate', ids: group, to: a });
  assert.equal((await find('text:spring')).length, 2);
  await send('undo');
  assert.deepEqual(await find('text:spring'), [note]);
  await send('trash', b);
  assert.deepEqual(await find('#green type:note'), []);
  assert.deepEqual(await find('text:spring'), []);
  await send('undo');
  assert.deepEqual(await find('text:spring'), [note]);
  const path = join(base, 'sample.md');
  fs.writeFileSync(path, 'Remember the orchard.');
  await send('inspect', a, { urls: [url(path)], folder: false });
  assert.equal(state.migration.count, 1);
  await send('migrate', a);
  // A literal title and the original file's local modification year are
  // distinct. The search root must be applied before paging and counts.
  const archive = join(base, 'Summer.md');
  fs.writeFileSync(archive, 'Quiet orchard.');
  const summer = new Date(1986, 6, 1, 12);
  fs.utimesSync(archive, summer, summer);
  await send('inspect', a, { urls: [url(archive)], folder: false });
  await send('migrate', a);
  const titleId = await send('create', b, {
    garden: false,
    title: '1986',
    description: 'A later note',
  });
  const summerIds = await find('Summer.md');
  assert.equal(summerIds.length, 1);
  assert.deepEqual(await find('1986'), [titleId]);
  assert.deepEqual(await find('year:1986'), summerIds);
  assert.deepEqual(await find('year:1986 type:md'), summerIds);
  assert.deepEqual(await find('year:1986 type:note'), []);
  assert.match((await map({ query: 'year:198' })).hits.hint, /YYYY/);
  const scoped = (query, within) => map({ query, within }).then((r) => r.hits);
  assert.deepEqual((await scoped('1986', b)).matchFields, ['title']);
  assert.deepEqual((await scoped('year:1986', a)).matchFields, ['modified']);
  assert.deepEqual((await scoped('#green', b)).matchFields, ['tag']);
  assert.equal((await scoped('year:198', a)).matchFields, undefined);
  const combined = await scoped(
    'Summer TYPE:md year:1986 before:1987-01-01 TEXT:orchard',
    a,
  );
  assert.deepEqual(
    combined.items.map((row) => row.id),
    summerIds,
  );
  assert.deepEqual(combined.matchFields, [
    'title',
    'modified',
    'type',
    'contents',
  ]);
  // The rest is literal content even when it looks like more filters.
  const literal = await scoped('TEXT:spring year:1986 #green', b);
  assert.equal(literal.total, 0);
  assert.deepEqual(literal.matchFields, ['contents']);
  assert.deepEqual(
    (await scoped('#green type:note text:spring', b)).matchFields,
    ['tag', 'type', 'contents'],
  );
  assert.equal((await scoped('1986', a)).total, 0);
  assert.equal((await scoped('1986', b)).total, 1);
  assert.equal((await scoped('1986', root)).total, 1);
  assert.equal((await scoped('year:1986', a)).total, 1);
  assert.equal((await scoped('year:1986', b)).total, 0);
  assert.equal((await scoped('year:1986', randomUUID())).total, 0);
  assert.equal((await scoped('1986', titleId)).total, 0);
  assert.equal((await scoped('#green', a)).total, 0);
  assert.equal((await scoped('#green', b)).total, 1);
  assert.equal((await scoped('#', a)).total, 0);
  assert.equal((await scoped('#', b)).total, 2);
  assert.equal((await scoped('text:spring', a)).total, 0);
  assert.equal((await scoped('text:spring', b)).total, 1);
  await send('trash', titleId);
  await send('trash', summerIds[0]);
  assert.deepEqual(await find('year:1986'), []);
  const items = await find(
    'type:md after:2000-01-01 before:2100-01-01 text:orchard',
  );
  assert.equal(items.length, 1);
  assert.deepEqual(await find('type:pdf text:orchard'), []);
  await owner.close();
  const reopen = t.mock.method(require(api).LocalGraphRuntime, 'open');
  owner = await open(async () => {});
  const connection = await reopen.mock.calls[0].result;
  await send();
  assert.deepEqual(await find('text:orchard'), items);
  assert.deepEqual(await find('type:note #cedar text:spring'), [note]);
  assert.deepEqual((await map({ focus: b })).window.ids, group);
  const route = async (op, args) =>
    (
      await owner.navigate({
        id: 2,
        v: 1,
        op,
        revision: state.revision,
        ...args,
      })
    ).result;
  const created = await route('create', {
    gardenId: root,
    title: 'New canopy',
  });
  assert.ok(created.id);
  ordered.push(created.id);
  ordered.sort();
  await send();
  assert.deepEqual(await find('new canopy'), [created.id]);
  const { snapshotId } = await route('mark', {
    cruxId: note,
    title: 'First bud',
  });
  assert.ok(snapshotId);
  // Fail on the worker connection after it drops the previous projection.
  // The next Note save still needs to update Cruxes on the original owner.
  await connection.run(`CREATE TRIGGER interrupt_atlas BEFORE INSERT ON home_atlas_cache
    WHEN NEW.id=2 BEGIN SELECT RAISE(ABORT,'interrupted replacement'); END`);
  await assert.rejects(map({ focus: root }), /interrupted replacement/);
  await connection.run('DROP TRIGGER interrupt_atlas');
  await send('edit', note, 'Summer leaf');
  const version = await route('version', { cruxId: note, snapshotId });
  assert.equal(version.text, 'Spring bud');
  assert.equal(version.current, 'Summer leaf');
  assert.equal(
    (await route('restoreVersion', { cruxId: note, snapshotId })).id,
    note,
  );
  await send();
  assert.deepEqual(await find('type:note text:spring bud'), [note]);
  await send('undo');
  assert.deepEqual(await find('type:note text:summer leaf'), [note]);

  // Reopen after an out-of-band change invalidates a previously usable
  // index. Put sentinel names first by ID so any leak reaches the UI.
  await owner.close();
  const changed = await require(api).LocalGraphRuntime.open(
    join(dir, 'files.db'),
  );
  const deny = ['trashed', 'other owner', 'other home', 'ambiguous'];
  try {
    for (const [n, title] of deny.entries()) {
      const id = '00000000-0000-4000-8000-00000000000' + n;
      await changed.run(
        `INSERT INTO cruxes(id,slug,title,kind,author_id,home_id,created,updated,deleted)
         SELECT ?,?,?,'page',coalesce(?,author_id),coalesce(?,home_id),created,updated,?
         FROM cruxes WHERE id=?`,
        [
          id,
          id,
          title,
          n === 1 ? randomUUID() : null,
          n === 2 ? randomUUID() : null,
          n === 0 ? new Date().toISOString() : null,
          root,
        ],
      );
      for (const parent of n === 3 ? [root, note] : [root])
        await changed.run(
          `INSERT INTO dimensions(id,source_id,target_id,type,kind,home_id,created,updated)
           SELECT ?,?,?,'garden','membership',home_id,created,updated FROM cruxes WHERE id=?`,
          [randomUUID(), parent, id, root],
        );
    }
  } finally {
    await changed.close();
  }
  building.length = 0;
  owner = await open();
  const deniedRoutes = await routes();
  assert.ok(deniedRoutes[2].items.every((row) => !deny.includes(row.title)));
  assert.deepEqual(building, []);
  await assert.rejects(map({ focus: root }), /UNIQUE constraint/);
  assert.deepEqual(building, [true, false]);
  assert.deepEqual(await routes(), deniedRoutes);
});

test('a hard stop between inventory pages resumes the ordinary folder import exactly once', async (t) => {
  const dir = temp(t),
    source = temp(t);
  for (let i = 0; i < 520; i++)
    fs.writeFileSync(
      join(source, String(i).padStart(3, '0') + '.txt'),
      'seed ' + i,
    );
  async function interruptedPage() {
    const [, runtime, code, folder, path] = process.argv;
    const owner = await require(code).openFiles(
      runtime,
      folder,
      undefined,
      undefined,
      false,
    );
    const { LocalGraphRuntime } = require(runtime);
    const state = await owner.request({ op: 'read', windowed: true });
    const id = state.rows[0].id;
    const plan = await owner.request({
      op: 'inspect',
      windowed: true,
      id,
      revision: state.revision,
      value: {
        folder: true,
        urls: [require('node:url').pathToFileURL(path).href],
      },
    });
    if (plan.error) throw Error(plan.error);
    const original = LocalGraphRuntime.prototype.createCrux;
    let count = 0;
    LocalGraphRuntime.prototype.createCrux = async function (...args) {
      const result = await original.apply(this, args);
      if (++count === 257) process.kill(process.pid, 'SIGKILL');
      return result;
    };
    await owner.request({
      op: 'migrate',
      id,
      revision: plan.revision,
      windowed: true,
    });
    throw Error('Expected an interruption');
  }
  const child = require('node:child_process').spawnSync(
    process.execPath,
    [
      '-e',
      '(' +
        interruptedPage.toString() +
        ')().catch(e=>{console.error(e);process.exit(1)})',
      api,
      require.resolve('./file-owner.cjs'),
      dir,
      source,
    ],
    { timeout: 60000, encoding: 'utf8' },
  );
  assert.ifError(child.error);
  assert.ok(
    child.signal === 'SIGKILL' ||
      (process.platform === 'win32' && child.status === 1),
    child.stderr,
  );
  const owner = await openFiles(api, dir, undefined, undefined, false);
  t.after(() => owner.close());
  const state = await owner.request({ op: 'read', windowed: true });
  assert.equal(state.migration.completed, 256);
  const done = await owner.request({
    op: 'migrate',
    windowed: true,
    id: state.rows[0].id,
    revision: state.revision,
  });
  assert.ifError(done.error);
  assert.equal(done.migration, null);
  const imported = done.rows.filter((r) => r.file === 'original');
  assert.equal(new Set(imported.map((item) => item.title)).size, 520);
  assert.equal(imported.length, 520);
  assert.equal(fs.readdirSync(source).length, 520);
  assert.deepEqual(fs.readdirSync(join(dir, 'staging')), []);
});

test('large originals stream through import, duplicate, verified export and tamper detection', async (t) => {
  const { dir, source, base, send, restart, get } = await setup(t);
  const file = join(source, 'interview.wav'),
    copy = join(source, 'second.wav');
  // Over the old limit with a partial final chunk.
  const length = 33 * 1024 ** 2 + 5;
  const hash = require('node:crypto').createHash('sha256');
  const fd = fs.openSync(file, 'wx');
  try {
    for (let i = 0; i < length; i += 1024 ** 2) {
      const block = Buffer.alloc(
        Math.min(1024 ** 2, length - i),
        i / 1024 ** 2,
      );
      fs.writeFileSync(fd, block);
      hash.update(block);
    }
  } finally {
    fs.closeSync(fd);
  }
  const key = hash.digest('hex');
  fs.copyFileSync(file, copy);
  await send('inspect', 1, { urls: [url(file), url(copy)], folder: false });
  await send('migrate', 1);
  await restart();
  assert.equal(get(27).size, length);
  assert.equal(get(28).size, length);
  await send('duplicate', 27, 6);
  assert.deepEqual(fs.readdirSync(join(dir, 'objects')), [key]);
  const dest = join(base, 'export.wav');
  await send('export', 29, url(dest));
  const {
    hashFile,
  } = require('../../../packages/migration-engine/src/files.ts');
  assert.equal(await hashFile(dest, () => {}), key);
  const bad = fs.openSync(join(dir, 'objects', key), 'r+');
  fs.writeSync(bad, Buffer.from([99]), 0, 1, length - 1);
  fs.closeSync(bad);
  await send('export', 28, url(join(base, 'bad')), true);
  assert.equal(fs.existsSync(join(base, 'bad')), false);
  await send('duplicate', 28, 6, true);
  assert.equal(get(30), undefined);
});
test('packed object boundary and old loose bytes survive upgrade, missing pack fails closed', async (t) => {
  const { blobStore, packLimit } = require('./object-store.cjs');
  const dir = temp(t);
  fs.mkdirSync(join(dir, 'objects'));
  fs.writeFileSync(join(dir, 'files.version'), '1');
  const hash = (b) =>
    require('node:crypto').createHash('sha256').update(b).digest('hex');
  const prior = Buffer.from('original v1'),
    small = Buffer.alloc(packLimit),
    large = Buffer.alloc(packLimit + 1);
  fs.writeFileSync(join(dir, 'objects', hash(prior)), prior);
  let store = blobStore(api, dir, '1');
  try {
    assert.deepEqual(await store.read(hash(prior)), prior);
    await store.write(hash(prior), prior);
    assert.equal(fs.readFileSync(join(dir, 'files.version'), 'utf8'), '1');
    for (const bytes of [small, small, large])
      await store.write(hash(bytes), bytes);
  } finally {
    store.close();
  }
  assert.equal(fs.readFileSync(join(dir, 'files.version'), 'utf8'), '2');
  assert.deepEqual(packed(dir, hash(small)), small);
  assert.equal(packed(dir, hash(large)), undefined);
  store = blobStore(api, dir, '2');
  try {
    for (const bytes of [prior, small, large])
      assert.deepEqual(await store.read(hash(bytes)), bytes);
  } finally {
    store.close();
  }
  fs.renameSync(join(dir, 'objects.db'), join(dir, 'backup'));
  assert.throws(() => blobStore(api, dir, '2'), /missing/);
});

test('review budgets duplicate media once and checks free space again before copying', async (t) => {
  const { dir, source, send, restart } = await setup(t);
  const size = 3 * 1024 ** 2;
  const paths = ['a.mov', 'b.mov'].map((x) => join(source, x));
  paths.forEach((p) => fs.writeFileSync(p, Buffer.alloc(size, 10)));
  const review = await send('inspect', 1, {
    urls: paths.map(url),
    folder: false,
  });
  const { space } = review.migration;
  assert.equal(space.required, size + 128 * 1024 ** 2 + 2 * 16384);
  assert.ok(space.available > space.required);
  const mock = t.mock.method(fs, 'statfsSync', () => ({
    bavail: 3n,
    bsize: 4096n,
  }));
  const result = await send('migrate', 1, null, true);
  assert.match(result.error, /disk space/);
  assert.equal(result.migration.space.available, 12288);
  assert.equal(result.migration.completed, 0);
  assert.equal(fs.readdirSync(join(dir, 'objects')).length, 0);
  mock.mock.restore();
  await restart();
  assert.equal((await send('migrate', 1)).migration, null);
  assert.equal(fs.readdirSync(join(dir, 'objects')).length, 1);
});

test('process death within a movie resumes at the first damaged block and verifies a relocated backup', async (t) => {
  const base = temp(t),
    dir = join(base, 'profile'),
    file = join(base, 'scene.mov');
  const block = 1024 ** 2,
    bytes = Buffer.alloc(7 * block + 55, 86);
  fs.mkdirSync(dir);
  fs.writeFileSync(file, bytes);
  async function stopDuringWrite() {
    const [, runtime, code, dir, file] = process.argv;
    const fs = require('node:fs');
    const owner = await require(code).openFiles(
      runtime,
      dir,
      undefined,
      undefined,
      false,
    );
    const state = await owner.request({ op: 'read', windowed: true });
    const id = state.rows[0].id;
    const plan = await owner.request({
      op: 'inspect',
      id,
      windowed: true,
      revision: state.revision,
      value: {
        urls: [require('node:url').pathToFileURL(file).href],
        folder: false,
      },
    });
    if (plan.error) throw Error(plan.error);
    const open = fs.promises.open;
    fs.promises.open = async function (path, ...args) {
      const fd = await open(path, ...args);
      if (String(path).endsWith('.partial')) {
        const write = fd.write.bind(fd);
        fd.write = async function (...args) {
          const result = await write(...args);
          if ((await fd.stat()).size >= 4 * 1024 ** 2)
            process.kill(process.pid, 'SIGKILL');
          return result;
        };
      }
      return fd;
    };
    const copy = await owner.request({
      op: 'migrate',
      id,
      windowed: true,
      revision: plan.revision,
    });
    throw Error(copy.error || 'Expected interrupted copy');
  }
  const child = require('node:child_process').spawnSync(
    process.execPath,
    [
      '-e',
      '(' +
        stopDuringWrite.toString() +
        ')().catch(e=>{console.error(e);process.exit(1)})',
      api,
      require.resolve('./file-owner.cjs'),
      dir,
      file,
    ],
    { timeout: 30000, encoding: 'utf8' },
  );
  assert.ifError(child.error);
  assert.ok(
    child.signal === 'SIGKILL' ||
      (process.platform === 'win32' && child.status === 1 && !child.stderr),
    child.stderr,
  );
  const stage = join(dir, 'staging', fs.readdirSync(join(dir, 'staging'))[0]);
  const partial = join(
    stage,
    fs.readdirSync(stage).find((x) => x.endsWith('.partial')),
  );
  assert.equal(fs.statSync(partial).size, 4 * block);
  const fd = fs.openSync(partial, 'r+');
  fs.writeSync(fd, Buffer.from('bad'), 0, 3, 2 * block + 5);
  fs.closeSync(fd);
  let start;
  const open = fs.promises.open;
  const mock = t.mock.method(
    fs.promises,
    'open',
    async function (path, ...args) {
      const fd = await open(path, ...args);
      if (String(path).endsWith('.partial')) {
        const write = fd.write.bind(fd);
        fd.write = async function (...args) {
          start ??= args[3];
          return write(...args);
        };
      }
      return fd;
    },
  );
  const owner = await openFiles(api, dir, undefined, undefined, false);
  try {
    const state = await owner.request({ op: 'read' });
    assert.equal(state.migration.completed, 0);
    const final = await owner.request({
      op: 'migrate',
      id: state.rows[0].id,
      revision: state.revision,
    });
    assert.ifError(final.error);
    assert.equal(final.migration, null);
    assert.equal(start, 2 * block);
    assert.ok(!fs.existsSync(stage));
  } finally {
    await owner.close();
    mock.mock.restore();
  }
  const restored = join(base, 'restored');
  fs.cpSync(dir, restored, { recursive: true });
  fs.unlinkSync(file);
  const check = await openFiles(api, restored, undefined, undefined, false);
  try {
    const state = await check.request({ op: 'read' });
    const row = state.rows.find((r) => r.title === 'scene.mov');
    const output = join(base, 'copy.mov');
    const result = await check.request({
      op: 'export',
      id: row.id,
      revision: state.revision,
      value: url(output),
    });
    assert.ifError(result.error);
    assert.ok(fs.readFileSync(output).equals(bytes));
  } finally {
    await check.close();
  }
});

test('export review matches exact photo dates and relative playlist entries without resolving outside files', async (t) => {
  const base = temp(t),
    dir = join(base, 'profile'),
    source = join(base, 'mix');
  fs.mkdirSync(dir);
  fs.mkdirSync(source);
  fs.mkdirSync(join(source, 'empty'));
  const originals = {
    'morning.jpg': 'image',
    'morning.jpg.supplemental-metadata.json': JSON.stringify({
      title: 'morning.jpg',
      photoTakenTime: { timestamp: '1630258942' },
    }),
    'metadata.json': JSON.stringify({ title: 'Trip', albumData: {} }),
    'wrong.jpg.json': JSON.stringify({
      title: 'morning.jpg',
      photoTakenTime: { timestamp: '60' },
    }),
    'song.flac': 'audio',
    'set.m3u8':
      '#EXTM3U\nsong.flac\nhttps://example.invalid/audio\n../private\nsong.flac\n',
    'other.pls': '[playlist]\nFile2=missing.mp3\nFile1=song.flac\n',
  };
  for (const [name, bytes] of Object.entries(originals))
    fs.writeFileSync(join(source, name), bytes);
  const owner = await openFiles(api, dir, undefined, undefined, false);
  try {
    const first = await owner.request({ op: 'read' }),
      id = first.rows[0].id;
    const review = await owner.request({
      op: 'inspect',
      id,
      revision: first.revision,
      value: { urls: [url(source)], folder: true },
    });
    assert.ifError(review.error);
    assert.equal(review.migration.empty, 1);
    assert.deepEqual(review.migration.reconciliation, {
      albums: 1,
      photos: 1,
      playlists: 2,
      matched: 3,
      unmatched: 3,
      unmatchedTracks: 3,
      missingPhotos: 0,
      ambiguousPhotos: 0,
      unread: 1,
    });
    const final = await owner.request({
      op: 'migrate',
      id,
      revision: review.revision,
    });
    assert.ifError(final.error);
    const find = (title) => final.rows.find((r) => r.title === title);
    const details = async (name) =>
      (
        await owner.navigate({
          v: 1,
          op: 'atlasPreview',
          id: 1,
          revision: final.revision,
          cruxId: find(name).id,
        })
      ).result.detail;
    const photo = await details('morning.jpg');
    assert.equal(photo.album, 'Trip');
    assert.equal(photo.captured, 1630258942000);
    assert.equal((await details('set.m3u8')).tracks, 2);
    assert.equal((await details('other.pls')).tracks, 1);
    assert.deepEqual(
      find('set.m3u8').uses.map((i) => final.rows[i].title),
      ['song.flac', 'song.flac'],
    );
    assert.equal(
      final.rows.filter((r) => r.file === 'original').length,
      Object.keys(originals).length,
    );
  } finally {
    await owner.close();
  }
});

test('a dropped folder follows native review and a dropped file stays a single file', async (t) => {
  const { source, send } = await setup(t);
  const audio = join(source, 'rain.wav');
  fs.writeFileSync(audio, 'sound');
  const inspected = await send('inspect', 1, {
    folder: 'drop',
    urls: [url(source)],
  });
  assert.equal(inspected.migration.count, 1);
  const imported = await send('migrate', 1);
  const track = imported.rows.find((row) => row.title === 'rain.wav');
  assert.equal(imported.rows[track.parent].title, 'samples');
  const reviewed = await send('inspect', 1, {
    folder: 'drop',
    urls: [url(audio)],
  });
  assert.equal(reviewed.migration.total, 1);
  await send('cancel', 1);
  await send(
    'inspect',
    1,
    { folder: 'drop', urls: [url(audio), url(source)] },
    true,
  );
});

test('an existing Home installs Migrate once without adopting a personal namesake', async (t) => {
  const dir = temp(t);
  const { LocalGraphRuntime } = require(api);
  const first = await openFiles(api, dir, undefined, undefined, false);
  const hello = { v: 1, id: 1, op: 'hello' };
  const { ids } = await first.navigate(hello);
  const revision = (await first.request({ op: 'read' })).revision;
  const created = await first.request({
    op: 'create',
    id: ids.library,
    revision,
    value: { title: 'Migrate', description: 'Personal note' },
  });
  assert.ifError(created.error);
  await first.close();

  // Recreate the eight-app catalog of an earlier preview, preserving IDs.
  const db = await LocalGraphRuntime.open(join(dir, 'files.db'));
  const key = 'home:destinations:1';
  const plan = JSON.parse(
    (await db.listSettings()).find((s) => s.key === key).value,
  );
  if (plan.ids.migrate) {
    await db.run('DELETE FROM dimensions WHERE source_id=? OR target_id=?', [
      plan.ids.migrate,
      plan.ids.migrate,
    ]);
    await db.run('DELETE FROM cruxes WHERE id=?', [plan.ids.migrate]);
    delete plan.ids.migrate;
  }
  await db.putSetting(key, JSON.stringify(plan));
  await db.close();

  let expected;
  for (let i = 0; i < 2; i++) {
    const owner = await openFiles(api, dir, undefined, undefined, false);
    try {
      const ready = await owner.navigate(hello);
      const apps = ready.apps.filter((app) => app.role === 'migrate');
      assert.equal(apps.length, 1);
      assert.equal(apps[0].parentId, ids.apps);
      assert.equal(apps[0].modifiable, false);
      expected ??= { ...plan.ids, migrate: apps[0].id };
      assert.deepEqual(ready.ids, expected);
      const open = async (cruxId) =>
        (await owner.navigate({ v: 1, id: 2, op: 'open', cruxId })).result;
      assert.equal((await open(expected.migrate)).role, 'migrate');
      assert.notEqual((await open(created.focus)).role, 'migrate');
    } finally {
      await owner.close();
    }
  }
});

test('Migrate remembers only verified exports, keeps local changes and restores offline', async (t) => {
  const { base, source, get, send, restart } = await setup(t);
  const photo = join(source, 'photo.jpg');
  const bytes = Buffer.from([0xff, 0xd8, 0x01, 0xff, 0xd9]);
  fs.writeFileSync(photo, bytes);
  const inspect = (folder = 'export') =>
    send('inspect', 0, { urls: [url(source)], folder });
  const plan = await inspect();
  assert.equal(plan.migration.count, 1);
  await send('cancel');
  assert.equal((await inspect()).migration.previous, false);
  await send('migrate');
  const id = get(28).id;
  await send('rename', 28, { title: 'Keep this name.jpg' });
  await restart();
  // A fresh extraction time changes neither the name nor the original bytes.
  fs.utimesSync(photo, new Date(0), new Date(0));
  const repeat = await inspect();
  assert.equal(repeat.migration.previous, true);
  assert.equal(repeat.migration.started, false);
  const refused = await send('migrate', 0, null, true);
  assert.match(refused.error, /already imported/i);
  assert.equal(refused.rows.length, 29);
  assert.equal(get(28).id, id);
  assert.equal(get(28).title, 'Keep this name.jpg');
  await send('cancel');
  assert.equal((await inspect(true)).migration.previous, undefined);
  await send('cancel');
  fs.writeFileSync(photo, Buffer.alloc(bytes.length, 4));
  assert.equal((await inspect()).migration.previous, false);
  await send('cancel');
  fs.renameSync(source, join(base, 'disconnected'));
  await restart();
  const copy = join(base, 'restored.jpg');
  await send('export', 28, url(copy));
  assert.deepEqual(fs.readFileSync(copy), bytes);
});

test('Migrate verifies a paged export after interruption and suppresses a second copy', async (t) => {
  const controller = new AbortController();
  const { source, send, restart } = await setup(t, (n, total) => {
    if (total && n === 256) controller.abort();
  });
  for (let n = 0; n < 257; n++)
    fs.writeFileSync(join(source, n + '.txt'), 'hello ' + n);
  const inspect = () =>
    send('inspect', 0, { urls: [url(source)], folder: 'export' });
  await inspect();
  const paused = await send('migrate', 0, null, false, {}, controller.signal);
  assert.equal(paused.migration.completed, 256);
  await restart();
  const done = await send('migrate');
  assert.equal(done.rows.length, 27 + 258);
  await restart();
  assert.equal((await inspect()).migration.previous, true);
  assert.equal((await send('cancel')).rows.length, done.rows.length);
});

test('a full library can still recognize a verified export but cannot start a new one', async (t) => {
  const base = temp(t),
    profile = join(base, 'profile'),
    source = join(base, 'export');
  fs.mkdirSync(profile);
  fs.mkdirSync(source);
  fs.writeFileSync(join(source, 'one.txt'), 'one');
  const { inspect } = require('./migrate.cjs');
  let receipt;
  const db = {
    get: async (_sql, [key]) => {
      if (receipt === key) return { ok: 1 };
      receipt = key;
    },
  };
  const review = (limit) =>
    inspect(
      profile,
      [url(source)],
      'export',
      'library',
      limit,
      undefined,
      undefined,
      undefined,
      { db, capacity: 4 },
    );
  assert.equal((await review(2)).previous, false);
  assert.equal((await review(0)).previous, true);
  fs.writeFileSync(join(source, 'two.txt'), 'two');
  await assert.rejects(review(0), /Not enough room/);
});

test('an interruption between receipt and checkpoint cleanup replays the same identities', async (t) => {
  const { source, send, restart, dir } = await setup(t);
  fs.writeFileSync(join(source, 'a.txt'), 'morning');
  const inspect = () =>
    send('inspect', 0, { urls: [url(source)], folder: 'export' });
  await inspect();
  // Fail the actual SQLite delete inside the final transaction. Both the
  // repeat-import marker and activity entry must roll back with it.
  const Database = require('node:module').createRequire(join(api, 'index.js'))(
    'better-sqlite3',
  );
  const db = new Database(join(dir, 'files.db'), { fileMustExist: true });
  let stopped;
  try {
    db.exec(`CREATE TRIGGER interrupt_export BEFORE DELETE ON settings WHEN OLD.key='files:migrate:1'
      BEGIN SELECT RAISE(ABORT,'stop before cleanup'); END;`);
    stopped = await send('migrate', 0, null, true);
    assert.equal(stopped.migration.verified, 1);
    assert.equal(
      db
        .prepare(
          "SELECT count(*) FROM settings WHERE key LIKE 'files:export:1:%'",
        )
        .pluck()
        .get(),
      0,
    );
    assert.equal((await send('transferHistory', 0, { index: 0 })).total, 0);
    db.exec('DROP TRIGGER interrupt_export');
  } finally {
    db.close();
  }
  await restart();
  const done = await send('migrate');
  assert.deepEqual(
    done.rows.map((r) => r.id),
    stopped.rows.map((r) => r.id),
  );
  assert.equal((await send('transferHistory', 0, { index: 0 })).total, 1);
  assert.equal((await inspect()).migration.previous, true);
  await send('cancel');
});

test('extracted photo exports survive re-extraction and restore from a closed profile', async (t) => {
  // Synthetic paths only. Unrecognized sidecars must survive verbatim.
  const sets = [
    {
      'Takeout/Google Photos/Dawn/sky.jpg': Buffer.from([1, 2, 3]),
      'Takeout/Google Photos/Dawn/sky.jpg.supplemental-metadata.json':
        JSON.stringify({
          title: 'sky.jpg',
          photoTakenTime: { timestamp: '1630258942' },
        }),
    },
    {
      'iCloud Photos/Photos/IMG_001.HEIC': Buffer.from([9, 0, 2]),
      'iCloud Photos/Photos/IMG_001.MOV': Buffer.from([2, 0, 9]),
      'iCloud Photos/Photos/Photo Details.csv':
        'Name,Favorite\nIMG_001.HEIC,Yes\n',
    },
    {
      'data/photo_12345678901.json': JSON.stringify({
        id: '12345678901',
        name: 'Dusk',
      }),
      'data/albums.json': JSON.stringify({
        albums: [{ title: 'Evening', photos: ['12345678901'] }],
      }),
      'photos/dusk_12345678901_o.jpg': Buffer.from([1, 2, 3]),
    },
  ];
  const base = temp(t),
    dir = join(base, 'profile'),
    backup = join(base, 'restored');
  fs.mkdirSync(dir);
  const originals = new Map();
  const owner = await openFiles(api, dir, undefined, undefined, false);
  try {
    let state = await owner.request({ op: 'read' });
    const id = state.rows[0].id;
    const send = async (op, value) => {
      state = await owner.request({ op, id, value, revision: state.revision });
      assert.ifError(state.error);
    };
    for (const [i, files] of sets.entries()) {
      const folder = join(base, 'extract-' + i);
      for (const [name, bytes] of Object.entries(files)) {
        const file = join(folder, name);
        fs.mkdirSync(require('node:path').dirname(file), { recursive: true });
        fs.writeFileSync(file, bytes);
      }
      const inspect = (path) =>
        send('inspect', { folder: 'export', urls: [url(path)] });
      await inspect(folder);
      assert.equal(state.migration.previous, false);
      assert.equal(state.migration.count, Object.keys(files).length);
      assert.equal(state.migration.reconciliation.photos, i === 0 ? 1 : 0);
      await send('migrate');
      for (const [name, bytes] of Object.entries(files)) {
        const row = state.rows.find((r) => r.title === name.split('/').at(-1));
        assert.equal(row.file, 'original');
        originals.set(row.id, Buffer.from(bytes));
      }
      const extracted = join(base, 'another-' + i);
      fs.cpSync(folder, extracted, { recursive: true });
      await inspect(extracted);
      assert.equal(state.migration.previous, true);
      await send('cancel');
      assert.equal(
        state.rows.filter((r) => r.file === 'original').length,
        originals.size,
      );
      fs.rmSync(folder, { recursive: true });
      fs.rmSync(extracted, { recursive: true });
    }
  } finally {
    await owner.close();
  }
  fs.cpSync(dir, backup, { recursive: true });
  fs.renameSync(dir, join(base, 'unavailable'));
  const restored = await openFiles(api, backup, undefined, undefined, false);
  try {
    let state = await restored.request({ op: 'read' });
    for (const [id, bytes] of originals) {
      const file = join(base, 'copy-' + id);
      state = await restored.request({
        op: 'export',
        id,
        revision: state.revision,
        value: url(file),
      });
      assert.ifError(state.error);
      assert.deepEqual(fs.readFileSync(file), bytes);
    }
  } finally {
    await restored.close();
  }
});

test('Migrate combines extracted parts, keeps collisions and links only unambiguous context', async (t) => {
  const { base, source, send, get, restart } = await setup(t);
  const entries = {
    '02/Mix/dawn.jpg.supplemental-metadata.json': JSON.stringify({
      title: 'dawn.jpg',
      photoTakenTime: { timestamp: '1630258942' },
    }),
    '01/Mix/dawn.jpg': 'first',
    '02/Mix/night.flac': 'alternate',
    '01/Mix/night.flac': 'night',
    '01/Mix/night (part 1).flac': 'different title',
    '02/Mix/river.flac': 'song',
    '01/Mix/music.m3u8': 'river.flac\nnight.flac\n',
    '01/Mix/same.txt': 'retained',
    '02/Mix/same.txt': 'retained',
    '01/Archive': 'loose file',
    '02/Archive/other.txt': 'nested',
  };
  for (const [name, text] of Object.entries(entries)) {
    const file = join(source, name);
    fs.mkdirSync(require('node:path').dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  const review = () =>
    send('inspect', 0, { urls: [url(source)], folder: 'parts' });
  const plan = (await review()).migration;
  assert.equal(plan.count, 11);
  assert.equal(plan.parts.count, 2);
  assert.equal(plan.parts.collisions, 3);
  assert.equal(plan.parts.repeats, 1);
  assert.equal(plan.reconciliation.photos, 1);
  assert.equal(plan.reconciliation.matched, 1);
  assert.equal(plan.reconciliation.unmatched, 1);
  assert.equal(JSON.stringify(plan).includes(base), false);
  const { rows } = await send('migrate');
  const saved = rows.slice(27);
  assert.deepEqual(
    saved
      .filter((x) => x.garden)
      .map((x) => x.title)
      .sort(),
    ['Archive', 'Mix', 'samples'],
  );
  assert.equal(
    new Set(saved.map((x) => x.title.toLowerCase())).size,
    saved.length,
  );
  assert.equal(
    saved
      .find((x) => x.title === 'music.m3u8')
      .uses.map((i) => get(i).title)
      .join(','),
    'river.flac',
  );
  const ids = saved.map((x) => x.id);
  await restart();
  assert.equal((await review()).migration.previous, true);
  assert.deepEqual(
    (await send('cancel')).rows.slice(27).map((x) => x.id),
    ids,
  );
  const actual = [];
  for (const [i, row] of saved.entries())
    if (row.file) {
      const out = join(base, 'out-' + i);
      await send('export', 27 + i, url(out));
      actual.push(fs.readFileSync(out, 'utf8'));
    }
  assert.deepEqual(actual.sort(), Object.values(entries).sort());
  // A normal import of the wrapper is a different operation.
  assert.equal(
    (await send('inspect', 0, { urls: [url(source)], folder: 'export' }))
      .migration.previous,
    false,
  );
  await send('cancel');
});

test('Migrate rejects mixed, missing, empty and symlinked parts before transfer', async (t) => {
  const { source, send } = await setup(t);
  const check = async () => {
    const reply = await send(
      'inspect',
      0,
      { urls: [url(source)], folder: 'parts' },
      true,
    );
    assert.equal(reply.migration, null);
    assert.equal(reply.rows.length, 27);
  };
  fs.mkdirSync(join(source, 'one'));
  fs.writeFileSync(join(source, 'one', 'x'), 'one');
  await check();
  fs.mkdirSync(join(source, 'two'));
  await check();
  fs.writeFileSync(join(source, 'two', 'y'), 'two');
  fs.writeFileSync(join(source, 'extra.txt'), 'not a part');
  await check();
  fs.unlinkSync(join(source, 'extra.txt'));
  fs.symlinkSync(join(source, 'one'), join(source, 'third'));
  await check();
});

test('a multi-part transfer checks the next part after a paged restart', async (t) => {
  const controller = new AbortController();
  const { base, source, send, restart } = await setup(t, (done, total) => {
    if (total && done === 256) controller.abort();
  });
  for (const part of ['a', 'b']) fs.mkdirSync(join(source, part));
  for (let i = 0; i < 255; i++)
    fs.writeFileSync(join(source, 'a', 'item-' + i), String(i));
  const folder = join(source, 'b');
  fs.writeFileSync(join(folder, 'last.txt'), 'last');
  await send('inspect', 0, { urls: [url(source)], folder: 'parts' });
  const paused = await send('migrate', 0, null, false, {}, controller.signal);
  assert.equal(paused.migration.completed, 256);
  await restart();
  fs.renameSync(folder, join(base, 'old'));
  fs.mkdirSync(folder);
  fs.writeFileSync(join(folder, 'last.txt'), 'last');
  const refused = await send('migrate', 0, null, true);
  assert.match(refused.error, /original folder/);
  assert.equal(refused.migration.parts.count, 2);
  fs.renameSync(folder, join(base, 'new'));
  fs.renameSync(join(base, 'old'), folder);
  const result = await send('migrate');
  assert.equal(result.rows.length, 27 + 257);
  assert.equal(result.rows.at(-1).title, 'last.txt');
});

test('folder checks keep local edits, moves and Trash, importing only unseen versions in a new batch', async (t) => {
  const { base, source, send, restart } = await setup(t);
  const file = (n) => join(source, n);
  for (const name of ['a', 'b', 'c', 'd']) fs.writeFileSync(file(name), name);
  const inspect = () =>
    send('inspect', 0, { urls: [url(source)], folder: 'incoming' });
  const first = (await inspect()).migration;
  assert.equal(first.incoming.initial, true);
  assert.equal(first.incoming.added, 4);
  assert.equal(JSON.stringify(first).includes(source), false);
  const initial = (await send('migrate')).rows;
  const index = (name) =>
    initial.findIndex((r, i) => i >= 27 && r.title === name);
  const a = index('a'),
    b = index('b'),
    c = index('c'),
    d = index('d');
  await send('rename', a, { title: 'Local A' });
  await send('move', a, 1);
  await send('trash', b);
  await restart();
  fs.writeFileSync(file('a'), 'upstream edit');
  fs.writeFileSync(file('b'), 'must stay in Trash');
  fs.renameSync(file('c'), file('moved'));
  fs.unlinkSync(file('d'));
  fs.writeFileSync(file('new'), 'new original');
  const next = (await inspect()).migration;
  assert.deepEqual(next.incoming, {
    initial: false,
    added: 1,
    changed: 1,
    unchanged: 1,
    missing: 1,
    held: 1,
  });
  assert.equal(next.count, 2);
  const result = await send('migrate');
  assert.equal(result.rows.length, initial.length + 3);
  assert.equal(result.rows[a].title, 'Local A');
  assert.equal(result.rows[a].parent, 1);
  assert.equal(result.rows[b].trashed, true);
  assert.equal(result.rows[c].title, 'c');
  assert.equal(result.rows[d].title, 'd');
  const incoming = result.rows.findIndex(
    (row, i) => i >= initial.length && row.title === 'a',
  );
  assert.notEqual(result.rows[incoming].id, initial[a].id);
  await send('export', a, url(join(base, 'original')));
  await send('export', incoming, url(join(base, 'changed')));
  assert.equal(fs.readFileSync(join(base, 'original'), 'utf8'), 'a');
  assert.equal(fs.readFileSync(join(base, 'changed'), 'utf8'), 'upstream edit');
  assert.equal(fs.readFileSync(file('a'), 'utf8'), 'upstream edit');
  assert.ok(!fs.existsSync(file('d')));
  await restart();
  assert.equal((await inspect()).migration.count, 0);
  assert.match((await send('migrate', 0, null, true)).error, /no new files/i);
  await send('cancel');
  // Reverting the source to a known version doesn't add a third copy.
  fs.writeFileSync(file('a'), 'a');
  assert.equal((await inspect()).migration.count, 0);
  await send('cancel');
});

test('folder checks reject a replaced input after review and accept a new object on the next review', async (t) => {
  const { base, source, send, restart } = await setup(t);
  const file = join(source, 'entry.txt');
  const inspect = () =>
    send('inspect', 0, { urls: [url(source)], folder: 'incoming' });
  fs.writeFileSync(file, 'item');
  fs.utimesSync(file, new Date(5000), new Date(5000));
  await inspect();
  fs.renameSync(file, join(base, 'before'));
  fs.writeFileSync(file, 'item');
  fs.utimesSync(file, new Date(5000), new Date(5000));
  const blocked = await send('migrate', 0, null, true);
  assert.equal(blocked.rows.length, 27);
  await send('cancel');
  await inspect();
  await send('migrate');
  await restart();
  fs.unlinkSync(file);
  const empty = (await inspect()).migration;
  assert.equal(empty.incoming.missing, 1);
  assert.equal(empty.count, 0);
  await send('cancel');
  fs.renameSync(join(base, 'before'), file);
  const again = await inspect();
  assert.equal(again.migration.incoming.added, 1);
  assert.equal(again.migration.incoming.changed, 0);
  await send('cancel');
});

test('folder checks keep a trashed ancestor excluded after replacement and on restore', async (t) => {
  const { source, send, restart, base } = await setup(t);
  const file = join(source, 'verse');
  fs.writeFileSync(file, 'hello');
  const inspect = () =>
    send('inspect', 0, { urls: [url(source)], folder: 'incoming' });
  await inspect();
  await send('migrate');
  await send('trash', 27);
  fs.renameSync(file, join(base, 'earlier'));
  fs.writeFileSync(file, 'replacement');
  await restart();
  const held = await inspect();
  assert.equal(held.migration.incoming.held, 1);
  assert.equal(held.migration.count, 0);
  await send('cancel');
  await send('trash', 27);
  const reviewed = await inspect();
  assert.equal(reviewed.migration.incoming.added, 1);
  assert.equal(reviewed.migration.incoming.missing, 1);
  const updated = await send('migrate');
  assert.equal(updated.rows.length, 31);
  assert.equal(updated.rows[29].title, 'samples (updates 1)');
  // A folder with the same name is not the previously selected source.
  fs.renameSync(source, join(base, 'moved'));
  fs.mkdirSync(source);
  fs.writeFileSync(file, 'replacement');
  assert.equal((await inspect()).migration.incoming.initial, true);
  await send('cancel');
});
test('folder checks reject hard link aliases and discard temporary scan state on failure', async (t) => {
  const { source, send } = await setup(t);
  const file = join(source, 'one');
  fs.writeFileSync(file, 'verse');
  fs.linkSync(file, join(source, 'two'));
  const value = { urls: [url(source)], folder: 'incoming' };
  assert.match((await send('inspect', 0, value, true)).error, /multiple links/);
  fs.unlinkSync(join(source, 'two'));
  assert.equal((await send('inspect', 0, value)).migration.count, 1);
  await send('cancel');
  await send('inspect', 0, value, true, { browser: true });
  await send('inspect', 1, value, true);
});
test('folder checks resume across inventory pages and preserve committed links after stopping early', async (t) => {
  const controller = new AbortController();
  const { source, send, restart } = await setup(t, (done, total) => {
    if (total && done === 256) controller.abort();
  });
  const inspect = () =>
    send('inspect', 0, { urls: [url(source)], folder: 'incoming' });
  for (let i = 0; i < 260; i++)
    fs.writeFileSync(join(source, 'file-' + i + '.txt'), String(i));
  await inspect();
  const part = await send('migrate', 0, null, false, {}, controller.signal);
  assert.equal(part.migration.completed, 256);
  await restart();
  await send('cancel');
  const remainder = await inspect();
  assert.equal(remainder.migration.incoming.unchanged, 255);
  assert.equal(remainder.migration.incoming.added, 5);
  const final = await send('migrate');
  assert.equal(final.rows.filter((row) => row.file === 'original').length, 260);
  await restart();
  for (let i = 0; i < 260; i++)
    fs.writeFileSync(join(source, 'file-' + i + '.txt'), 'changed');
  const edits = await inspect();
  assert.equal(edits.migration.incoming.changed, 260);
  const paused = await send('migrate', 0, null, false, {}, AbortSignal.abort());
  assert.equal(paused.migration.completed, 0);
  await restart();
  const complete = await send('migrate');
  assert.equal(
    complete.rows.filter((row) => row.file === 'original').length,
    520,
  );
  assert.equal((await inspect()).migration.incoming.unchanged, 260);
  await send('cancel');
});

test('a watched folder needs explicit consent, survives restart and disconnects without losing receipts', async (t) => {
  const { send, source, restart } = await setup(t);
  const review = () => send('inspect', 0, { folder: 'watched' });
  const scan = () =>
    send('inspect', 0, { folder: 'incoming', urls: [url(source)] });
  fs.writeFileSync(join(source, 'a'), 'one');
  await scan();
  assert.equal((await send('migrate')).watch, null);
  await send('inspect', 0, { folder: 'watched' }, true);
  const empty = await scan();
  assert.equal(empty.migration.count, 0);
  const enabled = await send('migrate', 0, { watch: true });
  assert.equal(enabled.watch.name, 'samples');
  assert.equal(enabled.watch.state, 'current');
  assert.ok(!JSON.stringify(enabled).includes(source));
  await restart();
  fs.writeFileSync(join(source, 'a'), 'two');
  const update = await review();
  assert.equal(update.migration.incoming.changed, 1);
  await send('cancel');
  assert.equal((await review()).migration.count, 1);
  const copied = await send('migrate');
  assert.equal(copied.watch.state, 'current');
  assert.equal((await send('unwatch')).watch, null);
  await restart();
  assert.equal((await send('read')).watch, null);
  assert.equal((await scan()).migration.count, 0);
});
test('a watched folder refuses another folder at its old path and ignores unauthorized controls', async (t) => {
  const { send, source, restart, base } = await setup(t);
  const inspect = () =>
    send('inspect', 0, { folder: 'incoming', urls: [url(source)] });
  fs.writeFileSync(join(source, 'first'), 'first');
  await inspect();
  await send('migrate', 0, { watch: true }, true, { browser: true });
  assert.equal((await send('read')).watch, null);
  const result = await send('migrate', 0, { watch: true });
  assert.equal(result.watch.name, 'samples');
  await restart();
  await send('unwatch', 0, null, true, { browser: true });
  await send('inspect', 0, { folder: 'watched' }, true, { browser: true });
  fs.renameSync(source, join(base, 'old'));
  fs.mkdirSync(source);
  fs.writeFileSync(join(source, 'private'), 'do not open');
  const refused = await send('inspect', 0, { folder: 'watched' }, true);
  assert.equal(refused.migration, null);
  assert.equal(refused.watch.state, 'unavailable');
  assert.ok(!JSON.stringify(refused).includes('private'));
  await inspect();
  await send('migrate', 0, { watch: true }, true);
  await send('cancel');
  await send('unwatch');
});

const {
  dropboxFixture,
} = require('../../../tools/home-runtime/dropbox-fixture.cjs');
// Real owner and in-memory personal account sessions. No OAuth or HTTP.
async function reviewSession(t, provider, fixture, checkpoint) {
  const drive = provider === 'drive';
  const method = drive ? 'json' : 'account';
  let probes = 0;
  let next = fixture.client;
  const session = {
    get state() {
      return this.client ? 'connected' : 'available';
    },
    begin() {
      const source = next;
      this.client = {
        ...source,
        [method](...args) {
          probes++;
          return source[method](...args);
        },
      };
    },
    disconnect() {
      this.client = undefined;
    },
  };
  session.begin();
  const owner = await openFiles(
    api,
    temp(t),
    (done, total) => {
      if (total) checkpoint?.(session, done, total);
    },
    undefined,
    false,
    undefined,
    undefined,
    drive ? undefined : session,
    undefined,
    drive ? session : undefined,
  );
  t.after(() => owner.close());
  const id = (await owner.request({ op: 'read', windowed: true })).rows[0].id;
  const send = (op, value = null, browser = false, signal) =>
    owner.request(
      {
        op,
        value,
        browser,
        id,
        revision: owner.currentRevision(),
        windowed: true,
      },
      signal,
    );
  const inspect = async () => {
    const reply = await send('inspect', { folder: provider });
    assert.ifError(reply.error);
    return reply.migration;
  };
  const label = drive ? 'Drive' : 'Dropbox';
  const reconnect = async (change) => {
    next = fixture.client;
    if (change && drive) {
      const ownerId = change === 'account' ? 'someone_else' : 'owner';
      const root = change === 'root' ? 'other_root' : 'home_root';
      next = {
        ...fixture.client,
        identity: 'drive:' + ownerId + ':' + root,
        async json(path, query) {
          if (path === '/about') return { user: { permissionId: ownerId } };
          if (path === '/files/root')
            return { id: root, mimeType: 'application/vnd.google-apps.folder' };
          return fixture.client.json(path, query);
        },
      };
    } else if (change) {
      const account = change === 'account' ? 'dbid:other' : 'dbid:synthetic';
      const namespace = change === 'root' ? '200' : '100';
      next = {
        ...fixture.client,
        identity: 'dropbox:' + account + ':home:' + namespace,
        account: async () => ({
          account_id: account,
          root_info: { home_namespace_id: namespace },
        }),
      };
    }
    const result = await send('connect' + label);
    assert.ifError(result.error);
    return result;
  };
  const disconnect = () => send('disconnect' + label);
  return { send, inspect, disconnect, reconnect, probes: () => probes };
}

function privateReview(reply, review) {
  assert.deepEqual(reply.migration.names, []);
  assert.equal(reply.migration.cloud.issue, undefined);
  assert.equal(reply.migration.cloud.review, undefined);
  assert.doesNotMatch(
    JSON.stringify(reply),
    /OrchidSecret|LotusSecret|FernSecret/,
  );
  assert.ok(!JSON.stringify(reply).includes(review));
}

const {
  driveFixture,
} = require('../../../tools/home-runtime/drive-fixture.cjs');
for (const provider of ['dropbox', 'drive']) {
  test(
    provider +
      ' staged and approved reviews require the original personal source',
    async (t) => {
      const fixture = provider === 'drive' ? driveFixture() : dropboxFixture();
      const { file, reads } = fixture;
      const original = file('a', 'OrchidSecret.txt', 'data');
      if (provider === 'drive')
        fixture.pages.push({
          files: [original, file('b', 'LotusSecret', '', 'shortcut')],
        });
      else
        fixture.page('private-review', [
          original,
          { ...file('b', 'LotusSecret.paper', ''), is_downloadable: false },
        ]);
      const { inspect, send, disconnect, reconnect, probes } =
        await reviewSession(t, provider, fixture);
      const job = await inspect();
      const { review, issue } = job.cloud;
      const approval = {
        approve: review,
        downloadBytes: job.bytes,
        deferExports: 1,
      };
      const issueAt = (browser = false) =>
        send(provider + 'Issue', { index: 0, review }, browser);
      assert.ok(review);
      assert.match(job.names[0], /OrchidSecret/);
      assert.match(issue.path, /LotusSecret/);
      const verified = probes();
      assert.deepEqual((await issueAt()).issue, issue);
      assert.equal(probes(), verified);
      const denied = async (browser = false) => {
        privateReview(await send('read', null, browser), review);
        const checked = probes();
        privateReview(await send('read', null, browser), review);
        const details = await issueAt(browser);
        assert.equal(probes(), checked);
        assert.ok(details.error);
        assert.equal(details.issue, undefined);
        assert.ok(!JSON.stringify(details).includes(review));
        const refused = await send('migrate', approval, browser);
        assert.ok(refused.error);
        privateReview(refused, review);
        assert.deepEqual(reads, []);
      };
      await denied(true);
      assert.equal(probes(), verified);
      privateReview(await disconnect(), review);
      await denied();
      for (const change of ['account', 'root']) {
        privateReview(await reconnect(change), review);
        await denied();
        await disconnect();
      }
      await reconnect();
      const restored = (await send('read')).migration;
      assert.deepEqual(restored.names, job.names);
      assert.equal(restored.cloud.review, review);
      assert.deepEqual((await issueAt()).issue, issue);
      assert.deepEqual(reads, []);
      const paused = await send(
        'migrate',
        approval,
        false,
        AbortSignal.abort(),
      );
      assert.ifError(paused.error);
      assert.equal(paused.migration.started, true);
      privateReview(await disconnect(), review);
      await reconnect('account');
      const wrong = await send('migrate');
      assert.ok(wrong.error);
      privateReview(wrong, review);
      assert.deepEqual(reads, []);
      await disconnect();
      await reconnect();
      assert.deepEqual((await send('read')).migration.names, job.names);
      const finished = await send('migrate');
      assert.ifError(finished.error);
      assert.equal(finished.migration, null);
      assert.equal(reads.length, 1);
      assert.ok(
        finished.rows.some((row) => row.title.startsWith('OrchidSecret')),
      );
    },
  );
}

test('a new session for the same Drive account cannot silently finish the prior copy', async (t) => {
  const fixture = driveFixture();
  fixture.pages.push({ files: [fixture.file('a', 'A.txt', 'first')] });
  const { inspect, send } = await reviewSession(
    t,
    'drive',
    fixture,
    (session, done, total) => {
      if (done === total) session.begin();
    },
  );
  const job = await inspect();
  const paused = await send('migrate', {
    approve: job.cloud.review,
    downloadBytes: job.bytes,
  });
  assert.match(paused.error, /Reconnect the original Google Drive account/);
  assert.equal(paused.migration.verified, 1);
  assert.equal(paused.migration.cloud.review, undefined);
  assert.deepEqual(paused.migration.names, []);
  assert.equal((await send('read')).migration.cloud.review, job.cloud.review);
  const resumed = await send('migrate');
  assert.ifError(resumed.error);
  assert.equal(resumed.migration, null);
  const ids = (reply) =>
    reply.rows
      .filter((row) => row.title.startsWith('A ['))
      .map((row) => row.id);
  assert.equal(ids(paused).length, 1);
  assert.deepEqual(ids(resumed), ids(paused));
  assert.equal(fixture.reads.length, 1);
});

test('Drive export size approval and private details stay bound to the original source', async (t) => {
  const fixture = driveFixture();
  const { file, pages, reads, client } = fixture;
  pages.push({
    files: [
      file('a', 'OrchidSecret.txt', 'data'),
      file('b', 'FernSecret', 'large', 'document'),
    ],
  });
  const read = client.read;
  client.read = async (path, query) => {
    const result = await read(path, query);
    return path.endsWith('/export') ? { ...result, size: 10000001 } : result;
  };
  const { inspect, send, disconnect, reconnect } = await reviewSession(
    t,
    'drive',
    fixture,
  );
  const job = await inspect();
  const paused = await send('migrate', {
    approve: job.cloud.review,
    formats: job.cloud.formats,
    downloadBytes: job.bytes,
  });
  assert.ifError(paused.error);
  const { review, issue, oversized } = paused.migration.cloud;
  assert.equal(oversized, 1);
  assert.notEqual(review, job.cloud.review);
  assert.match(issue.path, /FernSecret/);
  assert.match(paused.migration.names[0], /OrchidSecret/);
  assert.equal(reads.length, 2);
  const details = { review, index: 0 };
  const confirm = { approve: review, deferExports: 1 };
  privateReview(await send('read', null, true), review);
  assert.ok((await send('driveIssue', details, true)).error);
  privateReview(await disconnect(), review);
  assert.ok((await send('driveIssue', details)).error);
  await reconnect('root');
  privateReview(await send('read'), review);
  assert.ok((await send('driveIssue', details)).error);
  const wrong = await send('migrate', confirm);
  assert.ok(wrong.error);
  privateReview(wrong, review);
  await disconnect();
  await reconnect();
  assert.equal((await send('read')).migration.cloud.review, review);
  assert.deepEqual((await send('driveIssue', details)).issue, issue);
  assert.ok(
    (await send('migrate', { ...confirm, approve: job.cloud.review })).error,
  );
  const saved = await send('migrate', confirm);
  assert.ifError(saved.error);
  assert.equal(saved.migration, null);
  assert.ok(saved.rows.some((row) => row.title.startsWith('OrchidSecret')));
  assert.equal(reads.length, 2);
});

test('Dropbox pages resume in Home, preserve local changes, hold removals and skip verified revisions', async (t) => {
  const { file, client, reads, cursors, page } = dropboxFixture();
  const { approve, send, restart, base } = await setup(t, undefined, client);
  const first = file('a', 'Records/A.txt', 'one'),
    second = file('b', 'B.txt', 'two');
  const inspect = () => send('inspect', 0, { folder: 'dropbox' });
  page('private-cursor1', [first, second], true);
  const initial = await inspect();
  assert.equal(initial.migration.count, 2);
  assert.deepEqual(initial.migration.cloud, {
    provider: 'Dropbox',
    review: initial.migration.cloud.review,
    downloading: false,
    restarted: false,
    more: true,
    removed: 0,
  });
  assert.doesNotMatch(JSON.stringify(initial), /private-cursor|dbid:|staging/);
  assert.equal(initial.migration.bytes, 6);
  assert.ok(initial.migration.space.required >= 2 * 6);
  assert.match(initial.migration.cloud.review, /^[a-f0-9-]{36}$/);
  await send('cancel');
  await inspect();
  await send('migrate', 0, null, true);
  await approve({ approve: initial.migration.cloud.review }, true);
  await approve({ downloadBytes: 5 }, true);
  assert.deepEqual(reads, []);
  const original = await approve();
  const a = original.rows.findIndex((r, i) => i >= 27 && r.title === 'A.txt'),
    b = original.rows.findIndex((r, i) => i >= 27 && r.title === 'B.txt');
  await send('rename', a, { title: 'Local.txt' });
  await send('move', a, 1);
  await send('trash', b);
  await restart();
  page('private-cursor2', [
    file('a', 'Moved.txt', 'three', 'abcdef12346'),
    file('b', 'B.txt', 'now hidden', 'abcdef12346'),
    { '.tag': 'deleted', path_lower: '/records/a.txt' },
  ]);
  const update = await inspect();
  assert.equal(update.migration.incoming.changed, 1);
  assert.equal(update.migration.incoming.held, 1);
  assert.equal(update.migration.incoming.missing, 0);
  assert.equal(update.migration.cloud.removed, 1);
  await approve({}, true);
  const next = await approve({ keepLocal: true });
  assert.equal(next.rows[a].title, 'Local.txt');
  assert.equal(next.rows[a].parent, 1);
  assert.equal(next.rows[b].trashed, true);
  const out = join(base, 'received.txt');
  await send(
    'export',
    next.rows.findIndex((r, i) => i >= 27 && r.title === 'Moved.txt'),
    url(out),
  );
  assert.equal(fs.readFileSync(out, 'utf8'), 'three');
  await restart();
  page('private-cursor3', [file('a', 'renamed.txt', 'three', 'abcdef12346')]);
  const replay = await inspect();
  assert.equal(replay.migration.count, 0);
  assert.equal(replay.migration.incoming.unchanged, 1);
  await approve();
  page('private-cursor3', []);
  assert.equal((await inspect()).migration.count, 0);
  await send('cancel');
  assert.deepEqual(cursors, [
    null,
    null,
    'private-cursor1',
    'private-cursor2',
    'private-cursor3',
  ]);
  assert.deepEqual(reads, ['id:b', 'id:a', 'id:a']);
});
test('Dropbox checks reject swapped accounts, wrong revisions, invalid paths and damaged bytes without advancing', async (t) => {
  const { file, client, page, cursors, reads } = dropboxFixture();
  const { approve, send, dir } = await setup(t, undefined, client);
  const item = file('p', 'P.txt', 'abc');
  const refuse = async () => {
    const result = await send('inspect', 0, { folder: 'dropbox' }, true);
    assert.equal(result.migration, null);
    assert.equal(result.rows.length, 27);
    assert.doesNotMatch(JSON.stringify(result), /secret-test|dbid:/);
    assert.deepEqual(
      fs.readdirSync(join(dir, 'staging'), { throwIfNoEntry: false })?.length ??
        0,
      0,
    );
  };
  fs.mkdirSync(join(dir, 'staging'), { recursive: true });
  page('c1', [item]);
  await send('inspect', 0, { folder: 'dropbox' }, true, { browser: true });
  const good = client.account;
  client.account = async () => ({
    account_id: 'dbid:other',
    root_info: { home_namespace_id: '100' },
  });
  await refuse();
  client.account = good;
  page('c1', [{ ...item, path_display: '/../P.txt' }]);
  await refuse();
  page('c1', [item, item]);
  await refuse();
  assert.equal(reads.length, 0);
  page('c1', [item]);
  const rejectPayload = async () => {
    await send('inspect', 0, { folder: 'dropbox' });
    const result = await approve({}, true);
    assert.equal(result.rows.length, 27);
    assert.doesNotMatch(JSON.stringify(result), /secret-test|dbid:/);
    await send('cancel');
    assert.deepEqual(fs.readdirSync(join(dir, 'staging')), []);
  };
  const read = client.read;
  client.read = async () => ({ metadata: item, body: [Buffer.from('bad')] });
  await rejectPayload();
  client.read = async () => ({
    metadata: { ...item, rev: 'fffffffff' },
    body: [Buffer.from('abc')],
  });
  await rejectPayload();
  client.read = async () => {
    throw Error('secret-test');
  };
  await rejectPayload();
  client.read = read;
  const reviewed = await send('inspect', 0, { folder: 'dropbox' });
  const token = reviewed.migration.cloud.review;
  client.account = async () => ({
    account_id: 'dbid:synthetic',
    root_info: { home_namespace_id: '101' },
  });
  privateReview(await approve({}, true), token);
  // A rejection withholds the token. Retry the original reviewed choice
  // only after returning to the matching namespace.
  client.account = good;
  await approve({ approve: token });
  assert.ok(cursors.every((c) => c === null));
  page('c1', [item], true);
  await send('inspect', 0, { folder: 'dropbox' }, true);
  assert.equal(cursors.at(-1), 'c1');
});
test('Dropbox originals verify across provider block boundaries and pause before cursor publication', async (t) => {
  const { file, client, page, cursors, reads } = dropboxFixture();
  let pause;
  const { approve, send, restart } = await setup(
    t,
    (done, total) => {
      if (total && done === 2) pause?.abort();
    },
    client,
  );
  const media = Buffer.alloc(4194304 + 519, 113);
  page('next', [file('video', 'A.mp4', media), file('zero', 'Empty', '')]);
  await send('inspect', 0, { folder: 'dropbox' });
  pause = new AbortController();
  const paused = await approve({}, false, pause.signal);
  assert.equal(paused.migration.completed, 2);
  await restart();
  const result = await send('migrate');
  assert.equal(result.migration, null);
  assert.equal(result.rows.at(-2).title, 'A.mp4');
  assert.equal(result.rows.at(-1).title, 'Empty');
  assert.equal(reads.length, 2);
  page('final', []);
  await send('inspect', 0, { folder: 'dropbox' });
  assert.deepEqual(cursors, [null, 'next']);
  await send('cancel');
});

test('Dropbox credentials cannot be supplied in a Files message and a discarded review leaves no payload', async (t) => {
  const unlinked = await setup(t);
  const { client, file, page, cursors } = dropboxFixture();
  page('C1', [file('x', 'A.txt', 'draft')]);
  await unlinked.send('inspect', 0, { folder: 'dropbox', client }, true);
  assert.equal(cursors.length, 0);
  const { dir, send, restart } = await setup(t, undefined, client);
  await send('inspect', 0, { folder: 'dropbox' });
  const stage = join(dir, 'staging');
  assert.equal(fs.readdirSync(stage).length, 1);
  await restart();
  assert.deepEqual(fs.readdirSync(stage), []);
  const review = await send('inspect', 0, { folder: 'dropbox' });
  assert.equal(review.migration.count, 1);
  assert.deepEqual(cursors, [null, null]);
  await send('cancel');
  assert.deepEqual(fs.readdirSync(stage), []);
});
test('Dropbox holds a page on a changed revision during download and restores after paused cancellation', async (t) => {
  const { client, file, page, cursors, reads } = dropboxFixture();
  let pause;
  const { approve, send, restart } = await setup(
    t,
    (done, total) => {
      if (total && done === 2) pause?.abort();
    },
    client,
  );
  const a = file('a', 'A.txt', 'a'),
    b = file('b', 'B.txt', 'b');
  page('next', [a, b]);
  const metadata = client.metadata;
  let n = 0;
  client.metadata = async (id) =>
    ++n === 2 ? { ...a, rev: 'ffffffffffff' } : metadata(id);
  await send('inspect', 0, { folder: 'dropbox' });
  await approve({}, true);
  await send('cancel');
  client.metadata = metadata;
  await send('inspect', 0, { folder: 'dropbox' });
  pause = new AbortController();
  const partial = await approve({}, false, pause.signal);
  assert.equal(partial.migration.completed, 2);
  await restart();
  await send('cancel');
  const again = await send('inspect', 0, { folder: 'dropbox' });
  assert.equal(again.migration.count, 1);
  assert.equal(again.migration.incoming.unchanged, 1);
  assert.deepEqual(cursors, [null, null, null]);
  const done = await approve();
  assert.equal(done.rows.filter((r) => r.title === 'A.txt').length, 1);
  assert.equal(done.rows.filter((r) => r.title === 'B.txt').length, 1);
  assert.deepEqual(reads, ['id:a', 'id:a', 'id:b', 'id:b']);
});

test('Dropbox expiry after a verified copy pauses the next cached original and permits offline Stop', async (t) => {
  const { client, file, page, reads, cursors } = dropboxFixture();
  let copying = false;
  const { approve, send, restart, base } = await setup(
    t,
    (done) => {
      if (copying && done === 2) client.closed = true;
    },
    client,
  );
  page('next', [file('a', 'A.txt', 'first'), file('b', 'B.txt', 'second')]);
  await send('inspect', 0, { folder: 'dropbox' });
  copying = true;
  const paused = await approve({}, true);
  assert.equal(paused.migration.verified, 1);
  assert.deepEqual(paused.migration.names, []);
  assert.equal(paused.migration.cloud.review, undefined);
  assert.equal(
    paused.rows.some((row) => row.title === 'B.txt'),
    false,
  );
  assert.deepEqual(reads, ['id:a', 'id:b']);
  const account = client.account;
  let probes = 0;
  client.account = async () => {
    probes++;
    throw Error('offline');
  };
  await restart();
  const stopped = await send('cancel');
  const index = stopped.rows.findIndex((row) => row.title === 'A.txt');
  await restart();
  const target = join(base, 'recovered.txt');
  await send('export', index, url(target));
  assert.equal(fs.readFileSync(target, 'utf8'), 'first');
  const { receipt } = await send('transferHistory', 0, { index: 0 });
  assert.equal(receipt.stopped, true);
  assert.equal(receipt.verifiedBytes, 5);
  assert.equal(receipt.remaining, 1);
  assert.equal(probes, 0);
  client.account = account;
  client.closed = false;
  const fresh = await send('inspect', 0, { folder: 'dropbox' });
  assert.deepEqual(cursors, [null, null]);
  assert.equal(fresh.migration.count, 1);
  assert.equal(fresh.migration.incoming.unchanged, 1);
  await send('cancel');
});

test('expiry on the last streamed manifest chunk blocks create until authorized replay', async (t) => {
  const { client, file, page, reads } = dropboxFixture();
  const { approve, send, restart } = await setup(t, undefined, client);
  const bytes = Buffer.alloc(1024 * 1024 + 1, 73);
  page('next', [file('a', 'Clip.mp4', bytes)]);
  await send('inspect', 0, { folder: 'dropbox' });
  const proto = require(api).LocalGraphRuntime.prototype;
  const create = proto.createCrux;
  const hook = t.mock.method(
    proto,
    'createCrux',
    function (input, folder, store) {
      if (input.title !== 'Clip.mp4')
        return create.call(this, input, folder, store);
      return create.call(this, input, folder, {
        ...store,
        async *chunks(key, size) {
          let seen = 0;
          for await (const part of store.chunks(key, size)) {
            seen += part.length;
            if (seen === bytes.length) client.closed = true;
            yield part;
          }
        },
      });
    },
  );
  const paused = await approve({}, true);
  hook.mock.restore();
  assert.equal(client.closed, true);
  assert.equal(paused.migration.verified, 0);
  assert.equal(
    paused.rows.some((r) => r.title === 'Clip.mp4'),
    false,
  );
  await restart();
  await send('migrate', 0, null, true);
  client.closed = false;
  const done = await send('migrate');
  assert.equal(done.rows.filter((r) => r.title === 'Clip.mp4').length, 1);
  assert.deepEqual(reads, ['id:a']);
});

test('a changed Dropbox identity on the last checkpoint cannot publish a cursor or receipt', async (t) => {
  const { client, file, page, reads, cursors } = dropboxFixture();
  const identity = client.identity;
  let copying = false;
  const { approve, send, restart } = await setup(
    t,
    (done, total) => {
      if (copying && done === total)
        client.identity = 'dropbox:dbid:other:home:100';
    },
    client,
  );
  page('after', [file('a', 'A.txt', 'first')]);
  await send('inspect', 0, { folder: 'dropbox' });
  copying = true;
  const paused = await approve({}, true);
  assert.equal(paused.migration.verified, 1);
  assert.equal(paused.migration.cloud.review, undefined);
  assert.equal((await send('transferHistory', 0, { index: 0 })).total, 0);
  await restart();
  await send('migrate', 0, null, true);
  client.identity = identity;
  const resumed = await send('migrate');
  assert.equal(resumed.migration, null);
  assert.equal(resumed.rows.filter((r) => r.title === 'A.txt').length, 1);
  assert.equal((await send('transferHistory', 0, { index: 0 })).total, 1);
  assert.deepEqual(reads, ['id:a']);
  page('end', []);
  await send('inspect', 0, { folder: 'dropbox' });
  assert.deepEqual(cursors, [null, 'after']);
  await send('cancel');
});

test('Dropbox retries a failed SQLite cursor commit without duplicating the verified copy', async (t) => {
  const { client, file, page, cursors, reads } = dropboxFixture();
  const { approve, send, dir, restart } = await setup(t, undefined, client);
  page('after-one', [file('one', 'One.txt', 'first')]);
  await send('inspect', 0, { folder: 'dropbox' });
  // Interrupt just the cursor write in this disposable SQLite database.
  const Database = require('node:module').createRequire(join(api, 'index.js'))(
    'better-sqlite3',
  );
  const fixture = new Database(join(dir, 'files.db'), { fileMustExist: true });
  try {
    fixture.exec(`CREATE TRIGGER fail_cursor BEFORE INSERT ON settings
      WHEN NEW.key LIKE 'files:dropbox:1:%' BEGIN SELECT RAISE(ABORT,'fixture'); END;`);
    const stopped = await approve({}, true);
    assert.equal(stopped.migration.completed, 2);
    assert.equal(stopped.rows.filter((r) => r.title === 'One.txt').length, 1);
    assert.equal(
      fixture
        .prepare(
          "SELECT count(*) FROM settings WHERE key LIKE 'files:dropbox:1:%'",
        )
        .pluck()
        .get(),
      0,
    );
    fixture.exec('DROP TRIGGER fail_cursor');
  } finally {
    fixture.close();
  }
  await restart();
  const resumed = await send('migrate');
  assert.equal(resumed.migration, null);
  assert.equal(resumed.rows.filter((r) => r.title === 'One.txt').length, 1);
  page('after-two', [{ '.tag': 'deleted', path_lower: '/one.txt' }]);
  const removals = await send('inspect', 0, { folder: 'dropbox' });
  assert.equal(removals.migration.count, 0);
  await approve({}, true);
  const kept = await approve({ keepLocal: true });
  assert.equal(
    kept.rows.filter((r) => r.title === 'One.txt' && !r.trashed).length,
    1,
  );
  await restart();
  page('end', []);
  await send('inspect', 0, { folder: 'dropbox' });
  assert.deepEqual(reads, ['id:one']);
  assert.deepEqual(cursors, [null, 'after-one', 'after-two']);
  await send('cancel');
});

test('Dropbox downloads pause inside a stream, recheck completed bytes and retry only the interrupted original', async (t) => {
  const { client, file, page, reads, cursors } = dropboxFixture();
  const { send, approve, dir, restart } = await setup(t, undefined, client);
  page('after', [file('a', 'A.txt', 'keep'), file('b', 'B.txt', 'restart')]);
  const pause = new AbortController(),
    read = client.read;
  client.read = async (request) => {
    const result = await read(request);
    if (request.path === 'id:b')
      result.body = (async function* () {
        yield Buffer.from('rest');
        pause.abort();
        yield Buffer.from('art');
      })();
    return result;
  };
  const review = await send('inspect', 0, { folder: 'dropbox' });
  const stage = join(dir, 'staging', review.migration.cloud.review);
  assert.deepEqual(fs.readdirSync(join(stage, 'Dropbox')), []);
  const stopped = await approve({}, false, pause.signal);
  assert.equal(stopped.migration.cloud.downloading, true);
  assert.equal(stopped.rows.length, 27);
  assert.deepEqual(fs.readdirSync(join(stage, 'Dropbox')), ['A.txt']);
  assert.equal(fs.existsSync(join(stage, 'download.partial')), false);
  client.read = read;
  await restart();
  const local = join(stage, 'Dropbox', 'A.txt');
  fs.writeFileSync(local, 'oops');
  const damaged = await send('migrate', 0, null, true);
  assert.equal(damaged.rows.length, 27);
  assert.equal(fs.existsSync(local), false);
  assert.deepEqual(reads, ['id:a', 'id:b']);
  fs.writeFileSync(local, 'keep');
  fs.linkSync(local, join(stage, 'download.partial'));
  await restart();
  const finished = await send('migrate');
  assert.equal(finished.migration, null);
  assert.deepEqual(
    finished.rows.slice(-2).map((r) => r.title),
    ['A.txt', 'B.txt'],
  );
  assert.deepEqual(cursors, [null]);
  assert.deepEqual(reads, ['id:a', 'id:b', 'id:b']);
  assert.equal(fs.existsSync(stage), false);
});

test('Dropbox relists only after an explicit cursor reset, preserving the old checkpoint until accepted', async (t) => {
  const { client, file, page, reads, cursors } = dropboxFixture();
  const { send, approve, restart } = await setup(t, undefined, client);
  const a = file('a', 'A.txt', 'first');
  page('old', [a]);
  const inspect = () => send('inspect', 0, { folder: 'dropbox' });
  await inspect();
  await approve();
  const list = client.list;
  let code = 'MISSING_SCOPE';
  client.list = async (query) => {
    const result = await list(query);
    if (query.cursor === 'old')
      throw Object.assign(Error('private-account-details'), { code });
    return result;
  };
  page('new', [a, file('b', 'B.txt', 'new')], true);
  const denied = await send('inspect', 0, { folder: 'dropbox' }, true);
  assert.doesNotMatch(JSON.stringify(denied), /private-account-details/);
  assert.deepEqual(cursors, [null, 'old']);
  code = 'DROPBOX_CURSOR_RESET';
  const fresh = await inspect();
  assert.equal(fresh.migration.cloud.restarted, true);
  assert.equal(fresh.migration.incoming.unchanged, 1);
  assert.equal(fresh.migration.bytes, 3);
  await send('cancel');
  await restart();
  await inspect();
  assert.deepEqual(reads, ['id:a']);
  await approve();
  page('last', []);
  await inspect();
  assert.deepEqual(cursors, [null, 'old', 'old', null, 'old', null, 'new']);
  assert.deepEqual(reads, ['id:a', 'id:b']);
  await send('cancel');
});

test('Dropbox respects a local removal across case and Unicode spelling changes, a new provider ID and a moved original', async (t) => {
  const { client, page, file, reads, cursors } = dropboxFixture();
  const { send, approve, restart } = await setup(t, undefined, client);
  const review = () => send('inspect', 0, { folder: 'dropbox' });
  page('one', [file('old', 'Rain/Été.txt', 'saved')]);
  await review();
  const initial = await approve();
  const index = initial.rows.findIndex(
    (row, i) => i >= 27 && row.title === 'Été.txt',
  );
  assert.ok(index > 0);
  await send('rename', index, { title: 'Local.txt' });
  page('two', [
    { '.tag': 'deleted', path_lower: '/rain/été.txt' },
    file('old', 'Cloud/Water.txt', 'saved'),
  ]);
  const moved = await review();
  assert.equal(moved.migration.incoming.unchanged, 1);
  assert.equal(moved.migration.count, 0);
  assert.equal(
    (await approve({ keepLocal: true })).rows[index].title,
    'Local.txt',
  );
  await send('trash', initial.rows[index].parent);
  await restart();
  page('three', [
    file('new', 'RAIN/E\u0301TE\u0301.TXT', 'replacement'),
    file('old', 'Cloud/Water.txt', 'new version', 'abbccc12345'),
  ]);
  const held = await review();
  assert.equal(held.migration.count, 0);
  assert.equal(held.migration.incoming.held, 2);
  await approve({}, true);
  await approve({ keepLocal: true });
  assert.deepEqual(reads, ['id:old']);
  assert.deepEqual(cursors, [null, 'one', 'two']);
});

test('Dropbox keeps a mixed page pending when a cloud document needs a separate export', async (t) => {
  const { client, page, file, reads, cursors } = dropboxFixture();
  const { send, approve } = await setup(t, undefined, client);
  const draft = file('d', 'Document.paper', 'unavailable');
  const leaf = file('a', 'Photo.png', 'image');
  page('blocked', [leaf, { ...draft, is_downloadable: false }]);
  const blocked = await send('inspect', 0, { folder: 'dropbox' });
  assert.equal(blocked.migration.cloud.blocked, 1);
  assert.equal(blocked.migration.cloud.issue.kind, 'export');
  assert.equal(blocked.migration.cloud.issue.path, 'Document.paper');
  assert.equal(blocked.migration.count, 1);
  const refused = await approve({ keepLocal: true }, true);
  assert.match(refused.error, /separate export/);
  await send('cancel');
  assert.deepEqual(reads, []);
  page('next', [leaf]);
  await send('inspect', 0, { folder: 'dropbox' });
  await approve();
  assert.deepEqual(cursors, [null, null]);
  assert.deepEqual(reads, ['id:a']);
});

test('Dropbox remembers approved moves across restart, respects Trash through replacements and follows local restores', async (t) => {
  const { client, file, page, reads, cursors } = dropboxFixture();
  const { send, approve, restart } = await setup(t, undefined, client);
  const inspect = () => send('inspect', 0, { folder: 'dropbox' });
  page('first', [file('a', 'One/Summer.txt', 'original')]);
  await inspect();
  const result = await approve();
  const row = result.rows.findIndex((r) => r.title === 'Summer.txt');
  assert.ok(row > 0);
  const parent = result.rows[row].parent;
  page('second', [file('a', 'Cloud/Été.txt', 'original')]);
  const moved = await inspect();
  assert.equal(moved.migration.count, 0);
  assert.deepEqual(moved.migration.cloud.issue, {
    kind: 'moved',
    path: 'Cloud/Été.txt',
    index: 0,
    total: 1,
  });
  await approve();
  await restart();
  page('repeat', [file('a', 'Cloud/Été.txt', 'original')]);
  const duplicate = await inspect();
  assert.equal(duplicate.migration.cloud.issue, undefined);
  await approve();
  await send('trash', parent);
  page('third', [
    file('b', 'CLOUD/E\u0301TE\u0301.txt', 'second'),
    file('c', 'Other.txt', 'other'),
  ]);
  const held = await inspect();
  assert.equal(held.migration.count, 1);
  assert.equal(held.migration.incoming.held, 1);
  assert.equal(held.migration.cloud.issue.kind, 'held');
  await approve({}, true);
  await approve({ keepLocal: true });
  await restart();
  page('fourth', [file('b', 'Last.txt', 'second')]);
  const follow = await inspect();
  assert.equal(follow.migration.incoming.held, 1);
  await approve({ keepLocal: true });
  assert.deepEqual(reads, ['id:a', 'id:c']);
  await send('trash', parent);
  page('fifth', [file('b', 'Last.txt', 'second')]);
  assert.equal((await inspect()).migration.count, 1);
  const restored = await approve();
  assert.equal(restored.rows[row].title, 'Summer.txt');
  assert.ok(restored.rows.some((r) => r.title === 'Last.txt'));
  assert.deepEqual(cursors, [
    null,
    'first',
    'second',
    'repeat',
    'third',
    'fourth',
  ]);
  assert.deepEqual(reads, ['id:a', 'id:c', 'id:b']);
});

test('Dropbox commits paths only with the reviewed cursor, even when the SQLite write fails', async (t) => {
  const { client, file, page, reads, cursors } = dropboxFixture();
  const { send, approve, restart, dir } = await setup(t, undefined, client);
  const inspect = () => send('inspect', 0, { folder: 'dropbox' });
  page('saved', [file('known', 'Old.txt', 'A')]);
  await inspect();
  const initial = await approve();
  const old = initial.rows.findIndex((r) => r.title === 'Old.txt');
  assert.ok(old > 0);
  page('dismissed', [file('known', 'Cancelled.txt', 'A')]);
  await inspect();
  await send('cancel');
  page('interrupted', [file('known', 'Rolled-back.txt', 'A')]);
  await inspect();
  const Database = require('node:module').createRequire(join(api, 'index.js'))(
    'better-sqlite3',
  );
  const fixture = new Database(join(dir, 'files.db'), { fileMustExist: true });
  try {
    fixture.exec(
      `CREATE TRIGGER stop_paths BEFORE INSERT ON settings WHEN NEW.key LIKE 'files:dropbox:1:%' BEGIN SELECT RAISE(ABORT,'fixture'); END;`,
    );
    await approve({}, true);
    fixture.exec('DROP TRIGGER stop_paths');
  } finally {
    fixture.close();
  }
  await restart();
  await send('trash', old);
  page('retry', [
    file('other', 'Rolled-back.txt', 'B'),
    file('two', 'Cancelled.txt', 'C'),
  ]);
  const next = await inspect();
  assert.equal(next.migration.incoming.held, 0);
  assert.equal(next.migration.count, 2);
  await approve();
  assert.deepEqual(cursors, [null, 'saved', 'saved', 'saved']);
  assert.deepEqual(reads, ['id:known', 'id:two', 'id:other']);
});

test('Dropbox bounds private review details to one issue and rejects stale, browser and out-of-range requests', async (t) => {
  const { client, page, file, reads, cursors } = dropboxFixture();
  const { send, approve } = await setup(t, undefined, client);
  const inspect = () => send('inspect', 0, { folder: 'dropbox' });
  const removed = Array.from({ length: 500 }, (_, i) => ({
    '.tag': 'deleted',
    path_lower: '/lost/item-' + i + '.jpg',
  }));
  page('private', removed);
  const first = await inspect();
  const { review, issue } = first.migration.cloud;
  assert.deepEqual(issue, {
    kind: 'removed',
    path: 'lost/item-0.jpg',
    index: 0,
    total: 500,
  });
  assert.doesNotMatch(JSON.stringify(first), /item-499|private|dbid:/);
  const issueAt = (index, fail = false, opts = {}) =>
    send('dropboxIssue', 0, { review, index }, fail, opts);
  const denied = await issueAt(1, true, { browser: true });
  assert.doesNotMatch(JSON.stringify(denied), /item-|private|lost|dbid:/);
  await issueAt(1, true, { revision: 'stale' });
  await issueAt(500, true);
  await issueAt(-1, true);
  await issueAt(1.1, true);
  const last = await issueAt(499);
  assert.equal(last.issue.path, 'lost/item-499.jpg');
  assert.deepEqual(Object.keys(last).sort(), ['issue', 'review', 'revision']);
  assert.equal(last.revision, first.revision);
  await send('cancel');
  page('another', [{ '.tag': 'deleted', path_lower: '/other.jpg' }]);
  await inspect();
  await issueAt(0, true);
  await approve({ keepLocal: true });
  page('bad', [file('a', 'same.jpg', 'x'), file('b', 'SAME.JPG', 'y')]);
  const collision = await send('inspect', 0, { folder: 'dropbox' }, true);
  assert.equal(collision.migration, null);
  page('gone', [
    file('a', 'gone.jpg', 'x'),
    { '.tag': 'deleted', path_lower: '/gone.jpg' },
  ]);
  const ambiguous = await send('inspect', 0, { folder: 'dropbox' }, true);
  assert.equal(ambiguous.migration, null);
  page('next', []);
  await inspect();
  await send('cancel');
  assert.deepEqual(cursors, [null, null, 'another', 'another', 'another']);
  assert.deepEqual(reads, []);
});

test('Dropbox refuses damaged name history before transfer, and replays it with a paused download', async (t) => {
  const { client, file, page, reads, cursors } = dropboxFixture();
  const { send, approve, restart, dir } = await setup(t, undefined, client);
  const inspect = () => send('inspect', 0, { folder: 'dropbox' });
  page('begin', [file('known', 'Before.txt', 'x')]);
  await inspect();
  const { rows } = await approve();
  const before = rows.findIndex((r) => r.title === 'Before.txt');
  assert.ok(before > 0);
  page('next', [file('known', 'After.txt', 'x'), file('new', 'New.txt', 'y')]);
  const plan = await inspect();
  const links = join(dir, 'staging', plan.migration.cloud.review, 'links');
  assert.doesNotMatch(fs.readFileSync(links, 'utf8'), /After|Before|known/);
  fs.writeFileSync(links, '[]');
  await approve({}, true);
  assert.deepEqual(reads, ['id:known']);
  await send('cancel');
  await inspect();
  const pause = new AbortController();
  pause.abort();
  const stopped = await approve({}, false, pause.signal);
  assert.ok(stopped.migration.started);
  await restart();
  const done = await send('migrate');
  assert.equal(done.migration, null);
  await send('trash', before);
  page('final', [file('replacement', 'After.txt', 'z')]);
  assert.equal((await inspect()).migration.incoming.held, 1);
  await approve({ keepLocal: true });
  assert.deepEqual(cursors, [null, 'begin', 'begin', 'next']);
  assert.deepEqual(reads, ['id:known', 'id:new']);
});

test('Dropbox defers only with explicit approval and separates the local report by account and namespace', async (t) => {
  const { client, page, file, reads, cursors } = dropboxFixture();
  const { send, approve, restart, dir } = await setup(t, undefined, client);
  const inspect = () => send('inspect', 0, { folder: 'dropbox' });
  const report = (index = 0, fail = false, opts = {}) =>
    send('dropboxExports', 0, { index }, fail, opts);
  const doc = (id, path) => ({
    ...file(id, path, 'not downloadable'),
    is_downloadable: false,
  });
  const records = [
    doc('x', 'Notes/Été.paper'),
    doc('y', 'Books/Novel.paper'),
    file('z', 'Dawn.jpg', 'dawn'),
  ];
  page('first', records, true);
  let review = await inspect();
  assert.equal(review.migration.count, 1);
  assert.equal(review.migration.cloud.blocked, 2);
  assert.equal(review.migration.cloud.more, true);
  await approve({}, true);
  await approve({ deferExports: 1 }, true);
  await send('cancel');
  assert.deepEqual(reads, []);
  assert.equal((await report()).total, 0);
  page('first', records, true);
  review = await inspect();
  const outcomes = join(
    dir,
    'staging',
    review.migration.cloud.review,
    'outcomes',
  );
  fs.writeFileSync(outcomes, '[]');
  await approve({ deferExports: 2 }, true);
  await send('cancel');
  assert.deepEqual(reads, []);
  assert.equal((await report()).total, 0);
  await inspect();
  const closed = await approve({ deferExports: 2 });
  assert.equal(closed.migration, null);
  assert.equal(closed.rows.filter((r) => r.title === 'Dawn.jpg').length, 1);
  assert.equal(
    closed.rows.some((r) => r.title.endsWith('.paper')),
    false,
  );
  await restart();
  const next = await report();
  assert.deepEqual(next.issue, {
    kind: 'pending',
    path: 'Books/Novel.paper',
    index: 0,
    total: 2,
  });
  assert.deepEqual(Object.keys(next).sort(), ['issue', 'revision', 'total']);
  assert.equal((await report(1)).issue.path, 'Notes/Été.paper');
  await report(2, true);
  await report(-1, true);
  await report(1.5, true);
  await report(0, true, { revision: 'bad' });
  const denied = await report(0, true, { browser: true });
  assert.doesNotMatch(JSON.stringify(denied), /Novel|Été/);
  const original = client.identity;
  client.identity = 'dropbox:dbid:different:home:100';
  assert.equal((await report()).total, 0);
  client.identity = 'dropbox:dbid:synthetic:home:101';
  assert.equal((await report()).total, 0);
  client.identity = original;
  assert.equal((await report()).total, 2);
  page('more', [file('new', 'Second.txt', 'page two')]);
  await inspect();
  await approve();
  assert.deepEqual(reads, ['id:z', 'id:new']);
  assert.deepEqual(cursors, [null, null, null, 'first']);
  assert.equal((await report()).total, 2);
});

test('Dropbox keeps deferred documents outstanding across removal, replacement, reappearance, cursor failure and verified copy', async (t) => {
  const { client, page, file, reads, cursors } = dropboxFixture();
  const { send, approve, restart, dir } = await setup(t, undefined, client);
  const inspect = () => send('inspect', 0, { folder: 'dropbox' });
  const report = (index = 0) => send('dropboxExports', 0, { index });
  const doc = (path) => ({
    ...file('old', path, 'cloud'),
    is_downloadable: false,
  });
  const Database = require('node:module').createRequire(join(api, 'index.js'))(
    'better-sqlite3',
  );
  async function stopCursor(options) {
    const fixture = new Database(join(dir, 'files.db'), {
      fileMustExist: true,
    });
    try {
      fixture.exec(
        "CREATE TRIGGER stop_export_cursor BEFORE INSERT ON settings WHEN NEW.key LIKE 'files:dropbox:1:%' BEGIN SELECT RAISE(ABORT,'fixture'); END;",
      );
      await approve(options, true);
      fixture.exec('DROP TRIGGER stop_export_cursor');
    } finally {
      fixture.close();
    }
  }
  page('a', [doc('Research/Trees.paper')]);
  await inspect();
  await stopCursor({ deferExports: 1 });
  await restart();
  assert.equal((await report()).total, 0);
  await inspect();
  await approve({ deferExports: 1 });
  await restart();
  assert.equal((await report()).issue.kind, 'pending');
  page('b', [
    { '.tag': 'deleted', path_lower: '/research' },
    file('another', 'Research/Trees.paper', 'other'),
  ]);
  await inspect();
  await approve({ keepLocal: true });
  await restart();
  assert.equal((await report()).issue.kind, 'unavailable');
  page('c', [doc('Moved/Oak.paper')]);
  await inspect();
  await approve({ deferExports: 1 });
  assert.deepEqual((await report()).issue, {
    kind: 'pending',
    path: 'Moved/Oak.paper',
    index: 0,
    total: 1,
  });
  page('d', [file('old', 'Moved/Oak.txt', 'verified')]);
  await inspect();
  await stopCursor({});
  await restart();
  const result = await send('migrate');
  assert.equal(result.rows.filter((r) => r.title === 'Oak.txt').length, 1);
  assert.equal((await report()).total, 0);
  assert.deepEqual(reads, ['id:another', 'id:old']);
  assert.deepEqual(cursors, [null, null, 'a', 'b', 'c']);
});

test('Dropbox lists deferred documents in bounded replies and never treats a local exclusion as a verified download', async (t) => {
  const { client, page, file, reads } = dropboxFixture();
  const { send, approve, restart } = await setup(t, undefined, client);
  const inspect = () => send('inspect', 0, { folder: 'dropbox' });
  const report = (index = 0) => send('dropboxExports', 0, { index });
  page('initial', [file('held', 'Z.txt', 'a')]);
  await inspect();
  const initial = await approve();
  const index = initial.rows.findIndex((r) => r.title === 'Z.txt');
  assert.ok(index > 0);
  await send('trash', index);
  const docs = Array.from({ length: 499 }, (_, i) => ({
    ...file('id' + i, 'Research/Note-' + i + '.paper', ''),
    is_downloadable: false,
  }));
  page('all', [
    ...docs,
    { ...file('held', 'Z.paper', 'cloud'), is_downloadable: false },
  ]);
  await inspect();
  await approve({ deferExports: 500 });
  await restart();
  const last = await report(499);
  assert.equal(last.total, 500);
  assert.equal(last.issue.path, 'Z.paper');
  assert.ok(JSON.stringify(last).length < 256);
  page('again', [file('held', 'Z.txt', 'new version', 'aaaaa123456')]);
  const retry = await inspect();
  assert.equal(retry.migration.incoming.held, 1);
  await approve({ keepLocal: true });
  assert.equal((await report(499)).issue.kind, 'held');
  await send('trash', index);
  page('earlier', [file('held', 'Z.txt', 'a')]);
  assert.equal((await inspect()).migration.incoming.unchanged, 1);
  await approve();
  await restart();
  assert.equal((await report(499)).issue.kind, 'verify');
  assert.deepEqual(reads, ['id:held']);
});

test('transfer history counts verified files and bytes once across replay, excluding folders and hidden items', async (t) => {
  const { source, send, restart } = await setup(t, (i) => {
    if (i === 2) throw Error('interrupt');
  });
  const activity = (index = 0) => send('transferHistory', 0, { index });
  assert.equal((await activity()).total, 0);
  fs.writeFileSync(join(source, 'a.txt'), 'rain');
  fs.writeFileSync(join(source, 'b.txt'), 'fog');
  fs.writeFileSync(join(source, '.private'), 'secret');
  await send('inspect', 0, { folder: 'export', urls: [url(source)] });
  const partial = await send('migrate', 0, null, true);
  assert.equal(partial.migration.verified, 1);
  assert.equal(partial.migration.verifiedBytes, 4);
  await restart();
  assert.equal((await activity()).total, 0);
  await send('migrate');
  await restart();
  const entry = await activity();
  assert.equal(entry.total, 1);
  assert.equal(entry.receipt.verified, 2);
  assert.equal(entry.receipt.verifiedBytes, 7);
  assert.equal(entry.receipt.excluded, 1);
  assert.equal(entry.receipt.source, 'Export folder');
  assert.equal(entry.receipt.stopped, false);
  assert.ok(entry.receipt.time > 0);
  assert.doesNotMatch(
    JSON.stringify(entry),
    /private|samples|rain|txt|secret|\.db/,
  );
  await send('inspect', 0, { folder: 'export', urls: [url(source)] });
  await send('cancel');
  assert.deepEqual(await activity().then((x) => x.receipt), entry.receipt);
  await send('transferHistory', 0, { index: 0 }, true, { browser: true });
  await send('transferHistory', 1, { index: 0 }, true);
  await send('transferHistory', 0, { index: 0 }, true, { revision: 'stale' });
  for (const index of [-1, 1, '0', 0.5, 100])
    await send('transferHistory', 0, { index }, true);
});
test('stopped export omits inventory issues even at the last verified file', async (t) => {
  const { source, send, restart } = await setup(t, (done, total) => {
    if (done === total) throw Error('interrupted before receipt');
  });
  fs.writeFileSync(join(source, 'list.m3u'), 'missing.mp3\n');
  await send('inspect', 0, { folder: 'export', urls: [url(source)] });
  const paused = await send('migrate', 0, null, true);
  assert.equal(paused.migration.verified, 1);
  assert.equal(paused.migration.reconciliation.unmatchedTracks, 1);
  await restart();
  await send('cancel');
  await restart();
  const { receipt } = await send('transferHistory', 0, { index: 0 });
  assert.equal(receipt.stopped, true);
  assert.equal(receipt.remaining, 0);
  assert.equal(receipt.metadataIssues, undefined);
});

test('receipt metadata issues accept only bounded counts and never export private details', async (t) => {
  const { source, base, dir, send } = await setup(t);
  fs.writeFileSync(join(source, 'list.m3u'), 'missing.mp3\n');
  await send('inspect', 0, { folder: 'export', urls: [url(source)] });
  await send('migrate');
  const Database = require('node:module').createRequire(join(api, 'index.js'))(
    'better-sqlite3',
  );
  const db = new Database(join(dir, 'files.db'), { fileMustExist: true });
  try {
    const stored = JSON.parse(
      db.prepare('SELECT report FROM files_transfer_receipts').pluck().get(),
    );
    const history = async (overrides, fail = false) => {
      db.prepare('UPDATE files_transfer_receipts SET report=?').run(
        JSON.stringify({ ...stored, ...overrides }),
      );
      return send('transferHistory', 0, { index: 0 }, fail);
    };
    const valid = {
      missingPhotos: 0,
      ambiguousPhotos: 0,
      unmatchedTracks: 1,
      unread: 0,
    };
    assert.deepEqual(stored.metadataIssues, valid);
    for (const overrides of [
      { metadataIssues: undefined },
      { stopped: true },
      { remaining: 1 },
      { unconfirmed: true },
      { source: 'Web import' },
      ...[
        { missingPhotos: 1 },
        { unread: -1 },
        { ambiguousPhotos: 0.5 },
        { unread: '1' },
        { unmatchedTracks: 513 },
        { unmatchedTracks: Number.MAX_SAFE_INTEGER + 1 },
        { missingPhotos: { title: 'private.jpg' } },
        { unread: null },
      ].map((item) => ({ metadataIssues: { ...valid, ...item } })),
    ]) {
      const { receipt } = await history(overrides);
      assert.equal(receipt.verified, 1);
      assert.equal(receipt.metadataIssues, undefined);
    }
    const result = await history({
      path: 'private.jpg',
      futureIndex: { original: 'private.jpg' },
      metadataIssues: { ...valid, path: 'private.jpg' },
    });
    assert.deepEqual(result.receipt.metadataIssues, valid);
    assert.doesNotMatch(JSON.stringify(result), /private\.jpg|futureIndex/);
    const dest = join(base, 'report.json');
    await send('saveReceipt', 0, {
      index: 0,
      stamp: result.stamp,
      url: url(dest),
    });
    assert.deepEqual(JSON.parse(fs.readFileSync(dest, 'utf8')), {
      version: 1,
      receipt: result.receipt,
    });
    for (const fields of [
      { source: 'private.jpg' },
      { verifiedBytes: { filename: 'private.jpg' } },
      { more: 'private.jpg' },
      { stopped: 'private.jpg' },
      { unconfirmed: 'private.jpg' },
      { time: -1 },
    ]) {
      const reply = await history(fields, true);
      assert.equal(reply.receipt, undefined);
      assert.doesNotMatch(JSON.stringify(reply), /private\.jpg/);
    }
  } finally {
    db.close();
  }
});

test('transfer history keeps a partial receipt only for a stopped transfer', async (t) => {
  const { source, send, restart } = await setup(t, () => {
    throw Error('interrupt');
  });
  const urls = ['a', 'b'].map((name) => {
    const path = join(source, name);
    fs.writeFileSync(path, 'rain');
    return url(path);
  });
  await send('inspect', 0, { folder: false, urls });
  await send('cancel');
  assert.equal((await send('transferHistory', 0, { index: 0 })).total, 0);
  await send('inspect', 0, { folder: false, urls });
  await send('migrate', 0, null, true);
  await restart();
  await send('cancel');
  await restart();
  const { receipt } = await send('transferHistory', 0, { index: 0 });
  assert.equal(receipt.stopped, true);
  assert.equal(receipt.verified, 1);
  assert.equal(receipt.verifiedBytes, 4);
  assert.equal(receipt.remaining, 1);
});

test('transfer history rolls back with the cloud cursor when retiring the job fails', async (t) => {
  const { client, file, page, reads, cursors } = dropboxFixture();
  const { send, dir, approve, restart } = await setup(t, undefined, client);
  page('after', [file('one', 'Secret.txt', 'one')]);
  await send('inspect', 0, { folder: 'dropbox' });
  const Database = require('node:module').createRequire(join(api, 'index.js'))(
    'better-sqlite3',
  );
  const db = new Database(join(dir, 'files.db'), { fileMustExist: true });
  try {
    db.exec(`CREATE TRIGGER refuse_retirement BEFORE DELETE ON settings WHEN OLD.key='files:migrate:1'
   BEGIN SELECT RAISE(ABORT,'interrupted'); END;`);
    const partial = await approve({}, true);
    assert.equal(partial.migration.verified, 1);
    assert.equal((await send('transferHistory', 0, { index: 0 })).total, 0);
    assert.equal(
      db
        .prepare(
          "SELECT count(*) FROM settings WHERE key LIKE 'files:dropbox:1:%'",
        )
        .pluck()
        .get(),
      0,
    );
    db.exec('DROP TRIGGER refuse_retirement');
  } finally {
    db.close();
  }
  await restart();
  await send('migrate');
  await restart();
  const entry = await send('transferHistory', 0, { index: 0 });
  assert.equal(entry.total, 1);
  assert.equal(entry.receipt.source, 'Dropbox');
  assert.equal(entry.receipt.verified, 1);
  assert.equal(entry.receipt.verifiedBytes, 3);
  page('after', []);
  await send('inspect', 0, { folder: 'dropbox' });
  await approve();
  assert.equal((await send('transferHistory', 0, { index: 0 })).total, 2);
  assert.deepEqual(reads, ['id:one']);
  assert.deepEqual(cursors, [null, 'after']);
});

test('transfer history keeps the newest 100 batches per owner and no source paths', async (t) => {
  const { client, page } = dropboxFixture();
  const { send, dir, approve, restart } = await setup(t, undefined, client);
  const get = (index) => send('transferHistory', 0, { index });
  for (let i = 0; i < 101; i++) {
    page(
      'page' + i,
      i === 0 ? [{ '.tag': 'deleted', path_lower: '/private.txt' }] : [],
    );
    await send('inspect', 0, { folder: 'dropbox' });
    await approve({ keepLocal: true });
    if (i === 0) assert.equal((await get(0)).receipt.removed, 1);
  }
  await restart();
  const oldest = await get(99);
  assert.equal(oldest.total, 100);
  assert.equal(oldest.receipt.removed, 0);
  const Database = require('node:module').createRequire(join(api, 'index.js'))(
    'better-sqlite3',
  );
  const db = new Database(join(dir, 'files.db'), { fileMustExist: true });
  try {
    const raw = db.prepare('SELECT * FROM files_transfer_receipts').all();
    assert.equal(raw.length, 100);
    assert.doesNotMatch(
      JSON.stringify(raw),
      /private|page[0-9]|\.txt|cursor|remote/,
    );
    db.prepare(
      "INSERT INTO files_transfer_receipts(owner,job,report) VALUES ('someone-else','other','{}')",
    ).run();
    assert.equal((await get(0)).total, 100);
    assert.equal((await get(0)).receipt.source, 'Dropbox');
  } finally {
    db.close();
  }
});

test('transfer history exports only the selected receipt, never a name, credential or writable Garden path', async (t) => {
  const { client, file, page } = dropboxFixture();
  const { send, base, dir, approve, restart } = await setup(
    t,
    undefined,
    client,
  );
  page('private-cursor', [file('secret', 'My Secret.txt', 'private')]);
  await send('inspect', 0, { folder: 'dropbox' });
  await approve();
  const result = await send('transferHistory', 0, { index: 0 });
  const dest = join(base, 'test.json');
  const save = (path, fail = true, override = {}, index = 0) =>
    send(
      'saveReceipt',
      0,
      { index, stamp: result.stamp, url: url(path) },
      fail,
      override,
    );
  await save(dest, true, { browser: true });
  await save(join(dir, 'test.json'));
  assert.equal(fs.existsSync(join(dir, 'test.json')), false);
  await save(join(base, 'test.html'));
  await save(dest, true, {
    value: { index: 0, stamp: 'other', url: url(dest) },
  });
  assert.equal(fs.existsSync(dest), false);
  await save(dest, false);
  const data = fs.readFileSync(dest, 'utf8');
  assert.deepEqual(JSON.parse(data), { version: 1, receipt: result.receipt });
  assert.doesNotMatch(
    data,
    /Secret|private|cursor|samples|stamp|staging|\.txt|token/,
  );
  fs.writeFileSync(dest, 'keep');
  await save(dest);
  assert.equal(fs.readFileSync(dest, 'utf8'), 'keep');
  page('second', []);
  await send('inspect', 0, { folder: 'dropbox' });
  await approve();
  await restart();
  await save(join(base, 'stale.json'));
  assert.equal(fs.existsSync(join(base, 'stale.json')), false);
  await save(join(base, 'older.json'), false, {}, 1);
  assert.equal(fs.readFileSync(join(base, 'older.json'), 'utf8'), data);
});

// Simulate another command changing an original through the same local
// API. The Files editor itself accepts notes only.
function originalWriter(t) {
  // create() only prepares the empty schema. Edit through the live owner.
  const opened = t.mock.method(require(api).LocalGraphRuntime, 'open');
  return async (dir, id, text) => {
    const db = await opened.mock.calls.findLast(
      (call) => call.arguments[0] === join(dir, 'files.db'),
    ).result;
    const store = require('./object-store.cjs').blobStore(api, dir, '2');
    try {
      const expected = await db.fileContentHead(id);
      const { entry } = await db.lookupFileContent(
        { cruxId: id, expected, path: 'original' },
        store,
      );
      const bytes = Buffer.from(text);
      const fingerprint = require('node:crypto')
        .createHash('sha256')
        .update(bytes)
        .digest('hex');
      await db.editFileContent(
        {
          cruxId: id,
          expected,
          changes: [
            { put: { ...entry, fingerprint, size: bytes.length }, bytes },
          ],
        },
        store,
      );
    } finally {
      store.close();
    }
  };
}
test('change review compares local edits, moves and tags against a renamed Dropbox source and links the next copy', async (t) => {
  const changeOriginal = originalWriter(t);
  const { client, file, page, reads } = dropboxFixture();
  const { send, dir, base, approve, get, restart } = await setup(
    t,
    undefined,
    client,
  );
  const inspect = async () =>
    (await send('inspect', 0, { folder: 'dropbox' })).migration;
  page('first', [file('file', 'A.txt', 'first')]);
  await inspect();
  const first = (await approve()).rows.findIndex(
    (row) => row.title === 'A.txt',
  );
  const id = get(first).id;
  await send('rename', first, { title: 'My draft.txt' });
  await send('move', first, 1);
  await send('syncTags', first, { labels: ['private'] });
  await changeOriginal(dir, id, 'local');
  await restart();
  page('second', [file('file', 'B.txt', 'second', 'abcdef12346')]);
  const review = await inspect();
  const local = review.cloud.issue.local;
  assert.equal(local.id, id);
  assert.equal(local.title, 'My draft.txt');
  assert.equal(local.folder, get(1).title);
  assert.ok(local.renamed && local.moved && local.edited && local.tagged);
  assert.equal(local.bytes, 5);
  assert.equal(review.conflicts, 1);
  assert.doesNotMatch(
    JSON.stringify(review),
    /private|dbid|sha256|staging|stamp/,
  );
  await approve({}, true);
  await approve({ preserve: 2 }, true);
  assert.equal(reads.length, 1);
  const copied = await approve({ preserve: 1 });
  const b = copied.rows.findIndex((r) => r.title === 'B.txt');
  assert.notEqual(copied.rows[b].id, id);
  const nextId = get(b).id;
  await send('export', first, url(join(base, 'one')));
  await send('export', b, url(join(base, 'two')));
  assert.equal(fs.readFileSync(join(base, 'one'), 'utf8'), 'local');
  assert.equal(fs.readFileSync(join(base, 'two'), 'utf8'), 'second');
  assert.equal(
    (await send('transferHistory', 0, { index: 0 })).receipt.conflicts,
    1,
  );
  await restart();
  page('third', [file('file', 'C.txt', 'third', 'abcdef12347')]);
  const third = await inspect();
  assert.equal(third.cloud.issue.local.id, nextId);
  assert.equal(third.cloud.issue.local.edited, false);
  assert.equal(third.cloud.issue.local.moved, false);
  await approve();
});
test('change review catches an edit made during approval and does not advance the cursor or download', async (t) => {
  const changeOriginal = originalWriter(t);
  const { client, file, page, reads, cursors } = dropboxFixture();
  const { send, dir, approve, restart } = await setup(t, undefined, client);
  const inspect = async () =>
    (await send('inspect', 0, { folder: 'dropbox' })).migration;
  page('first', [file('file', 'Tide.txt', 'first')]);
  await inspect();
  const id = (await approve()).rows.find((row) => row.title === 'Tide.txt').id;
  page('second', [file('file', 'Tide.txt', 'second', 'abcdef12346')]);
  await inspect();
  await changeOriginal(dir, id, 'local edit');
  const refused = await approve({}, true);
  assert.match(refused.error, /local copy changed/i);
  assert.equal(reads.length, 1);
  await send('cancel');
  await restart();
  assert.equal((await inspect()).conflicts, 1);
  assert.deepEqual(cursors, [null, 'first', 'first']);
  await approve({ preserve: 1 });
});
test('change review pages through a large folder without sending the full change list', async (t) => {
  const changeOriginal = originalWriter(t);
  const { source, send, dir } = await setup(t);
  const set = (text) => {
    for (let i = 0; i < 270; i++)
      fs.writeFileSync(
        join(source, 'item-' + String(i).padStart(3, '0') + '.txt'),
        text + i,
      );
  };
  const inspect = async () =>
    (await send('inspect', 0, { folder: 'incoming', urls: [url(source)] }))
      .migration;
  set('first');
  await inspect();
  const rows = (await send('migrate')).rows;
  const id = rows.find((r) => r.title === 'item-269.txt').id;
  await changeOriginal(dir, id, 'local only');
  set('second');
  const review = await inspect();
  const { issue, review: token } = review.folderReview;
  assert.equal(issue.total, 270);
  assert.equal(issue.index, 0);
  assert.equal(issue.local.edited, true);
  assert.equal(issue.local.id, id);
  assert.equal(review.conflicts, 1);
  assert.ok(JSON.stringify(review).length < 4096);
  const page = (index, fail = false, override = {}, review = token) =>
    send('folderChange', 0, { review, index }, fail, override);
  await page(270, true);
  await page(0, true, { browser: true });
  await page(1, true, {}, 'stale');
  const last = (await page(269)).issue;
  assert.equal(last.path, 'item-268.txt');
  assert.equal(last.local.edited, false);
  assert.equal((await page(1)).issue.path, 'item-000.txt');
  await send('migrate', 0, null, true);
  await send('migrate', 0, { approve: token, preserve: 1 });
  await page(1, true);
  assert.equal((await inspect()).count, 0);
});
test('change review blocks a local edit during download even after a restart', async (t) => {
  const changeOriginal = originalWriter(t);
  const { client, file, page, reads, cursors } = dropboxFixture();
  const { send, dir, approve, restart } = await setup(t, undefined, client);
  const inspect = async () =>
    (await send('inspect', 0, { folder: 'dropbox' })).migration;
  page('first', [file('file', 'Wave.txt', 'old')]);
  await inspect();
  const initial = await approve();
  const id = initial.rows.find((row) => row.title === 'Wave.txt').id;
  page('second', [file('file', 'Wave.txt', 'new', 'abcdef12346')]);
  await inspect();
  const read = client.read;
  client.read = async (input) => {
    client.read = read;
    await changeOriginal(dir, id, 'a local update');
    return read(input);
  };
  const refused = await approve({}, true);
  assert.match(refused.error, /local copy changed/i);
  assert.equal(refused.rows.length, initial.rows.length);
  await restart();
  const replay = await send('migrate', 0, null, true);
  assert.match(replay.error, /local copy changed/i);
  assert.equal(reads.length, 2);
  await send('cancel');
  assert.equal((await inspect()).conflicts, 1);
  assert.deepEqual(cursors, [null, 'first', 'first']);
  await approve({ preserve: 1 });
});

test('source check counts only linked local versions, held ancestors and unresolved exports offline', async (t) => {
  const changeOriginal = originalWriter(t);
  const { client, file, page, reads, cursors } = dropboxFixture();
  const { send, dir, approve, restart } = await setup(t, undefined, client);
  const inspect = () => send('inspect', 0, { folder: 'dropbox' });
  const history = (index) => send('transferHistory', 0, { index });
  page(
    'one',
    [
      file('file', 'Private.txt', 'v1'),
      file('other', 'Other.txt', 'rain'),
      { ...file('doc', 'Unresolved.paper', 'doc'), is_downloadable: false },
    ],
    true,
  );
  await inspect();
  const original = await approve({ deferExports: 1 });
  const local = original.rows.find((row) => row.title === 'Private.txt');
  const other = original.rows.findIndex((row) => row.title === 'Other.txt');
  await changeOriginal(dir, local.id, 'local');
  const receipt = await history(0);
  const selection = { index: 0, stamp: receipt.stamp };
  assert.ok(receipt.checkable);
  const check = (value = selection, fail = false, override = {}, signal) =>
    send('checkCopies', 0, value, fail, override, signal);
  const { copies: first, checkId } = await check();
  const item = { checkId, state: 'edited', index: 0 };
  const detail = async (value, fail = false, override) =>
    send('checkedCopy', 0, value, fail, override);
  const { copy } = await detail(item);
  assert.equal(copy.id, local.id);
  assert.equal(copy.title, 'Private.txt');
  assert.equal(copy.total, 1);
  assert.ok(copy.folder);
  assert.doesNotMatch(JSON.stringify(copy), /dbid|sha256|file:|[a-f0-9]{64}/);
  await detail(item, true, { browser: true });
  await detail(item, true, { revision: 'other' });
  await send('checkedCopy', other, item, true);
  for (const invalid of [
    { state: 'held' },
    { index: -1 },
    { index: 0.5 },
    { index: 1 },
    { index: '0' },
    { expectedId: 'bad' },
    { checkId: 'other' },
  ])
    await detail({ ...item, ...invalid }, true);
  await changeOriginal(dir, local.id, 'changed again');
  await detail(item, true);
  const nextCheck = await check();
  await detail(item, true);
  const current = { ...item, checkId: nextCheck.checkId };
  assert.equal((await detail(current)).copy.id, local.id);
  assert.equal(first.pending, 1);
  assert.equal(first.edited, 1);
  assert.equal(first.more, true);
  assert.equal(first.verified, 1);
  assert.equal(first.verifiedBytes, 4);
  await check(selection, true, { browser: true });
  await check({ ...selection, stamp: 'bad' }, true);
  await check(selection, true, { revision: 'bad' });
  await send('checkCopies', other, selection, true);
  await send('trash', other);
  await detail(current, true);
  page('two', [file('file', 'Spring.txt', 'v2', 'abcdef12346')]);
  await inspect();
  await check(selection, true);
  await approve({ preserve: 1 });
  await restart();
  client.account = async () => {
    throw Error('offline');
  };
  await check(selection, true);
  const older = { ...selection, index: 1 };
  const { copies: state, checkId: offline } = await check(older);
  assert.equal((await detail({ ...item, checkId: offline })).copy.id, local.id);
  assert.equal(
    (await detail({ ...item, checkId: offline, state: 'verified' })).copy.title,
    'Spring.txt',
  );
  await detail(
    { ...item, checkId: offline, state: 'verified', index: 1 },
    true,
  );
  assert.equal(state.batches, 2);
  assert.equal(state.linked, 3);
  assert.equal(state.objects, 2);
  assert.equal(state.more, false);
  assert.equal(state.verified, 1);
  assert.equal(state.held, 1);
  assert.equal(state.edited, 1);
  assert.equal(state.pending, 1);
  assert.equal(state.unreadable, 0);
  assert.equal(state.missing, 0);
  assert.deepEqual(reads, ['id:other', 'id:file', 'id:file']);
  assert.deepEqual(cursors, [null, 'one']);
  assert.doesNotMatch(
    JSON.stringify([state, receipt]),
    /Private|Unresolved|Other|dbid|\.txt|\.paper|[a-f0-9]{64}.*[a-f0-9]{64}/,
  );
  assert.deepEqual((await history(1)).receipt, receipt.receipt);
});
test('source check verifies a restored folder offline, detects corrupt packed bytes and missing streamed media, and never repairs', async (t) => {
  const base = temp(t),
    dir = join(base, 'profile'),
    source = join(base, 'folder');
  fs.mkdirSync(source);
  fs.mkdirSync(dir);
  const music = Buffer.alloc(2 * 1024 ** 2, 7);
  fs.writeFileSync(join(source, 'tune.wav'), music);
  fs.writeFileSync(join(source, 'story.txt'), 'water');
  const hash = (bytes) =>
    require('node:crypto').createHash('sha256').update(bytes).digest('hex');
  const own = async (profile) => {
    const owner = await openFiles(api, profile, undefined, undefined, true);
    let data = await owner.request({ op: 'read' });
    return {
      close: () => owner.close(),
      async send(op, value, signal) {
        const reply = await owner.request(
          { op, id: data.rows[0].id, revision: data.revision, value },
          signal,
        );
        if (reply.rows) data = reply;
        return reply;
      },
    };
  };
  const original = await own(dir);
  try {
    assert.ifError(
      (
        await original.send('inspect', {
          folder: 'incoming',
          urls: [url(source)],
        })
      ).error,
    );
    assert.ifError((await original.send('migrate')).error);
  } finally {
    await original.close();
  }
  fs.renameSync(source, source + '-gone');
  const restored = join(base, 'restored');
  fs.cpSync(dir, restored, { recursive: true });
  const owner = await own(restored);
  try {
    const entry = await owner.send('transferHistory', { index: 0 });
    const input = { index: 0, stamp: entry.stamp };
    const check = async (signal) => owner.send('checkCopies', input, signal);
    assert.ok((await check(AbortSignal.abort())).error);
    const { copies: good, checkId: before } = await check();
    assert.equal(good.verified, 2);
    assert.equal(good.verifiedBytes, music.length + 5);
    assert.equal(good.unreadable, 0);
    packed(restored, hash('water'), 'wrong');
    const movie = join(restored, 'objects', hash(music));
    fs.renameSync(movie, movie + '.missing');
    const { copies: damaged, checkId } = await check();
    const item = { checkId, state: 'unreadable', index: 0 };
    assert.ok(
      (
        await owner.send('checkedCopy', {
          ...item,
          state: 'verified',
          checkId: before,
        })
      ).error,
    );
    const titles = [];
    for (const index of [0, 1]) {
      const { copy } = await owner.send('checkedCopy', { ...item, index });
      assert.equal(copy.state, 'unreadable');
      assert.equal(copy.total, 2);
      titles.push(copy.title);
    }
    assert.deepEqual(titles.sort(), ['story.txt', 'tune.wav']);
    assert.ok((await check(AbortSignal.abort())).error);
    assert.ok((await owner.send('checkedCopy', item)).error);
    assert.equal(damaged.unreadable, 2);
    assert.equal(damaged.verified, 0);
    assert.equal(damaged.verifiedBytes, 0);
    assert.equal(fs.existsSync(movie), false);
    assert.equal(packed(restored, hash('water')).toString(), 'wrong');
    assert.equal(packed(dir, hash('water')).toString(), 'water');
    assert.equal(
      (await owner.send('transferHistory', { index: 0 })).stamp,
      entry.stamp,
    );
  } finally {
    await owner.close();
  }
});
test('source check separates two folders with identical names and content, detects lost links and reports stopped batches', async (t) => {
  let stop = false;
  const { source, send, base, dir, restart } = await setup(t, (done) => {
    if (stop && done === 2) throw Error('interrupted');
  });
  const sibling = join(base, 'other', 'samples');
  fs.mkdirSync(sibling, { recursive: true });
  const inspect = (path) =>
    send('inspect', 0, { folder: 'incoming', urls: [url(path)] });
  const check = async (index) => {
    const { stamp } = await send('transferHistory', 0, { index });
    return (await send('checkCopies', 0, { index, stamp })).copies;
  };
  for (const folder of [source, sibling]) {
    fs.writeFileSync(join(folder, 'a.txt'), 'same');
    fs.writeFileSync(join(folder, 'b.txt'), 'same');
    await inspect(folder);
    stop = folder === sibling;
    await send('migrate', 0, null, stop);
    stop = false;
  }
  await send('cancel');
  await restart();
  const stopped = await check(0);
  assert.equal(stopped.stopped, 1);
  assert.equal(stopped.linked, 1);
  const earlier = await check(1);
  assert.equal(earlier.stopped, 0);
  assert.equal(earlier.linked, 2);
  assert.equal(earlier.batches, 1);
  assert.equal(earlier.missing, 0);
  // Simulate a damaged metadata restore without touching the linked bytes.
  const Database = require('node:module').createRequire(join(api, 'index.js'))(
    'better-sqlite3',
  );
  const db = new Database(join(dir, 'files.db'), { fileMustExist: true });
  try {
    assert.equal(
      db
        .prepare(
          "UPDATE cruxes SET meta=json_remove(meta,'$.files.incoming') WHERE rowid=(SELECT min(rowid) FROM cruxes WHERE json_extract(meta,'$.files.incoming.local')=id)",
        )
        .run().changes,
      1,
    );
  } finally {
    db.close();
  }
  await restart();
  const damaged = await check(1);
  assert.equal(damaged.missing, 1);
  assert.equal(damaged.linked, 1);
  assert.equal(damaged.verified, 1);
  assert.deepEqual(await check(0), stopped);
});
test('import verification detects missing and crossed content heads even when all objects survive', async (t) => {
  const { verifyOriginal } = require('../tests/verify-original.cjs');
  const { blobStore } = require('./object-store.cjs');
  const dir = temp(t),
    source = temp(t);
  const files = new Map([
    ['one.txt', Buffer.from('abc')],
    ['two.txt', Buffer.from('xyz')],
  ]);
  for (const [name, bytes] of files)
    fs.writeFileSync(join(source, name), bytes);
  const owner = await openFiles(api, dir, undefined, undefined, false);
  try {
    const state = await owner.request({ op: 'read', windowed: true });
    const id = state.rows[0].id;
    const review = await owner.request({
      op: 'inspect',
      id,
      windowed: true,
      revision: state.revision,
      value: { folder: true, urls: [url(source)] },
    });
    assert.ifError(review.error);
    const done = await owner.request({
      op: 'migrate',
      id,
      windowed: true,
      revision: review.revision,
    });
    assert.ifError(done.error);
    assert.equal(done.migration, null);
  } finally {
    await owner.close();
  }
  const db = await require(api).LocalGraphRuntime.open(join(dir, 'files.db'));
  t.after(() => db.close());
  const store = blobStore(
    api,
    dir,
    fs.readFileSync(join(dir, 'files.version'), 'utf8'),
  );
  t.after(() => store.close());
  const rows = await db.all(
    "SELECT id,title,meta FROM cruxes WHERE json_extract(meta,'$.files.file')='original' ORDER BY title",
  );
  assert.deepEqual(
    rows.map((r) => r.title),
    [...files.keys()],
  );
  const check = (row) => verifyOriginal(db, store, row, files.get(row.title));
  const [one, two] = rows;
  await check(one);
  await check(two);
  // Corrupt just this disposable graph. The receipt and the packed objects
  // still agree with both source files, even though opening them would fail.
  await db.run(
    'UPDATE file_content_heads SET root=(SELECT root FROM file_content_heads WHERE crux_id=?) WHERE crux_id=?',
    [two.id, one.id],
  );
  await assert.rejects(check(one), /Wrong original/);
  await check(two);
  await db.run('DELETE FROM file_content_heads WHERE crux_id=?', [two.id]);
  await assert.rejects(check(two), /Missing original head/);
});

test('source check can locate a missing head but will not follow a lost link or hidden parent', async (t) => {
  const { source, dir, send } = await setup(t);
  fs.writeFileSync(join(source, 'private.txt'), 'private');
  await send('inspect', 0, { folder: 'incoming', urls: [url(source)] });
  const imported = await send('migrate');
  const file = imported.rows.find((row) => row.title === 'private.txt');
  const parent = imported.rows[file.parent].id;
  const { stamp } = await send('transferHistory', 0, { index: 0 });
  const inspect = () => send('checkCopies', 0, { index: 0, stamp });
  const { checkId } = await inspect();
  const select = { checkId, state: 'verified', index: 0, expectedId: file.id };
  const Database = require('node:module').createRequire(join(api, 'index.js'))(
    'better-sqlite3',
  );
  const db = new Database(join(dir, 'files.db'), { fileMustExist: true });
  try {
    db.prepare('DELETE FROM file_content_heads WHERE crux_id=?').run(file.id);
    await send('checkedCopy', 0, select, true);
    const gone = await inspect();
    assert.equal(gone.copies.unreadable, 1);
    const item = { ...select, checkId: gone.checkId, state: 'unreadable' };
    assert.equal((await send('checkedCopy', 0, item)).copy.id, file.id);
    db.prepare('UPDATE cruxes SET deleted=CURRENT_TIMESTAMP WHERE id=?').run(
      parent,
    );
    const hidden = await send('checkedCopy', 0, item, true);
    assert.doesNotMatch(JSON.stringify(hidden), /private/);
    db.prepare('UPDATE cruxes SET deleted=NULL WHERE id=?').run(parent);
    db.prepare(
      "UPDATE cruxes SET meta=json_remove(meta,'$.files.incoming') WHERE id=?",
    ).run(file.id);
    await send('checkedCopy', 0, item, true);
    const lost = await inspect();
    assert.equal(lost.copies.missing, 1);
    assert.equal(lost.copies.linked, 0);
  } finally {
    db.close();
  }
});

test('source review of a vanished watched folder is private, survives restart and clears on retry', async (t) => {
  const { send, source, base, restart } = await setup(t);
  fs.writeFileSync(join(source, 'only.txt'), 'one');
  await send('inspect', 0, { folder: 'incoming', urls: [url(source)] });
  const initial = await send('migrate', 0, { watch: true });
  const first = initial.sourceReviews[0];
  assert.equal(first.provider, 'folder');
  assert.equal(first.outcome, 'complete');
  assert.ok(first.success);
  const moved = join(base, 'offline');
  fs.renameSync(source, moved);
  const missed = await send('inspect', 0, { folder: 'watched' }, true);
  assert.equal(missed.sourceReviews[0].outcome, 'failed');
  assert.equal(missed.sourceReviews[0].success, first.success);
  assert.doesNotMatch(
    JSON.stringify(missed.sourceReviews),
    /samples|offline|only[.]txt|[a-f0-9]{64}/,
  );
  await restart();
  assert.deepEqual((await send('read')).sourceReviews, missed.sourceReviews);
  fs.renameSync(moved, source);
  const recovered = await send('inspect', 0, { folder: 'watched' });
  assert.equal(recovered.sourceReviews[0].outcome, 'complete');
  assert.ok(
    recovered.sourceReviews[0].success >= missed.sourceReviews[0].attempted,
  );
  await send('cancel');
  assert.deepEqual((await send('unwatch')).sourceReviews, []);
});

test('source reviews limit persisted diagnostics and reject stale or malformed private data', async () => {
  const { sourceReviews } = require('./source-reviews.cjs');
  const settings = {};
  const scope = { homeId: 'mine', authorId: 'me' };
  const db = {
    async putSetting(key, data) {
      settings[key] = data;
    },
  };
  const reviews = sourceReviews(db, scope, settings);
  for (let i = 0; i < 17; i++) {
    const finish = await reviews.begin('drive', 'private-account-' + i);
    await finish(i > 0);
  }
  const key = Object.keys(settings)[0];
  assert.equal(JSON.parse(settings[key]).length, 16);
  assert.doesNotMatch(JSON.stringify(settings), /private-account/);
  assert.deepEqual(reviews.summary({ drive: 'private-account-0' }), []);
  const current = { drive: 'private-account-16' };
  assert.deepEqual(
    sourceReviews(db, { ...scope, authorId: 'other' }, settings).summary(
      current,
    ),
    [],
  );
  assert.deepEqual(
    sourceReviews(db, scope, { [key]: 'bad' }).summary(current),
    [],
  );
  db.putSetting = async () => {
    throw Error('full');
  };
  const finish = await reviews.begin('drive', current.drive);
  assert.equal(reviews.summary(current)[0].outcome, 'checking');
  await finish(false);
  assert.equal(reviews.summary(current)[0].unsaved, true);
});
test('Atlas only rules out title and type matches after indexing the whole authorized projection', async (t) => {
  const { randomUUID } = require('node:crypto');
  const { atlasPages } = require('./atlas-pages.cjs');
  const { installHome } = require('./home-graph.cjs');
  const db = await require(api).LocalGraphRuntime.create(
    join(temp(t), 'phrases.db'),
  );
  t.after(() => db.close());
  const home = (await db.enterLocalGarden()).id;
  const settings = Object.fromEntries(
    (await db.listSettings()).map((r) => [r.key, r.value]),
  );
  const scope = {
    authorId: settings['cruxgarden:local:authorId'],
    homeId: home,
  };
  const shell = await installHome(db, scope, home, settings);
  // The extension is common in the first slice. The first real title hit
  // is on the last slice. A literal quote and a surrogate pair cross the
  // three-character boundary used to rule out impossible intersections.
  const entries = Array.from({ length: 4200 }, (_, i) => [
    randomUUID(),
    randomUUID(),
    i < 4150 ? 'Cloud ' + i + '.csv' : 'Orbit "🌱z ' + i + '.CsV',
  ]);
  await db.run(
    `INSERT INTO cruxes(id,slug,title,kind,author_id,home_id,meta,created,updated)
     SELECT j.value->>0,j.value->>0,j.value->>2,'page',c.author_id,c.home_id,
       '{"files":{"file":"original"}}',c.created,c.updated
     FROM json_each(?) j CROSS JOIN cruxes c ON c.id=?`,
    [entries, shell.filesRoot],
  );
  await db.run(
    `INSERT INTO dimensions(id,source_id,target_id,type,kind,author_id,home_id,created,updated)
     SELECT j.value->>1,c.id,j.value->>0,'garden','membership',c.author_id,c.home_id,c.created,c.updated
     FROM json_each(?) j CROSS JOIN cruxes c ON c.id=?`,
    [entries, shell.filesRoot],
  );
  const atlas = await atlasPages(db, scope, shell, undefined, true, true);
  const page = (term, pane = false) =>
    atlas.searchWindow(term, 0, false, [], undefined, pane, true);
  const title = 'Orbit "🌱z type:csv';
  const partial = await page(title);
  assert.ok(partial.progress);
  assert.deepEqual(partial.items, []);
  const early = await page(title);
  assert.equal(early.counting, true);
  assert.deepEqual(
    early.items.map((x) => x.id),
    entries.slice(4150, 4174).map((r) => r[0]),
  );
  // A shared trigram is insufficient. Keep exact title and suffix checks.
  assert.equal((await page('Not Orbit "🌱z type:csv', true)).total, 0);
  const absent = 'Lights type:csv';
  const miss = await page(absent, true);
  assert.equal(miss.total, 0);
  assert.deepEqual(miss.matchFields, ['title', 'type']);
  assert.equal((await atlas.countStep(title, false)).total, 50);
  const id = entries[0][0];
  await db.run('UPDATE cruxes SET title=? WHERE id=?', ['Lights.csv', id]);
  assert.equal(await atlas.update([{ op: 'rename', id }], id), true);
  const found = await page(absent, true);
  assert.equal(found.total, 1);
  assert.equal(found.items[0].id, id);
  assert.equal((await atlas.shelfWindow(absent, 0, 96)).items[0].id, id);
});

test('persistent Atlas preserves row order over sparse signed rowids and invisible batches', async (t) => {
  const { randomUUID } = require('node:crypto');
  const { atlasPages } = require('./atlas-pages.cjs');
  const { installHome } = require('./home-graph.cjs');
  const db = await require(api).LocalGraphRuntime.create(
    join(temp(t), 'bounds.db'),
  );
  t.after(() => db.close());
  const home = (await db.enterLocalGarden()).id;
  const settings = Object.fromEntries(
    (await db.listSettings()).map((r) => [r.key, r.value]),
  );
  const scope = {
    authorId: settings['cruxgarden:local:authorId'],
    homeId: home,
  };
  const shell = await installHome(db, scope, home, settings);
  const rows = [];
  const add = (key, deleted = false) =>
    rows.push([
      String(key),
      randomUUID(),
      randomUUID(),
      deleted ? 'removed' : null,
    ]);
  const min = -(1n << 63n),
    max = -min - 1n;
  // Two invisible ranges include the first boundary and a gap wider than a
  // JS safe integer. Membership must not stop when a batch inserts zero rows.
  for (let i = 0; i < 2048; ++i) add(min + BigInt(i), true);
  add(min + 2048n);
  add(min + 2049n);
  for (let i = 0; i < 1700; ++i)
    add(-9007199254740993n + BigInt(i) * 100000000n, i % 13 === 0);
  add(-1n);
  add(0n);
  add(9007199254740992n);
  add(9007199254740993n);
  for (let i = 1024; i >= 0; --i) add(max - BigInt(i));
  // Deliberately insert out of source order.
  const input = [...rows].reverse();
  await db.run(
    `INSERT INTO cruxes(rowid,id,slug,title,kind,author_id,home_id,meta,created,updated,deleted)
     SELECT CAST(j.value->>0 AS INTEGER),j.value->>1,j.value->>1,'Sample.txt','page',
       c.author_id,c.home_id,'{"files":{"file":"original"}}',c.created,c.updated,j.value->>3
     FROM json_each(?) j CROSS JOIN cruxes c ON c.id=?`,
    [input, shell.filesRoot],
  );
  await db.run(
    `INSERT INTO dimensions(id,source_id,target_id,type,kind,author_id,home_id,created,updated)
     SELECT j.value->>2,c.id,j.value->>1,'garden','membership',c.author_id,c.home_id,c.created,c.updated
     FROM json_each(?) j CROSS JOIN cruxes c ON c.id=?`,
    [input, shell.filesRoot],
  );
  const expected = rows.filter((r) => !r[3]).map((r) => r[1]);
  let checkpoints = 0;
  const atlas = await atlasPages(
    db,
    scope,
    shell,
    undefined,
    true,
    true,
    false,
    async () => {
      assert.ok(++checkpoints < 100, 'single-row batches or a stalled cursor');
    },
  );
  const projected = await db.all(
    'SELECT id FROM atlas_nodes WHERE original=1 ORDER BY seq',
  );
  assert.deepEqual(
    projected.map((r) => r.id),
    expected,
  );
  assert.equal(await atlas.visible(rows[0][1]), false);
  assert.equal(await atlas.visible(expected.at(-1)), true);
});

test('a large Atlas resumes title indexing and never reuses an invalid snapshot', async (t) => {
  const { atlasPages } = require('./atlas-pages.cjs');
  const { installHome } = require('./home-graph.cjs');
  const file = join(temp(t), 'index.db');
  const { LocalGraphRuntime } = require(api);
  let db = await LocalGraphRuntime.create(file);
  t.after(() => db.close());
  const home = (await db.enterLocalGarden()).id;
  const settings = Object.fromEntries(
    (await db.listSettings()).map((r) => [r.key, r.value]),
  );
  const scope = {
    authorId: settings['cruxgarden:local:authorId'],
    homeId: home,
  };
  const shell = await installHome(db, scope, home, settings);
  const add = async (id, parent, title, folder = false, captured) =>
    db.createCrux({
      ...scope,
      id,
      slug: id,
      gardenId: parent,
      title,
      kind: folder ? 'garden' : 'page',
      meta: folder ? {} : { files: { file: 'original', captured } },
    });
  const uuid = require('node:crypto').randomUUID;
  const album = uuid(),
    photo = uuid();
  await add(album, shell.filesRoot, 'My photos', true);
  await add(photo, album, 'Beach.csv');
  const open = async () => atlasPages(db, scope, shell, undefined, true, true);
  // Lose the owner between a membership batch and publication. A restart
  // must reject the partial projection and re-evaluate current membership.
  const removed = uuid();
  await add(removed, album, 'Before restart.jpg');
  await assert.rejects(
    atlasPages(db, scope, shell, undefined, true, true, false, async () => {
      assert.ok(
        await db.get('SELECT 1 FROM atlas_nodes WHERE id=?', [removed]),
      );
      // Leave a real index to retire on the interrupted restart below.
      if (await db.get("SELECT 1 FROM sqlite_schema WHERE name='atlas_parent'"))
        throw Error('interrupted before seal');
    }),
    /interrupted before seal/,
  );
  await db.close();
  db = await LocalGraphRuntime.open(file);
  assert.equal(
    await atlasPages(db, scope, shell, undefined, true, true, true),
    undefined,
  );
  await db.run(
    'UPDATE dimensions SET deleted=CURRENT_TIMESTAMP WHERE target_id=?',
    [removed],
  );
  // A stale index may itself take a long time to discard. The owner can
  // service shell routes while the old rows are still on disk, but it
  // must never publish that partial projection, even across another crash.
  await assert.rejects(
    atlasPages(db, scope, shell, undefined, true, true, false, async () => {
      assert.equal(await db.get('SELECT * FROM home_atlas_cache'), undefined);
      if (await db.get("SELECT 1 FROM sqlite_schema WHERE name='atlas_parent'"))
        return;
      assert.ok(
        await db.get('SELECT 1 FROM atlas_nodes WHERE id=?', [removed]),
      );
      throw Error('interrupted during index removal');
    }),
    /interrupted during index removal/,
  );
  await db.close();
  db = await LocalGraphRuntime.open(file);
  assert.equal(
    await atlasPages(db, scope, shell, undefined, true, true, true),
    undefined,
  );
  // Exercise a committed membership change after its source row has already
  // been projected. A partial marker cannot turn back into a reusable seal.
  const revoked = uuid();
  await add(revoked, album, 'Revoked mid-build.pdf');
  let revokedDuringBuild = false;
  await assert.rejects(
    atlasPages(db, scope, shell, undefined, true, true, false, async () => {
      if (
        revokedDuringBuild ||
        !(await db.get('SELECT 1 FROM home_atlas_cache WHERE id=2'))
      )
        return;
      assert.ok(
        await db.get('SELECT 1 FROM atlas_nodes WHERE id=?', [revoked]),
      );
      await db.run(
        'UPDATE dimensions SET deleted=CURRENT_TIMESTAMP WHERE target_id=?',
        [revoked],
      );
      revokedDuringBuild = true;
    }),
    /source changed during preparation/,
  );
  assert.ok(revokedDuringBuild);
  assert.equal(await db.get('SELECT * FROM home_atlas_cache'), undefined);
  assert.equal(
    await atlasPages(db, scope, shell, undefined, true, true, true),
    undefined,
  );
  let atlas = await open();
  assert.equal(await atlas.visible(revoked), false);
  assert.equal(await atlas.visible(removed), false);
  // Even a matching seal is insufficient if a bulk index went missing.
  for (const name of [
    'atlas_parent',
    'atlas_identity',
    'atlas_suffix',
    'atlas_original_seq',
    'atlas_live_dates',
    'atlas_fixed_dates',
    'atlas_capture',
  ]) {
    await db.run('DROP INDEX main.' + name);
    assert.equal(
      await atlasPages(db, scope, shell, undefined, true, true, true),
      undefined,
      name,
    );
    atlas = await open();
    assert.equal(await atlas.visible(revoked), false);
    assert.equal(await atlas.visible(removed), false);
  }
  // The title cursor is part of the sealed index. An empty or ambiguous
  // cursor must allow startup without reusing incomplete search results.
  for (const damage of [
    'DELETE FROM home_atlas_progress',
    'INSERT INTO home_atlas_progress VALUES(1)',
    'UPDATE home_atlas_progress SET seq=-1',
  ]) {
    await db.run(damage);
    await db.close();
    db = await LocalGraphRuntime.open(file);
    assert.equal(
      await atlasPages(db, scope, shell, undefined, true, true, true),
      undefined,
    );
    atlas = await open();
    assert.equal((await atlas.searchWindow('Beach', 0)).total, 1);
  }
  const count = atlas.count;
  assert.equal(await atlas.indexSlice(), false);
  assert.equal((await atlas.searchWindow('Beach', 0)).total, 1);
  const before = (await db.get('SELECT max(rowid) n FROM cruxes')).n;
  const nested = uuid(),
    other = uuid();
  await add(nested, album, 'Nested', true);
  await add(other, nested, 'Beach 2.csv', false, new Date(1991, 5, 1).getTime());
  assert.equal(await db.get('SELECT * FROM home_atlas_cache'), undefined);
  assert.equal(
    await atlas.update([{ op: 'migrate' }], album, { firstNewRow: before }),
    true,
  );
  assert.equal((await atlas.searchWindow('type:file', 0)).total, 2);
  assert.equal((await atlas.detail(album)).descendants, 3);
  const captured = async () =>
    (await atlas.search('captured:1991', 0)).items.map((row) => row.id);
  assert.deepEqual(await captured(), [other]);
  const indexed = async () =>
    (await db.get('SELECT seq FROM home_atlas_progress')).seq;
  const partial = await indexed();
  await db.close();
  db = await LocalGraphRuntime.open(file);
  atlas = await open();
  assert.equal(await indexed(), partial);
  assert.equal(atlas.count, count + 2);
  assert.deepEqual(await captured(), [other]);
  // A date read before the title worker catches up cannot advance it.
  // This older original has no stored file timestamp.
  const dated = () =>
    atlas.searchWindow('year:1986', 0, false, [], undefined, false, true);
  assert.equal((await dated()).total, 0);
  assert.equal(await indexed(), partial);
  assert.equal((await atlas.searchWindow('Beach', 0)).total, 2);
  assert.ok((await indexed()) > partial);
  await db.run('UPDATE cruxes SET title=? WHERE id=?', ['Lagoon.txt', photo]);
  assert.equal(await atlas.update([{ op: 'rename', id: photo }], photo), true);
  atlas = await open();
  assert.equal((await atlas.searchWindow('Beach', 0)).total, 1);
  assert.equal((await atlas.searchWindow('type:csv', 0)).total, 1);
  assert.equal((await atlas.searchWindow('Lagoon', 0)).items[0].id, photo);
  // A reopened owner must refresh its local date projection atomically.
  // Even without a membership change a frozen read must not reseal it.
  const change = () =>
    db.run("UPDATE cruxes SET updated='1986-05-20T12:00:00Z' WHERE id=?", [
      photo,
    ]);
  const current = () =>
    db.get('SELECT updated FROM cruxes WHERE id=?', [photo]);
  const initial = await current();
  await db.run(`CREATE TEMP TRIGGER fail_date AFTER UPDATE OF fallback ON main.atlas_nodes
    BEGIN SELECT RAISE(ABORT,'interrupted date refresh'); END`);
  await assert.rejects(change(), /interrupted date refresh/);
  await db.run('DROP TRIGGER temp.fail_date');
  assert.deepEqual(await current(), initial);
  assert.equal((await dated()).total, 0);
  await change();
  assert.ok(
    await atlas.update([{ op: 'edit', id: photo }], photo, { frozen: true }),
  );
  assert.equal((await dated()).items[0].id, photo);
  assert.equal(await db.get('SELECT * FROM home_atlas_cache'), undefined);
  // Simulate a graph write followed by process exit before the index update.
  await db.setCruxTrashed(album, true);
  await db.close();
  db = await LocalGraphRuntime.open(file);
  atlas = await open();
  assert.equal(await atlas.visible(photo), false);
  assert.deepEqual(await captured(), []);
  assert.equal((await dated()).total, 0);
  assert.equal((await atlas.searchWindow('type:file', 0)).total, 0);
  assert.equal((await atlas.searchWindow('Beach', 0)).total, 0);
  await db.setCruxTrashed(album, false);
  atlas = await open();
  assert.equal(await atlas.visible(other), true);
  assert.deepEqual(await captured(), [other]);
  await db.run('DROP TRIGGER atlas_changed_dimensions_DELETE');
  await db.run("DELETE FROM dimensions WHERE target_id=? AND type='garden'", [
    nested,
  ]);
  atlas = await open();
  assert.equal(await atlas.visible(other), false);
  assert.deepEqual(await captured(), []);
  assert.equal((await atlas.searchWindow('type:file', 0)).total, 1);
  const denied = await atlasPages(
    db,
    { ...scope, authorId: uuid() },
    shell,
    undefined,
    true,
  );
  assert.equal(await denied.visible(photo), false);
  assert.equal((await denied.searchWindow('Lagoon', 0)).total, 0);
});

test('Atlas verifies bounded excerpts of older copies only after a full check', async (t) => {
  const dir = temp(t);
  const { blobStore } = require('./object-store.cjs');
  const store = blobStore(api, dir, 'creating');
  t.after(() => store.close());
  const bytes = Buffer.alloc(131073, 65);
  const fingerprint = require('node:crypto')
    .createHash('sha256')
    .update(bytes)
    .digest('hex');
  const entry = { size: bytes.length, fingerprint };
  const file = join(dir, 'objects', fingerprint);
  fs.writeFileSync(file, bytes);
  assert.equal(await store.previewPrefix(entry), undefined);
  await assert.rejects(store.preview.read(fingerprint), /integrity/);
  await store.verify(entry);
  assert.deepEqual(await store.previewPrefix(entry), bytes.subarray(0, 16384));
  await assert.rejects(
    store.previewPrefix({ ...entry, size: entry.size + 1 }),
    /integrity/,
  );
  bytes[bytes.length - 1] = 66;
  fs.writeFileSync(file, bytes);
  // Preview proves only the bytes shown. Check copies still verifies the tail.
  assert.deepEqual(await store.previewPrefix(entry), bytes.subarray(0, 16384));
  await assert.rejects(store.verify(entry), /integrity/);
});

test('Note links resolve by identity, follow moves and hide unavailable names', async (t) => {
  const owner = await openFiles(api, temp(t), undefined, undefined, false);
  t.after(() => owner.close());
  let state = await owner.request({ op: 'read', windowed: true });
  const root = state.rows[0].id;
  const call = async (op, args = {}) => {
    const result = await owner.request({ op, windowed: true, revision: state.revision, ...args });
    assert.ifError(result.error);
    state = result;
    return result;
  };
  const create = async (title, description = '', garden = false) =>
    (await call('create', { id: root, value: { title, garden, description } })).focus;
  const folder = await create('Research', '', true);
  const id = await create('Stargazing', 'July');
  const find = async (query) => (await call('noteTargets', { query })).targets.items;
  const [star] = await find('Stargazing');
  assert.equal(star.id, id);
  assert.equal(star.kind, 'note');
  assert.equal((await find(star.path))[0].id, id);
  assert.equal((await find('Settings'))[0].kind, 'settings');
  assert.equal((await find(star.path + '?gate=' + root))[0].context.gateId, root);
  assert.deepEqual(await find(star.path + '?gate=' + folder), []);
  assert.deepEqual(await find(star.path + '?gate=' + root + '&gate=' + root), []);
  assert.deepEqual(await find(star.path + '?graft=' + folder), []);
  await owner.navigate({ v: 1, op: 'hello', id: 0 });
  const { snapshotId } = (await owner.navigate({
    v: 1, op: 'mark', id: 2, revision: state.revision, cruxId: id, title: 'Night',
  })).result;
  assert.ok(snapshotId);
  state = await owner.request({ op: 'read', windowed: true });
  const saved = star.path + '?growth=' + snapshotId;
  const [version] = await find(saved);
  assert.equal(version.kind, 'version');
  assert.equal(version.id, snapshotId);
  assert.equal(version.title, 'Night');
  assert.deepEqual(await find(star.path + '?growth=' + folder), []);
  assert.equal((await owner.noteLinks('Text\n[[' + saved + ']]\n[[' + star.path + ']]')).displayText, 'Text');
  const body = 'See [[' + star.path + ']] or ' + star.path;
  const note = await create('Index', body);
  const read = () => call('preview', { id: note, contentOnly: true });
  const before = await read();
  const original = 'A note\n[[' + star.path + ']]';
  const editor = await call('noteTargets', { body: original });
  assert.equal(editor.body, 'A note');
  assert.equal(editor.attachments[0].title, 'Stargazing');
  assert.equal(editor.body + '\n' + editor.attachments[0].raw, original);
  assert.equal(before.text, body);
  assert.equal(before.displayText, 'See Stargazing or Stargazing');
  const inspect = (await owner.navigate({ v: 1, id: 1, op: 'atlasPreview', cruxId: note, revision: state.revision })).result.detail;
  assert.equal(inspect.links[0].id, id);
  await call('rename', { id, value: { title: 'First light' }, expectedParent: root });
  assert.equal((await read()).links[0].title, 'First light');
  await call('move', { id, value: folder, expectedParent: root });
  const moved = await read();
  assert.equal(moved.links[0].id, id);
  assert.equal(moved.links[0].path, '/garden/' + folder + '/crux/' + id);
  assert.equal(moved.links[1].unavailable, true);
  await call('trash', { id: folder, expectedParent: root });
  const hidden = await read();
  assert.ok(hidden.links.every((link) => !link.title && !link.id && link.unavailable));
  assert.deepEqual(await find(star.path), []);
  await call('trash', { id: folder, expectedParent: root });
  assert.equal((await read()).links[0].id, id);
  await call('edit', { id: note, expectedParent: root, value: 'https://example.org' + star.path + ' ' + star.path + '?gate=bogus' });
  assert.equal((await read()).links, undefined);
  const other = await create('First light', 'Different note');
  const matches = await find('First light');
  assert.deepEqual(new Set(matches.map(item => item.id)), new Set([id, other]));
  assert.equal(matches.find(item => item.id === id).location, 'Library › Research');
  assert.equal(matches.find(item => item.id === other).location, 'Library');
  for (let index = 1; index <= 8; index++) await create('Workshop ' + index, 'Draft');
  const first = (await call('noteTargets', { query: 'Workshop' })).targets;
  const next = (await call('noteTargets', { query: 'Workshop', start: 6 })).targets;
  assert.equal(first.items.length, 6);
  assert.equal(first.more, true);
  assert.equal(next.items.length, 2);
  assert.equal(next.more, false);
  assert.equal(new Set([...first.items, ...next.items].map(item => item.id)).size, 8);
});
