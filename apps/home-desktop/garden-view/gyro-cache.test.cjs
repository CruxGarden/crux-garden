const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { atlasPages } = require('./atlas-pages.cjs');
const { installHome } = require('./home-graph.cjs');

async function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'gyro-cache-'));
  const api = resolve(process.env.FILES_API || '../api/build/local-runtime');
  const db = await require(api).LocalGraphRuntime.create(join(dir, 'test.db'));
  t.after(async () => {
    await db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const home = (await db.enterLocalGarden()).id;
  const settings = Object.fromEntries(
    (await db.listSettings()).map((r) => [r.key, r.value]),
  );
  const scope = {
    authorId: settings['cruxgarden:local:authorId'],
    homeId: settings['cruxgarden:local:homeId'],
  };
  const shell = await installHome(db, scope, home, settings);
  const open = (reuse = false, checkpoint) =>
    atlasPages(db, scope, shell, undefined, true, true, reuse, checkpoint);
  const seal = () => db.get('SELECT * FROM home_atlas_cache');
  const topic = async () => {
    const id = randomUUID();
    await db.run(
      `INSERT INTO cruxes(id,slug,kind,author_id,home_id,title,created,updated)
       VALUES(?,?,'gyro-topic',?,?,'Private topic','2026-01-01','2026-01-01')`,
      [id, id, scope.authorId, scope.homeId],
    );
    return id;
  };
  return { db, open, seal, topic, scope, shell };
}

test('an intact v6 Atlas upgrades guards in place and never indexes private topics', async (t) => {
  const { db, open, seal, topic } = await setup(t);
  const initial = await open();
  await initial.indexSlice();
  const before = await seal();
  const progress = await db.get('SELECT seq FROM home_atlas_progress');
  for (const event of ['INSERT', 'UPDATE', 'DELETE']) {
    const name = 'atlas_changed_cruxes_' + event;
    await db.run('DROP TRIGGER ' + name);
    await db.run(
      `CREATE TRIGGER ${name} AFTER ${event} ON cruxes BEGIN DELETE FROM home_atlas_cache; END`,
    );
  }
  const install = db.installation.bind(db);
  const interrupt = t.mock.method(db, 'installation', (operation) =>
    install((c) =>
      operation({
        transaction: c.transaction.bind(c),
        exec(sql) {
          c.exec(sql);
          throw Error('Interrupted trigger replacement');
        },
      }),
    ),
  );
  await assert.rejects(open(true), /Interrupted trigger replacement/);
  interrupt.mock.restore();
  assert.deepEqual(await seal(), before);
  const upgraded = await open(true);
  assert.equal(upgraded.count, initial.count);
  assert.deepEqual(
    await db.get('SELECT seq FROM home_atlas_progress'),
    progress,
  );
  const id = await topic();
  await db.run(
    "UPDATE cruxes SET deleted='trashed',updated='2026-02-01' WHERE id=?",
    [id],
  );
  await db.run('UPDATE cruxes SET deleted=NULL WHERE id=?', [id]);
  assert.deepEqual(await seal(), before);
  assert.equal(await upgraded.visible(id), false);
  assert.equal((await upgraded.searchWindow('Private topic', 0)).total, 0);
  await db.run('DELETE FROM cruxes WHERE id=?', [id]);
  assert.deepEqual(await seal(), before);
  assert.equal((await open(true)).count, initial.count);
});

test('private rows do not break a building seal or incremental Migrate tail', async (t) => {
  const { db, open, seal, topic, scope, shell } = await setup(t);
  let during;
  const atlas = await open(false, async () => {
    if (!during && (await seal())?.id === 2) during = await topic();
  });
  assert.ok(during);
  assert.equal(await atlas.visible(during), false);
  const before = (await db.get('SELECT max(rowid) n FROM cruxes')).n;
  const id = await topic();
  const photo = randomUUID();
  await db.createCrux({
    ...scope,
    id: photo,
    slug: photo,
    gardenId: shell.filesRoot,
    title: 'Meadow.jpg',
    kind: 'page',
    meta: { files: { file: 'original' } },
  });
  assert.equal(
    await atlas.update([{ op: 'migrate' }], shell.filesRoot, {
      firstNewRow: before,
    }),
    true,
  );
  const warm = await open(true);
  assert.equal(await warm.visible(photo), true);
  assert.equal(await warm.visible(id), false);
  assert.equal(
    await warm.update([{ op: 'create', id: shell.filesRoot }], id),
    false,
  );
  assert.equal(await seal(), undefined);
  assert.equal(await (await open()).visible(id), false);
});

test('kind transitions, NULL, and a conflicting REPLACE still invalidate', async (t) => {
  const { db, open, seal, topic, scope, shell } = await setup(t);
  const id = await topic();
  for (const kind of ['page', 'gyro-topic', null, 'gyro-topic']) {
    await open();
    await db.run('UPDATE cruxes SET kind=? WHERE id=?', [kind, id]);
    assert.equal(await seal(), undefined);
  }
  const note = randomUUID();
  await db.createCrux({
    ...scope,
    id: note,
    slug: note,
    gardenId: shell.filesRoot,
    title: 'Visible',
    kind: 'page',
  });
  const atlas = await open();
  assert.equal(await atlas.visible(note), true);
  await db.run(
    `INSERT OR REPLACE INTO cruxes(id,slug,kind,author_id,home_id,title,created,updated)
    VALUES(?,?,'gyro-topic',?,?,'Private topic','2026-01-01','2026-01-01')`,
    [randomUUID(), note, scope.authorId, scope.homeId],
  );
  assert.equal(await seal(), undefined);
});

test('a stale or missing guard never qualifies for a warm upgrade', async (t) => {
  const { db, open, seal } = await setup(t);
  for (const tampered of [true, false]) {
    await open();
    await db.run('DROP TRIGGER atlas_changed_cruxes_DELETE');
    if (tampered)
      await db.run(
        `CREATE TRIGGER atlas_changed_cruxes_DELETE AFTER DELETE ON cruxes BEGIN SELECT 1; END`,
      );
    assert.equal((await seal()).id, 1);
    assert.equal(await open(true), undefined);
  }
});

test('even a misplaced private topic stays out of cold membership and title search', async (t) => {
  const { db, open, seal, topic, shell } = await setup(t);
  const atlas = await open();
  const id = await topic();
  await db.run(
    `INSERT INTO dimensions(id,source_id,target_id,type,kind,author_id,home_id,created,updated)
     SELECT ?,?,id,'garden','membership',author_id,home_id,created,updated FROM cruxes WHERE id=?`,
    [randomUUID(), shell.filesRoot, id],
  );
  assert.equal(await seal(), undefined);
  const rebuilt = await open();
  assert.equal(rebuilt.count, atlas.count);
  assert.equal(await rebuilt.visible(id), false);
  assert.equal((await rebuilt.searchWindow('Private topic', 0)).total, 0);
});
