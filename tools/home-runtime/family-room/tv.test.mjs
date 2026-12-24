import test from 'node:test';
import assert from 'node:assert/strict';
import { openTrial } from './trial.mjs';
import { standardPad } from '../visit-fixtures.cjs';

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

test('controller navigation follows rows and needs a fresh press to join, unmute or leave', async (t) => {
  const trial = await openTrial();
  t.after(() => trial.close());
  const page = await trial.participant('Rowan');
  await page.locator('#decline').waitFor();
  await page.evaluate(standardPad);
  const hold = (button) => page.evaluate((index) => window.hold(index), button);
  async function pressPad(button) {
    await hold(-1);
    await hold(button);
  }
  await hold(0);
  await focused(page, 'Decline');
  await pressPad(14);
  await pressPad(12);
  await focused(page, 'Auto');
  await pressPad(15);
  await pressPad(0);
  await focused(page, 'Direct');
  await pressPad(13);
  await focused(page, 'Audio only');
  await pressPad(0);
  await connected(page, 1);
  await hold(0);
  await focused(page, 'Unmute');
  await pressPad(0);
  await focused(page, 'Mute');
  await remote(page, 'BrowserBack', true);
  await focused(page, 'Mute');
  await pressPad(1);
  await page.getByText('Visit ended').waitFor();
  assert.equal(await page.locator('video').count(), 0);
  assert.deepEqual(trial.errors, []);
});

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
  await press(owner, 'ArrowRight', 'ArrowRight', 'Enter', 'ArrowUp');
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

test('a video pause covers current and pending routes until an explicit resume', async (t) => {
  const trial = await openTrial();
  t.after(() => trial.close());
  const owner = await trial.participant('Rowan');
  const guest = await trial.participant('Fern');
  const third = await trial.participant('Ash');
  const button = (page, name) =>
    page.getByRole('button', { name, exact: true });
  await button(owner, 'Audio only').click();
  await connected(owner, 1);
  await button(guest, 'Test mic off').click();
  await button(guest, 'Join with video').click();
  await connected(guest, 2);
  assert.equal(await button(owner, 'Pause video').count(), 0);
  assert.equal(await button(guest, 'Pause video').count(), 1);

  await button(guest, 'Mute').click();

  // Hold the replacement room before commit so both routes are live.
  await guest.evaluate(() => {
    // An unpublished copy must not start a disabled source during setup.
    window.unexpected = [];
    const clone = MediaStream.prototype.clone;
    const enabled = Object.getOwnPropertyDescriptor(
      MediaStreamTrack.prototype,
      'enabled',
    );
    MediaStream.prototype.clone = function () {
      const copy = clone.call(this);
      for (const track of copy.getTracks()) {
        const source = this.getTracks().find((t) => t.kind === track.kind);
        Object.defineProperty(track, 'enabled', {
          get: enabled.get,
          set(value) {
            if (value && !source.enabled) unexpected.push(track.kind);
            enabled.set.call(this, value);
          },
        });
      }
      return copy;
    };
    window.published = [];
    for (const method of ['addTransceiver', 'addTrack']) {
      const original = RTCPeerConnection.prototype[method];
      RTCPeerConnection.prototype[method] = function (track, ...args) {
        if (track instanceof MediaStreamTrack)
          published.push({ track, initial: track.enabled });
        return original.call(this, track, ...args);
      };
    }
    const send = WebSocket.prototype.send;
    WebSocket.prototype.send = function (data) {
      if (this.url.endsWith('/room') && JSON.parse(data).type === 'ready') {
        window.release = () => send.call(this, data);
        WebSocket.prototype.send = send;
      } else send.call(this, data);
    };
  });
  const active = () =>
    guest.evaluate(() => [
      document.querySelector('video').srcObject.getVideoTracks()[0].enabled,
      ...published
        .filter(
          ({ track }) => track.kind === 'video' && track.readyState === 'live',
        )
        .map(({ track }) => track.enabled),
    ]);
  const attached = () =>
    guest.evaluate(() =>
      published
        .filter(({ track }) => track.readyState === 'live')
        .map(({ track, initial }) => [track.kind, initial])
        .sort(),
    );
  await button(third, 'Audio only').click();
  await guest.waitForFunction(() => !!window.release);
  assert.deepEqual(await active(), [true, true]);
  assert.deepEqual(await attached(), [
    ['audio', false],
    ['video', true],
  ]);
  await press(guest, 'ArrowRight');
  await focused(guest, 'Pause video');
  await remote(guest, 'Select');
  await focused(guest, 'Resume video');
  assert.deepEqual(await active(), [false, false]);
  await remote(guest, 'Select', true);
  await guest.evaluate(() => window.release());
  await connected(guest, 3);
  await button(guest, 'Unmute').click();
  assert.deepEqual(await active(), [false, false]);
  await button(owner, 'Willow').click();
  await guest.locator('main[data-host="Willow"]').waitFor();
  await connected(guest, 3);
  assert.deepEqual(await active(), [false, false]);
  assert.deepEqual(await attached(), [
    ['audio', true],
    ['video', false],
  ]);
  assert.deepEqual(await guest.evaluate(() => unexpected), []);
  await button(guest, 'Resume video').click();
  assert.deepEqual(await active(), [true, true]);
  assert.ok(
    await guest
      .locator('video[aria-label="You"]')
      .evaluate((v) => v.srcObject.getAudioTracks()[0].enabled),
  );
  assert.deepEqual(trial.errors, []);
});
