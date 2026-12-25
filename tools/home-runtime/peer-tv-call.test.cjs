// Two isolated TV screens. Only the four device assets and the private
// exchange are reachable. Optional native loopback fixture uses real Qt TLS.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { join } = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { createInterface } = require('node:readline');

async function nativeFixture(t, port, token, relay) {
  if (!process.env.CG_TV_CALL_EXCHANGE) return;
  const child = spawn(
    process.env.CG_TV_CALL_EXCHANGE,
    port ? ['--serve', String(port)] : ['--serve'],
    {
      env: {
        ...process.env,
        CG_TV_TEST_MEETING_TOKEN: token,
        CG_TV_TEST_RELAY_ADDRESS: relay,
      },
      stdio: ['ignore', 'pipe', 'inherit'],
    },
  );
  t.after(() => child.kill());
  const [host] = await once(createInterface({ input: child.stdout }), 'line');
  assert.match(host, /^127\.0\.0\.1:\d+$/);
  return 'http://' + host;
}

async function press(page, name) {
  const button = page.getByRole('button', { name, exact: true });
  await button.waitFor();
  for (let i = 0; i < 19; i++) {
    if (await button.evaluate((el) => el === document.activeElement)) {
      await page.keyboard.press('Enter');
      return;
    }
    await page.keyboard.press('ArrowRight');
  }
  throw Error('Control not reachable with remote: ' + name);
}

async function shot(page, name) {
  if (process.env.CG_TV_CALL_SHOTS)
    await page.screenshot({
      path: join(process.env.CG_TV_CALL_SHOTS, name + '.png'),
    });
}

const routes = ['Local network', 'Family meeting'];
if (process.env.CG_TV_RELAY_BIN) routes.push('Family relay');
for (const routeName of routes)
  test(
    routeName +
      ' · two TVs make calls both ways with a remote and no private browser',
    { timeout: 90000 },
    async (t) => {
      const family = routeName !== 'Local network';
      const errors = [];
      let relay, grants;
      if (routeName === 'Family relay') {
        const fs = require('node:fs');
        const dir = fs.mkdtempSync(
          join(fs.realpathSync(require('node:os').tmpdir()), 'tv-relay-'),
        );
        t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
        const folder = join(dir, 'grants');
        fs.mkdirSync(folder, { mode: 0o700 });
        const child = spawn(process.env.CG_TV_RELAY_BIN, [
          '--listen',
          '127.0.0.1:0',
          '--grants',
          folder,
        ]);
        t.after(() => child.kill());
        const [ready] = await once(
          createInterface({ input: child.stdout }),
          'line',
        );
        assert.match(ready, /^ready 127\.0\.0\.1:\d+$/);
        relay = 'turn:' + ready.split(' ')[1] + '?transport=tcp';
        grants = [0, 1].map((i) => {
          const file = join(dir, i + '.json');
          require('./family-pass.cjs').familyPass([
            'issue-short',
            folder,
            relay,
            file,
          ]);
          return JSON.parse(fs.readFileSync(file, 'utf8'));
        });
      }
      const token = require('node:crypto').randomBytes(32).toString('hex');
      let port,
        traffic = 0;
      if (family && process.env.CG_TV_CALL_EXCHANGE) {
        const server = require('./visit-meeting.cjs').meetingServer(token);
        server.on('request', () => traffic++);
        server.listen(0, '127.0.0.1');
        await once(server, 'listening');
        port = server.address().port;
        t.after(() => {
          server.close();
          server.closeAllConnections();
        });
      }
      const familyName = port ? '127.0.0.1:' + port : 'family.example';
      let sendOffer, sendAnswer;
      const invitation = new Promise((resolve) => {
        sendOffer = resolve;
      });
      const answer = new Promise((resolve) => {
        sendAnswer = resolve;
      });
      const browser = await chromium.launch({
        args: [
          '--use-fake-ui-for-media-stream',
          '--use-fake-device-for-media-stream',
          '--disable-features=WebRtcHideLocalIpsWithMdns',
        ],
      });
      t.after(async () => {
        await browser.close();
        assert.deepEqual(errors, []);
      });
      let offer, reply;
      const address = '192.168.1.20';
      async function tv(n) {
        const native = await nativeFixture(t, port, token, relay);
        const origin = native || 'http://127.0.0.1:' + (3020 + n);
        const page = await browser.newPage({
          permissions: ['local-network-access', 'microphone', 'camera'],
          viewport: n
            ? { width: 960, height: 540 }
            : { width: 1280, height: 720 },
          reducedMotion: 'reduce',
          deviceScaleFactor: process.env.CG_TV_CALL_SHOTS ? 1 : 0.45,
        });
        page.setDefaultTimeout(10000);
        page.on('pageerror', (e) => errors.push(e.message));
        await page.route('**/*', async (route) => {
          const req = route.request(),
            url = new URL(req.url());
          const asset =
            url.pathname === '/' ? 'visit.html' : url.pathname.slice(1);
          if (
            url.origin === origin &&
            ['visit.html', 'visit.js', 'visit.css', 'face.ttf'].includes(asset)
          )
            return route.fulfill({
              path: join(process.env.CG_TV_VISIT, asset),
            });
          if (
            url.origin !== origin ||
            url.pathname !== '/exchange' ||
            req.method() !== 'POST'
          ) {
            errors.push('Unexpected TV request');
            return route.abort();
          }
          const request = req.postDataJSON();
          if (request.action === 'stop') return route.fulfill({ json: {} });
          if (native) {
            // Only the loopback test build substitutes the fixture address.
            if (request.action === 'join') {
              assert.equal(request.address, address);
              request.address = '127.0.0.1';
            }
            const res = await fetch(origin + '/exchange', {
              method: 'POST',
              headers: { origin, 'Content-Type': 'application/json' },
              body: JSON.stringify(request),
            });
            const json = await res.json();
            if (!res.ok)
              errors.push('Exchange failed during ' + request.action);
            if (json.address === '127.0.0.1') json.address = address;
            return route.fulfill({ status: res.status, json });
          }
          switch (request.action) {
            case 'options':
              return route.fulfill({
                json: family
                  ? {
                      family: familyName,
                      relay,
                      discovery: 'stun:family.example:3478',
                    }
                  : {},
              });
            case 'family-host':
              assert.ok(
                family && request.family === familyName && !request.discovery,
              );
              traffic++;
              sendOffer(request.code);
              return route.fulfill({ json: { code: await answer } });
            case 'family-join':
              assert.ok(
                family && request.family === familyName && !request.discovery,
              );
              traffic++;
              return route.fulfill({ json: { code: await invitation } });
            case 'family-reply':
              sendAnswer(request.code);
              return route.fulfill({ json: {} });
            case 'local':
              return route.fulfill({ json: { address } });
            case 'host':
              offer = request.code;
              return route.fulfill({ json: { address, port: 54002 } });
            case 'join':
              assert.deepEqual(request, {
                action: 'join',
                address,
                port: 54002,
              });
              return route.fulfill({ json: { code: offer } });
            case 'reply':
              reply = request.code;
              return route.fulfill({ json: {} });
            case 'poll':
              return route.fulfill({ json: { code: reply } });
            default:
              errors.push('Invalid action');
              return route.abort();
          }
        });
        await page.addInitScript(() => {
          const devices = navigator.mediaDevices;
          const capture = devices.getUserMedia.bind(devices);
          const start = AudioBufferSourceNode.prototype.start;
          window.bells = [];
          AudioBufferSourceNode.prototype.start = function (...args) {
            window.bells.push(this.context);
            return start.apply(this, args);
          };
          window.tracks = [];
          window.requests = [];
          devices.getUserMedia = async (request) => {
            requests.push(request);
            if (window.deny)
              throw new DOMException('Denied', 'NotAllowedError');
            const stream = await capture(request);
            tracks.push(...stream.getTracks());
            return stream;
          };
          const Peer = window.RTCPeerConnection;
          window.RTCPeerConnection = class extends Peer {
            constructor(config) {
              super(config);
              window.servers = config.iceServers;
              window.pc = this;
            }
          };
        });
        page.on('dialog', async (d) => {
          if (
            grants &&
            d.type() === 'prompt' &&
            d.message() === 'TV family relay' &&
            d.defaultValue() === relay
          )
            await d.accept(JSON.stringify(grants[n]));
          else {
            errors.push('Unexpected grant request');
            await d.dismiss();
          }
        });
        await page.goto(origin);
        await page.getByText('Call from TV', { exact: true }).waitFor();
        assert.equal(
          await page.locator('input,textarea,[role=log]').count(),
          0,
        );
        return page;
      }

      const a = await tv(0),
        b = await tv(1);
      if (family) {
        for (const page of [a, b]) {
          await press(page, 'Another home');
          await page.getByText(familyName, { exact: true }).waitFor();
          assert.ok(!(await page.content()).includes(token));
          if (relay) await press(page, 'Family relay');
          assert.equal(await page.evaluate(() => !!window.pc), false);
          if (!port)
            assert.equal(
              await page
                .getByRole('button', { name: /Address lookup/ })
                .getAttribute('aria-pressed'),
              'false',
            );
        }
        assert.equal(traffic, 0);
        await press(b, 'Wait for invitation');
        await press(a, 'Invite the other TV');
      } else {
        await shot(a, 'start');
        await press(a, 'Host a visit');
        const code = (await a.getByLabel('Join code').innerText()).replace(
          ' ',
          '',
        );
        assert.match(code, /^\d{7}$/);
        await shot(a, 'waiting');
        await press(b, 'Join a visit');
        await b.keyboard.press('ArrowDown');
        assert.equal(await b.locator(':focus').innerText(), '4');
        for (const digit of code) await press(b, digit);
        await shot(b, 'code');
        await press(b, 'Connect');
      }
      const numbers = await Promise.all(
        [a, b].map((p) =>
          p.locator('strong.visit-number').innerText({ timeout: 34000 }),
        ),
      );
      assert.ok(/^\d{4} \d{4}$/.test(numbers[0]) && numbers[0] === numbers[1]);
      for (const p of [a, b]) {
        if (relay) {
          assert.equal(
            await p.evaluate(() => pc.getConfiguration().iceTransportPolicy),
            'relay',
          );
          assert.equal(
            await p.evaluate(async () => {
              const rows = Array.from((await pc.getStats()).values());
              const pair = rows.find(
                (s) =>
                  s.type === 'candidate-pair' &&
                  s.nominated &&
                  s.state === 'succeeded',
              );
              return (
                !!pair &&
                [pair.localCandidateId, pair.remoteCandidateId].every(
                  (id) =>
                    rows.find((s) => s.id === id)?.candidateType === 'relay',
                )
              );
            }),
            true,
          );
        } else assert.deepEqual(await p.evaluate(() => window.servers), []);
        assert.equal(await p.locator(':focus').innerText(), 'Leave visit');
      }
      assert.equal(traffic > 0, family);
      await press(a, 'Numbers match');
      await a.getByText('Waiting for confirmation…').waitFor();
      assert.equal(await a.getByText('Audio call').count(), 0);
      await press(b, 'Numbers match');
      await press(a, 'Video call');
      await b.getByText('Incoming video call').waitFor();
      assert.equal(await b.locator(':focus').innerText(), 'Decline');
      await b.waitForFunction(() => bells.length === 1);
      assert.equal(await a.evaluate(() => bells.length), 0);
      await shot(b, 'incoming');
      await press(b, 'Decline');
      await b.waitForFunction(() => bells[0].state === 'closed');
      for (const p of [a, b]) {
        await p.getByText('Call declined.').waitFor();
        assert.deepEqual(await p.evaluate(() => requests), []);
      }
      await press(b, 'Video call');
      await press(a, 'Audio only');
      for (const p of [a, b]) {
        await p.getByText('Audio call connected').waitFor();
        assert.deepEqual(await p.evaluate(() => requests), [
          { audio: true, video: false },
        ]);
      }
      await press(a, 'Mute');
      await a.getByText('Muted', { exact: true }).waitFor();
      await press(a, 'End call');
      for (const p of [a, b])
        await p.waitForFunction(() =>
          tracks.every((t) => t.readyState === 'ended'),
        );
      await b.evaluate(() => (window.deny = true));
      await press(a, 'Audio call');
      await press(b, 'Accept');
      await b.getByText('Check your microphone access.').waitFor();
      await a.getByText('Call ended.').waitFor();
      await b.evaluate(() => (window.deny = false));
      await press(a, 'Video call');
      await press(b, 'Answer with video');
      for (const p of [a, b]) {
        await p.getByText('Video call connected').waitFor();
        await p.waitForFunction(
          () => document.querySelector('video')?.videoWidth > 0,
        );
        assert.equal(
          await p.evaluate(
            () => tracks.filter((t) => t.readyState === 'live').length,
          ),
          2,
        );
      }
      await b.keyboard.press('Escape');
      await b.waitForFunction(() => document.title === 'Visit ended');
      for (const p of [a, b])
        await p.waitForFunction(() =>
          tracks.every((t) => t.readyState === 'ended'),
        );
    },
  );
