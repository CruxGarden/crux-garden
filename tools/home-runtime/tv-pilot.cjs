// Operator process only. Never started by Home or at OS boot.
'use strict';
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { lstatSync } = require('node:fs');
const net = require('node:net');
const tls = require('node:tls');
const { join } = require('node:path');
const { createInterface } = require('node:readline');
const { securePilot } = require('./tv-connect-server.cjs');

function helper(dir, name) {
  const file = join(dir, name);
  const stat = lstatSync(file);
  if (
    !stat.isFile() ||
    stat.uid !== process.geteuid() ||
    (stat.mode & 0o7777) !== 0o700 ||
    stat.nlink !== 1
  )
    throw Error('Check the private helper installation');
  return file;
}

function prepare(args) {
  const [action, dir, host, option] = args;
  if (
    !['--check', '--start'].includes(action) ||
    (args.length !== 3 && !(args.length === 4 && option === '--relay')) ||
    !net.isIP(host) ||
    host.includes('%') ||
    ['0.0.0.0', '::'].includes(host) ||
    process.geteuid() === 0
  )
    throw Error('Invalid settings');
  if (net.isIPv6(host)) {
    const { address } = new net.SocketAddress({
      address: host,
      family: 'ipv6',
    });
    if (address === '::' || address.startsWith('::ffff:'))
      throw Error('Invalid interface');
  }
  const stun = helper(dir, 'tv-stun');
  const relay = option && helper(dir, 'family-relay');
  const pilot = securePilot(dir, !!relay);
  return { ...pilot, dir, host, stun, relay };
}

// All media stays on the consent-gated family relay. Its unencrypted TCP
// listener gets an ephemeral loopback port and never binds to the LAN.
function relayListener({ credentials, allows }, port) {
  const server = tls.createServer(credentials, (client) => {
    if (!allows(client.remoteAddress)) return client.destroy();
    const local = net.connect(port, '127.0.0.1');
    const close = () => {
      client.destroy();
      local.destroy();
    };
    for (const stream of [local, client]) {
      stream.on('error', close);
      stream.on('close', close);
    }
    client.pipe(local).pipe(client);
  });
  server.maxConnections = 32;
  return server;
}

async function start(pilot, ports = { https: 8443, lookup: 3478, turn: 5349 }) {
  const { host, dir, stun, relay, server, addresses } = pilot;
  const children = [];
  const servers = [server];
  const sockets = new Set();
  let closing = false;
  let resolve;
  const stopped = new Promise((done) => {
    resolve = done;
  });
  function stop(failed = false) {
    if (closing) return;
    closing = true;
    for (const listener of servers) listener.close();
    for (const socket of sockets) socket.destroy();
    for (const child of children) child.kill();
    resolve(failed);
  }
  const fail = () => stop(true);
  async function run(file, args) {
    const child = spawn(file, args, {
      env: {},
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    children.push(child);
    child.once('exit', fail);
    child.once('error', fail);
    child.stdin.on('error', fail);
    const input = createInterface({ input: child.stdout });
    const ready = once(input, 'line');
    const timeout = setTimeout(fail, 8000);
    if (file === stun) child.stdin.write(JSON.stringify(addresses) + '\n');
    try {
      const result = await Promise.race([ready, stopped]);
      if (closing || !result) throw Error('Helper failed to start');
      return result[0];
    } finally {
      clearTimeout(timeout);
      input.close();
    }
  }
  async function open(listener, port) {
    if (closing) throw Error('Service stopped');
    listener.on('connection', (socket) => {
      sockets.add(socket);
      socket.once('close', () => sockets.delete(socket));
    });
    listener.on('error', fail);
    listener.listen({ host, port, ipv6Only: net.isIPv6(host) });
    await Promise.race([once(listener, 'listening'), stopped]);
    if (closing) throw Error('Listener failed');
  }
  try {
    const bind =
      (net.isIPv6(host) ? '[' + host + ']' : host) + ':' + ports.lookup;
    if ((await run(stun, ['-pilot', '-listen', bind])) !== 'ready')
      throw Error('Lookup failed');
    let turn;
    if (relay) {
      const reply = await run(relay, [
        '-supervised',
        '-listen',
        '127.0.0.1:0',
        '-grants',
        join(dir, 'grants'),
      ]);
      const match = /^ready 127\.0\.0\.1:(\d+)$/.exec(reply);
      if (!match) throw Error('Relay failed');
      turn = relayListener(pilot, Number(match[1]));
      servers.push(turn);
      await open(turn, ports.turn);
    }
    await open(server, ports.https);
    return {
      stop: () => stop(),
      stopped,
      https: server.address().port,
      turn: turn?.address().port,
    };
  } catch (error) {
    fail();
    throw error;
  }
}

async function main(args) {
  const pilot = prepare(args);
  if (args[0] === '--check') {
    pilot.server.close();
    console.log('TV pilot settings checked. No listeners started.');
    return;
  }
  const service = await start(pilot);
  process.once('SIGTERM', service.stop);
  process.once('SIGINT', service.stop);
  console.log(
    pilot.relay
      ? 'TV pilot ready with optional relay.'
      : 'TV pilot ready for direct calls.',
  );
  if (await service.stopped) throw Error('Pilot interrupted');
}
if (require.main === module)
  main(process.argv.slice(2)).catch(() => {
    console.error(
      'TV pilot unavailable. Check the private directory, TLS certificate, interface and ports. Use --check or --start DIRECTORY IP [--relay].',
    );
    process.exitCode = 1;
  });
module.exports = { prepare, start };
