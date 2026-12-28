// Render the actual bundled page in a muted browser with stub native replies.
// No contacts, file, device access, endpoints, or OS permission prompts.
import { createRequire } from 'node:module';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const { chromium } = createRequire(
  join(root, 'tools/home-runtime/package.json'),
)('playwright');
const scratch = mkdtempSync(join(tmpdir(), 'visit-check-'));
let browser;
try {
  execFileSync(process.execPath, [
    join(root, 'apps/home-ios/trial/build-visit.mjs'),
    root,
    scratch,
  ]);
  const body = readFileSync(join(scratch, 'visit.html'));
  const errors = [];
  browser = await chromium.launch({
    args: ['--mute-audio', '--disable-webgl'],
  });
  const page = await browser.newPage({ viewport: { width: 390, height: 760 } });
  page.on('pageerror', (err) => errors.push(err.message));
  page.setDefaultTimeout(5000);
  const address = 'http://127.0.0.1:53110/visit';
  await page.route('**/*', (route) =>
    route.request().url() === address
      ? route.fulfill({ body, contentType: 'text/html' })
      : route.abort(),
  );
  await page.addInitScript(() => {
    if (location.protocol === 'about:') return;
    const contacts = [
      { id: 'alpha', label: 'Family', ringing: false },
      { id: 'beta', label: 'Friend', ringing: false },
    ];
    window.actions = [];
    window.webkit = {
      messageHandlers: {
        exchange: {
          postMessage: async (message) => {
            window.actions.push(message);
            if (message.action === 'options') {
              const seat = location.hash === '#trio';
              return {
                status: 200,
                data: !location.hash
                  ? {}
                  : {
                      family: 'meet.example',
                      discovery: 'stun:meet.example:3478',
                      ...(seat
                        ? { groupOnly: true, temporary: true, groupSeat: 0 }
                        : { paired: true }),
                    },
              };
            }
            if (message.action === 'direct-status')
              return { status: 200, data: { saved: true, contacts } };
            if (message.action === 'direct-ringing') {
              contacts.find((c) => c.id === message.id).ringing =
                message.enabled;
              return { status: 200, data: {} };
            }
            throw Error('Unexpected exchange');
          },
        },
      },
    };
    window.capture = [];
    navigator.mediaDevices.getUserMedia = async (options) => {
      window.capture.push(options);
      if (window.deferred === Object.keys(options)[0])
        await new Promise((resolve) => {
          window.release = resolve;
        });
      if (options.video && !window.deferred) throw Error('No camera');
      return {
        getTracks: () => [{ stop: () => window.capture.push('stopped') }],
      };
    };
  });
  await page.goto(address);
  const click = (name) => page.getByRole('button', { name }).click();
  await click('Direct visit');
  await click(/Family.*Silent/);
  await click('Allow ringing');
  assert.deepEqual(
    await page.evaluate(() => window.actions.map((m) => m.action)),
    ['options', 'direct-status'],
  );
  await click('Allow ringing');
  await click('Silence ringing');
  await page.getByRole('button', { name: 'Allow ringing' }).waitFor();
  assert.deepEqual(
    await page.evaluate(() =>
      window.actions.filter((m) => m.action === 'direct-ringing'),
    ),
    [
      { action: 'direct-ringing', id: 'alpha', enabled: true },
      { action: 'direct-ringing', id: 'alpha', enabled: false },
    ],
  );
  // Before the call UI requests consent, even a direct capture attempt
  // must not reach the system prompt.
  await page.evaluate(() =>
    navigator.mediaDevices.getUserMedia({ audio: true }).catch(() => {}),
  );
  assert.deepEqual(await page.evaluate(() => window.capture), []);
  assert.deepEqual(
    await page.evaluate(async () => {
      document.title = 'TV call';
      await navigator.mediaDevices
        .getUserMedia({ audio: true, video: true })
        .catch(() => {});
      return window.capture;
    }),
    [{ audio: true }, { video: true }, 'stopped'],
  );
  // A remote hangup during one iOS prompt must release any open microphone
  // immediately, discard late permission grants and skip subsequent prompts.
  for (const deferred of ['audio', 'video']) {
    const result = await page.evaluate(async (kind) => {
      window.capture = [];
      window.deferred = kind;
      window.release = null;
      document.title = 'Call connected';
      const request = navigator.mediaDevices
        .getUserMedia({ audio: true, video: true })
        .catch(() => {});
      await new Promise((resolve) => setTimeout(resolve, 0));
      document.title = 'Call paused';
      await new Promise((resolve) => setTimeout(resolve, 0));
      const before = window.capture.slice();
      document.title = 'Call connected';
      window.release();
      await request;
      return [before, window.capture];
    }, deferred);
    const before =
      deferred === 'audio'
        ? [{ audio: true }]
        : [{ audio: true }, { video: true }, 'stopped'];
    assert.deepEqual(result, [before, [...before, 'stopped']]);
  }
  // The isolated page can receive only the reviewed public options. A file
  // approval alone must not start a visit, ring anyone or open devices.
  for (const [route, label] of [
    ['#pair', 'Wait for invitation'],
    ['#trio', 'Start together'],
  ]) {
    await page.goto('about:blank');
    await page.goto(address + route);
    await page.getByRole('button', { name: label }).waitFor();
    assert.equal(
      await page.getByRole('button', { name: /Ring|Direct visit/ }).count(),
      0,
    );
    assert.equal(
      await page.getByText('meet.example', { exact: true }).count(),
      1,
    );
    assert.deepEqual(await page.evaluate(() => window.capture), []);
    assert.deepEqual(await page.evaluate(() => window.actions), [
      { action: 'options' },
    ]);
    await click('Close visit');
    await page.waitForFunction(() => document.title === 'Visit ended');
    assert.deepEqual(await page.evaluate(() => window.capture), []);
  }
  assert.deepEqual(errors, []);
  console.log(
    'Bundled visit UI, per-contact opt-in, cancellation and capture consent passed',
  );
} finally {
  await browser?.close();
  rmSync(scratch, { recursive: true, force: true });
}
