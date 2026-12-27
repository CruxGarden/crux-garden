import assert from 'node:assert/strict';
import test from 'node:test';
import { openTrial } from './trial.mjs';

const button = (p, name) => p.getByRole('button', { name, exact: true });
const log = (p) => p.getByRole('log', { name: 'Call messages' });
const input = (p) => p.getByRole('textbox', { name: 'Message' });
const together = (p, count, host) =>
  p.waitForFunction(
    ([n, h]) =>
      document.querySelectorAll('video').length === n &&
      document.querySelector('main').dataset.host === h &&
      document
        .querySelector('[role=status]')
        .textContent.startsWith('Connected'),
    [count, host],
  );

test(
  'only people who open call chat receive new lines and changing route clears it',
  { timeout: 55000 },
  async (t) => {
    const pair = ['Rowan', 'Fern', 'Ash'];
    const trial = await openTrial(true, { pair, standby: true });
    t.after(async () => {
      await trial.close();
      assert.deepEqual(trial.errors, []);
    });
    const pages = await Promise.all(pair.map((id) => trial.participant(id)));
    const [a, b, c] = pages;
    for (const p of pages) await button(p, 'Codes match').click();
    for (const p of pages) {
      await button(p, 'Allow Willow to take over').click();
      await button(p, 'Audio only').click();
    }
    for (const p of pages) await p.locator('video').nth(2).waitFor();
    await a.getByText(/Willow ready/).waitFor();
    const start = await a.locator('main').getAttribute('data-host');
    assert.equal(await button(a, 'Open chat').count(), 1);
    await button(a, 'Open chat').click();
    await a.getByText('Waiting for another person to open chat.').waitFor();
    await button(b, 'Open chat').click();
    await input(a).fill('First pair only');
    await input(a).press('Enter');
    for (const p of [a, b]) await log(p).getByText('First pair only').waitFor();
    assert.equal(await log(c).count(), 0);
    await input(a).fill('unfinished');
    await button(c, 'Open chat').click();
    await a.getByText(/To .*Ash/).waitFor();
    assert.equal(await input(a).inputValue(), '');
    assert.equal(await log(c).getByText('First pair only').count(), 0);
    await button(c, 'Hello').waitFor();
    assert.equal(await c.locator(':focus').innerText(), 'Close chat');
    await c.keyboard.press('ArrowDown');
    await c.keyboard.press('ArrowLeft');
    await c.keyboard.press('ArrowLeft');
    await c.keyboard.press('ArrowLeft');
    assert.equal(await c.locator(':focus').innerText(), 'Hello');
    await c.keyboard.press('Enter');
    await c.keyboard.press('ArrowRight');
    await c.keyboard.press('ArrowRight');
    await c.keyboard.press('ArrowRight');
    assert.equal(await c.locator(':focus').innerText(), 'Send');
    await c.keyboard.press('Enter');
    for (const p of pages) {
      await log(p).getByText('Hello!').waitFor();
      assert.equal(await button(p, 'Unmute').count(), 1);
    }
    await c.keyboard.press('Escape');
    await log(c).waitFor({ state: 'detached' });
    assert.equal(await c.locator('video').count(), 3);
    await a.getByText('To Fern', { exact: true }).waitFor();
    const next = start === 'Direct' ? 'Birch' : 'Direct';
    await button(a, next).click();
    for (const p of pages) {
      await together(p, 3, next);
      assert.equal(await log(p).count(), 0);
      await button(p, 'Open chat').click();
    }
    await b.getByText(/To .*Ash/).waitFor();
    await input(b).fill('On the new route');
    await button(b, 'Send').click();
    for (const p of pages) {
      await log(p).getByText('On the new route').waitFor();
      assert.equal(await log(p).getByText('Hello!').count(), 0);
    }
    await a.getByText(/Willow ready/).waitFor();
    await trial.crash();
    for (const p of pages) {
      await log(p).waitFor({ state: 'detached' });
      await button(p, 'Open chat').click();
    }
    await c.getByText(/To .*Fern/).waitFor();
    await input(c).fill('After recovery');
    await button(c, 'Send').click();
    for (const p of pages) {
      await log(p).getByText('After recovery').waitFor();
      assert.equal(await log(p).getByText('On the new route').count(), 0);
    }
  },
);

test('a stale or interrupted audience cannot receive a line, even after reopening', async () => {
  const { callChat } = await import('./chat.mjs');
  const names = ['Rowan', 'Ash', 'Fern'];
  const sessions = new Map(
    names.map((id) => [
      id,
      {
        id,
        ws: { readyState: 1, bufferedAmount: 0 },
        packets: [],
        send(message) {
          this.packets.push(message);
        },
      },
    ]),
  );
  const room = { current: { epoch: 7, ids: names }, members: new Set(names) };
  let now = 0;
  const chat = callChat(room, sessions, () => now);
  const [owner, guest, other] = sessions.values();
  const enter = (seat) => {
    seat.key = crypto.randomUUID();
    chat.receive(seat, { type: 'chatOpen', epoch: 7, key: seat.key });
  };
  enter(owner);
  enter(guest);
  const message = {
    type: 'chatSend',
    epoch: 7,
    key: owner.key,
    from: guest.id,
    body: 'Hi',
    audience: owner.packets.at(-1).audience,
  };
  const send = (overrides = {}) =>
    chat.receive(owner, { ...message, ...overrides });
  const lines = (seat) => seat.packets.filter((p) => p.type === 'chatLine');
  enter(other);
  send();
  chat.receive(other, { type: 'chatClose', key: other.key });
  send();
  enter(other);
  send();
  const audience = guest.packets.at(-1).audience;
  for (const body of ['', {}, '  ', 'x\nFail', 'x\u202E', 'x'.repeat(513)])
    send({ body, audience });
  guest.ws.bufferedAmount = 70000;
  send({ audience });
  guest.ws.bufferedAmount = 0;
  for (const p of sessions.values()) assert.equal(lines(p).length, 0);
  send({ audience });
  send({ audience });
  now += 500;
  for (const p of sessions.values())
    assert.deepEqual(lines(p), [
      { type: 'chatLine', key: p.key, from: owner.id, body: 'Hi' },
    ]);
  room.members.delete(guest.id);
  send({ audience });
  chat.reset();
  room.members.add(guest.id);
  send({ audience });
  for (const p of sessions.values()) assert.equal(lines(p).length, 1);
});
