import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openTrial } from './trial.mjs';

const pair = ['Rowan', 'Fern', 'Ash'];
const button = (p, name) => p.getByRole('button', { name, exact: true });

async function enter(trial, ids = pair) {
  const pages = await Promise.all(ids.map((id) => trial.participant(id)));
  for (const page of pages) {
    await button(page, 'Codes match').waitFor();
    assert.equal(await page.locator(':focus').innerText(), 'Cancel');
    assert.equal(await page.locator('video').count(), 0);
    assert.throws(() => trial.invite('Rowan'));
    await button(page, 'Codes match').click();
  }
  for (const page of pages) {
    await button(page, 'Audio only').waitFor();
    assert.equal(await page.locator(':focus').innerText(), 'Decline');
    assert.equal(await page.locator('video').count(), 0);
    for (const label of ['Test mic off', 'Allow Willow to take over'])
      assert.equal(
        await button(page, label).getAttribute('aria-pressed'),
        'false',
      );
  }
  return pages;
}

test(
  'organizer loss preserves the guest call and a new introduction restores only identity',
  { timeout: 50000 },
  async (t) => {
    const profiles = Object.fromEntries(
      pair.map((id) => {
        const path = mkdtempSync(join(tmpdir(), 'cg-restart-'));
        t.after(() => rmSync(path, { recursive: true, force: true }));
        return [id, path];
      }),
    );
    const options = { pair, profiles, standby: true };
    const first = await openTrial(true, options);
    let before;
    try {
      const [owner, ...guests] = await enter(first);
      before = first.invite('Rowan');
      await button(owner, 'Test mic off').click();
      for (const p of [owner, ...guests]) {
        await button(p, 'Hosted').click();
        await button(p, 'Allow Willow to take over').click();
        await button(p, p === owner ? 'Join with video' : 'Audio only').click();
      }
      await owner.getByText(/Willow ready/).waitFor();
      await owner.locator('video').nth(2).waitFor();
      const stream = await owner
        .locator('video')
        .first()
        .evaluateHandle((v) => v.srcObject);
      // A stopped process may leave an incomplete write next to the last
      // committed identity. Never read or promote this as a contact.
      writeFileSync(join(profiles.Rowan, 'trial.json.new'), '{', {
        flag: 'wx',
      });
      await first.crashOrganizer();
      await owner.locator('video').first().waitFor({ state: 'detached' });
      assert.ok(
        await stream.evaluate((s) =>
          s.getTracks().every((t) => t.readyState === 'ended'),
        ),
      );
      assert.throws(() => first.invite('Rowan'));
      for (const p of guests) {
        await p.waitForFunction(
          () =>
            document.querySelectorAll('video').length === 2 &&
            document
              .querySelector('[role=status]')
              .textContent.startsWith('Connected'),
        );
        assert.equal(await button(p, 'Manage people').count(), 0);
        assert.equal(
          await p.locator('main').getAttribute('data-host'),
          'Birch',
        );
      }
      assert.deepEqual(first.errors, []);
    } finally {
      await first.close();
    }

    const path = join(profiles.Rowan, 'trial.json');
    const saved = readFileSync(path, 'utf8');
    const next = await openTrial(true, options);
    try {
      const pages = await enter(next);
      assert.ok(next.invite('Rowan') !== before);
      assert.ok(readFileSync(path, 'utf8') === saved);
      for (const p of pages) {
        await button(p, 'Direct').click();
        await button(p, 'Audio only').click();
      }
      for (const p of pages) {
        await p.locator('main[data-host=Direct] video').nth(2).waitFor();
        assert.equal(await p.getByText(/Willow ready/).count(), 0);
      }
      assert.deepEqual(next.errors, []);
    } finally {
      await next.close();
    }
  },
);

async function loseOrganizer(trial, owner) {
  // Remove the entire organizer fixture. The gateways must learn of
  // its absence over the visit links without a shortcut from the harness.
  trial.loseNextRevocation('Rowan');
  await trial.crashOrganizer();
  await owner.context().close();
  assert.throws(() => trial.invite('Rowan'));
}

// Inspect received media on each replacement route. A retained tile or
// an unchanged mute button alone cannot prove what reached another Home.
async function received(page, audible, visible) {
  await page.waitForFunction(
    async ([audible, visible]) => {
      const tile = document.querySelector('video[aria-label=Fern]');
      if (!tile?.videoWidth || tile.readyState < 2) return false;
      const receiver = window.receivers.get(tile.srcObject.getAudioTracks()[0]);
      if (!receiver) return false;
      const stats = [...(await receiver.getStats()).values()].find(
        (row) => row.type === 'inbound-rtp' && row.kind === 'audio',
      );
      if (
        !(stats?.totalSamplesDuration > 0.25) ||
        !Number.isFinite(stats.totalAudioEnergy)
      )
        return false;
      const ctx = document.createElement('canvas').getContext('2d');
      ctx.drawImage(tile, 0, 0, 1, 1);
      // Compare the synthetic signal and bright pattern against codec
      // noise and black frames on this new receiver.
      const rgb = ctx.getImageData(0, 0, 1, 1).data.slice(0, 3);
      const hasPicture = Math.max(...rgb) > 32;
      const hasSound = stats.totalAudioEnergy > 0.000001;
      return hasSound === audible && hasPicture === visible;
    },
    [audible, visible],
  );
}

for (const policy of ['Hosted', 'Direct']) {
  test(
    policy +
      ' guests keep control and media choices after losing the organizer Home, then the primary gateway',
    { timeout: 60000 },
    async (t) => {
      const ids = [...pair, 'Cedar'];
      const trial = await openTrial(true, { pair: ids, standby: true });
      t.after(() => trial.close());
      const [owner, ...guests] = await enter(trial, ids);
      const [fern, ash, cedar] = guests;
      const check = (audio, video) =>
        Promise.all([ash, cedar].map((p) => received(p, audio, video)));
      for (const p of [ash, cedar]) {
        await p.evaluate(() => {
          // Keep the receiver for each track the trial checked before commit.
          window.receivers = new WeakMap();
          const stats = RTCRtpReceiver.prototype.getStats;
          RTCRtpReceiver.prototype.getStats = function () {
            window.receivers.set(this.track, this);
            return stats.call(this);
          };
        });
      }
      for (const [i, p] of [owner, ...guests].entries()) {
        await button(p, policy).click();
        await button(p, 'Allow Willow to take over').click();
        if (p === fern || p === ash) await button(p, 'Test mic off').click();
        await button(p, p === fern ? 'Join with video' : 'Audio only').click();
        await p.locator('video').nth(i).waitFor();
      }
      for (const p of [owner, ...guests]) {
        const start = policy === 'Direct' ? 'Direct' : 'Birch';
        await p
          .locator('main[data-host=' + start + '] video')
          .nth(3)
          .waitFor();
        await p.getByText(/Willow ready/).waitFor();
      }
      await check(true, true);
      await button(fern, 'Mute').click();
      await button(fern, 'Pause video').click();
      const local = (p) => p.locator('video[aria-label="You"]');
      const sources = await Promise.all(
        guests.map((p) => local(p).evaluateHandle((v) => v.srcObject)),
      );
      let epoch = Number(await fern.locator('main').getAttribute('data-epoch'));
      async function survivors(primary) {
        const host =
          policy === 'Direct' ? 'Direct' : primary ? 'Birch' : 'Willow';
        for (const [i, p] of guests.entries()) {
          await p.waitForFunction(
            ([epoch, host, primary]) => {
              const room = document.querySelector('main').dataset;
              const status =
                document.querySelector('[role=status]').textContent;
              return (
                Number(room.epoch) > epoch &&
                room.host === host &&
                status.startsWith('Connected') &&
                status.includes('Willow ready') === primary &&
                document.querySelectorAll('video').length === 3
              );
            },
            [epoch, host, primary],
          );
          assert.deepEqual(
            await p
              .locator('video')
              .evaluateAll((tiles) =>
                tiles.map((v) => v.getAttribute('aria-label')),
              ),
            ['You', ...ids.slice(1).filter((id) => id !== ids[i + 1])],
          );
          assert.equal(await button(p, 'Manage people').count(), 0);
          assert.equal(await p.getByText('Move call').count(), 0);
          assert.deepEqual(
            await local(p).evaluate(
              (v, source) => [
                v.srcObject === source,
                source
                  .getTracks()
                  .every((track) => track.readyState === 'live'),
                source.getAudioTracks()[0].enabled,
                source.getVideoTracks().map((track) => track.enabled),
              ],
              sources[i],
            ),
            [true, true, p === ash, p === fern ? [false] : []],
          );
          assert.equal(await p.getByRole('log').count(), 0);
          await button(p, 'Open chat').click();
          if (p === ash)
            await fern.getByText('To Ash', { exact: true }).waitFor();
        }
        const epochs = await Promise.all(
          guests.map((p) => p.locator('main').getAttribute('data-epoch')),
        );
        assert.equal(new Set(epochs).size, 1);
        epoch = Number(epochs[0]);
        await fern.getByText('To Ash, Cedar', { exact: true }).waitFor();
        const message = primary ? 'Still here' : 'On the backup';
        await fern.getByRole('textbox', { name: 'Message' }).fill(message);
        await button(fern, 'Send').click();
        for (const p of guests) {
          const log = p.getByRole('log');
          await log.getByText(message, { exact: true }).waitFor();
          assert.equal(await log.locator('bdi').count(), 1);
        }
      }

      await loseOrganizer(trial, owner);
      // Wait for the new three-person roster to commit before also
      // losing the primary gateway and its forwarder.
      await survivors(true);
      await check(false, false);
      await trial.crash();
      await survivors(false);
      await check(false, false);
      await button(fern, 'Resume video').click();
      await check(false, true);
      await button(fern, 'Unmute').click();
      await check(true, true);
      assert.deepEqual(trial.errors, []);
    },
  );
}

test(
  'early gateway loss cannot transfer a roster missing the organizer',
  { timeout: 30000 },
  async (t) => {
    const trial = await openTrial(true, { pair, standby: true });
    t.after(() => trial.close());
    const [owner, ...guests] = await enter(trial);
    for (const p of [owner, ...guests]) {
      await button(p, 'Direct').click();
      await button(p, 'Allow Willow to take over').click();
      await button(p, 'Join with video').click();
    }
    const sources = [];
    for (const p of guests) {
      await p.locator('video').nth(2).waitFor();
      await p.getByText(/Willow ready/).waitFor();
      sources.push(
        await p
          .locator('video[aria-label="You"]')
          .evaluateHandle((v) => v.srcObject),
      );
    }
    // Freeze before the loss so no two-person checkpoint can reach Willow.
    assert.ok(trial.freezePrimary());
    await loseOrganizer(trial, owner);
    await trial.crash();
    for (const [i, p] of guests.entries()) {
      await p.getByText(/^(Invitation closed|Connection closed)$/).waitFor();
      assert.equal(await p.locator('video').count(), 0);
      assert.ok(
        await sources[i].evaluate((stream) =>
          stream.getTracks().every((track) => track.readyState === 'ended'),
        ),
      );
    }
    assert.deepEqual(trial.errors, []);
  },
);
