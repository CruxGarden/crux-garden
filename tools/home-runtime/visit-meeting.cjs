// Optional family-run signaling only. Put a trusted HTTPS endpoint in front
// of loopback. Never serve the Home API or store offers here.
'use strict';
const http = require('node:http');
const { timingSafeEqual } = require('node:crypto');

function meetingServer(token, timeout = 45000) {
  if (typeof token !== 'string' || !/^[a-zA-Z0-9_-]{43,128}$/.test(token))
    throw Error('A private meeting token is required');
  const expected = Buffer.from('Bearer ' + token);
  const waiting = new Map();
  const server = http.createServer(
    { requestTimeout: 10000, headersTimeout: 5000 },
    async (req, res) => {
      const reject = (code) =>
        res.writeHead(code, { Connection: 'close' }).end();
      const auth = Buffer.from(req.headers.authorization || '');
      if (
        req.url !== '/v1/meet' ||
        req.method !== 'POST' ||
        req.headers.origin ||
        req.headers['content-type'] !== 'application/json' ||
        auth.length !== expected.length ||
        !timingSafeEqual(auth, expected)
      )
        return reject(403);
      const size = Number(req.headers['content-length']);
      if (!(size > 0 && size <= 66000)) return reject(413);
      try {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const { room, side, data } = JSON.parse(Buffer.concat(chunks));
        if (
          typeof room !== 'string' ||
          !/^[a-f0-9]{64}$/.test(room) ||
          (side !== 0 && side !== 1) ||
          typeof data !== 'string' ||
          data.length > 65536 ||
          /[^a-zA-Z0-9_+./=-]/.test(data)
        )
          return reject(400);
        if (res.destroyed) return;
        const send = (other) => {
          res.writeHead(200, {
            'Content-Type': 'application/json',
            'Cache-Control': 'no-store',
          });
          res.end(JSON.stringify({ data: other }));
        };
        const prior = waiting.get(room);
        if (prior) {
          if (prior.side === side) return reject(409);
          prior.clear();
          if (prior.res.destroyed) return reject(410);
          prior.send(data);
          return send(prior.data);
        }
        if (waiting.size >= 32) return reject(429);
        const clear = () => {
          clearTimeout(timer);
          res.off('close', clear);
          waiting.delete(room);
        };
        const timer = setTimeout(() => {
          clear();
          reject(408);
        }, timeout).unref();
        res.once('close', clear);
        waiting.set(room, { side, data, clear, send, res });
      } catch {
        if (!res.destroyed && !res.headersSent) reject(400);
      }
    },
  );
  server.maxConnections = 80;
  return server;
}

module.exports = { meetingServer };
if (require.main === module) {
  meetingServer(process.env.CRUX_MEETING_TOKEN).listen(8774, '127.0.0.1');
}
