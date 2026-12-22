// A read-only, loopback-only mount for filesystem consumers. The random mount
// URL is a bearer credential. It must never reach the web or device servers.
const { createServer } = require('node:http');
const { once } = require('node:events');
const { pipeline } = require('node:stream/promises');

function range(value, size) {
  if (value === undefined) return [0, size - 1];
  const match = /^bytes=(\d*)-(\d*)$/.exec(value);
  if (!match || (!match[1] && !match[2])) return;
  const start = match[1]
    ? Number(match[1])
    : Math.max(0, size - Number(match[2]));
  const end =
    match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  if (start <= end) return [start, end];
}
const xml = (s) =>
  s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
function properties(path, item) {
  const folder = !item.mime;
  return (
    '<D:response><D:href>' +
    xml(path) +
    '</D:href><D:propstat><D:prop>' +
    '<D:displayname>' +
    xml(item.name) +
    '</D:displayname>' +
    '<D:resourcetype>' +
    (folder ? '<D:collection/>' : '') +
    '</D:resourcetype>' +
    (folder
      ? ''
      : '<D:getcontentlength>' +
        item.size +
        '</D:getcontentlength>' +
        '<D:getcontenttype>' +
        item.mime +
        '</D:getcontenttype><D:getetag>"' +
        item.tag +
        '"</D:getetag>') +
    '<D:getlastmodified>' +
    new Date(item.time).toUTCString() +
    '</D:getlastmodified>' +
    '</D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>'
  );
}

async function listen(grant, catalog) {
  const prefix = '/' + grant.token + '/';
  const methods = 'OPTIONS, PROPFIND, GET, HEAD';
  const running = new Set();
  let host;
  async function serve(req, res) {
    const finish = (code) => res.writeHead(code).end();
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (
      !host ||
      req.headers.host !== host ||
      req.headers.origin !== undefined ||
      req.headers['sec-fetch-site'] ||
      req.url.split('/')[1] !== grant.token
    )
      return finish(404);
    if (req.method === 'OPTIONS') {
      res.setHeader('Allow', methods);
      res.setHeader('DAV', '1');
      return finish(200);
    }
    if (!['HEAD', 'GET', 'PROPFIND'].includes(req.method)) return finish(405);
    // Only depth 0/1. Never parse XML, follow client paths or accept uploads.
    if (
      req.headers['transfer-encoding'] ||
      Number(req.headers['content-length'] || 0) > 16384
    )
      return finish(413);
    req.resume();
    const url = req.url.endsWith('/') ? req.url.slice(0, -1) : req.url;
    const parts = url.split('/').slice(2);
    const [folder, filename] = parts;
    if (
      parts.length > 2 ||
      (parts.length && !grant.folders.includes(folder)) ||
      (parts.length === 2 && !filename)
    )
      return finish(404);
    let name;
    if (filename) {
      try {
        name = decodeURIComponent(filename);
      } catch {
        return finish(404);
      }
    }
    const view = catalog();
    const item = name
      ? await view.find(folder, name)
      : { name: folder || 'Crux Garden', time: grant.created };
    if (!item) return finish(404);
    if (req.method === 'PROPFIND') {
      if (!['0', '1'].includes(req.headers.depth)) return finish(403);
      const base = prefix + (folder ? folder + '/' : '');
      async function* listing() {
        yield '<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:">' +
          properties(base + (name ? encodeURIComponent(name) : ''), item);
        if (!name && req.headers.depth === '1') {
          if (!folder) {
            for (const key of grant.folders)
              yield properties(base + key + '/', {
                name: key,
                time: grant.created,
              });
          } else {
            for await (const page of view.pages(folder))
              yield page
                .map((row) =>
                  properties(base + encodeURIComponent(row.name), row),
                )
                .join('');
          }
        }
        yield '</D:multistatus>';
      }
      res.writeHead(207, { 'Content-Type': 'application/xml; charset=utf-8' });
      return pipeline(listing(), res);
    }
    if (!name) return finish(405);
    const bytes = range(req.headers.range, item.size);
    if (!bytes) {
      res.setHeader('Content-Range', 'bytes */' + item.size);
      return finish(416);
    }
    const [start, end] = bytes;
    const headers = {
      'Accept-Ranges': 'bytes',
      'Content-Type': item.mime,
      'Content-Length': end - start + 1,
      'Last-Modified': new Date(item.time).toUTCString(),
      ETag: '"' + item.tag + '"',
    };
    if (req.headers.range)
      headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + item.size;
    res.writeHead(req.headers.range ? 206 : 200, headers);
    if (req.method === 'HEAD') return res.end();
    await pipeline(view.stream(item, start, end), res);
  }
  const server = createServer(
    { headersTimeout: 5000, requestTimeout: 10000 },
    (req, res) => {
      const work = serve(req, res)
        .catch(() => {
          if (res.headersSent || res.destroyed) res.destroy();
          else res.writeHead(503).end();
        })
        .finally(() => running.delete(work));
      running.add(work);
    },
  );
  server.maxConnections = 16;
  server.listen(grant.port || 0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  host = '127.0.0.1:' + port;
  return {
    port,
    url: 'http://' + host + prefix,
    stop() {
      host = undefined;
      server.close();
      server.closeAllConnections();
      return Promise.allSettled([...running]);
    },
  };
}
module.exports = { listen };
