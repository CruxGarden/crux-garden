// Only the desktop owner can fill a private reader slot. Neither the record's
// title nor a caller-supplied URL determines a path or becomes a player URL.
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { pathToFileURL } = require('node:url');
const { join, extname } = require('node:path');
const { imageHeader, maxPreviewBytes } = require('./atlas-image.cjs');

function mediaKind(title) {
  const ext = extname(title).toLowerCase();
  if (['.jpg', '.jpeg', '.png'].includes(ext)) return 'image';
  if (['.mp3', '.aac', '.m4a', '.wav', '.flac', '.opus'].includes(ext))
    return 'audio';
  if (['.mp4', '.mov', '.webm', '.mkv'].includes(ext)) return 'video';
}

// Decline mislabeled playlists, documents and unbounded image surfaces before
// Qt opens anything. Codec support and decode failures still belong to Qt.
function accepts(title, prefix) {
  const ext = extname(title).toLowerCase();
  const at = (start, text) =>
    prefix.toString('latin1', start, start + text.length) === text;
  switch (ext) {
    case '.jpg':
    case '.jpeg':
    case '.png': {
      const size = imageHeader(prefix, ext === '.png' ? 'png' : 'jpeg');
      return (
        !!size &&
        size.pixelWidth <= 8192 &&
        size.pixelHeight <= 8192 &&
        size.pixelWidth * size.pixelHeight <= 20000000
      );
    }
    case '.wav':
      return at(0, 'RIFF') && at(8, 'WAVE');
    case '.flac':
      return at(0, 'fLaC');
    case '.opus':
      return at(0, 'OggS') && at(27 + prefix[26], 'OpusHead');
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
  const limit = kind === 'image' ? 16 : 128;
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
      if (!accepts(title, prefix.subarray(0, read)))
        throw Error('Unsupported media');
    } finally {
      fs.closeSync(fd);
    }
  });
  return true;
}

module.exports = { mediaKind, stageOriginal };
