// Exercise the bundled owner with local downloads only. Same-name originals
// in different exports must still resolve to the right bytes after a restart.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { basename, join } = require('node:path');
const { pathToFileURL } = require('node:url');
const runtime = process.env.HOME_RUNTIME;
const { startHome } = require(join(runtime, 'home.cjs'));
const url = (file) => pathToFileURL(file).href;

// Two different one-pixel PNGs. The motion companion is a synthetic
// QuickTime file type box that tests byte preservation.
const downloads = [
  [
    'drive-export',
    'Google Drive export',
    {
      'Journal.txt': Buffer.from('Garden plans from Google Drive 🌳'),
    },
  ],
  [
    'icloud-drive',
    'iCloud Drive folder',
    {
      'Journal.txt': Buffer.from('Different notes from iCloud Drive 🌸'),
    },
  ],
  [
    'dropbox-export',
    'Dropbox folder',
    {
      'Journal.txt': Buffer.from('Local notes from Dropbox 🌻'),
    },
  ],
  [
    'onedrive-export',
    'OneDrive folder',
    {
      'Journal.txt': Buffer.from('Local notes from OneDrive 🌱'),
    },
  ],
  [
    'takeout',
    'Google Photos Takeout',
    {
      'Dawn.png': Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGPgTNQEAAEKAJRDd0sCAAAAAElFTkSuQmCC',
        'base64',
      ),
      'Dawn.png.supplemental-metadata.json': Buffer.from(
        JSON.stringify({
          title: 'Dawn.png',
          photoTakenTime: { timestamp: '1630258942' },
        }),
      ),
      'metadata.json': Buffer.from(
        JSON.stringify({ title: 'First light', albumData: {} }),
      ),
    },
  ],
  [
    'icloud-photos',
    'iCloud Photos folder',
    {
      'Dawn.png': Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
        'base64',
      ),
      'Dawn.MOV': Buffer.from(
        '0000001466747970717420200000000071742020',
        'hex',
      ),
    },
  ],
];

test('Atlas and Files recover each disconnected downloaded folder after Home restarts', async (t) => {
  const base = fs.mkdtempSync(join(tmpdir(), 'export-atlas-'));
  const profile = join(base, 'profile');
  const volume = join(base, 'removable');
  fs.mkdirSync(profile);
  let home;
  t.after(async () => {
    await home?.close();
    fs.rmSync(base, { recursive: true, force: true });
  });
  const read = () => home.request({ op: 'read', windowed: true });
  async function files(op, value, item, extra) {
    const { revision, rows } = await read();
    const response = await home.request({
      op,
      revision,
      windowed: true,
      id: item ?? rows[0].id,
      value,
      ...extra,
    });
    assert.ifError(response.error);
    return response;
  }
  let serial = 0;
  async function navigate(op, fields) {
    const { result } = await home.navigate({
      v: 1,
      id: ++serial,
      op,
      windowed: true,
      ...fields,
    });
    assert.ok(result);
    assert.notEqual(result.status, 'unavailable');
    assert.ok(!JSON.stringify(result).includes(base));
    return result;
  }
  const copied = [];
  home = await startHome(runtime, profile);
  for (const [folder, label, originals] of downloads) {
    const root = join(volume, folder);
    const album = join(root, 'Outings');
    fs.mkdirSync(album, { recursive: true });
    for (const [title, bytes] of Object.entries(originals)) {
      const path = join(album, title);
      fs.writeFileSync(path, bytes);
      const modified = new Date(folder === 'takeout' ? 2023 : 2025, 5, 15);
      fs.utimesSync(path, modified, modified);
    }
    const review = await files('inspect', { folder, urls: [url(root)] });
    assert.equal(review.migration.count, Object.keys(originals).length);
    assert.equal(review.migration.previous, false);
    const { rows, migration } = await files('migrate');
    assert.equal(migration, null);
    const parent = rows.find((row) => row.garden && row.title === folder);
    assert.ok(parent, label);
    const children = rows.filter(
      (row) =>
        row.file === 'original' &&
        rows[rows[row.parent].parent].id === parent.id,
    );
    assert.equal(children.length, Object.keys(originals).length);
    for (const row of children) {
      assert.equal(rows[row.parent].title, 'Outings');
      const bytes = originals[row.title];
      assert.equal(row.size, bytes.length);
      copied.push({
        folder,
        within: parent.id,
        id: row.id,
        title: row.title,
        bytes,
      });
    }
  }
  assert.equal(new Set(copied.map((row) => row.id)).size, copied.length);
  await home.close();
  home = undefined;
  fs.rmSync(volume, { recursive: true });
  assert.equal(fs.existsSync(volume), false);
  home = await startHome(runtime, profile);
  // Search immediately after reopening, before visiting Files or history.
  // Atlas filters by modification year. Takeout captured the photo in 2021.
  const photos = copied.filter((row) => row.title === 'Dawn.png');
  const all = await navigate('map', { query: 'Dawn type:png' });
  assert.deepEqual(
    all.hits.items.map((item) => item.id).sort(),
    photos.map((row) => row.id).sort(),
  );
  const dated = await navigate('map', { query: 'Dawn type:png year:2023' });
  assert.deepEqual(
    dated.hits.items.map((item) => item.id),
    [photos.find((row) => row.folder === 'takeout').id],
  );
  const receipts = new Map();
  for (let index = 0; index < downloads.length; index++) {
    const { receipt, total } = await files('transferHistory', { index });
    assert.equal(total, downloads.length);
    receipts.set(receipt.source, receipt);
  }
  for (const [, label, originals] of downloads) {
    const receipt = receipts.get(label);
    assert.ok(receipt, label);
    assert.equal(receipt.verified, Object.keys(originals).length);
    assert.equal(
      receipt.verifiedBytes,
      Object.values(originals).reduce((n, file) => n + file.length, 0),
    );
  }
  for (const { folder, within, id, title, bytes } of copied) {
    const { hits, revision } = await navigate('map', { query: title, within });
    const exact = hits.items.filter((item) => item.title === title);
    assert.deepEqual(
      exact.map((item) => item.id),
      [id],
      folder + '/' + title,
    );
    // Follow the Atlas hit directly through navigation and Files.
    const cruxId = exact[0].id;
    const { detail } = await navigate('atlasPreview', { cruxId, revision });
    assert.equal(detail.title, title);
    assert.equal(detail.size, bytes.length);
    assert.equal(detail.unreadable, undefined);
    const page = await navigate('open', { cruxId });
    assert.equal(page.item.id, id);
    assert.ok(page.chain.some((item) => item.id === within));
    if (title.endsWith('.png')) {
      assert.equal(
        detail.image,
        'data:image/png;base64,' + bytes.toString('base64'),
      );
      if (folder === 'takeout') {
        assert.equal(detail.captured, 1630258942000);
        assert.equal(detail.album, 'First light');
      } else {
        assert.equal(detail.captured, null);
        assert.equal(detail.album, null);
      }
    }
    if (/\.(png|MOV)$/.test(title)) {
      const slot = fs.mkdtempSync(join(tmpdir(), 'crux-reader-'));
      try {
        const preview = await files('preview', undefined, cruxId, {
          contentOnly: true,
          mediaSlot: basename(slot),
        });
        assert.equal(preview.focus, id);
        assert.equal(
          preview.mediaKind,
          title.endsWith('.png') ? 'image' : 'video',
        );
        assert.deepEqual(fs.readFileSync(join(slot, 'original')), bytes);
      } finally {
        fs.rmSync(slot, { recursive: true, force: true });
      }
    } else {
      assert.equal(detail.text, bytes.toString());
      const preview = await files('preview', undefined, cruxId, {
        contentOnly: true,
      });
      assert.equal(preview.focus, id);
      assert.equal(preview.text, bytes.toString());
    }
    const target = join(base, 'saved-' + id);
    await files('export', url(target), cruxId);
    assert.deepEqual(fs.readFileSync(target), bytes);
  }
});
