// My Drive reader ported from migration-engine at 314ee31. Only the Home
// owner supplies the credential-bearing transport. No caller-provided URLs.
const history = require('./cloud-page.cjs');
const { digest } = history;
const {
  safeName,
  portablePathSet,
} = require('../../../packages/migration-engine/src/files.ts');
const native = 'application/vnd.google-apps.';
const folder = native + 'folder';
const office = 'application/vnd.openxmlformats-officedocument.';
const formats = new Map([
  [native + 'document', ['docx', office + 'wordprocessingml.document']],
  [native + 'spreadsheet', ['xlsx', office + 'spreadsheetml.sheet']],
  [native + 'presentation', ['pptx', office + 'presentationml.presentation']],
  [native + 'drawing', ['svg', 'image/svg+xml']],
]);
const fields =
  'id,name,parents,ownedByMe,trashed,mimeType,version,size,sha256Checksum,capabilities(canDownload)';
const maxExport = 10000000;
function check(value) {
  if (!value) throw Error('Incomplete or ambiguous Google Drive response.');
}
function identifier(v) {
  check(typeof v === 'string' && /^[a-zA-Z0-9_-]{1,256}$/.test(v));
  return v;
}
function token(v) {
  check(
    typeof v === 'string' && v.length && v.length <= 2048 && !/[^!-~]/.test(v),
  );
  return v;
}
function pinned(client) {
  const parts = client.identity.split(':');
  check(!client.closed && parts.length === 3 && parts[0] === 'drive');
  const root = identifier(parts[2]);
  return { root, source: digest('drive', identifier(parts[1]), root) };
}
function personalIdentity(about, info) {
  check(info?.mimeType === folder);
  return (
    'drive:' + identifier(about?.user?.permissionId) + ':' + identifier(info.id)
  );
}
async function account(client) {
  const about = await client.json('/about', { fields: 'user(permissionId)' });
  const info = await client.json('/files/root', { fields: 'id,mimeType' });
  check(client.identity === personalIdentity(about, info));
  return pinned(client).source;
}
function segment(v, extension = '') {
  check(
    typeof v.name === 'string' && v.name.length > 0 && v.name.length <= 1024,
  );
  const value =
    v.name
      .normalize('NFC')
      .replace(/[<>:"/\\|?*\x00-\x1f\x7f]/g, '_')
      .replace(/^\.+|[. ]+$/g, '') || 'file';
  // Always disambiguate, including duplicates on different pages. Preserve
  // ordinary extensions so imported files still open with the right viewer.
  const ext =
    extension ||
    (v.mimeType === folder
      ? ''
      : (value.match(/\.[a-zA-Z0-9]{1,12}$/)?.[0] ?? ''));
  let base = Array.from(!extension && ext ? value.slice(0, -ext.length) : value)
    .slice(0, 50)
    .join('');
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])([.]|$)/i.test(base))
    base = '_' + base;
  return base + ' [' + digest(v.id).slice(0, 12) + ']' + ext;
}
function metadata(client, id) {
  return client.json('/files/' + identifier(id), { fields });
}
function locator(client, root) {
  const ancestors = new Map();
  return async (v, extension) => {
    const path = [segment(v, extension)],
      seen = new Set([v.id]);
    while (true) {
      check(Array.isArray(v.parents) && v.parents.length === 1);
      const id = identifier(v.parents[0]);
      if (id === root) break;
      check(!seen.has(id) && seen.size < 32);
      seen.add(id);
      if (!ancestors.has(id)) {
        check(ancestors.size < 2000);
        const parent = await metadata(client, id);
        check(
          parent?.id === id && parent.mimeType === folder && !parent.trashed,
        );
        ancestors.set(id, parent);
      }
      v = ancestors.get(id);
      path.unshift(segment(v));
    }
    return safeName(path.join('/'));
  };
}
// Capture the change baseline BEFORE listing, carry it across every
// listing page, then replay changes since that point.
async function listing(client, previous) {
  const start = async () => ({
    baseline: token(
      (await client.json('/changes/startPageToken', {})).startPageToken,
    ),
  });
  let state = previous === null ? await start() : JSON.parse(previous),
    restarted = false;
  const files = () =>
    client.json('/files', {
      q: "trashed = false and 'me' in owners",
      spaces: 'drive',
      corpora: 'user',
      pageSize: '500',
      fields: 'nextPageToken,incompleteSearch,files(' + fields + ')',
      ...(state.list ? { pageToken: token(state.list) } : {}),
    });
  let data;
  try {
    data = state.changes
      ? await client.json('/changes', {
          pageToken: token(state.changes),
          pageSize: '500',
          spaces: 'drive',
          restrictToMyDrive: 'true',
          includeRemoved: 'true',
          fields:
            'nextPageToken,newStartPageToken,changes(fileId,removed,file(' +
            fields +
            '))',
        })
      : await files();
  } catch (e) {
    // Only a rejected listing token can restart discovery. Access failures
    // and unexpected change stream errors must not advance the checkpoint.
    if (!state.list || e.code !== 'DRIVE_LIST_TOKEN_REJECTED') throw e;
    state = await start();
    restarted = true;
    data = await files();
  }
  const more = data.nextPageToken !== undefined;
  const next = more ? token(data.nextPageToken) : null;
  let entries, cursor;
  if (state.changes) {
    check(
      Array.isArray(data.changes) &&
        data.changes.length <= 500 &&
        more === (data.newStartPageToken === undefined),
    );
    cursor = { changes: next ?? token(data.newStartPageToken) };
    entries = data.changes.map((c) => {
      const id = identifier(c.fileId);
      check(c.removed === undefined || typeof c.removed === 'boolean');
      if (c.removed) return { id, removed: true };
      check(c.file?.id === id);
      return c.file;
    });
  } else {
    check(
      Array.isArray(data.files) &&
        data.files.length <= 500 &&
        !data.incompleteSearch,
    );
    entries = data.files;
    cursor = more
      ? { baseline: token(state.baseline), list: next }
      : { changes: token(state.baseline) };
  }
  const serialized = JSON.stringify(cursor);
  check(serialized !== previous || (!entries.length && !more));
  return { entries, cursor: serialized, more, restarted };
}
async function page(client, db, scope) {
  const source = await account(client);
  const previous = await history.current(db, scope, source, 'drive');
  const { entries, cursor, more, restarted } = await listing(client, previous);
  const outstandingCount = await history.outstanding(
    db,
    history.key(scope, source, 'drive'),
  );
  const root = pinned(client).root;
  const locate = locator(client, root),
    portable = portablePathSet('Google Drive');
  const items = [],
    issues = [],
    outcomes = [],
    deferred = [],
    seen = new Set();
  let removed = 0;
  for (const v of entries) {
    const id = identifier(v.id);
    check(!seen.has(id));
    seen.add(id);
    const object = digest(source, id);
    check(v.trashed === undefined || typeof v.trashed === 'boolean');
    if (v.removed || v.trashed || v.ownedByMe === false) {
      removed++;
      issues.push({
        kind: 'removed',
        path: 'Drive item [' + digest(id).slice(0, 12) + ']',
      });
      if (outstandingCount) outcomes.push({ kind: 'gone', object });
      continue;
    }
    check(
      v.ownedByMe === true &&
        typeof v.mimeType === 'string' &&
        v.mimeType.length > 0 &&
        v.mimeType.length <= 256,
    );
    if (v.mimeType === folder) continue;
    check(id !== root);
    const format = formats.get(v.mimeType);
    const restricted =
      v.capabilities?.canDownload !== true ||
      (!format &&
        (v.mimeType.startsWith(native) ||
          !/^[a-f0-9]{64}$/.test(v.sha256Checksum)));
    const path = await locate(v, format && !restricted ? '.' + format[0] : '');
    portable(path, true);
    if (restricted) {
      deferred.push({
        kind:
          v.mimeType === native + 'shortcut'
            ? 'shortcut'
            : v.capabilities?.canDownload !== true
              ? 'restricted'
              : 'export',
        path,
      });
      outcomes.push({ kind: 'defer', object, path });
      continue;
    }
    check(typeof v.version === 'string' && /^\d{1,20}$/.test(v.version));
    if (!format) check(typeof v.size === 'string' && /^\d{1,15}$/.test(v.size));
    const size = format ? maxExport : Number(v.size);
    check(Number.isSafeInteger(size) && size <= 256 * 1024 ** 3);
    items.push({
      id,
      object,
      path,
      revision: v.version,
      size,
      mime: v.mimeType,
      ...(format
        ? {
            exportMime: format[1],
            format: format[0].toUpperCase(),
            versionKey: digest(v.version, format[1]),
          }
        : {
            hash: v.sha256Checksum,
            versionKey: digest('original', v.sha256Checksum),
          }),
      // Duplicate names may share a removal. Favor preserving local Trash.
      pathKey: path
        .replace(/ \[[a-f0-9]{12}\](?=\/|(?:\.[a-zA-Z0-9]{1,12})?$)/g, '')
        .normalize('NFC')
        .toLowerCase(),
    });
  }
  items.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return {
    items,
    issues: [...deferred, ...issues],
    outcomes,
    checkpoint: {
      provider: 'drive',
      previous,
      cursor,
      source,
      more,
      restarted,
      removed,
      outstandingCount,
      blocked: deferred.length,
      formats: [],
    },
  };
}
async function download(client, root, file, service, signal, guard) {
  const verify = async () => {
    const meta = await metadata(client, file.id);
    check(
      meta?.id === file.id &&
        meta.version === file.revision &&
        meta.mimeType === file.mime &&
        !meta.trashed &&
        meta.ownedByMe === true &&
        meta.capabilities?.canDownload === true,
    );
    const format = formats.get(meta.mimeType);
    if (format) check(file.exportMime === format[1]);
    else
      check(
        !file.exportMime &&
          meta.size === String(file.size) &&
          meta.sha256Checksum === file.hash,
      );
    check(
      (await locator(client, pinned(client).root)(
        meta,
        format ? '.' + format[0] : '',
      )) === file.path,
    );
  };
  try {
    return await history.download(root, file, service, signal, {
      guard,
      verify,
      read: () =>
        client.read(
          '/files/' + identifier(file.id) + (file.exportMime ? '/export' : ''),
          file.exportMime ? { mimeType: file.exportMime } : { alt: 'media' },
          signal,
        ),
      checkResponse(result) {
        if (file.exportMime) check(result.mimeType === file.exportMime);
        if (result.size !== undefined) {
          check(Number.isSafeInteger(result.size) && result.size >= 0);
          if (file.exportMime && result.size > file.size)
            throw new history.ExportLimit();
          if (!file.exportMime) check(result.size === file.size);
        }
      },
    });
  } catch (error) {
    if (!file.exportMime || !(error instanceof history.ExportLimit))
      throw error;
    signal?.throwIfAborted();
    // Do not classify an edited, restricted or moved item as oversized.
    await verify();
    return null;
  }
}
async function changed(client, cursor, signal) {
  const { changes } = JSON.parse(cursor);
  const result = await client.json(
    '/changes',
    {
      pageToken: token(changes),
      pageSize: '1',
      spaces: 'drive',
      restrictToMyDrive: 'true',
      includeRemoved: 'true',
      fields: 'nextPageToken,newStartPageToken,changes(fileId)',
    },
    signal,
  );
  check(Array.isArray(result.changes) && result.changes.length <= 1);
  const more = result.nextPageToken !== undefined;
  check(more === (result.newStartPageToken === undefined));
  token(more ? result.nextPageToken : result.newStartPageToken);
  return more || result.changes.length > 0;
}
module.exports = {
  changed,
  personalIdentity,
  page,
  account,
  download,
  exportReport: (db, scope, client, index) =>
    history.exportReport(
      db,
      history.key(scope, pinned(client).source, 'drive'),
      index,
    ),
};
