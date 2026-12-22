const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const { startHome } = require('./home.cjs');
const runtime = resolve(process.env.FILES_API);

async function fixture(t, options = {}) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'home-library-'));
  const profile = join(dir, 'profile');
  fs.mkdirSync(profile);
  let home, state;
  t.after(async () => {
    await home?.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  async function send(op, id, value, extra) {
    const reply = await home.request({
      op,
      id,
      value,
      windowed: true,
      revision: state?.revision,
      ...extra,
    });
    if (reply.rows) state = reply;
    return reply;
  }
  async function act(...args) {
    const reply = await send(...args);
    assert.ifError(reply.error);
    return reply;
  }
  async function restart() {
    await home?.close();
    home = await startHome(runtime, profile, options);
    await act('read');
  }
  await restart();
  const root = state.rows[0].id;
  async function add(id, files) {
    const urls = Object.entries(files).map(([name, bytes]) => {
      const file = join(dir, name);
      fs.writeFileSync(file, bytes);
      return pathToFileURL(file).href;
    });
    await act('inspect', id, { urls, folder: false });
    await act('migrate', id);
    for (const file of urls) fs.unlinkSync(new URL(file));
  }
  async function manage(action, id = root, folders = ['Music']) {
    return (
      await act('mediaLibrary', id, {
        app: 'jellyfin',
        action,
        folders,
        consent: 'current-and-future',
      })
    ).mediaLibrary;
  }
  return {
    root,
    add,
    act,
    manage,
    send,
    restart,
    profile,
    row: (name) => state.rows.find((r) => r.title === name),
  };
}
const list = async (url) => {
  const response = await fetch(url, {
    method: 'PROPFIND',
    headers: { Depth: '1' },
  });
  assert.equal(response.status, 207);
  const xml = await response.text();
  return [...xml.matchAll(/<D:href>([^<]+)<\/D:href>/g)]
    .slice(1)
    .map((m) => new URL(m[1], url).href);
};
const song = Buffer.alloc(1600);
song.write('RIFF');
song.write('WAVE', 8);
const clip = Buffer.alloc(2 * 1024 * 1024 + 1, 77);
clip.writeUInt32BE(20);
clip.write('ftyp', 4);

test('only the native owner can grant specific media types and revoke the mount', async (t) => {
  const { root, send, manage } = await fixture(t);
  const value = {
    app: 'jellyfin',
    action: 'share',
    folders: ['Music'],
    consent: 'current-and-future',
  };
  for (const extra of [
    { browser: true },
    { revision: 'stale' },
    { windowed: false },
  ])
    assert.ok((await send('mediaLibrary', root, value, extra)).error);
  for (const change of [
    { folders: [] },
    { folders: ['All'] },
    { app: 'unknown' },
    { consent: '' },
  ])
    assert.ok(
      (await send('mediaLibrary', root, { ...value, ...change })).error,
    );
  assert.equal((await manage('status')).url, undefined);
  const { url } = await manage('share');
  assert.ok(url);
  assert.deepEqual(await list(url), [url + 'Music/']);
  assert.equal(
    (
      await fetch(url + 'Videos/', {
        method: 'PROPFIND',
        headers: { Depth: '1' },
      })
    ).status,
    404,
  );
  assert.equal(
    (await fetch(url, { headers: { Origin: 'https://example.com' } })).status,
    404,
  );
  assert.equal((await fetch(new URL('/wrong/', url))).status, 404);
  for (const method of ['PUT', 'POST', 'DELETE', 'MKCOL', 'MOVE', 'COPY'])
    assert.equal((await fetch(url, { method })).status, 405);
  await manage('revoke');
  await assert.rejects(fetch(url));
  assert.notEqual((await manage('share')).url, url);
});
test('live reads include new verified imports, seek without copies, respect Trash and survive restart', async (t) => {
  const { root, add, act, manage, restart, row, profile } = await fixture(t);
  await act('create', root, { garden: true, title: 'Sound' });
  const folder = row('Sound').id;
  await add(root, { 'Unshared.wav': song });
  await add(folder, {
    'Rain & sky.wav': song,
    'Bad.mp4': song,
    'Other.txt': song,
  });
  const { url } = await manage('share', folder, ['Music', 'Videos']);
  const songs = await list(url + 'Music/');
  assert.equal(songs.length, 1);
  assert.match(decodeURIComponent(songs[0]), /Rain & sky/);
  assert.deepEqual(
    Buffer.from(await (await fetch(songs[0])).arrayBuffer()),
    song,
  );
  assert.deepEqual(await list(url + 'Videos/'), []);
  await add(folder, { 'Sunrise.mp4': clip });
  const videos = await list(url + 'Videos/');
  assert.equal(videos.length, 1);
  const video = videos[0];
  const head = await fetch(video, { method: 'HEAD' });
  assert.equal(head.headers.get('content-type'), 'video/mp4');
  assert.equal(+head.headers.get('content-length'), clip.length);
  for (const [range, first, last] of [
    ['bytes=2-8', 2, 8],
    ['bytes=-31', clip.length - 31, clip.length - 1],
    ['bytes=65000-', 65000, clip.length - 1],
  ]) {
    const r = await fetch(video, { headers: { Range: range } });
    assert.equal(r.status, 206);
    assert.equal(
      r.headers.get('content-range'),
      'bytes ' + first + '-' + last + '/' + clip.length,
    );
    assert.deepEqual(
      Buffer.from(await r.arrayBuffer()),
      clip.subarray(first, last + 1),
    );
  }
  assert.equal(
    (await fetch(video, { headers: { Range: 'bytes=100-20' } })).status,
    416,
  );
  const id = row('Sunrise.mp4').id;
  await restart();
  assert.equal((await manage('status')).url, url);
  assert.deepEqual(await list(url + 'Videos/'), [video]);
  await act('trash', id, true);
  assert.deepEqual(await list(url + 'Videos/'), []);
  assert.equal((await fetch(video)).status, 404);
  await act('trash', id, false);
  assert.deepEqual(await list(url + 'Videos/'), [video]);
  assert.equal(
    fs
      .readdirSync(join(profile, 'objects'))
      .filter(
        (f) => fs.statSync(join(profile, 'objects', f)).size === clip.length,
      ).length,
    1,
  );
  await act('trash', folder, true);
  assert.equal((await manage('status')).url, undefined);
  assert.notEqual((await fetch(video)).status, 200);
  await manage('revoke');
  await restart();
  assert.equal((await manage('status')).url, undefined);
});
test('two consumers have independent grants and moves invalidate paths', async (t) => {
  const { root, row, act, manage, add, restart } = await fixture(t);
  await act('create', root, { title: 'Album', garden: true });
  const album = row('Album').id;
  await add(album, {
    'Seed.wav': song,
    'Private.mp4': clip,
    'Secret.txt': Buffer.from('not media'),
  });
  const id = row('Seed.wav').id;
  const { url } = await manage('share', album);
  const other = async (action) =>
    (
      await act('mediaLibrary', root, {
        app: 'player',
        action,
        folders: ['Videos'],
        consent: 'current-and-future',
      })
    ).mediaLibrary;
  const player = (await other('share')).url;
  assert.notEqual(new URL(player).port, new URL(url).port);
  assert.equal((await list(player + 'Videos/')).length, 1);
  assert.equal((await fetch(player + 'Music/')).status, 404);
  const [old] = await list(url + 'Music/');
  assert.ok(old);
  await act('move', id, root, { expectedParent: album });
  assert.equal((await fetch(old)).status, 404);
  await act('move', id, album, { expectedParent: root });
  assert.equal((await fetch(old)).status, 200);
  await act('rename', id, { title: 'Sprout.wav' });
  assert.equal((await fetch(old)).status, 404);
  assert.match((await list(url + 'Music/'))[0], /Sprout/);
  await manage('revoke');
  await restart();
  assert.equal((await other('status')).url, player);
  assert.equal((await list(player + 'Videos/')).length, 1);
  await other('revoke');
});
test('device profiles cannot start desktop media sharing', async (t) => {
  const { root, send } = await fixture(t, { device: true });
  const result = await send('mediaLibrary', root, {
    action: 'share',
    app: 'jellyfin',
    folders: ['Music'],
    consent: 'current-and-future',
  });
  assert.ok(result.error);
});
test('multi-page WebDAV listing includes nested imports and never treats notes or user labels as types', async (t) => {
  const { root, add, act, row, manage } = await fixture(t);
  const { url } = await manage('share');
  await act('create', root, { title: 'Earlier', garden: true });
  const folder = row('Earlier').id;
  await act('create', folder, { title: 'Fake.wav', description: 'private' });
  await act('syncTags', row('Fake.wav').id, { labels: ['music'] });
  const album = Object.fromEntries(
    Array.from({ length: 131 }, (_, i) => ['Waves ' + i + '.wav', song]),
  );
  await add(folder, album);
  const listed = await list(url + 'Music/');
  assert.equal(listed.length, 131);
  assert.equal(new Set(listed).size, 131);
  assert.ok(!listed.some((path) => path.includes('Fake')));
  assert.equal(row('Waves 10.wav').mimeType, 'audio/wav');
});

test('revocation disconnects a slow reader and denies later range requests', async (t) => {
  const { root, add, manage } = await fixture(t);
  const original = Buffer.alloc(16 * 1024 * 1024, 42);
  clip.copy(original, 0, 0, 20);
  await add(root, { 'Dusk.mp4': original });
  const { url } = await manage('share', root, ['Videos']);
  const [movie] = await list(url + 'Videos/');
  const stream = await fetch(movie);
  const reader = stream.body.getReader();
  const first = await reader.read();
  assert.equal(first.done, false);
  await manage('revoke');
  let total = first.value.byteLength;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      total += part.value.length;
    }
  } catch (error) {
    assert.match(error.message, /terminated|abort|network|closed/i);
  }
  assert.ok(total < original.length);
  await assert.rejects(fetch(movie, { headers: { Range: 'bytes=500-900' } }));
});

test('Kiwix and RetroArch get separate live views of matching originals only', async (t) => {
  const { root, add, act, send, restart } = await fixture(t);
  const share = async (app, folder, action = 'share') =>
    (
      await act('mediaLibrary', root, {
        app,
        action,
        folders: [folder],
        consent: 'current-and-future',
      })
    ).mediaLibrary;
  const { url: games } = await share('retroarch', 'Games');
  const { url: books } = await share('kiwix', 'Archives');
  assert.notEqual(games, books);
  assert.deepEqual(await list(games), [games + 'Games/']);
  assert.deepEqual(await list(books), [books + 'Archives/']);
  assert.ok(
    (
      await send('mediaLibrary', root, {
        app: 'kiwix',
        action: 'share',
        folders: ['Games'],
        consent: 'current-and-future',
      })
    ).error,
  );
  const nes = Buffer.alloc(16 + 16384);
  nes.set([78, 69, 83, 26, 1]);
  const game = Buffer.alloc(32768);
  game[0x14d] = 231;
  const color = Buffer.from(game);
  color[0x143] = 128;
  color[0x14d] = 103;
  const archive = Buffer.alloc(512);
  archive.writeUInt32LE(0x044d495a);
  archive.writeUInt16LE(6, 4);
  for (const [at, value] of [
    [24, 2],
    [28, 1],
    [32, 312],
    [48, 328],
    [56, 80],
    [72, 496],
  ])
    archive.writeUInt32LE(value, at);
  const invalid = Buffer.from(archive);
  invalid.writeUInt32LE(500, 48);
  await add(root, {
    'Knots.zim': archive,
    'Rejected.zim': invalid,
    'Split.zimaa': archive,
    'Wrong.nes': archive,
    'Test.nes': nes,
    'Cut.nes': nes.subarray(0, 1024),
    'Basic.gb': game,
    'Color.gbc': color,
    'Invalid.gbc': game,
    'Not.gb': Buffer.alloc(32768),
    'Other.wav': song,
  });
  const content = await list(games + 'Games/');
  assert.equal(content.length, 3);
  for (const [ext, bytes] of [
    ['.nes', nes],
    ['.gb', game],
    ['.gbc', color],
  ]) {
    const response = await fetch(content.find((u) => u.endsWith(ext)));
    assert.equal(response.status, 200);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
  }
  const editions = await list(books + 'Archives/');
  assert.equal(editions.length, 1);
  assert.match(editions[0], /Knots/);
  assert.deepEqual(
    Buffer.from(await (await fetch(editions[0])).arrayBuffer()),
    archive,
  );
  await restart();
  assert.equal((await list(games + 'Games/')).length, 3);
  await share('retroarch', 'Games', 'revoke');
  await assert.rejects(fetch(games));
  assert.equal((await list(books + 'Archives/')).length, 1);
});

test('preview checks nested matching originals and sidecars before consent without exposing a grant', async (t) => {
  const { root, add, act, send, manage, row, restart } = await fixture(t);
  await act('create', root, { title: 'Films', garden: true });
  const films = row('Films').id;
  await act('create', films, { title: 'Clips', garden: true });
  const clips = row('Clips').id;
  const track = '1\n00:00:01,000 --> 00:00:03,000\nHello\n';
  await add(root, { 'Secret.wav': song, 'Other.pdf': song });
  await add(clips, {
    'A.mp4': clip,
    'Not.mp4': song,
    'A.fr.srt': track,
    'Different.srt': track,
    'Other.txt': song,
  });
  await add(films, { 'A.en.srt': track, 'Song.wav': song });
  const folders = ['Music', 'Videos', 'Subtitles'];
  const value = { action: 'preview', app: 'jellyfin', folders };
  const preview = async (folder = films) => {
    let result;
    do {
      const { mediaLibrary } = await act('mediaLibrary', folder, {
        ...value,
        cursor: result?.cursor,
      });
      assert.deepEqual(Object.keys(mediaLibrary), ['preview']);
      result = mediaLibrary.preview;
    } while (result.cursor);
    return result;
  };
  assert.ok(
    (await send('mediaLibrary', films, value, { browser: true })).error,
  );
  assert.ok(
    (await send('mediaLibrary', films, { ...value, folders: ['Subtitles'] }))
      .error,
  );
  const expected = {
    counts: { Music: 1, Videos: 1, Subtitles: 1 },
    total: 3,
    skipped: 3,
    other: 1,
    excluded: ['TXT'],
  };
  assert.deepEqual(await preview(), expected);
  assert.equal((await manage('status')).url, undefined);
  await restart();
  assert.equal((await manage('status')).url, undefined);
  const { url } = await manage('share', films, folders);
  const before = await list(url + 'Videos/');
  assert.equal(before.length, 2);
  assert.deepEqual(await preview(root), expected);
  assert.deepEqual(await list(url + 'Videos/'), before);
  await add(clips, { 'New.wav': song });
  assert.equal((await preview()).counts.Music, 2);
  assert.equal((await list(url + 'Music/')).length, 2);
  assert.equal((await manage('status')).url, url);
});
test('preview never resumes after a revision change or a different cursor', async (t) => {
  const { root, add, act, send, manage } = await fixture(t);
  const files = Object.fromEntries(
    Array.from({ length: 136 }, (_, i) => [
      'Clip-' + i + '.srt',
      '1\n00:00:01,000 --> 00:00:03,000\nHello\n',
    ]),
  );
  await add(root, files);
  const value = {
    app: 'jellyfin',
    action: 'preview',
    folders: ['Videos', 'Subtitles'],
  };
  const cancelled = (await act('mediaLibrary', root, value)).mediaLibrary
    .preview.cursor;
  assert.ok((await manage('cancelPreview')).cancelled);
  assert.ok(
    (await send('mediaLibrary', root, { ...value, cursor: cancelled })).error,
  );
  const { cursor } = (await act('mediaLibrary', root, value)).mediaLibrary
    .preview;
  assert.ok(cursor);
  assert.ok(
    (await send('mediaLibrary', root, { ...value, cursor: 'bad' })).error,
  );
  await act('create', root, { title: 'Another', garden: true });
  assert.ok((await send('mediaLibrary', root, { ...value, cursor })).error);
  let result;
  do {
    result = (
      await act('mediaLibrary', root, { ...value, cursor: result?.cursor })
    ).mediaLibrary.preview;
  } while (result.cursor);
  assert.equal(result.skipped, 136);
  assert.equal(result.total, 0);
  assert.equal((await manage('status')).url, undefined);
});
