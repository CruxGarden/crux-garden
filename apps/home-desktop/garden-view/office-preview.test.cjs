const test = require('node:test');
const assert = require('node:assert/strict');
const { officeKind, officePreview } = require('./office-preview.cjs');
const JSZip = require('../../../tools/home-runtime/node_modules/jszip');

async function pack(files, compression = 'DEFLATE') {
  const zip = new JSZip();
  for (const [name, content] of Object.entries(files))
    zip.file(name, content, { createFolders: false });
  return zip.generateAsync({ type: 'nodebuffer', compression });
}
const doc = (body, compression) =>
  pack(
    {
      'word/document.xml':
        '<?xml version="1.0"?><w:document><w:body>' +
        body +
        '</w:body></w:document>',
    },
    compression,
  );
const links = (type, folder) =>
  '<Relationships>' +
  [1, 2]
    .map(
      (i) =>
        '<Relationship Id="r' +
        i +
        '" Target="' +
        folder +
        '/' +
        type +
        i +
        '.xml"/>',
    )
    .join('') +
  '</Relationships>';

test('Word text preserves runs, paragraphs, Unicode and literal markup without opening links', async () => {
  for (const ext of ['odt', 'ods', 'odp', 'docx', 'pptx', 'xlsx'])
    assert(officeKind('file.' + ext.toUpperCase()));
  for (const title of ['a.docm', 'b.xls', 'file.docx.txt', null, {}, 'docx'])
    assert(!officeKind(title));
  const body =
    '<w:p><w:r><w:t>Tea &amp; &#x1F331;</w:t><w:tab/><w:t>&lt;img src=&quot;x&quot;/&gt;</w:t></w:r></w:p>' +
    '<w:p><w:instrText>https://example.invalid/</w:instrText><w:hyperlink r:id="web"><w:t>東京</w:t></w:hyperlink><w:br/><w:del><w:t>Removed</w:t></w:del><w:t>Done</w:t></w:p>';
  for (const compression of ['DEFLATE', 'STORE']) {
    const bytes = await doc(body, compression);
    assert.equal(
      await officePreview('Letter.DOCX', bytes),
      'Text preview\n\nTea & 🌱\t<img src="x"/>\n東京\nDone',
    );
    assert.equal(await officePreview('a.pptx', bytes), null);
  }
});

test('slides follow presentation order and reject non-package targets', async () => {
  const parts = {
    'ppt/presentation.xml':
      '<p:presentation><p:sldIdLst><p:sldId r:id="r2"/><p:sldId r:id="r1"/></p:sldIdLst></p:presentation>',
    'ppt/_rels/presentation.xml.rels': links('slide', 'slides'),
    'ppt/slides/slide1.xml': '<p:sld><a:p><a:t>End</a:t></a:p></p:sld>',
    'ppt/slides/slide2.xml': '<p:sld><a:p><a:t>Start</a:t></a:p></p:sld>',
    'ppt/notesSlides/notesSlide1.xml': '<a:t>Private</a:t>',
  };
  const result = await officePreview('Deck.pptx', await pack(parts));
  assert.match(result, /Slide 1\nStart\s+Slide 2\nEnd/);
  assert(!result.includes('Private'));
  for (const unsafe of [
    'https://example.invalid/slides',
    '../slides',
    'file:///slides',
  ]) {
    const data = await pack({
      ...parts,
      'ppt/_rels/presentation.xml.rels': links('slide', unsafe),
    });
    assert.equal(await officePreview('Deck.pptx', data), null);
  }
});

test('sheets follow workbook order, preserving sparse rows, string runs and cached values only', async () => {
  const parts = {
    'xl/workbook.xml':
      '<workbook><sheets><sheet name="Plants" r:id="r2"/><sheet name="Water" r:id="r1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': links('sheet', '/xl/worksheets'),
    'xl/sharedStrings.xml':
      '<sst><si><r><t>Ri</t></r><r><t>ce</t></r></si></sst>',
    'xl/worksheets/sheet1.xml':
      '<worksheet><sheetData><row><c t="inlineStr"><is><t>Watering</t></is></c></row></sheetData></worksheet>',
    'xl/worksheets/sheet2.xml':
      '<worksheet><sheetData><row><c r="A1" t="s"><v>0</v></c><c r="C1"><f>SUM(D1:D8)</f><v>24</v></c></row><row><c t="b"><v>1</v></c></row><row hidden="1"><c><v>Hidden</v></c></row></sheetData></worksheet>',
  };
  const result = await officePreview('Garden.xlsx', await pack(parts));
  assert.match(
    result,
    /Sheet Plants.*\nRice\t\t24\nTRUE\s+Sheet Water.*\nWatering/,
  );
  assert.doesNotMatch(result, /SUM|Hidden/);
  delete parts['xl/sharedStrings.xml'];
  assert.equal(await officePreview('Missing.xlsx', await pack(parts)), null);
});

test('OpenDocument types match their MIME and body, ignore notes, and never expand repeat counts', async () => {
  for (const [ext, type, tag, label] of [
    ['odt', 'text', 'text:section', 'Garden'],
    ['ods', 'spreadsheet', 'table:table', 'Sheet Herbs'],
    ['odp', 'presentation', 'draw:page', 'Slide 1'],
  ]) {
    const data = await pack({
      mimetype: 'application/vnd.oasis.opendocument.' + type,
      'content.xml':
        '<office:document-content><office:body><office:' +
        type +
        '><' +
        tag +
        ' table:name="Herbs">' +
        '<table:table-row><table:table-cell table:number-columns-repeated="99999999"><text:p>Garden<text:s/><text:span>tips</text:span></text:p></table:table-cell></table:table-row>' +
        '<presentation:notes><text:p>Private</text:p></presentation:notes></' +
        tag +
        '></office:' +
        type +
        '></office:body></office:document-content>',
    });
    const result = await officePreview('Garden.' + ext, data);
    assert(
      result.includes(label) &&
        result.includes('Garden tips') &&
        result.length < 100,
    );
    assert(!result.includes('Private'));
    assert.equal(
      await officePreview('Other.' + (ext === 'odt' ? 'ods' : 'odt'), data),
      null,
    );
  }
});

test('unsafe XML, broken ZIP headers, invalid CRC, encrypted and oversized parts fail closed', async () => {
  const preview = (bytes) => officePreview('Garden.docx', bytes);
  for (const bad of [
    '<!DOCTYPE d SYSTEM "https://example.invalid/">',
    '<w:t>&secret;</w:t>',
    '<w:t>broken</w:r>',
    '<w:p>'.repeat(100),
    '&'.repeat(65537),
    '<w:t>&#0;</w:t>',
    '<?fetch remote?>',
  ]) {
    assert.equal(await preview(await doc('<w:t>text</w:t>' + bad)), null);
  }
  const valid = await doc('<w:t>Sample</w:t>', 'STORE');
  const corrupt = Buffer.from(valid);
  corrupt[corrupt.indexOf('Sample')] ^= 1;
  const encrypted = Buffer.from(valid);
  encrypted[6] |= 1;
  encrypted[encrypted.indexOf('PK\x01\x02') + 8] |= 1;
  const forged = await doc('<w:t>' + 'x'.repeat(512000) + '</w:t>');
  forged.writeUInt32LE(1024, 22);
  forged.writeUInt32LE(1024, forged.indexOf('PK\x01\x02') + 24);
  for (const bytes of [
    null,
    valid.subarray(0, -8),
    corrupt,
    encrypted,
    forged,
    Buffer.alloc(8 * 1024 * 1024 + 1),
    await doc('a'.repeat(6 * 1024 * 1024), 'STORE'),
  ])
    assert.equal(await preview(bytes), null);
});

test('unsafe entry names, macros and duplicate parts invalidate the package', async () => {
  const files = {
    'word/document.xml': '<w:document><w:t>Sample</w:t></w:document>',
  };
  for (const name of [
    '../other.xml',
    'word/vbaProject.bin',
    'word/document.zzz',
  ]) {
    const bytes = await pack({ ...files, [name]: 'unused' });
    if (name.endsWith('.zzz')) {
      bytes.write('word/document.xml', bytes.indexOf(name));
      bytes.write('word/document.xml', bytes.lastIndexOf(name));
    }
    assert.equal(await officePreview('Document.docx', bytes), null);
  }
});

test('large documents stop at a clear label and preserve complete Unicode characters', async () => {
  const result = await officePreview(
    'Garden.docx',
    await doc('<w:p><w:t>' + '🌱'.repeat(50000) + '</w:t></w:p>'),
  );
  assert(result.length <= 60000 && result.length > 59000);
  assert(result.isWellFormed());
  assert.match(result, /\[Text preview truncated\]$/);
});
