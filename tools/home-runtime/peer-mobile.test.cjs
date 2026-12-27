const { test } = require('node:test');
const assert = require('node:assert/strict');
const { resolve } = require('node:path');
const { build } = require('esbuild');
const { visitBrowser, closeVisitBrowser } = require('./visit-fixtures.cjs');

// Exercise the shared companion UI over two real local GardenPeer connections.
// No owner API, native bridge, external service, device access or real files.
test(
  'companion visits negotiate text and explicit file transfers after approval',
  { timeout: 45000 },
  async (t) => {
    const { outputFiles } = await build({
      define: { __MOBILE_VISIT__: 'true', __TV_PROBE__: 'true' },
      stdin: {
        loader: 'tsx',
        resolveDir: resolve(__dirname, '../../apps/home-web/src'),
        contents: `
        import {createRoot} from 'react-dom/client';
        import {GardenPeer} from './gardenPeer';
        import {MobileVisit, deliverMobile} from './MobileVisit';
        window.matches = [];
        const peers = ['one','two'].map((name, index) => {
          const peer = new GardenPeer(event => {
            if (event.state === 'invite') peers[1].start(event.value);
            if (event.state === 'reply') peers[0].finish(event.value);
            if (event.state === 'compare') window.matches[index] = event.value;
            if (event.state === 'connected') {
              const mount = () => createRoot(document.getElementById(name)).render(<MobileVisit peer={peer}/>);
              // A call-only device ignores the hello. Later mount the other
              // companion to test mixed-capability and staggered joins.
              if (index) window.mountOther = mount;
              else mount();
            }
            if (event.state === 'message' || event.state === 'receipt')
              deliverMobile(peer, event);
            if (event.state === 'error') throw Error('Companion handshake failed');
          });
          return peer;
        });
        window.accept = () => peers.forEach(peer => peer.confirm());
        window.disconnect = () => peers.forEach(peer => peer.close());
        peers[0].start();
      `,
      },
      write: false,
      bundle: true,
      minify: true,
      jsx: 'automatic',
      target: 'es2022',
    });
    const code = outputFiles[0].text;
    assert.doesNotMatch(
      code,
      /\/api\/|localStorage|sessionStorage|clipboard\.writeText|fetch\(/,
    );
    const browser = await visitBrowser(t);
    t.after(() => closeVisitBrowser(browser));
    const page = await browser.newPage({
      viewport: { width: 390, height: 830 },
    });
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.name));
    await page.route('**/*', (route) => {
      if (route.request().url() === 'https://visit.invalid/')
        return route.fulfill({
          contentType: 'text/html',
          body: '<main id="one"></main><main id="two"></main>',
        });
      errors.push('unexpected network access');
      return route.abort();
    });
    await page.goto('https://visit.invalid/');
    await page.addScriptTag({ content: code });
    await page.waitForFunction(
      () => window.matches[0] && window.matches[0] === window.matches[1],
    );
    assert.equal(await page.locator('textarea').count(), 0);
    await page.evaluate(() => window.accept());
    await page.waitForFunction(() => !!window.mountOther);
    const a = page.locator('#one');
    const b = page.locator('#two');
    await a.locator('section').waitFor({ state: 'attached' });
    assert.equal(await a.locator('section').isVisible(), false);
    await page.evaluate(() => window.mountOther());
    const button = (side, name) =>
      side.getByRole('button', { name, exact: true });
    for (const [from, to, text] of [
      [a, b, 'Across the garden'],
      [b, a, 'And back again'],
    ]) {
      await from.getByLabel('Visit message', { exact: true }).fill(text);
      await button(from, 'Send').click();
      await to.getByText(text).waitFor();
      await from.getByText('You · Delivered').waitFor();
      assert.equal(
        await from
          .locator('input[type=file]')
          .evaluate((el) => el.multiple || el.hasAttribute('capture')),
        false,
      );
    }
    const offer = (side) =>
      side.locator('input[type=file]').setInputFiles({
        name: 'test.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('two devices'),
      });
    await offer(a);
    await button(b, 'Decline file').click();
    await a.locator('input[type=file]:enabled').waitFor();
    assert.equal(await b.getByText('Download file').count(), 0);
    await offer(a);
    await button(b, 'Accept file').click();
    const link = b.getByRole('link', { name: 'Download file' });
    await link.waitFor();
    assert.equal(await link.getAttribute('download'), 'test.txt');
    assert.match(await link.getAttribute('href'), /^blob:/);
    await page.evaluate(() => {
      window.attempts = [];
      window.saveVisitFile = async (name, file) => {
        window.attempts.push([name, await file.text()]);
        return window.attempts.length > 1;
      };
    });
    await offer(b);
    await button(a, 'Accept file').click();
    await button(a, 'Download file').waitFor();
    assert.deepEqual(await page.evaluate(() => window.attempts), []);
    await button(a, 'Download file').click();
    await button(a, 'Download file').click();
    await a.getByText('Saved to device.').waitFor();
    assert.deepEqual(
      await page.evaluate(() => window.attempts),
      Array(2).fill(['test.txt', 'two devices']),
    );
    assert.equal(
      await page.evaluate(() => !!document.querySelector('video,audio')),
      false,
    );
    assert.deepEqual(errors, []);
    await page.evaluate(() => window.disconnect());
  },
);

// Use the deployed entrypoint and its actual compiler flags. The private
// helper is simulated here. The two Chromium endpoints carry live RTC data.
test(
  'mobile companions exchange messages during a saved direct visit without enabling owner or TV file access',
  { timeout: 45000 },
  async (t) => {
    async function bundle(mobile) {
      const { outputFiles } = await build({
        define: { __MOBILE_VISIT__: String(mobile), __TV_PROBE__: 'true' },
        entryPoints: [
          resolve(__dirname, '../../apps/home-web/src/tv-call.tsx'),
        ],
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
        outputFiles.map((f) => [
          f.path.endsWith('.css') ? 'css' : 'js',
          f.text,
        ]),
      );
      assert.doesNotMatch(
        scripts.js,
        /\/api\/|sessionStorage|localStorage|clipboard\.writeText/,
      );
      if (!mobile)
        assert.doesNotMatch(
          scripts.js,
          /createObjectURL|saveVisitFile|mobile-share-v1|Messages and files/,
        );
      else assert.match(scripts.js, /mobile-share-v1:hello/);
      return scripts;
    }
    await bundle(false);
    const scripts = await bundle(true);
    const browser = await visitBrowser(t);
    t.after(() => closeVisitBrowser(browser));
    const directory = [
      { id: 'a'.repeat(64), label: 'Fern', ringing: false },
      { id: 'b'.repeat(64), label: 'Willow', ringing: true },
    ];
    const errors = [];
    const selected = [];
    let offer, reply;
    async function open(incoming) {
      const page = await browser.newPage({
        viewport: { width: 390, height: 830 },
        reducedMotion: 'reduce',
      });
      page.setDefaultTimeout(7500);
      page.on('pageerror', (e) => errors.push(e.name));
      await page.addInitScript(() => {
        window.captures = 0;
        navigator.mediaDevices.getUserMedia = async () => {
          window.captures++;
          throw Error('Unexpected capture');
        };
      });
      await page.route('**/*', async (route) => {
        const req = route.request();
        const { pathname, origin } = new URL(req.url());
        if (origin !== 'https://visit.invalid') {
          errors.push('unexpected remote');
          return route.abort();
        }
        if (pathname === '/')
          return route.fulfill({
            contentType: 'text/html',
            body: '<!doctype html><div id="visit"></div>',
          });
        if (pathname === '/face.ttf') return route.fulfill({ status: 204 });
        if (pathname !== '/exchange' || req.method() !== 'POST') {
          errors.push('unexpected endpoint');
          return route.abort();
        }
        const { action, id, code, enabled, label } = req.postDataJSON();
        let json = {};
        switch (action) {
          case 'options':
            if (incoming)
              json = {
                incoming: { id: directory[1].id, label: directory[1].label },
              };
            break;
          case 'direct-status':
            json = { contacts: directory };
            break;
          case 'direct-ringing':
          case 'direct-rename':
            if (id !== directory[0].id) errors.push('wrong contact');
            if (action === 'direct-ringing') directory[0].ringing = enabled;
            else directory[0].label = label;
            break;
          case 'direct-wait':
            selected.push(id);
            offer = code;
            break;
          case 'direct-call':
            selected.push(id);
            json = { code: offer };
            break;
          case 'reply':
            reply = code;
            break;
          case 'poll':
            json = { code: reply };
            break;
          case 'direct-card':
          case 'stop':
            break;
          default:
            errors.push('unexpected exchange');
        }
        return route.fulfill({ json });
      });
      await page.goto('https://visit.invalid/');
      await page.addStyleTag({ content: scripts.css });
      await page.addScriptTag({ content: scripts.js });
      return page;
    }
    const receiver = await open(true);
    const caller = await open(false);
    const click = (side, name) =>
      side.getByRole('button', { name, exact: true }).click();
    await receiver
      .getByRole('button', { name: 'Decline', exact: true })
      .waitFor();
    assert.equal(offer, undefined);
    await click(caller, 'Direct visit');
    await click(caller, 'Fern · Silent');
    await click(caller, 'Rename TV');
    await caller.getByLabel('TV name').fill('Birch');
    await click(caller, 'Save name');
    await click(caller, 'Allow ringing');
    await click(caller, 'Cancel');
    assert.equal(directory[0].ringing, false);
    await click(caller, 'Allow ringing');
    await click(caller, 'Allow ringing');
    await click(caller, 'Silence ringing');
    await caller.getByRole('button', { name: 'Allow ringing' }).waitFor();
    await click(caller, 'Saved TVs');
    await caller.getByRole('button', { name: 'Birch · Silent' }).waitFor();
    await click(caller, 'Willow · Ringing on');
    assert.deepEqual(selected, []);
    await click(receiver, 'Open visit');
    await receiver.getByText('Waiting for your saved TV').waitFor();
    await click(caller, 'Connect to saved TV');
    const textbox = (page) =>
      page.getByRole('textbox', { name: 'Visit message', exact: true });
    await textbox(caller).fill('A visit');
    await textbox(caller).press('Shift+Enter');
    await textbox(caller).pressSequentially('again');
    await click(caller, 'Send');
    await receiver.getByText('A visit again').waitFor();
    await caller.getByText('You · Delivered').waitFor();
    assert.deepEqual(selected, [directory[1].id, directory[1].id]);
    for (const page of [caller, receiver]) {
      assert.equal(await page.evaluate(() => window.captures), 0);
      assert.equal(
        await page
          .locator('dialog')
          .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
        true,
      );
    }
    assert.deepEqual(errors, []);
  },
);
