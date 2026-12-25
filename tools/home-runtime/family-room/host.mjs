// Disposable single-machine trial. Never bind a family or public listener.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createSocket } from 'node:dgram';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { ready } from './host-ready.cjs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const loopback = '127.0.0.1';

async function portFor(socket) {
  if (socket.listen) socket.listen(0, loopback);
  else socket.bind(0, loopback);
  await once(socket, 'listening');
  const { port } = socket.address();
  await new Promise((resolve) => socket.close(resolve));
  return port;
}

export async function startHost({
  binary = process.env.LIVEKIT_SERVER,
  signal,
} = {}) {
  signal?.throwIfAborted();
  if (!binary || !isAbsolute(binary)) {
    throw new Error(
      'Set LIVEKIT_SERVER to the absolute path of livekit-server.',
    );
  }

  const [port, mediaPort] = await Promise.all([
    portFor(createServer()),
    portFor(createSocket('udp4')),
  ]);
  const apiKey = randomBytes(16).toString('hex');
  const secret = randomBytes(32).toString('hex');
  const config = {
    port,
    bind_addresses: [loopback],
    rtc: {
      node_ip: loopback,
      use_external_ip: false,
      enable_loopback_candidate: true,
      ips: { includes: [loopback + '/32'] },
      tcp_port: 0,
      udp_port: mediaPort,
      // Leaving STUN empty makes LiveKit advertise public defaults to clients.
      stun_servers: [loopback + ':' + mediaPort],
    },
    token_revocation: { enabled: true },
    keys: { [apiKey]: secret },
  };

  // No inherited Home credentials, developer defaults, command-line secrets
  // or raw SFU logs. Remove the private config as soon as the child reads it.
  const dir = await mkdtemp(join(tmpdir(), 'cg-room-'));
  const file = join(dir, 'server.yaml');
  const address = loopback + ':' + port;
  let stopChild;
  try {
    await writeFile(file, JSON.stringify(config), { mode: 0o600 });
    signal?.throwIfAborted();
    const child = spawn(binary, ['--config', file], {
      env: {},
      stdio: 'ignore',
    });
    const kill = () => child.kill('SIGKILL');
    process.once('exit', kill);
    let exited = false;
    const closed = new Promise((resolve) => {
      child.once('error', () => {
        // A failed spawn also emits close. Suppress messages containing paths.
      });
      child.once('close', () => {
        exited = true;
        process.off('exit', kill);
        resolve();
      });
    });
    async function stop() {
      if (exited) return;
      child.kill('SIGINT');
      // Bound draining even when a test leaves a browser connected.
      const limit = setTimeout(kill, 1200);
      await closed;
      clearTimeout(limit);
    }

    stopChild = stop;
    const deadline = performance.now() + 8000;
    while (!signal?.aborted && !exited && performance.now() < deadline) {
      try {
        const timeout = AbortSignal.timeout(300);
        const online = await ready(
          address,
          signal ? AbortSignal.any([signal, timeout]) : timeout,
        );
        if (online && !exited && !signal?.aborted) {
          return {
            url: 'ws://' + address,
            apiKey,
            secret,
            stop,
            closed,
            pid: child.pid,
            mediaPort,
          };
        }
      } catch {
        // Not listening yet.
      }
      if (!signal?.aborted) await delay(40);
    }
    await stop();
    throw new Error(
      'The local LiveKit host did not start. Check the executable and version.',
    );
  } finally {
    try {
      await rm(dir, { recursive: true, force: true });
    } catch (error) {
      // A failed startup must never leave a server behind.
      await stopChild?.();
      throw error;
    }
  }
}
