// Exercise the real Home owner with one disposable folder and no providers.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { dirname, join, resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const { openFiles } = require('./file-owner.cjs');
const api = resolve(process.env.FILES_API || '../api/build/local-runtime');

async function folder(t) {
  const base = fs.mkdtempSync(join(tmpdir(), 'incoming-downloads-'));
  const profile = join(base, 'profile');
  const root = join(base, 'downloads');
  fs.mkdirSync(profile);
  fs.mkdirSync(root);
  let owner;
  t.after(async () => {
    await owner?.close();
    fs.rmSync(base, { recursive: true, force: true });
  });
  async function restart() {
    await owner?.close();
    owner = await openFiles(api, profile, undefined, undefined, false);
  }
  await restart();
  function write(name, contents) {
    const path = join(root, name);
    fs.mkdirSync(dirname(path), { recursive: true });
    fs.writeFileSync(path, contents);
    return path;
  }
  const read = () => owner.request({ op: 'read' });
  async function send(op, value, error, paused = false) {
    const { revision, rows } = await read();
    const result = await owner.request({ op, value, revision, id: rows[0].id });
    if (error) {
      assert.match(result.error, error);
      if (!paused) assert.equal(result.migration, null);
      assert.deepEqual(result.rows, rows);
    } else assert.ifError(result.error);
    return result;
  }
  async function poll() {
    await owner.pollChanges();
    return read();
  }
  const inspect = (error) =>
    send(
      'inspect',
      { folder: 'incoming', urls: [pathToFileURL(root).href] },
      error,
    );
  const review = (error) => send('inspect', { folder: 'watched' }, error);
  const enable = async () => {
    write('Photos/dawn.jpg', 'first image');
    await inspect();
    return send('migrate', { watch: true });
  };
  return { root, write, read, send, restart, poll, inspect, review, enable };
}

test('a hidden placeholder alone changes a watched folder without advancing the saved review', async (t) => {
  const f = await folder(t);
  const first = await f.enable();
  assert.equal(first.watch.state, 'current');
  const placeholder = f.write('Photos/.private-name.HEIC.icloud', 'stub');
  assert.equal((await f.poll()).watch.state, 'changed');
  const failed = await f.review(/Finish downloading/);
  assert.equal(failed.sourceReviews[0].outcome, 'failed');
  assert.equal(failed.sourceReviews[0].success, first.sourceReviews[0].success);
  assert.doesNotMatch(
    JSON.stringify(failed),
    /private-name|incoming-downloads-/,
  );
  await f.restart();
  const pending = await f.poll();
  assert.equal(pending.watch.state, 'changed');
  assert.deepEqual(pending.sourceReviews, failed.sourceReviews);
  assert.deepEqual(pending.rows, first.rows);
  fs.unlinkSync(placeholder);
  f.write('Photos/.DS_Store', 'metadata');
  assert.equal((await f.poll()).watch.state, 'current');
  const retry = await f.review();
  assert.equal(retry.migration.count, 0);
  assert.equal(retry.migration.incoming.unchanged, 1);
  assert.equal(retry.sourceReviews[0].outcome, 'complete');
});

test('partial and offline files prevent both new folder checks and watched updates', async (t) => {
  const f = await folder(t);
  const pending = f.write('album/preview.crdownload', 'in progress');
  await f.inspect(/Finish downloading/);
  assert.equal((await f.read()).watch, null);
  fs.unlinkSync(pending);
  // A leftover "album" would collide with the later "Album" on Linux.
  fs.rmdirSync(dirname(pending));
  const before = await f.enable();
  for (const [path, message] of [
    ['clip.MOV.partial', /Finish downloading/],
    ['Work/tables.xlsx.part', /Finish downloading/],
    ['upload.icloud', /Finish downloading/],
    ['Original.download/clip.jpg', /Finish downloading/],
    ['Photos.photoslibrary/originals/file.jpg', /Export the originals/],
    ['Album/picture.HEIC', /is empty/],
    ['clip.MOV', /is empty/],
    ['Drive/Plan.gdoc', /Export the document/],
    ['takeout-20261220T164000Z-001.zip', /Extract the archives/],
    ['drive-download-20261220T164000Z-001.zip', /Extract the archives/],
  ]) {
    f.write(path, /\.(HEIC|MOV)$/.test(path) ? '' : 'in progress');
    assert.equal((await f.poll()).watch.state, 'changed', path);
    await f.review(message);
    fs.rmSync(join(f.root, path.split('/')[0]), { recursive: true });
  }
  if (process.platform !== 'win32') {
    const sparse = f.write('offline.jpg', '');
    fs.truncateSync(sparse, 1024 * 128);
    if (fs.statSync(sparse).blocks === 0) {
      assert.equal((await f.poll()).watch.state, 'changed');
      await f.review(/may be offline/);
    }
    fs.unlinkSync(sparse);
  }
  assert.deepEqual((await f.read()).rows, before.rows);
  assert.equal((await f.send('transferHistory', { index: 0 })).total, 1);
});

test('a bad sibling never commits the rest of a watched update, and retry preserves both versions', async (t) => {
  const f = await folder(t);
  const before = await f.enable();
  const original = before.rows.find((row) => row.title === 'dawn.jpg');
  f.write('Photos/dawn.jpg', 'second image');
  f.write(
    'Photos/dawn.jpg.supplemental-metadata.json',
    JSON.stringify({
      title: 'dawn.jpg',
      photoTakenTime: { timestamp: '1630258942' },
    }),
  );
  f.write('Work/archive.zip', 'ordinary user archive');
  const partial = f.write('last.txt.part', 'unfinished');
  await f.review(/Finish downloading/);
  await f.send('migrate', undefined, /\S/);
  assert.deepEqual((await f.read()).rows, before.rows);
  fs.renameSync(partial, join(f.root, 'last.txt'));
  const review = await f.review();
  assert.equal(review.migration.incoming.changed, 1);
  assert.equal(review.migration.incoming.added, 3);
  assert.equal(review.migration.reconciliation.photos, 1);
  assert.deepEqual(review.rows, before.rows);
  const saved = await f.send('migrate');
  assert.equal(saved.watch.state, 'current');
  const versions = saved.rows.filter((row) => row.title === 'dawn.jpg');
  assert.equal(versions.length, 2);
  assert.equal(
    versions.find((row) => row.id === original.id).size,
    original.size,
  );
  assert.equal(
    versions.find((row) => row.id !== original.id).size,
    Buffer.byteLength('second image'),
  );
  assert.equal(
    (await f.send('transferHistory', { index: 0 })).receipt.verified,
    4,
  );
  await f.restart();
  assert.equal((await f.poll()).watch.state, 'current');
  const again = await f.review();
  assert.equal(again.migration.count, 0);
  assert.equal(again.migration.incoming.unchanged, 4);
});

test('a reviewed file that becomes offline is refused before creating its update folder', async (t) => {
  if (process.platform === 'win32') return t.skip('No allocated block count');
  const f = await folder(t);
  const before = await f.enable();
  const bytes = Buffer.alloc(128 * 1024);
  const path = f.write('new.bin', bytes);
  if (fs.statSync(path).blocks === 0)
    return t.skip('Zeroes always sparse here');
  assert.equal((await f.review()).migration.count, 1);
  // Same identity, size and digest as the approved original. Metadata alone
  // must block opening the newly sparse file, even on Resume.
  fs.truncateSync(path, 0);
  fs.truncateSync(path, bytes.length);
  if (fs.statSync(path).blocks !== 0) return t.skip('No sparse files here');
  const paused = await f.send('migrate', undefined, /may be offline/, true);
  assert.equal(paused.migration.completed, 0);
  assert.deepEqual(paused.rows, before.rows);
  await f.restart();
  const retry = await f.send('migrate', undefined, /may be offline/, true);
  assert.equal(retry.migration.completed, 0);
  fs.writeFileSync(path, bytes);
  const saved = await f.send('migrate');
  assert.equal(saved.rows.filter((row) => row.title === 'new.bin').length, 1);
});
