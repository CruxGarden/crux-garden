const { chromium } = require('playwright');
const test = require('node:test');
const assert = require('node:assert/strict');
const { join } = require('node:path');
const { standardPad } = require('./visit-fixtures.cjs');
const assets = process.env.CG_TV_VISIT;

test(
  'two TV sessions require deliberate call consent and release camera and mic on Back',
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
        // A headless runner cannot answer Chromium's local-network prompt.
        // Limit these grants to this temporary profile and simulated devices.
        permissions: ['local-network-access', 'microphone', 'camera'],
        viewport: { width: 1280, height: 720 },
        // Match browser.test.cjs for software Plasma on CI. Keep CSS layout,
        // media capture, decoding and playback at their original sizes.
        deviceScaleFactor: 0.35,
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
        window.RTCPeerConnection = class extends RTCPeerConnection {
          constructor(config) {
            super(config);
            window.peer = this;
            this.channels = [];
          }
          createDataChannel(...args) {
            const channel = super.createDataChannel(...args);
            this.channels.push(channel);
            return channel;
          }
          snapshot() {
            return [
              this.signalingState,
              this.iceGatheringState,
              this.iceConnectionState,
              this.connectionState,
              this.sctp?.state || 'none',
              ...this.channels.map((c) => c.readyState),
              ...this.getTransceivers().map(
                (t) => t.currentDirection || 'pending',
              ),
            ].join('/');
          }
          close() {
            this.firstState ??= this.snapshot();
            super.close();
          }
        };
        // Snapshot before GardenPeer closes any of the three channels.
        const close = RTCDataChannel.prototype.close;
        RTCDataChannel.prototype.close = function () {
          window.peer.firstState ??= window.peer.snapshot();
          return close.call(this);
        };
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
      assert.equal(await page.getByText('Groups', { exact: true }).count(), 0);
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
    // Let GardenPeer finish its 30 s connection attempt. Wait for both TVs
    // concurrently and stop immediately if either reports a failed visit.
    async function comparison(page) {
      const result = await page
        .locator('.visit-number, [role="alert"]')
        .evaluate(
          (el) => (el.matches('.visit-number') ? el.innerText : null),
          undefined,
          { timeout: 32000 },
        );
      if (result === null) throw Error('TV visit failed before comparison');
      return result;
    }
    try {
      const [first, second] = await Promise.all([comparison(a), comparison(b)]);
      assert.ok(
        /^\d{4} \d{4}$/.test(first) && first === second,
        'Expected matching comparison numbers on both TVs',
      );
    } catch (error) {
      // Keep invitations, addresses and the comparison numbers out of CI.
      const states = await Promise.all(
        [a, b].map((page) =>
          page
            .evaluate(() => {
              const pc = window.peer;
              const alert =
                document.querySelector('[role="alert"]')?.textContent;
              const reason = !alert
                ? 'pending'
                : alert.includes('No working route')
                  ? 'route'
                  : alert.includes('invalid or expired')
                    ? 'code'
                    : alert.includes('cannot negotiate')
                      ? 'media'
                      : alert.includes('invitation expired')
                        ? 'expired'
                        : 'lost';
              return reason + '/' + (pc.firstState ?? pc.snapshot());
            })
            .catch(() => 'unavailable'),
        ),
      );
      t.diagnostic('TV_VISIT_STATE ' + states.join(' '));
      throw error;
    }
    await select(a, 'Numbers match');
    await select(b, 'Numbers match');
    const input = a.getByLabel('Visit message', { exact: true });
    await input.fill('On the TV');
    await input.press('Enter');
    await b.getByRole('log').getByText('On the TV').waitFor();
    await a.getByRole('log').getByText('You · Delivered').waitFor();
    assert.equal(
      await input.evaluate((el) => el === document.activeElement),
      true,
    );
    // A remote user poised to start audio must never confirm a surprise video
    // request with the very same OK press, even with persistent device grants.
    await a.getByRole('button', { name: 'Audio call' }).focus();
    await select(b, 'Video call');
    await a.getByText('Incoming video call').waitFor();
    assert.equal(await a.locator(':focus').innerText(), 'Decline');
    await a.keyboard.press('Enter');
    for (const page of [a, b]) {
      await page.getByText('Call declined.').waitFor();
      assert.equal(await page.evaluate(() => window.tracks.length), 0);
    }
    // The recipient can answer a video invitation with just their voice.
    await select(b, 'Video call');
    await a.getByText('Incoming video call').waitFor();
    // Connecting with Select held must not act on the default button.
    await a.bringToFront();
    await a.evaluate(standardPad);
    const hold = (index) => a.evaluate((i) => window.hold(i), index);
    await hold(0);
    assert.equal(await a.locator(':focus').innerText(), 'Decline');
    await hold(-1);
    await hold(12);
    assert.equal(await a.locator(':focus').innerText(), 'Audio only');
    await hold(-1);
    await hold(0);
    for (const page of [a, b]) {
      await page.getByText('Audio call connected').waitFor();
      assert.deepEqual(
        await page.evaluate(() => window.tracks.map((t) => t.kind)),
        ['audio'],
      );
    }
    await hold(0);
    assert.equal(await a.locator(':focus').innerText(), 'Mute');
    await hold(-1);
    await select(a, 'End call');
    await b.getByText('Call ended.').waitFor();
    await b.getByRole('log').getByText('On the TV').waitFor();
    await select(b, 'Audio call');
    await a.getByText('Incoming audio call').waitFor();
    for (const page of [a, b])
      assert.deepEqual(
        await page.evaluate(() => window.tracks.map((t) => t.readyState)),
        ['ended'],
      );
    await select(a, 'Accept');
    for (const page of [a, b])
      await page.getByText('Audio call connected').waitFor();
    await select(a, 'Mute');
    await select(b, 'End call');
    await a.getByText('Call ended.').waitFor();
    await select(a, 'Video call');
    await b.getByText('Incoming video call').waitFor();
    await b.keyboard.press('ArrowUp');
    await b.keyboard.press('ArrowUp');
    assert.equal(await b.locator(':focus').innerText(), 'Answer with video');
    assert.equal(
      await b.locator(':focus').evaluate((el) =>
        el.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: 'Enter',
            repeat: true,
            cancelable: true,
            bubbles: true,
          }),
        ),
      ),
      false,
    );
    await select(b, 'Answer with video');
    for (const page of [a, b]) {
      await page.getByText('Video call connected').waitFor();
      assert.equal(await page.locator(':focus').innerText(), 'Mute');
      await page.waitForFunction(
        () =>
          document.querySelector('video[aria-label="Other Garden"]')
            ?.videoWidth > 0,
      );
    }
    await b.setViewportSize({ width: 960, height: 540 });
    for (const page of [a, b]) {
      // The call should fill a TV without scrolling through messages to hang up.
      assert.equal(await page.locator('[role="log"]').isVisible(), false);
      const height = page.viewportSize().height;
      const picture = await page.locator('video[aria-label="Other Garden"]').boundingBox();
      assert.ok(picture.y >= 0 && picture.height >= height * 0.6);
      const controls = await page.locator('.peer-call button:visible').all();
      assert.equal(controls.length, 4);
      for (const control of controls) {
        const box = await control.boundingBox();
        assert.ok(box.y >= picture.y + picture.height - 1 && box.y + box.height <= height);
      }
    }
    await select(a, 'Pause video');
    assert.equal(
      await a.evaluate(
        () => window.tracks.find((t) => t.kind === 'video').enabled,
      ),
      false,
    );
    await select(a, 'Mute');
    await a.getByText('Muted · Camera paused').waitFor();
    // A participant can release both cameras even after a temporary pause.
    await select(b, 'Switch to audio');
    for (const page of [a, b]) {
      await page.getByText('Audio call connected').waitFor();
      assert.equal(await page.locator('video').count(), 0);
      assert.equal(await page.locator('[role="log"]').isVisible(), false);
      assert.deepEqual(
        await page.evaluate(() =>
          window.tracks
            .filter((t) => t.readyState === 'live')
            .map((t) => [t.kind, t.enabled]),
        ),
        [['audio', page === b]],
      );
      await page.waitForFunction(
        () =>
          document.querySelector('audio[aria-label="Other Garden"]')
            ?.currentTime > 0,
      );
    }
    assert.equal(await a.locator(':focus').innerText(), 'Unmute');
    assert.equal(await b.locator(':focus').innerText(), 'Mute');
    await select(a, 'Unmute');
    await hold(1);
    await a.waitForFunction(() => document.title === 'Visit ended');
    await b.getByRole('button', { name: 'Start over' }).waitFor();
    for (const page of [a, b]) {
      assert.deepEqual(
        await page.evaluate(() => window.tracks.map((t) => t.readyState)),
        ['ended', 'ended', 'ended', 'ended'],
      );
    }
    assert.deepEqual(errors, []);
  },
);
