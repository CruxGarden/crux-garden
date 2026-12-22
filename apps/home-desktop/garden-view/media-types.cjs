// Owner-controlled declarations. Applications cannot claim a new type by
// submitting a name, metadata, a tag or an executable from an imported file.
const { extname } = require('node:path');
const { accepts } = require('./media-original.cjs');

const types = new Map(
  Object.entries({
    '.zim': 'application/x-zim',
    '.nes': 'application/x-nes-rom',
    '.gb': 'application/x-gameboy-rom',
    '.gbc': 'application/x-gameboy-color-rom',
    '.wav': 'audio/wav',
    '.mp3': 'audio/mpeg',
    '.aac': 'audio/aac',
    '.flac': 'audio/flac',
    '.m4a': 'audio/mp4',
    '.opus': 'audio/ogg',
    '.ogg': 'audio/ogg',
    '.oga': 'audio/ogg',
    '.mov': 'video/quicktime',
    '.mp4': 'video/mp4',
    '.mkv': 'video/x-matroska',
    '.webm': 'video/webm',
  }),
);
const audioVideo = {
  Music: [
    'audio/wav',
    'audio/mpeg',
    'audio/aac',
    'audio/flac',
    'audio/mp4',
    'audio/ogg',
  ],
  Videos: ['video/mp4', 'video/quicktime', 'video/x-matroska', 'video/webm'],
};
const applications = new Map([
  [
    'jellyfin',
    { ...audioVideo, Subtitles: ['application/x-subrip', 'text/vtt'] },
  ],
  ['player', audioVideo],
  ['kiwix', { Archives: ['application/x-zim'] }],
  [
    'retroarch',
    {
      Games: [
        'application/x-nes-rom',
        'application/x-gameboy-rom',
        'application/x-gameboy-color-rom',
      ],
    },
  ],
]);
const candidate = (title) => types.get(extname(title).toLowerCase());

// Bounded format filters, not emulation or archive verification. Accept
// single-file content only. Never unpack archives or dispatch executables.
function libraryHeader(mime, data, size) {
  if (mime === 'application/x-zim') {
    if (
      data.length < 80 ||
      data.readUInt32LE(0) !== 0x044d495a ||
      ![5, 6].includes(data.readUInt16LE(4))
    )
      return false;
    const end = BigInt(size) - 16n;
    const inBounds = (offset, count) => {
      const start = data.readBigUInt64LE(offset);
      return count > 0 && start >= 80n && start + BigInt(count) <= end;
    };
    return (
      data.readBigUInt64LE(72) === end &&
      inBounds(32, data.readUInt32LE(24) * 8) &&
      inBounds(48, data.readUInt32LE(28) * 8) &&
      inBounds(56, 1)
    );
  }
  // iNES 1.0 with optional trainer. Reject extended headers and trailing data.
  if (mime === 'application/x-nes-rom')
    return (
      data.length >= 16 &&
      data.readUInt32BE(0) === 0x4e45531a &&
      data[4] > 0 &&
      !(data[7] & 0x0f) &&
      size === 16 + (data[6] & 4 ? 512 : 0) + data[4] * 16384 + data[5] * 8192
    );
  if (
    mime === 'application/x-gameboy-rom' ||
    mime === 'application/x-gameboy-color-rom'
  ) {
    if (
      data.length < 0x150 ||
      data[0x148] > 8 ||
      size !== 32768 * 2 ** data[0x148] ||
      (mime === 'application/x-gameboy-color-rom' && !(data[0x143] & 128))
    )
      return false;
    let check = 0;
    for (let i = 0x134; i <= 0x14c; i++) check = (check - data[i] - 1) & 255;
    return check === data[0x14d];
  }
}

async function mediaType(title, size, bytes, store, fingerprint) {
  const mime = candidate(title);
  if (size < 12 || !mime) return;
  const prefix = bytes ?? (await store.mediaPrefix({ size, fingerprint }));
  if (!prefix) return;
  if (libraryHeader(mime, prefix, size) ?? accepts(title, prefix, size))
    return mime;
}
module.exports = { applications, candidate, mediaType };
