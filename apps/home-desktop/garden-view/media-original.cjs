// Only the desktop owner can fill a private reader slot. Neither the record's
// title nor a caller-supplied URL determines a path or becomes a player URL.
const fs = require('node:fs');
const { createHash, randomUUID } = require('node:crypto');
const { tmpdir } = require('node:os');
const { pathToFileURL } = require('node:url');
const { join, extname } = require('node:path');
const { imageHeader, maxPreviewBytes } = require('./atlas-image.cjs');

function mediaKind(title) {
  const ext = extname(title).toLowerCase();
  if (['.jpg', '.jpeg', '.png', '.webp'].includes(ext)) return 'image';
  if (process.platform === 'darwin' && ['.heic', '.heif'].includes(ext))
    return 'image';
  if (ext === '.pdf') return 'pdf';
  if (
    ['.mp3', '.aac', '.m4a', '.wav', '.flac', '.opus', '.ogg', '.oga'].includes(
      ext,
    )
  )
    return 'audio';
  if (['.mp4', '.mov', '.webm', '.mkv'].includes(ext)) return 'video';
}

// Still WebP only. Follow chunk boundaries rather than looking for magic
// inside compressed pixels. Read at most six chunk headers, including any
// after the preview prefix, directly from the verified temporary copy.
function webpHeader(prefix, total, fd) {
  if (
    prefix.length < 12 ||
    prefix.toString('latin1', 0, 4) !== 'RIFF' ||
    prefix.readUInt32LE(4) + 8 !== total ||
    prefix.toString('latin1', 8, 12) !== 'WEBP'
  )
    return;
  function read(at, count) {
    if (at + count <= prefix.length) return prefix.subarray(at, at + count);
    if (fd === undefined) return;
    const data = Buffer.allocUnsafe(count);
    if (fs.readSync(fd, data, 0, count, at) === count) return data;
  }
  let flags = 0,
    width,
    height,
    frame,
    alpha = false;
  for (let at = 12, chunks = 0; at < total; ) {
    if (++chunks > 6 || at + 8 > total) return;
    const header = read(at, 8);
    if (!header) return;
    const type = header.toString('latin1', 0, 4);
    const length = header.readUInt32LE(4);
    const end = at + 8 + length;
    if (
      !length ||
      end > total ||
      (length % 2 && (end === total || read(end, 1)?.[0] !== 0))
    )
      return;
    const data = read(at + 8, Math.min(length, 10));
    if (!data) return;
    if (type === 'VP8X') {
      if (at !== 12 || length !== 10) return;
      flags = data.readUInt32LE();
      if (flags & ~0x3c) return; // animation or reserved bits
      width = data.readUIntLE(4, 3) + 1;
      height = data.readUIntLE(7, 3) + 1;
    } else if (type === 'ICCP' || type === 'EXIF' || type === 'XMP ') {
      const bit = type === 'ICCP' ? 32 : type === 'EXIF' ? 8 : 4;
      if (!(flags & bit) || (type === 'ICCP' ? frame || alpha : !frame)) return;
      flags &= ~bit;
    } else if (type === 'ALPH') {
      if (alpha || frame || !(flags & 16) || length < 2 || data[0] & 0xe2)
        return;
      if (!(data[0] & 1) && length !== 1 + width * height) return;
      alpha = true;
    } else if (type === 'VP8L') {
      if (frame || alpha || length <= 5 || data[0] !== 0x2f) return;
      const bits = data.readUInt32LE(1);
      if (bits >>> 29) return;
      frame = {
        pixelWidth: (bits & 0x3fff) + 1,
        pixelHeight: ((bits >>> 14) & 0x3fff) + 1,
      };
    } else if (type === 'VP8 ') {
      if (frame || alpha !== !!(flags & 16) || length <= 10) return;
      const tag = data.readUIntLE(0, 3);
      // Visible key frame, supported profile and a bounded first partition.
      if (
        (tag & 0x19) !== 0x10 ||
        !(tag >>> 5) ||
        tag >>> 5 > length - 10 ||
        data.readUIntBE(3, 3) !== 0x9d012a
      )
        return;
      frame = {
        pixelWidth: data.readUInt16LE(6),
        pixelHeight: data.readUInt16LE(8),
      };
    } else return;
    at = end + (length % 2);
  }
  if (!frame || flags & ~16) return;
  if (width && (frame.pixelWidth !== width || frame.pixelHeight !== height))
    return;
  return frame;
}

// A generic HEIF structural brand alone can also describe AVIF. Require
// HEVC still-image branding. ImageIO must check the actual image before decode.
function heifHeader(prefix, total) {
  if (prefix.length < 16 || prefix.toString('latin1', 4, 8) !== 'ftyp')
    return false;
  const length = prefix.readUInt32BE();
  if (
    length < 16 ||
    length % 4 ||
    length > 1024 ||
    length > prefix.length ||
    length + 8 > total
  )
    return false;
  let still = false;
  for (let at = 8; at < length; at += 4) {
    if (at === 12) continue; // minor version
    const brand = prefix.toString('latin1', at, at + 4);
    if (brand === 'heic' || brand === 'heix') still = true;
    else if (at === 8 && brand !== 'mif1' && brand !== 'mif2') return false;
    else if (
      ['msf1', 'hevc', 'hevx', 'hevm', 'hevs', 'avif', 'avis'].includes(brand)
    )
      return false;
  }
  return still;
}

// Codec support and full document validation belong to the native reader.
function accepts(title, prefix, total = prefix.length, fd) {
  const ext = extname(title).toLowerCase();
  const at = (start, text) =>
    prefix.toString('latin1', start, start + text.length) === text;
  switch (ext) {
    case '.jpg':
    case '.jpeg':
    case '.png':
    case '.webp': {
      const size =
        ext === '.webp'
          ? webpHeader(prefix, total, fd)
          : imageHeader(prefix, ext === '.png' ? 'png' : 'jpeg');
      return (
        !!size &&
        size.pixelWidth > 0 &&
        size.pixelHeight > 0 &&
        size.pixelWidth <= 8192 &&
        size.pixelHeight <= 8192 &&
        size.pixelWidth * size.pixelHeight <= 20000000
      );
    }
    case '.pdf':
      return /^%PDF-(?:1\.[0-7]|2\.0)[\r\n]/.test(
        prefix.toString('latin1', 0, 9),
      );
    case '.heic':
    case '.heif':
      return heifHeader(prefix, total);
    case '.wav':
      return at(0, 'RIFF') && at(8, 'WAVE');
    case '.flac':
      return at(0, 'fLaC');
    case '.opus':
    case '.oga':
    case '.ogg': {
      // Ogg may also contain video. Only admit an audio identification
      // packet at the beginning of the stream, never a match in the payload.
      if (!at(0, 'OggS\x00\x02') || !prefix[26]) return false;
      const start = 27 + prefix[26];
      if (start + prefix[27] > prefix.length) return false;
      if (at(start, 'OpusHead')) return prefix[27] >= 19;
      return ext !== '.opus' && prefix[27] === 30 && at(start, '\x01vorbis');
    }
    case '.mp3':
    case '.aac': {
      let offset = 0;
      if (at(0, 'ID3')) {
        if (prefix.length < 10 || prefix.subarray(6, 10).some((b) => b & 128))
          return false;
        offset = 10 + prefix.subarray(6, 10).reduce((n, b) => 128 * n + b, 0);
      }
      return (
        prefix[offset] === 255 &&
        (ext === '.aac'
          ? (prefix[offset + 1] & 0xf6) === 0xf0
          : (prefix[offset + 1] & 0xe6) === 0xe2)
      );
    }
    case '.mov':
    case '.m4a':
    case '.mp4':
      return at(4, 'ftyp') && prefix.readUInt32BE() >= 12;
    case '.webm':
    case '.mkv':
      return at(0, '\x1a\x45\xdf\xa3');
    default:
      return false;
  }
}

async function stageOriginal(slot, title, entry, store, save) {
  const kind = mediaKind(title);
  const limit = kind === 'image' ? 16 : kind === 'pdf' ? 32 : 128;
  if (
    !kind ||
    !Number.isSafeInteger(entry.size) ||
    entry.size < 12 ||
    entry.size > limit * 1024 * 1024 ||
    typeof slot !== 'string' ||
    !/^crux-reader-[a-zA-Z0-9]{6}$/.test(slot)
  )
    return false;
  const folder = join(tmpdir(), slot);
  const stat = fs.lstatSync(folder);
  if (
    !stat.isDirectory() ||
    (process.getuid && (stat.uid !== process.getuid() || stat.mode & 0o077))
  )
    return false;
  const target = pathToFileURL(join(folder, 'original'));
  if (entry.size <= maxPreviewBytes) {
    // Packed originals have no loose file. The bounded read checks its hash.
    const bytes = await store.preview.read(entry.fingerprint);
    if (bytes?.length !== entry.size || !accepts(title, bytes)) return false;
    await save(target, bytes);
    return true;
  }
  // The same checked export used by Save Copy publishes only after both
  // passes over the bytes. Reject a bad signature before publishing too.
  await save(target, async (tmp) => {
    await store.exportCopy(entry, tmp);
    const fd = fs.openSync(
      tmp,
      fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW,
    );
    try {
      const prefix = Buffer.allocUnsafe(maxPreviewBytes);
      const read = fs.readSync(fd, prefix);
      if (!accepts(title, prefix.subarray(0, read), entry.size, fd))
        throw Error('Unsupported media');
    } finally {
      fs.closeSync(fd);
    }
  });
  return true;
}

// One active Files reader per owner. The opaque token is never persisted.
// A bookmark cannot open anything. Look it up only after verifying the bytes
// and checking visibility, and never put it in a shelf or Atlas response.
function mediaResume(db, profile, settings) {
  const key = `files:playback:1:${profile}`;
  const valid = (ms) => Number.isSafeInteger(ms) && ms > 0 && ms <= 2147483647;
  let entries = new Map();
  let active;
  const saved = settings[key];
  if (saved && saved.length <= 16384) {
    try {
      const records = JSON.parse(saved);
      if (Array.isArray(records) && records.length <= 128) {
        for (const row of records) {
          if (
            Array.isArray(row) &&
            typeof row[0] === 'string' &&
            /^[0-9a-f]{64}$/.test(row[0]) &&
            valid(row[1])
          )
            entries.set(row[0], row[1]);
        }
      }
    } catch {
      // Damaged optional playback state must not prevent opening the library.
    }
  }
  return {
    open(id, version) {
      const digest = createHash('sha256')
        .update(JSON.stringify([profile, id, version]))
        .digest('hex');
      active = { token: randomUUID(), digest };
      return { token: active.token, ms: entries.get(digest) ?? 0 };
    },
    async update({ token, ms, close }) {
      if (!active || token !== active.token) return;
      const { digest } = active;
      if (close === true) active = undefined;
      if (ms !== 0 && !valid(ms)) return;
      if ((entries.get(digest) ?? 0) === ms) return;
      const next = new Map(entries);
      next.delete(digest);
      if (ms) next.set(digest, ms);
      if (next.size > 128) next.delete(next.keys().next().value);
      await db.putSetting(key, JSON.stringify([...next]));
      entries = next;
    },
  };
}

module.exports = { mediaKind, stageOriginal, mediaResume, accepts };
