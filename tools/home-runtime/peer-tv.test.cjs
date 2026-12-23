const { chromium } = require('playwright');
const test = require('node:test');
const assert = require('node:assert/strict');
const { join } = require('node:path');
const fs = require('node:fs');
const assets = process.env.CG_TV_VISIT;

test(
  'two isolated TV sessions support D-pad review and release the microphone on Back',
  { timeout: 65000 },
  async (t) => {
    const browser = await chromium.launch({
      args: [
        '--use-fake-ui-for-media-stream',
        '--use-fake-device-for-media-stream',
        '--disable-features=WebRtcHideLocalIpsWithMdns',
      ],
    });
    t.after(() => browser.close());
    const errors = [];
    async function makeTV(port) {
      const page = await browser.newPage({
        viewport: { width: 1280, height: 720 },
        reducedMotion: 'reduce',
      });
      const origin = 'http://127.0.0.1:' + port;
      page.setDefaultTimeout(11000);
      page.on('pageerror', (e) => errors.push(e.message));
      await page.route('**/*', (route) => {
        const url = new URL(route.request().url());
        const name =
          url.pathname === '/' ? 'visit.html' : url.pathname.slice(1);
        if (
          url.origin !== origin ||
          !['visit.html', 'visit.css', 'visit.js', 'face.ttf'].includes(name)
        ) {
          errors.push('unexpected request ' + url.pathname);
          return route.abort();
        }
        return route.fulfill({ path: join(assets, name) });
      });
      await page.addInitScript(() => {
        const devices = navigator.mediaDevices;
        const capture = devices.getUserMedia.bind(devices);
        window.tracks = [];
        devices.getUserMedia = async (request) => {
          const stream = await capture(request);
          window.tracks.push(...stream.getTracks());
          return stream;
        };
      });
      await page.goto(origin);
      await page.getByText('Create invitation', { exact: true }).waitFor();
      assert.equal(await page.locator('input[type=file]').count(), 0);
      assert.equal(await page.getByText('Saved conversations').count(), 0);
      return page;
    }
    async function select(page, name) {
      const target = page.getByRole('button', { name, exact: true });
      await target.waitFor();
      for (let i = 0; i < 14; i++) {
        if (await target.evaluate((el) => el === document.activeElement)) {
          await page.keyboard.press('Enter');
          return;
        }
        await page.keyboard.press('ArrowDown');
      }
      throw Error('Unreachable control ' + name);
    }
    const a = await makeTV(3011),
      b = await makeTV(3012);
    await select(a, 'Create invitation');
    // A fixture substitutes for manually exchanging the two private codes.
    await b
      .getByPlaceholder('Paste invitation')
      .fill(await a.getByLabel('Your invitation').inputValue());
    await select(b, 'Join visit');
    await a
      .getByPlaceholder('Paste reply')
      .fill(await b.getByLabel('Your reply').inputValue());
    await select(a, 'Connect');
    assert.equal(
      await a.locator('.visit-number').innerText(),
      await b.locator('.visit-number').innerText(),
    );
    await select(a, 'Numbers match');
    await select(b, 'Numbers match');
    await select(b, 'Audio call');
    await a.getByText('Incoming audio call').waitFor();
    assert.equal(await a.evaluate(() => window.tracks.length), 0);
    await select(a, 'Accept');
    for (const page of [a, b])
      await page.getByText('Audio call connected').waitFor();
    await select(a, 'Mute');
    await a.keyboard.press('Escape');
    await a.waitForFunction(() => document.title === 'Visit ended');
    await b.getByRole('button', { name: 'Start over' }).waitFor();
    for (const page of [a, b]) {
      assert.deepEqual(
        await page.evaluate(() => window.tracks.map((t) => t.readyState)),
        ['ended'],
      );
    }
    assert.deepEqual(errors, []);
  },
);
