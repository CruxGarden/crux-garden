// A native one-time export. Keep the object store private and publish only a
// complete verified set, in a fresh folder under the chosen parent.
const fs = require('node:fs');
const { join, resolve } = require('node:path');
const { fileURLToPath } = require('node:url');
const {
  inside,
  checkedPath,
  safeName,
  portablePathSet,
} = require('../../../packages/migration-engine/src/files.ts');
const { hashStream, packLimit, syncDirectory } = require('./object-store.cjs');

function ensure(ok) {
  if (!ok)
    throw Error('Cannot save this copy. Check the files and destination.');
}
function part(value) {
  ensure(
    typeof value === 'string' &&
      !value.includes('/') &&
      Buffer.byteLength(value) <= 240,
  );
  return safeName(value);
}
function directory(path) {
  const stat = fs.lstatSync(path, { bigint: true });
  ensure(stat.isDirectory() && !stat.isSymbolicLink());
  return stat.dev + ':' + stat.ino;
}

async function copyFolder({ dir, url, name, items, store, check }) {
  ensure(Array.isArray(items) && items.length && items.length <= 128);
  const add = portablePathSet('export');
  let total = 0;
  for (const { parts, entry } of items) {
    ensure(Array.isArray(parts) && parts.length > 0);
    add(parts.map(part).join('/'), true);
    ensure(Number.isSafeInteger(entry.size) && entry.size >= 0);
    total += entry.size;
  }
  ensure(Number.isSafeInteger(total));
  const chosen = new URL(url);
  ensure(
    chosen.protocol === 'file:' &&
      !chosen.host &&
      !chosen.search &&
      !chosen.hash,
  );
  const requested = fileURLToPath(chosen);
  ensure(!requested.startsWith('//') && !requested.startsWith('\\\\'));
  const parent = fs.realpathSync(requested);
  const identity = directory(resolve(requested));
  const target = join(parent, part(name));
  ensure(!inside(fs.realpathSync(dir), target));
  const unchanged = () =>
    fs.realpathSync(requested) === parent &&
    directory(resolve(requested)) === identity &&
    directory(parent) === identity;
  const ready = () => {
    ensure(unchanged());
    if (fs.lstatSync(target, { throwIfNoEntry: false }))
      throw Error('That folder already exists. Choose another destination.');
  };
  ensure(await check());
  ready();
  const space = fs.statfsSync(parent);
  if (space.bavail * space.bsize < total)
    throw Error('There is not enough space for a complete copy.');
  const tmp = fs.mkdtempSync(join(parent, '.crux-copy-'));
  const stage = directory(tmp);
  const intact = () => unchanged() && directory(tmp) === stage;
  try {
    for (const { parts, entry, verify } of items) {
      ensure(intact());
      const file = await checkedPath(tmp, parts.join('/'), true);
      if (entry.size > packLimit) {
        // Stream and re-read the destination hash, even for large movies.
        await store.exportCopy(entry, file);
      } else {
        const data = await store.read(entry.fingerprint);
        ensure(data?.length === entry.size);
        fs.writeFileSync(file, data, { flag: 'wx', mode: 0o600, flush: true });
        ensure((await hashStream(file, entry.size)) === entry.fingerprint);
      }
      if (verify) verify(file);
    }
    ensure(await check());
    ready();
    ensure(intact());
    syncDirectory(tmp);
    fs.renameSync(tmp, target);
    syncDirectory(parent);
  } catch (error) {
    try {
      if (intact()) fs.rmSync(tmp, { recursive: true });
    } catch {
      // Only the owned scratch directory may be removed.
    }
    throw error;
  }
}

module.exports = { copyFolder };
