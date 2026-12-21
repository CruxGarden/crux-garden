// The graph and its rebuildable index share the owner's SQLite file. A graph
// write invalidates the seal in that very transaction. A crash, older client
// or failed refresh can therefore cost a rebuild, never a stale permission.
const tables = [
  'atlas_names',
  'atlas_slots',
  'atlas_summary',
  'atlas_links',
  'atlas_tags',
  'atlas_calendar',
  'atlas_nodes',
];
const nodeIndexes = [
  'atlas_parent',
  'atlas_identity',
  'atlas_original_seq',
  'atlas_suffix',
  'atlas_live_dates',
  'atlas_fixed_dates',
  'atlas_capture',
];
const guards = new Map();
const legacy = new Map();
// Private Gyro conversations have no placement. Only writes staying entirely
// within that kind can leave both a sealed and an in-progress Atlas intact.
// Check INSERT before a possible REPLACE removes a conflicting graph row
// (SQLite need not fire DELETE triggers for an implicit replacement).
const changes = {
  INSERT: `NEW.kind IS NOT 'gyro-topic' OR EXISTS (
    SELECT 1 FROM cruxes WHERE id=NEW.id OR slug=NEW.slug OR rowid=NEW.rowid)`,
  UPDATE: `OLD.kind IS NOT 'gyro-topic' OR NEW.kind IS NOT 'gyro-topic'
    OR OLD.id IS NOT NEW.id OR OLD.slug IS NOT NEW.slug OR OLD.rowid IS NOT NEW.rowid`,
  DELETE: "OLD.kind IS NOT 'gyro-topic'",
};
for (const table of ['cruxes', 'dimensions'])
  for (const event of ['INSERT', 'UPDATE', 'DELETE']) {
    const name = 'atlas_changed_' + table + '_' + event;
    const body = 'BEGIN DELETE FROM home_atlas_cache; END';
    const old = `CREATE TRIGGER ${name} AFTER ${event} ON ${table} ${body}`;
    legacy.set(name, old);
    guards.set(
      name,
      table === 'dimensions'
        ? old
        : `CREATE TRIGGER ${name} BEFORE ${event} ON ${table} WHEN ${changes[event]} ${body}`,
    );
  }

async function prepareCache(
  db,
  persistent,
  scope,
  builtins,
  reuseOnly,
  checkpoint,
) {
  const schema = persistent ? 'main' : 'temp';
  await db.run('DROP TRIGGER IF EXISTS temp.atlas_refresh_date');
  for (const table of [
    ...tables,
    'atlas_folders',
    'atlas_hits',
    'atlas_hits_second',
    'library_candidates',
    'library_candidates_second',
  ])
    await db.run('DROP TABLE IF EXISTS temp.' + table);
  if (!persistent) return { schema };
  const key = JSON.stringify([7, scope.authorId, scope.homeId, builtins]);
  await db.run(
    'CREATE TABLE IF NOT EXISTS home_atlas_cache(id INTEGER PRIMARY KEY, owner TEXT, nodes INTEGER, originals INTEGER)',
  );
  const readDefinitions = async () =>
    new Map(
      (
        await db.all(
          "SELECT name,sql FROM sqlite_schema WHERE name GLOB 'atlas_*'",
        )
      ).map((r) => [r.name, r.sql]),
    );
  let definitions = await readDefinitions();
  const matches = (set) =>
    [...set].every(([name, sql]) => definitions.get(name) === sql);
  // A valid old seal covers exactly the same projection. Replace only the
  // known stricter guards, atomically, before reading it. Missing or edited
  // triggers still require a full rebuild.
  if (matches(legacy) && db.installation) {
    await db.installation((c) =>
      c.transaction(() => {
        for (const [name, sql] of guards) {
          if (legacy.get(name) === sql) continue;
          c.exec('DROP TRIGGER main.' + name);
          c.exec(sql);
        }
      })(),
    );
    definitions = await readDefinitions();
  }
  const intact = matches(guards);
  let saved =
    intact &&
    !!(await db.get(
      "SELECT 1 FROM sqlite_schema WHERE name='home_atlas_progress'",
    )) &&
    definitions.has('atlas_progress_step') &&
    nodeIndexes.every((name) => definitions.has(name)) &&
    tables.every((name) => definitions.has(name)) &&
    (await db.get(
      'SELECT nodes,originals FROM home_atlas_cache WHERE id=1 AND owner=?',
      [key],
    ));
  if (saved) {
    // A title slice advances exactly one cursor. Trashing the last rows
    // can legitimately leave it beyond the largest surviving sequence.
    const cursors = await db.all('SELECT seq FROM home_atlas_progress LIMIT 2');
    const seq = cursors[0]?.seq;
    if (cursors.length !== 1 || !Number.isSafeInteger(seq) || seq < 0)
      saved = undefined;
    else saved.seq = seq;
  }
  // Launch can use live membership for the three built-in destinations.
  // Leave even the old tables untouched until a caller needs a projection.
  if (!saved && reuseOnly) return;
  if (!saved) {
    await db.run('DELETE FROM home_atlas_cache');
    for (const [name, sql] of guards) {
      if (definitions.get(name) === sql) continue;
      await db.run('DROP TRIGGER IF EXISTS ' + name);
      await db.run(sql);
    }
    await db.run('DROP TABLE IF EXISTS home_atlas_progress');
    // Dropping a stale projection can block shell routes for longer than
    // building the new UUID index. Only yield after invalidating the seal.
    const retiring = checkpoint && definitions.has('atlas_nodes');
    if (retiring) await checkpoint();
    for (const table of tables) {
      if (retiring && table === 'atlas_nodes') {
        const indexes = await db.all(
          "SELECT name FROM main.sqlite_schema WHERE type='index' AND tbl_name='atlas_nodes'",
        );
        for (const name of nodeIndexes) {
          if (!indexes.some((index) => index.name === name)) continue;
          await db.run('DROP INDEX main.' + name);
          await checkpoint();
        }
      }
      await db.run('DROP TABLE IF EXISTS main.' + table);
      if (retiring && definitions.has(table)) await checkpoint();
    }
    // ID 2 is never reusable. The same triggers that clear a finished
    // projection also cancel publication if membership changes mid-build.
    await db.run('INSERT INTO home_atlas_cache(id,owner) VALUES(2,?)', [key]);
  }
  return {
    schema,
    async publish(nodes, originals) {
      await db.run(
        'UPDATE home_atlas_cache SET id=1,nodes=?,originals=? WHERE id=2 AND owner=?',
        [nodes, originals, key],
      );
      if (
        !(await db.get(
          'SELECT 1 FROM home_atlas_cache WHERE id=1 AND owner=?',
          [key],
        ))
      )
        throw Error('Atlas source changed during preparation');
    },
    saved,
    async startTitles() {
      // Each slice and its cursor commit in one SQLite statement.
      await db.run('CREATE TABLE home_atlas_progress(seq INTEGER NOT NULL)');
      await db.run('INSERT INTO home_atlas_progress VALUES(0)');
      await db.run(`CREATE TRIGGER atlas_progress_step AFTER UPDATE ON home_atlas_progress BEGIN
        INSERT INTO atlas_names(rowid,title)
        SELECT seq,title FROM atlas_nodes WHERE seq>OLD.seq AND seq<=NEW.seq ORDER BY seq;
      END`);
    },
    async seal(nodes, originals) {
      await db.run('INSERT OR REPLACE INTO home_atlas_cache VALUES(1,?,?,?)', [
        key,
        nodes,
        originals,
      ]);
    },
    async invalidate() {
      await db.run('DELETE FROM home_atlas_cache');
    },
  };
}
module.exports = { prepareCache };
