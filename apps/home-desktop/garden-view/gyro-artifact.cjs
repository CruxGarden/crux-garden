// Stage one generated original for the owner's existing upload importer.
// Signature checks catch mismatches and obvious truncation. Nothing is
// extracted, executed or rendered here.
const fs = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');
const { imageHeader } = require('./atlas-image.cjs');
const limit = 128 * 1024 ** 2;
const parts = new Map([
  ['pptx', 'ppt/presentation.xml'],
  ['docx', 'word/document.xml'],
  ['xlsx', 'xl/workbook.xml'],
]);

function safeArtifactName(filename) {
  // One visible extension. Exclude shell metacharacters, bidi controls,
  // reserved devices, compatibility dots and misleading double suffixes.
  return (
    typeof filename === 'string' &&
    filename.length <= 240 &&
    Buffer.byteLength(filename) <= 240 &&
    /^[\p{L}\p{N}][\p{L}\p{N}\p{M} _()-]*\.(?:pdf|pptx|docx|xlsx|png|jpe?g|webp|mp4|mov|webm)$/u.test(
      filename.toLowerCase(),
    ) &&
    !filename.includes(' .') &&
    !/\p{Default_Ignorable_Code_Point}/u.test(filename) &&
    !/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])\./i.test(
      filename.normalize('NFKC'),
    )
  );
}
function check(value) {
  if (!value) throw Error('The generated file is incomplete or unsupported.');
}

async function read(handle, offset, length) {
  const bytes = Buffer.alloc(length);
  const { bytesRead } = await handle.read(bytes, 0, length, offset);
  check(bytesRead === length);
  return bytes;
}

// Check the bounded ZIP directory for the claimed Office format. Do not
// inflate XML, open relationships or trust an entry as a filesystem path.
async function office(handle, size, ext, head) {
  check(head.readUInt32LE(0) === 0x04034b50 && size >= 52);
  const tail = await read(handle, size - 22, 22);
  check(
    tail.readUInt32LE(0) === 0x06054b50 &&
      tail.readUInt32LE(4) === 0 &&
      tail.readUInt16LE(20) === 0,
  );
  const count = tail.readUInt16LE(10),
    length = tail.readUInt32LE(12),
    offset = tail.readUInt32LE(16);
  check(
    count >= 2 &&
      count <= 8192 &&
      tail.readUInt16LE(8) === count &&
      length <= 1024 * 1024 &&
      offset + length === size - 22,
  );
  const directory = await read(handle, offset, length);
  const names = new Set();
  let at = 0;
  for (let i = 0; i < count; i++) {
    check(
      at + 46 <= length &&
        directory.readUInt32LE(at) === 0x02014b50 &&
        !(directory.readUInt16LE(at + 8) & 1),
    );
    const nameSize = directory.readUInt16LE(at + 28);
    const end = at + 46 + nameSize;
    const local = directory.readUInt32LE(at + 42);
    check(
      end <= length &&
        nameSize > 0 &&
        local + 30 + nameSize + directory.readUInt32LE(at + 20) <= offset,
    );
    const name = directory.toString('utf8', at + 46, end);
    check(!names.has(name) && !/vbaProject\.bin$/i.test(name));
    names.add(name);
    at =
      end + directory.readUInt16LE(at + 30) + directory.readUInt16LE(at + 32);
  }
  check(
    at === length &&
      names.has('[Content_Types].xml') &&
      names.has(parts.get(ext)),
  );
}

async function movie(handle, size, ext, head) {
  const brand = head.toString('latin1', 8, 12);
  check(
    head.toString('latin1', 4, 8) === 'ftyp' &&
      head.readUInt32BE(0) >= 16 &&
      (ext === 'mov'
        ? brand === 'qt  '
        : /^(?:iso[m2-9]|mp4[12]|avc1|MSNV|dash)$/.test(brand)),
  );
  let at = 0,
    media = false,
    metadata = false;
  // Skip payloads by offset. Limit reads even for adversarial tiny boxes.
  for (let n = 0; at < size && n < 128; n++) {
    const box = await read(handle, at, Math.min(16, size - at));
    check(box.length >= 8);
    let bytes = box.readUInt32BE(0);
    const type = box.toString('latin1', 4, 8);
    const header = bytes === 1 ? 16 : 8;
    if (bytes === 1) {
      check(box.length >= 16);
      bytes = Number(box.readBigUInt64BE(8));
    } else if (!bytes) bytes = size - at;
    check(bytes >= header && bytes <= size - at);
    if (type === 'mdat' && bytes > header) media = true;
    if (type === 'moov' && bytes >= header + 8) metadata = true;
    at += bytes;
  }
  check(at === size && media && metadata);
}

function webm(head, size) {
  check(head.readUInt32BE(0) === 0x1a45dfa3);
  // EBML header length followed by its WebM DocType and the Segment.
  function extent(at, allowUnknown) {
    check(head[at]);
    const width = Math.clz32(head[at]) - 23;
    check(at + width <= head.length);
    const mask = (1 << (8 - width)) - 1;
    let bytes = head[at] & mask,
      unknown = bytes === mask;
    for (let i = 1; i < width; i++) {
      unknown = unknown && head[at + i] === 255;
      bytes = bytes * 256 + head[at + i];
    }
    if (allowUnknown && unknown) return size;
    check(bytes > 0 && at + width + bytes <= size);
    return at + width + bytes;
  }
  const segment = extent(4, false);
  check(
    segment + 5 <= head.length &&
      head
        .subarray(5, segment)
        .includes(Buffer.from('4282847765626d', 'hex')) &&
      head.readUInt32BE(segment) === 0x18538067 &&
      extent(segment + 4, true) === size &&
      size >= segment + 32,
  );
}

async function validate(handle, size, ext) {
  check(size >= 16 && (await handle.stat()).size === size);
  const head = await read(handle, 0, Math.min(size, 65536));
  if (parts.has(ext)) return office(handle, size, ext, head);
  if (ext === 'mov' || ext === 'mp4') return movie(handle, size, ext, head);
  if (ext === 'webm') return webm(head, size);
  if (ext === 'webp') {
    check(
      head.toString('latin1', 0, 4) === 'RIFF' &&
        head.readUInt32LE(4) + 8 === size &&
        head.toString('latin1', 8, 12) === 'WEBP' &&
        size >= 26 &&
        head.readUInt32LE(16) + 20 <= size,
    );
    const kind = head.toString('latin1', 12, 16);
    const length = head.readUInt32LE(16);
    check(
      (kind === 'VP8L' && length > 5 && head[20] === 0x2f) ||
        (kind === 'VP8 ' &&
          length > 10 &&
          head.readUIntBE(23, 3) === 0x9d012a) ||
        (kind === 'VP8X' && length === 10 && size >= 44),
    );
    return;
  }
  const tail = await read(
    handle,
    size - Math.min(size, 1024),
    Math.min(size, 1024),
  );
  if (ext === 'pdf') {
    check(
      /^%PDF-(?:1\.[0-7]|2\.0)[\r\n]/.test(head.toString('latin1', 0, 9)) &&
        /\b[0-9]{1,10}\s+[0-9]{1,5}\s+obj\b/.test(head.toString('latin1')) &&
        /%%EOF[\r\n\t ]*$/.test(tail.toString('latin1')),
    );
  } else if (ext === 'png') {
    check(
      size >= 57 &&
        imageHeader(head, 'png') &&
        (head.length < size || head.includes('IDAT', 33)) &&
        tail
          .subarray(-12)
          .equals(Buffer.from('0000000049454e44ae426082', 'hex')),
    );
  } else {
    check(
      imageHeader(head, 'jpeg') &&
        (head.length < size || head.includes(Buffer.from('ffda', 'hex'))) &&
        tail.readUInt16BE(tail.length - 2) === 0xffd9,
    );
  }
}

async function stageArtifact({ filename, signal, download, commit }) {
  check(safeArtifactName(filename));
  signal?.throwIfAborted();
  const folder = await fs.mkdtemp(join(tmpdir(), 'home-artifact-'));
  try {
    const file = await fs.open(join(folder, filename), 'wx+', 0o600);
    try {
      let size = 0,
        writing = false,
        finished = false;
      const write = async (chunk) => {
        check(!finished && !writing && chunk instanceof Uint8Array);
        signal?.throwIfAborted();
        writing = true;
        size += chunk.byteLength;
        check(size <= limit);
        await file.writeFile(chunk);
        writing = false;
      };
      signal?.throwIfAborted();
      await download(write);
      finished = true;
      signal?.throwIfAborted();
      check(!writing);
      await validate(file, size, filename.split('.').at(-1).toLowerCase());
    } finally {
      await file.close();
    }
    // The upload importer enumerates the directory, not a selected file.
    check((await fs.readdir(folder)).length === 1);
    signal?.throwIfAborted();
    return await commit(pathToFileURL(folder).href);
  } finally {
    await fs.rm(folder, { recursive: true, force: true });
  }
}

module.exports = { safeArtifactName, stageArtifact };
