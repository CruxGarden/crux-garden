// Manual snapshots of the direct children of one personal folder. The
// transport pins the account, resolves the folder and owns all Graph URLs.
// No delta feed, polling, recursion or content requests during review.
const { createHash, randomUUID } = require('node:crypto');
const {
  portablePathSet,
} = require('../../../packages/migration-engine/src/files.ts');
const history = require('./cloud-page.cjs');
const { digest } = history;
const provider = 'onedrive';

function check(ok) {
  if (!ok)
    throw Error('Could not verify the OneDrive folder. Review it again.');
}

function identifier(value) {
  check(typeof value === 'string' && /^[a-zA-Z0-9!_-]{1,256}$/.test(value));
  return value;
}

function pinned(client, folderId) {
  check(client && !client.closed && typeof client.identity === 'string');
  const parts = client.identity.split(':');
  check(parts.length === 3 && parts[0] === provider);
  const user = identifier(parts[1]);
  const driveId = identifier(parts[2]);
  return {
    driveId,
    folderId: identifier(folderId),
    source: digest(provider, user, driveId, folderId, 'original'),
  };
}

async function folder(client) {
  check(client && !client.closed);
  const identity = client.identity;
  const current = await client.folder();
  check(client.identity === identity && current?.name === 'Crux Garden');
  return pinned(client, current.id);
}

async function account(client) {
  return (await folder(client)).source;
}

function continuation(value, { driveId, folderId }) {
  // The transport verifies the exact query before use. Do not forward a
  // foreign or cross-folder cursor from a restored checkpoint even to it.
  check(
    typeof value === 'string' &&
      /^[!-~]{1,8192}$/.test(value) &&
      value.startsWith(
        'https://graph.microsoft.com/v1.0/drives/' +
          driveId +
          '/items/' +
          folderId +
          '/children?',
      ),
  );
  return value;
}

function child(entry, context) {
  const id = identifier(entry?.id);
  check(
    id !== context.folderId &&
      entry.parentReference?.id === context.folderId &&
      entry.parentReference.driveId === context.driveId &&
      typeof entry.name === 'string' &&
      !entry.name.includes('/') &&
      !entry.root &&
      !entry.deleted &&
      !(entry.file && entry.folder),
  );
  return id;
}

function deferred(entry) {
  return (
    entry.remoteItem ||
    entry.shared ||
    entry.package ||
    entry.malware ||
    !entry.file ||
    entry.file.hashes?.sha1Hash == null
  );
}

// Personal OneDrive may supply only quickXorHash. Never use it to verify
// bytes or to infer that a previously copied version is still current.
function original(entry, context) {
  const id = child(entry, context);
  check(!deferred(entry));
  const hash = entry.file.hashes.sha1Hash;
  check(
    typeof hash === 'string' &&
      /^[a-fA-F0-9]{40}$/.test(hash) &&
      typeof entry.eTag === 'string' &&
      /^[ -~]{1,1024}$/.test(entry.eTag) &&
      Number.isSafeInteger(entry.size) &&
      entry.size >= 0 &&
      entry.size <= 256 * 1024 ** 3,
  );
  const normalized = hash.toLowerCase();
  return {
    id,
    folderId: context.folderId,
    object: digest(context.source, id, 'original'),
    path: entry.name,
    revision: entry.eTag,
    size: entry.size,
    hash: normalized,
    versionKey: digest('sha1', normalized, entry.size),
  };
}

async function page(client, db, scope) {
  const context = await folder(client);
  const { source, folderId } = context;
  const previous = await history.current(db, scope, source, provider);
  const first = previous === null || /^start:[0-9a-f-]{36}$/.test(previous);
  const cursor = first ? null : continuation(previous, context);
  let result,
    restarted = false;
  try {
    result = await client.children(folderId, cursor);
  } catch (error) {
    if (!cursor || error?.code !== 'ONEDRIVE_CURSOR_REJECTED') throw error;
    check((await account(client)) === source);
    restarted = true;
    result = await client.children(folderId, null);
  }
  check(Array.isArray(result?.items) && result.items.length <= 200);
  const more = result.next !== null;
  // A fresh end marker restarts the next review. Reusing a constant cursor
  // would make commitCloudPage treat a new single-page scan as crash replay.
  const next = more
    ? continuation(result.next, context)
    : 'start:' + randomUUID();
  check(next !== previous);
  const items = [],
    issues = [],
    outcomes = [],
    seen = new Set();
  const portable = portablePathSet('OneDrive');
  let bytes = 0;
  for (const entry of result.items) {
    const id = child(entry, context);
    check(!seen.has(id));
    seen.add(id);
    portable(entry.name, !entry.folder);
    if (entry.folder) continue;
    if (deferred(entry)) {
      const object = digest(source, id, 'original');
      issues.push({ kind: 'export', path: entry.name });
      outcomes.push({ kind: 'defer', object, path: entry.name });
      continue;
    }
    const file = original(entry, context);
    bytes += file.size;
    check(bytes <= 1024 ** 4);
    items.push(file);
  }
  items.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const outstandingCount = await history.outstanding(
    db,
    history.key(scope, source, provider),
  );
  check(pinned(client, folderId).source === source);
  return {
    items,
    issues,
    outcomes,
    checkpoint: {
      provider,
      source,
      previous,
      cursor: next,
      more,
      restarted,
      removed: 0,
      outstandingCount,
      blocked: issues.length,
    },
  };
}

async function download(client, root, file, service, signal, guard) {
  const { folderId, id } = file;
  const context = pinned(client, folderId);
  check(
    !file.exportMime &&
      digest(context.source, identifier(id), 'original') === file.object,
  );
  function match(metadata) {
    const actual = original(metadata, pinned(client, folderId));
    check(
      actual.object === file.object &&
        actual.path === file.path &&
        actual.revision === file.revision &&
        actual.size === file.size &&
        actual.hash === file.hash &&
        actual.versionKey === file.versionKey,
    );
  }
  // The transport rechecks the current account and folder on every request.
  // Also check cached files before reuse. The shared transfer computes a
  // separate local SHA-256 and publishes only after the post-read check.
  const checksum = createHash('sha1');
  return history.download(root, file, service, signal, {
    guard,
    verify: async () => match(await client.metadata(folderId, id, signal)),
    read: () => client.read(folderId, id, file.revision, signal),
    checkResponse: (result) => match(result.metadata),
    checksum: {
      update: (chunk) => checksum.update(chunk),
      digest: () => checksum.digest('hex'),
    },
  });
}

async function exportReport(db, scope, client, index) {
  const { source, folderId } = await folder(client);
  const report = await history.exportReport(
    db,
    history.key(scope, source, provider),
    index,
  );
  check(pinned(client, folderId).source === source);
  return report;
}

module.exports = { page, account, download, exportReport };
