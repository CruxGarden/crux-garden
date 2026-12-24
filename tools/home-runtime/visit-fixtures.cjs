const { chromium } = require('playwright');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

// Always isolate camera and microphone grants from physical devices.
async function visitBrowser(t, split, which) {
  const args = [
    '--use-fake-device-for-media-stream',
    '--use-fake-ui-for-media-stream',
  ];
  let options = {};
  if (split) {
    const side = split + '-' + which;
    const downloadsPath = fs.mkdtempSync(join(tmpdir(), 'visit-downloads-'));
    t.after(() => fs.rmSync(downloadsPath, { recursive: true, force: true }));
    options = {
      downloadsPath,
      executablePath: join(__dirname, 'visit-browser'),
      env: {
        ...process.env,
        CG_VISIT_SIDE: side,
        CG_VISIT_DOWNLOADS: downloadsPath,
      },
    };
  } else args.push('--disable-features=WebRtcHideLocalIpsWithMdns');
  const browser = await chromium.launch({ args, ...options });

  return browser;
}
async function limitRequests(page, origin, split, errors) {
  await page.route('**/*', async (route) => {
    const request = new URL(route.request().url());
    // Only the owner's HTTP UI goes through the test driver. WebRTC
    // runs inside the isolated network with the original ICE candidates.
    if (split && request.origin === origin && request.protocol === 'http:')
      return route.fulfill({
        response: await route.fetch({ maxRedirects: 0 }),
      });
    if (request.origin === origin || request.protocol === 'blob:')
      return route.continue();
    errors.push('unexpected remote request');
    return route.abort();
  });
}
// Closing a context during route.fetch can destroy its cookie store before
// the loopback response returns. Keep a deny rule while waiting for handlers.
async function closeVisitPage(page) {
  if (page.isClosed()) return;
  await page.context().route('**/*', (route) => route.abort());
  await page.unrouteAll({ behavior: 'wait' });
  await page.close();
}
async function closeVisitBrowser(browser) {
  try {
    await Promise.all(
      browser
        .contexts()
        .flatMap((context) => context.pages().map(closeVisitPage)),
    );
  } finally {
    await browser.close();
  }
}
module.exports = {
  visitBrowser,
  limitRequests,
  closeVisitPage,
  closeVisitBrowser,
};
