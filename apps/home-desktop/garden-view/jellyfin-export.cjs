// A single, deliberate export of selected Files. No Jellyfin credentials,
// media directory grants, refresh jobs, or access to future originals.
const fs = require('node:fs');
const { extname } = require('node:path');
const { randomUUID } = require('node:crypto');
const { mediaKind, accepts } = require('./media-original.cjs');
const { maxPreviewBytes } = require('./atlas-image.cjs');
const { copyFolder } = require('./folder-copy.cjs');

function ensure(ok) {
  if (!ok) throw Error('The media selection is no longer available.');
}

// Names are display titles, never paths. Keep a recognizable extension and
// distinguish identically named originals without exposing private Crux IDs.
function filename(title, names) {
  const suffix = extname(title);
  const stem = title
    .slice(0, -suffix.length)
    .normalize('NFC')
    .replace(/[\\/:<>"|?*\p{Cc}\p{Cf}]/gu, ' ')
    .replace(/^[ .]+|[ .]+$/g, '')
    .replace(/\s+/g, ' ');
  let safe = '';
  for (const c of stem) {
    if (Buffer.byteLength(safe + c) > 196) break;
    safe += c;
  }
  if (!safe || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(safe))
    safe = 'Media';
  let name = safe + suffix;
  for (let n = 2; names.has(name.toLowerCase()); ++n)
    name = safe + ' (' + n + ')' + suffix;
  names.add(name.toLowerCase());
  return name;
}

function verifyMedia(file, title, size) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const prefix = Buffer.allocUnsafe(Math.min(size, maxPreviewBytes));
    const n = fs.readSync(fd, prefix);
    ensure(accepts(title, prefix.subarray(0, n), size, fd));
  } finally {
    fs.closeSync(fd);
  }
}

// Only attach explicitly selected tracks from the same Atlas folder. Derive
// the exported name from the actual sanitized (possibly numbered) video.
function pairTracks(items) {
  const videos = items.filter((i) => i.kind === 'video');
  const stem = (name) => name.slice(0, -extname(name).length);
  const key = (name) => name.normalize('NFC').toLowerCase();
  for (const track of items.filter((i) => i.kind === 'subtitle')) {
    const name = key(track.title);
    const matches = videos.filter((video) => {
      const base = key(stem(video.title));
      return (
        video.parent &&
        video.parent === track.parent &&
        name.startsWith(base) &&
        /^(?:\.[a-z]{2,3})?(?:\.(?:forced|sdh))?\.(srt|vtt)$/.test(
          name.slice(base.length),
        )
      );
    });
    ensure(matches.length === 1);
    const [video] = matches;
    const suffix = name.slice(key(stem(video.title)).length);
    const target = stem(video.parts[1]) + suffix;
    // Jellyfin can also recognize a shorter prefix as the track's video.
    ensure(
      !videos.some(
        (v) =>
          v !== video && key(target).startsWith(key(stem(v.parts[1])) + '.'),
      ),
    );
    track.parts = ['Videos', target];
  }
}

function verifyTrack(file, title, size) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const data = Buffer.alloc(size);
    ensure(fs.readSync(fd, data) === size);
    const text = new TextDecoder('utf-8', { fatal: true })
      .decode(data)
      .replace(/\r\n?/g, '\n');
    ensure(!/[\x00-\x08\x0b-\x1f\x7f]/.test(text));
    const time =
      extname(title).toLowerCase() === '.vtt'
        ? /^(?:\d{2,}:)?[0-5]\d:[0-5]\d\.\d{3} +--> +(?:\d{2,}:)?[0-5]\d:[0-5]\d\.\d{3}(?: [^\n]*)?\n[^\n]*\S/m
        : /^\d+ *\n\d{2,}:[0-5]\d:[0-5]\d,\d{3} +--> +\d{2,}:[0-5]\d:[0-5]\d,\d{3} *\n[^\n]*\S/m;
    if (extname(title).toLowerCase() === '.vtt')
      ensure(/^WEBVTT(?:[ \t]|\n)/.test(text));
    ensure(time.test(text));
  } finally {
    fs.closeSync(fd);
  }
}

async function exportMedia({
  dir,
  db,
  scope,
  store,
  atlas,
  shell,
  value,
  current,
}) {
  const { ids, url, consent } = value;
  ensure(
    consent === 'copy-once' &&
      Array.isArray(ids) &&
      ids.length >= 1 &&
      ids.length <= 128 &&
      new Set(ids).size === ids.length,
  );
  const visible = async (id) =>
    typeof id === 'string' &&
    id.length === 36 &&
    shell.capabilities(id, false).modifiable &&
    (await atlas.visibleOriginal(id));
  const names = new Set();
  const items = [];
  const folders = new Set();
  for (const id of ids) {
    ensure(await visible(id));
    const row = await db.get(
      `SELECT c.title,c.meta,a.parent FROM cruxes c JOIN atlas_nodes a ON a.id=c.id
       WHERE c.id=? AND c.deleted IS NULL AND c.author_id=? AND c.home_id=?`,
      [id, scope.authorId, scope.homeId],
    );
    const info = JSON.parse(row?.meta || '{}').files;
    ensure(info?.file === 'original' && info.size >= 12);
    const track = /\.(srt|vtt)$/i.test(row.title);
    const kind = track ? 'subtitle' : mediaKind(row.title);
    ensure(
      track
        ? info.size <= 4 * 1024 * 1024
        : kind === 'audio' || kind === 'video',
    );
    const head = await db.fileContentHead(id);
    const { entry } = await db.lookupFileContent(
      { cruxId: id, path: 'original', expected: head },
      store.preview,
    );
    ensure(entry && entry.size === info.size);
    const folder = kind === 'audio' ? 'Music' : 'Videos';
    folders.add(folder);
    items.push({
      id,
      head,
      entry,
      kind,
      title: row.title,
      parent: row.parent,
      parts: track ? null : [folder, filename(row.title, names)],
      verify: (file) =>
        (track ? verifyTrack : verifyMedia)(file, row.title, entry.size),
    });
  }
  pairTracks(items);
  async function check() {
    for (const { id, head } of items) {
      if (!(await visible(id))) return false;
      const latest = await db.fileContentHead(id);
      if (latest.root !== head.root || latest.revision !== head.revision)
        return false;
    }
    return current();
  }
  const name = 'Garden Media ' + randomUUID().slice(0, 8);
  await copyFolder({ dir, url, name, items, store, check });
  return { name, folders: [...folders], count: items.length };
}

module.exports = { exportMedia };
