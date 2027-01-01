const assert = require('node:assert/strict');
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

async function bundleVisit(mobile) {
  const { build } = require('esbuild');
  const { resolve } = require('node:path');
  const { outputFiles } = await build({
    define: { __MOBILE_VISIT__: String(mobile), __TV_PROBE__: 'true' },
    entryPoints: [resolve(__dirname, '../../apps/home-web/src/tv-call.tsx')],
    write: false,
    bundle: true,
    jsx: 'automatic',
    target: 'es2022',
    minify: true,
    external: ['/*.ttf', '/mark.png'],
    loader: { '.frag': 'text' },
    outfile: 'visit.js',
  });
  const scripts = Object.fromEntries(
    outputFiles.map((f) => [f.path.endsWith('.css') ? 'css' : 'js', f.text]),
  );
  assert.doesNotMatch(
    scripts.js,
    /\/api\/|sessionStorage|localStorage|clipboard\.writeText/,
  );
  if (!mobile)
    assert.doesNotMatch(
      scripts.js,
      /createObjectURL|saveVisitFile|mobile-share-v1|Messages and files|visit-archive|Saved visits|Build together|Join Builder/,
    );
  else assert.match(scripts.js, /mobile-share-v1:hello/);
  return scripts;
}

// Send actual WebRTC offers through the supplied native exchanges.
// The rendered phone and TV clients share only their meeting service.
async function verifyPairMedia(t, phoneExchange, tvExchange, beforeInvite) {
  const browser = await visitBrowser(t);
  t.after(() => closeVisitBrowser(browser));
  const errors = [];
  async function open(mobile) {
    const peer = mobile ? phoneExchange : tvExchange;
    const page = await browser.newPage({
      reducedMotion: 'reduce',
      viewport: mobile
        ? { width: 375, height: 740 }
        : { width: 960, height: 540 },
    });
    page.setDefaultTimeout(10000);
    page.on('pageerror', (error) => errors.push(error.name));
    await page.route('**/*', async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin === 'https://visit.invalid') {
        if (url.pathname === '/')
          return route.fulfill({
            contentType: 'text/html',
            body: '<!doctype html><div id="visit"></div>',
          });
        if (url.pathname === '/face.ttf')
          return route.fulfill({ status: 204 });
        if (url.pathname === '/exchange' && req.method() === 'POST') {
          const body = req.postDataJSON();
          try {
            const json = await peer(body);
            return route.fulfill({ json });
          } catch {
            errors.push(body.action);
            return route.fulfill({ status: 400 });
          }
        }
      }
      errors.push('unexpected network request');
      return route.abort();
    });
    await page.addInitScript(() => {
      window.tracks = [];
      const media = navigator.mediaDevices;
      const capture = media.getUserMedia.bind(media);
      media.getUserMedia = async (constraints) => {
        const stream = await capture(constraints);
        window.tracks.push(...stream.getTracks());
        return stream;
      };
      window.RTCPeerConnection = class extends RTCPeerConnection {
        constructor(...args) {
          super(...args);
          window.connection = this;
        }
      };
    });
    const code = await bundleVisit(mobile);
    await page.goto('https://visit.invalid/');
    await page.addStyleTag({ content: code.css });
    await page.addScriptTag({ content: code.js });
    return page;
  }
  const phone = await open(true);
  const television = await open(false);
  const pages = [phone, television];
  const click = (page, name) =>
    page.getByRole('button', { name, exact: true }).click();
  await click(television, 'Another home');
  await beforeInvite?.();
  await click(phone, 'Invite');
  await click(television, 'Wait for invitation');
  for (const page of pages) {
    await page.getByText('Continue visit').waitFor();
    assert.equal(await page.evaluate(() => window.tracks.length), 0);
    await click(page, 'Continue visit');
  }
  // Confirmation and calls travel on separate channels. Observe both
  // clients entering their call UI and keep capture off until Answer.
  for (const page of pages)
    await page
      .getByRole('button', { name: 'Video call', exact: true, disabled: false })
      .waitFor({ timeout: 10000 });
  await click(television, 'Video call');
  for (const page of pages)
    assert.equal(await page.evaluate(() => window.tracks.length), 0);
  await click(phone, 'Answer with video');
  const received = [];
  for (const page of pages) {
    await page.getByText('Video call connected').waitFor();
    await page.waitForFunction(async () => {
      const stats = [...(await window.connection.getStats()).values()];
      return ['audio', 'video'].every((kind) =>
        stats.some(
          (s) =>
            s.type === 'inbound-rtp' &&
            s.kind === kind &&
            s.bytesReceived > 0 &&
            (kind !== 'video' || s.framesDecoded > 0),
        ),
      );
    });
    const tracks = await page.evaluate(() =>
      window.tracks
        .filter((t) => t.readyState === 'live')
        .map((t) => t.kind)
        .sort(),
    );
    assert.deepEqual(tracks, ['audio', 'video']);
    received.push(tracks);
  }
  await phone.keyboard.press('Escape');
  const remaining = [];
  for (const page of pages) {
    await page.waitForFunction(() =>
      window.tracks.every((t) => t.readyState === 'ended'),
    );
    remaining.push(
      await page.evaluate(
        () => window.tracks.filter((t) => t.readyState === 'live').length,
      ),
    );
  }
  assert.deepEqual(errors, []);
  return { received, remaining };
}

module.exports = {
  verifyPairMedia,
  bundleVisit,
  launchSimulatedBrowser,
  standardPad,
  visitBrowser,
  limitRequests,
  closeVisitPage,
  closeVisitBrowser,
};
