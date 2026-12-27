const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

// Fake microphones emit a periodic tone. Keep the tracks available to
// WebRTC checks while silencing the browser, including on denial paths.
function launchSimulatedBrowser({ args = [], ...options }) {
  return require('playwright').chromium.launch({
    ...options,
    args: ['--mute-audio', '--use-fake-device-for-media-stream', ...args],
  });
}

async function visitBrowser(t, split, which) {
  const args = ['--use-fake-ui-for-media-stream'];
  let options = {};
  if (split) {
    if (process.env.CG_ROOM_PIN) {
      const pin = process.env.CG_ROOM_PIN;
      if (!/^[A-Za-z0-9+/]{43}=$/.test(pin)) throw new Error('Invalid room pin');
      args.push(
        '--disable-features=WebRtcHideLocalIpsWithMdns',
        '--ignore-certificate-errors-spki-list=' + pin,
      );
    }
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
  return launchSimulatedBrowser({ args, ...options });
}
const drains = new WeakMap();
async function limitRequests(page, origin, split, errors) {
  const forwarding = new Set();
  let stopping = false;
  drains.set(page, async () => {
    stopping = true;
    await Promise.all(forwarding);
  });
  await page.route('**/*', async (route) => {
    if (stopping) return route.abort();
    const request = new URL(route.request().url());
    // Only the owner's HTTP UI goes through the test driver. WebRTC
    // runs inside the isolated network with the original ICE candidates.
    if (split && request.origin === origin && request.protocol === 'http:') {
      const response = route
        .fetch({ maxRedirects: 0 })
        .then((result) => route.fulfill({ response: result }));
      forwarding.add(response);
      try {
        return await response;
      } finally {
        forwarding.delete(response);
      }
    }
    if (request.origin === origin || request.protocol === 'blob:')
      return route.continue();
    errors.push('unexpected remote request');
    return route.abort();
  });
}
// Closing a context during route.fetch can destroy its cookie store before
// the loopback response returns. The same handler must stay in place
// through teardown. A second context handler can race a handled route.
async function closeVisitPage(page) {
  if (page.isClosed()) return;
  await drains.get(page)?.();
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
// A newly connected standard controller starts with a held button.
// Wait for animation frames instead of guessing how fast the UI polls.
function standardPad(initial = 0) {
  const pad = {
    connected: true,
    mapping: 'standard',
    buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: i === initial })),
  };
  let focused = true;
  document.hasFocus = () => focused;
  navigator.getGamepads = () => [pad];
  window.dispatchEvent(new Event('gamepadconnected'));
  window.hold = async (index, active = true) => {
    focused = active;
    pad.buttons.forEach((button, i) => {
      button.pressed = i === index;
    });
    for (let i = 0; i < 3; i++)
      await new Promise((resolve) => requestAnimationFrame(resolve));
  };
}

module.exports = {
  launchSimulatedBrowser,
  standardPad,
  visitBrowser,
  limitRequests,
  closeVisitPage,
  closeVisitBrowser,
};
