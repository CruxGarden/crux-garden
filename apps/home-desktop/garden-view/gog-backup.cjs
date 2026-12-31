// Native Files only. No launcher, remote lookup, archive extraction or execution.
// These checks cover the copies. They do not authenticate a game or establish
// how many final parts a publisher supplied. The owner confirms that at Review.
const fs = require('node:fs/promises');
const path = require('node:path');

const maxFiles = 128;
const invalid =
  'Choose one offline installer and all its matching parts in a separate folder.';
const changed =
  'A GOG file changed or is unavailable. Restore the original parts in Library and try again.';

function portable(name) {
  return (
    typeof name === 'string' &&
    name.length &&
    Buffer.byteLength(name) <= 240 &&
    !/[<>:"/\\|?*\p{Cc}\p{Cf}\uFFFD]|[. ]$/u.test(name) &&
    !/^(?:CON|AUX|PRN|NUL|COM\d|LPT\d)(?:\.|$)/i.test(name)
  );
}

function identify(names) {
  if (!names.length || names.length > maxFiles || !names.every(portable))
    throw Error(invalid);
  const installers = names.filter((name) =>
    /\.(?:exe|sh|pkg|dmg)$/i.test(name),
  );
  if (installers.length !== 1) throw Error(invalid);
  const installer = installers[0];
  const suffix = path.extname(installer).toLowerCase();
  const platform =
    suffix === '.exe' ? 'Windows' : suffix === '.sh' ? 'Linux' : 'macOS';
  const parts = new Set(
    names.map((name) => name.normalize('NFC').toLowerCase()),
  );
  if (parts.size !== names.length || (suffix !== '.exe' && names.length !== 1))
    throw Error(invalid);
  const stem = installer
    .slice(0, -suffix.length)
    .normalize('NFC')
    .toLowerCase();
  if (!stem) throw Error(invalid);
  for (let i = 1; i < names.length; i++)
    if (!parts.has(stem + '-' + i + '.bin'))
      throw Error(
        'Missing or mismatched GOG part. Check the numbered .bin files against your GOG library.',
      );
  return { platform, installer };
}

// Reject nested or mixed folders before hashing a large unrelated collection.
async function review(root) {
  const name = path.basename(root);
  if (!portable(name))
    throw Error('Select a named game folder with a portable filename.');
  const files = [];
  const folder = await fs.opendir(root);
  for await (const entry of folder) {
    if (entry.name === '.DS_Store') continue;
    if (
      !entry.isFile() ||
      entry.name.startsWith('.') ||
      files.length >= maxFiles
    )
      throw Error(invalid);
    const stat = await fs.lstat(path.join(root, entry.name));
    if (!stat.isFile() || !stat.size || stat.nlink !== 1) throw Error(invalid);
    files.push(entry.name);
  }
  return { name, files, ...identify(files) };
}

function manifest(job) {
  const [folder, ...files] = job.entries ?? [];
  if (
    !folder ||
    folder.file ||
    folder.title !== job.gog.name ||
    folder.parent !== job.destination ||
    files.length !== job.gog.files.length ||
    files.some(
      (e) =>
        e.parent !== folder.id ||
        !e.file?.size ||
        e.file.path !== e.title ||
        !job.gog.files.includes(e.title),
    )
  )
    throw Error(invalid);
  const { platform, installer } = identify(files.map((e) => e.title));
  return {
    version: 1,
    job: job.job,
    id: folder.id,
    name: folder.title,
    platform,
    installer,
    files: files.map(({ id, title, file }) => ({
      id,
      title,
      size: file.size,
      sha256: file.sha256,
    })),
  };
}

async function restore({ db, scope, id, dir, url, store, authorize }) {
  const saved = await db.get(
    "SELECT meta FROM cruxes WHERE id=? AND home_id=? AND author_id=? AND deleted IS NULL AND kind='garden'",
    [id, scope.homeId, scope.authorId],
  );
  const archive = JSON.parse(saved?.meta || '{}').gogBackup;
  if (
    archive?.version !== 1 ||
    archive.id !== id ||
    !portable(archive.name) ||
    !Array.isArray(archive.files) ||
    archive.files.length > maxFiles
  )
    throw Error(changed);
  identify(archive.files.map((f) => f.title));
  // Match IDs, placements, original names and immutable heads. Extra files in
  // the folder do not become part of the approved set. Never follow a link.
  async function resolve() {
    await authorize();
    const items = [];
    for (const f of archive.files) {
      const parents = await db.gardenParents(f.id);
      if (parents.length !== 1 || parents[0].id !== id) throw Error(changed);
      const row = await db.get(
        "SELECT title,meta FROM cruxes WHERE id=? AND home_id=? AND author_id=? AND deleted IS NULL AND kind='page'",
        [f.id, scope.homeId, scope.authorId],
      );
      const info = JSON.parse(row?.meta || '{}').files;
      if (
        row?.title !== f.title ||
        info?.file !== 'original' ||
        info.job !== archive.job ||
        info.source !== f.title ||
        info.sha256 !== f.sha256
      )
        throw Error(changed);
      const expected = await db.fileContentHead(f.id);
      const saved = await db.lookupFileContent(
        { cruxId: f.id, expected, path: 'original' },
        store,
      );
      if (saved?.entry?.fingerprint !== f.sha256 || saved.entry.size !== f.size)
        throw Error(changed);
      items.push({ parts: [f.title], entry: saved.entry });
    }
    return items;
  }
  const items = await resolve();
  await require('./folder-copy.cjs').copyFolder({
    dir,
    url,
    store,
    items,
    name: archive.name,
    check: async () => {
      await resolve();
      return true;
    },
  });
}

module.exports = { review, manifest, restore };
