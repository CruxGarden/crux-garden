// Test only. Drive the actual two Home processes from the Qt remotes.
// Keep the broker, dropped ring receipts and control sockets on loopback.
'use strict';
const { once } = require('node:events');
const { execFileSync } = require('node:child_process');
const { join } = require('node:path');
const { readFileSync } = require('node:fs');
const { createServer } = require('node:https');
const { setTimeout: delay } = require('node:timers/promises');
const ownerFixture = require('../../../tools/home-runtime/tv-owners.fixture.cjs');

async function waitFor(test) {
  for (let i = 0; i < 500; i++) {
    if (test()) return;
    await delay(20);
  }
  throw Error('No reply from packaged Home');
}

function remote(owner, name) {
  const client = {
    async restart() {
      await client.owner?.close();
      const home = owner(name);
      const state = client.state = { view: await home.start() };
      let checking, closed = false;
      const stream = home.followRemote(packet => {
        if (packet.view?.serviceCheck === 'checking') checking = packet.view;
        Object.assign(state, packet);
      });
      client.owner = {
        async checking() {
          await waitFor(() => checking);
          return checking;
        },
        async action(request) {
          const previous = state.view;
          checking = undefined;
          home.sendRemote(request);
          await waitFor(() => state.view !== previous &&
            state.view.serviceCheck !== 'checking');
        },
        async close() {
          if (closed) return;
          closed = true;
          await home.close();
          await stream;
        },
      };
    },
  };
  return client;
}

async function packagedPair(folder, post, exercise) {
  const cert = join(folder, 'test.pem'), key = join(folder, 'test.key');
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
    '-keyout', key, '-out', cert, '-subj', '/CN=tv.test',
    '-addext', 'subjectAltName=DNS:tv.test',
  ], { stdio: 'ignore' });
  const proxy = createServer({ cert: readFileSync(cert), key: readFileSync(key) },
    async (req, res) => {
      if (req.method !== 'POST' || req.url !== '/v1/tv') return res.destroy();
      try {
        let body = '';
        for await (const chunk of req) body += chunk;
        const reply = await post(JSON.parse(body));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(reply));
      } catch {
        // Drop the reply after the broker registered the ring. The actual
        // owner must recover the receipt before the remote can answer.
        res.destroy();
      }
    });
  const children = new Set();
  try {
    proxy.listen(0, '127.0.0.1');
    await once(proxy, 'listening');
    const owner = ownerFixture(folder, cert, children, () => proxy.address().port);
    await exercise([remote(owner, 'east'), remote(owner, 'west')]);
    if (children.size) throw Error('Home did not stop after callback');
  } finally {
    for (const child of children) child.kill();
    proxy.closeAllConnections();
    proxy.close();
  }
}

module.exports = { packagedPair };
