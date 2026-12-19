// Port of the personal namespace checks and revision-bound reads in
// migration-engine at 314ee31. The owner supplies a read-only transport.
// No client request, export manifest or folder can supply one.
const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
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
async function account(client) {
  const a = await client.account();
  const id = a?.account_id,
    ns = a?.root_info?.home_namespace_id;
  if (
    typeof id !== 'string' ||
    !/^dbid:[A-Za-z0-9_-]{1,512}$/.test(id) ||
    typeof ns !== 'string' ||
    !/^\d{1,64}$/.test(ns) ||
    client.identity !== 'dropbox:' + id + ':home:' + ns
  )
    throw Error('Reconnect the original Dropbox account and personal folder.');
  return digest('dropbox', id, ns, 'home', 'original');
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
// No path from a provider is used as a local filename until the complete
// page passes the portable path and identity checks.
async function page(client, db, scope) {
  const source = await account(client);
  const previous = await current(db, scope, source);
  const data = await client.list(
    previous === null
      ? { path: '', recursive: true, include_deleted: true, limit: 500 }
      : { cursor: previous },
  );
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
  const items = [],
    seen = new Set();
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
    if (tag === 'folder') continue;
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
    checkpoint: {
      source,
      previous,
      cursor: data.cursor,
      removed,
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
// Verify the provider digest independently from the SHA-256 that the
// ordinary Files transfer will verify again in the local store.
async function download(client, root, file, service) {
  match(await client.metadata(file.id), file);
  const local = await checkedPath(root, file.path, true);
  const handle = await fs.open(local, 'wx', 0o600);
  const checksum = new DropboxContentHash(),
    sha = createHash('sha256');
  let total = 0,
    stream;
  try {
    const result = await client.read({ path: file.id, rev: file.revision });
    stream = result.body;
    match(result.metadata, file);
    for await (const chunk of stream) {
      if (!(chunk instanceof Uint8Array) || (total += chunk.length) > file.size)
        invalid();
      checksum.update(chunk);
      sha.update(chunk);
      await handle.writeFile(chunk);
      if (service) await service();
    }
    if (total !== file.size || checksum.digest() !== file.hash)
      throw Error('Dropbox checksum or size mismatch.');
    await handle.sync();
  } finally {
    try {
      stream?.destroy?.();
    } finally {
      await handle.close();
    }
  }
  match(await client.metadata(file.id), file);
  return sha.digest('hex');
}
// The serialized Home writer reaches here after read-back of the entire
// page. A crash between this commit and clearing files:migrate:1 is safe.
async function finish(db, scope, checkpoint) {
  const { source, previous, cursor } = checkpoint;
  const last = await current(db, scope, source);
  if (last === cursor) return;
  if (last !== previous)
    throw Error('Another Dropbox check completed. Review the page again.');
  await db.putSetting(key(scope, source), cursor);
}
module.exports = { page, download, account, finish };
