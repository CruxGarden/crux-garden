// Opt-in metadata experiment. The only database path is a fresh private fixture.
// Create the real Home schema, load synthetic rows with no owner running, then
// reopen through the local API. No content, manifests or migration are simulated.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const { join } = require('node:path');
const { performance } = require('node:perf_hooks');
const SQLite = require('better-sqlite3');
const { LocalGraphRuntime } = require('@cruxgarden/local-api');

const count = Number(process.argv[2]);
assert.ok(
  [10000, 100000, 1000000].includes(count),
  'Pass 10000, 100000 or 1000000',
);
const width = count / 10;
const pageSize = 24;
const ms = (t) => +(performance.now() - t).toFixed(3);
const mib = (bytes) => +(bytes / 1048576).toFixed(2);
const usage = (file) => ({
  databaseMiB: mib(fs.statSync(file).size),
  peakProcessMiB: mib(process.resourceUsage().maxRSS * 1024),
});

function seed(file, root) {
  const db = new SQLite(file);
  try {
    db.pragma('cache_size = -65536');
    db.pragma('journal_mode = WAL');
    const now = new Date().toISOString();
    const insert =
      db.prepare(`INSERT INTO cruxes (id,slug,title,kind,author_id,home_id,meta,created,updated)
      VALUES (?,?,?,?,?,?,?,?,?)`);
    const relate =
      db.prepare(`INSERT INTO dimensions (id,source_id,target_id,type,kind,author_id,home_id,created,updated)
      VALUES (?,?,?,'garden','membership',?,?,?,?)`);
    const add = (parent, title, kind, meta) => {
      const id = randomUUID();
      const row = insert.run(
        id,
        id,
        title,
        kind,
        root.author_id,
        root.home_id,
        meta,
        now,
        now,
      );
      relate.run(
        randomUUID(),
        parent,
        id,
        root.author_id,
        root.home_id,
        now,
        now,
      );
      return { id, rowid: row.lastInsertRowid };
    };
    const wide = add(root.id, 'Wide', 'garden', '{}');
    let folder = wide,
      last;
    const batch = db.transaction((start) => {
      for (let i = start; i < start + 1000; i++) {
        if (i >= width && i % 1000 === 0)
          folder = add(root.id, 'Folder ' + i, 'garden', '{}');
        const title =
          (i === count - 1 ? 'Halcyon' : 'Archive') +
          ' ' +
          i +
          (i % 2 ? '.pdf' : '.jpg');
        const meta = JSON.stringify({
          files: {
            file: 'original',
            type: 'File',
            source: folder.id + '/' + title,
            size: 123456,
          },
        });
        last = add(folder.id, title, 'page', meta);
      }
    });
    const start = performance.now();
    for (let i = 0; i < count; i += 1000) {
      batch(i);
      if ((i + 1000) % 100000 === 0)
        console.log({ files: i + 1000, elapsedMs: ms(start) });
    }
    db.pragma('wal_checkpoint(TRUNCATE)');
    console.log({
      phase: 'metadata',
      files: count,
      folders: 1 + (count - width) / 1000,
      elapsedMs: ms(start),
      ...usage(file),
    });
    const timer = performance.now();
    // A proposed secondary index, only in this disposable DB. The fixture
    // is immutable, so no index maintenance triggers are needed here.
    db.exec(`CREATE VIRTUAL TABLE atlas_titles USING fts5(title, content='cruxes', content_rowid='rowid', tokenize='trigram');
      INSERT INTO atlas_titles(atlas_titles) VALUES('rebuild')`);
    db.pragma('wal_checkpoint(TRUNCATE)');
    console.log({ phase: 'index', elapsedMs: ms(timer), ...usage(file) });
    return { wide, last };
  } finally {
    db.close();
  }
}

async function run(file) {
  const fresh = await LocalGraphRuntime.create(file);
  let root;
  try {
    const { id } = await fresh.enterLocalGarden();
    root = await fresh.get(
      'SELECT id,author_id,home_id FROM cruxes WHERE id=?',
      [id],
    );
  } finally {
    await fresh.close();
  }
  const { wide, last } = seed(file, root);
  const start = performance.now();
  const api = await LocalGraphRuntime.open(file);
  try {
    console.log({ phase: 'reopen', elapsedMs: ms(start), ...usage(file) });
    const scope = [root.author_id, root.home_id];
    // All parents in this synthetic profile are visible. A real search must
    // also resolve ancestor visibility and check the caller's permissions.
    const visible =
      "c.author_id=? AND c.home_id=? AND c.deleted IS NULL AND c.kind='page'";
    const browse = (after) =>
      api.all(
        `SELECT d.rowid AS cursor,c.id,c.title
      FROM dimensions d JOIN cruxes c ON c.id=d.target_id
      WHERE d.source_id=? AND d.type='garden' AND d.kind='membership'
        AND d.deleted IS NULL AND d.rowid>? AND ${visible}
      ORDER BY d.rowid LIMIT ?`,
        [wide.id, after, ...scope, pageSize + 1],
      );
    const find = (term, after) =>
      api.all(
        `SELECT c.rowid AS cursor,c.id,c.title
      FROM atlas_titles JOIN cruxes c ON c.rowid=atlas_titles.rowid
      WHERE atlas_titles MATCH ? AND atlas_titles.rowid>? AND ${visible}
      ORDER BY atlas_titles.rowid LIMIT ?`,
        [term, after, ...scope, pageSize + 1],
      );
    const measure = async (name, fn) => {
      const samples = [];
      for (let i = 0; i < 51; i++) {
        const t = performance.now(),
          rows = await fn(i);
        samples.push(ms(t));
        assert.ok(rows.length > 0 && rows.length <= pageSize + 1);
      }
      const first = samples.shift();
      samples.sort((a, b) => a - b);
      console.log({
        name,
        firstMs: first,
        medianMs: samples[24],
        p95Ms: samples[47],
      });
    };
    const t = performance.now();
    const scan = await api.all(
      `SELECT c.id FROM cruxes c WHERE ${visible} AND c.title LIKE ? LIMIT ?`,
      [...scope, '%Halcyon%', pageSize + 1],
    );
    assert.deepEqual(scan, [{ id: last.id }]);
    console.log({ phase: 'unindexed last match', elapsedMs: ms(t) });
    await measure('indexed last match', () => find('"Halcyon"', 0));
    assert.equal((await find('"Halcyon"', 0))[0].id, last.id);
    // Common terms can have very long posting lists. Compare the same pages
    // against a direct seek when every other row matches in this fixture.
    const afterAt = (i) => Math.floor((count * i) / 52);
    const expected = [];
    await measure('dense filter via trigram index', async (i) => {
      const rows = await find('"Archive" AND ".pdf"', afterAt(i));
      expected.push(rows);
      return rows;
    });
    const actual = [];
    await measure('dense filter via ordered seek', async (i) => {
      const rows = await api.all(
        `SELECT c.rowid AS cursor,c.id,c.title FROM cruxes c
         WHERE ${visible} AND c.rowid>? AND c.title LIKE ? AND c.title LIKE ?
         ORDER BY c.rowid LIMIT ?`,
        [...scope, afterAt(i), '%Archive%', '%.pdf%', pageSize + 1],
      );
      actual.push(rows);
      return rows;
    });
    assert.deepEqual(actual, expected);
    let cursor = 0;
    await measure('successive folder pages', async () => {
      const rows = await browse(cursor);
      cursor = rows[pageSize - 1]?.cursor || 0;
      return rows;
    });
    const first = await find('"Archive" AND ".pdf"', 0);
    const next = await find('"Archive" AND ".pdf"', first[pageSize - 1].cursor);
    assert.equal(next[0].id, first[pageSize].id);
    assert.ok([...first, ...next].every((r) => r.title.endsWith('.pdf')));
    const edge = await api.get(
      'SELECT max(rowid) AS n FROM dimensions WHERE source_id=?',
      [wide.id],
    );
    assert.equal(
      (await browse(edge.n - 1))[0].title,
      'Archive ' + (width - 1) + '.pdf',
    );
    assert.equal(
      (await api.get("SELECT count(*) AS n FROM cruxes WHERE kind='page'")).n,
      count,
    );
    console.log({ phase: 'verified', ...usage(file) });
  } finally {
    await api.close();
  }
}
// Isolate the cost of assembling one page from an existing Atlas index.
// This intentionally does not include the owner, transport or Qt renderer.
function measureMap() {
  const {
    indexMap,
  } = require('../../apps/home-desktop/garden-view/map-window.cjs');
  const nodes = [
    { id: 'root', title: 'Home', garden: true },
    { id: 'folder', parentId: 'root', title: 'Library', garden: true },
  ];
  for (let i = 0; i < count; i++)
    nodes.push({ id: String(i), title: 'Document ' + i, parentId: 'folder' });
  const start = performance.now();
  const map = indexMap({
    nodes,
    edges: [{ src: 'root', dst: 'folder', type: 'graft' }],
  });
  console.log({ name: 'map build', count, elapsedMs: ms(start) });
  const pages = Math.ceil(count / pageSize);
  const cases = {
    folder: (i) => map.branch('folder', pageSize * ((i * 317) % pages)),
    leaf: (i) => map.branch(String((i * 317) % count)),
    repeatedSearch: (i) => map.search('document', pageSize * i),
  };
  for (const [name, query] of Object.entries(cases)) {
    const samples = [];
    for (let i = 0; i < 33; i++) {
      const t = performance.now();
      const result = query(i);
      if (i >= 3) samples.push(ms(t));
      assert.ok(
        result.nodes
          ? result.nodes.length <= pageSize + 2
          : result.items.length === pageSize,
      );
    }
    samples.sort((a, b) => a - b);
    console.log({ name, medianMs: samples[14], p95Ms: samples[28] });
  }
}

if (process.argv[3] === '--map-only') {
  measureMap();
} else {
  assert.equal(process.argv.length, 3, 'Optional flag: --map-only');
  const dir = fs.mkdtempSync(join(os.tmpdir(), 'atlas-scale-'));
  run(join(dir, 'fixture.db'))
    .finally(() => fs.rmSync(dir, { recursive: true, force: true }))
    .catch((e) => {
      console.error(e);
      process.exitCode = 1;
    });
}
