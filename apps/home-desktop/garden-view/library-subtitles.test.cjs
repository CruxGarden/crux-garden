const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const { startHome } = require('./home.cjs');
const captions = require('./library-subtitles.cjs');
const srt = '1\r\n00:00:01,000 --> 00:00:03,000\r\nEarth & <i>sky</i>\r\n';
const vtt = 'WEBVTT\n\n00:02.000 --> 00:03.100\nHéllo\n';
test('only bounded UTF-8 cue files with valid times are eligible', () => {
  const ok = (s) => captions.valid(Buffer.from(s), 'application/x-subrip');
  assert.ok(ok(srt));
  assert.ok(captions.valid(Buffer.from(vtt), 'text/vtt'));
  for (const value of [
    vtt,
    'private text',
    srt + '\0',
    srt.replace('01,', '04,'),
    srt + '<script>alert()</script>',
    srt + '\n\ninvalid',
    Buffer.concat([Buffer.from(srt), Buffer.from([255])]),
    Buffer.alloc(captions.limit + 1),
  ])
    assert.equal(ok(value), false);
});
test('Jellyfin pairs sidecars in the same folder only after additional consent', async (t) => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'caption-test-'));
  const profile = join(dir, 'profile');
  fs.mkdirSync(profile);
  let home, state;
  t.after(async () => {
    await home?.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  async function send(op, id, value) {
    const reply = await home.request({
      op,
      id,
      value,
      revision: state?.revision,
      windowed: true,
    });
    if (reply.rows) state = reply;
    return reply;
  }
  async function act(...args) {
    const reply = await send(...args);
    assert.ifError(reply.error);
    return reply;
  }
  async function start() {
    home = await startHome(resolve(process.env.FILES_API), profile);
    await act('read');
  }
  await start();
  const root = state.rows[0].id;
  const id = (title) => state.rows.find((r) => r.title === title).id;
  async function add(folder, files) {
    const urls = Object.entries(files).map(([name, data]) => {
      const file = join(dir, name);
      fs.writeFileSync(file, data);
      return pathToFileURL(file).href;
    });
    await act('inspect', folder, { urls, folder: false });
    await act('migrate', folder);
  }
  const manage = (action, folders) => ({
    action,
    folders,
    app: 'jellyfin',
    consent: 'current-and-future',
  });
  const share = async (folders) =>
    (await act('mediaLibrary', root, manage('share', folders))).mediaLibrary;
  const list = async (url) => {
    const r = await fetch(url, { method: 'PROPFIND', headers: { Depth: '1' } });
    assert.equal(r.status, 207);
    return [...(await r.text()).matchAll(/<D:href>([^<]+)<[/]D:href>/g)]
      .slice(1)
      .map((m) => new URL(m[1], url).href);
  };
  const clip = Buffer.alloc(500);
  clip.writeUInt32BE(20);
  clip.write('ftyp', 4);
  await act('create', root, { title: 'Elsewhere', garden: true });
  await add(id('Elsewhere'), { 'Movie.de.srt': srt });
  await add(root, {
    'Movie.en.srt': srt,
    'Movie.fr.forced.vtt': vtt,
    'Movie.srt': 'This is not a caption',
    'Missing.srt': srt,
    'Movie.txt': srt,
  });
  await add(root, { 'Movie.mp4': clip });
  assert.ok(
    (await send('mediaLibrary', root, manage('share', ['Subtitles']))).error,
  );
  assert.ok(
    (
      await send('mediaLibrary', root, {
        ...manage('share', ['Videos', 'Subtitles']),
        app: 'player',
      })
    ).error,
  );
  const basic = await share(['Videos']);
  assert.equal((await list(basic.url + 'Videos/')).length, 1);
  await act('mediaLibrary', root, manage('revoke'));
  const { url } = await share(['Videos', 'Subtitles']);
  assert.deepEqual(await list(url), [url + 'Videos/']);
  assert.equal((await fetch(url + 'Subtitles/')).status, 404);
  const files = await list(url + 'Videos/');
  assert.equal(files.length, 3);
  const video = files.find((x) => x.endsWith('.mp4'));
  const track = video.slice(0, -4) + '.en.srt';
  const other = video.slice(0, -4) + '.fr.forced.vtt';
  assert.ok(files.includes(track) && files.includes(other));
  assert.equal(await (await fetch(track)).text(), srt);
  assert.equal(await (await fetch(other)).text(), vtt);
  assert.equal(
    await (await fetch(track, { headers: { Range: 'bytes=0-3' } })).text(),
    srt.slice(0, 4),
  );
  await home.close();
  await start();
  assert.deepEqual(await list(url + 'Videos/'), files);
  await act('trash', id('Movie.mp4'), true);
  assert.equal((await fetch(track)).status, 404);
  assert.deepEqual(await list(url + 'Videos/'), []);
  await act('trash', id('Movie.mp4'), false);
  assert.deepEqual(await list(url + 'Videos/'), files);
  await act('trash', id('Movie.en.srt'), true);
  assert.deepEqual(
    await list(url + 'Videos/'),
    files.filter((f) => f !== track),
  );
  await add(root, { 'Movie.mov': clip });
  assert.equal((await fetch(other)).status, 404);
});
