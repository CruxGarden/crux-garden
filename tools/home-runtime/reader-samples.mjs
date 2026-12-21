// Minimal synthetic packages for the installed reader check. Only the parts
// read by the preview worker are needed. Keep these out of the user's shelf.
import JSZip from 'jszip';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export async function writeReaderSamples(kit) {
  const dir = join(kit, 'apps/home-desktop/tests/reader-samples');
  await mkdir(dir, { recursive: true });
  async function pack(name, parts) {
    const zip = new JSZip();
    for (const [path, value] of Object.entries(parts))
      zip.file(path, value, {
        date: new Date('2000-01-01T00:00:00Z'),
        createFolders: false,
      });
    await writeFile(
      join(dir, name),
      await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }),
    );
  }
  await pack('Field.docx', {
    'word/document.xml':
      '<w:document><w:body>' +
      '<w:p><w:r><w:t>Fern &amp; &lt;b&gt;leaf&lt;/b&gt;</w:t></w:r></w:p>'.repeat(
        120,
      ) +
      '<w:p><w:r><w:t>End of field notes</w:t></w:r></w:p></w:body></w:document>',
  });
  await pack('Water.xlsx', {
    'xl/workbook.xml':
      '<workbook><sheets><sheet name="Garden" r:id="r1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels':
      '<Relationships><Relationship Id="r1" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml':
      '<worksheet><sheetData><row><c t="inlineStr"><is><t>Watering</t></is></c></row></sheetData></worksheet>',
  });
  await pack('Sky.pptx', {
    'ppt/presentation.xml':
      '<p:presentation><p:sldIdLst><p:sldId r:id="r1"/></p:sldIdLst></p:presentation>',
    'ppt/_rels/presentation.xml.rels':
      '<Relationships><Relationship Id="r1" Target="slides/slide1.xml"/></Relationships>',
    'ppt/slides/slide1.xml': '<p:sld><a:p><a:t>Clouds</a:t></a:p></p:sld>',
  });
  for (const [ext, type, body] of [
    ['odt', 'text', '<text:p>Seeds</text:p>'],
    [
      'ods',
      'spreadsheet',
      '<table:table table:name="Plants"><table:table-row><table:table-cell><text:p>Roots</text:p></table:table-cell></table:table-row></table:table>',
    ],
    ['odp', 'presentation', '<draw:page><text:p>Shoots</text:p></draw:page>'],
  ])
    await pack('Sprout.' + ext, {
      mimetype: 'application/vnd.oasis.opendocument.' + type,
      'content.xml': `<office:document-content><office:body><office:${type}>${body}</office:${type}></office:body></office:document-content>`,
    });
}
