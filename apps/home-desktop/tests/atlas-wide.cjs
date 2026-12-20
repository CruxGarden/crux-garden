// Generated trial for the local folder production batch boundary.
const fs = require('node:fs');
const { join, resolve, basename } = require('node:path');
const { pathToFileURL } = require('node:url');
const assert = require('node:assert/strict');
const { verifyOriginal } = require('./verify-original.cjs');
const { openFiles } = require('../garden-view/file-owner.cjs');
const { blobStore } = require('../garden-view/object-store.cjs');
// One disposable directory per attempt. No user-selected source or destination.
assert.equal(
  process.argv.length,
  4,
  'Supply an empty Garden-Trial directory and --pilot or --full',
);
assert(process.env.FILES_API, 'Set FILES_API to the bundled Home runtime');
const base = resolve(process.argv[2]);
assert.match(basename(base), /^Garden-Trial-[A-Za-z0-9]+$/);
assert(fs.lstatSync(base).isDirectory());
assert(['--pilot', '--full'].includes(process.argv[3]));

const api = resolve(process.env.FILES_API);
const root = join(base, 'Sources', 'Expeditions');
const dir = join(base, 'Home-v1');
const marker = join(base, '.wide-copy');
const pilot = process.argv[3] === '--pilot';
const cap = pilot ? 1000 : 250000;
const count = cap + 1,
  bytes = count * 6;
const label = 'Generated wide copy ' + count + '\n';
const start = performance.now();
function report(event, detail = {}) {
  const r = process.resourceUsage();
  console.log(
    JSON.stringify({
      event,
      ...detail,
      elapsed: Math.round(performance.now() - start),
      cpu: Math.round((r.userCPUTime + r.systemCPUTime) / 1000),
      peak: Math.round(r.maxRSS / 1024),
    }),
  );
}
function space() {
  const { bavail, bsize } = fs.statfsSync(base);
  assert(
    bavail * bsize > (pilot ? 4 : 20) * 1024 ** 3,
    'Stop for disk pressure',
  );
}
async function copyFolder() {
  assert.equal(fs.readdirSync(base).length, 0);
  space();
  fs.writeFileSync(marker, label, { flag: 'wx' });
  fs.mkdirSync(dir);
  fs.mkdirSync(root, { recursive: true });
  for (let i = 0; i < count; i++) {
    if (i % 10000 === 0) space();
    const name = String(i).padStart(6, '0');
    fs.writeFileSync(join(root, name + '.txt'), name, { flag: 'wx' });
  }
  report('generated', { count, bytes });
  const controller = new AbortController();
  let completed = 0,
    reads = 0,
    rechecked = -1,
    replayReads = 0,
    current = 0,
    visible = 0,
    owner,
    id,
    revision;
  const every = cap / 10;
  const check = async (n) => {
    const now = performance.now();
    const reply = await owner.navigate({
      op: 'map',
      id: 12,
      v: 1,
      query: 'type:file',
      windowed: true,
    });
    assert.equal(reply.result.hits.total, n);
    assert.equal(reply.result.hits.items.length, Math.min(n, 24));
    return +(performance.now() - now).toFixed(2);
  };
  const between = async () => {
    // After reopening, readers must see the paused shelf throughout replay.
    if (rechecked === (replayReads + 1) * 10) {
      const ms = await check(visible);
      replayReads++;
      report('replay-read', { rechecked, ms, visible });
      space();
    }
    // Each concurrent reader must still see the pre-transfer membership.
    if (completed === current || !completed || completed % every !== 0) return;
    current = completed;
    const ms = await check(visible);
    reads++;
    report('concurrent', { completed, ms, visible });
    space();
  };
  const progress = (n, total) => {
    if (!total) {
      if (n % 25600 === 0) {
        report('review', { n });
        space();
      }
      return;
    }
    completed = n;
    if (n % 5000 === 0) {
      report('committed', { n });
      space();
    }
    if (n === cap) controller.abort();
  };
  const open = async () => {
    owner = await openFiles(
      api,
      dir,
      progress,
      undefined,
      false,
      between,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      pilot ? { entries: cap } : undefined,
    );
    id = (await owner.navigate({ op: 'hello', id: 1, v: 1 })).ids.library;
    const state = await owner.request({ op: 'read', windowed: true });
    assert.ifError(state.error);
    revision = state.revision;
    return state;
  };
  const send = async (op, signal, rechecking) => {
    const reply = await owner.request(
      {
        op,
        id,
        windowed: true,
        revision,
        value: { folder: true, urls: [pathToFileURL(root).href] },
      },
      signal,
      rechecking,
    );
    assert.ifError(reply.error);
    revision = reply.revision;
    return reply;
  };
  try {
    await open();
    await check(0);
    const review = (await send('inspect')).migration;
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
    report('reviewed', {
      batches: review.batches,
      required: review.space.required,
    });
    space();
    // The first checkpoint includes the parent. Two files remain to copy.
    const pause = (await send('migrate', controller.signal)).migration;
    assert.equal(pause.completed, cap);
    assert.equal(reads, 10);
    report('paused', { reads, completed, ms: await check(cap - 1) });
    await owner.close();
    owner = undefined;
    visible = cap - 1;
    const recovered = (await open()).migration;
    assert.equal(recovered.completed, cap);
    assert.equal(recovered.batches, 2);
    report('reopened', { ms: await check(cap - 1) });
    const end = await send('migrate', undefined, (percent) => {
      assert.equal(completed, cap);
      assert.equal(percent, rechecked + 1);
      rechecked = percent;
      if (percent % 10 === 0) report('rechecking', { percent });
    });
    assert.equal(rechecked, 100);
    assert.equal(replayReads, 10);
    assert.equal(end.migration, null);
    report('complete', { ms: await check(count) });
    space();
  } finally {
    if (owner) await owner.close();
  }
}
function closed(profile) {
  assert.equal(fs.readFileSync(marker, 'utf8'), label);
  assert(fs.lstatSync(profile).isDirectory());
  assert(!fs.existsSync(join(profile, 'owner.lock')));
  for (const name of ['files.db', 'objects.db']) {
    assert(fs.lstatSync(join(profile, name)).isFile());
    const wal = join(profile, name + '-wal');
    assert(!fs.existsSync(wal) || fs.statSync(wal).size === 0);
  }
}

// Derive the six original bytes from the filename. A restored copy
// must work without the Sources directory or the original database.
async function verify(dir) {
  closed(dir);
  const db = await require(api).LocalGraphRuntime.open(join(dir, 'files.db'));
  const store = blobStore(
    api,
    dir,
    fs.readFileSync(join(dir, 'files.version'), 'utf8'),
  );
  try {
    const library = JSON.parse(
      (await db.listSettings()).find((r) => r.key === 'home:destinations:1')
        .value,
    ).ids.library;
    const folders = await db.all(
      "SELECT c.id FROM cruxes c JOIN dimensions d ON c.id=d.target_id WHERE c.deleted IS NULL AND c.title='Expeditions' AND c.kind='garden' AND d.type='garden' AND d.kind='membership' AND d.deleted IS NULL AND d.source_id=?",
      [library],
    );
    assert.equal(folders.length, 1);
    const seen = Buffer.alloc(count);
    let n = 0,
      after = 0,
      size = 0;
    while (true) {
      const part = await db.all(
        "SELECT c.rowid seq,c.id,c.title,c.meta,d.source_id parent FROM cruxes c JOIN dimensions d ON d.target_id=c.id WHERE c.rowid>? AND c.deleted IS NULL AND c.kind='page' AND d.type='garden' AND d.kind='membership' AND d.deleted IS NULL AND json_extract(c.meta,'$.files.file')='original' ORDER BY c.rowid LIMIT 512",
        [after],
      );
      if (!part.length) break;
      for (const row of part) {
        assert.equal(row.parent, folders[0].id);
        assert.match(row.title, /^[0-9]{6}\.txt$/);
        const i = Number(row.title.substring(0, 6));
        assert.equal(seen[i], 0);
        seen[i] = 1;
        const file = JSON.parse(row.meta).files;
        assert.equal(file.source, row.title);
        const expected = Buffer.from(row.title.substring(0, 6));
        await verifyOriginal(db, store, row, expected);
        n++;
        size += expected.length;
        if (n % 25000 === 0) {
          report('checked', { n });
          space();
        }
      }
      after = part.at(-1).seq;
    }
    assert.equal(n, count);
    assert.equal(size, bytes);
    report('verified', { n, size });
  } finally {
    store.close();
    await db.close();
  }
  const owner = await openFiles(api, dir, undefined, undefined, false);
  try {
    await owner.navigate({ op: 'hello', id: 1, v: 1 });
    const state = await owner.request({ op: 'read', windowed: true });
    assert.ifError(state.error);
    assert.equal(state.migration, null);
    const map = async (query) => {
      const result = (
        await owner.navigate({ op: 'map', id: 2, v: 1, query, windowed: true })
      ).result;
      return result.hits;
    };
    assert.equal((await map('type:file')).total, count);
    while (await owner.indexSlice()) {}
    const last = String(cap).padStart(6, '0') + '.txt';
    const hits = await map(last + ' type:txt');
    assert.equal(hits.total, 1);
    assert.equal(hits.items[0].title, last);
    report('navigation', { last });
  } finally {
    await owner.close();
  }
}

function copyClosed(from, name) {
  closed(from);
  space();
  const destination = join(base, name);
  fs.mkdirSync(destination);
  const target = join(destination, 'Home-v1');
  fs.cpSync(from, target, {
    recursive: true,
    force: false,
    errorOnExist: true,
    filter: (path) => {
      assert(!fs.lstatSync(path).isSymbolicLink());
      return true;
    },
  });
  closed(target);
  return target;
}
async function run() {
  await copyFolder();
  // The old source URL must no longer resolve during either read-back.
  fs.renameSync(root, join(base, 'Disconnected'));
  await verify(dir);
  const backup = copyClosed(dir, 'Backup');
  const restored = copyClosed(backup, 'Restored');
  await verify(restored);
  const databaseBytes = (profile) =>
    ['files.db', 'objects.db'].reduce(
      (total, name) => total + fs.statSync(join(profile, name)).size,
      0,
    );
  report('restored', {
    count,
    bytes,
    databaseBytes: databaseBytes(dir),
    restoredBytes: databaseBytes(restored),
  });
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
