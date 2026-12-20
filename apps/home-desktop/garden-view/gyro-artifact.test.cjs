const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { join } = require('node:path');
const { fileURLToPath } = require('node:url');
const { crc32 } = require('node:zlib');
const { safeArtifactName, stageArtifact } = require('./gyro-artifact.cjs');

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);
const pdf = Buffer.from(
  '%PDF-1.7\n1 0 obj\n<</Type/Catalog>>\nendobj\nstartxref\n90\n%%EOF\n',
);
const jpeg = Buffer.from(
  'ffd8ffc0000b080001000101011100ffda0008010100003f0001ffd9',
  'hex',
);
const webp = Buffer.from(
  '5249464616000000574542505650384c0a0000002f000000000710111188',
  'hex',
);
function box(type, content) {
  const data = Buffer.concat([
    Buffer.alloc(4),
    Buffer.from(type),
    Buffer.from(content),
  ]);
  data.writeUInt32BE(data.length);
  return data;
}
function movie(brand) {
  return Buffer.concat([
    box('ftyp', brand + '0000'),
    box('mdat', 'abcd'),
    box('moov', box('mvhd', '')),
  ]);
}
const webm = Buffer.concat([
  Buffer.from('1a45dfa3874282847765626d18538067a0', 'hex'),
  Buffer.alloc(32),
]);
function office(part) {
  const entries = [],
    directory = [];
  let offset = 0;
  for (const name of ['[Content_Types].xml', part]) {
    const data = Buffer.from('<test/>');
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50);
    header.writeUInt16LE(20, 4);
    header.writeUInt32LE(crc32(data), 14);
    header.writeUInt32LE(data.length, 18);
    header.writeUInt32LE(data.length, 22);
    header.writeUInt16LE(name.length, 26);
    const node = Buffer.alloc(46);
    node.writeUInt32LE(0x02014b50);
    header.copy(node, 6, 4);
    node.writeUInt32LE(offset, 42);
    entries.push(header, Buffer.from(name), data);
    directory.push(node, Buffer.from(name));
    offset += header.length + name.length + data.length;
  }
  const tail = Buffer.alloc(22);
  tail.writeUInt32LE(0x06054b50);
  tail.writeUInt16LE(2, 8);
  tail.writeUInt16LE(2, 10);
  tail.writeUInt32LE(Buffer.concat(directory).length, 12);
  tail.writeUInt32LE(offset, 16);
  return Buffer.concat([...entries, ...directory, tail]);
}
const examples = [
  ['Photo.PNG', png],
  ['Page 1.pdf', pdf],
  ['Movie.mp4', movie('isom')],
  ['Clip.mov', movie('qt  ')],
  ['Deck.pptx', office('ppt/presentation.xml')],
  ['Draft.docx', office('word/document.xml')],
  ['Table.xlsx', office('xl/workbook.xml')],
  ['Note.jpg', jpeg],
  ['Note.jpeg', jpeg],
  ['Sample.webp', webp],
  ['Video.webm', webm],
];

test('only portable single filenames may reach download', async () => {
  for (const filename of [
    null,
    42,
    {},
    '../a.png',
    'x/b.pdf',
    'a\\b.mp4',
    ' .pdf',
    '.png',
    'name .jpg',
    'secret.exe.png',
    'fake.pdf.js',
    'NUL.webp',
    'Com1.png',
    'LPT².pdf',
    'x\u202epdf.png',
    'a\nb.jpg',
    'a\u200bb.pdf',
    'a％20b.pdf',
    'x\u0000.png',
    'a/b.pptx',
    'a:stream.png',
    'not.svg',
    'x.html',
    '\u3164.png',
    'x.pptm',
    'x.zip',
    'a'.repeat(255) + '.pdf',
  ]) {
    assert.equal(safeArtifactName(filename), false);
    let called = false;
    await assert.rejects(
      stageArtifact({
        filename,
        download() {
          called = true;
        },
      }),
    );
    assert.equal(called, false);
  }
  assert.ok(safeArtifactName('Café notes (2)-強調.PDF'));
});

test('bounded signature checks preserve original bytes and return the owner result after cleanup', async () => {
  for (const [filename, data] of examples) {
    let folder;
    const result = await stageArtifact({
      filename,
      async download(write) {
        await write(data.subarray(0, 7));
        await write(new Uint8Array(data.subarray(7)));
      },
      async commit(url) {
        folder = fileURLToPath(url);
        assert.deepEqual(await fs.readdir(folder), [filename]);
        const path = join(folder, filename);
        if (process.platform !== 'win32') {
          assert.equal((await fs.stat(folder)).mode & 0o077, 0);
          assert.equal((await fs.stat(path)).mode & 0o077, 0);
        }
        assert.deepEqual(await fs.readFile(path), data);
        return { copied: filename };
      },
    });
    assert.deepEqual(result, { copied: filename });
    await assert.rejects(fs.stat(folder), { code: 'ENOENT' });
  }
});

test('wrong extensions, malformed containers and incomplete files never reach the owner', async () => {
  const cases = examples.map(([name, data]) => [
    name,
    data.subarray(0, data.length - 2),
  ]);
  cases.push(
    ['Text.pdf', png],
    ['Picture.jpg', pdf],
    ['Slides.pptx', office('word/document.xml')],
    ['Bad.pptx', office('ppt/vbaProject.bin')],
    ['Movie.mov', movie('mp42')],
    ['Video.mp4', movie('qt  ')],
    ['Clip.mp4', box('ftyp', 'isom0000')],
    ['Video.webm', Buffer.from('not a real video')],
    ['Empty.png', Buffer.alloc(0)],
  );
  for (const [filename, bytes] of cases) {
    let committed = false;
    await assert.rejects(
      stageArtifact({
        filename,
        download: (write) => write(bytes),
        commit() {
          committed = true;
        },
      }),
      filename,
    );
    assert.equal(committed, false, filename);
  }
});

test('partial downloads, owner errors, oversized writes and cancellation remove the entire private folder', async (t) => {
  const create = fs.mkdtemp;
  const folders = [];
  t.mock.method(fs, 'mkdtemp', async (prefix) => {
    const folder = await create(prefix);
    folders.push(folder);
    return folder;
  });
  for (const mode of ['failure', 'abort', 'limit', 'type', 'extra', 'commit']) {
    const stop = new AbortController();
    let committed = false;
    await assert.rejects(
      stageArtifact({
        filename: 'Photo.png',
        signal: stop.signal,
        async download(write) {
          await write(png);
          if (mode === 'extra')
            await fs.writeFile(join(folders.at(-1), 'unexpected.txt'), 'extra');
          if (mode === 'failure') throw Error('Download failed');
          if (mode === 'limit') await write(Buffer.alloc(128 * 1024 ** 2));
          if (mode === 'type') await write('not bytes');
          if (mode === 'abort') stop.abort();
        },
        async commit() {
          committed = true;
          throw Error('Import failed');
        },
      }),
    );
    assert.equal(committed, mode === 'commit');
    await assert.rejects(fs.stat(folders.at(-1)), { code: 'ENOENT' });
  }
  await assert.rejects(
    stageArtifact({ filename: 'Photo.png', signal: AbortSignal.abort() }),
  );
  assert.equal(folders.length, 6);
});
