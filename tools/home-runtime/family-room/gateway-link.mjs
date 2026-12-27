// Synthetic Home boundary. The browser uses a private loopback URL, while
// the Home process checks the exact TLS identity agreed during review.
// The gateway in turn verifies the invited contact's per-socket proof.
import { randomBytes, X509Certificate } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { checkServerIdentity } from 'node:tls';
import { WebSocket, WebSocketServer } from 'ws';

const settings = { perMessageDeflate: false, maxPayload: 32768 };
function bridge(from, to) {
  from.on('message', (data, binary) => {
    if (to.readyState !== WebSocket.OPEN) return;
    if (binary || to.bufferedAmount > 262144) return from.terminate();
    to.send(data, { binary: false });
  });
  from.once('close', (code) => {
    if (to.readyState !== WebSocket.OPEN) return;
    // Do not turn a broken connection into an intentional departure.
    if (code === 1006) to.terminate();
    else to.close(code === 1005 ? undefined : code);
  });
}

export async function gatewayLink(origin, gateways) {
  const endpoints = new Map();
  for (const { url, cert } of gateways) {
    if (!/^wss:\/\/127\.0\.0\.1:\d{1,5}\/room$/.test(url))
      throw Error('Use a local test gateway');
    const path = '/' + randomBytes(24).toString('hex');
    endpoints.set(path, {
      url,
      cert,
      fingerprint: new X509Certificate(cert).fingerprint256,
    });
  }
  const server = createServer((req, res) => res.writeHead(404).end());
  const clients = new WebSocketServer({ ...settings, noServer: true });
  const upstream = new Set();
  const sockets = new Set();
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  server.maxConnections = 6;
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = '127.0.0.1:' + server.address().port;
  server.on('upgrade', (req, socket, head) => {
    const target = endpoints.get(req.url);
    if (
      !target ||
      req.headers.origin !== origin ||
      req.headers.host !== address ||
      req.method !== 'GET'
    )
      return socket.destroy();
    socket.on('error', () => socket.destroy());
    // Delay the local upgrade until the remote connection succeeds. The
    // client distinguishes a failed reconnect from a later interruption.
    const remote = new WebSocket(target.url, {
      ...settings,
      origin,
      handshakeTimeout: 2000,
      ca: target.cert,
      minVersion: 'TLSv1.3',
      rejectUnauthorized: true,
      checkServerIdentity(host, cert) {
        return (
          checkServerIdentity(host, cert) ||
          (cert.fingerprint256 === target.fingerprint
            ? undefined
            : Error('Different gateway'))
        );
      },
    });
    upstream.add(remote);
    const abandon = () => remote.terminate();
    socket.once('close', abandon);
    remote.once('close', () => upstream.delete(remote));
    remote.on('error', () => socket.destroy());
    remote.once('open', () => {
      if (socket.destroyed) return abandon();
      clients.handleUpgrade(req, socket, head, (local) => {
        socket.off('close', abandon);
        local.on('error', abandon);
        bridge(local, remote);
        bridge(remote, local);
      });
    });
  });
  async function close() {
    // Revocation is final. Deliver the close code before the worker exits,
    // or the browser might try to recover a visit that was explicitly ended.
    const closing = [...clients.clients].map((ws) => {
      const finished = once(ws, 'close').catch(() => {});
      ws.close(4003);
      return finished;
    });
    if (closing.length)
      await Promise.race([
        Promise.all(closing),
        new Promise((r) => setTimeout(r, 200)),
      ]);
    for (const remote of upstream) remote.terminate();
    for (const socket of sockets) socket.destroy();
    clients.close();
    return new Promise((resolve) => server.close(resolve));
  }
  return {
    close,
    urls: [...endpoints.keys()].map((path) => 'ws://' + address + path),
  };
}
