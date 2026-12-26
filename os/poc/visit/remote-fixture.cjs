// Test-only controller for two offscreen Home choosers. Keep profiles on the
// private pipe to check_pair.py. Never log a code, contact, track or token.
'use strict';
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const { once } = require('node:events');

async function remotePair(binary, clients, until, port, exerciseRelay) {
  const completions = createInterface({ input: process.stdin })[Symbol.asyncIterator]();
  const children = [];
  try {
    for (const [index, client] of clients.entries()) {
      const child = spawn(binary, [], {
        env: {
          ...process.env,
          CG_TV_TEST_CONTROL: process.env.CG_TV_TEST_SOCKET_DIR + '/' + index,
          CG_TV_TEST_GROUP_PORT: String(port),
          QT_FORCE_STDERR_LOGGING: '1',
          QT_QPA_PLATFORM: 'offscreen',
          QT_QUICK_BACKEND: 'software',
          QT_QUICK_CONTROLS_STYLE: 'Basic',
        },
        stdio: ['pipe', 'pipe', 'inherit'],
      });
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
          await client.owner.action(action);
        }
        return { focus, rings };
      };
      await client.restart();
      await client.press('Local');
      await client.press('Pair');
      await client.press('Enable', 'enable');
      await client.press();
    }

    const [a, b] = clients;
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
      assert.deepEqual(await b.press(), { focus: 'visitLinkGardenDecline', rings: index + 1 });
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
      assert.equal((await completions.next()).value, 'finished');
      for (const c of clients) {
        await c.press(undefined, 'finished', { finish: true });
        delete c.state.launch;
        assert.equal(c.state.view.state, 'idle');
        assert.equal(c.state.view.relay, false);
        assert.equal((await c.press()).focus, 'visitLinkStatus');
      }
    }
  } finally {
    for (const child of children) child.stdin.end();
    for (const client of clients) client.owner?.close();
  }
}
module.exports = { remotePair };
