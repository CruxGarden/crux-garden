import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { WebSocket } from 'ws';
import { gatewayLink } from './gateway-link.mjs';
import { identity } from './contact-link.mjs';
import { openTrial } from './trial.mjs';
import { startTrial } from './server.mjs';

test(
  'manual contact mode closes the old room port and gives each Home a private gateway connection',
  { timeout: 30000 },
  async (t) => {
    const trial = await openTrial(true, { pair: ['Rowan', 'Fern'] });
    t.after(() => trial.close());
    assert.ok(trial.gateway?.url.startsWith('wss://127.0.0.1:'));
    const insecure = new WebSocket(
      trial.origin.replace('http:', 'ws:') + '/room',
      { origin: trial.origin },
    );
    await assert.rejects(once(insecure, 'open'));
    const a = await trial.participant('Rowan'),
      b = await trial.participant('Fern');
    const paths = [];
    for (const p of [a, b]) {
      p.on('websocket', (s) => paths.push(s.url()));
      await p.getByText('Codes match').click();
    }
    for (const p of [a, b])
      await p.getByText('Audio only', { exact: true }).waitFor();
    assert.equal(new Set(paths).size, 2);
    for (const path of paths) {
      assert.ok(path.startsWith('ws://127.0.0.1:'));
      const stranger = new WebSocket(path, { origin: 'http://127.0.0.1:1' });
      await assert.rejects(once(stranger, 'open'));
    }
    for (const p of [a, b])
      await p.getByText('Audio only', { exact: true }).click();
    for (const p of [a, b]) await p.locator('video').nth(1).waitFor();
    const previous = paths.slice();
    const resumed = b.waitForEvent('websocket', { timeout: 5000 });
    trial.disconnect('Fern');
    const again = await resumed;
    assert.ok(previous.includes(again.url()));
    await b.waitForFunction(
      () =>
        document
          .querySelector('[role=status]')
          .textContent.startsWith('Connected') &&
        document.querySelectorAll('video').length === 2,
    );
    assert.deepEqual(trial.errors, []);
  },
);

test('a substituted gateway certificate fails before the local socket opens', async (t) => {
  const server = await startTrial({ secure: true });
  t.after(() => server.close());
  const link = await gatewayLink(server.origin, [
    { ...server.gateway, cert: identity('Gateway').cert },
  ]);
  t.after(() => link.close());
  const ws = new WebSocket(link.urls[0], { origin: server.origin });
  t.after(() => ws.terminate());
  await assert.rejects(once(ws, 'open'));
  assert.equal(server.room.members.size, 0);
});
