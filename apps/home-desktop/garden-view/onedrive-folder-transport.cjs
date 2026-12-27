// Personal OneDrive, one fixed top-level folder. Graph grants Files.Read
// across the account. The owner enforces the narrower boundary on every call.
// https://learn.microsoft.com/graph/api/driveitem-list-children
// https://learn.microsoft.com/graph/api/driveitem-get-content
const name = 'Crux Garden';
const download = '@microsoft.graph.downloadUrl';
const unsupported = [
  'shared',
  'remoteItem',
  'package',
  'malware',
  'bundle',
  'pendingOperations',
  'specialFolder',
];
const select = [
  'id',
  'name',
  'parentReference',
  'file',
  'folder',
  'eTag',
  'size',
  'deleted',
  'root',
  ...unsupported,
  download,
].join(',');
const invalid = () => Error('Could not verify the OneDrive folder.');

function check(ok) {
  if (!ok) throw invalid();
}
function object(value) {
  return value && typeof value === 'object' && !Array.isArray(value);
}
function identifier(value) {
  check(typeof value === 'string' && /^[a-zA-Z0-9!_-]{1,256}$/.test(value));
  return value;
}
function facets(item) {
  check(object(item) && item.deleted == null && item.root == null);
  for (const key of ['file', 'folder', ...unsupported])
    check(item[key] == null || object(item[key]));
  return unsupported.find((key) => item[key] != null);
}

// Project individual fields instead of retaining Graph response objects.
// Even list responses can contain short-lived download credentials.
function child(item, driveId, folderId, roots) {
  const other = facets(item);
  const id = identifier(item.id);
  const parent = item.parentReference;
  check(
    id !== folderId && parent?.id === folderId && parent.driveId === driveId,
  );
  if (parent.path !== undefined)
    check(
      roots.some(
        (root) =>
          parent.path === root + '/Crux%20Garden' ||
          parent.path === root + '/Crux Garden',
      ),
    );
  check(
    typeof item.name === 'string' &&
      item.name.length > 0 &&
      item.name.length <= 1024 &&
      !/[\x00-\x1f/\\]/.test(item.name) &&
      item.name !== '.' &&
      item.name !== '..',
  );
  const row = {
    id,
    name: item.name,
    parentReference: { id: folderId, driveId },
  };
  if (other) return { ...row, [other]: {} };
  check(!!item.file !== !!item.folder);
  if (item.folder) return { ...row, folder: {} };
  check(
    typeof item.eTag === 'string' && /^[\x20-\x7e]{1,1024}$/.test(item.eTag),
  );
  check(Number.isSafeInteger(item.size) && item.size >= 0);
  const { hashes, mimeType } = item.file;
  check(hashes == null || object(hashes));
  const file = { hashes: {} };
  const sha1 = hashes?.sha1Hash;
  if (sha1 != null) {
    check(typeof sha1 === 'string' && /^[a-f0-9]{40}$/i.test(sha1));
    file.hashes.sha1Hash = sha1;
  }
  const xor = hashes?.quickXorHash;
  if (xor != null) {
    check(typeof xor === 'string' && /^[a-zA-Z0-9+/]{27}=$/.test(xor));
    file.hashes.quickXorHash = xor;
  }
  if (
    typeof mimeType === 'string' &&
    /^[a-z0-9!#$&^_.+-]{1,127}\/[a-z0-9!#$&^_.+-]{1,127}$/i.test(mimeType)
  )
    file.mimeType = mimeType;
  return { ...row, eTag: item.eTag, size: item.size, file };
}

// Preserve the exact provider cursor. Only one skip token and the original
// page bound may accompany the pinned, unencoded children route.
function continuation(url, path, containsGrant) {
  check(
    typeof url === 'string' && url.length <= 8192 && url.startsWith(path + '?'),
  );
  const query = url.slice(path.length + 1);
  const parts = query.split('&');
  const matched = parts.filter((key) => !/^(?:\$|%24)top=200$/.test(key));
  check(parts.length <= 2 && matched.length === 1);
  const token =
    /^(?:\$|%24)skip[Tt]oken=([a-zA-Z0-9_~+/.!=-]|%[a-fA-F0-9]{2})+$/.test(
      matched[0],
    );
  check(token);
  const decoded = new URLSearchParams(matched[0]).values().next().value;
  check(/^[a-zA-Z0-9_~+/.!=-]+$/.test(decoded) && !containsGrant(decoded));
  return url;
}

function downloadURL(url, containsGrant) {
  // Use the documented personal OneDrive CDN only. No arbitrary subdomains
  // of microsoft.com, Graph redirects, IP literals, credentials or ports.
  check(
    typeof url === 'string' &&
      url.length <= 16384 &&
      /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.files\.1drv\.com\/[!-~]+$/.test(
        url,
      ) &&
      !/[#\\]|%0[ad]|%(?![\da-f]{2})/i.test(url),
  );
  try {
    const target = new URL(url);
    check(
      target.href === url &&
        target.pathname !== '/' &&
        !containsGrant(decodeURIComponent(url)),
    );
    for (const key of target.searchParams.keys())
      check(!/^(?:access_token|refresh_token|authorization)$/i.test(key));
  } catch {
    throw invalid();
  }
  return url;
}

// Never expose an IncomingMessage, its request path or transport errors.
// The importer verifies the digest and size before committing any copy.
async function stream(request, url, metadata, signal, closed) {
  let response;
  const destroy = () => {
    signal.removeEventListener('abort', destroy);
    response?.destroy();
  };
  function active() {
    check(!signal.aborted && !closed());
  }
  try {
    active();
    response = await request(url, {
      method: 'GET',
      headers: { 'Accept-Encoding': 'identity' },
      signal,
    });
    active();
    const { headers, statusCode } = response;
    check(
      statusCode === 200 &&
        (!headers['content-encoding'] ||
          headers['content-encoding'] === 'identity') &&
        headers['content-range'] === undefined &&
        (headers['content-length'] === undefined ||
          headers['content-length'] === String(metadata.size)),
    );
    signal.addEventListener('abort', destroy, { once: true });
    return {
      metadata,
      body: {
        destroy,
        async *[Symbol.asyncIterator]() {
          try {
            active();
            for await (const chunk of response) {
              active();
              yield chunk;
            }
            active();
          } catch {
            throw invalid();
          } finally {
            destroy();
          }
        },
      },
    };
  } catch {
    destroy();
    throw invalid();
  }
}

function folderTransport({
  graph,
  driveId,
  verify,
  get,
  request,
  signal,
  closed,
  containsGrant,
}) {
  const drive = graph + '/drives/' + identifier(driveId);
  const roots = ['/drive/root:', '/drives/' + driveId + '/root:'];
  async function folder(cancel) {
    await verify(cancel);
    const item = await get(drive + '/root:/Crux%20Garden', cancel);
    check(!facets(item) && item.name === name && item.folder && !item.file);
    const parent = item.parentReference;
    check(parent?.driveId === driveId && roots.includes(parent.path));
    check(identifier(parent.id) !== item.id);
    return { id: identifier(item.id), name };
  }
  async function confirm(folderId, cancel) {
    check(identifier(folderId) === (await folder(cancel)).id);
  }
  async function children(folderId, cursor, cancel) {
    const path = drive + '/items/' + identifier(folderId) + '/children';
    const url =
      cursor === null
        ? path + '?$top=200'
        : continuation(cursor, path, containsGrant);
    await confirm(folderId, cancel);
    const data = await get(url, cancel, 8 * 1024 * 1024);
    check(
      Array.isArray(data.value) &&
        data.value.length <= 200 &&
        !Object.hasOwn(data, '@odata.deltaLink'),
    );
    const next = Object.hasOwn(data, '@odata.nextLink')
      ? continuation(data['@odata.nextLink'], path, containsGrant)
      : null;
    check(!next || next !== cursor);
    const items = data.value.map((entry) =>
      child(entry, driveId, folderId, roots),
    );
    check(new Set(items.map((item) => item.id)).size === items.length);
    return { items, next };
  }
  async function lookup(folderId, id, cancel, bytes) {
    check(identifier(id) !== folderId);
    await confirm(folderId, cancel);
    const url = drive + '/items/' + id + (bytes ? '?$select=' + select : '');
    const data = await get(url, cancel);
    const metadata = child(data, driveId, folderId, roots);
    check(metadata.id === id && metadata.file);
    return { metadata, url: data[download] };
  }
  async function metadata(folderId, id, cancel) {
    return (await lookup(folderId, id, cancel, false)).metadata;
  }
  async function read(folderId, id, etag, cancel) {
    const { metadata, url } = await lookup(folderId, id, cancel, true);
    check(metadata.eTag === etag && metadata.file.hashes.sha1Hash);
    const stops = [signal, AbortSignal.timeout(3600000)];
    if (cancel) stops.push(cancel);
    return stream(
      request,
      downloadURL(url, containsGrant),
      metadata,
      AbortSignal.any(stops),
      closed,
    );
  }
  return { folder, children, metadata, read };
}
module.exports = { folderTransport };
