// Only the personal loopback browser can ask for these local choices.
// Never take a source path, destination or channel from this request.
const { createHash, randomUUID } = require('node:crypto');
const { pipeline } = require('node:stream/promises');
const inlineLimit = 16 * 1024 * 1024;
const prepared = new WeakMap();

// Check the complete original before offering it. Never hold the owner
// queue during disk verification or while the recipient drains the stream.
async function deliverVisit(owner, input, source, res, send) {
  const { id, revision, name, size } = input;
  const check = () => {
    if (res.destroyed || owner.currentRevision() !== revision) throw Error();
  };
  const identity = JSON.stringify([
    id,
    revision,
    name,
    size,
    source.fingerprint,
  ]);
  let offers = prepared.get(owner);
  if (!offers) prepared.set(owner, (offers = new Map()));
  try {
    check();
    if (input.op === 'prepare') {
      await source.verify(check);
      check();
      if (offers.size >= 8) offers.delete(offers.keys().next().value);
      const ticket = randomUUID();
      offers.set(ticket, identity);
      return send(200, JSON.stringify({ ticket }), 'application/json');
    }
    if (offers.get(input.ticket) !== identity) return send(409);
    offers.delete(input.ticket);
    // HTTP completion attests to a second, incremental check. Withhold the
    // final block until both the original and the selection still match.
    async function* verified() {
      const digest = createHash('sha256');
      let previous;
      for await (const part of source.read()) {
        check();
        digest.update(part);
        if (previous) yield previous;
        previous = part;
      }
      check();
      if (!previous || digest.digest('hex') !== source.fingerprint)
        throw Error();
      yield previous;
    }
    res.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
    });
    await pipeline(verified(), res);
  } catch {
    if (!res.headersSent && !res.destroyed) return send(409);
    res.destroy();
  }
}
async function visitFile(owner, input) {
  if (Array.isArray(input)) return [400];
  const stream = input.op === 'stream' || input.op === 'prepare';
  if (input.op === 'read' || stream) {
    const { id, revision, name, size } = input;
    if (
      Object.keys(input).length !== (input.op === 'stream' ? 6 : 5) ||
      (input.op === 'stream' && typeof input.ticket !== 'string') ||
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
      (stream ? size <= inlineLimit : size > inlineLimit)
    )
      return [400];
    const bytes = await owner.visitOriginal(id, revision, name, size, stream);
    if (stream && bytes) return [200, bytes, 'stream'];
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

module.exports = { visitFile, deliverVisit };
