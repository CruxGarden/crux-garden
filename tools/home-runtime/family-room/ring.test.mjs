import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openTrial } from './trial.mjs';
import { contactLink } from './contact-link.mjs';

const pair = ['Rowan', 'Fern', 'Ash'];
const button = (p, name) => p.getByRole('button', { name, exact: true });

function profilesFor(t) {
  const profiles = {};
  for (const id of pair) {
    const dir = mkdtempSync(join(tmpdir(), 'cg-ring-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    profiles[id] = dir;
  }
  return profiles;
}

test('only the saved organizer can ring the exact group once per review, with a fresh direct contact check', async (t) => {
  const profiles = profilesFor(t);
  async function homes(mode, ids = pair) {
    const all = await Promise.all(
      ids.map(async (id) => {
        const h = await contactLink(
          id,
          ['ws://127.0.0.1:12345/room'],
          profiles[id],
          undefined,
          mode,
        );
        t.after(() => h.close());
        return h;
      }),
    );
    const addresses = all.map((h) => h.address);
    for (const h of all) h.configure(addresses);
    return all;
  }
  async function remember(mode) {
    const all = await homes(mode);
    const cards = await Promise.all(all.map((h) => h.review()));
    for (const [i, h] of all.entries()) assert.ok(h.confirm(cards[i].code));
    await Promise.all(all.map((h) => h.seal()));
    for (const h of all) h.remember();
    await Promise.all(all.map((h) => h.close()));
  }
  await remember();
  // An ordinary saved identity is not permission to ring a shared screen.
  await assert.rejects(homes('ring'), /Contact/);
  await remember('save');
  await assert.rejects(homes('ring', pair.slice(0, 2)), /Contact/);
  await assert.rejects(homes('ring', ['Fern', 'Rowan', 'Ash']), /Contact/);
  const [a, b, c] = await homes('ring');
  const [review] = await Promise.all([a, b, c].map((h) => h.review()));
  assert.equal(b.confirm(review.code), false);
  assert.equal(await b.receiveRing(), false);
  assert.equal(await b.ring(), false);
  assert.equal(await a.ring(), true);
  assert.equal(await a.ring(), false);
  assert.equal(await b.receiveRing(), true);
  assert.equal(await b.receiveRing(), false);
  assert.equal(c.confirm(review.code), false);
  await a.close();
  assert.equal(await c.receiveRing(), false);
  await b.forget();
  await assert.rejects(homes('ring'), /Contact/);
});

async function launch(profiles, mode, options = {}) {
  const trial = await openTrial(true, { pair, profiles, mode, ...options });
  try {
    const pages = await Promise.all(pair.map((id) => trial.participant(id)));
    for (const p of pages) p.setDefaultTimeout(6000);
    return { trial, pages };
  } catch (e) {
    await trial.close();
    throw e;
  }
}

async function press(p, current, target) {
  await button(p, current).waitFor();
  assert.equal(await p.locator(':focus').innerText(), current);
  if (target) {
    await p.keyboard.press('ArrowRight');
    assert.equal(await p.locator(':focus').innerText(), target);
  }
  await p.keyboard.press('Enter');
}

test(
  'three owners save a group, then the TVs restart, decline and join with separate media choices',
  { timeout: 60000 },
  async (t) => {
    const profiles = profilesFor(t);
    const saved = await launch(profiles, 'save');
    try {
      for (const tv of saved.pages) {
        await tv.locator('#decline').waitFor();
        assert.equal(await tv.locator('output,video').count(), 0);
        assert.equal(await button(tv, 'Save group').count(), 0);
        assert.equal(
          await tv.evaluate(() => typeof window.ownerTrial),
          'undefined',
        );
      }
      const owners = await Promise.all(pair.map((id) => saved.trial.owner(id)));
      const code = await owners[0].locator('output').innerText();
      for (const [i, p] of owners.entries()) {
        assert.equal(await p.locator('output').innerText(), code);
        assert.equal(
          await p.evaluate(() => typeof window.proveVisit),
          'undefined',
        );
        assert.equal(
          await p.evaluate(() => typeof window.contactTrial),
          'undefined',
        );
        const tv = saved.pages[i];
        assert.deepEqual(
          await tv.evaluate(() => window.contactTrial('review')),
          { id: pair[i], privateSetup: true },
        );
        assert.equal(
          await tv.evaluate((c) => window.contactTrial('confirm', c), code),
          null,
        );
        await press(p, 'Cancel', 'Save group');
      }
      assert.equal(await saved.trial.saved, true);
      assert.throws(() => saved.trial.invite('Rowan'));
      for (const p of saved.pages)
        assert.equal(await p.locator('video').count(), 0);
    } finally {
      await saved.trial.close();
    }
    const unanswered = await launch(profiles, 'ring', { ringLifetime: 1200 });
    try {
      await press(unanswered.pages[0], 'Cancel', 'Ring group');
      const code = await unanswered.pages[0].locator('output').innerText();
      for (const screen of unanswered.pages) {
        await screen
          .getByText('Connection cancelled', { exact: true })
          .waitFor();
        assert.equal(await screen.locator('output,video').count(), 0);
        assert.equal(
          await screen.evaluate((c) => window.contactTrial('confirm', c), code),
          null,
        );
      }
      assert.throws(() => unanswered.trial.invite('Rowan'));
    } finally {
      await unanswered.trial.close();
    }
    for (const decline of [true, false]) {
      const { trial, pages } = await launch(profiles, 'ring', {
        standby: !decline,
      });
      const [owner, guest, third] = pages;
      try {
        for (const p of pages) {
          await p.locator('#decline').waitFor();
          assert.equal(await p.locator('video, output').count(), 0);
          // The SDK keeps its logger levels in this disposable browser.
          assert.ok(
            await p.evaluate(
              () =>
                !location.hash &&
                !sessionStorage.length &&
                Object.entries(localStorage).every(
                  ([k, v]) =>
                    /^loglevel:(livekit|lk-)/.test(k) && v === 'SILENT',
                ),
            ),
          );
        }
        assert.equal(await guest.getByText(/Rowan/).count(), 0);
        assert.equal(
          await guest.evaluate(() => window.contactTrial('ring')),
          false,
        );
        await owner
          .locator('#decline')
          .dispatchEvent('keydown', { key: 'Select', repeat: true });
        await press(owner, 'Cancel', 'Ring group');
        for (const p of [guest, third]) {
          await p.getByText('Rowan is calling', { exact: true }).waitFor();
          assert.equal(await p.locator(':focus').innerText(), 'Decline');
          assert.equal(await p.locator('video').count(), 0);
        }
        assert.throws(() => trial.invite('Rowan'));
        if (decline) {
          await press(guest, 'Decline');
          for (const p of pages) {
            await p
              .getByText('Connection cancelled', { exact: true })
              .waitFor();
            assert.equal(await p.locator('video, output').count(), 0);
          }
          assert.throws(() => trial.invite('Fern'));
          continue;
        }
        for (const p of pages) {
          assert.equal(
            await p.locator('output').innerText(),
            await owner.locator('output').innerText(),
          );
          await press(p, p === owner ? 'Cancel' : 'Decline', 'Codes match');
        }
        for (const p of pages) {
          await button(p, 'Audio only').waitFor();
          assert.equal(
            await button(p, 'Allow Willow to take over').getAttribute(
              'aria-pressed',
            ),
            'false',
          );
          assert.equal(await p.locator(':focus').innerText(), 'Decline');
          assert.equal(
            await button(p, 'Test mic off').getAttribute('aria-pressed'),
            'false',
          );
          assert.equal(await p.locator('video').count(), 0);
        }
        await button(owner, 'Test mic off').click();
        await button(owner, 'Join with video').click();
        for (const p of [guest, third]) await press(p, 'Decline', 'Audio only');
        for (const p of pages) {
          await p.locator('video').nth(2).waitFor();
          assert.equal(
            await p
              .locator('video')
              .evaluateAll(
                (v) =>
                  v.filter((el) => el.srcObject?.getVideoTracks().length)
                    .length,
              ),
            1,
          );
        }
        await button(owner, 'Mute').click();
        await button(owner, 'Unmute').waitFor();
        // Saving or accepting a group doesn't sign anyone up for chat.
        for (const p of pages)
          assert.equal(await p.getByRole('log').count(), 0);
        for (const p of [owner, guest]) await button(p, 'Open chat').click();
        await owner.getByText('To Fern', { exact: true }).waitFor();
        await button(owner, 'Hello').click();
        await button(owner, 'Send').click();
        await guest.getByRole('log').getByText('Hello!').waitFor();
        assert.equal(await third.getByRole('log').count(), 0);
        await button(third, 'Open chat').click();
        await third.getByRole('textbox', { name: 'Message' }).waitFor();
        assert.equal(await third.getByRole('log').innerText(), '');
        for (const p of pages) {
          await p.keyboard.press('Escape');
          await p.getByRole('log').waitFor({ state: 'detached' });
          assert.equal(await p.locator('video').count(), 3);
        }
        await guest.keyboard.press('Escape');
        await guest.locator('video').first().waitFor({ state: 'detached' });
        await owner.waitForFunction(
          () => document.querySelectorAll('video').length === 2,
        );
        await button(third, 'Forget group').click();
        await press(third, 'Keep', 'Forget and leave');
        await third.getByText('Group forgotten', { exact: true }).waitFor();
        assert.deepEqual(trial.errors, []);
      } finally {
        await trial.close();
      }
    }
    // A fresh process must honor the third Home's local choice.
    await assert.rejects(
      openTrial(true, { pair, profiles, mode: 'ring' }),
      /Contact setup failed/,
    );
  },
);

for (const leave of ['Escape', 'reload']) {
  test(
    `a waiting owner's ${leave} cancels the pending group save on every Home`,
    { timeout: 30000 },
    async (t) => {
      const profiles = profilesFor(t);
      const trial = await openTrial(true, { pair, profiles, mode: 'save' });
      try {
        const [first, second, last] = await Promise.all(
          pair.map((id) => trial.owner(id)),
        );
        const tv = await trial.participant(pair[2]);
        await tv.getByText('Waiting for owner approval').waitFor();
        const code = await last.locator('output').innerText();
        for (const owner of [first, second]) {
          await press(owner, 'Cancel', 'Save group');
          await owner.getByText('Waiting for other owners').waitFor();
        }
        if (leave === 'reload') {
          await first.reload();
          await first.getByText('Review ended').waitFor({ timeout: 5000 });
        } else {
          assert.equal(
            await first.evaluate(() => document.activeElement.id),
            'decline',
          );
          await first.keyboard.press('Escape');
          await first.getByText('Setup cancelled').waitFor();
        }
        for (const owner of [second, last])
          await owner.getByText('Setup cancelled').waitFor();
        await tv.getByText('Connection cancelled').waitFor();
        assert.equal(await trial.saved, false);
        assert.equal(
          await last.evaluate((c) => window.ownerTrial('confirm', c), code),
          null,
        );
        for (const id of pair) {
          const { ringGroup, known } = JSON.parse(
            readFileSync(join(profiles[id], 'trial.json'), 'utf8'),
          );
          assert.equal(ringGroup, undefined);
          assert.deepEqual(known, {});
          assert.throws(() => trial.invite(id));
        }
        assert.deepEqual(trial.errors, []);
      } finally {
        await trial.close();
      }
    },
  );
}

test(
  'a private owner can withdraw a pending ring without answering, and only that Home loses permission',
  { timeout: 40000 },
  async (t) => {
    const profiles = profilesFor(t);
    const setup = await openTrial(true, { pair, profiles, mode: 'save' });
    try {
      for (const id of pair)
        await press(await setup.owner(id), 'Cancel', 'Save group');
      assert.equal(await setup.saved, true);
    } finally {
      await setup.close();
    }
    function permissions() {
      return pair.map((id) => {
        const { ringGroup, known } = JSON.parse(
          readFileSync(join(profiles[id], 'trial.json'), 'utf8'),
        );
        return { ringGroup, known };
      });
    }
    const before = permissions();
    const { trial, pages } = await launch(profiles, 'ring');
    try {
      const owners = await Promise.all(pair.map((id) => trial.owner(id)));
      const owner = owners[1];
      await owner.evaluate(() =>
        localStorage.setItem('private-note', 'owner only'),
      );
      for (const page of [...pages, owners[0], owners[2]]) {
        assert.equal(
          await page.evaluate(() => localStorage.getItem('private-note')),
          null,
        );
      }
      const [caller, tv, third] = pages;
      assert.deepEqual(await tv.evaluate(() => window.contactTrial('review')), {
        id: 'Fern',
        waiting: true,
      });
      for (const action of ['history', 'stopRinging', 'forget'])
        assert.equal(
          await tv.evaluate((a) => window.contactTrial(a), action),
          null,
        );
      await press(caller, 'Cancel', 'Ring group');
      await tv.getByText('Rowan is calling').waitFor();
      const code = await tv.locator('output').innerText();
      await press(caller, 'Cancel', 'Codes match');
      await press(third, 'Decline', 'Codes match');
      assert.equal(
        await owner.evaluate((c) => window.ownerTrial('confirm', c), code),
        null,
      );
      assert.equal(await owner.locator('output,video,[role=log]').count(), 0);
      await press(owner, 'Keep', 'Stop ringing');
      await owner.getByText('Ringing permission removed').waitFor();
      for (const p of pages) {
        await p.getByText('Connection cancelled').waitFor();
        assert.equal(await p.locator('output,video').count(), 0);
        assert.equal(
          await p.evaluate((c) => window.contactTrial('confirm', c), code),
          null,
        );
      }
      assert.equal(trial.room.members.size, 0);
      for (const id of pair) assert.throws(() => trial.invite(id));
      assert.deepEqual(trial.errors, []);
    } finally {
      await trial.close();
    }
    before[1].ringGroup = null;
    assert.deepEqual(permissions(), before);
    await assert.rejects(
      openTrial(true, { pair, profiles, mode: 'ring' }),
      /Contact setup failed/,
    );
  },
);
