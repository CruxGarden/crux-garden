// Only generate a new isolated Qt trial. No personal photos or profile input.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const { join, resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const { crc32, deflateSync } = require('node:zlib');
const { openFiles } = require('../garden-view/file-owner.cjs');

function word(value) {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(value);
  return bytes;
}
function chunk(name, bytes) {
  const data = Buffer.concat([Buffer.from(name), bytes]);
  return Buffer.concat([word(bytes.length), data, word(crc32(data))]);
}
// Small distinct PNGs exercise the same original-byte preview path as a photo.
function picture(i, w = 96, h = 64, level = -1) {
  const line = w * 3 + 1;
  const pixels = Buffer.alloc(line * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const at = line * y + 1 + 3 * x;
      const sky = y < 39;
      const sun =
        sky && (x - 14 - (i % 68)) ** 2 + (y - 16 - (i % 11)) ** 2 < 60;
      pixels[at] = sun ? 255 : sky ? 120 + y * 3 : 12 + (i % 28);
      pixels[at + 1] = sun ? 245 : sky ? 120 + y * 2 : 74 + (i % 59);
      pixels[at + 2] = sun ? 188 : sky ? 160 + (i % 76) : 120 - y;
    }
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk(
      'IHDR',
      Buffer.concat([word(w), word(h), Buffer.from([8, 2, 0, 0, 0])]),
    ),
    chunk('IDAT', deflateSync(pixels, { level })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

async function seed() {
  const runtime = resolve(process.env.FILES_API);
  const trial = fs.mkdtempSync(join(resolve(process.argv[2]), 'Garden-Trial-'));
  const dir = join(trial, 'Home-v1');
  const source = join(trial, 'Camera');
  fs.mkdirSync(dir);
  fs.mkdirSync(source);
  for (let i = 1; i <= 2000; i++)
    fs.writeFileSync(
      join(source, 'Photo ' + String(i).padStart(4, '0') + '.png'),
      picture(i),
    );
  let library;
  const owner = await openFiles(runtime, dir, undefined, undefined, false);
  try {
    let state = await owner.request({ op: 'read', windowed: true });
    const id = state.rows[0].id;
    library = id;
    for (const op of ['inspect', 'migrate']) {
      state = await owner.request({
        op,
        id,
        revision: state.revision,
        windowed: true,
        value: { folder: true, urls: [pathToFileURL(source).href] },
      });
      assert.ifError(state.error);
    }
    assert.equal(state.migration, null);
    if (process.argv.includes('--with-excerpts')) {
      const code = join(trial, 'Canopy.ts');
      const binary = join(trial, 'Opaque.txt');
      const photo = join(trial, 'Wetlands.png');
      fs.writeFileSync(photo, picture(7, 512, 384, 0));
      const sample = "export const canopy = '<b>Fern</b>';\n";
      const block = Buffer.from('  // Leaves under the canopy\n'.repeat(4096));
      fs.writeFileSync(code, sample);
      for (let i = 0; i < 288; i++) fs.appendFileSync(code, block);
      fs.writeFileSync(binary, Buffer.alloc(160 * 1024));
      for (const op of ['inspect', 'migrate']) {
        state = await owner.request({
          op,
          id,
          revision: state.revision,
          windowed: true,
          value: {
            folder: false,
            urls: [code, binary, photo].map((file) => pathToFileURL(file).href),
          },
        });
        assert.ifError(state.error);
      }
      assert.equal(state.migration, null);
    }
  } finally {
    await owner.close();
  }
  const db = await require(runtime).LocalGraphRuntime.open(
    join(dir, 'files.db'),
  );
  try {
    const homeId = (await db.listSettings()).find(
      (r) => r.key === 'cruxgarden:local:homeId',
    ).value;
    const authorId = (await db.listSettings()).find(
      (r) => r.key === 'cruxgarden:local:authorId',
    ).value;
    const images = await db.all(
      "SELECT c.id,c.title,d.source_id parent FROM cruxes c JOIN dimensions d ON c.id=d.target_id WHERE d.kind='membership' AND c.title LIKE 'Photo %.png' ORDER BY c.rowid",
    );
    assert.equal(images.length, 2000);
    const target = images[436];
    assert.equal(target.title, 'Photo 0437.png');
    for (const image of images)
      await db.mergeCruxMeta(image.id, { tags: ['vacation'] });
    const add = async (title) => {
      const id = randomUUID();
      await db.createCrux({
        homeId,
        authorId,
        id,
        slug: id,
        gardenId: library,
        kind: 'page',
        title,
      });
      return id;
    };
    const person = await add('Mira');
    const conversation = await add('Planning the trip');
    for (const [sourceId, targetId] of [
      [target.id, person],
      [person, conversation],
      [conversation, target.id],
    ])
      await db.createDimension({ sourceId, targetId, homeId, type: 'graft' });
  } finally {
    await db.close();
  }
  fs.writeFileSync(join(trial, '.atlas-photos'), 'Camera 2000\n');
  console.log(trial);
}
seed().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
