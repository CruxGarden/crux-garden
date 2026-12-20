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
  async function send(op, value, error) {
    const result = await owner.request({
      op,
      id,
      value,
      revision: state.revision,
    });
    if (error) {
      assert.match(result.error, error);
      assert.equal(result.migration, null);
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
