const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { join, resolve } = require('node:path');
const { randomUUID } = require('node:crypto');
const { openFiles } = require('./file-owner.cjs');
const api = resolve(process.env.FILES_API || '../api/build/local-runtime');

async function fixture(t) {
  const dir = fs.mkdtempSync(join(require('node:os').tmpdir(), 'note-grafts-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let owner = await openFiles(api, dir, undefined, undefined, false);
  async function reopen() {
    await owner.close();
    owner = await openFiles(api, dir, undefined, undefined, false);
    return owner;
  }
  t.after(() => owner.close());
  const Database = require('node:module').createRequire(join(api, 'index.js'))(
    'better-sqlite3',
  );
  const db = new Database(join(dir, 'files.db'), { fileMustExist: true });
  t.after(() => db.close());
  const root = (await owner.request({ op: 'read', windowed: true })).rows[0].id;
  const command = (op, args = {}) =>
    owner.request({
      op,
      windowed: true,
      revision: owner.currentRevision(),
      ...args,
    });
  const run = async (op, args) => {
    const result = await command(op, args);
    assert.ifError(result.error);
    return result.focus;
  };
  const create = (title, description = '', garden = false) =>
    run('create', { id: root, value: { title, garden, description } });
  const edit = (id, value) => run('edit', { id, expectedParent: root, value });
  const targets = (id) =>
    db
      .prepare(
        "SELECT target_id FROM dimensions WHERE source_id=? AND type='graft' AND kind='note-link' AND deleted IS NULL ORDER BY rowid",
      )
      .pluck()
      .all(id);
  const address = (id) => '/garden/' + root + '/crux/' + id;
  const ref = (id) => '[[' + address(id) + ']]';
  const branch = async (id) => (await owner.atlasPage(id, 0)).window.ids;
  await owner.navigate({ v: 1, op: 'hello', id: 0 });
  const growth = async (op, cruxId, opts = {}) =>
    (
      await owner.navigate({
        v: 1,
        id: 1,
        op,
        cruxId,
        revision: owner.currentRevision(),
        ...opts,
      })
    ).result;
  return {
    db,
    owner,
    root,
    command,
    run,
    create,
    edit,
    targets,
    address,
    ref,
    branch,
    growth,
    reopen,
  };
}

test('Explicit note links are live Grafts on create, edit, undo, redo and Growth restore', async (t) => {
  const {
    create,
    edit,
    targets,
    address,
    ref,
    branch,
    run,
    root,
    growth,
    owner,
  } = await fixture(t);
  const a = await create('First'),
    b = await create('Second');
  const note = await create(
    'Index',
    'See ' + ref(a) + ' twice ' + ref(a) + ' or ' + address(b),
  );
  assert.deepEqual(targets(note), [a]);
  assert.ok((await branch(a)).includes(note));
  const via = address(a) + '?graft=' + note;
  assert.equal((await owner.atlasPage(a, 0, { address: via })).window.focus, a);
  const { snapshotId } = await growth('mark', note, { title: 'First draft' });
  assert.ok(snapshotId);
  await edit(note, ref(b));
  assert.deepEqual(targets(note), [b]);
  assert.equal(
    (await owner.atlasPage(a, 0, { address: via })).unavailable,
    true,
  );
  assert.ok(!(await branch(a)).includes(note));
  assert.ok((await branch(b)).includes(note));
  await run('undo', { id: root });
  assert.deepEqual(targets(note), [a]);
  await run('redo', { id: root });
  assert.deepEqual(targets(note), [b]);
  assert.equal((await growth('restoreVersion', note, { snapshotId })).id, note);
  assert.deepEqual(targets(note), [a]);
  assert.ok((await branch(a)).includes(note));
  assert.ok(!(await branch(b)).includes(note));
});

test('A failed Graft transaction rolls back the note resource, content head and earlier links', async (t) => {
  const { create, db, targets, command, ref, root, growth, edit } =
    await fixture(t);
  const a = await create('First'),
    b = await create('Second');
  const note = await create('Index', ref(a));
  const state = () => ({
    cruxes: db.prepare('SELECT id FROM cruxes ORDER BY rowid').all(),
    placements: db
      .prepare('SELECT id,deleted FROM dimensions ORDER BY rowid')
      .all(),
    heads: db
      .prepare(
        'SELECT crux_id,root,revision FROM file_content_heads ORDER BY crux_id',
      )
      .all(),
  });
  await edit(note, ref(b));
  const { snapshotId } = await growth('mark', note, { title: 'Backup' });
  assert.ok(snapshotId);
  await edit(note, ref(a));
  const before = state();
  db.exec(
    "CREATE TRIGGER interrupted BEFORE INSERT ON dimensions WHEN NEW.kind='note-link' BEGIN SELECT RAISE(ABORT,'fixture interruption'); END",
  );
  assert.ok(
    (await command('edit', { id: note, value: ref(b), expectedParent: root }))
      .error,
  );
  assert.deepEqual(state(), before);
  assert.deepEqual(targets(note), [a]);
  assert.ok(
    (
      await command('create', {
        id: root,
        value: { title: 'Interrupted', description: ref(b) },
      })
    ).error,
  );
  assert.deepEqual(state(), before);
  await assert.rejects(growth('restoreVersion', note, { snapshotId }));
  assert.deepEqual(state(), before);
  db.exec('DROP TRIGGER interrupted');
  assert.deepEqual(targets(await create('Retry', ref(b))), [b]);
});

test('External URLs, hidden or invented destinations and self references cannot create relationships', async (t) => {
  const { create, edit, targets, ref, address, root, run, owner } =
    await fixture(t);
  const hidden = await create('Private'),
    target = await create('Open');
  await run('trash', { id: hidden, expectedParent: root });
  const note = await create('Index');
  await edit(
    note,
    [
      ref(hidden),
      ref(randomUUID()),
      ref(note),
      address(target),
      'https://example.org' + address(target),
      '[[' + address(target) + '?graft=' + randomUUID() + ']]',
    ].join('\n'),
  );
  assert.deepEqual(targets(note), []);
  assert.ok((await owner.noteLinks(ref(hidden))).links[0].unavailable);
  await edit(note, ref(target));
  assert.deepEqual(targets(note), [target]);
  await run('trash', { id: target, expectedParent: root });
  assert.equal(
    (
      await owner.atlasPage(target, 0, {
        address: address(target) + '?graft=' + note,
      })
    ).unavailable,
    true,
  );
  await edit(note, 'Unchanged reference ' + ref(target));
  assert.deepEqual(targets(note), [target]);
  assert.ok((await owner.noteLinks(ref(target))).links[0].unavailable);
  await edit(note, 'Without a reference');
  await run('trash', { id: target, expectedParent: root });
  assert.deepEqual(targets(note), []);
});

test('Paired owner writes and local copies preserve explicitly linked targets only', async (t) => {
  const { owner, targets, root, run, create, ref } = await fixture(t);
  const target = await create('Target'),
    note = await create('Paired');
  const result = await owner.browserWrite(
    {
      op: 'edit',
      id: note,
      browser: true,
      windowed: true,
      revision: owner.currentRevision(),
      value: ref(target),
    },
    randomUUID(),
    'edit',
    { id: 'paired' },
  );
  assert.ifError(result.error);
  assert.deepEqual(targets(note), [target]);
  const copy = await run('duplicate', { id: note, value: root });
  assert.notEqual(copy, note);
  assert.deepEqual(targets(copy), [target]);
  await run('edit', { id: note, value: 'No link' });
  assert.deepEqual(targets(copy), [target]);
  assert.deepEqual(targets(note), []);
});

test('A warm Atlas replaces both peer slots on create, edit and a save during transfer', async (t) => {
  const { atlasPages } = require('./atlas-pages.cjs');
  const { installHome } = require('./home-graph.cjs');
  const dir = fs.mkdtempSync(join(require('node:os').tmpdir(), 'note-pages-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const db = await require(api).LocalGraphRuntime.create(join(dir, 'files.db'));
  t.after(() => db.close());
  const home = (await db.enterLocalGarden()).id;
  const settings = Object.fromEntries(
    (await db.listSettings()).map((row) => [row.key, row.value]),
  );
  const scope = {
    homeId: settings['cruxgarden:local:homeId'],
    authorId: settings['cruxgarden:local:authorId'],
  };
  const shell = await installHome(db, scope, home, settings);
  const add = async (title) => {
    const id = randomUUID();
    await db.createCrux({
      ...scope,
      id,
      slug: id,
      gardenId: shell.filesRoot,
      title,
      kind: 'page',
      meta: { files: { file: 'note.txt' } },
    });
    return id;
  };
  const a = await add('First'),
    b = await add('Second');
  const atlas = await atlasPages(db, scope, shell);
  const note = await add('Index');
  const grafts = require('./note-grafts.cjs').noteGrafts(
    db,
    scope,
    async () => atlas,
  );
  const ref = (id) => '[[/garden/' + shell.filesRoot + '/crux/' + id + ']]';
  const link = async (text) => {
    const apply = await grafts.plan(note, text);
    await db.execute(({ dimension }) => apply(dimension));
  };
  await db.createDimension({
    ...scope,
    sourceId: note,
    targetId: a,
    type: 'graft',
    kind: 'other',
  });
  await link(ref(a));
  assert.equal(
    await atlas.update([{ op: 'create', id: shell.filesRoot }], note),
    true,
  );
  const peers = async (id) => (await atlas.branch(id)).window.ids;
  assert.deepEqual(await peers(note), [a]);
  assert.deepEqual(await peers(a), [note]);
  await link(ref(b));
  assert.equal(await atlas.update([{ op: 'edit', id: note }], note), true);
  assert.deepEqual(await peers(note), [a, b]);
  assert.deepEqual(await peers(b), [note]);
  await link('');
  assert.equal(
    await atlas.update([{ op: 'edit', id: note }], note, { frozen: true }),
    true,
  );
  await atlas.refreshLinks();
  assert.deepEqual(await peers(note), [a]);
  assert.deepEqual(await peers(b), []);
  assert.equal(
    await atlas.resolveAddress({
      gardenId: shell.filesRoot,
      cruxId: b,
      graftId: note,
    }),
    null,
  );
});

test('Old note Grafts are backfilled in resumable idle slices without a Private Atlas read writing links', async (t) => {
  const { db, create, ref, reopen, targets, branch } = await fixture(t);
  const destination = await create('Destination', '', true);
  const a = await create('Index A', ref(destination));
  const b = await create('Index B', ref(destination));
  // Simulate pre-Graft notes without disturbing their committed file heads.
  db.exec("DELETE FROM dimensions WHERE kind='note-link'");
  const heads = () =>
    db
      .prepare(
        'SELECT crux_id,root,revision FROM file_content_heads ORDER BY crux_id',
      )
      .all();
  const before = heads();
  let owner = await reopen();
  assert.deepEqual(targets(a), []);
  await owner.navigate({ v: 1, id: 0, op: 'hello' });
  const preview = await owner.navigate({
    v: 1,
    id: 1,
    op: 'atlasPreview',
    cruxId: a,
    revision: owner.currentRevision(),
  });
  assert.equal(preview.result.detail.links[0].id, destination);
  await owner.navigate({ v: 1, id: 2, op: 'endPrivateAtlas' });
  assert.deepEqual(targets(a), []);
  assert.equal(await owner.indexSlice(), true);
  assert.deepEqual(targets(a), [destination]);
  assert.deepEqual(targets(b), []);
  assert.ok((await branch(destination)).includes(a));
  owner = await reopen();
  await owner.indexSlice();
  assert.deepEqual(targets(a), [destination]);
  assert.deepEqual(targets(b), [destination]);
  assert.equal(await owner.indexSlice(), false);
  assert.deepEqual(heads(), before);
});
