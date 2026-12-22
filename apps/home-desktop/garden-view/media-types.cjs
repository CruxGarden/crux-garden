// Owner-controlled declarations. Applications cannot claim a new type by
// submitting a name, metadata, a tag or an executable from an imported file.
const { extname } = require('node:path');
const { accepts } = require('./media-original.cjs');

const types = new Map(
  Object.entries({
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
  ['jellyfin', audioVideo],
  ['player', audioVideo],
]);
const candidate = (title) => types.get(extname(title).toLowerCase());

async function mediaType(title, size, bytes, store, fingerprint) {
  if (size < 12 || !candidate(title)) return;
  const prefix = bytes ?? (await store.mediaPrefix({ size, fingerprint }));
  if (accepts(title, prefix, size)) return candidate(title);
}
module.exports = { applications, candidate, mediaType };
