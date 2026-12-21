// Interpret only reviewed bytes. References are inventory keys, never paths
// to open or addresses to fetch. The original sidecars remain regular files.
const { posix } = require('node:path');
const media =
  /\.(?:jpe?g|heic|heif|webp|png|gif|avif|tiff?|bmp|dng|raw|cr[23]|nef|arw|raf|orf|rw2|mov|mp4|m4v|avi|webm|mkv|mpg|mpeg|mts|m2ts|3gp|wmv)$/i;
const sidecar = /(?:\.supplemental-metadata)?\.json$/i;
const playlist = /\.(m3u8?|pls)$/i;
const playlistLimit = 512;
const possible = (name) => playlist.test(name) || sidecar.test(name);
function parse(file, bytes) {
  const name = posix.basename(file.path);
  if (!bytes) return { unread: true };
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return { unread: true };
  }
  if (playlist.test(name)) {
    let lines = text
      .split(/\r\n?|\n/)
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('#'));
    if (/\.pls$/i.test(name)) {
      lines = lines
        .map((line) => /^File(\d+)=(.+)$/i.exec(line))
        .filter(Boolean)
        .sort((a, b) => Number(a[1]) - Number(b[1]))
        .map((m) => m[2]);
    }
    // Never inflate one checkpoint or one graph node with unlimited links.
    if (!lines.length || lines.length > playlistLimit) return { unread: true };
    const tracks = lines.map((line) => {
      if (/^(?:\/|[a-z]+:)/i.test(line) || line.includes('\\')) return null;
      const key = posix.join(posix.dirname(file.path), line);
      return key.length <= 1024 && !key.startsWith('../') ? key : null;
    });
    return { tracks };
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return { unread: true };
  }
  if (!data || typeof data.title !== 'string') return;
  if (
    name === 'metadata.json' &&
    (data.albumData || data.access || data.enrichments) &&
    data.title.trim() &&
    data.title.length <= 128
  )
    return { album: data.title.trim() };
  const target = name.replace(sidecar, '');
  if (!media.test(target)) return;
  const timestamp = data.photoTakenTime?.timestamp;
  if (
    target !== data.title ||
    !['string', 'number'].includes(typeof timestamp) ||
    !/^-?\d{1,11}$/.test(String(timestamp))
  )
    return { unread: true };
  return {
    target: posix.join(posix.dirname(file.path), target),
    captured: Number(timestamp) * 1000,
  };
}
// Part numbers are display suffixes. Reconstruct the original inventory
// key only to rule out a match. Never open a path based on a sidecar.
function originalKey(file) {
  return posix.join(posix.dirname(file.logical), posix.basename(file.path));
}
// Split exports reserve names case-insensitively. Also require an exact
// spelling before attaching a date to an original.
const photoKey = (file, name) =>
  file.part ? name.normalize('NFC').toLowerCase() : name;

function inventory() {
  const albums = new Map(),
    photos = new Map(),
    lists = new Map(),
    tracks = new Map();
  const report = {
    albums: 0,
    photos: 0,
    playlists: 0,
    matched: 0,
    unmatched: 0,
    unmatchedTracks: 0,
    missingPhotos: 0,
    ambiguousPhotos: 0,
    unread: 0,
  };
  function recordPhoto(file, target, id, captured) {
    const key = photoKey(file, target);
    const previous = photos.get(key);
    if (previous) {
      previous.count++;
      previous.ambiguous = true;
    } else
      photos.set(key, {
        target,
        id,
        captured,
        count: 1,
        ambiguous: !!file.ambiguous,
      });
  }
  function collect({ file, id }) {
    if (file?.ambiguous) {
      // Even though no conflicting sidecar is parsed, it must prevent a
      // third metadata file with a different suffix from winning by default.
      const name = originalKey(file);
      if (sidecar.test(name)) {
        const target = name.replace(sidecar, '');
        if (media.test(target)) recordPhoto(file, target, id);
      }
      return;
    }
    const hint = file?.context;
    if (!hint) return;
    if (hint.unread) report.unread++;
    if (hint.album) {
      albums.set(posix.dirname(file.logical ?? file.path), hint.album);
      report.albums++;
    }
    if (hint.target) recordPhoto(file, hint.target, id, hint.captured);
    if (hint.tracks) {
      lists.set(id, hint.tracks);
      for (const key of hint.tracks) if (key) tracks.set(key, null);
      report.playlists++;
    }
  }
  function resolve({ file, id }) {
    if (!file) return;
    if (file.ambiguous) {
      const photo = photos.get(photoKey(file, originalKey(file)));
      if (photo) photo.ambiguous = true;
      return;
    }
    const name = file.logical ?? file.path;
    const photo = photos.get(photoKey(file, name));
    if (photo && photo.target === name) {
      if (photo.found) photo.ambiguous = true;
      photo.found = true;
    }
    if (tracks.has(name)) tracks.set(name, id);
  }
  function finish() {
    for (const photo of photos.values()) {
      if (photo.ambiguous) report.ambiguousPhotos += photo.count;
      else if (!photo.found) report.missingPhotos++;
      else report.photos++;
    }
    for (const [id, keys] of lists) {
      const members = keys
        .map((key) => tracks.get(key))
        .filter((x) => x && x !== id);
      report.matched += members.length;
      report.unmatchedTracks += keys.length - members.length;
      lists.set(id, members);
    }
    report.unmatched =
      report.unmatchedTracks + report.missingPhotos + report.ambiguousPhotos;
    return report;
  }
  function metadata({ id, file }) {
    if (file.ambiguous) return {};
    const name = file.logical ?? file.path;
    const photo = photos.get(photoKey(file, name));
    const album = media.test(name) && albums.get(posix.dirname(name));
    const members = lists.get(id);
    return {
      ...(photo?.found && !photo.ambiguous && photo.target === name
        ? { captured: photo.captured, uses: [photo.id] }
        : {}),
      ...(album ? { album } : {}),
      ...(members ? { tracks: members.length, uses: members } : {}),
    };
  }
  return {
    collect,
    resolve,
    finish,
    metadata,
    needsLookup: () => photos.size || tracks.size,
  };
}
module.exports = { possible, parse, inventory, media, playlistLimit };
