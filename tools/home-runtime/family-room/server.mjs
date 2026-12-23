// Test-only rendezvous, independent of both forwarding servers.
// No filesystem, discovery, persistent credentials or household API routes.
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { WebSocket, WebSocketServer } from 'ws';
import { SupervisedRoom } from './supervisor.mjs';
import { startHost } from './host.mjs';

export const names = [
  'Rowan',
  'Birch',
  'Willow',
  'Fern',
  'Cedar',
  'Ash',
  'Larch',
  'Hazel',
];

async function bundle() {
  const result = await build({
    absWorkingDir: fileURLToPath(new URL('.', import.meta.url)),
    entryPoints: ['visit.jsx'],
    bundle: true,
    jsx: 'automatic',
    target: 'es2022',
    write: false,
    outdir: 'memory',
    external: ['/*.ttf', '/mark.png'],
    loader: { '.frag': 'text', '.woff2': 'dataurl' },
    define: { 'process.env.NODE_ENV': '"production"' },
  });
  return new Map(
    result.outputFiles.map((file) => [
      '/' + file.path.split('/').pop(),
      file.contents,
    ]),
  );
}

export async function startTrial() {
  const assets = await bundle();
  const hosts = [];
  const tickets = new Map(),
    sessions = new Map();
  const sockets = new WebSocketServer({
    noServer: true,
    maxPayload: 32768,
    perMessageDeflate: false,
  });
  const server = createServer((req, res) => {
    const path = req.url;
    if (
      req.headers.host !== address ||
      req.method !== 'GET' ||
      (path !== '/' && !assets.has(path))
    ) {
      res.writeHead(404).end();
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    // This fixture has synthetic sources only. The browser may never turn on hardware.
    res.setHeader(
      'Permissions-Policy',
      'camera=(), microphone=(), display-capture=()',
    );
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self' ws://127.0.0.1:* http://127.0.0.1:*; font-src data:; media-src blob:; frame-ancestors 'none'; base-uri 'none'",
    );
    res.setHeader(
      'Content-Type',
      path === '/'
        ? 'text/html; charset=utf-8'
        : path.endsWith('css')
          ? 'text/css'
          : 'text/javascript',
    );
    res.end(
      path === '/'
        ? '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Visit family · Crux Garden</title><link rel="stylesheet" href="/visit.css"><div id="root"></div><script defer src="/visit.js"></script></html>'
        : assets.get(path),
    );
  });
  const room = new SupervisedRoom(hosts, () => {
    for (const seat of sessions.values()) end(seat, 1011);
  });
  function end(seat, code) {
    if (!seat || sessions.get(seat.id) !== seat) return;
    sessions.delete(seat.id);
    clearTimeout(seat.timer);
    seat.resume = null;
    for (const [token, prior] of tickets)
      if (prior.id === seat.id) tickets.delete(token);
    room.leave(seat.id);
    seat.ws?.close(code);
  }
  let address;
  let closed = false;
  async function close() {
    if (closed) return;
    closed = true;
    const stopping = room.close();
    for (const seat of sessions.values()) end(seat, 1001);
    for (const sock of sockets.clients) sock.terminate();
    sockets.close();
    server.close();
    server.closeAllConnections();
    await Promise.all([stopping, ...hosts.map((h) => h.stop())]);
  }
  try {
    for (const [i, id] of ['Birch', 'Willow'].entries()) {
      const h = await startHost();
      hosts.push({
        ...h,
        id,
        online: true,
        willing: true,
        uploadMbps: 200,
        load: 0.15,
        links: Object.fromEntries(
          names.map((n) => [n, { rttMs: 20 + i * 45, loss: 0.001 }]),
        ),
      });
      h.closed.then(() => {
        if (!closed) room.offline(id);
      });
    }
    room.start();
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    address = '127.0.0.1:' + server.address().port;
  } catch (error) {
    await close();
    throw error;
  }
  const origin = 'http://' + address;
  server.on('upgrade', (req, socket, head) => {
    if (
      req.headers.host !== address ||
      req.headers.origin !== origin ||
      req.url !== '/room' ||
      sockets.clients.size >= 16
    )
      return socket.destroy();
    sockets.handleUpgrade(req, socket, head, (ws) => {
      let seat, pulse, lastReply;
      function reject() {
        if (seat?.ws === ws) end(seat, 4003);
        else ws.close(4003);
      }
      function grant(keptEpoch = null) {
        // Application replies also detect a frozen tab whose TCP socket
        // still responds to WebSocket protocol pings.
        lastReply = performance.now();
        pulse = setInterval(() => {
          // A silent peer must not start another grace period forever.
          if (performance.now() - lastReply >= 8000) return end(seat, 4008);
          seat.send({ type: 'ping' });
        }, 2000);
        seat.resume = randomBytes(32).toString('base64url');
        seat.send({ type: 'granted', resume: seat.resume, keptEpoch });
      }
      const timeout = setTimeout(() => ws.terminate(), 5000);
      ws.on('close', (code) => {
        clearTimeout(timeout);
        clearInterval(pulse);
        if (seat?.ws !== ws) return;
        if (code !== 1006 || !seat.resume || !room.members.has(seat.id))
          return end(seat, 1000);
        // Only a broken transport gets a grace period. A departure or
        // removal revokes the seat immediately, including during the gap.
        seat.ws = null;
        seat.expires = performance.now() + 5000;
        seat.timer = setTimeout(() => end(seat, 4003), 5000);
      });
      ws.on('error', () => ws.terminate());
      ws.on('message', (data, binary) => {
        try {
          if (binary || ws.readyState !== ws.OPEN || room.stopped)
            return reject();
          const msg = JSON.parse(data);
          if (!seat) {
            clearTimeout(timeout);
            if (msg.resume !== undefined) {
              const prior = sessions.get(msg.id);
              if (
                !prior ||
                prior.ws ||
                !prior.resume ||
                prior.resume !== msg.resume ||
                performance.now() >= prior.expires ||
                !room.members.has(msg.id)
              )
                return reject();
              seat = prior;
              clearTimeout(seat.timer);
              seat.ws = ws;
              const keep =
                !!room.current &&
                room.current.epoch === msg.epoch &&
                room.current.ids.includes(seat.id);
              grant(keep ? room.current.epoch : null);
              // Never replay missed grants, signals or actions. Fence any
              // pending switch and start fresh if the route changed.
              if (keep) room.restore();
              else room.invalidate();
              return;
            }
            const invite = tickets.get(msg.invitation);
            if (
              !invite ||
              Date.now() >= invite.expiry ||
              sessions.has(invite.id)
            )
              return reject();
            tickets.delete(msg.invitation);
            const id = invite.id;
            seat = {
              id,
              ws,
              send(message) {
                if (this.ws?.readyState === WebSocket.OPEN)
                  this.ws.send(JSON.stringify(message));
              },
            };
            sessions.set(id, seat);
            seat.send({ type: 'invited', id, owner: id === names[0] });
            return;
          }
          const { id } = seat;
          if (seat.ws !== ws || sessions.get(id) !== seat) return reject();
          if (msg.type === 'pong') {
            lastReply = performance.now();
          } else if (msg.type === 'join') {
            if (
              typeof msg.video !== 'boolean' ||
              !['Auto', 'Direct', 'Hosted'].includes(msg.policy)
            )
              return reject();
            const joined = room.join({
              id,
              video: msg.video,
              send: (message) => seat.send(message),
              owner: id === names[0],
              allowDirect: msg.policy !== 'Hosted',
              allowed: msg.policy === 'Direct' ? [] : hosts.map((h) => h.id),
            });
            if (!joined) return reject();
            grant();
          } else if (
            msg.type === 'remove' &&
            id === names[0] &&
            room.members.has(id) &&
            room.members.has(msg.id) &&
            msg.id !== id
          ) {
            end(sessions.get(msg.id), 4003);
          } else room.receive(id, msg);
        } catch {
          reject();
        }
      });
    });
  });
  function invite(id) {
    if (!names.includes(id)) throw Error('Unknown trial participant');
    for (const [token, prior] of tickets)
      if (prior.id === id) tickets.delete(token);
    const invitation = randomBytes(32).toString('base64url');
    tickets.set(invitation, { id, expiry: Date.now() + 60000 });
    return invitation;
  }
  // Available to the in-process harness only.
  function disconnect(id) {
    sessions.get(id)?.ws?.terminate();
  }
  return { origin, invite, room, hosts, close, disconnect };
}
