// Test-only controller for two or three offscreen Home choosers. Keep profiles on the
// private pipe to check_pair.py. Never log a code, contact, track or token.
'use strict';
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const { once } = require('node:events');

async function openHelpers(clients, completions) {
  // Each menu owns its helper. The driver handles synthetic keys
  // and screen observations only, never a launch profile or receipt.
  process.stdout.write('ready\n');
  const relay = (await completions.next()).value;
  assert.ok(relay === 'direct' || /^turn:127\.0\.0\.1:\d+\?transport=tcp$/.test(relay));
  for (const c of clients) {
    await c.press(undefined, undefined, {
      launch: c.state.launch,
      relay: relay === 'direct' ? '' : relay,
    });
  }
  async function returned(c) {
    await c.press(undefined, 'finished', { finish: true });
    delete c.state.launch;
    assert.equal(c.state.view.state, 'idle');
    assert.equal(c.state.view.relay, false);
    assert.equal((await c.press()).focus, 'visitLinkStatus');
  }
  // The caller can return Home before the remaining two give fresh consent.
  const departing = clients.length === 3 && relay === 'direct' ? clients[1] : null;
  if (departing) {
    assert.equal((await completions.next()).value, 'left');
    await returned(departing);
    process.stdout.write('home\n');
  }
  assert.equal((await completions.next()).value, 'finished');
  for (const c of clients) {
    if (c !== departing) await returned(c);
  }
}

async function remoteGroup(clients, until, completions, relayed) {
  const [a, b, c] = clients;
  for (const tv of clients) await tv.press('Trio');
  await a.press('SaveGroup');
  await a.press('CreateSavedTrio', 'create-saved-trio');
  await until(() => a.state.view.code?.length === 8);
  const code = a.state.view.code;
  await a.press();
  for (const guest of [b, c]) {
    await guest.press('EnterTrio');
    for (const digit of code) await guest.press('Key' + digit);
    await guest.press('JoinTrio', 'join-trio');
  }
  await until(() => clients.every((tv) => tv.state.view.state === 'saveTrioVerify'));
  const safety = a.state.view.safety;
  assert.ok(safety && clients.every((tv) => tv.state.view.safety === safety));
  for (const tv of clients) await tv.press('SaveTrio', 'save-trio');
  await until(() => clients.every((tv) => tv.state.view.contacts[0]?.group));
  for (const tv of clients) {
    assert.ok(!tv.state.launch);
    await tv.press();
    await tv.restart();
    await tv.press();
  }

  // A guest rings the group after restart. One answer never starts a call.
  await b.press('Saved0');
  for (const attempt of [1, 2]) {
    const useRelay = relayed && attempt === 2;
    if (useRelay) {
      await b.press('GroupRelay');
      await b.press('RingRelay', 'call-group-relay');
    } else {
      await b.press('RingGroup', 'call-group');
    }
    await b.press();
    for (const guest of [a, c]) {
      await until(() => guest.state.view.state === 'incoming');
      assert.equal(guest.state.view.callerSeat, 2);
      assert.equal(guest.state.view.groupRelay, useRelay);
      assert.deepEqual(await guest.press(), { focus: 'visitLinkGardenDecline', rings: attempt });
    }
    const answer = useRelay ? 'answer-group-relay' : 'answer-group';
    await a.press('Answer', answer);
    assert.ok(clients.every((tv) => !tv.state.launch));
    if (attempt === 1) {
      await c.press('Select', 'decline');
      await until(() => [a, b].every((tv) => tv.state.view.state === 'error'));
      assert.ok(clients.every((tv) => !tv.state.launch));
      await a.press('Cancel', 'cancel');
      await b.press('Return', 'cancel');
      for (const tv of clients) await tv.press();
      continue;
    }
    await c.press('Answer', answer);
    await until(() => clients.every((tv) => tv.state.launch?.trio));
    for (const tv of clients) {
      const { launch } = tv.state;
      assert.ok(tv.attempt && tv.attempt === launch.attempt && !Object.hasOwn(launch, 'host'));
      assert.equal(!!launch.profile.pass, useRelay);
      await tv.press();
    }
    await openHelpers(clients, completions);
    assert.ok(clients.every((tv) => tv.state.view.contacts[0]?.group));
  }
}

async function remoteMenus(binary, clients, until, port, exerciseRelay) {
  const completions = createInterface({ input: process.stdin })[Symbol.asyncIterator]();
  const children = [];
  const routed = process.env.CG_TV_LAN_0 && require('./routed-menu.cjs');
  const closeSockets = routed && await routed.prepare(
    process.env.CG_TV_TEST_NAT === '1' ? process.env.CG_TV_SERVICES : process.env.CG_TV_TEST_SOCKET_DIR,
    port, process.env.CG_TV_TEST_TURN_PORT,
  );
  try {
    async function startMenu(client, index) {
      const env = {
        ...process.env,
        CG_TV_TEST_CONTROL: process.env.CG_TV_TEST_SOCKET_DIR + '/' + index,
        CG_TV_TEST_GROUP_PORT: String(port),
        QT_FORCE_STDERR_LOGGING: '1',
        QT_QPA_PLATFORM: 'offscreen',
        QT_QUICK_BACKEND: 'software',
        QT_QUICK_CONTROLS_STYLE: 'Basic',
      };
      const child = routed ? routed.menu(index, env)
        : spawn(binary, [], { env, stdio: ['pipe', 'pipe', 'inherit'] });
      await once(child, 'spawn');
      children.push(child);
      const replies = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
      client.press = async (key, expected, extra = {}) => {
        child.stdin.write(JSON.stringify({ view: client.state.view, key, ...extra }) + '\n');
        const { value } = await replies.next();
        assert.ok(value, 'Remote chooser exited');
        const { action, focus, rings } = JSON.parse(value);
        assert.equal(action.action, expected);
        if (expected) {
          if (expected === 'finished') {
            assert.ok(action.ok === !extra.reject && action.attempt === client.attempt);
          } else if (action.attempt) {
            assert.notEqual(action.attempt, client.attempt);
            client.attempt = action.attempt;
          }
          const result = client.owner.action(action);
          // Unlike the installed signal stream the driver normally sends
          // just the final view. Deliver the in-progress check as well so
          // the menu can distinguish a fresh reply from an old poll.
          if (expected === 'check') {
            const checking = client.owner.checking
              ? await client.owner.checking() : client.state.view;
            assert.equal(checking.serviceCheck, 'checking');
            await client.press(undefined, undefined, { view: checking });
          }
          await result;
        }
        return { focus, rings };
      };
      await client.restart();
    }
    for (const [index, client] of clients.entries()) {
      await startMenu(client, index);
      await client.press('Local');
      await client.press('Pair');
      await client.press('Enable', 'enable');
      await client.press();
    }

    if (clients.length === 3) {
      await remoteGroup(clients, until, completions, exerciseRelay);
      return;
    }
    let [a, b] = clients;
    // The owner check describes this fixture's relay capability. It must
    // leave both remotes ready to pair without granting access or dialing.
    for (const tv of clients) {
      await tv.press('Check', 'check');
      assert.equal(tv.state.view.serviceCheck, 'relay');
      assert.equal(tv.state.view.relay, false);
      assert.equal(tv.state.view.code, '');
      assert.equal(tv.state.launch, undefined);
      await tv.press();
    }
    await a.press('Create', 'create');
    await until(() => a.state.view.code?.length === 8);
    await a.press();
    await b.press('Enter');
    for (const digit of a.state.view.code) await b.press('Key' + digit);
    await b.press('Join', 'join');
    await until(() => clients.every((c) => c.state.view.state === 'verify'));
    assert.ok(a.state.view.safety && a.state.view.safety === b.state.view.safety);
    for (const c of clients) {
      await c.press('Match');
      await c.press('Confirm', 'confirm');
      await c.press();
    }
    await until(() => clients.every((c) => c.state.view.contacts.length === 1));
    for (const c of clients) {
      await c.press();
      await c.restart();
    }

    await a.press('Saved0');
    await b.press();
    // Start with a declined dial. If direct paths are blocked, first
    // withhold one TV's permission, then grant on both TVs for one call.
    // The final redial must still be direct without any relay offer.
    const attempts = exerciseRelay
      ? ['decline', 'unexpected-pass', 'refuse', 'once', 'direct']
      : ['decline', 'unexpected-pass', 'direct', 'direct'];
    for (const [index, choice] of attempts.entries()) {
      const callback = index === attempts.length - 1;
      if (callback) {
        // End both menu processes and owners. Only the stored contacts
        // survive. This time the original recipient places the call.
        for (const client of clients) await client.owner.close();
        await Promise.all(children.splice(0).map(async (child) => {
          const done = once(child, 'exit');
          child.stdin.end();
          const [status] = await done;
          assert.equal(status, 0);
        }));
        [a, b] = [b, a];
        for (const [i, client] of clients.entries()) {
          await startMenu(client, i);
          assert.equal(client.state.view.contacts.length, 1);
          assert.equal(client.state.view.relay, false);
          assert.equal(client.state.launch, undefined);
          await client.press();
        }
        await a.press('Saved0');
      }
      const offer = choice === 'refuse' || choice === 'once';
      if (offer) {
        await a.press('Fallback');
        await a.press('CallFallback', 'call-fallback');
      } else {
        await a.press('Call', 'call');
      }
      await a.press();
      await until(() => b.state.view.state === 'incoming');
      assert.equal(b.state.view.relayOffered, offer);
      assert.deepEqual(await b.press(), { focus: 'visitLinkGardenDecline', rings: callback ? 1 : index + 1 });
      if (choice === 'decline') {
        await b.press('Select', 'decline');
        await until(() => a.state.view.state === 'error');
        assert.ok(clients.every((c) => !c.state.launch));
        await b.press();
        await a.press('Return', 'cancel');
        await a.press();
        continue;
      }
      if (choice === 'once') await b.press('AnswerFallback', 'answer-fallback');
      else await b.press('Answer', 'answer');
      await until(() => clients.every((c) => c.state.launch));
      for (const c of clients) {
        const launch = c.state.launch;
        assert.ok(c.attempt && launch.attempt === c.attempt);
        assert.equal(launch.host, c === a);
        assert.equal(!!launch.profile.pass, choice === 'once');
        assert.ok(!launch.trio && !c.state.view.relay);
        await c.press();
      }
      if (choice === 'unexpected-pass') {
        // Neither household approved a relay. Even a matching attempt
        // cannot insert a relay grant after these decisions.
        for (const c of clients) {
          const { launch } = c.state;
          await c.press(undefined, 'finished', {
            launch: { ...launch, profile: { ...launch.profile, pass: {} } },
            reject: true,
          });
          delete c.state.launch;
          assert.equal(c.state.view.state, 'error');
          await c.press(c === a ? 'Return' : 'Cancel', 'cancel');
          await c.press();
        }
        continue;
      }
      await openHelpers(clients, completions);
    }
  } finally {
    closeSockets?.();
    for (const child of children) child.stdin.end();
    for (const client of clients) await client.owner?.close();
  }
}
module.exports = { remoteMenus };
