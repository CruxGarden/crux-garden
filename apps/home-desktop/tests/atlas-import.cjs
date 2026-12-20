// Isolated end-to-end trial. No database seeding or existing user profile.
const fs = require('node:fs');
const { join, resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const { performance } = require('node:perf_hooks');
const assert = require('node:assert/strict');
const { openFiles } = require('../garden-view/file-owner.cjs');

const base = resolve(process.argv[2]);
assert.match(
  require('node:path').basename(base),
  /^Garden-Trial-[A-Za-z0-9]+$/,
);
assert.ok(
  [
    'generate',
    'import',
    'verify',
    'tags',
    'bulk',
    'incoming',
    'wide-review',
  ].includes(process.argv[3]),
);
const root = join(base, 'Sources', 'Expeditions');
const dir = join(base, 'Home-v1');
const locations = [
  'Aurora',
  'Cove',
  'Estuary',
  'Glacier',
  'Lagoon',
  'Mesa',
  'Observatory',
  'Rainforest',
  'Wetlands',
  'Delta',
];
const titles = [
  'Arrival',
  'First light',
  'Still water',
  'Swallows',
  'Crossing',
  'Shelter',
  'West wind',
  'After rain',
  'Blue hour',
  'Last light',
];
function sample(i) {
  const region = Math.floor(i / 1000);
  const path =
    i >= 90000
      ? 'Research library 2026'
      : [
          'Field recordings ' + (2017 + region),
          locations[Math.floor(i / 100) % 10],
          region === 89 ? 'Journal/Station/Archive' : '',
        ]
          .filter(Boolean)
          .join('/');
  const title =
    i >= 90000
      ? 'Specimen ' + (i - 90000)
      : titles[i % 10] + ' ' + ((Math.floor(i / 10) % 10) + 1);
  const ext = ['txt', 'md', 'csv', 'txt'][i % 4];
  const name = path + '/' + title + '.' + ext;
  const body =
    i % 100 === 0
      ? 'Shared field notes.\n'
      : ext === 'csv'
        ? 'id,title\n' + i + ',' + title + '\n'
        : '# ' +
          title +
          '\n\n' +
          path +
          '\nField sample ' +
          i +
          ' · Garden exploration.\n';
  return { name, body };
}
function generate() {
  assert.ok(!fs.existsSync(dir));
  fs.mkdirSync(root, { recursive: true });
  let bytes = 0;
  for (let i = 0; i < 100000; i++) {
    const { name, body } = sample(i);
    const path = join(root, name);
    if (i % 100 === 0)
      fs.mkdirSync(require('node:path').dirname(path), { recursive: true });
    fs.writeFileSync(path, body, { flag: 'wx' });
    bytes += Buffer.byteLength(body);
  }
  console.log({ files: 100000, bytes });
}
if (process.argv[3] === 'generate') generate();

// Exercise the production count guard without manufacturing a large profile.
// Use a new, empty disposable directory and leave the sources for inspection.
async function wideReview() {
  assert.ok(
    fs.lstatSync(base).isDirectory() && fs.readdirSync(base).length === 0,
  );
  const { bavail, bsize } = fs.statfsSync(base);
  assert.ok(bavail * bsize > 8 * 1024 ** 3);
  fs.mkdirSync(root, { recursive: true });
  fs.mkdirSync(dir);
  const count = 250001;
  let bytes = 0;
  for (let i = 0; i < count; i++) {
    const text = String(i).padStart(6, '0');
    fs.writeFileSync(join(root, text + '.txt'), text, { flag: 'wx' });
    bytes += text.length;
  }
  const owner = await openFiles(
    resolve(process.env.FILES_API),
    dir,
    (n, total) => {
      if (!total && n % 25600 === 0) console.log('reviewed', n);
    },
    undefined,
    false,
  );
  try {
    let state = await owner.request({ op: 'read', windowed: true });
    const id = state.rows[0].id;
    const start = performance.now(),
      cpu = process.cpuUsage();
    state = await owner.request({
      op: 'inspect',
      id,
      revision: state.revision,
      windowed: true,
      value: { folder: true, urls: [pathToFileURL(root).href] },
    });
    const { user, system } = process.cpuUsage(cpu);
    assert.ifError(state.error);
    const { migration: review } = state;
    assert.deepEqual(
      [
        review.batches,
        review.count,
        review.total,
        review.bytes,
        review.completed,
      ],
      [2, count, count + 1, bytes, 0],
    );
    assert.equal(
      review.space.required,
      bytes + 16384 * (count + 1) + 128 * 1024 ** 2,
    );
    console.log({
      count,
      bytes,
      required: review.space.required,
      reviewMs: Math.round(performance.now() - start),
      cpuMs: Math.round((user + system) / 1000),
      peakMiB: Math.round(process.resourceUsage().maxRSS / 1024),
    });
    const cancelled = await owner.request({
      op: 'cancel',
      id,
      revision: state.revision,
      windowed: true,
    });
    assert.ifError(cancelled.error);
    assert.equal(cancelled.migration, null);
    assert.deepEqual(
      cancelled.rows.map((r) => r.id),
      [id],
    );
    assert.deepEqual(fs.readdirSync(join(dir, 'staging')), []);
    console.log('Cancelled without publishing any copies.');
  } finally {
    await owner.close();
  }
}
if (process.argv[3] === 'wide-review')
  wideReview().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });

async function ingest() {
  const started = performance.now();
  const timing = (phase) =>
    console.log(
      phase,
      Math.round(performance.now() - started) + ' ms',
      Math.round(process.memoryUsage().rss / 1048576) + ' MiB',
    );
  const api = resolve(
    process.env.FILES_API ||
      'tools/home-runtime/node_modules/@cruxgarden/local-api',
  );
  const pause = new AbortController();
  const progress = (done, total) => {
    if (done === 1 || done % 1000 === 0 || done === total)
      timing(done + '/' + total);
    if (total && done === 1000) pause.abort();
  };
  const open = () => openFiles(api, dir, progress, undefined, false);
  fs.mkdirSync(dir);
  let owner = await open();
  try {
    let data = await owner.request({ op: 'read', windowed: true });
    const id = data.rows[0].id;
    const send = async (op, signal) => {
      data = await owner.request(
        {
          op,
          windowed: true,
          id,
          revision: data.revision,
          value: { folder: true, urls: [pathToFileURL(root).href] },
        },
        signal,
      );
      assert.ifError(data.error);
    };
    await send('inspect');
    timing('review');
    assert.equal(data.migration.count, 100000);
    await send('migrate', pause.signal);
    assert.equal(data.migration.completed, 1000);
    await owner.close();
    owner = await open();
    data = await owner.request({ op: 'read', windowed: true });
    assert.equal(data.migration.completed, 1000);
    timing('reopened');
    await send('migrate');
    assert.equal(data.migration, null);
    timing('complete');
  } finally {
    await owner.close();
  }
}
if (process.argv[3] === 'import')
  ingest().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });

// Check every source identity, its parent chain and its stored bytes again
// after the writer has closed. The import itself reads back each API head.
async function verify() {
  const { createHash } = require('node:crypto');
  const api = resolve(
    process.env.FILES_API ||
      'tools/home-runtime/node_modules/@cruxgarden/local-api',
  );
  const db = await require(api).LocalGraphRuntime.open(join(dir, 'files.db'));
  const store = require('../garden-view/object-store.cjs').blobStore(
    api,
    dir,
    fs.readFileSync(join(dir, 'files.version'), 'utf8'),
  );
  try {
    const summary =
      await db.get(`SELECT count(*) n,count(distinct json_extract(meta,'$.files.source')) paths
      FROM cruxes WHERE deleted IS NULL AND json_extract(meta,'$.files.file')='original'`);
    assert.deepEqual(summary, { n: 100000, paths: 100000 });
    const parents = await db.all(`SELECT c.id,c.title,d.source_id parent
      FROM cruxes c JOIN dimensions d ON c.id=d.target_id
      WHERE c.deleted IS NULL AND c.kind='garden' AND d.type='garden' AND d.kind='membership' AND d.deleted IS NULL`);
    const folders = new Map(parents.map((r) => [r.id, r]));
    const library = JSON.parse(
      (await db.listSettings()).find((s) => s.key === 'home:destinations:1')
        .value,
    ).ids.library;
    let after = 0,
      count = 0,
      bytes = 0;
    for (;;) {
      const part = await db.all(
        `SELECT c.rowid seq,c.id,c.title,c.meta,d.source_id parent
       FROM cruxes c JOIN dimensions d ON d.target_id=c.id WHERE c.rowid>?
       AND c.deleted IS NULL AND c.kind='page' AND d.type='garden' AND d.kind='membership' AND d.deleted IS NULL
       AND json_extract(c.meta,'$.files.file')='original' ORDER BY c.rowid LIMIT 512`,
        [after],
      );
      if (!part.length) break;
      for (const r of part) {
        const file = JSON.parse(r.meta).files;
        const path = [r.title];
        let parent = r.parent;
        while (parent !== library) {
          const f = folders.get(parent);
          assert.ok(f && path.length <= 33);
          path.unshift(f.title);
          parent = f.parent;
        }
        assert.equal(path.shift(), 'Expeditions');
        assert.equal(path.join('/'), file.source);
        const source = fs.readFileSync(join(root, ...path));
        const hash = createHash('sha256').update(source).digest('hex');
        assert.equal(hash, file.sha256);
        assert.ok(source.equals(await store.read(hash)));
        count++;
        bytes += source.length;
      }
      after = part.at(-1).seq;
    }
    assert.equal(count, 100000);
    assert.equal(bytes, 7096744);
    console.log(
      'Verified',
      count,
      'unique source paths and byte-for-byte copies,',
      bytes,
      'bytes',
    );
  } finally {
    store.close();
    await db.close();
  }
  const startup = performance.now();
  const owner = await openFiles(api, dir, undefined, undefined, false);
  console.log('Service startup ms', Math.round(performance.now() - startup));
  const started = performance.now();
  try {
    const map = async (params = {}) =>
      (
        await owner.navigate({
          v: 1,
          id: 1,
          op: 'map',
          windowed: true,
          ...params,
        })
      ).result;
    const metrics = (name, data) =>
      console.log(
        name,
        JSON.stringify({
          nodes:
            data.nodes?.length ?? data.rows?.length ?? data.hits.items.length,
          bytes: Buffer.byteLength(JSON.stringify(data)),
          rssMiB: Math.round(process.memoryUsage().rss / 1048576),
        }),
      );
    const home = await map();
    assert.equal(home.window.count, 101036);
    console.log('Atlas first page ms', Math.round(performance.now() - started));
    metrics('Home', home);
    const items = await map({ query: 'First light' });
    assert.equal(items.hits.total, 9000);
    metrics('search', items);
    const one = await map({ query: 'Specimen 9999' });
    assert.equal(one.hits.total, 1);
    const leaf = one.hits.items[0];
    const selection = await map({ focus: leaf.id });
    const wide = selection.nodes.find(
      (r) => r.title === 'Research library 2026',
    );
    assert.ok(wide);
    const last = await map({ focus: wide.id, offset: 9984 });
    assert.equal(last.window.total, 10000);
    assert.equal(last.window.ids.length, 16);
    assert.equal(
      last.nodes.reduce((sum, n) => sum + 1 + n.folded, 0),
      101036,
    );
    metrics('last branch', last);
    const preview = await owner.request({
      op: 'preview',
      id: leaf.id,
      windowed: true,
      contentOnly: true,
      revision: home.revision,
    });
    assert.equal(preview.text, sample(99999).body);
    const folder = await map({ query: 'Field recordings 2017' });
    const branch = await map({ focus: folder.hits.items[0].id });
    metrics('branch', branch);
    const read = async (start) =>
      owner.request({
        op: 'read',
        windowed: true,
        revision: home.revision,
        shelf: { id: wide.id, start },
      });
    const first = await read(0);
    metrics('Files', first);
    assert.equal(first.shelf.total, 10000);
    const seen = new Set();
    for (let i = 0; i < 10000; i += first.shelf.limit) {
      const page = await read(i);
      assert.ok(page.rows.length < 110);
      for (const id of page.shelf.ids) seen.add(id);
    }
    assert.equal(seen.size, 10000);
    const times = [];
    for (let i = 0; i < 100; i++) {
      const t = performance.now();
      const result = await map({ focus: wide.id, offset: i * 96 });
      assert.equal(result.window.start, i * 96);
      times.push(performance.now() - t);
    }
    times.sort((a, b) => a - b);
    console.log(
      '100 branch pages ms p50',
      times[49].toFixed(2),
      'p95',
      times[94].toFixed(2),
      'peak process MiB',
      Math.round(process.resourceUsage().maxRSS / 1024),
    );
  } finally {
    await owner.close();
  }
}
if (process.argv[3] === 'verify')
  verify().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });

// Optional sample topics in an untouched disposable trial. Exercise the same
// shelf command Qt sends and verify the cross-folder index after reopening.
async function tagExamples() {
  const api = resolve(
    process.env.FILES_API ||
      'tools/home-runtime/node_modules/@cruxgarden/local-api',
  );
  const open = () => openFiles(api, dir, undefined, undefined, false);
  let owner = await open();
  const map = async (query) =>
    (await owner.navigate({ v: 1, id: 1, op: 'map', windowed: true, query }))
      .result;
  try {
    const home = await map();
    assert.equal(home.window.count, 101036);
    assert.equal(
      (await map('#')).hits.total,
      0,
      'Use a fresh, untagged trial.',
    );
    const files = [];
    for (const [term, labels] of [
      ['First light 1.md', ['field-notes', 'light']],
      ['After rain 1.txt', ['field-notes', 'weather']],
      ['Blue hour 1.txt', ['field-notes', 'light']],
      ['Specimen 9999.txt', ['field-notes', 'research']],
    ]) {
      const { hits } = await map(term);
      assert.ok(hits.total, term);
      files.push({ id: hits.items[0].id, labels });
    }
    let revision = home.revision;
    for (const { id, labels } of files) {
      const result = await owner.request({
        op: 'syncTags',
        id,
        revision,
        windowed: true,
        value: { labels },
        shelf: { query: '#field-notes' },
      });
      assert.ifError(result.error);
      assert.ok(result.shelf.ids.includes(id));
      assert.ok(result.rows.length < 32);
      revision = result.revision;
    }
    await owner.close();
    owner = await open();
    const topics = (await map('#')).hits;
    assert.equal(topics.total, 4);
    assert.equal(topics.items[0].uses, 4);
    const hits = (await map('#field-notes')).hits;
    assert.deepEqual(
      new Set(hits.items.map((r) => r.id)),
      new Set(files.map((r) => r.id)),
    );
    assert.ok(new Set(hits.items.map((r) => r.group)).size > 1);
    console.log('Reopened topics', topics.items);
  } finally {
    await owner.close();
  }
}
if (process.argv[3] === 'tags')
  tagExamples().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });

// Optional destructive exercise for a disposable import only. Undo restores
// visible contents. Copied records still exist in Trash after this check.
async function bulk() {
  const api = resolve(
    process.env.FILES_API ||
      'tools/home-runtime/node_modules/@cruxgarden/local-api',
  );

  const open = () => openFiles(api, dir, undefined, undefined, false);
  assert.ok(
    fs.existsSync(join(dir, 'files.version')) &&
      fs.existsSync(join(root, 'Research library 2026')),
  );
  let owner = await open();
  let state;
  const map = async (params) =>
    (
      await owner.navigate({
        v: 1,
        id: 1,
        op: 'map',
        windowed: true,
        ...params,
      })
    ).result;
  const read = async (op = 'read', id, value, shelf = { id }) => {
    const start = performance.now();
    state = await owner.request({
      op,
      id,
      value,
      windowed: true,
      shelf,
      revision: state?.revision,
    });
    console.log(
      op,
      value?.op || '',
      Math.round(performance.now() - start) + 'ms',
      Math.round(process.memoryUsage().rss / 1048576) + 'MiB',
      state.shelf?.total,
      state.rows?.length,
    );
    assert.ifError(state.error);
    assert.ok(state.rows.length <= 144 && state.shelf);
    return state.shelf.ids;
  };
  try {
    const wide = (await map({ query: 'Research library 2026' })).hits.items[0]
      .id;
    const some = (await map({ query: 'Aurora' })).hits.items[0].id;
    assert.equal((await map({})).window.count, 101036);
    const ids = await read('read', wide);
    assert.equal(state.shelf.total, 10000);
    assert.equal(ids.length, 96);
    const preview = async (id) =>
      (
        await owner.request({
          op: 'preview',
          windowed: true,
          contentOnly: true,
          id,
          revision: state.revision,
        })
      ).text;
    const original = await preview(ids[0]);
    assert.ok(original);
    await read('batch', wide, { op: 'move', ids, to: some }, { id: some });
    assert.equal(state.shelf.total, 196);
    await read('undo', wide);
    assert.equal(state.shelf.total, 10000);
    await read('batch', wide, { op: 'duplicate', ids, to: some }, { id: some });
    assert.equal(state.shelf.total, 196);
    const copies = await read('read', some, null, { id: some, start: 100 });
    assert.equal(copies.length, 96);
    assert.equal(await preview(copies[0]), original);
    await read('undo', some);
    assert.equal(state.shelf.total, 100);
    await read('batch', wide, { op: 'trash', ids });
    assert.equal(state.shelf.total, 9904);
    await read('undo', wide);
    assert.equal(state.shelf.total, 10000);
    await owner.close();
    owner = await open();
    state = null;
    assert.deepEqual(await read('read', wide), ids);
    assert.equal(await preview(ids[0]), original);
    assert.equal((await map({})).window.count, 101036);
    console.log('OK reopened after 96-item mutations');
  } finally {
    await owner.close();
  }
}
if (process.argv[3] === 'bulk')
  bulk().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });

// Run last on a disposable trial. This appends two batches and leaves the
// baseline export and both new batches available for manual inspection.
async function incoming() {
  const api = resolve(
    process.env.FILES_API ||
      'tools/home-runtime/node_modules/@cruxgarden/local-api',
  );
  assert.ok(fs.existsSync(join(dir, 'files.version')));
  const db = await require(api).LocalGraphRuntime.open(join(dir, 'files.db'));
  try {
    const { n } = await db.get(
      "SELECT count(*) n FROM cruxes WHERE deleted IS NULL AND json_extract(meta,'$.files.file')='original'",
    );
    assert.equal(n, 100000);
  } finally {
    await db.close();
  }
  const source = fs.mkdtempSync(join(base, 'Inventory-'));
  const url = pathToFileURL(source).href;
  const file = (i) => join(source, 'Inventory-' + i + '.txt');
  for (let i = 0; i < 1000; i++) fs.writeFileSync(file(i), 'record ' + i);
  for (let round = 0; round < 3; round++) {
    const service = await openFiles(api, dir, undefined, undefined, false);
    try {
      const { ids } = await service.navigate({ v: 1, id: 1, op: 'hello' });
      const id = ids.library;
      let state;
      const send = async (op, value) => {
        const t = performance.now();
        state = await service.request({
          id,
          op,
          revision: state?.revision,
          value,
          windowed: true,
          shelf: { id, start: 0 },
        });
        assert.ifError(state.error);
        assert.ok(state.rows.length <= 144);
        console.log(
          round,
          op,
          Math.round(performance.now() - t) + 'ms',
          'rss',
          Math.round(process.memoryUsage().rss / 1048576),
          state.rows.length,
          JSON.stringify(state.migration?.incoming || {}),
        );
      };
      await send('read');
      if (round === 1) {
        fs.renameSync(file(0), join(source, 'moved.txt'));
        fs.writeFileSync(file(5), 'updated');
        fs.unlinkSync(file(6));
        fs.writeFileSync(file(1000), 'new');
      }
      if (round) {
        const started = performance.now();
        await service.pollFolder();
        console.log(
          round,
          'poll',
          Math.round(performance.now() - started) + 'ms',
        );
        await send('read');
        assert.equal(state.watch.state, round === 1 ? 'changed' : 'current');
        assert.equal(state.migration, null);
      }
      await send(
        'inspect',
        round ? { folder: 'watched' } : { urls: [url], folder: 'incoming' },
      );
      assert.equal(state.migration.count, [1000, 2, 0][round]);
      assert.equal(state.migration.incoming.changed, [0, 1, 0][round]);
      assert.equal(state.migration.incoming.missing, round ? 1 : 0);
      await send(
        round === 2 ? 'cancel' : 'migrate',
        round === 0 ? { watch: true } : null,
      );
      if (round === 2) {
        await send('unwatch');
        assert.equal(state.watch, null);
      }
    } finally {
      await service.close();
    }
  }
  console.log(
    'peak RSS (MiB)',
    Math.round(process.resourceUsage().maxRSS / 1024),
  );
}

if (process.argv[3] === 'incoming')
  incoming().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
