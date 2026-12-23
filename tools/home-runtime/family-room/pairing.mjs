import { fork } from 'node:child_process';
import { once } from 'node:events';

// Keep each private signing key in its own process. Only the test harness
// can reach this IPC channel. A page cannot submit a contact key or name.
function startHome(lost) {
  const child = fork(new URL('./contact-home.mjs', import.meta.url), [], {
    execArgv: [],
    env: {},
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  });
  const pending = new Map();
  let serial = 0;
  const exited = once(child, 'close').catch(() => {});
  child.on('message', ({ key, value }) => {
    pending.get(key)?.(value);
    pending.delete(key);
  });
  exited.then(() => {
    for (const done of pending.values()) done(null);
    pending.clear();
    lost();
  });
  function ask(action, data) {
    if (!child.connected) return Promise.resolve(null);
    const key = ++serial;
    return new Promise((resolve) => {
      pending.set(key, resolve);
      child.send({ key, action, data }, (error) => {
        if (error) {
          pending.delete(key);
          resolve(null);
          child.kill();
        }
      });
    });
  }
  return {
    ask,
    close() {
      child.kill();
      return exited;
    },
  };
}

// One fixed visit group. No connection choices or media grants on approval.
// The organizer has no shortcut around the other Homes' local decisions.
export async function introduce(ids, server, { lifetime = 120000 } = {}) {
  const gateway = server.origin.replace('http:', 'ws:') + '/room';
  const gateways = [gateway, server.backupUrl].filter(Boolean);
  const homes = new Map();
  const decisions = new Set();
  const confirming = new Set();
  const retired = new Set();
  const codes = new Map();
  const deadline = performance.now() + lifetime;
  const result = Promise.withResolvers();
  let phase = 'pending',
    closing;
  function stop() {
    if (phase === 'closed') return closing;
    phase = 'closed';
    clearTimeout(timer);
    result.resolve(false);
    for (const id of ids) server.revoke(id);
    closing = Promise.all([...homes.values()].map((home) => home.close()));
    return closing;
  }
  function forget(id) {
    // One person may withdraw their own membership. They cannot revoke the
    // contacts of the others. Retire the whole session when only one remains.
    if (phase !== 'ready' || retired.has(id)) return;
    retired.add(id);
    if (ids.length - retired.size < 2) return stop();
    server.revoke(id);
    return homes.get(id).close();
  }
  const timer = setTimeout(stop, lifetime);
  let roster;
  try {
    for (const id of ids)
      homes.set(
        id,
        startHome(() => (phase === 'pending' ? stop() : forget(id))),
      );
    // Supply addresses only. Each Home obtains all the call keys directly
    // from its peers, including those of the organizer and later guests.
    const addresses = await Promise.all(
      ids.map((id) => homes.get(id).ask('init', { id, gateways })),
    );
    if (addresses.some((entry, i) => entry?.id !== ids[i]))
      throw Error('Contact unavailable');
    const configured = await Promise.all(
      ids.map((id) => homes.get(id).ask('configure', addresses)),
    );
    if (!configured.every(Boolean)) throw Error('Contact setup failed');
    const reviews = await Promise.all(
      ids.map((id) => homes.get(id).ask('review')),
    );
    roster = reviews[0]?.roster;
    if (
      !roster ||
      phase === 'closed' ||
      reviews.some(
        (r) =>
          !r?.code ||
          r.code !== reviews[0].code ||
          JSON.stringify(r.roster) !== JSON.stringify(roster),
      )
    )
      throw Error('Contact review failed');
    for (const [i, id] of ids.entries()) codes.set(id, reviews[i].code);
  } catch (error) {
    await stop();
    throw error;
  }

  async function decide(id, code) {
    if (phase !== 'pending' || confirming.has(id) || !homes.has(id))
      return false;
    if (code !== codes.get(id) || performance.now() >= deadline) {
      await stop();
      return false;
    }
    confirming.add(id);
    const ok = await homes.get(id).ask('confirm', code);
    if (phase !== 'pending') return false;
    if (!ok || performance.now() >= deadline) {
      await stop();
      return false;
    }
    decisions.add(id);
    if (decisions.size === ids.length) {
      try {
        // Every Home needs direct evidence of all the other approvals.
        // A matching code or an organizer's assertion alone is insufficient.
        const approvals = await Promise.all(
          ids.map((name) => homes.get(name).ask('seal')),
        );
        if (
          phase !== 'pending' ||
          performance.now() >= deadline ||
          !approvals.every(Boolean)
        )
          throw Error('Missing approval');
        await server.authorize(roster);
      } catch {
        await stop();
        return false;
      }
      if (phase !== 'pending' || performance.now() >= deadline) {
        await stop();
        return false;
      }
      phase = 'ready';
      clearTimeout(timer);
      result.resolve(true);
    }
    return true;
  }
  function attach(id, page, invite) {
    if (!homes.has(id) || retired.has(id) || phase === 'closed')
      throw Error('Unknown contact');
    page.once('close', () => {
      if (phase === 'pending') void stop();
    });
    return page.exposeBinding(
      'contactTrial',
      async ({ frame }, action, code) => {
        if (
          frame !== page.mainFrame() ||
          new URL(frame.url()).origin !== server.origin ||
          phase === 'closed' ||
          retired.has(id)
        )
          return null;
        if (action === 'review')
          return {
            id,
            code: codes.get(id),
            others: ids.filter((peer) => id !== peer),
          };
        if (action === 'cancel' && phase === 'pending') {
          await stop();
          return null;
        }
        if (action === 'forget' && phase === 'ready') {
          await forget(id);
          return null;
        }
        if (action === 'confirm') return decide(id, code);
        if (action === 'wait' && (await result.promise) && phase === 'ready')
          return invite();
        return null;
      },
    );
  }
  return {
    attach,
    prove(id, url, nonce, request) {
      if (phase !== 'ready' || retired.has(id)) return null;
      return homes.get(id).ask('prove', { url, nonce, request });
    },
    close: stop,
  };
}
