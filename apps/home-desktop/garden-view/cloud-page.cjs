// Both readers use the same owner transaction and bounded, no-follow
// transfer path. Preserve the original table names for existing profiles.
const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const { constants } = require('node:fs');
const path = require('node:path');
const {
  checkedPath,
} = require('../../../packages/migration-engine/src/files.ts');

const digest = (...fields) =>
  createHash('sha256').update(JSON.stringify(fields)).digest('hex');
class ExportLimit extends Error {}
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
async function cached(root, file) {
  const local = await checkedPath(root, file.path, true);
  const stat = await fs.lstat(local).catch((e) => {
    if (e.code !== 'ENOENT') throw e;
  });
  if (!stat) return false;
  // A generated export has no provider checksum. Never reuse its bytes
  // until the entire approved batch has a verified inventory.
  if (file.exportMime) {
    if (!stat.isFile() || stat.nlink !== 1) invalid();
    await fs.unlink(local);
    return false;
  }
  if (!stat.isFile() || stat.nlink !== 1 || stat.size !== file.size) invalid();
  return true;
}
async function download(
  root,
  file,
  service,
  signal,
  { verify, read, checkResponse, checksum },
) {
  signal?.throwIfAborted();
  await verify();
  const local = await checkedPath(root, file.path, true);
  const reuse = await cached(root, file);
  const scratch = path.join(path.dirname(root), 'download.partial');
  const sha = createHash('sha256');
  let expected = file.size,
    total = 0,
    stream,
    handle;
  try {
    try {
      if (reuse) {
        handle = await fs.open(
          local,
          constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
        );
        const stat = await handle.stat();
        if (!stat.isFile() || stat.nlink !== 1 || stat.size !== file.size)
          invalid();
        stream = handle.createReadStream({ autoClose: false });
      } else {
        handle = await fs.open(scratch, 'wx', 0o600);
        signal?.throwIfAborted();
        const result = await read();
        stream = result.body;
        checkResponse(result);
        if (file.exportMime) expected = result.size;
      }
      for await (const chunk of stream) {
        signal?.throwIfAborted();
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
        if (service) await service();
      }
      if (
        (expected !== undefined && total !== expected) ||
        (file.exportMime && !total)
      )
        invalid();
      if (checksum && checksum.digest() !== file.hash) invalid();
      if (
        !checksum &&
        !file.exportMime &&
        sha.copy().digest('hex') !== file.hash
      )
        invalid();
      if (!reuse) await handle.sync();
    } finally {
      try {
        stream?.destroy?.();
      } finally {
        await handle?.close();
      }
    }
    signal?.throwIfAborted();
    await verify();
    if (!reuse) {
      // Publish exclusively. A concurrent replacement must never be overwritten.
      if ((await checkedPath(root, file.path)) !== local) invalid();
      await fs.link(scratch, local);
    }
    file.size = total;
    return sha.digest('hex');
  } finally {
    if (!reuse) await fs.rm(scratch, { force: true });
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
async function finish(db, scope, checkpoint, links, outcomes, receipt) {
  const { source, previous, cursor, blocked } = checkpoint;
  if (outcomes.filter((item) => item.kind === 'defer').length !== blocked)
    invalid();
  await db.commitCloudPage(
    key(scope, source, checkpoint.provider),
    previous,
    cursor,
    links,
    outcomes,
    receipt,
  );
}
module.exports = {
  ExportLimit,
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
