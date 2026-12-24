import { fork } from 'node:child_process';
import { once } from 'node:events';
import { startHost } from './host.mjs';
import { startTrial } from './server.mjs';
import { Standby } from './standby.mjs';

// Deliberately local fault injector. Only this harness knows the primary is
// dead. Real household routers do not offer this guarantee across a partition.
export async function startGateways(contacts, secure = false) {
  const standby = new Standby();
  const willow = await startTrial({ standby, secure });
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
    const registered = Promise.withResolvers();
    child.on('message', (msg) => {
      if (msg.approved) registered.resolve(msg.approved);
      if (Object.hasOwn(msg, 'snapshot')) standby.checkpoint(msg.snapshot);
    });
    exited = new Promise((resolve) =>
      child.once('close', () => {
        registered.resolve(null);
        if (!closing) standby.primaryExited();
        resolve();
      }),
    );
    const first = once(child, 'message', {
      signal: AbortSignal.timeout(10000),
    });
    const { url, apiKey, secret } = birch;
    const backupUrl =
      willow.gateway?.url ?? willow.origin.replace('http:', 'ws:') + '/room';
    child.send({
      contacts,
      secure,
      host: { url, apiKey, secret },
      url: backupUrl,
    });
    const [{ origin, invites, gateway }] = await first;
    standby.origin = origin;
    let canRegister = !Object.keys(contacts).length;
    const forgotten = new Set();
    const lostRevocations = new Set();
    return {
      origin,
      gateway,
      backupGateway: willow.gateway,
      backupUrl,
      async authorize(roster) {
        if (!canRegister || !child.connected)
          throw Error('Primary unavailable');
        canRegister = false;
        child.send({ roster }, (error) => {
          if (error) registered.resolve(null);
        });
        const approved = await registered.promise;
        if (!approved || forgotten.size) throw Error('Contact review ended');
        Object.assign(invites, approved);
      },
      invite(id) {
        if (!Object.hasOwn(invites, id) || forgotten.has(id))
          throw Error('Unknown contact');
        return invites[id];
      },
      revoke(id) {
        forgotten.add(id);
        delete invites[id];
        if (lostRevocations.delete(id)) return;
        standby.revoke(id);
        willow.revoke(id);
        if (child.connected) child.send({ revoke: id }, () => {});
      },
      close,
      // A crashed Home cannot necessarily tell either gateway it left.
      // Drop only the harness's next notification, never the socket loss.
      loseNextRevocation(id) {
        lostRevocations.add(id);
      },
      freezePrimary() {
        return child.kill('SIGSTOP');
      },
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
