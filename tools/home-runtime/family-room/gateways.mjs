import { fork } from 'node:child_process';
import { once } from 'node:events';
import { startHost } from './host.mjs';
import { startTrial } from './server.mjs';
import { Standby } from './standby.mjs';

// Deliberately local fault injector. Only this harness knows the primary is
// dead. Real household routers do not offer this guarantee across a partition.
export async function startGateways() {
  const standby = new Standby();
  const willow = await startTrial({ standby });
  let birch,
    child,
    exited,
    closing = false;
  async function close() {
    closing = true;
    child?.kill('SIGKILL');
    await exited;
    standby.close();
    await Promise.all([willow.close(), birch?.stop()]);
  }
  try {
    birch = await startHost();
    child = fork(new URL('./primary.mjs', import.meta.url), [], {
      env: { LIVEKIT_SERVER: process.env.LIVEKIT_SERVER },
      execArgv: [],
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    });
    child.on('message', (msg) => {
      if (Object.hasOwn(msg, 'snapshot')) standby.checkpoint(msg.snapshot);
    });
    exited = new Promise((resolve) =>
      child.once('close', () => {
        if (!closing) standby.primaryExited();
        resolve();
      }),
    );
    const first = once(child, 'message', {
      signal: AbortSignal.timeout(10000),
    });
    const { url, apiKey, secret } = birch;
    child.send({
      host: { url, apiKey, secret },
      url: willow.origin.replace('http:', 'ws:') + '/room',
    });
    const [{ origin, invites }] = await first;
    standby.origin = origin;
    return {
      origin,
      invite: (id) => invites[id],
      close,
      async crash() {
        child.kill('SIGKILL');
        await exited;
        await birch.stop();
      },
    };
  } catch (e) {
    await close();
    throw e;
  }
}
