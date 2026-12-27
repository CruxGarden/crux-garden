// Port of the personal namespace checks and revision-bound reads in
// migration-engine at 314ee31. The owner supplies a read-only transport.
// No client request, export manifest or folder can supply one.
const { createHash } = require('node:crypto');
const {
  safeName,
  portablePathSet,
} = require('../../../packages/migration-engine/src/files.ts');
const {
  digest,
  key,
  current,
  outstanding,
  exportReport,
  download,
} = require('./cloud-page.cjs');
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

async function changed(client, cursor, signal) {
  const result = await client.list({ cursor }, signal);
  if (
    !Array.isArray(result.entries) ||
    result.entries.length > 2000 ||
    typeof result.has_more !== 'boolean' ||
    typeof result.cursor !== 'string' ||
    !result.cursor ||
    result.cursor.length > 8192
  )
    invalid();
  return result.has_more || result.entries.length > 0;
}
module.exports = {
  changed,
  personalIdentity,
  page,
  account,
  exportReport: (db, scope, client, index) =>
    exportReport(db, key(scope, pinnedSource(client)), index),
  download: (client, root, file, service, signal, guard) =>
    download(root, file, service, signal, {
      guard,
      verify: async () => match(await client.metadata(file.id), file),
      read: async () =>
        client.read({ path: file.id, rev: file.revision }, signal),
      checkResponse: (result) => match(result.metadata, file),
      checksum: new DropboxContentHash(),
    }),
};
