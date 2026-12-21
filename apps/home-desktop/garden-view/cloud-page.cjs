// Both readers use the same owner transaction and bounded, no-follow
// transfer path. Preserve the original table names for existing profiles.
const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const { constants, lstatSync, unlinkSync } = require('node:fs');
const path = require('node:path');
const {
  checkedPath,
} = require('../../../packages/migration-engine/src/files.ts');

const digest = (...fields) =>
  createHash('sha256').update(JSON.stringify(fields)).digest('hex');
class ExportLimit extends Error {}
class DamagedCache extends Error {}
function invalid() {
  throw Error('Invalid cloud inventory or transfer.');
}
function key(scope, source, provider = 'dropbox') {
  return (
    'files:' + provider + ':1:' + digest(scope.homeId, scope.authorId, source)
  );
}
async function current(db, scope, source, provider) {
  const row = await db.get('SELECT value FROM settings WHERE key=?', [
    key(scope, source, provider),
  ]);
  return row?.value ?? null;
}
async function outstanding(db, owner) {
  const exists = await db.get(
    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='files_dropbox_exports'",
  );
  if (!exists) return 0;
  return (
    await db.get(
      'SELECT count(*) n FROM files_dropbox_exports WHERE source=?',
      [owner],
    )
  ).n;
}
async function exportReport(db, owner, index) {
  const total = await outstanding(db, owner);
  if (!Number.isSafeInteger(index) || index < 0 || index >= Math.max(total, 1))
    invalid();
  if (!total) return { total };
  const row = await db.get(
    'SELECT display,state FROM files_dropbox_exports WHERE source=? ORDER BY location,original LIMIT 1 OFFSET ?',
    [owner, index],
  );
  return { total, issue: { kind: row.state, path: row.display, index, total } };
}
// Completed originals are the only reusable cache entries. A paused stream
// leaves no reusable prefix and never publishes a partially verified file.
async function cacheEntry(local) {
  const stat = await fs.lstat(local, { bigint: true }).catch((e) => {
    if (e.code !== 'ENOENT') throw e;
  });
  if (stat && (!stat.isFile() || stat.nlink !== 1n)) invalid();
  return stat;
}
async function cached(root, file) {
  const entry = await cacheEntry(await checkedPath(root, file.path, true));
  // Budget another download for generated exports and wrong-size entries.
  return !!entry && !file.exportMime && entry.size === BigInt(file.size);
}
function sameFile(a, b) {
  return (
    b.isFile() &&
    a.ino !== 0n &&
    a.dev === b.dev &&
    a.ino === b.ino &&
    a.birthtimeNs === b.birthtimeNs
  );
}
function requireUnchanged(entry, current) {
  if (
    !sameFile(entry, current) ||
    current.nlink !== 1n ||
    entry.size !== current.size ||
    entry.ctimeNs !== current.ctimeNs ||
    entry.mtimeNs !== current.mtimeNs
  )
    invalid();
}
async function download(
  root,
  file,
  service,
  signal,
  { verify, read, checkResponse, checksum, guard },
) {
  function active() {
    signal?.throwIfAborted();
    guard?.();
  }
  active();
  await verify();
  const local = await checkedPath(root, file.path, true);
  const entry = await cacheEntry(local);
  const reuse = entry && !file.exportMime;
  async function discard() {
    // Only remove the exact private file we opened. A changed source,
    // cancelled read or replaced cache entry must leave it alone.
    if (reuse) {
      active();
      await verify();
    }
    if ((await checkedPath(root, file.path)) !== local) invalid();
    active();
    requireUnchanged(entry, lstatSync(local, { bigint: true }));
    unlinkSync(local);
    if (reuse) throw new DamagedCache();
  }
  // Generated exports have no provider checksum. Always fetch a fresh copy.
  if (entry && file.exportMime) await discard();
  const scratch = path.join(path.dirname(root), 'download.partial');
  const sha = createHash('sha256');
  let expected = file.size,
    total = 0,
    stream,
    handle,
    created;
  try {
    try {
      if (reuse) {
        handle = await fs.open(
          local,
          constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
        );
        const stat = await handle.stat({ bigint: true });
        requireUnchanged(entry, stat);
        if (stat.size !== BigInt(file.size)) await discard();
        stream = handle.createReadStream({ autoClose: false });
      } else {
        active();
        handle = await fs.open(scratch, 'wx', 0o600);
        created = await handle.stat({ bigint: true });
        active();
        const result = await read();
        stream = result.body;
        checkResponse(result);
        if (file.exportMime) expected = result.size;
      }
      for await (const chunk of stream) {
        active();
        if (!(chunk instanceof Uint8Array)) invalid();
        total += chunk.length;
        if (total > file.size) {
          // A known, shorter Content-Length means a broken response.
          if (file.exportMime && expected === undefined)
            throw new ExportLimit();
          invalid();
        }
        checksum?.update(chunk);
        sha.update(chunk);
        if (!reuse) await handle.writeFile(chunk);
        if (service) {
          await service();
          active();
        }
      }
      if (
        (expected !== undefined && total !== expected) ||
        (file.exportMime && !total)
      )
        invalid();
      if (!file.exportMime) {
        const hash = checksum ? checksum.digest() : sha.copy().digest('hex');
        if (hash !== file.hash) {
          if (reuse) await discard();
          invalid();
        }
      }
      if (!reuse) await handle.sync();
    } finally {
      try {
        stream?.destroy?.();
      } finally {
        await handle?.close();
      }
    }
    active();
    await verify();
    active();
    if (!reuse) {
      // Publish exclusively. A concurrent replacement must never be overwritten.
      if ((await checkedPath(root, file.path)) !== local) invalid();
      const stat = await cacheEntry(scratch);
      if (!stat || !sameFile(created, stat) || stat.size !== BigInt(total))
        invalid();
      active();
      await fs.link(scratch, local);
    } else requireUnchanged(entry, lstatSync(local, { bigint: true }));
    file.size = total;
    return sha.digest('hex');
  } finally {
    if (created) {
      const stat = lstatSync(scratch, { bigint: true, throwIfNoEntry: false });
      if (stat && sameFile(created, stat)) unlinkSync(scratch);
    }
  }
}
// A copied Crux already records its original path. A move with unchanged
// bytes has no new Crux. Remember only these extra associations, using
// digests so the index never contains filenames or remote identifiers.
// An association is an exclusion only while its original is locally held.
async function pathHistory(db, scope, source, provider, items) {
  const owner = key(scope, source, provider);
  const exists = await db.get(
    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='files_dropbox_paths'",
  );
  async function heldAlias(path, identity) {
    if (!exists) return;
    const alias = await db.get(
      `SELECT a.original FROM files_dropbox_paths a
           WHERE a.source=? AND a.token IN (?,?) AND EXISTS (
             SELECT 1 FROM temp.incoming_known k
             WHERE k.object=a.original AND k.held=1
           ) LIMIT 1`,
      [owner, path, identity],
    );
    return alias?.original;
  }
  // Drive permits duplicate names. Resolve collisions before classifying
  // either sibling, even when a replacement sorts before the moved original.
  // Only this bounded page is in memory. Commit aliases with approval as usual.
  const pageHolds = new Map();
  if (provider === 'drive' && items.length) {
    const counts = new Map();
    for (const { pathKey } of items)
      counts.set(pathKey, (counts.get(pathKey) ?? 0) + 1);
    for (const { pathKey, object } of items) {
      if (counts.get(pathKey) < 2 || pageHolds.has(pathKey)) continue;
      const held = await db.get(
        'SELECT object FROM temp.incoming_known WHERE object=? AND held=1 LIMIT 1',
        [object],
      );
      const original =
        held?.object ??
        (await heldAlias(
          digest(owner, 'path', pathKey),
          digest(owner, 'object', object),
        ));
      if (original) pageHolds.set(pathKey, original);
    }
  }
  const links = [];
  return {
    links,
    async classify(file, prior, removed) {
      const { object, pathKey } = file.incoming;
      const path = digest(owner, 'path', pathKey);
      const identity = digest(owner, 'object', object);
      let original = prior.held ? object : removed?.object;
      original ??= pageHolds.get(pathKey) ?? (await heldAlias(path, identity));
      if (original) {
        // If a replacement subsequently moves too, follow its identity back
        // to the same local removal. Restoring that original clears the hold.
        if (original !== object) links.push([identity, original]);
        if (!prior.atPath) links.push([path, original]);
        return 'held';
      }
      if (prior.same && !prior.atPath) {
        // A full relist can repeat a move that we already acknowledged.
        if (
          exists &&
          (await db.get(
            'SELECT 1 FROM files_dropbox_paths WHERE source=? AND token=? AND original=?',
            [owner, path, object],
          ))
        )
          return;
        links.push([path, object]);
        return 'moved';
      }
    },
  };
}
async function finish(
  db,
  scope,
  checkpoint,
  links,
  outcomes,
  receipt,
  checkSession,
) {
  const { source, previous, cursor, blocked } = checkpoint;
  if (outcomes.filter((item) => item.kind === 'defer').length !== blocked)
    invalid();
  await db.commitCloudPage(
    key(scope, source, checkpoint.provider),
    previous,
    cursor,
    links,
    outcomes,
    checkSession,
    receipt,
  );
}
module.exports = {
  ExportLimit,
  DamagedCache,
  digest,
  key,
  current,
  outstanding,
  exportReport,
  download,
  cached,
  pathHistory,
  finish,
};
