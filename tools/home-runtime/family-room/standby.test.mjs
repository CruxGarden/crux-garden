import test from 'node:test';
import assert from 'node:assert/strict';
import { openTrial } from './trial.mjs';

const click = (page, name) =>
  page.getByRole('button', { name, exact: true }).click();
async function family(t, choices, policy = 'Hosted', paired = false) {
  const ids = ['Rowan', 'Fern', 'Ash'].slice(0, choices.length);
  const trial = await openTrial(true, {
    standby: true,
    pair: paired ? ids : undefined,
  });
  t.after(() => trial.close());
  const pages = [];
  const reviewed = paired
    ? await Promise.all(ids.map((id) => trial.participant(id)))
    : [];
  for (const page of reviewed) await click(page, 'Codes match');
  for (const [i, approve] of choices.entries()) {
    const page = reviewed[i] ?? (await trial.participant(ids[i]));
    if (i === 2) await click(page, 'Test mic off');
    await click(page, policy);
    if (approve) await click(page, 'Allow Willow to take over');
    await click(page, i === 1 ? 'Join with video' : 'Audio only');
    pages.push(page);
    await connected(
      page,
      policy === 'Direct' ? 'Direct' : 'Birch',
      pages.length,
    );
  }
  return { ...trial, pages };
}
async function connected(page, host, count) {
  await page.waitForFunction(
    ([host, count]) =>
      document.querySelector('main')?.dataset.host === host &&
      document
        .querySelector('[role=status]')
        .textContent.startsWith('Connected') &&
      document.querySelectorAll('video').length === count,
    [host, count],
  );
}
test(
  'all three approve Willow, survive the primary gateway and media process dying and retain only their original privileges',
  { timeout: 65000 },
  async (t) => {
    const trial = await family(t, [true, true, true]);
    const [owner, video, guest] = trial.pages;
    await click(guest, 'Mute');
    for (const p of trial.pages) await p.getByText(/Willow ready/).waitFor();
    await trial.crash();
    for (const p of trial.pages) {
      await connected(p, 'Willow', 3);
      await p.waitForFunction(
        () =>
          [...document.querySelectorAll('video')].filter(
            (v) => v.videoWidth > 0,
          ).length === 1,
      );
    }
    assert.equal(
      await guest
        .locator('video')
        .first()
        .evaluate((v) => v.srcObject.getAudioTracks()[0].enabled),
      false,
    );
    assert.equal(
      await video.getByRole('button', { name: 'Manage people' }).count(),
      0,
    );
    await click(owner, 'Direct');
    await owner.getByText(/No permitted connection/).waitFor();
    await click(owner, 'Manage people');
    await click(owner, 'Remove Ash');
    await guest.getByText('Invitation closed').waitFor();
    await connected(owner, 'Willow', 2);
    assert.deepEqual(trial.errors, []);
  },
);

test(
  'a late guest declining standby cancels the old roster for everyone',
  { timeout: 45000 },
  async (t) => {
    const trial = await family(t, [true, true, false]);
    for (const page of trial.pages) {
      await connected(page, 'Birch', 3);
      assert.doesNotMatch(
        await page.getByRole('status').innerText(),
        /Willow ready/,
      );
    }
    const streams = await Promise.all(
      trial.pages.map((page) =>
        page
          .locator('video')
          .first()
          .evaluateHandle((v) => v.srcObject),
      ),
    );
    await trial.crash();
    for (const [i, page] of trial.pages.entries()) {
      await page.getByText('Connection closed', { exact: true }).waitFor();
      assert.equal(
        await streams[i].evaluate((stream) =>
          stream.getTracks().every((track) => track.readyState === 'ended'),
        ),
        true,
      );
    }
    assert.deepEqual(trial.errors, []);
  },
);

test(
  'a removed guest cannot follow the remaining participants to Willow',
  { timeout: 45000 },
  async (t) => {
    const trial = await family(t, [true, true, true]);
    const [owner, peer, guest] = trial.pages;
    for (const page of trial.pages)
      await page.getByText(/Willow ready/).waitFor();
    await click(owner, 'Manage people');
    await click(owner, 'Remove Ash');
    await guest.getByText('Invitation closed').waitFor();
    for (const page of [owner, peer]) {
      await connected(page, 'Birch', 2);
      await page.getByText(/Willow ready/).waitFor();
    }
    await trial.crash();
    for (const page of [owner, peer]) await connected(page, 'Willow', 2);
    assert.equal(await guest.locator('video').count(), 0);
    assert.deepEqual(trial.errors, []);
  },
);

test(
  'permission to recover control never enables forwarding for a direct-only pair',
  { timeout: 45000 },
  async (t) => {
    const trial = await family(t, [true, true], 'Direct');
    for (const page of trial.pages)
      await page.getByText(/Willow ready/).waitFor();
    await trial.crash();
    for (const page of trial.pages) {
      await connected(page, 'Direct', 2);
      await page.getByText(/Willow ready/).waitFor({ state: 'detached' });
    }
    await click(trial.pages[0], 'Willow');
    await trial.pages[0].getByText(/No permitted connection/).waitFor();
    assert.deepEqual(trial.errors, []);
  },
);

test(
  'a delayed standby offer cannot undo an organizer removal during a split',
  { timeout: 40000 },
  async (t) => {
    const trial = await family(t, [true, true, true]);
    const [owner, peer, guest] = trial.pages;
    for (const p of trial.pages) await p.getByText(/Willow ready/).waitFor();
    // The owner's last removal has not reached the gateway. Simulate an
    // in-flight offer arriving on that same socket before it disconnects.
    await owner.evaluate(() => {
      const send = WebSocket.prototype.send;
      WebSocket.prototype.send = function (data) {
        if (this.url.endsWith('/room') && JSON.parse(data).type === 'remove') {
          this.dispatchEvent(
            new MessageEvent('message', {
              data: JSON.stringify({ type: 'standby', ticket: 'stale' }),
            }),
          );
          WebSocket.prototype.send = send;
          return;
        }
        return send.call(this, data);
      };
    });
    await click(owner, 'Manage people');
    await click(owner, 'Remove Ash');
    assert.doesNotMatch(
      await owner.getByRole('status').innerText(),
      /Willow ready/,
    );
    await trial.crash();
    for (const p of [owner, peer, guest]) {
      await p.getByText(/^(Invitation closed|Connection closed)$/).waitFor();
      assert.equal(await p.locator('video').count(), 0);
    }
    assert.deepEqual(trial.errors, []);
  },
);

for (const policy of ['Hosted', 'Direct']) {
  test(
    policy +
      ' callers can decline a planned gateway switch, then unanimously move control once',
    { timeout: 45000 },
    async (t) => {
      const trial = await family(t, [true, true, true], policy, true);
      const [owner, video, guest] = trial.pages;
      const ask = 'Ask to switch control to Willow';
      const yes = 'Switch control';
      const no = 'Keep Birch';
      const button = (p, name) => p.getByRole('button', { name, exact: true });
      for (const p of trial.pages) await p.getByText(/Willow ready/).waitFor();
      assert.equal(await button(owner, ask).count(), 1);
      assert.equal(await button(guest, ask).count(), 0);
      await click(video, 'Pause video');
      await click(guest, 'Mute');
      const epoch = Number(
        await owner.locator('main').getAttribute('data-epoch'),
      );
      await click(owner, ask);
      await owner.locator('#keep-control:focus').waitFor();
      await click(owner, yes);
      await click(guest, yes);
      await click(video, no);
      for (const p of trial.pages) {
        await button(p, no).waitFor({ state: 'detached' });
        assert.equal(
          Number(await p.locator('main').getAttribute('data-epoch')),
          epoch,
        );
        await connected(p, policy === 'Direct' ? 'Direct' : 'Birch', 3);
      }
      await click(owner, ask);
      for (const p of trial.pages) await click(p, yes);
      for (const p of trial.pages) {
        await p.waitForFunction(
          (epoch) =>
            Number(document.querySelector('main').dataset.epoch) > epoch,
          epoch,
        );
        await connected(p, policy === 'Direct' ? 'Direct' : 'Willow', 3);
        await p.getByText(/Control by Willow/).waitFor();
        assert.equal(await button(p, ask).count(), 0);
        assert.equal(await button(p, no).count(), 0);
      }
      await click(video, 'Open chat');
      await click(guest, 'Open chat');
      await video.getByText('To Ash', { exact: true }).waitFor();
      await video
        .getByRole('textbox', { name: 'Message' })
        .fill('After switching');
      await click(video, 'Send');
      await guest.getByRole('log').getByText('After switching').waitFor();
      assert.equal(await button(video, 'Resume video').count(), 1);
      assert.equal(await button(guest, 'Unmute').count(), 1);
      assert.deepEqual(trial.errors, []);
    },
  );
}
