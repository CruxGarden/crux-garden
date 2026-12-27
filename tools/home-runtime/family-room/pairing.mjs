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
    async close(graceful = false) {
      if (graceful && child.connected)
        await Promise.race([
          ask('shutdown'),
          new Promise((resolve) => setTimeout(resolve, 500)),
        ]);
      child.kill();
      return exited;
    },
  };
}

// One fixed visit group. No connection choices or media grants on approval.
// The organizer has no shortcut around the other Homes' local decisions.
export async function introduce(
  ids,
  server,
  { lifetime = 120000, profiles, mode, ringLifetime = 30000 } = {},
) {
  if (
    mode !== undefined &&
    (!['save', 'ring'].includes(mode) || !ids.every((id) => profiles?.[id]))
  )
    throw Error('Missing private trial profiles');
  const saveOnly = mode === 'save';
  const needsRing = mode === 'ring';
  if (!server.gateway) throw Error('Missing secure invitation gateway');
  const gateways = [server.gateway, server.backupGateway].filter(Boolean);
  const links = new Map();
  const homes = new Map();
  const decisions = new Set();
  const confirming = new Set();
  const retired = new Set();
  const codes = new Map();
  const deadline = performance.now() + lifetime;
  const result = Promise.withResolvers();
  const incoming = Promise.withResolvers();
  let dialing = false,
    ringing = false,
    ringTimeout,
    ringDeadline = Infinity;
  let phase = 'pending',
    closing;
  function stop(withdrawAt) {
    if (phase === 'closed') return closing;
    const graceful = phase === 'ready';
    phase = 'closed';
    clearTimeout(timer);
    clearTimeout(ringTimeout);
    incoming.resolve(false);
    result.resolve(false);
    for (const id of ids) server.revoke(id);
    // Fence all answers immediately. Keep only the withdrawing worker
    // alive until its local profile write is acknowledged.
    const receipt = homes.get(withdrawAt)?.ask('stopRinging');
    closing = Promise.all(
      [...homes].map(async ([id, home]) => {
        if (id === withdrawAt) await receipt;
        await home.close(graceful);
      }),
    ).then(() => receipt);
    return closing;
  }
  async function forget(id, erase = false) {
    // One person may withdraw their own membership. They cannot revoke the
    // contacts of the others. Retire the whole session when only one remains.
    if (phase !== 'ready' || retired.has(id)) return;
    retired.add(id);
    server.revoke(id);
    const home = homes.get(id);
    // A crashed worker must not erase remembered contacts. Forget is a
    // separate local choice and must be acknowledged by that Home.
    const cleared = erase && (await home.ask('forget'));
    if (ids.length - retired.size < 2) await stop();
    else await home.close(true);
    return cleared === true;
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
      ids.map((id) =>
        homes.get(id).ask('init', {
          id,
          gateways,
          origin: server.origin,
          directory: profiles?.[id],
          mode,
        }),
      ),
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

  async function ring(id) {
    if (!needsRing || id !== ids[0] || dialing || phase !== 'pending')
      return false;
    dialing = true;
    const started = await homes.get(id).ask('ring');
    const checked =
      started &&
      (await Promise.all(
        ids.slice(1).map((peer) => homes.get(peer).ask('receiveRing')),
      ));
    if (
      !checked ||
      !checked.every(Boolean) ||
      phase !== 'pending' ||
      performance.now() >= deadline
    ) {
      await stop();
      return false;
    }
    ringing = true;
    ringDeadline = performance.now() + ringLifetime;
    ringTimeout = setTimeout(stop, ringLifetime);
    incoming.resolve(true);
    return true;
  }
  async function decide(id, code) {
    if (needsRing && !ringing) return false;
    if (phase !== 'pending' || confirming.has(id) || !homes.has(id))
      return false;
    if (
      code !== codes.get(id) ||
      performance.now() >= Math.min(deadline, ringDeadline)
    ) {
      await stop();
      return false;
    }
    confirming.add(id);
    const ok = await homes.get(id).ask('confirm', code);
    if (phase !== 'pending') return false;
    if (!ok || performance.now() >= Math.min(deadline, ringDeadline)) {
      await stop();
      return false;
    }
    decisions.add(id);
    if (decisions.size === ids.length) {
      try {
        // Every Home needs direct evidence of all the other approvals.
        // A matching code or an organizer's assertion alone is insufficient.
        clearTimeout(ringTimeout);
        const approvals = await Promise.all(
          ids.map((name) => homes.get(name).ask('seal', { saveOnly })),
        );
        if (
          phase !== 'pending' ||
          performance.now() >= deadline ||
          !approvals.every(Boolean)
        )
          throw Error('Missing approval');
        for (const [i, name] of ids.entries()) links.set(name, approvals[i]);
        if (!saveOnly) await server.authorize(roster);
        if (phase !== 'pending' || performance.now() >= deadline) {
          for (const name of ids) server.revoke(name);
          await stop();
          return false;
        }
        // Test profiles are temporary. Saving a group never registers
        // invitations, signs a join or opens a forwarding connection.
        if (profiles && !needsRing) {
          const saved = await Promise.all(
            ids.map((name) => homes.get(name).ask('remember')),
          );
          if (!saved.every(Boolean)) throw Error('Could not remember contacts');
        }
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
  // Only the harness can create a private owner context for a fixed Home.
  // This page gets no invitation, signing capability or participant actions.
  function attachOwner(id, page) {
    if ((!saveOnly && !needsRing) || !homes.has(id) || phase !== 'pending')
      throw Error('No saved group review');
    let reviewing = false;
    if (saveOnly) {
      function abandon() {
        if (phase === 'pending') void stop();
      }
      page.once('close', abandon);
      // A reload replaces the document without closing its owner window.
      // A pending vote must not outlive the review that could cancel it.
      page.on('framenavigated', (frame) => {
        if (reviewing && frame === page.mainFrame()) abandon();
      });
    }
    return page.exposeBinding(
      'ownerTrial',
      async ({ frame }, action, value) => {
        if (
          frame !== page.mainFrame() ||
          new URL(frame.url()).origin !== server.origin
        )
          return null;
        if (action === 'wait') return await result.promise;
        if (phase !== 'pending') return null;
        if (action === 'review') {
          reviewing = true;
          return {
            id,
            saveOnly,
            callerName: ids[0],
            code: saveOnly ? codes.get(id) : undefined,
            others: ids.filter((peer) => id !== peer),
          };
        }
        if (needsRing && action === 'stopRinging')
          return (await stop(id)) === true;
        if (saveOnly && action === 'confirm') return decide(id, value);
        if (saveOnly && action === 'cancel') await stop();
        return null;
      },
    );
  }
  function attach(id, page, invite) {
    if (!homes.has(id) || retired.has(id) || phase === 'closed')
      throw Error('Unknown contact');
    page.once('close', () => {
      if (phase === 'pending') void stop();
    });
    return page.exposeBinding(
      'contactTrial',
      async ({ frame }, action, value) => {
        if (
          frame !== page.mainFrame() ||
          new URL(frame.url()).origin !== server.origin ||
          phase === 'closed' ||
          retired.has(id)
        )
          return null;
        if (saveOnly) {
          if (action === 'review') return { id, privateSetup: true };
          if (action === 'wait') return { saved: await result.promise };
          if (action === 'cancel') await stop();
          return null;
        }
        if (action === 'ring') return ring(id);
        if (action === 'incoming') {
          if (
            !needsRing ||
            !(await incoming.promise) ||
            phase !== 'pending' ||
            performance.now() >= Math.min(deadline, ringDeadline)
          )
            return null;
          return {
            id,
            code: codes.get(id),
            caller: ids[0],
            others: ids.filter((peer) => peer !== id),
          };
        }
        if (action === 'review') {
          if (needsRing)
            return id === ids[0]
              ? { id, dial: true, others: ids.slice(1) }
              : { id, waiting: true };
          return {
            id,
            code: codes.get(id),
            others: ids.filter((peer) => id !== peer),
          };
        }
        if (action === 'cancel' && phase === 'pending') {
          await stop();
          return null;
        }
        if (
          action === 'withdraw' &&
          phase === 'ready' &&
          id === ids[0] &&
          value !== id &&
          homes.has(value) &&
          !retired.has(value)
        ) {
          return homes.get(id).ask('withdraw', value);
        }
        if (action === 'forget' && phase === 'ready') {
          return forget(id, true);
        }
        if (action === 'confirm') return decide(id, value);
        if (action === 'wait' && (await result.promise) && phase === 'ready') {
          return {
            invitation: invite(),
            urls: links.get(id),
            backup: server.backupGateway?.url,
          };
        }
        return null;
      },
    );
  }
  return {
    attach,
    attachOwner,
    saved: saveOnly ? result.promise : undefined,
    // Test harness only. No browser binding can stop a Home process.
    crashOrganizer() {
      return homes.get(ids[0]).close();
    },
    prove(id, url, nonce, request) {
      if (phase !== 'ready' || retired.has(id)) return null;
      return homes.get(id).ask('prove', { url, nonce, request });
    },
    close: stop,
  };
}
