// Original access is independent of shelf, preview and edit access. A request
// never selects an OS path, media handler, content type or arbitrary file.
const { randomBytes } = require('node:crypto');
const { pipeline } = require('node:stream/promises');

function interval(header, size) {
  if (header === undefined) return [0, size - 1];
  const match = /^bytes=(\d{0,16})-(\d{0,16})$/.exec(header);
  if (!match || (!match[1] && !match[2])) return;
  const [, first, last] = match;
  if (![first, last].every((x) => Number.isSafeInteger(Number(x)))) return;
  const start = first ? Number(first) : Math.max(0, size - Number(last));
  const end = first && last ? Math.min(size - 1, Number(last)) : size - 1;
  if (start <= end) return [start, end];
}

function originalReader(owner, betweenItems) {
  // HTML video/audio can't set the owner's Authorization header. Issue a
  // short-lived HttpOnly cookie scoped to ONE random player path. That URL
  // carries neither an owner credential nor a usable access token.
  const players = new Map();
  const lifetime = 6 * 60 * 60;
  const random = () => randomBytes(24).toString('hex');
  const cookie = (path, key, seconds) =>
    'cgplayer=' +
    key +
    '; Path=' +
    path +
    '; SameSite=Strict; HttpOnly; Max-Age=' +
    seconds;

  async function serve(req, res, send, source, revision, allowed) {
    const { mime, size, read } = source;
    const current = () =>
      !res.destroyed && allowed() && owner.currentRevision() === revision;
    if (!current()) return send(409);
    const range = interval(req.headers.range, size);
    if (!range) {
      res.setHeader('Content-Range', 'bytes */' + size);
      return send(416);
    }
    const [start, end] = range;
    const partial = req.headers.range !== undefined;
    const length = end - start + 1;
    res.writeHead(partial ? 206 : 200, {
      'Content-Type': mime,
      'Content-Length': length,
      'Accept-Ranges': 'bytes',
      ...(partial && {
        'Content-Range': 'bytes ' + start + '-' + end + '/' + size,
      }),
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy':
        "default-src 'none'; frame-ancestors 'none'; sandbox",
    });
    if (req.method === 'HEAD') return res.end();
    // Keep disk I/O and client backpressure outside the owner queue. Reject
    // each subsequent block if this exact grant or Library revision changed.
    async function* blocks() {
      for await (const block of read(start, end)) {
        if (!current()) throw Error('Read expired');
        yield block;
      }
    }
    try {
      await pipeline(blocks(), res);
    } catch {
      res.destroy();
    }
  }

  async function play(req, res, send) {
    const path = req.url;
    const item = players.get(path);
    if (!item || item.until <= Date.now()) {
      players.delete(path);
      return send(404);
    }
    if (
      !req.headers.cookie?.split(/;\s*/).includes('cgplayer=' + item.key) ||
      req.headers['sec-fetch-site'] !== 'same-origin'
    )
      return send(403);
    if (req.method === 'DELETE') {
      players.delete(path);
      res.setHeader('Set-Cookie', cookie(path, '', 0));
      return send(204);
    }
    if (
      !['HEAD', 'GET'].includes(req.method) ||
      !['audio', 'video'].includes(req.headers['sec-fetch-dest'])
    )
      return send(403);
    return serve(
      req,
      res,
      send,
      item.source,
      item.revision,
      () => players.get(path) === item && item.until > Date.now(),
    );
  }

  async function handle(req, res, send, phone, origin) {
    const params = new URLSearchParams(req.url.slice(req.url.indexOf('?') + 1));
    const id = params.get('id');
    const revision = params.get('revision');
    const describe = params.get('describe') === '1';
    const create = req.method === 'POST';
    if (
      !id ||
      id.length > 128 ||
      !revision ||
      revision.length > 128 ||
      params.size !== (describe ? 3 : 2) ||
      (describe && req.method !== 'GET')
    )
      return send(400);
    if (create && (phone || req.headers.origin !== origin)) return send(403);
    if (!create && !['HEAD', 'GET'].includes(req.method)) return send(405);
    if (
      req.headers['transfer-encoding'] ||
      Number(req.headers['content-length'] || 0)
    )
      return send(400);
    const allowed = phone ? phone.originalsAllowed : () => true;
    try {
      if (phone && req.method === 'HEAD') {
        const visible = await betweenItems(
          () => allowed() && owner.previewVisible(id, revision),
        );
        if (owner.currentRevision() !== revision) return send(409);
        return send(visible ? 204 : 404);
      }
      const source = await betweenItems(() => {
        if (allowed() && owner.currentRevision() === revision)
          return owner.readableOriginal(id, revision, describe);
      });
      if (!allowed()) return send(403);
      if (revision !== owner.currentRevision()) return send(409);
      if (!source) return send(404);
      const { kind, size, mime, text } = source;
      if (describe)
        return send(
          200,
          JSON.stringify({ kind, size, mime, text }),
          'application/json',
        );
      if (create) {
        if (!['audio', 'video'].includes(kind)) return send(400);
        for (const [key, item] of players)
          if (item.until <= Date.now() || item.revision !== revision)
            players.delete(key);
        if (players.size >= 8) players.delete(players.keys().next().value);
        const path = '/api/playing/' + random(),
          key = random();
        players.set(path, {
          source,
          revision,
          key,
          until: Date.now() + lifetime * 1000,
        });
        res.setHeader('Set-Cookie', cookie(path, key, lifetime));
        return send(200, JSON.stringify({ path }), 'application/json');
      }
      if (kind === 'document') return send(404);
      return serve(req, res, send, source, revision, allowed);
    } catch {
      return send(409);
    }
  }
  return { play, handle };
}
module.exports = { originalReader, interval };
