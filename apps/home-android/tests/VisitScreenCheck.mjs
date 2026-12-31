// Optional offscreen renderer check. The second endpoint is a MessagePort
// fixture with no WebRTC, media, stored data or network access.
import { createRequire } from 'node:module';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const { chromium } = createRequire(new URL('../../../tools/home-runtime/package.json', import.meta.url))('playwright');
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CHROMIUM,
  // Match the iPhone entry check. Software WebGL can run even without a GPU.
  args: ['--mute-audio', '--disable-background-networking', '--disable-gpu', '--disable-webgl'],
});
try {
  for (const incoming of [false, true]) {
    const page = await browser.newPage({ viewport: { width: 390, height: 820 }, isMobile: true });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== 'https://visit.invalid' || !/^\/(visit\.(css|js|html)|bridge\.js|face\.ttf|title\.ttf)$/.test(url.pathname))
        return route.abort();
      return route.fulfill({
        path: join(process.argv[2], url.pathname),
        headers: { 'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: blob:; media-src blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" },
      });
    });
    await page.goto('https://visit.invalid/visit.html');
    await page.evaluate(ring => {
      const { port1, port2 } = new MessageChannel();
      const rows = [
        { id: 'a', label: 'TV 1', ringing: true, suggestion: 'wait' },
        { id: 'b', label: 'TV 2', ringing: false, suggestion: 'call' },
      ];
      window.actions = [];
      port1.onmessage = event => {
        const { id, body } = JSON.parse(event.data);
        window.actions.push(body.action);
        const target = rows.find(row => row.id === body.id);
        if (body.action === 'direct-ringing') target.ringing = body.enabled;
        if (body.action === 'direct-rename') target.label = body.label;
        const data = body.action === 'direct-status' ? { saved: true, contacts: rows } :
          ring && body.action === 'options' ? { incoming: { id: 'a', label: 'TV 1' } } : {};
        port1.postMessage(JSON.stringify({ id, status: 200, data }));
      };
      window.postMessage('visit', location.origin, [port2]);
    }, incoming);
    const click = name => page.getByRole('button', { name, exact: true }).click();
    if (incoming) {
      await page.getByText('Visit from TV 1').waitFor();
      await click('Decline');
      await page.waitForFunction(() => document.title === 'Visit ended');
      assert.deepEqual(await page.evaluate(() => window.actions), ['options']);
    } else {
      await click('Direct visit');
      await click('TV 2 · Silent');
      await click('Allow ringing');
      await click('Allow ringing');
      await click('Silence ringing');
      await click('Rename TV');
      await page.getByLabel('TV name').fill("Amy's TV");
      await click('Save name');
      await click('Saved TVs');
      await page.getByText("Amy's TV · Silent").waitFor();
      await page.getByText('TV 1 · Ringing on').waitFor();
    }
    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log('Mobile renderer contact selector, consent, revoke, rename and decline passed');
} finally {
  await browser.close();
}
