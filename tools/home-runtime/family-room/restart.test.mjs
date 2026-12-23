import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openTrial } from './trial.mjs';

const pair = ['Rowan', 'Fern', 'Ash'];
const button = (p, name) => p.getByRole('button', { name, exact: true });

async function enter(trial) {
  const pages = await Promise.all(pair.map((id) => trial.participant(id)));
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
