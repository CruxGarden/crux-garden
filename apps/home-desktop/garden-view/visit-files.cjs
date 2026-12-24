// Only the personal loopback browser can ask for these local choices.
// Never take a source path, destination or channel from this request.
const limit = 16 * 1024 * 1024;
async function visitFile(owner, input) {
  if (Array.isArray(input)) return [400];
  if (input.op === 'read') {
    const { id, revision, name, size } = input;
    if (
      Object.keys(input).length !== 5 ||
      typeof id !== 'string' ||
      !id ||
      id.length > 128 ||
      typeof revision !== 'string' ||
      !revision ||
      revision.length > 128 ||
      typeof name !== 'string' ||
      !name ||
      Buffer.byteLength(name) > 255 ||
      !Number.isSafeInteger(size) ||
      size < 0 ||
      size > limit
    )
      return [400];
    const bytes = await owner.visitOriginal(id, revision, name, size);
    return bytes && owner.currentRevision() === revision
      ? [200, bytes, 'application/octet-stream']
      : [409];
  }
  const { folder, start, query } = input;
  if (
    input.op !== 'list' ||
    Object.keys(input).length !== 4 ||
    typeof folder !== 'string' ||
    folder.length > 128 ||
    typeof query !== 'string' ||
    query.length > 256 ||
    !Number.isSafeInteger(start) ||
    start < 0
  )
    return [400];
  const { rows, focus, shelf, revision, progress } = await owner.request({
    op: 'read',
    browser: true,
    windowed: true,
    revision: owner.currentRevision(),
    shelf: { id: folder || undefined, start, query, project: true },
  });
  if (progress) return [202];
  if (!shelf || shelf.unavailable || (folder && focus !== folder)) return [409];
  const byId = new Map(rows.map((row) => [row.id, row]));
  const current = byId.get(focus);
  if (!current?.garden || current.trashed) return [409];
  const items = [];
  for (const id of shelf.ids) {
    const row = byId.get(id);
    if (!row || row.trashed || (!row.garden && row.file !== 'original'))
      continue;
    const parents = [];
    for (let parent = rows[row.parent]; parent; parent = rows[parent.parent])
      parents.unshift(parent.title);
    items.push({
      id,
      name: row.title,
      folder: row.garden,
      size: row.garden ? undefined : row.size,
      path: parents.join(' › '),
    });
  }
  return [
    200,
    JSON.stringify({
      items,
      revision,
      folder: focus,
      title: current.title,
      parent: rows[current.parent]?.id,
      start: shelf.start,
      total: shelf.total,
      limit: shelf.limit,
      notice: shelf.notice,
    }),
    'application/json',
  ];
}

module.exports = { visitFile };
