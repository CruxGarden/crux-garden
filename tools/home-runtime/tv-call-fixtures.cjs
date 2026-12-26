// Loopback services shared by two- and three-TV WebRTC checks.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { createInterface } = require('node:readline');
const { join } = require('node:path');

// Reply to Chromium's STUN Binding requests over loopback. Advertise only
// the source socket we just observed. This exercises discovery, not a NAT.
async function addressHelper(t) {
  const socket = require('node:dgram').createSocket('udp4');
  const clients = new Set();
  socket.on('message', (data, remote) => {
    if (
      remote.address !== '127.0.0.1' ||
      data.length < 20 ||
      data.readUInt16BE() !== 1 ||
      data.readUInt32BE(4) !== 0x2112a442
    )
      return;
    clients.add(remote.port);
    // Success, 12 bytes of attributes, echoed cookie and transaction,
    // XOR-MAPPED-ADDRESS, IPv4.
    const reply = Buffer.alloc(32);
    reply.writeUInt32BE(0x0101000c);
    data.copy(reply, 4, 4, 20);
    reply.writeUInt32BE(0x00200008, 20);
    reply.writeUInt16BE(1, 24);
    reply.writeUInt16BE(remote.port ^ 0x2112, 26);
    reply.writeUInt32BE(0x7f000001 ^ 0x2112a442, 28);
    socket.send(reply, remote.port, remote.address);
  });
  socket.bind(0, '127.0.0.1');
  await once(socket, 'listening');
  t.after(() => socket.close());
  return { address: 'stun:127.0.0.1:' + socket.address().port, clients };
}

async function familyRelay(t, count) {
  const fs = require('node:fs');
  const dir = fs.mkdtempSync(
    join(fs.realpathSync(require('node:os').tmpdir()), 'tv-relay-'),
  );
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const folder = join(dir, 'grants');
  fs.mkdirSync(folder, { mode: 0o700 });
  const child = spawn(process.env.CG_TV_RELAY_BIN, [
    '--listen',
    '127.0.0.1:0',
    '--grants',
    folder,
  ]);
  let paused = false;
  t.after(() => {
    if (paused) child.kill('SIGCONT');
    child.kill();
  });
  const [ready] = await once(createInterface({ input: child.stdout }), 'line');
  assert.match(ready, /^ready 127\.0\.0\.1:\d+$/);
  const relay = 'turn:' + ready.split(' ')[1] + '?transport=tcp';
  const grants = Array.from({ length: count }, (_, i) => {
    const file = join(dir, i + '.json');
    require('./family-pass.cjs').familyPass([
      'issue-short',
      folder,
      relay,
      file,
    ]);
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  });
  return {
    relay,
    grants,
    async whilePaused(check) {
      // Only the relay we just started on loopback. Keep its allocations
      // alive and let WebRTC detect the stalled paths on its own.
      paused = child.kill('SIGSTOP');
      assert.ok(paused);
      try {
        await check();
      } finally {
        child.kill('SIGCONT');
        paused = false;
      }
    },
    revoke(i) {
      require('./family-pass.cjs').familyPass([
        'revoke',
        folder,
        grants[i].user,
      ]);
    },
  };
}
module.exports = { addressHelper, familyRelay };
