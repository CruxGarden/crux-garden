import test from 'node:test';
import assert from 'node:assert/strict';
import { openTrial } from './trial.mjs';
import { setTimeout as delay } from 'node:timers/promises';
const click = (p, label) =>
  p.getByRole('button', { name: label, exact: true }).click();
async function media(page, host, count, videoCount) {
  try {
    await page.waitForFunction(
      ({ host, count, videoCount }) => {
        const tiles = [...document.querySelectorAll('video')];
        return (
          document.querySelector('main')?.dataset.host === host &&
          document
            .querySelector('[role=status]')
            .textContent.startsWith('Connected') &&
          tiles.length === count &&
          tiles.every((v) => v.srcObject?.getAudioTracks().length === 1) &&
          tiles.filter(
            (v) => v.srcObject?.getVideoTracks().length && v.videoWidth > 0,
          ).length === videoCount
        );
      },
      { host, count, videoCount },
    );
  } catch {
    throw Error(
      'Expected ' +
        host +
        ' with ' +
        count +
        ' people. ' +
        (await page.locator('main').innerText()),
    );
  }
}
test(
  'one room retains consent across joins, a move, host loss and removal',
  { timeout: 110000 },
  async (t) => {
    const trial = await openTrial();
    t.after(() => trial.close());
    const ticket = trial.invite('Rowan');
    const a = await trial.participant('Rowan', ticket);
    await a.locator('#decline').waitFor();
    const reused = await trial.participant('Rowan', ticket);
    await reused.getByText('Invitation closed').waitFor();
    const b = await trial.participant('Birch');
    const c = await trial.participant('Willow');
    const d = await trial.participant('Fern');
    const pages = [a, b, c, d];
    for (const page of pages) {
      await page.locator('#decline').waitFor();
      assert.equal(await page.locator('video').count(), 0);
      assert.equal(
        await page.evaluate(() => document.activeElement.id),
        'decline',
      );
    }
    await a.keyboard.press('ArrowRight');
    await a.keyboard.press('ArrowRight');
    await a.keyboard.press('Enter');
    await media(a, 'Direct', 1, 1);
    await click(b, 'Test mic off');
    await click(b, 'Join with video');
    const group = (n, h, v) =>
      Promise.all(pages.slice(0, n).map((p) => media(p, h, n, v)));
    await group(2, 'Direct', 2);
    await click(b, 'Mute');
    await click(c, 'Audio only');
    await group(3, 'Birch', 2);
    await click(d, 'Join with video');
    await group(4, 'Birch', 3);
    await click(a, 'Willow');
    await group(4, 'Willow', 3);
    assert.equal(
      await b
        .locator('video')
        .first()
        .evaluate((v) => v.srcObject.getAudioTracks()[0].enabled),
      false,
    );
    assert.equal(
      await c
        .locator('video')
        .first()
        .evaluate((v) => v.srcObject.getVideoTracks().length),
      0,
    );
    const host = trial.hosts.find((h) => h.id === 'Willow');
    process.kill(host.pid, 'SIGKILL');
    await host.closed;
    await group(4, 'Birch', 3);
    await click(a, 'Manage people');
    await click(a, 'Remove Fern');
    await d.getByText('Invitation closed').waitFor();
    await group(3, 'Birch', 2);
    assert.equal(await d.locator('video').count(), 0);
    await click(a, 'Direct');
    await group(3, 'Direct', 2);
    await c.keyboard.press('Escape');
    await group(2, 'Direct', 2);
    for (const p of [a, b]) await p.keyboard.press('Escape');
    for (const p of [a, b, c]) {
      await p.getByText('Visit ended').waitFor();
      assert.equal(await p.locator('video').count(), 0);
    }
    await delay(200);
    assert.equal(trial.room.members.size, 0);
    assert.deepEqual(trial.errors, []);
  },
);

test(
  'a hosting participant can hang up, a guest can decline and direct-only is respected',
  { timeout: 80000 },
  async (t) => {
    const trial = await openTrial();
    t.after(() => trial.close());
    const pages = [];
    for (const name of ['Rowan', 'Birch', 'Willow', 'Fern']) {
      const page = await trial.participant(name);
      pages.push(page);
      await click(page, 'Join with video');
      await media(
        page,
        pages.length < 3 ? 'Direct' : 'Birch',
        pages.length,
        pages.length,
      );
    }
    const [a, b, c, d] = pages;
    await b.keyboard.press('Escape');
    await Promise.all([a, c, d].map((p) => media(p, 'Birch', 3, 3)));
    assert.equal(trial.room.members.has('Birch'), false);
    const e = await trial.participant('Cedar');
    await click(e, 'Decline');
    await e.getByText('Visit ended').waitFor();
    assert.equal(trial.room.members.size, 3);
    const f = await trial.participant('Ash');
    await click(f, 'Direct');
    await click(f, 'Audio only');
    const remaining = [a, c, d, f];
    await Promise.all(remaining.map((p) => media(p, 'Direct', 4, 3)));
    await click(a, 'Willow');
    await a.getByText(/No permitted connection/).waitFor();
    assert.equal(trial.room.current.host, 'Direct');
    assert.equal(trial.room.pending, null);
    assert.deepEqual(trial.errors, []);
  },
);

test(
  'one guest can rule out Birch even during a manual move and a Willow outage',
  { timeout: 70000 },
  async (t) => {
    const trial = await openTrial();
    t.after(() => trial.close());
    const pages = [];
    for (const name of ['Rowan', 'Birch', 'Fern']) {
      const page = await trial.participant(name);
      pages.push(page);
      if (name === 'Fern') {
        await click(page, 'Willow only');
        assert.equal(await page.locator('video').count(), 0);
      }
      await click(page, 'Join with video');
      await media(
        page,
        pages.length < 3 ? 'Direct' : 'Willow',
        pages.length,
        pages.length,
      );
    }
    const [owner, , guest] = pages;
    assert.deepEqual(trial.room.members.get('Fern').allowed, ['Willow']);
    await click(owner, 'Birch');
    await owner.getByText(/No permitted connection/).waitFor();
    assert.equal(trial.room.current.host, 'Willow');
    assert.equal(trial.room.pending, null);
    const host = trial.hosts.find((h) => h.id === 'Willow');
    process.kill(host.pid, 'SIGKILL');
    await host.closed;
    for (const p of pages) await media(p, 'Direct', 3, 3);
    assert.equal(trial.room.current.host, 'Direct');
    assert.equal(
      await guest
        .locator('video')
        .first()
        .evaluate((v) => v.srcObject.getAudioTracks()[0].enabled),
      false,
    );
    // Inject a bad control decision. Local approval still applies, even
    // if the controller fails to apply the common host policy.
    await guest.evaluate(() => {
      window.localTracks = document
        .querySelector('video')
        .srcObject.getTracks();
    });
    trial.room.members.get('Fern').send({
      type: 'prepare',
      members: trial.room.roster(),
      host: 'Birch',
      epoch: trial.room.current.epoch + 1,
    });
    await guest.getByText(/Unapproved media route/).waitFor();
    assert.equal(await guest.locator('video').count(), 0);
    assert.ok(
      await guest.evaluate(() =>
        window.localTracks.every((track) => track.readyState === 'ended'),
      ),
    );
    assert.deepEqual(trial.errors, []);
  },
);

test(
  'eight participants see the same roster after a planned move and a real host crash',
  { timeout: 120000 },
  async (t) => {
    const trial = await openTrial();
    t.after(() => trial.close());
    const pages = [];
    const order = [
      'Rowan',
      'Birch',
      'Willow',
      'Fern',
      'Cedar',
      'Ash',
      'Larch',
      'Hazel',
    ];
    async function confirm(host) {
      const expected = pages.length;
      await Promise.all(
        pages.map(async (page, i) => {
          await media(page, host, expected, expected - 1);
          const labels = await page
            .locator('video')
            .evaluateAll((nodes) =>
              nodes.map((v) => v.getAttribute('aria-label')),
            );
          assert.deepEqual(labels, [
            'You',
            ...order.slice(0, expected).filter((_, j) => j !== i),
          ]);
        }),
      );
    }
    for (const name of order) {
      const page = await trial.participant(name);
      pages.push(page);
      await click(page, pages.length === 1 ? 'Audio only' : 'Join with video');
      await confirm(pages.length < 3 ? 'Direct' : 'Birch');
    }
    const move = Date.now();
    await click(pages[0], 'Willow');
    await confirm('Willow');
    t.diagnostic('All eight saw Willow in ' + (Date.now() - move) + ' ms');
    const crash = Date.now();
    process.kill(trial.hosts.find((h) => h.id === 'Willow').pid, 'SIGKILL');
    await confirm('Birch');
    t.diagnostic(
      'All eight saw Birch after host loss in ' + (Date.now() - crash) + ' ms',
    );
    assert.deepEqual(trial.errors, []);
  },
);
