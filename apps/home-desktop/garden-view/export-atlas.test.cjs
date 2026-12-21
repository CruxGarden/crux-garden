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
      // Four silent unsigned PCM samples, mono, 8 kHz.
      'Birdsong.wav': Buffer.from(
        '524946462800000057415645666d74201000000001000100401f0000401f000001000800646174610400000080808080',
        'hex',
      ),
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
  // Takeout recorded capture in 2021 and modification in 2023. The iCloud
  // photo has the same name and a 2025 modification date, but no capture date.
  const photos = copied.filter((row) => row.title === 'Dawn.png');
  const takeout = photos.find((row) => row.folder === 'takeout');
  const icloud = photos.find((row) => row.folder === 'icloud-photos');
  async function searchAtlas(query, options) {
    const { hits } = await navigate('map', { query, ...options });
    assert.ok(hits, 'Expected Atlas search results for ' + query);
    return hits;
  }
  const ids = (hits) => hits.items.map((item) => item.id);
  assert.deepEqual(
    ids(await searchAtlas('Dawn type:png')).sort(),
    photos.map((row) => row.id).sort(),
  );
  assert.deepEqual(ids(await searchAtlas('Dawn type:png year:2023')), [
    takeout.id,
  ]);
  assert.equal((await searchAtlas('Dawn type:png year:2021')).total, 0);
  const captured = await searchAtlas('captured:2021');
  assert.deepEqual(ids(captured), [takeout.id]);
  assert.deepEqual(captured.matchFields, ['captured']);
  assert.equal((await searchAtlas('captured:2023')).total, 0);
  assert.equal((await searchAtlas('captured:2025')).total, 0);
  assert.match((await searchAtlas('captured:202')).hint, /captured:YYYY/);
  const combined = await searchAtlas('Dawn type:png captured:2021 year:2023', {
    secondPane: true,
    within: takeout.within,
  });
  assert.deepEqual(ids(combined), [takeout.id]);
  assert.deepEqual(combined.matchFields, [
    'title',
    'modified',
    'captured',
    'type',
  ]);
  assert.equal((await searchAtlas('captured:2021 year:2025')).total, 0);
  const outside = await searchAtlas('captured:2021', {
    secondPane: true,
    within: icloud.within,
  });
  assert.equal(outside.total, 0);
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
    const kind = { png: 'image', MOV: 'video', wav: 'audio' }[
      title.split('.').pop()
    ];
    if (kind) {
      const slot = fs.mkdtempSync(join(tmpdir(), 'crux-reader-'));
      try {
        const preview = await files('preview', undefined, cruxId, {
          contentOnly: true,
          mediaSlot: basename(slot),
        });
        assert.equal(preview.focus, id);
        assert.equal(preview.mediaKind, kind);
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

  // The same offline copy can be opened privately from Gyro with search
  // permission alone. Neither file data nor search terms belong in history.
  await home.close();
  home = undefined;
  const streamChat = t.mock.fn();
  home = await startHome(runtime, profile, {
    access: () => 'search',
    localInference: { discoverModels: async () => ['test'], streamChat },
  });
  const provider = 'ollama';
  await home.chat({ op: 'models', provider });
  const connected = await home.chat({ op: 'connect', provider, model: 'test' });
  assert.equal(connected.connected, true);
  const search = await home.chat({
    op: 'findFiles',
    query: 'Birdsong',
    confirm: true,
  });
  assert.equal(search.choices.length, 1);
  const slot = fs.mkdtempSync(join(tmpdir(), 'crux-reader-'));
  try {
    const open = {
      op: 'openFile',
      token: search.choices[0].token,
      confirm: true,
      mediaSlot: basename(slot),
    };
    const result = await home.chat(open);
    assert.ifError(result.error);
    assert.equal(result.reader.mediaKind, 'audio');
    assert.equal(result.reader.text, undefined);
    assert.deepEqual(
      fs.readFileSync(join(slot, 'original')),
      copied.find((row) => row.title === 'Birdsong.wav').bytes,
    );
    assert.ok((await home.chat(open)).error);
    assert.equal(streamChat.mock.callCount(), 0);
    assert.deepEqual(await home.chat({ op: 'history' }), {
      topics: [],
      topic: null,
    });
  } finally {
    fs.rmSync(slot, { recursive: true, force: true });
  }
});
