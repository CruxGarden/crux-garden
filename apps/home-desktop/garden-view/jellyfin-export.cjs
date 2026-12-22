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
      'SELECT title,meta FROM cruxes WHERE id=? AND deleted IS NULL AND author_id=? AND home_id=?',
      [id, scope.authorId, scope.homeId],
    );
    const info = JSON.parse(row?.meta || '{}').files;
    ensure(info?.file === 'original' && info.size >= 12);
    const kind = mediaKind(row.title);
    ensure(kind === 'audio' || kind === 'video');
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
      parts: [folder, filename(row.title, names)],
      verify: (file) => verifyMedia(file, row.title, entry.size),
    });
  }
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
