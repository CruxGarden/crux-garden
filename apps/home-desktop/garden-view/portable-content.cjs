// Provider identifiers are local lookup keys, never permission tokens. The
// portable API validates the same placement on disk and in session memory.
const { createHash } = require('node:crypto');
const { readPortableContent } = require('./content-graph.cjs');
const { atlasPath } = require('./atlas-address.cjs');
function privateId(key) {
  const bytes = createHash('sha256').update(key).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 15) | 128;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = bytes.toString('hex');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join('-');
}
const garden = (id) => ({
  id,
  kind: 'garden',
  visibility: 'private',
  discoverable: false,
});
function portable(parentId, kind, id, value) {
  const parent = garden(parentId);
  const record = {
    crux: { id, kind, visibility: 'private', discoverable: false },
    dimension: {
      id: privateId('placement:' + parentId + ':' + id),
      sourceId: parentId,
      targetId: id,
      type: 'garden',
      kind: 'private-content',
    },
    address: atlasPath({ gardenId: parentId, cruxId: id }),
    value,
  };
  readPortableContent(parent, record, kind);
  return record;
}
function article(edition, path, title) {
  const id = edition.toLowerCase();
  return portable(id, 'article', privateId('article:' + id + ':' + path), {
    title,
  });
}
module.exports = { privateId, garden, portable, article };
