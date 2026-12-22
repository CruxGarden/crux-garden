const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const { createHash } = require('node:crypto');
const { openFiles } = require('./file-owner.cjs');
const { copyFolder } = require('./folder-copy.cjs');

function temp(t) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'home-media-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('one-time native Jellyfin export checks membership, IDs, media headers and private destinations', async (t) => {
  const dir = temp(t),
    source = temp(t),
    out = temp(t);
  const wav = Buffer.alloc(2400);
  wav.write('RIFF');
  wav.write('WAVE', 8);
  const film = Buffer.alloc(3 * 1024 * 1024 + 51);
  film.writeUInt32BE(20);
  film.write('ftyp', 4);
  const files = {
    'My song.wav': wav,
    'Film.mp4': film,
    'Receipt.txt': Buffer.from('private text'),
    'Wrong.mp4': wav,
  };
  const urls = Object.keys(files).map((name) => {
    const path = join(source, name);
    fs.writeFileSync(path, files[name]);
    return pathToFileURL(path).href;
  });
  const owner = await openFiles(
    resolve(process.env.FILES_API),
    dir,
    undefined,
    () => 'off',
    false,
    async () => {},
  );
  t.after(() => owner.close());
  let state = await owner.request({ op: 'read', windowed: true });
  for (const op of ['inspect', 'migrate']) {
    state = await owner.request({
      op,
      id: state.rows[0].id,
      windowed: true,
      revision: state.revision,
      value: { urls, folder: false },
    });
    assert.ifError(state.error);
  }
  const [song, movie, text, wrong] = Object.keys(files).map(
    (name) => state.rows.find((r) => r.title === name).id,
  );
  const request = (extra = {}, value = {}) =>
    owner.request({
      op: 'jellyfinExport',
      windowed: true,
      revision: state.revision,
      value: {
        consent: 'copy-once',
        url: pathToFileURL(out).href,
        ids: [song, movie],
        ...value,
      },
      ...extra,
    });
  for (const packet of [
    { browser: true },
    { windowed: false },
    { revision: 'expired' },
  ])
    assert.ok((await request(packet)).error);
  for (const value of [
    { consent: '' },
    { ids: [song, text] },
    { ids: [song, wrong] },
    { ids: [movie, movie] },
    { ids: [song, dir] },
    { ids: [] },
    { url: pathToFileURL(dir).href },
  ])
    assert.ok((await request({}, value)).error);
  assert.deepEqual(fs.readdirSync(out), []);
  const exported = await request();
  assert.ifError(exported.error);
  const { name, folders, count } = exported.copiedMedia;
  assert.deepEqual(folders, ['Music', 'Videos']);
  assert.equal(count, 2);
  assert.deepEqual(
    fs.readFileSync(join(out, name, 'Music', 'My song.wav')),
    wav,
  );
  assert.deepEqual(
    fs.readFileSync(join(out, name, 'Videos', 'Film.mp4')),
    film,
  );
  state = await owner.request({
    op: 'trash',
    id: song,
    revision: state.revision,
    windowed: true,
  });
  assert.ifError(state.error);
  assert.ok((await request()).error);
  assert.deepEqual(fs.readdirSync(out), [name]);
  assert.deepEqual(
    fs.readFileSync(join(out, name, 'Music', 'My song.wav')),
    wav,
  );
});

test('folder copies fail closed on collisions, bad digests and withdrawn consent', async (t) => {
  const dir = temp(t),
    out = temp(t);
  const data = Buffer.from('from a private object');
  const entry = {
    size: data.length,
    fingerprint: createHash('sha256').update(data).digest('hex'),
  };
  const copy = (options = {}) =>
    copyFolder({
      dir,
      url: pathToFileURL(out),
      name: 'New',
      items: [{ parts: ['Movie', 'x'], entry }],
      check: async () => true,
      store: { read: async () => data },
      ...options,
    });
  let n = 0;
  await assert.rejects(copy({ check: async () => ++n === 1 }));
  await assert.rejects(
    copy({ store: { read: async () => Buffer.alloc(data.length) } }),
  );
  for (const name of ['../outside', 'a/b', 'nul.txt', '..', 'trail.'])
    await assert.rejects(copy({ name }));
  await assert.rejects(
    copy({
      items: [
        { parts: ['A'], entry },
        { parts: ['a'], entry },
      ],
    }),
  );
  assert.deepEqual(fs.readdirSync(out), []);
  await copy();
  await assert.rejects(copy());
  assert.deepEqual(fs.readFileSync(join(out, 'New', 'Movie', 'x')), data);
});

test('one complete folder is published only under the selected parent', async (t) => {
  const dir = temp(t),
    out = temp(t);
  const data = Buffer.from('synthetic audio');
  const entry = {
    size: data.length,
    fingerprint: createHash('sha256').update(data).digest('hex'),
  };
  const target = join(out, 'destination');
  fs.mkdirSync(target);
  const options = {
    dir,
    url: pathToFileURL(target),
    name: 'Set',
    items: [{ parts: ['x'], entry }],
    check: async () => true,
    store: { read: async () => data },
  };
  await assert.rejects(
    copyFolder({ ...options, items: Array(129).fill(options.items[0]) }),
  );
  await assert.rejects(
    copyFolder({ ...options, url: 'https://example.invalid/' }),
  );
  if (process.platform !== 'win32') {
    const link = join(out, 'link');
    fs.symlinkSync(target, link, 'dir');
    await assert.rejects(copyFolder({ ...options, url: pathToFileURL(link) }));
    fs.unlinkSync(link);
  }
  let rev = 0;
  await assert.rejects(
    copyFolder({
      ...options,
      check: async () => {
        if (++rev === 2) {
          fs.renameSync(target, target + '.moved');
          fs.mkdirSync(target);
          fs.writeFileSync(join(target, 'mine'), 'keep');
        }
        return true;
      },
    }),
  );
  assert.deepEqual(fs.readdirSync(target), ['mine']);
  assert.equal(fs.readFileSync(join(target, 'mine'), 'utf8'), 'keep');
  assert.ok(!fs.existsSync(join(target + '.moved', 'Set')));
});
