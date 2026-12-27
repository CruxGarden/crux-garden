// Read selected package parts in memory. Never open a relationship as a
// path or URL, run a formula, or pass markup to a renderer.
const { crc32, inflateRaw } = require('node:zlib');
const inflate = require('node:util').promisify(inflateRaw);
const MiB = 1024 * 1024;
const LIMIT = 60000;

function officeKind(title) {
  return (
    typeof title === 'string' && /\.(?:docx|pptx|xlsx|od[stp])$/i.test(title)
  );
}

function check(ok) {
  if (!ok) throw Error('Unsupported document.');
}

// A narrow ZIP reader for single-disk, non-ZIP64 STORED/DEFLATE files.
// Inspect the central directory and local headers before any decompression.
// Both declared sizes and actual inflater output are bounded.
function archive(bytes) {
  check(Buffer.isBuffer(bytes) && bytes.length <= 8 * MiB);
  const u16 = (i) => bytes.readUInt16LE(i);
  const u32 = (i) => bytes.readUInt32LE(i);
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const end = bytes.lastIndexOf(Buffer.from('PK\x05\x06'));
  check(end >= 0 && end + 22 + u16(end + 20) === bytes.length && !u32(end + 4));
  const count = u16(end + 10);
  let at = u32(end + 16);
  const start = at;
  check(count <= 1024 && count === u16(end + 8) && at + u32(end + 12) === end);
  const parts = new Map();
  for (let i = 0; i < count; i++) {
    check(u32(at) === 0x02014b50 && !u16(at + 34));
    const flags = u16(at + 8),
      method = u16(at + 10),
      crc = u32(at + 16);
    const packed = u32(at + 20),
      size = u32(at + 24);
    const n = u16(at + 28),
      local = u32(at + 42);
    check(
      !(flags & ~0x80e) && (method === 0 || method === 8) && n > 0 && n <= 512,
    );
    const raw = bytes.subarray(at + 46, at + 46 + n);
    const name = decoder.decode(raw);
    check(
      !parts.has(name) &&
        !/(?:^|\/)\.{1,2}(?:\/|$)|^\/|[\\:\x00-\x1f]|vbaProject\.bin|^(?:Basic|Scripts)\//i.test(
          name,
        ),
    );
    check(
      u32(local) === 0x04034b50 &&
        u16(local + 6) === flags &&
        u16(local + 8) === method &&
        u16(local + 26) === n &&
        raw.equals(bytes.subarray(local + 30, local + 30 + n)),
    );
    if (!(flags & 8))
      check(
        u32(local + 14) === crc &&
          u32(local + 18) === packed &&
          u32(local + 22) === size,
      );
    const offset = local + 30 + n + u16(local + 28);
    check(offset + packed <= start && (method || size === packed));
    parts.set(name, { local, offset, end: offset + packed, method, size, crc });
    at += 46 + n + u16(at + 30) + u16(at + 32);
  }
  check(at === end);
  let last = 0;
  for (const part of [...parts.values()].sort((a, b) => a.local - b.local)) {
    check(last <= part.local);
    last = part.end;
  }

  let remaining = 12 * MiB;
  return {
    has: (name) => parts.has(name),
    async read(name) {
      const part = parts.get(name);
      check(
        part &&
          part.size > 0 &&
          part.size <= 6 * MiB &&
          (remaining -= part.size) >= 0,
      );
      const packed = bytes.subarray(part.offset, part.end);
      const data = part.method
        ? await inflate(packed, { maxOutputLength: part.size })
        : packed;
      check(data.length === part.size && crc32(data) === part.crc);
      return decoder.decode(data);
    },
  };
}

function literal(input) {
  const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
  const text = input.replace(
    /&(?:([a-z]{2,4}|#\d{1,7}|#x[\da-fA-F]{1,6});)?/g,
    (_, key) => {
      if (entities[key]) return entities[key];
      check(key?.startsWith('#'));
      return String.fromCodePoint(
        key[1] === 'x' ? parseInt(key.slice(2), 16) : Number(key.slice(1)),
      );
    },
  );
  check(!/[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]/u.test(text));
  return text;
}

// A restricted, iterative UTF-8 XML subset. Reject DTDs, custom entities,
// processing instructions and malformed or excessively deep structures.
function xml(source, root, { open, close, text }) {
  // String.replace with a callback collects matches before invoking it.
  // Bound that allocation even for invalid "&" runs in a single text node.
  let entities = 0;
  for (let i = source.indexOf('&'); i !== -1; i = source.indexOf('&', i + 1))
    check(++entities <= 65536);
  const stack = [];
  let pos = 0,
    seen = false,
    events = 0;
  const tag = /<(\/?)([A-Za-z_][\w.:-]{0,127})/y;
  const attr = /\s+([A-Za-z_][\w.:-]{0,127})\s*=\s*(?:"([^"<]*)"|'([^'<]*)')/y;
  const finish = /\s*(\/?)>/y;
  if (source.startsWith('<?xml ')) {
    const end = source.indexOf('?>');
    check(end > 0 && end <= 256 && !source.slice(2, end).includes('<'));
    pos = end + 2;
  }
  while (pos < source.length) {
    check(++events <= 300000);
    if (source[pos] !== '<') {
      let end = source.indexOf('<', pos);
      if (end === -1) end = source.length;
      const data = literal(source.slice(pos, end));
      if (stack.length) text?.(data, stack.at(-1));
      else check(!data.trim());
      pos = end;
      continue;
    }
    if (source.startsWith('<!--', pos)) {
      const end = source.indexOf('-->', pos + 4);
      check(end >= 0);
      pos = end + 3;
      continue;
    }
    tag.lastIndex = pos;
    const [, closing, name] = tag.exec(source);
    pos = tag.lastIndex;
    const attrs = Object.create(null);
    if (!closing) {
      check(stack.length < 96 && (stack.length || (!seen && root === name)));
      seen = true;
      for (let i = 0; ; i++) {
        attr.lastIndex = pos;
        const match = attr.exec(source);
        if (!match) break;
        check(
          i < 128 &&
            !Object.hasOwn(attrs, match[1]) &&
            match[0].length <= 65536,
        );
        attrs[match[1]] = literal(match[2] ?? match[3]);
        pos = attr.lastIndex;
      }
    }
    finish.lastIndex = pos;
    const [, empty] = finish.exec(source);
    pos = finish.lastIndex;
    if (!closing) {
      open?.(name, attrs, stack.at(-1));
      stack.push(name);
    }
    if (closing || empty) {
      check(!(closing && empty) && stack.pop() === name);
      close?.(name, stack.at(-1));
    }
  }
  check(seen && !stack.length);
}

function output() {
  let result = 'Text preview\n\n',
    cut = false;
  return {
    add(value) {
      if (cut) return;
      const space = LIMIT - result.length;
      if (value.length > space) cut = true;
      result += value.slice(0, space);
    },
    finish() {
      if (cut) {
        const notice = '\n\n[Text preview truncated]';
        return (
          result
            .slice(0, LIMIT - notice.length)
            .replace(/[\ud800-\udbff]$/, '') + notice
        );
      }
      return result.trim() === 'Text preview' ? null : result.trimEnd();
    },
  };
}

// Follow the document's slide/sheet list, never ZIP order. Accept only
// conventional internal targets, including package-absolute references.
async function ordered(zip, slides) {
  const base = slides ? 'ppt' : 'xl',
    file = slides ? 'presentation.xml' : 'workbook.xml';
  const links = new Map(),
    items = [];
  xml(await zip.read(base + '/_rels/' + file + '.rels'), 'Relationships', {
    open(name, a) {
      if (name !== 'Relationship') return;
      check(a.Id && !links.has(a.Id) && links.size < 1024);
      links.set(a.Id, a);
    },
  });
  xml(
    await zip.read(base + '/' + file),
    slides ? 'p:presentation' : 'workbook',
    {
      open(name, a, parent) {
        if (
          slides
            ? name !== 'p:sldId' || parent !== 'p:sldIdLst'
            : name !== 'sheet' || parent !== 'sheets'
        )
          return;
        const link = links.get(a['r:id']);
        check(link && (!link.TargetMode || link.TargetMode === 'Internal'));
        const path = link.Target.startsWith('/')
          ? link.Target.slice(1)
          : base + '/' + link.Target;
        check(
          slides
            ? /^ppt\/slides\/slide\d+\.xml$/.test(path)
            : /^xl\/worksheets\/sheet\d+\.xml$/.test(path),
        );
        check(items.length < 256 && !items.some((item) => item.path === path));
        items.push({
          path,
          name: a.name,
          hidden: a.state === 'hidden' || a.state === 'veryHidden',
        });
      },
    },
  );
  return items;
}

function paragraphs(source, slides, add, number) {
  const prefix = slides ? 'a:' : 'w:';
  let skip = 0;
  xml(source, slides ? 'p:sld' : 'w:document', {
    open(name, a) {
      if (
        skip ||
        name === 'w:pPr' ||
        name === 'w:del' ||
        name === 'w:moveFrom' ||
        name === 'mc:Fallback' ||
        (name === 'p:sld' && /^(0|false)$/.test(a.show))
      ) {
        skip++;
        return;
      }
      if (name === 'p:sld') add('\nSlide ' + number + '\n');
      if (name === prefix + 'tab') add('\t');
      if (name === prefix + 'br' || name === 'w:cr') add('\n');
    },
    text(value, name) {
      if (!skip && name === prefix + 't') add(value);
    },
    close(name) {
      if (skip) skip--;
      else if (name === prefix + 'p') add('\n');
    },
  });
}

async function workbook(zip, add) {
  const strings = [];
  if (zip.has('xl/sharedStrings.xml')) {
    let value = '';
    xml(await zip.read('xl/sharedStrings.xml'), 'sst', {
      open(name) {
        if (name === 'si') value = '';
      },
      text(data, name) {
        if (name === 't') value += data;
      },
      close(name) {
        if (name === 'si') strings.push(value);
      },
    });
  }
  for (const item of await ordered(zip, false)) {
    if (item.hidden) continue;
    add('\nSheet ' + item.name + ' · Stored values\n');
    let cell, value, row, hidden, column;
    xml(await zip.read(item.path), 'worksheet', {
      open(name, a) {
        if (name === 'row') {
          row = true;
          hidden = a.hidden === '1' || a.hidden === 'true';
          column = 0;
        } else if (name === 'c') {
          check(row && !cell);
          cell = a;
          value = '';
        }
      },
      text(data, name) {
        if (cell && (name === 'v' || (name === 't' && cell.t === 'inlineStr')))
          value += data;
      },
      close(name) {
        if (name === 'c') {
          if (!hidden) {
            if (cell.t === 's') {
              check(/^\d{1,7}$/.test(value) && +value < strings.length);
              value = strings[+value];
            } else if (cell.t === 'b') value = value === '1' ? 'TRUE' : 'FALSE';
            const letters = /^([A-Z]{1,3})\d+$/.exec(cell.r)?.[1];
            let index = 0;
            if (letters)
              for (const c of letters)
                index = index * 26 + c.charCodeAt(0) - 64;
            else index = column + 1;
            check(index > column && index <= 16384);
            const gap = index - column - Number(column === 0);
            if (gap > 32) add('\t[' + letters + '] ');
            else add('\t'.repeat(gap));
            column = index;
            add(value);
          }
          cell = null;
        }
        if (name === 'row') {
          if (!hidden && column) add('\n');
          row = false;
        }
      },
    });
  }
}

async function openDocument(zip, kind, add) {
  const type = { odt: 'text', ods: 'spreadsheet', odp: 'presentation' }[kind];
  check(
    (await zip.read('mimetype')) ===
      'application/vnd.oasis.opendocument.' + type,
  );
  let body = false,
    found = false,
    paragraph = 0,
    slide = 0,
    skip = 0,
    cell = 0;
  xml(await zip.read('content.xml'), 'office:document-content', {
    open(name, a, parent) {
      if (name === 'office:' + type && parent === 'office:body')
        found = body = true;
      if (!body) return;
      if (
        skip ||
        name === 'office:annotation' ||
        name === 'presentation:notes' ||
        name === 'text:tracked-changes' ||
        name === 'office:binary-data' ||
        a['presentation:visibility'] === 'hidden'
      ) {
        skip++;
        return;
      }
      if (kind === 'odp' && name === 'draw:page')
        add('\nSlide ' + ++slide + '\n');
      if (kind === 'ods' && name === 'table:table')
        add('\nSheet ' + a['table:name'] + '\n');
      if (name === 'table:table-row') {
        cell = 0;
        const repeats = a['table:number-rows-repeated'];
        if (repeats) add('[row ×' + repeats + '] ');
      }
      if (name === 'table:table-cell' || name === 'table:covered-table-cell') {
        if (cell++) add('\t');
        const repeats = a['table:number-columns-repeated'];
        if (repeats) add('[×' + repeats + '] ');
      }
      if (name === 'text:p' || name === 'text:h') paragraph++;
      if (name === 'text:tab') add('\t');
      if (name === 'text:line-break') add('\n');
      if (name === 'text:s') {
        const count = Number(a['text:c'] ?? 1);
        check(Number.isInteger(count) && count >= 1 && count <= 1024);
        add(' '.repeat(count));
      }
    },
    text(data) {
      if (body && !skip && paragraph) add(data);
    },
    close(name) {
      if (!body) return;
      if (skip) {
        skip--;
        return;
      }
      if (name === 'text:p' || name === 'text:h') {
        paragraph--;
        add(kind === 'ods' ? ' ' : '\n');
      }
      if (name === 'table:table-row') add('\n');
      if (name === 'office:' + type) body = false;
    },
  });
  check(found);
}

async function officePreview(title, bytes) {
  if (!officeKind(title)) return null;
  try {
    const kind = title.split('.').at(-1).toLowerCase();
    const zip = archive(bytes);
    const { add, finish } = output();
    if (kind === 'docx')
      paragraphs(await zip.read('word/document.xml'), false, add);
    else if (kind === 'pptx') {
      let index = 0;
      for (const item of await ordered(zip, true))
        paragraphs(await zip.read(item.path), true, add, ++index);
    } else if (kind === 'xlsx') await workbook(zip, add);
    else await openDocument(zip, kind, add);
    return finish();
  } catch {
    return null;
  }
}
module.exports = { officeKind, officePreview };
