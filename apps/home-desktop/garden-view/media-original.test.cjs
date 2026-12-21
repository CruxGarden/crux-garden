const test = require('node:test');
const { createHash } = require('node:crypto');
const assert = require('node:assert/strict');
const { tmpdir } = require('node:os');
const fs = require('node:fs');
const { join, basename, resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const { openFiles } = require('./file-owner.cjs');
const { stageOriginal, mediaKind } = require('./media-original.cjs');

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

// Two-by-two RGB and RGBA patterns encoded once with cwebp.
const lossy = Buffer.from(
  'UklGRjgAAABXRUJQVlA4ICwAAACQAQCdASoCAAIAAgA0JaQAAudPjMAA/vKT7Wdpsf+Gv/59wDDB/AGDhkgAAA==',
  'base64',
);
const lossless = Buffer.from(
  'UklGRiwAAABXRUJQVlA4TB8AAAAvAUAAAB8gEEjeHzqN+RcQFPwf3fxHZA/gBgwR/Q8BAA==',
  'base64',
);
const alpha = Buffer.from(
  'UklGRmIAAABXRUJQVlA4WAoAAAAQAAAAAQAAAQAAQUxQSAUAAAAAgH9AIABWUDggNgAAALABAJ0BKgIAAgACADQliAJ0AQ76QqAA/vKT7Wdpsf+Gv/59wDDB/AGDhkjp+K/lV6ykFeAAAA==',
  'base64',
);

function appendChunk(input, type, size) {
  const output = Buffer.alloc(input.length + 8 + size + (size % 2));
  input.copy(output);
  output.writeUInt32LE(output.length - 8, 4);
  output.write(type, input.length, 'latin1');
  output.writeUInt32LE(size, input.length + 4);
  return output;
}

function blankPdf(padding = 0) {
  let pdf = '%PDF-1.7\n' + ('%' + 'x'.repeat(127) + '\n').repeat(padding);
  const entries = ['0000000000 65535 f '];
  for (const fields of [
    '/Type /Catalog /Pages 2 0 R',
    '/Type /Pages /Count 1 /Kids [3 0 R]',
    '/Type /Page /Parent 2 0 R /MediaBox [0 0 100 100]',
  ]) {
    const index = entries.length;
    entries.push(String(pdf.length).padStart(10, '0') + ' 00000 n ');
    pdf += index + ' 0 obj\n<< ' + fields + ' >>\nendobj\n';
  }
  return Buffer.from(
    pdf +
      'xref\n0 4\n' +
      entries.join('\n') +
      '\ntrailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n' +
      pdf.length +
      '\n%%EOF\n',
  );
}

test('only a current desktop preview may stage a verified original', async (t) => {
  const profile = temp(t, 'reader-home-');
  const source = temp(t, 'reader-test-');
  const extended = appendChunk(alpha, 'XMP ', 135000);
  extended[20] |= 4;
  const samples = {
    'still.webp': lossy,
    'lossless.WEBP': lossless,
    'alpha.webp': alpha,
    'extended.webp': extended,
    'late-animation.webp': appendChunk(extended, 'ANMF', 16),
    'document.PDF': blankPdf(),
    'long.pdf': blankPdf(1100),
    'mislabeled.pdf': Buffer.concat([Buffer.from(' '), blankPdf()]),
    'bad.pdf': Buffer.from('%PDF-9.0\nNot a document'),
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
  for (const title of [
    'still.webp',
    'lossless.WEBP',
    'alpha.webp',
    'extended.webp',
  ])
    await preview(title, 'image');
  await preview('late-animation.webp');
  await preview('document.PDF', 'pdf');
  await preview('long.pdf', 'pdf');
  await preview('mislabeled.pdf');
  await preview('bad.pdf');
  for (const title of ['document.PDF', 'still.webp']) {
    await preview(title, undefined, { browser: true });
    await preview(title, undefined, { revision: 'old' });
    await preview(title, undefined, { mediaSlot: '../reader' });
  }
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
  for (const [title, limit] of [
    ['still.webp', 16],
    ['document.pdf', 32],
    ['apple.heic', 16],
  ])
    assert.equal(
      await stageOriginal('crux-reader-ABC123', title, {
        size: limit * 1024 * 1024 + 1,
      }),
      false,
    );
  for (const title of ['photo.jpeg', 'film.mp4', 'song.flac'])
    assert.equal(
      await stageOriginal('crux-reader-ABC123', title, {
        size: 256 * 1024 * 1024,
      }),
      false,
    );
});

function packed(slot, title, bytes) {
  return stageOriginal(
    basename(slot),
    title,
    { size: bytes.length },
    { preview: { read: async () => bytes } },
    async (_target, staged) => assert.deepEqual(staged, bytes),
  );
}

test('Ogg audio requires an opening Opus or Vorbis packet before staging', async (t) => {
  const slot = temp(t, 'crux-reader-');
  // Identification pages from the generated silent Qt playback fixtures.
  const vorbis = Buffer.from(
    '4f67675300020000000000000000cb84a76e00000000c695965e011e01766f72626973000000000122560000000000001e9d000000000000a901',
    'hex',
  );
  const opus = Buffer.from(
    '4f67675300020000000000000000e43a2ec8000000009c5b19e501134f7075734865616401013801c05d0000000000',
    'hex',
  );
  for (const name of ['sound.OGG', 'sound.oga']) {
    assert.equal(mediaKind(name), 'audio');
    for (const bytes of [vorbis, opus]) {
      assert.equal(await packed(slot, name, bytes), true);
      assert.equal(await packed(slot, name, bytes.subarray(0, -1)), false);
      for (const index of [0, 4, 5, 26, 28]) {
        const bad = Buffer.from(bytes);
        bad[index] ^= 1;
        assert.equal(await packed(slot, name, bad), false);
      }
    }
  }
  assert.equal(await packed(slot, 'sound.opus', opus), true);
  assert.equal(await packed(slot, 'sound.opus', vorbis), false);
});

test('still WebP requires consistent RIFF, frame, alpha and canvas headers', async (t) => {
  const slot = temp(t, 'crux-reader-');
  function modified(bytes, offset, change) {
    const copy = Buffer.from(bytes);
    copy[offset] = change;
    return copy;
  }
  const giant = Buffer.from(lossless);
  giant.writeUInt32LE(4999 | (4999 << 14), 21);
  for (const bytes of [
    wave(50),
    lossy.subarray(0, 26),
    modified(lossy, 16, 255),
    modified(lossy, 20, 0x91),
    modified(lossy, 23, 0),
    modified(lossy, 26, 0),
    modified(lossy, 27, 33),
    modified(lossless, 20, 0),
    modified(lossless, 24, 32),
    modified(lossless, lossless.length - 1, 1),
    giant,
    modified(alpha, 20, 18),
    modified(alpha, 21, 1),
    modified(alpha, 24, 2),
    modified(alpha, 38, 3),
    appendChunk(alpha, 'ANIM', 6),
    appendChunk(lossy, 'VP8L', 8),
  ])
    assert.equal(await packed(slot, 'test.webp', bytes), false);
});

test('HEIC and HEIF require Darwin and a bounded HEVC still-image brand', async (t) => {
  const slot = temp(t, 'crux-reader-');
  const darwin = process.platform === 'darwin';
  function header(major, compatible) {
    const data = Buffer.alloc(28);
    data.writeUInt32BE(20);
    data.write('ftyp' + major, 4);
    data.write(compatible, 16);
    data.writeUInt32BE(8, 20);
    data.write('meta', 24);
    return data;
  }
  for (const title of ['photo.HEIC', 'photo.heif']) {
    assert.equal(mediaKind(title), darwin ? 'image' : undefined);
    assert.equal(await packed(slot, title, header('heic', 'mif1')), darwin);
    assert.equal(await packed(slot, title, header('mif1', 'heix')), darwin);
    const truncated = header('heic', 'mif1');
    truncated.writeUInt32BE(0xffffffff);
    for (const bytes of [
      truncated,
      header('mp42', 'heic'),
      header('mif1', 'avif'),
      header('heic', 'msf1'),
      header('hevc', 'mif1'),
      lossless,
    ])
      assert.equal(await packed(slot, title, bytes), false);
  }
});
