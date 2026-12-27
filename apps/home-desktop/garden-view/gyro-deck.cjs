// The reply stays local. Build a minimal PresentationML package with native
// editable text, one master and one layout. Only text nodes receive user input.
const JSZip = require('jszip');

const MAX_SLIDES = 128;
const width = 816; // 960 × 540 points, with 72 point side margins.
const emu = (pt) => Math.round(pt * 12700);
const xml = (text) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

function checked(value, limit) {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.length > limit * 2 ||
    [...value].length > limit ||
    /[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]/u.test(value)
  )
    throw Error(`Choose text with 1 to ${limit} valid characters.`);
  return value.trim();
}

// A conservative width estimate in em. Keep combining marks and emoji
// together and break at word boundaries unless one word spans a whole line.
const graphemes = new Intl.Segmenter('en', { granularity: 'grapheme' });
function wrap(text, size) {
  const capacity = width / size;
  const lines = [];
  let line = '',
    used = 0,
    space = 0,
    wordWidth = 0;
  for (const { segment } of graphemes.segment(text)) {
    const units = /^[ ilIj.,'!:;|]$/.test(segment)
      ? 0.34
      : /^[a-z0-9-]$/.test(segment) && !/[mw]/.test(segment)
        ? 0.62
        : /^[A-Z]$/.test(segment) && !/[MW]/.test(segment)
          ? 0.81
          : 1.13;
    if (line && used + units > capacity) {
      if (space > 0 && space < line.length) {
        lines.push(line.slice(0, space));
        line = line.slice(space);
        used = wordWidth;
      } else {
        lines.push(line);
        line = '';
        used = 0;
        wordWidth = 0;
      }
      space = 0;
    }
    line += segment;
    used += units;
    if (/^\s$/.test(segment)) {
      space = line.length;
      wordWidth = 0;
    } else wordWidth += units;
  }
  if (line) lines.push(line);
  return lines;
}

function sections(name, text) {
  const result = [];
  let current;
  for (const raw of text.split(/\r\n?|\n|\u2028|\u2029/)) {
    const line = raw.trim().replaceAll('\t', '    ');
    if (!line) continue;
    const heading =
      /^#{1,6}\s+(.+)$/u.exec(line)?.[1] ??
      /^\*\*([^*]+)\*\*$/u.exec(line)?.[1] ??
      (/^slide\s+\d+\b/i.test(line) ? line : null);
    if (heading && wrap(heading, 34).length <= 2) {
      current = { title: heading, paragraphs: [] };
      result.push(current);
    } else {
      if (!current) {
        current = { title: name, paragraphs: [] };
        result.push(current);
      }
      current.paragraphs.push(line.replace(/^[-*+]\s+/, '• '));
    }
  }
  return result;
}

function paginate(name, text) {
  const pages = [];
  for (const { title, paragraphs } of sections(name, text)) {
    // Fit short display titles at a larger size. Very long file names can
    // occupy a separate cover, leaving the reply at normal reading size.
    let size =
      [...(paragraphs.length ? [] : [62, 54]), 44, 39, 34, 28, 24].find(
        (s) => wrap(title, s).length <= 2,
      ) || 24;
    let heading = wrap(title, size);
    // Long words separated by just one space can use more lines than
    // unbroken text. Reserve the footer even for these cover titles.
    if (heading.length > 12) size = Math.floor(300 / heading.length);
    const leading = Math.ceil(size * 1.3);
    const add = () => {
      if (pages.length >= MAX_SLIDES)
        throw Error('Choose a shorter reply with fewer sections.');
      const page = {
        heading,
        size,
        leading,
        body: [],
        height: heading.length * leading,
      };
      pages.push(page);
      return page;
    };
    let page = add();
    if (heading.length > 2 && paragraphs.length) {
      heading = [];
      page = add();
    }
    const capacity = Math.floor((404 - page.height - 20) / 32);
    for (const para of paragraphs) {
      const lines = wrap(para, 23);
      while (lines.length) {
        // Balance long paragraphs across pages instead of stranding a
        // short last line. Keep shorter paragraphs together.
        let count = Math.ceil(
          lines.length / Math.ceil(lines.length / capacity),
        );
        // Prefer a complete sentence over a mid-thought page break.
        if (count < lines.length) {
          const prefix = lines.slice(0, count).join('');
          const sentence = prefix.match(/^(.+[.!?。！？]\s+)(.*)$/u);
          if (sentence && sentence[1].length >= prefix.length * 0.8) {
            const before = wrap(sentence[1], 23);
            const after = wrap(sentence[2] + lines.slice(count).join(''), 23);
            lines.splice(0, lines.length, ...before, ...after);
            count = before.length;
          }
        }
        if (page.body.length && page.height + 10 + count * 32 > 404)
          page = add();
        page.height +=
          (page.body.length ? 10 : heading.length ? 20 : 0) + count * 32;
        page.body.push(lines.splice(0, count));
      }
    }
  }
  return pages;
}

const ns = 'http://schemas.openxmlformats.org';
const rel = ns + '/officeDocument/2006/relationships';
const namespaces = `xmlns:p="${ns}/presentationml/2006/main" xmlns:a="${ns}/drawingml/2006/main" xmlns:r="${rel}"`;
const color = (hex) => `<a:srgbClr val="${hex}"/>`;
const startTree =
  '<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>';
const themeColors = {
  dk1: '0A211C',
  lt1: 'F6FAF2',
  dk2: '153C33',
  lt2: 'D9F6E8',
  accent1: '9EE4BF',
  accent2: '65A783',
  accent3: 'BBDCA2',
  accent4: 'F2E7CA',
  accent5: 'A2D5D9',
  accent6: 'E8C6A6',
  hlink: '88DACB',
  folHlink: 'C9DAAC',
};
const themeFill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
const fonts = (face) =>
  `<a:latin typeface="${face}"/><a:ea typeface=""/><a:cs typeface=""/>`;
const theme = `<a:theme xmlns:a="${ns}/drawingml/2006/main" name="Garden">
  <a:themeElements><a:clrScheme name="Garden">${Object.entries(themeColors)
    .map(([key, val]) => `<a:${key}>${color(val)}</a:${key}>`)
    .join('')}</a:clrScheme>
  <a:fontScheme name="Garden"><a:majorFont>${fonts('Georgia')}</a:majorFont><a:minorFont>${fonts('Arial')}</a:minorFont></a:fontScheme>
  <a:fmtScheme name="Garden"><a:fillStyleLst>${themeFill.repeat(3)}</a:fillStyleLst>
  <a:lnStyleLst>${[1, 2, 3].map((n) => `<a:ln w="${emu(n)}">${themeFill}</a:ln>`).join('')}</a:lnStyleLst>
  <a:effectStyleLst>${'<a:effectStyle><a:effectLst/></a:effectStyle>'.repeat(3)}</a:effectStyleLst>
  <a:bgFillStyleLst>${themeFill.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;

function box(id, label, top, paragraphs, size, leading, height, ink, font) {
  const run = (line) =>
    `<a:r><a:rPr sz="${size * 100}"><a:solidFill>${color(ink)}</a:solidFill><a:latin typeface="${font}"/></a:rPr><a:t>${xml(line)}</a:t></a:r>`;
  const content = paragraphs
    .map(
      (lines, index) =>
        `<a:p><a:pPr algn="${id === 4 ? 'r' : 'l'}"><a:lnSpc><a:spcPts val="${leading * 100}"/></a:lnSpc><a:spcBef><a:spcPts val="${index ? 1000 : 0}"/></a:spcBef><a:buNone/></a:pPr>${lines.map(run).join('<a:br/>')}</a:p>`,
    )
    .join('');
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${label}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>
    <p:spPr><a:xfrm><a:off x="${emu(72)}" y="${emu(top)}"/><a:ext cx="${emu(width)}" cy="${emu(height)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr>
    <p:txBody><a:bodyPr lIns="0" rIns="0" tIns="0" bIns="0" wrap="square"><a:normAutofit/></a:bodyPr><a:lstStyle/>${content}</p:txBody></p:sp>`;
}

function slide(page, index, count) {
  const { heading, body, height, leading, size } = page;
  const top = Math.round((520 - height) / 2);
  const offset = heading.length ? heading.length * leading + 20 : 0;
  let shapes = '';
  if (heading.length)
    shapes += box(
      2,
      'Title',
      top,
      [heading],
      size,
      leading,
      heading.length * leading,
      themeColors.accent1,
      'Georgia',
    );
  if (body.length)
    shapes += box(
      3,
      'Text',
      top + offset,
      body,
      23,
      32,
      height - offset,
      themeColors.lt1,
      'Arial',
    );
  if (count > 1)
    shapes += box(
      4,
      'Page',
      483,
      [[`${index} of ${count}`]],
      14,
      20,
      24,
      themeColors.accent1,
      'Arial',
    );
  return `<p:sld ${namespaces}><p:cSld>${startTree}${shapes}</p:spTree></p:cSld></p:sld>`;
}

async function makeDeck(name, text) {
  const title =
    checked(name, 240)
      .replace(/\.pptx$/i, '')
      .trim() || 'Gyro';
  const pages = paginate(title, checked(text, 12000));
  const zip = new JSZip();
  const types = [];
  const put = (path, xml, type) => {
    zip.file(
      path,
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' + xml,
      { createFolders: false },
    );
    if (type)
      types.push(
        `<Override PartName="/${path}" ContentType="application/vnd.openxmlformats-officedocument.${type}+xml"/>`,
      );
  };
  const links = (path, items) =>
    put(
      path,
      `<Relationships xmlns="${ns}/package/2006/relationships">${items.map(([type, target], i) => `<Relationship Id="rId${i + 1}" Type="${rel}/${type}" Target="${target}"/>`).join('')}</Relationships>`,
    );
  links('_rels/.rels', [['officeDocument', 'ppt/presentation.xml']]);
  put(
    'ppt/presentation.xml',
    `<p:presentation ${namespaces}>
    <p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>
    <p:sldIdLst>${pages.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 2}"/>`).join('')}</p:sldIdLst>
    <p:sldSz cx="${emu(960)}" cy="${emu(540)}"/><p:notesSz cx="6858000" cy="9144000"/>
    </p:presentation>`,
    'presentationml.presentation.main',
  );
  links('ppt/_rels/presentation.xml.rels', [
    ['slideMaster', 'slideMasters/slideMaster1.xml'],
    ...pages.map((_, i) => ['slide', `slides/slide${i + 1}.xml`]),
  ]);
  put('ppt/theme/theme1.xml', theme, 'theme');
  put(
    'ppt/slideMasters/slideMaster1.xml',
    `<p:sldMaster ${namespaces}>
    <p:cSld><p:bg><p:bgPr><a:gradFill><a:gsLst><a:gs pos="0">${color('245849')}</a:gs><a:gs pos="68000">${color(themeColors.dk1)}</a:gs><a:gs pos="100000">${color('103B32')}</a:gs></a:gsLst><a:lin ang="2700000" scaled="1"/></a:gradFill></p:bgPr></p:bg>
    ${startTree}</p:spTree></p:cSld>
    <p:clrMap bg1="dk1" tx1="lt1" bg2="dk2" tx2="lt2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>
    <p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>
    </p:sldMaster>`,
    'presentationml.slideMaster',
  );
  links('ppt/slideMasters/_rels/slideMaster1.xml.rels', [
    ['slideLayout', '../slideLayouts/slideLayout1.xml'],
    ['theme', '../theme/theme1.xml'],
  ]);
  put(
    'ppt/slideLayouts/slideLayout1.xml',
    `<p:sldLayout ${namespaces} type="blank" preserve="1"><p:cSld name="Garden">${startTree}</p:spTree></p:cSld></p:sldLayout>`,
    'presentationml.slideLayout',
  );
  links('ppt/slideLayouts/_rels/slideLayout1.xml.rels', [
    ['slideMaster', '../slideMasters/slideMaster1.xml'],
  ]);
  pages.forEach((page, i) => {
    put(
      `ppt/slides/slide${i + 1}.xml`,
      slide(page, i + 1, pages.length),
      'presentationml.slide',
    );
    links(`ppt/slides/_rels/slide${i + 1}.xml.rels`, [
      ['slideLayout', '../slideLayouts/slideLayout1.xml'],
    ]);
  });
  put(
    '[Content_Types].xml',
    `<Types xmlns="${ns}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${types.join('')}</Types>`,
  );
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}
module.exports = { makeDeck };
