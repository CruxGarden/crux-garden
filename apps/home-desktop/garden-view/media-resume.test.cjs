const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join, basename, resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const { openFiles } = require('./file-owner.cjs');
const { mediaResume } = require('./media-original.cjs');

test('only a verified native player can resume the same original after restart', async (t) => {
  const temp = (name) => {
    const dir = fs.mkdtempSync(join(tmpdir(), name));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    return dir;
  };
  const profile = temp('media-home-');
  const source = temp('media-input-');
  const file = join(source, 'My private recording.wav');
  const bytes = Buffer.alloc(160044, 128);
  bytes.write('RIFF');
  bytes.write('WAVE', 8);
  fs.writeFileSync(file, bytes);
  const launch = () =>
    openFiles(
      resolve(process.env.FILES_API),
      profile,
      undefined,
      () => 'off',
      false,
      async () => {},
    );
  let owner = await launch();
  t.after(() => owner.close());
  const read = () => owner.request({ op: 'read', windowed: true });
  let state = await read();
  for (const op of ['inspect', 'migrate']) {
    state = await owner.request({
      op,
      windowed: true,
      id: state.rows[0].id,
      revision: state.revision,
      value: { urls: [pathToFileURL(file).href], folder: false },
    });
    assert.ifError(state.error);
  }
  fs.unlinkSync(file);
  const id = state.rows.find((item) => item.title === basename(file)).id;
  const open = (extra) =>
    owner.request({
      op: 'preview',
      id,
      windowed: true,
      revision: state.revision,
      contentOnly: true,
      mediaSlot: basename(temp('crux-reader-')),
      resume: true,
      ...extra,
    });
  const progress = (token, ms, extra) =>
    owner.request({ op: 'mediaProgress', token, ms, ...extra });
  const first = await open();
  assert.equal(first.mediaKind, 'audio');
  assert.equal(first.playback.ms, 0);
  await progress(first.playback.token, 3200);
  await progress(first.playback.token, 8200, { browser: true });
  await progress(first.playback.token, -1);
  await progress('invalid', 1000);
  for (const extra of [
    { browser: true },
    { revision: 'expired' },
    { resume: false },
  ])
    assert.equal((await open(extra)).playback, undefined);
  await owner.close();
  owner = await launch();
  state = await read();
  const second = await open();
  assert.equal(second.playback.ms, 3200);
  assert.notEqual(first.playback.token, second.playback.token);
  await progress(first.playback.token, 1234);
  const third = await open();
  assert.equal(third.playback.ms, 3200);
  await progress(third.playback.token, 0, { close: true });
  await progress(third.playback.token, 6000);
  assert.equal((await open()).playback.ms, 0);
});

test('resume records are bounded, profile and version specific, and path free', async () => {
  const saved = {};
  const db = {
    async putSetting(key, value) {
      saved[key] = value;
    },
  };
  const open = (profile = 'one') => mediaResume(db, profile, saved);
  const item = '/private/my-song.mp3';
  const store = open();
  const remember = async (id, ms) => {
    const { token } = store.open(id, 'versionA');
    await store.update({ token, ms });
  };
  await remember(item, 5000);
  assert.equal(open().open(item, 'versionA').ms, 5000);
  assert.equal(open('two').open(item, 'versionA').ms, 0);
  assert.equal(open().open(item, 'versionB').ms, 0);
  assert.equal(open().open('copy', 'versionA').ms, 0);
  assert.doesNotMatch(JSON.stringify(saved), /private|versionA|my-song/);
  for (let i = 0; i < 128; ++i) await remember(String(i), i + 1);
  assert.equal(open().open(item, 'versionA').ms, 0);
  assert.equal(open().open('127', 'versionA').ms, 128);
  saved[Object.keys(saved)[0]] = '{';
  assert.equal(open().open('127', 'versionA').ms, 0);
});
