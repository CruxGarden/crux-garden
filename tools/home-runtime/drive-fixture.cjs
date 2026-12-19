// Isolated My Drive responses. No credentials, network or write operations.
const { createHash } = require('node:crypto');
function driveFixture() {
  const records = new Map(),
    payloads = new Map(),
    requests = [],
    reads = [],
    pages = [];
  const folderType = 'application/vnd.google-apps.folder';
  const root = { id: 'home_root', mimeType: folderType };
  function file(id, name, body, kind = '', parent = root.id, version = '1') {
    const bytes = Buffer.from(body);
    const item = {
      id,
      name,
      mimeType: kind ? 'application/vnd.google-apps.' + kind : 'text/plain',
      version,
      parents: [parent],
      ownedByMe: true,
      capabilities: { canDownload: true },
      ...(!kind
        ? {
            size: String(bytes.length),
            sha256Checksum: createHash('sha256').update(bytes).digest('hex'),
          }
        : {}),
    };
    records.set(id, item);
    payloads.set(id, bytes);
    return item;
  }
  const client = {
    identity: 'drive:owner:home_root',
    async json(path, query) {
      requests.push([path, query]);
      if (path === '/about') return { user: { permissionId: 'owner' } };
      if (path === '/files/root') return root;
      if (path === '/changes/startPageToken')
        return { startPageToken: 'baseline' };
      if (path.startsWith('/files/')) return records.get(path.slice(7));
      if (!['/changes', '/files'].includes(path) || !pages.length)
        throw Error('Unexpected listing');
      const item = pages.shift();
      if (item instanceof Error) throw item;
      return item;
    },
    async read(path, query) {
      reads.push([path, query]);
      const item = records.get(path.split('/')[2]);
      const data = payloads.get(item.id);
      return {
        body: [data],
        size: data.length,
        mimeType: query.mimeType ?? item.mimeType,
      };
    },
  };
  const delta = (...files) => ({
    changes: files.map((file) => ({ fileId: file.id, file })),
    newStartPageToken: 'next',
  });
  return { client, requests, reads, pages, file, delta, records, payloads };
}
module.exports = { driveFixture };
