import assert from 'node:assert/strict';
import test from 'node:test';
import { randomBytes } from 'node:crypto';
import { createContact, verified } from './contacts.mjs';
import { openTrial } from './trial.mjs';

const click = (p, name) => p.getByRole('button', { name, exact: true }).click();

test('a removal proof names one guest in one session at one gateway', () => {
  const owner = createContact('Rowan');
  const gateway = 'wss://127.0.0.1:4001/room';
  const secret = () => randomBytes(32).toString('base64url');
  const nonce = secret();
  const request = { id: 'Rowan', dismiss: secret(), epoch: 2, target: 'Ash' };
  const proof = owner.prove(gateway, nonce, request);
  const accepts = (override, url = gateway, challenge = nonce) =>
    verified(owner.pin, url, challenge, request.id, {
      ...request,
      proof,
      ...override,
    });
  assert.ok(accepts({}));
  for (const changed of [
    { id: 'Fern' },
    { target: 'Fern' },
    { epoch: 3 },
    { dismiss: secret() },
    { ticket: secret() },
    { resume: request.dismiss },
    { proof: createContact('Fern').prove(gateway, nonce, request) },
  ])
    assert.equal(accepts(changed), false);
  assert.equal(accepts({}, gateway, secret()), false);
  assert.equal(accepts({}, 'wss://127.0.0.1:4002/room'), false);
});

async function group(t) {
  const pair = ['Rowan', 'Fern', 'Ash'];
  const trial = await openTrial(true, { pair, standby: true });
  t.after(() => trial.close());
  const pages = [];
  for (const id of pair) pages.push(await trial.participant(id));
  for (const page of pages) await click(page, 'Codes match');
  for (const p of pages) {
    await click(p, 'Direct');
    await click(p, 'Allow Willow to take over');
    if (p === pages[2]) await click(p, 'Test mic off');
    await click(p, p === pages[2] ? 'Join with video' : 'Audio only');
  }
  for (const p of pages) {
    await p.getByText(/Willow ready/).waitFor();
    await p.locator('main[data-host=Direct] video').nth(2).waitFor();
  }
  const stream = await pages[2]
    .locator('video')
    .first()
    .evaluateHandle((v) => v.srcObject);
  return { trial, pages, stream };
}

test(
  'a lost organizer removal is delivered independently without switching media or restoring a guest on takeover',
  { timeout: 40000 },
  async (t) => {
    const {
      trial,
      pages: [a, b, c],
      stream,
    } = await group(t);
    // Keep the original WebSocket and all media open, lose its removal action.
    const paths = [];
    a.on('websocket', (s) => paths.push(s.url()));
    await a.evaluate(() => {
      const original = WebSocket.prototype.send;
      WebSocket.prototype.send = function (data) {
        if (typeof data === 'string' && JSON.parse(data).type === 'remove')
          return;
        return original.call(this, data);
      };
    });
    await click(a, 'Manage people');
    await click(a, 'Remove Ash');
    await c.getByText('Invitation closed').waitFor({ timeout: 5500 });
    assert.equal(paths.length, 1);
    assert.ok(
      await stream.evaluate((s) =>
        s.getTracks().every((t) => t.readyState === 'ended'),
      ),
    );
    for (const p of [a, b]) {
      await p.getByText(/Willow ready/).waitFor();
      await p.waitForFunction(
        () => document.querySelectorAll('video').length === 2,
      );
    }
    await trial.crash();
    for (const p of [a, b]) {
      await p.getByText(/Willow ready/).waitFor({ state: 'detached' });
      await p.locator('main[data-host=Direct] video').nth(1).waitFor();
      assert.equal(await p.locator('video[aria-label=Ash]').count(), 0);
    }
    assert.deepEqual(trial.errors, []);
  },
);

test(
  'a one-way control split stops capture even with incoming pings and working direct media',
  { timeout: 30000 },
  async (t) => {
    const {
      trial,
      pages: [a, b, c],
      stream,
    } = await group(t);
    assert.ok(
      await stream.evaluate((s) => s.getTracks().every((t) => t.enabled)),
    );
    await c.evaluate(() => {
      const original = WebSocket.prototype.send;
      window.lostReplies = 0;
      // Keep receiving pings. Simulate a path with no shutdown signal
      // by suppressing the gateway's close event, independently of timing.
      WebSocket.prototype.send = function (data) {
        if (typeof data === 'string' && JSON.parse(data).type === 'pong') {
          this.onclose = null;
          window.lostReplies++;
          return;
        }
        return original.call(this, data);
      };
    });
    await c.getByText('Connection closed').waitFor({ timeout: 7600 });
    assert.ok(await c.evaluate(() => window.lostReplies >= 2));
    assert.ok(
      await stream.evaluate((s) =>
        s.getTracks().every((t) => t.readyState === 'ended'),
      ),
    );
    for (const p of [a, b]) {
      await p.getByText(/Willow ready/).waitFor();
      await p.waitForFunction(
        () => document.querySelectorAll('video').length === 2,
      );
      assert.equal(await p.locator('main').getAttribute('data-host'), 'Direct');
    }
    assert.deepEqual(trial.errors, []);
  },
);
