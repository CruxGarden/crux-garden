// Test-only rendezvous, independent of both forwarding servers.
// No filesystem, discovery, persistent credentials or household API routes.
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { createServer as createSecureServer } from 'node:https';
import { identity } from './contact-link.mjs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { WebSocket, WebSocketServer } from 'ws';
import { SupervisedRoom } from './supervisor.mjs';
import { callChat } from './chat.mjs';
import { returnControl } from './return-control.mjs';
import { verified } from './contacts.mjs';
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

export async function startTrial({
  contacts = {},
  secure = false,
  backup,
  standby,
  launch = startHost,
} = {}) {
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
  // In reviewed visits the page server never accepts signaling.
  const credentials = secure ? identity('Gateway') : null;
  const signaling = secure
    ? createSecureServer(
        { ...credentials, minVersion: 'TLSv1.3' },
        (req, res) => res.writeHead(404).end(),
      )
    : server;
  const room = new SupervisedRoom(hosts, () => {
    for (const seat of sessions.values()) end(seat, 1011);
  });
  const returns = returnControl(room, sessions);
  const chat = secure ? callChat(room, sessions) : null;
  // Someone may already have permission and still be choosing media.
  // Close that prompt as soon as the people who agreed are no longer here.
  function dropReviews() {
    for (const seat of sessions.values()) if (seat.reviewed) end(seat, 4003);
  }
  function cancelReturns() {
    returns.changed();
    dropReviews();
  }
  // A replacement route can stall. Dismiss votes and approved media
  // choices as soon as the connection they reviewed is gone.
  room.onRouteLost = cancelReturns;
  room.onRouteChanging = () => {
    returns.changing();
    dropReviews();
  };
  room.onRouteKept = returns.settled;
  // Only a fully committed roster with unanimous permission gets a standby.
  function withdraw() {
    chat?.reset();
    cancelReturns();
    if (!backup) return;
    backup.checkpoint(null);
    room.broadcast({ type: 'standby' });
  }
  room.onCommit = (epoch) => {
    chat?.reset();
    dropReviews();
    returns.settled();
    if (!backup) return;
    if (
      room.members.size < 2 ||
      ![...room.members.values()].every((m) => m.approvedBackup)
    )
      return;
    const roster = [...room.members.values()].map(
      ({ id, video, allowDirect, allowed }) => ({
        id,
        video,
        allowDirect,
        allowed,
        pin: sessions.get(id).pin,
        ticket: randomBytes(32).toString('base64url'),
      }),
    );
    backup.checkpoint({ epoch, roster });
    for (const { id, ticket } of roster)
      sessions.get(id).send({ type: 'standby', ticket });
  };
  function end(seat, code) {
    if (!seat || sessions.get(seat.id) !== seat) return;
    sessions.delete(seat.id);
    clearTimeout(seat.timer);
    seat.resume = null;
    for (const [token, prior] of tickets)
      if (prior.id === seat.id) tickets.delete(token);
    if (room.members.has(seat.id)) {
      room.leave(seat.id);
      withdraw();
      if (code === 1000) returns.departed(seat);
    }
    seat.ws?.close(code);
  }
  let address;
  let closed = false;
  async function close({ transfer = false } = {}) {
    if (closed) return;
    closed = true;
    returns.changed();
    const stopping = room.close();
    for (const seat of sessions.values()) {
      // Retire the controller before breaking any links. A normal close
      // would revoke the browsers' one-use standby tickets.
      if (transfer) seat.ws?.terminate();
      end(seat, 1001);
    }
    for (const sock of sockets.clients) sock.terminate();
    sockets.close();
    server.close();
    server.closeAllConnections();
    if (secure) {
      signaling.close();
      signaling.closeAllConnections();
    }
    await Promise.all([stopping, ...hosts.map((h) => h.stop())]);
  }
  try {
    const hostNames = standby
      ? ['Willow']
      : backup
        ? ['Birch']
        : ['Birch', 'Willow'];
    for (const [i, id] of hostNames.entries()) {
      const h = await launch();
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
    if (secure) {
      signaling.listen(0, '127.0.0.1');
      await once(signaling, 'listening');
    }
  } catch (error) {
    await close();
    throw error;
  }
  const origin = 'http://' + address;
  const host = '127.0.0.1:' + signaling.address().port;
  const url = (secure ? 'wss://' : 'ws://') + host + '/room';
  const gateway = secure ? { url, cert: credentials.cert } : null;
  signaling.on('upgrade', (req, socket, head) => {
    if (
      req.headers.host !== host ||
      req.headers.origin !== (standby ? standby.origin : origin) ||
      req.url !== '/room' ||
      sockets.clients.size >= 16
    )
      return socket.destroy();
    sockets.handleUpgrade(req, socket, head, (ws) => {
      let seat,
        pulse,
        lastReply,
        outstanding,
        waiting = false;
      const nonce = randomBytes(32).toString('base64url');

      function bind(id, pin) {
        seat = {
          id,
          pin,
          ws,
          send(message) {
            if (this.ws?.readyState === WebSocket.OPEN)
              this.ws.send(JSON.stringify(message));
          },
        };
        sessions.set(id, seat);
      }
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
          outstanding = randomBytes(16).toString('base64url');
          seat.send({ type: 'ping', check: outstanding });
        }, 2000);
        seat.resume = randomBytes(32).toString('base64url');
        if (secure && !standby)
          seat.returnPass = randomBytes(32).toString('base64url');
        seat.send({
          type: 'granted',
          resume: seat.resume,
          keptEpoch,
          returnPass: seat.returnPass,
        });
      }
      function invited(id, pin) {
        bind(id, pin);
        seat.send({
          type: 'invited',
          id,
          owner: id === names[0],
          backup: backup?.url,
        });
      }
      let finishReturn;
      const timeout = setTimeout(() => ws.terminate(), 5000);
      ws.on('close', (code) => {
        clearTimeout(timeout);
        clearInterval(pulse);
        if (finishReturn) returns.cancel(finishReturn);
        if (seat?.ws !== ws) return;
        if (code !== 1006 || !seat.resume || !room.members.has(seat.id))
          return end(seat, code === 1000 ? 1000 : 4003);
        // Only a broken transport gets a grace period. A departure or
        // removal revokes the seat immediately, including during the gap.
        seat.ws = null;
        chat?.reset();
        cancelReturns();
        seat.expires = performance.now() + 5000;
        seat.timer = setTimeout(() => end(seat, 4003), 5000);
      });
      ws.on('error', () => ws.terminate());
      ws.send(JSON.stringify({ type: 'challenge', nonce }));
      ws.on('message', (data, binary) => {
        try {
          if (binary || ws.readyState !== ws.OPEN || room.stopped)
            return reject();
          const msg = JSON.parse(data);
          if (waiting) return reject();
          if (!seat) {
            clearTimeout(timeout);
            // A second socket may carry one narrowly scoped withdrawal.
            // Never admit it, issue a new credential or change the media host.
            if (msg.dismiss !== undefined) {
              const owner = sessions.get(names[0]);
              if (
                !owner?.resume ||
                owner.ws?.readyState !== WebSocket.OPEN ||
                owner.resume !== msg.dismiss ||
                !room.current ||
                room.current.epoch !== msg.epoch ||
                !room.current.ids.includes(owner.id) ||
                !room.current.ids.includes(msg.target) ||
                msg.target === owner.id ||
                !verified(owner.pin, url, nonce, owner.id, msg)
              )
                return reject();
              revoke(msg.target);
              return ws.close(1000);
            }
            if (msg.resume !== undefined) {
              const prior = sessions.get(msg.id);
              if (
                !prior ||
                prior.ws ||
                !prior.resume ||
                prior.resume !== msg.resume ||
                !verified(prior.pin, url, nonce, prior.id, msg) ||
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
            if (standby) {
              if (!verified(standby.pinFor(msg.id), url, nonce, msg.id, msg))
                return reject();
              waiting = true;
              if (
                !standby.present(
                  msg,
                  ws,
                  ({ id, pin, video, allowDirect, allowed }, epoch, last) => {
                    waiting = false;
                    bind(id, pin);
                    room.serial = Math.max(epoch, room.serial);
                    const joined = room.admit({
                      id,
                      video,
                      allowDirect,
                      allowed,
                      owner: id === names[0],
                      send: (m) => seat.send(m),
                    });
                    if (!joined) return reject();
                    grant();
                    if (last) room.restore();
                  },
                )
              )
                reject();
              return;
            }
            if (msg.returning !== undefined) {
              if (!secure || !Object.hasOwn(contacts, msg.id)) return reject();
              waiting = true;
              finishReturn = (snapshot) => {
                if (ws.readyState !== ws.OPEN) return;
                if (
                  !snapshot ||
                  sessions.has(msg.id) ||
                  !Object.hasOwn(contacts, msg.id)
                )
                  return reject();
                waiting = false;
                invited(msg.id, contacts[msg.id]);
                seat.reviewed = snapshot;
                finishReturn = null;
                seat.timer = setTimeout(reject, 30000);
              };
              const progress = (waitingForRoute) => {
                if (ws.readyState === ws.OPEN)
                  ws.send(
                    JSON.stringify({ type: 'returnProgress', waitingForRoute }),
                  );
              };
              if (!returns.ask(url, nonce, msg, finishReturn, progress))
                return reject();
              return;
            }
            const invite = tickets.get(msg.invitation);
            if (
              !invite ||
              Date.now() >= invite.expiry ||
              sessions.has(invite.id) ||
              !verified(invite.pin, url, nonce, invite.id, msg)
            )
              return reject();
            tickets.delete(msg.invitation);
            invited(invite.id, invite.pin);
            return;
          }
          const { id } = seat;
          if (seat.ws !== ws || sessions.get(id) !== seat) return reject();
          if (['chatOpen', 'chatClose', 'chatSend'].includes(msg.type)) {
            chat?.receive(seat, msg);
          } else if (msg.type === 'transfer') {
            if (
              !backup?.retire ||
              !returns.transfer(seat, msg.epoch, backup.retire)
            )
              seat.send({ type: 'transferUnavailable' });
          } else if (msg.type === 'returnVote' || msg.type === 'transferVote') {
            returns.vote(seat, msg);
          } else if (msg.type === 'pong') {
            if (!outstanding || msg.check !== outstanding) return;
            lastReply = performance.now();
            seat.send({ type: 'received', check: outstanding });
            outstanding = null;
          } else if (msg.type === 'join') {
            if (
              typeof msg.video !== 'boolean' ||
              !['Auto', 'Direct', 'Hosted'].includes(msg.policy)
            )
              return reject();
            if (seat.reviewed && !returns.valid(seat.reviewed)) return reject();
            clearTimeout(seat.timer);
            seat.reviewed = null;
            const joined = room.join({
              id,
              video: msg.video,
              send: (message) => seat.send(message),
              owner: id === names[0],
              allowDirect: msg.policy !== 'Hosted',
              allowed: msg.policy === 'Direct' ? [] : ['Birch', 'Willow'],
              approvedBackup: !!backup && msg.approvedBackup === true,
            });
            if (!joined) return reject();
            withdraw();
            grant();
          } else if (
            msg.type === 'remove' &&
            id === names[0] &&
            room.members.has(id) &&
            room.members.has(msg.id) &&
            msg.id !== id
          ) {
            revoke(msg.id);
          } else room.receive(id, msg);
        } catch {
          reject();
        }
      });
    });
  });
  function invite(id) {
    if (!names.includes(id) || !Object.hasOwn(contacts, id) || !contacts[id])
      throw Error('Unknown trial participant');
    for (const [token, prior] of tickets)
      if (prior.id === id) tickets.delete(token);
    const invitation = randomBytes(32).toString('base64url');
    tickets.set(invitation, {
      id,
      pin: contacts[id],
      expiry: Date.now() + 60000,
    });
    return invitation;
  }
  const withdrawn = new Set();
  function authorize(roster) {
    if (
      closed ||
      standby ||
      Object.keys(contacts).length ||
      roster.some(([id]) => withdrawn.has(id))
    )
      throw Error('Contacts unavailable');
    Object.assign(contacts, Object.fromEntries(roster));
  }
  // Revoke both unused invitations and any active or disconnected seat.
  function revoke(id) {
    returns.revoke(id);
    withdrawn.add(id);
    delete contacts[id];
    for (const [key, invitation] of tickets)
      if (invitation.id === id) tickets.delete(key);
    end(sessions.get(id), 4003);
  }
  // Available to the in-process harness only.
  function disconnect(id) {
    sessions.get(id)?.ws?.terminate();
  }
  return {
    origin,
    gateway,
    invite,
    room,
    hosts,
    close,
    disconnect,
    authorize,
    revoke,
  };
}
