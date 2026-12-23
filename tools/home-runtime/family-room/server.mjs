// Test-only rendezvous, independent of both forwarding servers.
// No filesystem, discovery, persistent credentials or household API routes.
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { WebSocketServer } from 'ws';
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
    for (const ws of sessions.values()) ws.close(1011);
  });
  let address;
  let closed = false;
  async function close() {
    if (closed) return;
    closed = true;
    const stopping = room.close();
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
      let id;
      const send = (message) => {
        if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message));
      };
      const timeout = setTimeout(() => ws.terminate(), 5000);
      ws.on('close', () => {
        clearTimeout(timeout);
        if (id && sessions.get(id) === ws) {
          sessions.delete(id);
          room.leave(id);
        }
      });
      ws.on('error', () => ws.terminate());
      ws.on('message', (data, binary) => {
        try {
          if (binary || ws.readyState !== ws.OPEN) return ws.terminate();
          const msg = JSON.parse(data);
          if (!id) {
            const invite = tickets.get(msg.invitation);
            if (
              !invite ||
              Date.now() >= invite.expiry ||
              sessions.has(invite.id)
            )
              return ws.close(4003);
            tickets.delete(msg.invitation);
            clearTimeout(timeout);
            id = invite.id;
            sessions.set(id, ws);
            send({ type: 'invited', id, owner: id === names[0] });
          } else if (sessions.get(id) !== ws) {
            ws.close(4003);
          } else if (msg.type === 'join') {
            if (
              typeof msg.video !== 'boolean' ||
              !['Auto', 'Direct', 'Hosted'].includes(msg.policy)
            )
              return ws.close(4003);
            const joined = room.join({
              id,
              video: msg.video,
              send,
              owner: id === names[0],
              allowDirect: msg.policy !== 'Hosted',
              allowed: msg.policy === 'Direct' ? [] : hosts.map((h) => h.id),
            });
            if (!joined) ws.close(4003);
          } else if (
            msg.type === 'remove' &&
            id === names[0] &&
            room.members.has(id) &&
            room.members.has(msg.id) &&
            msg.id !== id
          ) {
            room.leave(msg.id);
            sessions.get(msg.id)?.close(4003);
          } else room.receive(id, msg);
        } catch {
          ws.close(4003);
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
  return { origin, invite, room, hosts, close };
}
