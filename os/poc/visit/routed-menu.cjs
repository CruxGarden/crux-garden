// Offline Linux test only. In the NAT trial, only the operator namespace
// can see the meeting and TURN sockets. Both TVs must reach those services
// over their simulated WAN even when the route between homes is down.
'use strict';
const assert = require('node:assert/strict');
const net = require('node:net');
const { once } = require('node:events');
const { spawn } = require('node:child_process');
const { dirname } = require('node:path');

const operator = '198.18.2.1';
const services = { meeting: 8443, turn: 5349 };

async function forward(source, destination, admitted) {
  const server = net.createServer((a) => {
    if (admitted && !admitted.has(a.remoteAddress)) return a.destroy();
    const b = net.connect(destination);
    const close = () => { a.destroy(); b.destroy(); };
    for (const stream of [a, b]) {
      stream.on('error', close);
      stream.on('close', close);
    }
    a.pipe(b).pipe(a);
  });
  server.listen(source);
  await once(server, 'listening');
  return server;
}

const loopback = port => ({ host: '127.0.0.1', port: Number(port) });

async function prepare(dir, meeting, relay) {
  const sockets = [];
  for (const [name, port] of [['meeting', meeting], ['turn', relay]]) {
    sockets.push(await forward(dir + '/' + name, loopback(port)));
  }
  return () => sockets.forEach(server => server.close());
}

async function serveOperator(dir, host, ports, admitted) {
  const listeners = [];
  const close = () => listeners.forEach(listener => listener.close());
  try {
    for (const [name, port] of Object.entries(ports)) {
      listeners.push(await forward({ host, port }, dir + '/' + name, admitted));
    }
    return { listeners, close };
  } catch (err) {
    close();
    throw err;
  }
}

async function gateway() {
  const { close } = await serveOperator('/services', operator, services, new Set(['198.18.0.2', '198.18.1.2']));
  process.stdin.once('end', close).resume();
  process.stdout.write('ready\n');
}

function menu(side, env) {
  const network = env['CG_TV_LAN_' + side];
  assert.match(network, /^[a-f0-9]{64}$/);
  const folder = dirname(env.CG_TV_TEST_CONTROL);
  const assets = env.CG_TV_TEST_ASSETS;
  return spawn('docker', [
    'run', '--rm', '--init', '--log-driver', 'none', '-i',
    '--network', 'container:' + network, '--cap-drop', 'ALL',
    '--user', process.getuid() + ':' + process.getgid(), '--shm-size=512m',
    '-v', folder + ':/control:ro', '-v', assets + ':/assets:ro',
    '-e', 'CG_TV_TEST_ISOLATED=1', '-e', 'QT_QPA_PLATFORM=offscreen',
    '-e', 'CG_TV_TEST_CONTROL=/control/' + side, '-e', 'CG_TV_TEST_ASSETS=/assets',
    '-e', 'CG_TV_TEST_NAT=' + (env.CG_TV_TEST_NAT === '1' ? '1' : '0'),
    '-e', 'CG_TV_TEST_GROUP_PORT', '-e', 'CG_TV_TEST_TURN_PORT',
    '-e', 'QT_QUICK_BACKEND=software', '-e', 'QT_QUICK_CONTROLS_STYLE=Basic',
    '-e', 'QT_FORCE_STDERR_LOGGING=1', '-e', 'HOME=/tmp', '--entrypoint', 'node', 'visit-fixture',
    'os/poc/visit/routed-menu.cjs',
  ], { env, stdio: ['pipe', 'pipe', 'inherit'] });
}

async function inside() {
  // Bound the life of the test TV even if its driver is interrupted.
  setTimeout(() => process.exit(1), 300000).unref();
  const { CG_TV_TEST_GROUP_PORT, CG_TV_TEST_TURN_PORT } = process.env;
  const target = name => process.env.CG_TV_TEST_NAT === '1'
    ? { host: operator, port: services[name] }
    : '/control/' + name;
  const meeting = await forward(loopback(CG_TV_TEST_GROUP_PORT), target('meeting'));
  const turn = await forward(loopback(CG_TV_TEST_TURN_PORT), target('turn'));
  const child = spawn('/src/build/check-tv-remote', [], { stdio: 'inherit' });
  const [code] = await once(child, 'exit');
  meeting.close();
  turn.close();
  process.exit(code ?? 1);
}

if (require.main === module) {
  const start = process.argv[2] === 'operator' ? gateway : inside;
  start().catch(() => process.exit(1));
}
module.exports = { prepare, menu, forward, serveOperator };
