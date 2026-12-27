// Same isolated runtime as file-owner.test.cjs. No accounts or provider clients.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { dirname, join, resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const { openFiles } = require('./file-owner.cjs');
const api = resolve(process.env.FILES_API || '../api/build/local-runtime');

async function fixture(t) {
  const base = fs.mkdtempSync(join(tmpdir(), 'downloaded-export-'));
  const dir = join(base, 'profile');
  fs.mkdirSync(dir);
  const owner = await openFiles(api, dir, undefined, undefined, false);
  t.after(async () => {
    await owner.close();
    fs.rmSync(base, { recursive: true, force: true });
  });
  let state = await owner.request({ op: 'read' });
  const id = state.rows[0].id;
  async function send(op, value, error, paused = false) {
    const result = await owner.request({
      op,
      id,
      value,
      revision: state.revision,
    });
    if (error) {
      assert.match(result.error, error);
      if (paused) assert.ok(result.migration);
      else assert.equal(result.migration, null);
    } else assert.ifError(result.error);
    if (op !== 'transferHistory') state = result;
    return result;
  }
  let serial = 0;
  function source(files) {
    const root = join(base, 'source-' + serial++);
    fs.mkdirSync(root);
    for (const [name, bytes] of Object.entries(files)) {
      const file = join(root, name);
      fs.mkdirSync(dirname(file), { recursive: true });
      fs.writeFileSync(file, bytes);
    }
    return root;
  }
  function inspect(folder, root, error) {
    return send('inspect', { folder, urls: [pathToFileURL(root).href] }, error);
  }
  return { send, source, inspect };
}

test('named downloads keep originals and sidecars and share repeat protection with ordinary exports', async (t) => {
  const { send, source, inspect } = await fixture(t);
  for (const [mode, label, files] of [
    [
      'takeout',
      'Google Photos Takeout',
      {
        'Dawn/sky.jpg': 'sky',
        'Dawn/sky.jpg.supplemental-metadata.json': JSON.stringify({
          title: 'sky.jpg',
          photoTakenTime: { timestamp: '1630258942' },
        }),
      },
    ],
    [
      'drive-export',
      'Google Drive export',
      {
        'Work/Notes.docx': 'document',
        'Work/Budget.xlsx': 'spreadsheet',
        'Work/Overview.pptx': 'slides',
        'Work/Assets.zip': 'original archive',
      },
    ],
    [
      'dropbox-export',
      'Dropbox folder',
      { 'Work/Brief.txt': 'Dropbox notes', 'Work/Designs.zip': 'archive' },
    ],
    [
      'onedrive-export',
      'OneDrive folder',
      { 'Work/Brief.txt': 'OneDrive notes', 'Work/Costs.xlsx': 'budget' },
    ],
    [
      'icloud-photos',
      'iCloud Photos folder',
      {
        'Photos/IMG_1.HEIC': 'still',
        'Photos/IMG_1.MOV': 'motion',
        'Photos/Photo Details.csv': 'Name\nIMG_1.HEIC\n',
      },
    ],
    [
      'icloud-drive',
      'iCloud Drive folder',
      { 'Docs/brief.txt': 'notes', 'Docs/backup.zip': 'archive' },
    ],
  ]) {
    const { migration } = await inspect(mode, source(files));
    assert.equal(migration.count, Object.keys(files).length);
    assert.equal(migration.previous, false);
    assert.equal(migration.reconciliation.photos, mode === 'takeout' ? 1 : 0);
    await send('migrate');
    const { receipt } = await send('transferHistory', { index: 0 });
    assert.equal(receipt.source, label);
    assert.equal(receipt.verified, migration.count);
    assert.equal(
      receipt.verifiedBytes,
      Object.values(files).reduce((n, s) => n + Buffer.byteLength(s), 0),
    );
    for (const kind of ['export', mode]) {
      assert.equal(
        (await inspect(kind, source(files))).migration.previous,
        true,
      );
      await send('cancel');
    }
  }
});

test('download checks reject partial, missing or unextracted originals before staging', async (t) => {
  const { send, source, inspect } = await fixture(t);
  for (const mode of [
    'takeout',
    'drive-export',
    'dropbox-export',
    'onedrive-export',
    'icloud-photos',
    'icloud-drive',
  ]) {
    for (const name of [
      '.IMG.HEIC.icloud',
      'clip.MOV.partial',
      'photos.zip.crdownload',
      'file.part',
    ]) {
      await inspect(
        mode,
        source({ 'ok.jpg': 'ok', ['deep/' + name]: 'partial' }),
        /Finish downloading/,
      );
    }
    const library = join(
      source({ 'Photo Library.photoslibrary/originals/still.jpg': 'image' }),
      'Photo Library.photoslibrary',
    );
    await inspect(mode, join(library, 'originals'), /Export the originals/);
    await inspect(mode, dirname(library), /Export the originals/);
  }
  for (const mode of ['dropbox-export', 'onedrive-export']) {
    await inspect(mode, source({ '.DS_Store': 'hidden' }), /downloaded files/);
  }
  for (const mode of ['takeout', 'icloud-photos']) {
    await inspect(
      mode,
      source({ 'images.zip': 'archive', 'ok.jpg': 'ok' }),
      /Extract the archives/,
    );
    await inspect(
      mode,
      source({ 'image.jpg.json': '{}', 'details.csv': 'Name' }),
      /Choose .*folder/,
    );
    await inspect(mode, source({ 'ok.jpg': 'ok', 'clip.MOV': '' }), /is empty/);
  }
  await inspect(
    'icloud-drive',
    source({ '.DS_Store': 'hidden' }),
    /Download files/,
  );
  if (process.platform !== 'win32') {
    // A sparse fixture simulates unavailable file contents on filesystems
    // that expose the allocation count without opening the file.
    const local = source({ 'offline.heic': '' });
    const file = join(local, 'offline.heic');
    fs.truncateSync(file, 128 * 1024);
    if (fs.statSync(file).blocks === 0)
      await inspect('icloud-photos', local, /may be offline/);
  }
  assert.equal((await send('transferHistory', { index: 0 })).total, 0);
  // The extra format checks are scoped to the explicitly selected source.
  const plain = source({ 'archive.zip': 'zip', '.hidden.icloud': '' });
  const { migration } = await inspect('export', plain);
  assert.equal(migration.count, 1);
  assert.equal(migration.excluded, 1);
  await send('cancel');
});

test('Drive intake checks for links and unopened deliveries before accepting an export', async (t) => {
  const { send, source, inspect } = await fixture(t);
  const mode = 'drive-export';
  for (const suffix of ['gdoc', 'GSHEET', 'gslides', 'gdraw', 'gshortcut'])
    await inspect(
      mode,
      source({ 'copy.txt': 'ok', ['Work/Document.' + suffix]: 'link' }),
      /Export the document/,
    );
  for (const archive of [
    'takeout-20261220T164000Z-001.zip',
    'takeout-20261220T164000Z-001.tgz',
    'drive-download-20261220T164000Z-001.zip',
  ])
    await inspect(
      mode,
      source({ [archive]: 'unopened' }),
      /Extract the archives/,
    );
  await inspect(
    mode,
    source({
      'archive_browser.html': 'index',
      'Takeout/Drive/Notes.docx': 'notes',
    }),
    /Choose the Drive folder/,
  );
  await inspect(mode, source({}), /Choose the extracted Drive folder/);
  assert.equal((await send('transferHistory', { index: 0 })).total, 0);
});

// Every part has a visible original. A bad sibling must not disappear as
// hidden metadata, or let an earlier original through as a partial import.
for (const [problem, error, paths] of [
  [
    'hidden iCloud placeholders',
    /Finish downloading/,
    ['.third.zip.icloud', '02/.photo.jpg.icloud', '02/Album/.clip.MOV.icloud'],
  ],
  [
    'unfinished downloads',
    /Finish downloading/,
    [
      '02/movie.MOV.partial',
      '02/Drive/notes.part',
      '02/Photos.zip.crdownload',
      '02/photo.download/image.jpg',
    ],
  ],
  ['empty photos and videos', /is empty/, ['02/Album/pic.HEIC', '02/clip.mov']],
  [
    'Drive document links',
    /Export the document/,
    [
      '02/Drive/Letter.gdoc',
      '02/Work/Plan.GSHEET',
      '02/Slides.gslides',
      '02/Items.gshortcut',
    ],
  ],
  [
    'unextracted deliveries at a part root',
    /Extract the archives/,
    [
      '02/takeout-20261220T164000Z-001.zip',
      '02/takeout-20261220T164000Z-002.tgz',
      '02/drive-download-20261220T164000Z-001.zip',
      '02/Takeout/Drive/TAKEOUT-20261220T164000Z-002.tar.gz',
    ],
  ],
  [
    'Photos library packages',
    /Export the originals/,
    [
      '02/Photo Library.photoslibrary/originals/still.jpg',
      'Photos.photoslibrary/originals/still.jpg',
    ],
  ],
]) {
  test(
    'split export rejects ' + problem + ' without importing either part',
    async (t) => {
      const { send, source, inspect } = await fixture(t);
      const before = await send('read');
      for (const path of paths) {
        const root = source({
          '01/first.jpg': 'first',
          '02/second.txt': 'second',
          [path]: /\.(?:HEIC|mov)$/.test(path) ? '' : 'not an original',
        });
        await inspect('parts', root, error);
        // Even a stale Continue command cannot commit a subset after rejection.
        await send('migrate', undefined, /\S/);
        assert.deepEqual((await send('read')).rows, before.rows, path);
        assert.equal(
          (await send('transferHistory', { index: 0 })).total,
          0,
          path,
        );
      }
    },
  );
}

test('split export keeps ordinary user archives, visible files and photo sidecars across distinct parts', async (t) => {
  const { send, source, inspect } = await fixture(t);
  const files = {
    '01/Photos/dawn.jpg': 'sky',
    '01/Drive/Assets.zip': 'user archive',
    '02/Photos/dawn.jpg.supplemental-metadata.json': JSON.stringify({
      title: 'dawn.jpg',
      photoTakenTime: { timestamp: '1630258942' },
    }),
    '02/Drive/Notes.docx': 'visible document',
  };
  const root = source({ ...files, '02/.DS_Store': 'hidden metadata' });
  const before = await send('read');
  const { migration, rows } = await inspect('parts', root);
  assert.equal(migration.parts.count, 2);
  assert.equal(migration.count, 4);
  assert.equal(migration.excluded, 1);
  assert.equal(migration.reconciliation.photos, 1);
  assert.deepEqual(rows, before.rows);
  const saved = await send('migrate');
  const titles = saved.rows
    .filter(
      (row) =>
        row.file === 'original' &&
        !before.rows.some((old) => old.id === row.id),
    )
    .map((row) => row.title)
    .sort();
  assert.deepEqual(titles, [
    'Assets.zip',
    'Notes.docx',
    'dawn.jpg',
    'dawn.jpg.supplemental-metadata.json',
  ]);
  const { receipt, total } = await send('transferHistory', { index: 0 });
  assert.equal(total, 1);
  assert.equal(receipt.verified, 4);
  assert.equal(
    receipt.verifiedBytes,
    Object.values(files).reduce((n, text) => n + Buffer.byteLength(text), 0),
  );
  assert.equal((await inspect('parts', root)).migration.previous, true);
  await send('cancel');
});

function photoDetails(title, timestamp = '1630258942') {
  return JSON.stringify({ title, photoTakenTime: { timestamp } });
}

test('a split export never chooses between competing dates or duplicate originals', async (t) => {
  const { send, source, inspect } = await fixture(t);
  const files = {
    '01/Album/sky.jpg': 'first',
    '01/Album/sky.jpg.json': photoDetails('sky.jpg'),
    '02/Album/sky.jpg.json': photoDetails('sky.jpg', '321'),
    '03/Album/sky.jpg.supplemental-metadata.json': photoDetails(
      'sky.jpg',
      '123',
    ),
    '02/Album/river.jpg': 'second',
    '03/Album/river.jpg': 'third',
    '01/Album/river.jpg.json': photoDetails('river.jpg'),
    '02/Album/absent.jpg.json': photoDetails('absent.jpg'),
    '03/Other/sky.jpg': 'separate album',
    '01/Other/sky.jpg.json': photoDetails('sky.jpg'),
    '01/Album/set.m3u8': 'song.flac\nmissing.mp3\n../missing.wav\n',
    '02/Album/song.flac': 'song',
  };
  const root = source(files);
  const { migration } = await inspect('parts', root);
  assert.equal(migration.parts.count, 3);
  const info = migration.reconciliation;
  assert.equal(info.photos, 1);
  assert.equal(info.ambiguousPhotos, 4);
  assert.equal(info.missingPhotos, 1);
  assert.equal(info.matched, 1);
  assert.equal(info.unmatchedTracks, 2);
  assert.equal(info.unmatched, 7);
  assert.ok(Object.values(info).every(Number.isSafeInteger));
  const lost = join(root, '03/Other/sky.jpg');
  fs.renameSync(lost, lost + '.away');
  const paused = await send('migrate', undefined, /Restore the original/, true);
  assert.deepEqual(paused.migration.reconciliation, info);
  fs.renameSync(lost + '.away', lost);
  const saved = await send('migrate');
  const copies = saved.rows.filter((row) => row.file === 'original');
  assert.equal(copies.length, Object.keys(files).length);
  assert.equal(new Set(copies.map((row) => row.id)).size, copies.length);
  const linked = copies.filter(
    (row) => row.title.endsWith('.jpg') && row.uses.length,
  );
  assert.equal(linked.length, 1);
  assert.equal(saved.rows[linked[0].parent].title, 'Other');
  const { receipt } = await send('transferHistory', { index: 0 });
  assert.equal(receipt.verified, copies.length);
  assert.deepEqual(receipt.metadataIssues, {
    ambiguousPhotos: 4,
    missingPhotos: 1,
    unmatchedTracks: 2,
    unread: 0,
  });
  assert.equal(
    receipt.verifiedBytes,
    Object.values(files).reduce(
      (sum, data) => sum + Buffer.byteLength(data),
      0,
    ),
  );
  const retry = (await inspect('parts', root)).migration;
  assert.equal(retry.previous, true);
  assert.deepEqual((await send('cancel')).rows, saved.rows);
  assert.equal((await send('transferHistory', { index: 0 })).total, 1);
});

test('one Takeout folder separates absent originals from conflicting dates and unavailable tracks', async (t) => {
  const { send, source, inspect } = await fixture(t);
  const root = source({
    'Leaves/sky.jpg': 'keep',
    'Leaves/sky.jpg.json': photoDetails('sky.jpg'),
    'Leaves/sky.jpg.supplemental-metadata.json': photoDetails('sky.jpg', '456'),
    'Leaves/missing.mp4.json': photoDetails('missing.mp4'),
    'Leaves/list.m3u': 'not-here.wav\n',
  });
  const { migration } = await inspect('takeout', root);
  assert.equal(migration.reconciliation.photos, 0);
  assert.equal(migration.reconciliation.missingPhotos, 1);
  assert.equal(migration.reconciliation.ambiguousPhotos, 2);
  assert.equal(migration.reconciliation.unmatchedTracks, 1);
  const result = await send('migrate');
  assert.equal(result.rows.find((r) => r.title === 'sky.jpg').uses.length, 0);
  assert.equal(
    (await send('transferHistory', { index: 0 })).receipt.verified,
    5,
  );
});

test('cancel and recheck a missing Takeout part before copying without guessing another folder', async (t) => {
  const { send, source, inspect } = await fixture(t);
  const root = source({
    '01/A/iris.heif.json': photoDetails('iris.heif'),
    '01/A/lily.cr3.json': photoDetails('lily.cr3', 321),
    '01/A/invalid.jpg.json': photoDetails('invalid.jpg', ['123']),
    '02/A/invalid.jpg': 'keep original',
    '02/B/iris.heif': 'wrong folder',
    '02/A/lily.cr3': 'raw',
  });
  const before = await send('read');
  const first = (await inspect('parts', root)).migration;
  assert.equal(first.reconciliation.missingPhotos, 1);
  assert.equal(first.reconciliation.photos, 1);
  assert.equal(first.reconciliation.unread, 1);
  assert.deepEqual((await send('cancel')).rows, before.rows);
  assert.equal((await send('transferHistory', { index: 0 })).total, 0);
  fs.mkdirSync(join(root, '03/A'), { recursive: true });
  fs.writeFileSync(join(root, '03/A/iris.heif'), 'correct folder');
  const retry = (await inspect('parts', root)).migration;
  assert.equal(retry.parts.count, 3);
  assert.equal(retry.reconciliation.photos, 2);
  assert.equal(retry.reconciliation.unmatched, 0);
  assert.equal(retry.reconciliation.unread, 1);
  const saved = await send('migrate');
  assert.equal(saved.rows.filter((r) => r.file === 'original').length, 7);
  for (const item of saved.rows.filter((r) => r.title === 'iris.heif'))
    assert.equal(
      item.uses.length,
      saved.rows[item.parent].title === 'A' ? 1 : 0,
    );
});

test('a replaced split source at the same path must be restored before copying originals', async (t) => {
  const { source, send, inspect } = await fixture(t);
  const parts = { '01/Iris.jpg': 'first image', '02/Rose.jpg': 'next image' };
  const root = source(parts);
  const replacement = source(parts);
  await inspect('parts', root);
  fs.renameSync(root, root + '-original');
  fs.renameSync(replacement, root);
  const paused = await send('migrate', undefined, /original folder/i, true);
  assert.equal(paused.rows.filter((row) => row.file === 'original').length, 0);
  fs.renameSync(root, replacement);
  fs.renameSync(root + '-original', root);
  const done = await send('migrate');
  assert.equal(done.migration, null);
  assert.equal(done.rows.filter((row) => row.file === 'original').length, 2);
  assert.equal(
    (await send('transferHistory', { index: 0 })).receipt.verified,
    2,
  );
});

test(
  'a nonresident split original stops review before content is read',
  { skip: process.platform === 'win32' },
  async (t) => {
    const { source, inspect } = await fixture(t);
    const root = source({ '01/Iris.jpg': 'first image', '02/Rose.jpg': '' });
    const file = join(root, '02', 'Rose.jpg');
    fs.truncateSync(file, 1024 * 1024);
    if (fs.statSync(file).blocks !== 0)
      return t.skip('Fixture volume allocated the file.');
    await inspect('parts', root, /offline/);
  },
);

for (const kind of [
  'takeout',
  'drive-export',
  'dropbox-export',
  'onedrive-export',
  'icloud-photos',
  'icloud-drive',
  'parts',
]) {
  test(
    kind + ' rechecks resident data before creating folders on Copy and Resume',
    async (t) => {
      if (process.platform === 'win32')
        return t.skip('No allocated block count');
      const { send, source, inspect } = await fixture(t);
      const before = await send('read');
      const bytes = Buffer.alloc(128 * 1024);
      const root = source({ '01/atmosphere.jpg': bytes, '02/sea.jpg': 'sea' });
      const file = join(root, '01/atmosphere.jpg');
      if (fs.statSync(file).blocks === 0)
        return t.skip('Zeroes always sparse here');
      assert.equal((await inspect(kind, root)).migration.count, 2);
      fs.truncateSync(file, 0);
      fs.truncateSync(file, bytes.length);
      if (fs.statSync(file).blocks !== 0) return t.skip('No sparse files here');
      for (let i = 0; i < 2; i++) {
        const paused = await send('migrate', undefined, /may be offline/, true);
        assert.equal(paused.migration.completed, 0);
        assert.deepEqual(paused.rows, before.rows);
      }
      fs.writeFileSync(file, bytes);
      await send('migrate');
      assert.equal(
        (await send('transferHistory', { index: 0 })).receipt.verified,
        2,
      );
    },
  );
}

for (const mode of ['drive-export', 'dropbox-export', 'onedrive-export']) {
  test(
    mode + ' retries the same inventory after a reviewed original goes missing',
    async (t) => {
      const { send, source, inspect } = await fixture(t);
      const name = 'notes/after.txt';
      const root = source({ 'first.txt': 'first', [name]: 'after' });
      const original = join(root, name);
      const away = join(root, 'away');
      await inspect(mode, root);
      fs.renameSync(original, away);
      const halted = await send(
        'migrate',
        undefined,
        /Restore the original/,
        true,
      );
      assert.equal(halted.migration.verified, 1);
      assert.equal(halted.migration.sourceHint, name);
      assert.ok(!JSON.stringify(halted.migration).includes(root));
      assert.equal((await send('read')).migration.sourceHint, undefined);
      fs.renameSync(away, original);
      const finished = await send('migrate');
      assert.equal(finished.migration, null);
      assert.equal(
        finished.rows.filter((r) => r.title === 'first.txt').length,
        1,
      );
      assert.equal(
        finished.rows.filter((r) => r.title === 'after.txt').length,
        1,
      );
      assert.equal(
        (await send('transferHistory', { index: 0 })).receipt.verified,
        2,
      );
    },
  );
}

test('a named Takeout review cannot sweep in unrelated services from the package', async (t) => {
  const { send, source, inspect } = await fixture(t);
  const parent = source({
    'Takeout/Google Photos/Trip/Sun.jpg': 'sky',
    'Takeout/Drive/Travel.jpg': 'notes',
    'Takeout/Mail/Personal.mbox': 'private',
  });
  for (const [mode, correct, wrong] of [
    ['takeout', 'Google Photos', 'Drive'],
    ['drive-export', 'Drive', 'Google Photos'],
  ]) {
    const hint = new RegExp('Choose the ' + correct + ' folder');
    const packageRoot = join(parent, 'Takeout');
    for (const root of [
      parent,
      packageRoot,
      join(packageRoot, wrong),
      source({ 'archive_browser.html': 'index', 'photo.jpg': 'file' }),
    ]) {
      await inspect(mode, root, hint);
      await send('migrate', undefined, /\S/);
    }
    assert.equal(
      (await inspect(mode, join(packageRoot, correct))).migration.count,
      1,
    );
    await send('cancel');
  }
  assert.equal((await send('transferHistory', { index: 0 })).total, 0);
  // Explicitly choosing the generic export allows the complete package.
  assert.equal((await inspect('export', parent)).migration.count, 3);
  await send('cancel');
});

test('review flags top-level archives in downloaded folders without refusing ordinary ZIPs', async (t) => {
  const { send, source, inspect } = await fixture(t);
  for (const mode of [
    'drive-export',
    'dropbox-export',
    'icloud-drive',
    'onedrive-export',
    'export',
  ]) {
    const root = source({
      'Photos.ZIP': 'archive',
      'Time.tar.gz': 'archive',
      'Personal/notes.zip': 'archive',
    });
    const { migration } = await inspect(mode, root);
    assert.equal(migration.count, 3);
    assert.equal(
      migration.reconciliation.archives,
      mode === 'export' ? undefined : 2,
    );
    await send('cancel');
  }
});
