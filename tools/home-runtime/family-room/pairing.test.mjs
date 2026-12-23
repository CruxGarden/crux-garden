import assert from 'node:assert/strict';
import test from 'node:test';
import { openTrial } from './trial.mjs';

const click = (p, name) => p.getByRole('button', { name, exact: true }).click();
async function start(t, pair, standby = false) {
  const trial = await openTrial(true, { pair, standby });
  t.after(() => trial.close());
  const pages = [];
  for (const name of pair) pages.push(await trial.participant(name));
  for (const page of pages) {
    await page.waitForFunction(() => document.querySelector('button'));
    assert.ok(
      await page.getByRole('button', { name: 'Codes match' }).count(),
      'expect contact review before the call controls',
    );
    assert.equal(await page.locator(':focus').innerText(), 'Cancel');
  }
  return { ...trial, pages };
}

test(
  'both Homes confirm the same code before admission and either can withdraw without enabling devices',
  { timeout: 40000 },
  async (t) => {
    const trial = await start(t, ['Rowan', 'Fern']);
    const [a, b] = trial.pages;
    const code = await a.locator('output').innerText();
    assert.match(code, /^\d{3} \d{3} \d{3}$/);
    assert.equal(await b.locator('output').innerText(), code);
    assert.throws(() => trial.invite('Fern'));
    await a.keyboard.press('ArrowRight');
    await a.keyboard.press('Enter');
    await a.getByText('Waiting for everyone').waitFor();
    assert.equal(await a.locator('video').count(), 0);
    assert.equal(trial.room.members.size, 0);
    assert.throws(() => trial.invite('Rowan'));
    await click(b, 'Codes match');
    for (const p of trial.pages) {
      await p.getByRole('button', { name: 'Audio only' }).waitFor();
      assert.equal(await p.locator(':focus').innerText(), 'Decline');
      assert.equal(await p.locator('video').count(), 0);
    }
    await click(a, 'Audio only');
    await click(b, 'Join with video');
    for (const p of trial.pages) await p.locator('video').nth(1).waitFor();
    const streams = await Promise.all(
      trial.pages.map((p) =>
        p
          .locator('video')
          .first()
          .evaluateHandle((v) => v.srcObject),
      ),
    );
    await click(b, 'Forget group');
    assert.equal(await b.locator(':focus').innerText(), 'Keep');
    await click(b, 'Forget and leave');
    for (const [i, p] of trial.pages.entries()) {
      await p.locator('video').first().waitFor({ state: 'detached' });
      assert.ok(
        await streams[i].evaluate((s) =>
          s.getTracks().every((track) => track.readyState === 'ended'),
        ),
      );
    }
    assert.throws(() => trial.invite('Fern'));
    assert.throws(() => trial.invite('Rowan'));
    assert.equal(trial.room.members.size, 0);
    assert.deepEqual(trial.errors, []);
  },
);

test(
  'Back while another Home is waiting cancels the entire pending invitation',
  { timeout: 25000 },
  async (t) => {
    const trial = await start(t, ['Rowan', 'Fern', 'Ash']);
    const [a, b] = trial.pages;
    await click(a, 'Codes match');
    await a.getByText('Waiting for everyone').waitFor();
    await b.keyboard.press('Escape');
    for (const page of trial.pages)
      await page.getByText('Connection cancelled').waitFor();
    assert.equal(trial.room.members.size, 0);
    assert.throws(() => trial.invite('Rowan'));
    assert.deepEqual(trial.errors, []);
  },
);

test(
  'unconfirmed and mistyped group codes grant no invitations',
  { timeout: 20000 },
  async (t) => {
    const trial = await start(t, ['Rowan', 'Fern']);
    const [a, b] = trial.pages;
    const wrong = (await a.locator('output').innerText()) + '0';
    assert.equal(
      await a.evaluate((value) => window.contactTrial('confirm', value), wrong),
      false,
    );
    for (const page of [a, b])
      await page.getByText('Connection cancelled').waitFor();
    assert.throws(() => trial.invite('Rowan'));
    assert.throws(() => trial.invite('Fern'));
  },
);

test(
  'a third Home can forget the group without ending the other two guests’ call',
  { timeout: 45000 },
  async (t) => {
    const trial = await start(t, ['Rowan', 'Fern', 'Ash']);
    const [a, b, c] = trial.pages;
    for (const page of trial.pages) await click(page, 'Codes match');
    for (const page of trial.pages) await click(page, 'Audio only');
    for (const page of trial.pages)
      await page.locator('video').nth(2).waitFor();
    await click(c, 'Forget group');
    await c.keyboard.press('Escape');
    await c.locator('video').nth(2).waitFor();
    await click(c, 'Forget group');
    await click(c, 'Forget and leave');
    for (const page of [a, b])
      await page.waitForFunction(
        () =>
          document.querySelectorAll('video').length === 2 &&
          document
            .querySelector('[role=status]')
            .textContent.startsWith('Connected'),
      );
    assert.equal(await c.locator('video').count(), 0);
    assert.throws(() => trial.invite('Ash'));
    assert.deepEqual([...trial.room.members.keys()], ['Rowan', 'Fern']);
    assert.deepEqual(trial.errors, []);
  },
);

test(
  'approved Homes recover through the agreed backup and can withdraw there',
  { timeout: 40000 },
  async (t) => {
    const trial = await start(t, ['Rowan', 'Fern', 'Ash'], true);
    const [owner, b, guest] = trial.pages;
    for (const page of trial.pages) await click(page, 'Codes match');
    for (const page of trial.pages) {
      await click(page, 'Hosted');
      await click(page, 'Allow Willow to take over');
      await click(page, page === b ? 'Join with video' : 'Audio only');
    }
    for (const page of trial.pages)
      await page.waitForFunction(
        () =>
          document.querySelectorAll('video').length === 3 &&
          document
            .querySelector('[role=status]')
            .textContent.includes('Willow ready'),
      );
    await trial.crash();
    for (const page of trial.pages)
      await page.locator('main[data-host=Willow]').waitFor();
    await click(owner, 'Forget group');
    await click(owner, 'Forget and leave');
    await owner.getByText('Group forgotten').waitFor();
    assert.throws(() => trial.invite('Rowan'));
    for (const page of [b, guest]) {
      await page.waitForFunction(
        () =>
          document.querySelectorAll('video').length === 2 &&
          document
            .querySelector('[role=status]')
            .textContent.startsWith('Connected'),
      );
      assert.equal(
        await page.getByRole('button', { name: 'Manage people' }).count(),
        0,
      );
    }
    assert.deepEqual(trial.errors, []);
  },
);

test(
  'closing one pending screen cancels the other screens',
  { timeout: 20000 },
  async (t) => {
    const trial = await start(t, ['Rowan', 'Fern']);
    const [a, b] = trial.pages;
    await click(a, 'Codes match');
    await b.close();
    await a.getByText('Connection cancelled').waitFor();
    assert.throws(() => trial.invite('Fern'));
    assert.deepEqual(trial.errors, []);
  },
);
