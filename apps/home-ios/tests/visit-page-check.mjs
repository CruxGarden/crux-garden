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
            if (message.action === 'options') return { status: 200, data: {} };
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
      if (options.video) throw Error('No camera');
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
  assert.deepEqual(await page.evaluate(() => window.capture), []);
  assert.deepEqual(
    await page.evaluate(async () => {
      await navigator.mediaDevices
        .getUserMedia({ audio: true, video: true })
        .catch(() => {});
      return window.capture;
    }),
    [{ audio: true }, { video: true }, 'stopped'],
  );
  assert.deepEqual(errors, []);
  console.log(
    'Bundled visit UI, per-contact opt-in, revocation and separate capture requests passed',
  );
} finally {
  await browser?.close();
  rmSync(scratch, { recursive: true, force: true });
}
