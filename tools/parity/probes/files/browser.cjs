const { chromium } = require('../../../home-runtime/node_modules/playwright');
const assert = require('node:assert/strict');
module.exports = async function browser(url, observe) {
  const client = await chromium.launch({ headless: true });
  try {
    const page = await client.newPage({
      // Match the bundled browser interaction tests on software WebGL.
      deviceScaleFactor: 0.35,
      viewport: { width: 390, height: 780 },
    });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(url);
    const click = (name) =>
      page.getByRole('button', { name, exact: true }).click();
    const query = page.getByRole('searchbox', { name: 'Search Files' });
    const results = page.getByRole('region', { name: 'Files' }).locator('.row');
    async function find() {
      await query.fill('MORNING');
      return results.count();
    }
    async function confirm(button) {
      await Promise.all([
        page.waitForResponse((r) => r.request().method() === 'POST' && r.ok()),
        click(button),
      ]);
      // Calendar also mounts a form. Wait only for this Files command.
      await page.getByRole('button', { name: button, exact: true }).waitFor({ state: 'hidden' });
    }
    const report = { find: await find(), placement: [], recovery: [] };
    await results.getByText('First light', { exact: false }).first().click();
    await page.getByText('Morning in the Garden', { exact: true }).waitFor();
    await click('Tags');
    await page
      .getByLabel('Tags, separated by commas')
      .fill('#Dawn, field-notes');
    await confirm('Save');
    await click('#dawn');
    report.tags = await results.count();
    await click('Atlas');
    // A tag centers Atlas on its matching set. Enter the result before
    // checking the actual note's identity and placement.
    await page.getByRole('heading', { name: '#dawn' }).waitFor();
    await page
      .getByRole('group', { name: 'Connections' })
      .getByRole('button', { name: 'First light' })
      .click();
    await page.getByRole('heading', { name: 'First light' }).waitFor();
    await click('Details');
    const facts = page.getByRole('region', { name: 'Atlas' }).locator('.facts');
    await facts.waitFor();
    const parent = await facts
      .getByRole('button', { name: 'Observatory', exact: true })
      .isVisible();
    assert.ok(await facts.locator('time[datetime]').count());
    assert.doesNotMatch(await facts.textContent(), /Morning in the Garden/);
    const selected = await page
      .getByRole('heading', { name: 'First light' })
      .isVisible();
    await click('Graph');
    // Graph replaces Details asynchronously. Observe the destination before
    // checking its selection, even when the browser delays the first frame.
    const inspect = page.getByRole('button', {
      name: 'Inspect First light',
      exact: true,
    });
    await inspect.waitFor();
    report.atlas = [selected && parent, await inspect.isVisible()];
    await click('Open in Files');
    for (const dest of ['Library', 'Observatory']) {
      await click('Move');
      const select = page.getByLabel('Destination');
      const value = await select
        .locator('option')
        .filter({ hasText: new RegExp(dest + '$') })
        .getAttribute('value');
      await select.selectOption(value);
      await confirm('Move here');
      report.placement.push(await observe(dest));
    }
    await click('Move to Trash');
    await confirm('Confirm trash');
    report.recovery.push((await find()) === 0 && (await observe(null)));
    await click('Restore');
    await confirm('Confirm restore');
    await page.getByText('Morning in the Garden', { exact: true }).waitFor();
    report.recovery.push(await observe('Observatory'));
    assert(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
    assert.deepEqual(errors, []);
    return report;
  } finally {
    await client.close();
  }
};
