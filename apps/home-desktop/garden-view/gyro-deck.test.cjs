const { test } = require('node:test');
const assert = require('node:assert/strict');
const { join, posix, delimiter } = require('node:path');
const { Module } = require('node:module');

// The packaged owner resolves its dependencies from tools/home-runtime.
// Make the same path available to this isolated Node test process.
process.env.NODE_PATH = [
  join(__dirname, '../../../tools/home-runtime/node_modules'),
  process.env.NODE_PATH,
]
  .filter(Boolean)
  .join(delimiter);
Module._initPaths();
const JSZip = require('jszip');
const { makeDeck } = require('./gyro-deck.cjs');

async function read(name, reply) {
  const bytes = await makeDeck(name, reply);
  assert.ok(Buffer.isBuffer(bytes));
  const zip = await JSZip.loadAsync(bytes, { checkCRC32: true });
  const slides = await Promise.all(
    zip
      .file(/^ppt\/slides\/slide\d+\.xml$/)
      .sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }))
      .map((f) => f.async('string')),
  );
  return { zip, slides };
}

test('editable slides follow Markdown, bold and numbered headings in source order', async () => {
  const { slides, zip } = await read(
    'Plants.pptx',
    '# Winter garden\r\n## Shade\n- Maple\n- Oak\n**Harvest**\nPick apples.\nSlide 4 — Winter\nProtect the roots.',
  );
  assert.equal(slides.length, 4);
  assert.match(slides[0], /<a:t>Winter garden<\/a:t>/);
  assert.match(slides[1], /Shade.*• Maple.*• Oak/s);
  assert.match(slides[2], /Harvest.*Pick apples/s);
  assert.match(slides[3], /Slide 4 — Winter.*Protect the roots/s);
  for (const slide of slides) {
    assert.match(slide, /<p:txBody>/);
    assert.match(slide, /typeface="Georgia"/);
  }
  const manifest = await zip.file('[Content_Types].xml').async('string');
  assert.match(manifest, /presentationml\.presentation\.main\+xml/);
  assert.equal(
    (manifest.match(/presentationml\.slide\+xml/g) ?? []).length,
    slides.length,
  );
});

test('all relationships resolve internally and text cannot insert markup, media or links', async () => {
  const { zip, slides } = await read(
    'Résumé & <demo>.pptx',
    '🌱 Café 東京\n</a:t><a:hlinkClick/> & https://example.invalid/',
  );
  assert.equal(slides.length, 1);
  assert.match(slides[0], /Résumé &amp; &lt;demo&gt;/);
  assert.match(slides[0], /🌱 Café 東京/);
  assert.match(slides[0], /&lt;\/a:t&gt;&lt;a:hlinkClick\/&gt; &amp;/);
  for (const [path, file] of Object.entries(zip.files)) {
    assert.match(path, /\.(xml|rels)$/);
    const xml = await file.async('string');
    assert.doesNotMatch(
      xml,
      /TargetMode|<a:hlinkClick|<p:pic|<p:oleObj|<!DOCTYPE|<script/i,
    );
    if (path.endsWith('.rels')) {
      for (const [, target] of xml.matchAll(/Target="([^"]+)"/g)) {
        const source = posix.dirname(posix.dirname(path));
        assert.ok(zip.file(posix.join(source, target)), target);
      }
    }
  }
});

test('a full 12,000 character reply preserves every complete Unicode character across pages', async () => {
  const text = '青🌱'.repeat(6000);
  const { slides } = await read('Plant life', text);
  assert.ok(slides.length > 1 && slides.length <= 128);
  const result = slides
    .flatMap((slide) =>
      Array.from(slide.matchAll(/<a:t>([青🌱]+)<\/a:t>/gu), (m) => m[1]),
    )
    .join('');
  assert.equal(result, text);
});

test('long paragraphs retain the entire prose and fit inside the slide bounds', async () => {
  const text =
    'A long walk through the quiet garden. '.repeat(100) + 'Last words.';
  const { slides } = await read('Morning walk', text);
  const body = slides.map(
    (slide) => slide.split('name="Text"')[1].split('</p:sp>')[0],
  );
  assert.equal(
    body
      .flatMap((part) =>
        Array.from(part.matchAll(/<a:t>([^<]*)<\/a:t>/g), (m) => m[1]),
      )
      .join(''),
    text,
  );
  for (const slide of slides) {
    let bottom = 0;
    for (const [, y, height] of slide.matchAll(
      /<a:off x="\d+" y="(\d+)"\/><a:ext cx="\d+" cy="(\d+)"\/>/g,
    )) {
      assert.ok(Number(y) >= bottom);
      bottom = Number(y) + Number(height);
      assert.ok(bottom <= 540 * 12700);
    }
  }
});

test('unsupported or over-budget input is rejected without a partial deck', async () => {
  for (const text of [
    '',
    '   ',
    null,
    'a\0b',
    'unpaired \ud800',
    'a'.repeat(12001),
    '# Section\n'.repeat(129),
  ]) {
    await assert.rejects(makeDeck('Test', text), /Choose/);
  }
  await assert.rejects(makeDeck('x'.repeat(241), 'Hello'), /Choose/);
});
