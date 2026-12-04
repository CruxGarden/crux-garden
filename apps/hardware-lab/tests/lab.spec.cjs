const {test, expect} = require('../../../tools/node_modules/@playwright/test');
const fs = require('node:fs');
test.beforeEach(async ({page}) => {
  page.on('pageerror', error => { throw error; });
  await page.goto('/');
});
test('all sessions and references navigate without external runtime assets', async ({page}) => {
  for (const id of ['overview','session-1','session-2','session-3','session-4','session-5','session-6','reference']) {
    await page.locator(`[data-page="${id}"]`).click();
    await expect(page.locator('.course-page.active')).toHaveAttribute('id', id);
    await expect(page.locator(`[data-page="${id}"]`)).toHaveAttribute('aria-current','page');
  }
});
test('notes, equipment and session completion survive refresh', async ({page}) => {
  await page.goto('/#session-1');
  await page.locator('#session-1 [data-key]').first().check();
  await page.locator('#session-1 [data-note]').first().fill('Synthetic notebook entry');
  await page.locator('#session-1 [data-complete]').check();
  await page.reload();
  await expect(page.locator('#session-1 [data-key]').first()).toBeChecked();
  await expect(page.locator('#session-1 [data-note]').first()).toHaveValue('Synthetic notebook entry');
  await expect(page.locator('#course-count')).toHaveText('1 / 6 sessions complete');
});
test('trial calculations, independent slots, inclusion and CSV export', async ({page}) => {
  await page.goto('/#session-2');
  const book = page.locator('[data-notebook="2"]');
  for (const [field,value] of Object.entries({room0:'20',block0:'40',room5:'21',block5:'31',run:'Fixture run',notes:'Synthetic trial'})) await book.locator(`[data-field="${field}"]`).fill(value);
  await expect(book.locator('[data-result]')).toContainText('Minute-five ΔT: 10.0 °C. Fraction remaining: 0.50');
  await book.locator('[data-valid]').check();
  await expect(book.locator('[data-summary] tr').first()).toContainText('1 / 3');
  await expect(book.locator('[data-summary] tr').first()).toContainText('10.0 °C');
  await book.locator('[data-slot]').selectOption({index:1});
  await expect(book.locator('[data-field="block0"]')).toHaveValue('');
  await book.locator('[data-slot]').selectOption({index:0});
  await expect(book.locator('[data-field="block0"]')).toHaveValue('40');
  const pending = page.waitForEvent('download'); await book.locator('[data-export]').click();
  const download = await pending; const csv=fs.readFileSync(await download.path(),'utf8');
  expect(csv).toContain('Fixture run'); expect(csv).toContain('10.0'); expect(download.suggestedFilename()).toBe('crux-lab-session-2.csv');
  await book.locator('[data-field="block5"]').fill('32');
  await expect(book.locator('[data-valid]')).not.toBeChecked();
  await page.reload(); await expect(book.locator('[data-field="block5"]')).toHaveValue('32');
});
test('invalid trials cannot be included and clearing one leaves other trials intact', async ({page}) => {
  await page.goto('/#session-2'); const book=page.locator('[data-notebook="2"]');
  page.on('dialog', dialog => dialog.accept()); await book.locator('[data-valid]').click();
  await expect(book.locator('[data-valid]')).not.toBeChecked();
  await book.locator('[data-field="run"]').fill('Keep trial one');
  await book.locator('[data-slot]').selectOption({index:1}); await book.locator('[data-field="run"]').fill('Clear trial two');
  await book.locator('[data-clear]').click(); await expect(book.locator('[data-field="run"]')).toHaveValue('');
  await book.locator('[data-slot]').selectOption({index:0}); await expect(book.locator('[data-field="run"]')).toHaveValue('Keep trial one');
});
for (const width of [390,1440]) test(`layout and print selection at ${width}px`, async ({page}, info) => {
  await page.setViewportSize({width,height:900});
  await page.goto('/#session-2');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  await page.screenshot({path:info.outputPath(`session-${width}.png`),fullPage:true});
  await page.evaluate(()=>window.print=()=>{window.printCalls=(window.printCalls||0)+1});
  await page.locator('#session-2 [data-print]').click();
  expect(await page.evaluate(()=>document.body.classList.contains('print-one')&&window.printCalls===1)).toBe(true);
  await page.evaluate(()=>dispatchEvent(new Event('afterprint')));
  expect(await page.evaluate(()=>document.body.classList.contains('print-one'))).toBe(false);
});

for (const width of [390,1440]) test(`illustrated steps remain readable and checkable at ${width}px`, async ({page}) => {
  await page.setViewportSize({width,height:900});
  for (let session=1;session<=6;session++) {
    await page.locator(`[data-page="session-${session}"]`).click();
    const section=page.locator(`#session-${session}`);
    const issues=await section.locator('.visual-task').evaluateAll(cards=>cards.flatMap(card=>{
      const label=card.querySelector('label').getBoundingClientRect();
      const figure=card.querySelector('figure').getBoundingClientRect();
      const parent=card.getBoundingClientRect();
      const overlaps=Math.min(label.right,figure.right)-Math.max(label.left,figure.left)>1 && Math.min(label.bottom,figure.bottom)-Math.max(label.top,figure.top)>1;
      return overlaps || figure.bottom>parent.bottom+1 || figure.right>parent.right+1 ? ['Text/diagram overlap or clipping'] : [];
    }));
    expect(issues).toEqual([]);
    const step=section.locator('.task-list input').first();
    await step.check();
    await page.reload();
    await expect(step).toBeChecked();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  }
});
