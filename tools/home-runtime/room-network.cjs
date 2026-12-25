// Private, disposable LiveKit endpoint and the owner's loopback bridge.
// The server never joins the chat network. The browser containers get only
// a public key pin. No credentials, media or per-client addresses are logged.
const { spawn } = require('node:child_process');
const net = require('node:net');
const fs = require('node:fs');
const port = Number(process.env.CG_ROOM_PORT);

if (require.main === module) {
  const { apiKey, secret } = require('/fixture/keys.json');
  fs.writeFileSync(
    '/tmp/server.yaml',
    JSON.stringify({
      bind_addresses: ['127.0.0.1'],
      port: 7880,
      keys: { [apiKey]: secret },
      token_revocation: { enabled: true },
      rtc: {
        use_external_ip: false,
        udp_port: 7882,
        tcp_port: 0,
        stun_servers: ['127.0.0.1:7882'],
      },
    }),
    { mode: 0o600 },
  );
  const child = spawn('/livekit', ['--config', '/tmp/server.yaml'], {
    env: {},
    stdio: 'ignore',
  });
  child.on('exit', () => process.exit(1));
  const clients = new Set();
  require('node:tls')
    .createServer(
      {
        key: fs.readFileSync('/fixture/key.pem'),
        cert: fs.readFileSync('/fixture/cert.pem'),
      },
      (socket) => {
        if (socket.remoteAddress !== '127.0.0.1') {
          clients.add(socket.remoteAddress);
          if (clients.size === 3) fs.writeFileSync('/tmp/three-clients', '');
        }
        const inner = net.connect(7880, '127.0.0.1');
        const close = () => {
          inner.destroy();
          socket.destroy();
        };
        for (const s of [inner, socket])
          s.on('error', close).on('close', close);
        socket.pipe(inner).pipe(socket);
      },
    )
    .listen(port, '0.0.0.0', () => fs.writeFileSync('/tmp/listening', ''));
}

exports.connectOwner = async function (t) {
  const dns = require('node:dns');
  const lookup = dns.lookup;
  const name = process.env.CG_SPLIT_VISIT;
  if (
    !/^cg-visit-[a-f0-9]{16}$/.test(name) ||
    !Number.isInteger(port) ||
    port < 1024 ||
    port > 65535
  )
    throw new Error('Invalid test network');
  // The Home process still uses the same TLS name and validates the cert.
  // Carry its encrypted traffic over stdin, without publishing Docker ports.
  t.mock.method(dns, 'lookup', (host, ...args) =>
    lookup(host === 'room.test' ? '127.0.0.1' : host, ...args),
  );
  const sockets = new Set();
  const bridge = net.createServer((socket) => {
    const child = spawn(
      'docker',
      [
        'exec',
        '-i',
        name + '-room',
        'node',
        '-e',
        `
      const s=require('node:net').connect(${port},'127.0.0.1');
      process.stdin.pipe(s).pipe(process.stdout);
      s.on('close',()=>process.exit());
    `,
      ],
      { stdio: ['pipe', 'pipe', 'ignore'] },
    );
    sockets.add(socket);
    const close = () => {
      if (sockets.delete(socket)) {
        socket.destroy();
        child.kill();
      }
    };
    socket.on('error', close).on('close', close);
    child.on('error', close).on('close', close);
    child.stdin.on('error', close);
    child.stdout.on('error', close);
    socket.pipe(child.stdin);
    child.stdout.pipe(socket);
  });
  t.after(() => {
    bridge.close();
    for (const s of sockets) s.destroy();
  });
  bridge.listen(port, '127.0.0.1');
  await require('node:events').once(bridge, 'listening');
  return {
    url: 'wss://room.test:' + port,
    ...JSON.parse(fs.readFileSync(process.env.CG_ROOM_KEYS, 'utf8')),
  };
};
