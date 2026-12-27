// Owner-only, read-only Graph metadata trial. Delta enumerates the entire
// drive. Do not connect it to a folder-only approval. No content requests,
// persisted cursor, inference or local changes.
// https://learn.microsoft.com/graph/api/driveitem-delta
const invalid = () => Error('Could not verify the OneDrive change page.');

function id(value) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9!_-]{1,256}$/.test(value))
    throw invalid();
  return value;
}

// Keep metadata private and drop provider URLs, including preauthorized
// download URLs. A tombstone need not include a name, version or parent.
function item(entry, driveId) {
  const itemId = id(entry?.id);
  for (const facet of [
    'file',
    'folder',
    'root',
    'package',
    'deleted',
    'remoteItem',
  ]) {
    const value = entry[facet];
    if (value != null && (typeof value !== 'object' || Array.isArray(value)))
      throw invalid();
  }
  if (
    entry.parentReference?.driveId !== undefined &&
    entry.parentReference.driveId !== driveId
  )
    throw invalid();
  if (entry.deleted) return { id: itemId, kind: 'removed' };
  if (entry.remoteItem || entry.package)
    return { id: itemId, kind: 'unsupported' };
  if (entry.root) return { id: itemId, kind: 'root' };
  if (
    typeof entry.name !== 'string' ||
    !entry.name ||
    entry.name.length > 1024 ||
    /[\x00-\x1f/\\]/.test(entry.name) ||
    ['.', '..'].includes(entry.name) ||
    !!entry.file === !!entry.folder
  )
    throw invalid();
  const info = {
    id: itemId,
    parentId: id(entry.parentReference?.id),
    name: entry.name,
  };
  if (entry.folder) return { ...info, kind: 'folder' };
  if (
    !Number.isSafeInteger(entry.size) ||
    entry.size < 0 ||
    typeof entry.eTag !== 'string' ||
    !entry.eTag ||
    entry.eTag.length > 1024
  )
    throw invalid();
  return { ...info, kind: 'file', size: entry.size, version: entry.eTag };
}

// Never accept a URL from a caller. Preserve the opaque token spelling,
// but require a Graph v1 personal drive delta route and one token only.
function deltaReader(graph, driveId, verify, get) {
  const drive = graph + '/drives/' + id(driveId);
  const roots = [
    drive + '/root/delta',
    graph + '/me/drive/root/delta',
    graph + '/me/drive/delta',
  ];
  function continuation(url) {
    if (typeof url !== 'string' || url.length > 16384) throw invalid();
    const prefix = roots.find((root) => url.startsWith(root));
    if (
      !prefix ||
      // Path tokens cannot contain separators, even when percent encoded.
      /%(?:2f|5c|25)|%(?![0-9a-f]{2})/i.test(url.split('?')[0]) ||
      !/^(?:\?(?:token|\$skiptoken|\$deltatoken)=[A-Za-z0-9_.~+/%=-]+|\??\(token=('?)[A-Za-z0-9_.~+%=-]+\1\))$/.test(
        url.slice(prefix.length),
      )
    )
      throw invalid();
    return url;
  }
  async function page(url, signal) {
    await verify(signal);
    const data = await get(url, signal, 8 * 1024 * 1024);
    const more = Object.hasOwn(data, '@odata.nextLink');
    if (
      more === Object.hasOwn(data, '@odata.deltaLink') ||
      !Array.isArray(data.value) ||
      data.value.length > 1000
    )
      throw invalid();
    const link = continuation(
      data[more ? '@odata.nextLink' : '@odata.deltaLink'],
    );
    if (more && link === url) throw invalid();
    // Preserve order and repeated IDs. A future review must use the last
    // occurrence across ALL pages before deciding which copies to propose.
    return {
      items: data.value.map((entry) => item(entry, driveId)),
      more,
      next: (cancel) => page(link, cancel),
    };
  }
  return (signal) => page(roots[0], signal);
}
module.exports = { deltaReader };
