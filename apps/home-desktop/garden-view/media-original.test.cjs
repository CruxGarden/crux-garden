const test = require('node:test');
const { createHash } = require('node:crypto');
const assert = require('node:assert/strict');
const { tmpdir } = require('node:os');
const fs = require('node:fs');
const { join, basename, resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const { openFiles } = require('./file-owner.cjs');
const { stageOriginal } = require('./media-original.cjs');

function temp(t, name) {
  const dir = fs.mkdtempSync(join(tmpdir(), name));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function wave(samples) {
  const data = Buffer.alloc(44 + samples);
  data.write('RIFF');
  data.writeUInt32LE(data.length - 8, 4);
  data.write('WAVEfmt ', 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(1, 22);
  data.writeUInt32LE(16000, 24);
  data.writeUInt32LE(16000, 28);
  data.writeUInt16LE(1, 32);
  data.writeUInt16LE(8, 34);
  data.write('data', 36);
  data.writeUInt32LE(samples, 40);
  return data.fill(128, 44);
}

test('only a current desktop preview may stage a verified original', async (t) => {
  const profile = temp(t, 'reader-home-');
  const source = temp(t, 'reader-test-');
  const samples = {
    'small.wav': wave(8000),
    'big.wav': wave(160000),
    'bad.mp3': Buffer.from('#EXTM3U\nhttps://invalid.example/track.mp3'),
    'bad.png': Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
    'photo.png': Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGPgTNQEAAEKAJRDd0sCAAAAAElFTkSuQmCC',
      'base64',
    ),
  };
  const urls = Object.entries(samples).map(([name, bytes]) => {
    const file = join(source, name);
    fs.writeFileSync(file, bytes);
    return pathToFileURL(file).href;
  });
  const owner = await openFiles(
    resolve(process.env.FILES_API),
    profile,
    undefined,
    undefined,
    false,
    async () => {},
  );
  t.after(() => owner.close());
  let state = await owner.request({ op: 'read', windowed: true });
  for (const op of ['inspect', 'migrate']) {
    state = await owner.request({
      op,
      windowed: true,
      id: state.rows[0].id,
      revision: state.revision,
      value: { urls, folder: false },
    });
    assert.ifError(state.error);
  }
  async function preview(title, kind, extra = {}) {
    const slot = temp(t, 'crux-reader-');
    const id = state.rows.find((item) => item.title === title).id;
    const result = await owner.request({
      op: 'preview',
      windowed: true,
      id,
      revision: state.revision,
      contentOnly: true,
      mediaSlot: basename(slot),
      ...extra,
    });
    assert.equal(result.mediaKind, kind, result.error);
    assert.deepEqual(fs.readdirSync(slot), kind ? ['original'] : []);
    if (kind) {
      assert.equal(result.focus, id);
      assert.equal(result.revision, state.revision);
      assert.deepEqual(fs.readFileSync(join(slot, 'original')), samples[title]);
      assert.equal(JSON.stringify(result).includes(slot), false);
    }
  }
  await preview('small.wav', 'audio');
  await preview('big.wav', 'audio');
  await preview('photo.png', 'image');
  // A same-size replacement still has a WAV header. No partial copy or
  // decoder source may remain after the content check fails.
  const bytes = samples['big.wav'];
  const object = join(
    profile,
    'objects',
    createHash('sha256').update(bytes).digest('hex'),
  );
  const damaged = Buffer.from(bytes);
  damaged[damaged.length - 1] ^= 1;
  fs.writeFileSync(object, damaged);
  await preview('big.wav');
  fs.writeFileSync(object, bytes);
  await preview('big.wav', 'audio');
  await preview('bad.mp3');
  await preview('bad.png');
  await preview('small.wav', undefined, { browser: true });
  await preview('small.wav', undefined, { revision: 'stale' });
  await preview('small.wav', undefined, { mediaSlot: '../reader' });
  const file = state.rows.find((row) => row.title === 'big.wav');
  const parent = state.rows[file.parent];
  const oldRevision = state.revision;
  state = await owner.request({
    op: 'trash',
    windowed: true,
    id: file.id,
    expectedParent: parent.id,
    revision: state.revision,
  });
  assert.ifError(state.error);
  assert.notEqual(oldRevision, state.revision);
  await preview('big.wav');
});

test('reader refuses oversized originals before reading bytes', async () => {
  for (const title of ['photo.jpeg', 'film.mp4', 'song.flac'])
    assert.equal(
      await stageOriginal('crux-reader-ABC123', title, {
        size: 256 * 1024 * 1024,
      }),
      false,
    );
});
