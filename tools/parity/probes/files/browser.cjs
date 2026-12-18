const { chromium } = require('../../../home-runtime/node_modules/playwright');
const assert = require('node:assert/strict');
module.exports = async function browser(url, observe) {
  const client = await chromium.launch({ headless: true });
  try {
    const page = await client.newPage({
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
      await page.locator('form').waitFor({ state: 'hidden' });
    }
    const report = { find: await find(), placement: [], recovery: [] };
    await results.getByText('First light', { exact: false }).first().click();
    await page.getByText('Morning in the Garden', { exact: true }).waitFor();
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
