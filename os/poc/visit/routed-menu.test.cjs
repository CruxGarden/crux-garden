'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const net = require('node:net');
const fs = require('node:fs');
const { prepare, forward, serveOperator } = require('./routed-menu.cjs');

test('the two TV bridges keep meeting and relay traffic separate on reconnection', { timeout: 6000 }, async t => {
  const dir = fs.mkdtempSync('/tmp/tv-');
  t.after(() => fs.rmSync(dir, { force: true, recursive: true }));
  const local = { host: '127.0.0.1', port: 0 };
  const services = [];
  for (const name of ['meeting', 'turn']) {
    const server = net.createServer(socket => {
      socket.write(name);
      socket.pipe(socket);
    });
    server.listen(local);
    await once(server, 'listening');
    services.push(server.address().port);
    t.after(() => server.close());
  }
  t.after(await prepare(dir, ...services));
  const payload = Buffer.alloc(131072, 0xbe);
  const ports = { meeting: 0, turn: 0 };
  const operator = await serveOperator(dir, local.host, ports, new Set([local.host]));
  t.after(operator.close);
  const destinations = Object.fromEntries(Object.keys(ports).map((name, i) =>
    [name, { host: local.host, port: operator.listeners[i].address().port }]));
  async function request(name, routed) {
    const inside = await forward(local, routed ? destinations[name] : dir + '/' + name);
    const socket = net.connect(inside.address().port, local.host);
    try {
      socket.write(payload);
      const chunks = [];
      let size = 0;
      for await (const chunk of socket) {
        chunks.push(chunk);
        size += chunk.length;
        if (size >= name.length + payload.length) break;
      }
      assert.deepEqual(Buffer.concat(chunks), Buffer.concat([Buffer.from(name), payload]));
    } finally {
      socket.destroy();
      inside.close();
    }
  }
  for (const routed of [false, true]) {
    for (let round = 0; round < 2; round++) {
      await Promise.all(['meeting', 'turn', 'meeting', 'turn'].map(name => request(name, routed)));
    }
  }
  const denied = await serveOperator(dir, local.host, ports, new Set(['198.18.0.2', '198.18.1.2']));
  t.after(denied.close);
  for (const listener of denied.listeners) {
    const socket = net.connect(listener.address().port, local.host);
    let bytes = 0;
    socket.on('data', chunk => { bytes += chunk.length; });
    await once(socket, 'close');
    assert.equal(bytes, 0);
  }
});
