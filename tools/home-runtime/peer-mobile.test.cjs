const { test } = require('node:test');
const assert = require('node:assert/strict');
const { resolve } = require('node:path');
const { build } = require('esbuild');
const {
  visitBrowser,
  closeVisitBrowser,
  bundleVisit,
} = require('./visit-fixtures.cjs');

// Exercise the phone's fallback while Chromium runs live WebRTC peers.
// Software shader compilation can stall the invitation before its dialog.
function useMobileFallback(page) {
  return page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      return type.startsWith('webgl')
        ? null
        : getContext.call(this, type, ...args);
    };
  });
}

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
            if (event.state === 'invite') {
              if (!window.plainText) peers[1].start(event.value);
              else {
                // A compatible peer can offer plain chat without receipts.
                const prefix = 'crux-visit-1.';
                const invite = JSON.parse(atob(event.value.slice(prefix.length)));
                delete invite.receipts;
                peers[1].start(prefix + btoa(JSON.stringify(invite)));
              }
            }
            if (event.state === 'reply') peers[0].finish(event.value);
            if (event.state === 'compare') window.matches[index] = event.value;
            if (event.state === 'connected') {
              const mount = () => createRoot(document.getElementById(name)).render(<MobileVisit peer={peer}/>);
              // A call-only device ignores the hello. Later mount the other
              // companion to test mixed-capability and staggered joins.
              if (index) {
                peer.project.addEventListener('message', () => { window.sawInvitation = true; }, {once: true});
                window.mountOther = mount;
              } else {
                if (!window.plainText) {
                  // RTC ordering is per channel. Hold back the capability
                  // frames while the first chat travels in the other lane.
                  const files = peer.files;
                  const send = files.send.bind(files);
                  const held = [];
                  files.send = value => held.push(value);
                  window.releaseHello = () => {
                    files.send = send;
                    held.forEach(send);
                  };
                }
                mount();
              }
            }
            if (event.state === 'message' || event.state === 'receipt')
              deliverMobile(peer, event);
            if (event.state === 'error') throw Error('Companion handshake failed');
          }, undefined, undefined, undefined, false, '', false, true);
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
    const a = page.locator('#one');
    const b = page.locator('#two');
    async function connect(plainText = false) {
      await page.goto('https://visit.invalid/');
      await page.evaluate((plain) => {
        window.plainText = plain;
      }, plainText);
      await page.addScriptTag({ content: code });
      await page.waitForFunction(
        () => window.matches[0] && window.matches[0] === window.matches[1],
      );
      assert.equal(await page.locator('textarea').count(), 0);
      await page.evaluate(() => window.accept());
      await page.waitForFunction(() => !!window.mountOther);
      await a.locator('section').waitFor({ state: 'attached' });
      assert.equal(await a.locator('section').isVisible(), false);
      await page.evaluate(() => window.mountOther());
    }
    await connect();
    const button = (side, name) =>
      side.getByRole('button', { name, exact: true });
    for (const [from, to, text] of [
      [a, b, 'Across the garden'],
      [b, a, 'And back again'],
    ]) {
      await from.getByLabel('Visit message', { exact: true }).fill(text);
      await button(from, 'Send').click();
      await from.getByText('You · Delivered').waitFor();
      if (from === a) {
        await button(a, 'Build together').click();
        await button(a, 'Write').click();
        await page.waitForFunction(() => window.sawInvitation);
        assert.equal(await b.locator('section').isVisible(), false);
        await page.evaluate(() => window.releaseHello());
        await button(b, 'Join Builder').waitFor();
        assert.equal(await b.getByLabel('Project content').count(), 0);
        await button(b, 'Decline').click();
        await a.getByText('Invitation declined.').waitFor();
      }
      await to.getByText(text).waitFor();
      assert.equal(
        await from
          .locator('input[type=file]')
          .evaluate((el) => el.multiple || el.hasAttribute('capture')),
        false,
      );
    }
    const offer = async (side) => {
      await side.locator('input[type=file]').setInputFiles({
        name: 'test.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('two devices'),
      });
      await button(side, 'Offer 1 file').click();
    };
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

    // A plain-text connection has no positive evidence for outbound lines.
    await connect(true);
    await a.getByLabel('Visit message', { exact: true }).fill('No receipt');
    await button(a, 'Send').click();
    await b.getByText('No receipt', { exact: true }).waitFor();
    await button(a, 'Keep messages').click();
    await a.getByText(/Only received messages can be saved/).waitFor();
    assert.equal(await button(a, 'Save on this device').count(), 0);
    await button(b, 'Keep messages').click();
    await b
      .getByRole('log', { name: 'Saved messages' })
      .getByText('No receipt')
      .waitFor();
    await page.evaluate(() => window.disconnect());
    assert.deepEqual(errors, []);
  },
);

// Use the deployed entrypoint and its actual compiler flags. The private
// helper is simulated here. The two Chromium endpoints carry live RTC data.
test(
  'mobile companions exchange messages during a saved direct visit without enabling owner or TV file access',
  { timeout: 45000 },
  async (t) => {
    await bundleVisit(false);
    const scripts = await bundleVisit(true);
    const browser = await visitBrowser(t);
    t.after(() => closeVisitBrowser(browser));
    const directory = [
      { id: 'a'.repeat(64), label: 'Fern', ringing: false },
      { id: 'b'.repeat(64), label: 'Willow', ringing: true },
    ];
    const errors = [];
    const selected = [];
    const copies = new Map();
    let offer, reply;
    async function open(incoming, blocked = false) {
      const page = await browser.newPage({
        viewport: { width: 390, height: 830 },
        // Match the browser interaction suite's software rendering budget.
        deviceScaleFactor: 0.35,
        reducedMotion: 'reduce',
      });
      page.setDefaultTimeout(7500);
      page.on('pageerror', (e) => errors.push(e.name));
      await useMobileFallback(page);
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
        if (blocked && ['direct-call', 'direct-wait'].includes(action))
          return route.fulfill({ status: 409, json: {} });
        let json = {};
        switch (action) {
          case 'visit-archive': {
            if (incoming) errors.push('Unrequested save on the visitor');
            const { op, name, snapshot } = req.postDataJSON();
            if (op === 'save')
              copies.set(id, { id, name, snapshot, saved: Date.now() });
            else if (op === 'list' || op === 'drafts')
              json = {
                items: [...copies.values()]
                  .filter(({ snapshot }) => op === 'list' || snapshot.creation)
                  .map(({ id, name, saved }) => ({
                  id,
                  name,
                  saved,
                })),
              };
            else if (op === 'open') json = copies.get(id);
            else if (op === 'delete') copies.delete(id);
            else errors.push('unknown archive action');
            break;
          }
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
    const click = (side, name) =>
      side.getByRole('button', { name, exact: true }).click();
    for (const incoming of [true, false]) {
      const blocked = await open(incoming, true);
      if (incoming) await click(blocked, 'Open visit');
      else {
        await click(blocked, 'Direct visit');
        await click(blocked, 'Willow · Ringing on');
        await click(blocked, 'Connect to saved TV');
      }
      await blocked.getByRole('alert').waitFor();
      assert.equal(await blocked.getByText('Assisted setup').count(), 0);
      if (incoming) {
        assert.equal(await blocked.getByText('Try direct again').count(), 0);
      } else {
        await click(blocked, 'Try direct again');
        await blocked.getByText('Fern · Silent').waitFor();
      }
      assert.equal(await blocked.evaluate(() => captures), 0);
      await blocked.close();
    }
    const receiver = await open(true);
    await receiver
      .getByRole('button', { name: 'Decline', exact: true })
      .waitFor();
    assert.equal(offer, undefined);
    const caller = await open(false);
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
    const started = await caller.evaluate(() => Date.now());
    await textbox(caller).fill('A visit');
    await textbox(caller).press('Shift+Enter');
    await textbox(caller).pressSequentially('again');
    await click(caller, 'Send');
    await receiver.getByText('A visit again').waitFor();
    await caller.getByText('You · Delivered').waitFor();
    assert.deepEqual(selected, [directory[1].id, directory[1].id]);
    assert.equal(copies.size, 0);
    await click(caller, 'Keep messages');
    await click(caller, 'Cancel');
    assert.equal(copies.size, 0);
    await click(caller, 'Keep messages');
    await textbox(receiver).fill('After review');
    await click(receiver, 'Send');
    await caller.getByText('After review', { exact: true }).waitFor();
    await click(caller, 'Save on this device');
    await caller.getByText(/Saved on this device/).waitFor();
    const first = [...copies.values()][0].snapshot.messages;
    const sentAt = first[0].at;
    assert.ok(Number.isSafeInteger(sentAt) && sentAt >= started &&
      sentAt <= await caller.evaluate(() => Date.now()));
    assert.deepEqual(first, [
      { mine: true, text: 'A visit\nagain', at: sentAt },
    ]);
    await click(caller, 'Build together');
    await click(caller, 'Write');
    await receiver.getByText(/Join a shared/).waitFor();
    const content = (page) =>
      page.getByLabel('Project content', { exact: true });
    assert.equal(await content(receiver).count(), 0);
    await click(receiver, 'Join Builder');
    await content(caller).waitFor();
    for (const page of [caller, receiver]) {
      await page.locator('.visit-heading').getByText('Willow').waitFor();
      assert.equal(
        await page.getByRole('button', { name: 'Leave visit' }).count(),
        1,
      );
    }
    assert.equal(await textbox(caller).isVisible(), false);
    await click(caller, 'Show chat');
    await textbox(caller).waitFor();
    await content(caller).fill('Opening');
    await receiver.waitForFunction(
      () =>
        document.querySelector('textarea[aria-label="Project content"]')
          ?.value === 'Opening',
    );
    await content(receiver).fill('Opening together');
    await caller.waitForFunction(
      () =>
        document.querySelector('textarea[aria-label="Project content"]')
          ?.value === 'Opening together',
    );
    await click(caller, 'Keep draft');
    await click(caller, 'Save on this device');
    await caller
      .getByText(/Saved on this device/)
      .nth(1)
      .waitFor();
    assert.equal(copies.size, 2);
    await click(caller, 'End session');
    await click(caller, 'Saved drafts');
    const picker = caller.getByRole('region', { name: 'Choose a saved draft' });
    assert.equal(await picker.getByText(/Conversation/).count(), 0);
    await picker.getByRole('button', { name: /Our project ·/ }).click();
    await picker.getByText('Opening together', { exact: true }).waitFor();
    await picker.getByText('Willow', { exact: true }).waitFor();
    await click(picker, 'Cancel');
    assert.equal(await receiver.getByText(/Join a shared/).count(), 0);
    await click(caller, 'Music');
    await click(receiver, 'Join music');
    await click(receiver, 'Pluck');
    await click(receiver, 'Row 2, step 2');
    await caller.getByText('Friend · pluck').waitFor();
    await caller.getByRole('button', { name: 'Row 2, step 2, friend playing' }).waitFor();
    await click(receiver, 'End music');
    await click(caller, 'Write');
    await click(receiver, 'Block Builder for this visit');
    await receiver.getByText(/Builder is off/).waitFor();
    // A failed send must leave the text editable without a phantom message.
    await caller.evaluate(() => {
      const send = RTCDataChannel.prototype.send;
      RTCDataChannel.prototype.send = function (value) {
        if (this.label === 'messages' && String(value).startsWith('m:')) {
          RTCDataChannel.prototype.send = send;
          throw new Error('Channel temporarily unavailable');
        }
        return send.call(this, value);
      };
    });
    await textbox(caller).fill('Still connected');
    await click(caller, 'Send');
    await caller.getByText('Message not sent. Try again.').waitFor();
    assert.equal(await textbox(caller).inputValue(), 'Still connected');
    assert.equal(await caller.getByRole('log').getByText('Still connected').count(), 0);
    await click(caller, 'Send');
    await receiver.getByText('Still connected', { exact: true }).waitFor();
    await caller
      .getByRole('button', { name: 'Close Builder' })
      .waitFor({ state: 'hidden' });
    for (const page of [caller, receiver]) {
      assert.equal(await page.evaluate(() => window.captures), 0);
      assert.equal(
        await page
          .locator('dialog')
          .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
        true,
      );
    }
    // Lose the receipt, then the visit. Keep local review possible without
    // turning an uncertain delivery or unsent text into a saved message.
    await receiver.evaluate(() => {
      const send = RTCDataChannel.prototype.send;
      RTCDataChannel.prototype.send = function (value) {
        if (this.label === 'messages' && String(value).startsWith('a:')) {
          window.dropVisit = () => this.close();
          return;
        }
        return send.call(this, value);
      };
    });
    await textbox(caller).fill('Did this arrive?');
    await click(caller, 'Send');
    await receiver.getByText('Did this arrive?', { exact: true }).waitFor();
    await textbox(caller).fill('Local only 🌱');
    await receiver.evaluate(() => window.dropVisit());
    await caller.getByText('Visit ended', { exact: true }).waitFor();
    await caller.getByText('You · Delivery unknown').waitFor();
    assert.equal(await caller.getByLabel('Unsent draft').inputValue(), 'Local only 🌱');
    assert.equal(await textbox(caller).count(), 0);
    assert.equal(await caller.getByText('Send', { exact: true }).count(), 0);
    assert.equal(copies.size, 2);
    await click(caller, 'Keep messages');
    await caller.getByRole('log', { name: 'Saved messages' }).getByText('Still connected').waitFor();
    await caller.getByLabel('Saved copy name').fill('After disconnect');
    await click(caller, 'Save on this device');
    await caller.waitForFunction(() => document.querySelector('.builder-copy[data-review]') === null);
    const later = [...copies.values()][2].snapshot.messages;
    const [, received, retried] = later.map(line => line.at);
    assert.ok(Number.isSafeInteger(received) && Number.isSafeInteger(retried) &&
      sentAt <= received && received <= retried && retried <= await caller.evaluate(() => Date.now()));
    assert.deepEqual(later, [
      { mine: true, text: 'A visit\nagain', at: sentAt },
      { mine: false, text: 'After review', at: received },
      { mine: true, text: 'Still connected', at: retried },
    ]);
    await receiver.close();
    await caller.close();
    const fresh = await open(false);
    assert.equal(await fresh.getByLabel('Unsent draft').count(), 0);
    await click(fresh, 'Saved visits');
    await fresh.getByRole('button', { name: /After disconnect ·/ }).click();
    await fresh.getByText('Still connected').waitFor();
    await click(fresh, 'Delete copy');
    await click(fresh, 'Delete permanently');
    await fresh.getByRole('button', { name: /Conversation ·/ }).click();
    await fresh.getByText('A visit again').waitFor();
    assert.equal(await fresh.getByText('After review').count(), 0);
    await click(fresh, 'Delete copy');
    await click(fresh, 'Cancel');
    assert.equal(copies.size, 2);
    await click(fresh, 'Delete copy');
    await click(fresh, 'Delete permanently');
    await fresh.getByRole('button', { name: /Our project ·/ }).click();
    await fresh.getByText('Opening together').waitFor();
    assert.equal(copies.size, 1);
    // Reopen in a new visit. No connection, draft or consent carries over.
    offer = reply = undefined;
    const next = await open(true);
    await click(next, 'Open visit');
    await next.getByText('Waiting for your saved TV').waitFor();
    await click(fresh, 'Direct visit');
    await click(fresh, 'Willow · Ringing on');
    await click(fresh, 'Connect to saved TV');
    await click(fresh, 'Build together');
    await click(fresh, 'Saved drafts');
    const choices = fresh.getByRole('region', { name: 'Choose a saved draft' });
    await choices.getByRole('button', { name: /Our project ·/ }).click();
    await click(choices, 'Send invitation');
    await next.getByText(/Join a shared/).waitFor();
    assert.equal(await content(next).count(), 0);
    assert.equal(await next.getByText('Opening together').count(), 0);
    await click(next, 'Join Builder');
    await content(next).waitFor();
    assert.equal(await content(next).inputValue(), 'Opening together');
    // A local review belongs to the visit. Closing the remote editor must
    // not silently replace it with the last edit or save anything.
    const visitTitle = await next.getByLabel('Project title').inputValue();
    await click(fresh, 'Keep draft');
    const privateName = 'Private first version';
    await fresh.getByLabel('Saved copy name').fill(privateName);
    assert.equal(await next.getByLabel('Saved copy name').count(), 0);
    assert.equal(await next.getByLabel('Project title').inputValue(), visitTitle);
    await content(next).fill('Another chapter');
    await fresh.waitForFunction(
      () => document.querySelector('textarea[aria-label="Project content"]')?.value === 'Another chapter',
    );
    assert.equal(await next.getByLabel('Project title').inputValue(), visitTitle);
    await click(next, 'Leave visit');
    await fresh.getByText('Visit ended', { exact: true }).waitFor();
    assert.equal(await fresh.getByLabel('Saved copy name').count(), 1);
    assert.equal(await fresh.getByLabel('Saved copy name').inputValue(), privateName);
    assert.equal(copies.size, 1);
    await click(fresh, 'Save on this device');
    await fresh.getByText(/Saved on this device/).waitFor();
    const reviewed = [...copies.values()][1];
    assert.equal(reviewed.name, privateName);
    assert.equal(reviewed.snapshot.creation.body, 'Opening together');
    await fresh.getByText('Last shared draft').click();
    await click(fresh, 'Keep draft');
    await fresh.getByText('Another chapter', { exact: true }).waitFor();
    await click(fresh, 'Cancel');
    assert.equal(copies.size, 2);
    assert.equal([...copies.values()][0].snapshot.creation.body, 'Opening together');
    await fresh.close();
    await next.close();
    const dialer = await open(false);
    assert.equal(await dialer.getByLabel('Saved copy name').count(), 0);
    await click(dialer, 'Direct visit');
    await click(dialer, 'Add another TV');
    await click(dialer, 'Enter direct code');
    const paste = dialer.getByLabel('Type or paste code');
    const dial = dialer.getByRole('button', { name: 'Connect', exact: true });
    for (const size of [18, 48]) {
      const prefix = (size === 18 ? '4' : '6') + '1'.repeat(size - 3);
      const check = String(BigInt(prefix) % 97n).padStart(2, '0');
      const invitation = prefix + check;
      await paste.fill(invitation.match(/.{6}/g).join(' '));
      assert.equal(await dial.isEnabled(), true);
      await paste.fill(invitation + '8');
      assert.equal(await dial.isEnabled(), false);
      await paste.fill(prefix + (check === '99' ? '00' : '99'));
      assert.equal(await dial.isEnabled(), false);
    }
    assert.deepEqual(errors, []);
  },
);

// Native signatures and service requests have separate protocol tests. Bridge
// only the approved offers and answers here. WebRTC still carries the media.
for (const scenario of [
  'invalid setup',
  'approval',
  'ring',
  ...(process.env.CG_TV_RELAY_BIN ? ['relay'] : []),
  'trio',
])
  test(
    'mobile assisted profiles keep the approved audience and wait for explicit consent · ' +
      scenario,
    { timeout: 60000 },
    async (t) => {
      const scripts = await bundleVisit(true);
      const browser = await visitBrowser(t);
      t.after(() => closeVisitBrowser(browser));
      const family = 'meet.invalid:9443',
        discovery = 'stun:meet.invalid:3478';
      const pair = { family, paired: true, discovery };
      const group = { family, groupOnly: true, temporary: true, groupSeat: 0 };
      const failures = [];
      const rooms = new Map();
      const click = (page, name) =>
        page.getByRole('button', { name, exact: true }).click();
      async function open(options, seat = 0, signed = true, grant) {
        const page = await browser.newPage({
          viewport: { width: 375, height: 720 },
          deviceScaleFactor: 0.35,
          reducedMotion: 'reduce',
        });
        page.setDefaultTimeout(9000);
        page.on('pageerror', (e) => failures.push(e.name));
        const actions = [];
        page.on('dialog', async (dialog) => {
          if (
            !grant ||
            dialog.type() !== 'prompt' ||
            dialog.message() !== 'TV family relay' ||
            dialog.defaultValue() !== grant.address
          ) {
            failures.push('unexpected relay request');
            return dialog.dismiss();
          }
          actions.push('pass');
          await dialog.accept(JSON.stringify(grant));
        });
        await useMobileFallback(page);
        await page.addInitScript(() => {
          window.policies = [];
          window.RTCPeerConnection = class extends RTCPeerConnection {
            constructor(config) {
              super(config);
              window.policies.push(this.getConfiguration().iceTransportPolicy);
            }
          };
          const media = navigator.mediaDevices;
          const capture = media.getUserMedia.bind(media);
          window.captures = 0;
          media.getUserMedia = (arg) => {
            window.captures++;
            return capture(arg);
          };
        });
        await page.route('**/*', async (route) => {
          const req = route.request();
          const { pathname, origin } = new URL(req.url());
          if (origin === 'https://visit.invalid') {
            if (pathname === '/')
              return route.fulfill({
                contentType: 'text/html',
                body: '<!doctype html><div id="visit"></div>',
              });
            if (pathname === '/face.ttf') return route.fulfill({ status: 204 });
            if (pathname === '/exchange' && req.method() === 'POST') {
              const input = req.postDataJSON();
              const { action, other, code } = input;
              actions.push(action);
              if (action === 'options') return route.fulfill({ json: options });
              if (action === 'stop') return route.fulfill({ json: {} });
              if (action === 'ring') {
                if (
                  !options.canRing ||
                  input.family !== family ||
                  input.discovery ||
                  input.relay !== grant?.address ||
                  actions.join() !== 'options,ring'
                )
                  failures.push('unexpected ring');
                return route.fulfill({ json: {} });
              }
              const mode = options.groupOnly ? 'group' : 'family';
              if (
                [mode + '-host', mode + '-join', mode + '-reply'].includes(
                  action,
                )
              ) {
                if (
                  input.discovery ||
                  (!action.endsWith('reply') &&
                    (input.relay !== grant?.address ||
                      input.family !== family)) ||
                  (action === 'family-reply' && input.relay) ||
                  (grant && !actions.includes('pass'))
                )
                  failures.push('wrong endpoint');
                const target = mode === 'group' ? other : 1 - seat;
                const key = mode + [seat, target].sort().join('-');
                if (!rooms.has(key))
                  rooms.set(key, {
                    offer: Promise.withResolvers(),
                    reply: Promise.withResolvers(),
                  });
                const { offer, reply } = rooms.get(key);
                if (action.endsWith('host')) offer.resolve(code);
                if (action.endsWith('reply')) reply.resolve(code);
                const result = action.endsWith('host')
                  ? await reply.promise
                  : action.endsWith('join')
                    ? await offer.promise
                    : undefined;
                return route.fulfill({
                  json: { verifiedPair: signed, code: result },
                });
              }
            }
          }
          failures.push(pathname);
          return route.abort();
        });
        await page.goto('https://visit.invalid/');
        await page.addStyleTag({ content: scripts.css });
        await page.addScriptTag({ content: scripts.js });
        if (
          options.paired &&
          !options.discovery &&
          !options.canRing &&
          (options.answerDirect === true ||
            (grant && options.answerRelay === grant.address))
        )
          return page;
        await page.locator('dialog h2').waitFor();
        assert.deepEqual(actions, ['options']);
        if (
          grant ||
          (options.canRing === true &&
            !options.groupOnly &&
            !options.answerDirect)
        )
          return page;
        assert.equal(
          await page
            .getByRole('button', {
              name: /Ring|Direct visit|Host a visit|relay/i,
            })
            .count(),
          0,
        );
        return page;
      }
      if (scenario === 'invalid setup') {
        for (const invalid of [
          { ...pair, answerDirect: true },
          { ...pair, contact: 'host' },
          { ...pair, answerDiscovery: 'stun:meet.invalid:3479' },
          { ...pair, answerDirect: true, canRing: true },
          { ...group, canRing: true },
          { ...pair, relay: 'turns:relay.invalid:65536' },
          { ...pair, relay: 'turns:user@relay.invalid:443' },
          {
            ...pair,
            relay: 'turns:relay.invalid:443',
            answerRelay: 'turns:other.invalid:443',
          },
          { ...pair, discovery: 'stun:different.invalid:3478' },
          { ...pair, relay: 'turn:meet.invalid:3478' },
          { ...group, temporary: false },
          { family },
        ]) {
          const page = await open(invalid);
          assert.match(
            await page.getByRole('alert').innerText(),
            /Close visit/,
          );
          await page.getByRole('button', { name: 'Close visit' }).waitFor();
          await page.close();
        }
      } else if (scenario === 'approval') {
        for (const signed of [false, true]) {
          rooms.clear();
          const a = await open(pair, 0, signed),
            b = await open(pair, 1);
          assert.equal(
            await a
              .getByRole('button', { name: 'Direct', exact: true })
              .getAttribute('aria-pressed'),
            'true',
          );
          await click(a, 'Invite');
          await click(b, 'Wait for invitation');
          if (!signed) {
            await a.getByRole('alert').waitFor();
            assert.equal(await a.getByText('Continue visit').count(), 0);
          } else {
            await click(a, 'Continue visit');
            await click(b, 'Continue visit');
            await a.getByLabel('Visit message', { exact: true }).fill('Hello');
            await click(a, 'Send');
            await b.getByText('Hello', { exact: true }).waitFor();
          }
          for (const page of [a, b]) {
            assert.equal(await page.evaluate(() => window.captures), 0);
            await page.close();
          }
        }
      } else if (scenario === 'ring' || scenario === 'relay') {
        // Simulate acceptance in the native prompt. Ringing needs no pass.
        const fixture =
          scenario === 'relay'
            ? await require('./tv-call-fixtures.cjs').familyRelay(t, 3)
            : undefined;
        rooms.clear();
        const relay = fixture?.relay;
        const a = await open(
          { ...pair, canRing: true, relay },
          0,
          true,
          fixture?.grants[0],
        );
        assert.equal(
          await a
            .getByRole('button', { name: 'Direct', exact: true })
            .getAttribute('aria-pressed'),
          'true',
        );
        if (relay) await click(a, 'Family relay');
        await click(a, 'Ring');
        await a.getByText('Invitation delivered').waitFor();
        const b = await open(
          {
            family,
            paired: true,
            ...(relay ? { relay, answerRelay: relay } : { answerDirect: true }),
          },
          1,
          true,
          fixture?.grants[1],
        );
        for (const page of [a, b]) await click(page, 'Continue visit');
        await a.getByLabel('Visit message', { exact: true }).fill('Hi');
        await click(a, 'Send');
        await b.getByText('Hi', { exact: true }).waitFor();
        for (const page of [a, b]) {
          assert.deepEqual(await page.evaluate(() => window.policies), [
            relay ? 'relay' : 'all',
          ]);
          assert.equal(await page.evaluate(() => window.captures), 0);
          await page.close();
        }
        if (relay) {
          const trio = await open(
            { ...group, relay },
            0,
            true,
            fixture.grants[2],
          );
          assert.equal(
            await trio
              .getByRole('button', { name: 'Direct', exact: true })
              .getAttribute('aria-pressed'),
            'true',
          );
          await click(trio, 'Family relay');
          assert.equal(await trio.evaluate(() => window.policies.length), 0);
          await trio.close();
        }
      } else {
        // Start each software-rendered scene before loading the next. These
        // represent separate phones. Consent and the call still run together.
        const pages = [];
        for (const groupSeat of [0, 1, 2])
          pages.push(await open({ ...group, groupSeat }, groupSeat));
        const all = (fn) => Promise.all(pages.map(fn));
        await all((page) => click(page, 'Start together'));
        await all((page) =>
          page
            .getByText('All three participants verified.', { exact: false })
            .waitFor(),
        );
        await all(async (page) =>
          assert.equal(await page.evaluate(() => window.captures), 0),
        );
        await all((page) => click(page, 'Audio only'));
        await all((page) => page.locator('.tv-tiles figure').nth(1).waitFor());
        await all(async (page) =>
          assert.equal(await page.evaluate(() => window.captures), 1),
        );
      }
      assert.deepEqual(failures, []);
    },
  );
