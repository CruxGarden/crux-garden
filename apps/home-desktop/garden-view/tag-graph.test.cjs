'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { join, resolve } = require('node:path');
const { tmpdir } = require('node:os');
const { openFiles } = require('./file-owner.cjs');
const api = resolve(
  process.env.FILES_API ||
    process.env.HOME_RUNTIME ||
    '../api/build/local-runtime',
);

async function fixture(t) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'tag-grafts-'));
  const open = () => openFiles(api, dir, undefined, undefined, false);
  let owner = await open();
  const Database = require('node:module').createRequire(join(api, 'index.js'))(
    'better-sqlite3',
  );
  const db = new Database(join(dir, 'files.db'), { fileMustExist: true });
  t.after(async () => {
    await owner.close();
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const root = (await owner.request({ op: 'read', windowed: true })).rows[0].id;
  async function reopen(change) {
    await owner.close();
    change?.();
    owner = await open();
  }
  const request = (op, id = root, value) =>
    owner.request({
      op,
      id,
      value,
      windowed: true,
      revision: owner.currentRevision(),
    });
  async function run(...args) {
    const result = await request(...args);
    assert.ifError(result.error);
    return result.focus;
  }
  const tags = (id) =>
    db
      .prepare(
        `SELECT t.id, json_extract(s.value,'$.label') label FROM cruxes t
    JOIN dimensions d ON d.source_id=t.id JOIN store s ON s.crux_id=t.id
    WHERE t.kind='tag' AND t.visibility='private' AND t.discoverable=0 AND t.deleted IS NULL
      AND d.type='graft' AND d.kind='tag' AND d.deleted IS NULL AND d.target_id=?
      AND s.mode='protected' AND s.key='private:content' ORDER BY label`,
      )
      .all(id);
  const map = async (value) =>
    (await owner.navigate({ v: 1, id: 1, op: 'map', ...value })).result;
  const directory = async () =>
    (await map({ query: '#', within: root })).hits.items;
  await owner.navigate({ v: 1, id: 0, op: 'hello' });
  return { root, db, run, request, reopen, tags, map, directory };
}

test('tag identity survives removal, undo, redo, copy and reopen without becoming an Atlas placement', async (t) => {
  const { run, tags, root, db, reopen, map, directory } = await fixture(t);
  const item = await run('create', root, { title: 'Item' });
  await run('syncTags', item, { labels: ['#Garden', 'garden', 'book'] });
  const before = tags(item);
  assert.deepEqual(
    before.map((t) => t.label),
    ['book', 'garden'],
  );
  await run('undo');
  assert.deepEqual(tags(item), []);
  await run('redo');
  assert.deepEqual(tags(item), before);
  const copy = await run('duplicate', item, root);
  assert.deepEqual(tags(copy), before);
  await run('syncTags', item, { labels: ['book'] });
  assert.deepEqual(tags(item), before.slice(0, 1));
  assert.deepEqual(tags(copy), before);
  const edges = () =>
    db
      .prepare(
        "SELECT id,deleted FROM dimensions WHERE kind='tag' ORDER BY rowid",
      )
      .all();
  const previous = edges();
  await reopen();
  assert.deepEqual(tags(copy), before);
  assert.deepEqual(await directory(), [
    { label: 'book', uses: 2 },
    { label: 'garden', uses: 1 },
  ]);
  const projected = JSON.stringify(await map({}));
  for (const { id } of before) assert.ok(!projected.includes(id));
  assert.deepEqual(edges(), previous);
});

test('a metadata-only label is adopted once, preserving the item, its placement and the private view boundary', async (t) => {
  const { run, tags, db, root, reopen, directory } = await fixture(t);
  const item = await run('create', root, { title: 'Earlier file' });
  const placed = () =>
    db
      .prepare(
        "SELECT * FROM dimensions WHERE type='garden' AND kind='membership' AND target_id=?",
      )
      .all(item);
  const before = placed();
  await reopen(() =>
    db
      .prepare(
        "UPDATE cruxes SET meta=json_set(meta,'$.tags',json(?)) WHERE id=?",
      )
      .run(JSON.stringify(['early', 'early', 'bad label']), item),
  );
  assert.deepEqual(
    tags(item).map((t) => t.label),
    ['early'],
  );
  const original = tags(item);
  assert.deepEqual(placed(), before);
  await run('trash', item);
  assert.deepEqual(await directory(), []);
  await run('undo');
  assert.deepEqual(tags(item), original);
  await reopen();
  assert.deepEqual(tags(item), original);
});

test('a failed tag Graft rolls back the labels and prior associations', async (t) => {
  const { run, tags, db, root, request } = await fixture(t);
  const item = await run('create', root, { title: 'Original' });
  await run('syncTags', item, { labels: ['before'] });
  const previous = tags(item);
  const metadata = () =>
    db.prepare('SELECT meta FROM cruxes WHERE id=?').pluck().get(item);
  const prior = metadata();
  db.exec(
    "CREATE TRIGGER stop_tag BEFORE INSERT ON dimensions WHEN NEW.kind='tag' BEGIN SELECT RAISE(ABORT,'fixture'); END",
  );
  assert.ok((await request('syncTags', item, { labels: ['after'] })).error);
  assert.equal(metadata(), prior);
  assert.deepEqual(tags(item), previous);
  db.exec('DROP TRIGGER stop_tag');
  await run('syncTags', item, { labels: ['after'] });
  assert.deepEqual(
    tags(item).map((t) => t.label),
    ['after'],
  );
});

test('import Apply and Undo page update Grafts with the decision while preserving manual tags', async (t) => {
  const { tagGraph } = require('./tag-graph.cjs');
  const { commit } = require('./import-tags.cjs');
  const { randomUUID } = require('node:crypto');
  const dir = fs.mkdtempSync(join(tmpdir(), 'tags-import-'));
  const db = await require(api).LocalGraphRuntime.create(join(dir, 'test.db'));
  t.after(async () => {
    await db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const home = (await db.enterLocalGarden()).id;
  const settings = Object.fromEntries(
    (await db.listSettings()).map(({ key, value }) => [key, value]),
  );
  const scope = {
    homeId: settings['cruxgarden:local:homeId'],
    authorId: settings['cruxgarden:local:authorId'],
  };
  const pending = [
    { id: randomUUID(), tags: ['kept'] },
    { id: randomUUID(), tags: [] },
  ];
  for (const { id, tags } of pending)
    await db.createCrux({
      ...scope,
      id,
      slug: id,
      gardenId: home,
      kind: 'page',
      meta: { tags },
    });
  const graph = await tagGraph(db, scope, home);
  const links = () =>
    db.all(
      "SELECT source_id,target_id FROM dimensions WHERE type='graft' AND kind='tag' AND deleted IS NULL ORDER BY rowid",
    );
  const before = await links();
  assert.equal(before.length, 1);
  const batch = { pending, applied: [] };
  const edit = (op, allowed = () => true) =>
    commit(db, batch, 'stamp', op, { labels: ['added'] }, allowed, graph);
  await assert.rejects(edit('apply', () => false));
  assert.equal(
    (await db.all("SELECT id FROM cruxes WHERE kind='tag'")).length,
    1,
  );
  // The owner rebuilds its inspected page after a failed decision.
  pending.unshift({ id: before[0].target_id, tags: ['kept'] });
  await edit('apply');
  await edit('apply');
  const after = await links();
  assert.equal(after.length, 3);
  assert.equal(after[1].source_id, after[2].source_id);
  let allowed = 1;
  await assert.rejects(edit('undoPage', () => allowed-- > 0));
  assert.deepEqual(await links(), after);
  await edit('undoPage');
  assert.deepEqual(await links(), before);
});
