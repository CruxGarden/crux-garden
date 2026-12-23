import test from 'node:test';
import assert from 'node:assert/strict';
import { openTrial } from './trial.mjs';

async function focused(page, label) {
  const button = page.getByRole('button', { name: label, exact: true });
  assert.equal(
    await button.evaluate((node) => {
      const rect = node.getBoundingClientRect();
      return (
        node === document.activeElement &&
        !node.disabled &&
        rect.top >= 0 &&
        rect.bottom <= innerHeight
      );
    }),
    true,
    'Expected visible focus on ' + label,
  );
}

async function press(page, ...keys) {
  for (const key of keys) await page.keyboard.press(key);
}

async function remote(page, key, repeat = false) {
  await page.locator(':focus').dispatchEvent('keydown', { key, repeat });
}

async function connected(page, size) {
  await page.waitForFunction(
    (count) =>
      document
        .querySelector('[role=status]')
        .textContent.startsWith('Connected') &&
      document.querySelectorAll('video').length === count,
    size,
  );
}

test('remote consent requires a fresh activation and arrows follow the invitation rows', async (t) => {
  const trial = await openTrial();
  t.after(() => trial.close());
  const page = await trial.participant('Rowan');
  await page.locator('#decline').waitFor();
  await focused(page, 'Decline');
  await press(page, 'ArrowLeft', 'ArrowUp');
  await focused(page, 'Auto');
  await press(page, 'ArrowRight', 'Enter');
  await focused(page, 'Direct');
  await press(page, 'ArrowDown');
  await focused(page, 'Audio only');
  await remote(page, 'Select', true);
  await remote(page, 'Enter', true);
  assert.equal(await page.locator('video').count(), 0);
  await remote(page, 'Select');
  await connected(page, 1);
  await focused(page, 'Unmute');
  assert.equal(
    await page
      .locator('video')
      .evaluate((v) => v.srcObject.getVideoTracks().length),
    0,
  );
  await page.keyboard.down('Enter');
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await focused(page, 'Mute');
  await remote(page, 'BrowserBack');
  await page.getByText('Visit ended').waitFor();
  assert.equal(await page.locator('video').count(), 0);
  assert.deepEqual(trial.errors, []);
});

test('remote focus survives a route change, arrival and removal without targeting another guest', async (t) => {
  const trial = await openTrial();
  t.after(() => trial.close());
  async function join(name, size) {
    const p = await trial.participant(name);
    await p.locator('#decline').waitFor();
    await press(p, 'ArrowRight', 'ArrowRight', 'Enter');
    await connected(p, size);
    await focused(p, 'Unmute');
    return p;
  }
  const owner = await join('Rowan', 1);
  const guest = await join('Birch', 2);
  await connected(owner, 2);
  await press(owner, 'ArrowDown', 'ArrowRight');
  await focused(owner, 'Birch'); // Current route Direct is disabled.
  await press(owner, 'Enter');
  await owner.locator('main[data-host="Birch"]').waitFor();
  await focused(owner, 'Unmute');
  await press(owner, 'ArrowRight', 'Enter', 'ArrowUp');
  await focused(owner, 'Remove Birch');
  const third = await join('Willow', 3);
  await connected(owner, 3);
  await focused(owner, 'Remove Birch');
  await press(owner, 'Enter');
  await guest.getByText('Invitation closed').waitFor();
  await connected(owner, 2);
  await focused(owner, 'Manage people');
  await press(owner, 'ArrowUp');
  await focused(owner, 'Remove Willow');
  await press(third, 'Escape');
  await connected(owner, 1);
  await focused(owner, 'Manage people');
  assert.deepEqual(trial.errors, []);
});

test('wrapped invitation keeps the video option separate and Back exits without joining', async (t) => {
  const trial = await openTrial();
  t.after(() => trial.close());
  const page = await trial.participant('Rowan');
  await page.setViewportSize({ width: 375, height: 540 });
  await page.locator('#decline').waitFor();
  await page.evaluate(() => document.fonts.ready);
  await press(page, 'ArrowRight', 'ArrowRight');
  await focused(page, 'Audio only');
  await press(page, 'ArrowDown');
  await focused(page, 'Join with video');
  await remote(page, 'Select', true);
  await press(page, 'ArrowUp');
  await focused(page, 'Audio only');
  await press(page, 'Escape');
  await page.getByText('Visit ended').waitFor();
  assert.equal(await page.locator('[role=status]:focus').count(), 1);
  assert.equal(trial.room.members.size, 0);
  assert.deepEqual(trial.errors, []);
});

test('video consent alone never starts the test mic, even on a later route', async (t) => {
  const trial = await openTrial();
  t.after(() => trial.close());
  const page = await trial.participant('Rowan');
  const guest = await trial.participant('Fern');
  await page.evaluate(() => {
    const start = OscillatorNode.prototype.start;
    window.started = 0;
    OscillatorNode.prototype.start = function (...args) {
      window.started++;
      return start.apply(this, args);
    };
  });
  await page.getByText('Join with video').click();
  await connected(page, 1);
  const audio = () =>
    page.evaluate(() => [
      window.started,
      document.querySelector('video').srcObject.getAudioTracks()[0].enabled,
    ]);
  assert.deepEqual(await audio(), [0, false]);
  await guest.getByRole('button', { name: 'Audio only', exact: true }).click();
  await connected(page, 2);
  await page.getByRole('button', { name: 'Willow', exact: true }).click();
  await page.locator('main[data-host=Willow]').waitFor();
  await connected(page, 2);
  assert.deepEqual(await audio(), [0, false]);
  await focused(page, 'Unmute');
  await remote(page, 'Select', true);
  assert.deepEqual(await audio(), [0, false]);
  await remote(page, 'Select');
  await focused(page, 'Mute');
  assert.deepEqual(await audio(), [1, true]);
  await remote(page, 'Select');
  await focused(page, 'Unmute');
  assert.deepEqual(await audio(), [1, false]);
});
