// Test-only controller for two offscreen Home choosers. Keep profiles on the
// private pipe to check_pair.py. Never log a code, contact, track or token.
'use strict';
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const { once } = require('node:events');

async function remotePair(binary, clients, until, port) {
  const completions = createInterface({ input: process.stdin })[Symbol.asyncIterator]();
  const children = [];
  try {
    for (const client of clients) {
      const child = spawn(binary, [], {
        env: {
          ...process.env,
          QT_QPA_PLATFORM: 'offscreen',
          QT_QUICK_BACKEND: 'software',
          QT_QUICK_CONTROLS_STYLE: 'Basic',
        },
        stdio: ['pipe', 'pipe', 'inherit'],
      });
      await once(child, 'spawn');
      children.push(child);
      const replies = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
      client.press = async (key, expected) => {
        child.stdin.write(JSON.stringify({ view: client.state.view, key }) + '\n');
        const { value } = await replies.next();
        assert.ok(value, 'Remote chooser exited');
        const { action, focus, rings } = JSON.parse(value);
        assert.equal(action.action, expected);
        if (expected) {
          if (expected === 'call' || expected === 'answer') {
            assert.ok(action.attempt && action.attempt !== client.attempt);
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
    for (let ring = 1; ring <= 3; ring++) {
      await a.press('Call', 'call');
      await a.press();
      await until(() => b.state.view.state === 'incoming');
      assert.deepEqual(await b.press(), { focus: 'visitLinkGardenDecline', rings: ring });
      if (ring === 1) {
        await b.press('Select', 'decline');
        await until(() => a.state.view.state === 'error');
        assert.ok(clients.every((c) => !c.state.launch));
        await b.press();
        await a.press('Return', 'cancel');
        await a.press();
        continue;
      }
      await b.press('Answer', 'answer');
      await until(() => clients.every((c) => c.state.launch));
      for (const c of clients) {
        const launch = c.state.launch;
        assert.ok(launch.attempt === c.attempt && launch.host === (c === a));
        assert.ok(!launch.profile.pass && !launch.trio);
        await c.press();
      }
      const calls = clients.map((c) => c.state.launch);
      process.stdout.write(JSON.stringify({ port, calls }) + '\n');
      // Acknowledge the same attempt only after both helpers have exited.
      assert.equal((await completions.next()).value, 'finished');
      for (const c of clients) {
        await c.owner.action({ action: 'finished', attempt: c.attempt, ok: true });
        delete c.state.launch;
        assert.equal(c.state.view.state, 'idle');
        assert.equal((await c.press()).focus, 'visitLinkStatus');
      }
    }
  } finally {
    for (const child of children) child.stdin.end();
    for (const client of clients) client.owner?.close();
  }
}
module.exports = { remotePair };
