const assert = require('node:assert/strict');
// Frozen Dropbox-shaped replies. No transport or account data comes from a
// renderer. The fixture has no upload, update or delete capability.
function dropboxFixture() {
  const sha = (data) =>
    require('node:crypto').createHash('sha256').update(data).digest();
  const content = new Map(),
    reads = [],
    cursors = [];
  function file(id, title, body, rev = 'abcdef12345') {
    const bytes = Buffer.from(body);
    const blocks = [];
    for (let start = 0; start < bytes.length; start += 4194304)
      blocks.push(sha(bytes.subarray(start, start + 4194304)));
    const item = {
      '.tag': 'file',
      id: 'id:' + id,
      path_display: '/' + title,
      name: title.split('/').at(-1),
      size: bytes.length,
      content_hash: sha(Buffer.concat(blocks)).toString('hex'),
      rev,
    };
    content.set(item.id, { bytes, item });
    return item;
  }
  const client = {
    identity: 'dropbox:dbid:synthetic:home:100',
    account: async () => ({
      account_id: 'dbid:synthetic',
      root_info: { home_namespace_id: '100' },
    }),
    async list(query) {
      cursors.push(query.cursor ?? null);
      return client.page;
    },
    async metadata(id) {
      return content.get(id).item;
    },
    async read({ path, rev }) {
      reads.push(path);
      const { bytes, item } = content.get(path);
      assert.equal(rev, item.rev);
      return {
        metadata: item,
        body: (async function* () {
          for (let i = 0; i < bytes.length; i += 131071)
            yield bytes.subarray(i, i + 131071);
        })(),
      };
    },
  };
  function page(cursor, entries, has_more = false) {
    client.page = { cursor, entries, has_more };
  }
  return { file, client, reads, cursors, page };
}
module.exports = { dropboxFixture };
