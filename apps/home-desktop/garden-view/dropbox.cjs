// Port of the personal namespace checks and revision-bound reads in
// migration-engine at 314ee31. The owner supplies a read-only transport.
// No client request, export manifest or folder can supply one.
const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const { constants } = require('node:fs');
const path = require('node:path');
const {
  safeName,
  checkedPath,
  portablePathSet,
} = require('../../../packages/migration-engine/src/files.ts');

/** Dropbox hashes the binary SHA-256 digests of consecutive 4 MiB blocks.
 * Stream chunk boundaries have no bearing on provider block boundaries.
 * https://docs.dropboxapi.com/dropbox-api/docs/technical-reference/content-hash
 */
class DropboxContentHash {
  outer = createHash('sha256');
  block = createHash('sha256');
  used = 0;
  finished = false;

  update(data) {
    if (this.finished) throw new Error('Checksum already finalized.');
    let offset = 0;
    while (offset < data.length) {
      const length = Math.min(
        4 * 1024 * 1024 - this.used,
        data.length - offset,
      );
      this.block.update(data.subarray(offset, offset + length));
      offset += length;
      this.used += length;
      if (this.used === 4 * 1024 * 1024) {
        this.outer.update(this.block.digest());
        this.block = createHash('sha256');
        this.used = 0;
      }
    }
    return this;
  }

  digest() {
    if (this.finished) throw new Error('Checksum already finalized.');
    this.finished = true;
    // Empty files, and exact block multiples, must not acquire an extra block.
    if (this.used) this.outer.update(this.block.digest());
    return this.outer.digest('hex');
  }
}

const digest = (...fields) =>
  createHash('sha256').update(JSON.stringify(fields)).digest('hex');
function invalid() {
  throw Error('Dropbox returned an incomplete or ambiguous change page.');
}
function personalIdentity(a) {
  const id = a?.account_id,
    ns = a?.root_info?.home_namespace_id;
  if (
    typeof id !== 'string' ||
    !/^dbid:[A-Za-z0-9_-]{1,512}$/.test(id) ||
    typeof ns !== 'string' ||
    !/^\d{1,64}$/.test(ns)
  )
    throw Error('Reconnect the original Dropbox account and personal folder.');
  return 'dropbox:' + id + ':home:' + ns;
}
async function account(client) {
  const a = await client.account();
  if (client.identity !== personalIdentity(a))
    throw Error('Reconnect the original Dropbox account and personal folder.');
  return pinnedSource(client);
}
// Only use the identity pinned by the trusted transport. Browsing the local
// report does not trigger another API call or accept a caller's account ID.
function pinnedSource(client) {
  const pinned =
    /^dropbox:(dbid:[A-Za-z0-9_-]{1,512}):home:([0-9]{1,64})$/.exec(
      client.identity,
    );
  if (!pinned || client.closed) invalid();
  return digest('dropbox', pinned[1], pinned[2], 'home', 'original');
}
function key(scope, source) {
  return 'files:dropbox:1:' + digest(scope.homeId, scope.authorId, source);
}
async function current(db, scope, source) {
  const row = await db.get('SELECT value FROM settings WHERE key=?', [
    key(scope, source),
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
async function exportReport(db, scope, client, index) {
  const owner = key(scope, pinnedSource(client));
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
// No path from a provider is used as a local filename until the complete
// page passes the portable path and identity checks.
async function page(client, db, scope) {
  const source = await account(client);
  const previous = await current(db, scope, source);
  const initial = () =>
    client.list({
      path: '',
      recursive: true,
      include_deleted: true,
      limit: 500,
    });
  let data,
    restarted = false;
  try {
    data =
      previous === null
        ? await initial()
        : await client.list({ cursor: previous });
  } catch (error) {
    // Only an explicit reset from the trusted adapter can trigger a relist.
    // Authorization and network failures never fall back to a fresh scan.
    if (previous === null || error?.code !== 'DROPBOX_CURSOR_RESET')
      throw error;
    if ((await account(client)) !== source) invalid();
    restarted = true;
    data = await initial();
  }
  if (
    !Array.isArray(data?.entries) ||
    data.entries.length > 2000 ||
    typeof data.has_more !== 'boolean' ||
    typeof data.cursor !== 'string' ||
    !data.cursor ||
    data.cursor.length > 8192 ||
    (data.cursor === previous && (data.entries.length || data.has_more))
  )
    invalid();
  const portable = portablePathSet('Dropbox');
  const outstandingCount = await outstanding(db, key(scope, source));
  const items = [],
    outcomes = [],
    issues = [],
    blocked = [],
    seen = new Set(),
    live = new Set();
  let bytes = 0,
    removed = 0;
  for (const v of data.entries) {
    const tag = v?.['.tag'];
    if (tag === 'deleted') {
      if (
        typeof v.path_lower !== 'string' ||
        !v.path_lower.startsWith('/') ||
        v.path_lower.length > 2048
      )
        invalid();
      const path = safeName(v.path_lower.slice(1));
      // A delete followed by an addition can be a replacement. The opposite
      // order would publish a file that is already gone. Do not guess.
      if (live.has(path.normalize('NFC').toLowerCase())) invalid();
      issues.push({ kind: 'removed', path });
      if (outstandingCount) outcomes.push({ kind: 'remove', path });
      removed++;
      continue;
    }
    if (
      !['file', 'folder'].includes(tag) ||
      typeof v.id !== 'string' ||
      !/^id:[a-zA-Z0-9_-]{1,512}$/.test(v.id) ||
      seen.has(v.id) ||
      typeof v.path_display !== 'string' ||
      !v.path_display.startsWith('/') ||
      v.path_display.split('/').at(-1) !== v.name
    )
      invalid();
    seen.add(v.id);
    const name = safeName(v.path_display.slice(1));
    portable(name, tag === 'file');
    // A later tombstone for an ancestor also invalidates its live children.
    const segments = name.normalize('NFC').toLowerCase().split('/');
    for (let i = 1; i <= segments.length; i++)
      live.add(segments.slice(0, i).join('/'));
    if (tag === 'folder') continue;
    if (v.is_downloadable === false) {
      blocked.push({ kind: 'export', path: name });
      outcomes.push({
        kind: 'defer',
        object: digest(source, v.id, 'original'),
        path: name,
      });
      continue;
    }
    if (
      (v.is_downloadable !== undefined && v.is_downloadable !== true) ||
      typeof v.rev !== 'string' ||
      !/^[a-fA-F0-9]{9,64}$/.test(v.rev) ||
      typeof v.content_hash !== 'string' ||
      !/^[a-f0-9]{64}$/.test(v.content_hash) ||
      !Number.isSafeInteger(v.size) ||
      v.size < 0 ||
      v.size > 256 * 1024 ** 3 ||
      bytes + v.size > 1024 ** 4
    )
      invalid();
    bytes += v.size;
    items.push({
      path: name,
      size: v.size,
      id: v.id,
      revision: v.rev,
      hash: v.content_hash,
      object: digest(source, v.id, 'original'),
    });
  }
  items.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return {
    items,
    outcomes,
    issues: [...blocked, ...issues],
    checkpoint: {
      outstandingCount,
      blocked: blocked.length,
      source,
      previous,
      cursor: data.cursor,
      removed,
      restarted,
      more: data.has_more,
    },
  };
}
function match(v, f) {
  if (
    v?.id !== f.id ||
    v.rev !== f.revision ||
    v.size !== f.size ||
    v.content_hash !== f.hash ||
    v.is_downloadable === false ||
    v.path_display !== '/' + f.path
  )
    throw Error('A Dropbox file changed. Review the page again.');
}
// Completed originals are the only reusable cache entries. A paused stream
// leaves no reusable prefix and never publishes a partially verified file.
async function cached(root, file) {
  const local = await checkedPath(root, file.path, true);
  const stat = await fs.lstat(local).catch((e) => {
    if (e.code !== 'ENOENT') throw e;
  });
  if (!stat) return false;
  if (!stat.isFile() || stat.nlink !== 1 || stat.size !== file.size) invalid();
  return true;
}
async function download(client, root, file, service, signal) {
  signal?.throwIfAborted();
  match(await client.metadata(file.id), file);
  const local = await checkedPath(root, file.path, true);
  const reuse = await cached(root, file);
  const scratch = path.join(path.dirname(root), 'download.partial');
  const checksum = new DropboxContentHash(),
    sha = createHash('sha256');
  let total = 0,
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
        const result = await client.read(
          { path: file.id, rev: file.revision },
          signal,
        );
        stream = result.body;
        match(result.metadata, file);
      }
      for await (const chunk of stream) {
        signal?.throwIfAborted();
        if (
          !(chunk instanceof Uint8Array) ||
          (total += chunk.length) > file.size
        )
          invalid();
        checksum.update(chunk);
        sha.update(chunk);
        if (!reuse) await handle.writeFile(chunk);
        if (service) await service();
      }
      if (total !== file.size || checksum.digest() !== file.hash) invalid();
      if (!reuse) await handle.sync();
    } finally {
      try {
        stream?.destroy?.();
      } finally {
        await handle?.close();
      }
    }
    signal?.throwIfAborted();
    match(await client.metadata(file.id), file);
    if (!reuse) {
      // Publish exclusively. A concurrent replacement must never be overwritten.
      if ((await checkedPath(root, file.path)) !== local) invalid();
      await fs.link(scratch, local);
    }
    return sha.digest('hex');
  } finally {
    if (!reuse) await fs.rm(scratch, { force: true });
  }
}
// A copied Crux already records its original path. A move with unchanged
// bytes has no new Crux. Remember only these extra associations, using
// digests so the index never contains filenames or remote identifiers.
// An association is an exclusion only while its original is locally held.
async function pathHistory(db, scope, source) {
  const owner = key(scope, source);
  const exists = await db.get(
    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='files_dropbox_paths'",
  );
  const links = [];
  return {
    links,
    async classify(file, prior, removed) {
      const { object, pathKey } = file.incoming;
      const path = digest(owner, 'path', pathKey);
      const identity = digest(owner, 'object', object);
      let original = prior.held ? object : removed?.object;
      if (!original && exists) {
        const alias = await db.get(
          `SELECT a.original FROM files_dropbox_paths a
           WHERE a.source=? AND a.token IN (?,?) AND EXISTS (
             SELECT 1 FROM temp.incoming_known k
             WHERE k.object=a.original AND k.held=1
           ) LIMIT 1`,
          [owner, path, identity],
        );
        original = alias?.original;
      }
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
async function finish(db, scope, checkpoint, links, outcomes) {
  const { source, previous, cursor, blocked } = checkpoint;
  if (outcomes.filter((item) => item.kind === 'defer').length !== blocked)
    invalid();
  await db.commitDropboxPage(
    key(scope, source),
    previous,
    cursor,
    links,
    outcomes,
  );
}
module.exports = {
  personalIdentity,
  exportReport,
  page,
  cached,
  download,
  account,
  pathHistory,
  finish,
};
