// Two isolated TV screens. Only the four device assets and the private
// exchange are reachable. Optional native loopback fixture uses real Qt TLS.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { launchSimulatedBrowser } = require('./visit-fixtures.cjs');
const { join } = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { createInterface } = require('node:readline');

const { addressHelper, familyRelay } = require('./tv-call-fixtures.cjs');

// Exercise the actual offline generator. Only the corresponding native
// helper receives each disposable TV's keys.
function pairedProfiles(t, token) {
  const fs = require('node:fs');
  const dir = fs.mkdtempSync(
    join(fs.realpathSync(require('node:os').tmpdir()), 'tv-pair-'),
  );
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'server.json');
  fs.writeFileSync(
    file,
    JSON.stringify({ origin: 'https://family.example', token }),
    { mode: 0o600 },
  );
  const pairDir = join(dir, 'pair');
  require('./visit-meeting.cjs').configureMeeting([
    '--pair-tvs',
    file,
    pairDir,
  ]);
  return ['first', 'second'].map((side) => {
    const { signingKey, peerKey } = JSON.parse(
      fs.readFileSync(join(pairDir, side, 'family.json'), 'utf8'),
    );
    return { CG_TV_TEST_SIGNING_KEY: signingKey, CG_TV_TEST_PEER_KEY: peerKey };
  });
}

async function nativeFixture(
  t,
  port,
  token,
  relay,
  discovery,
  answering,
  identity,
) {
  if (!process.env.CG_TV_CALL_EXCHANGE) return;
  const child = spawn(
    process.env.CG_TV_CALL_EXCHANGE,
    port
      ? [
          answering
            ? relay
              ? '--answer-relay'
              : discovery
                ? '--answer-lookup'
                : '--answer'
            : '--serve',
          String(port),
        ]
      : ['--serve'],
    {
      env: {
        ...process.env,
        CG_TV_TEST_MEETING_TOKEN: token,
        CG_TV_TEST_RELAY_ADDRESS: relay,
        CG_TV_TEST_DISCOVERY: discovery,
        ...identity,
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

async function listenForRing(t, port, token, relay, discovery, identity) {
  const child = spawn(
    process.env.CG_TV_CALL_EXCHANGE,
    [
      relay ? '--listen-relay' : discovery ? '--listen-lookup' : '--listen',
      String(port),
    ],
    {
      env: {
        ...process.env,
        CG_TV_TEST_MEETING_TOKEN: token,
        CG_TV_TEST_RELAY_ADDRESS: relay,
        CG_TV_TEST_DISCOVERY: discovery,
        ...identity,
      },
      stdio: ['ignore', 'pipe', 'inherit'],
    },
  );
  t.after(() => child.kill());
  const line = once(createInterface({ input: child.stdout }), 'line');
  const exit = once(child, 'exit');
  assert.equal((await line)[0], 'RING');
  assert.equal((await exit)[0], 0);
}

const routes = [
  'Local network',
  'Direct visit',
  'Family meeting',
  'Ring at Home',
  'Ring with lookup',
  'Ring paired',
  'Ring paired with missing receipt',
];
if (process.env.CG_TV_RELAY_BIN)
  routes.push('Family relay', 'Ring via relay', 'Ring paired via relay');
for (const routeName of routes)
  test(
    routeName.endsWith('missing receipt')
      ? 'Missing paired receipt blocks Continue and manual comparison'
      : routeName +
          ' · two TVs make calls both ways with a remote and no private browser',
    { timeout: 90000 },
    async (t) => {
      const direct = routeName === 'Direct visit';
      const family = !direct && routeName !== 'Local network';
      const ring = routeName.startsWith('Ring');
      const paired = routeName.includes('paired');
      const missingReceipt = routeName.endsWith('missing receipt');
      const errors = [];
      const helper = routeName.endsWith('lookup')
        ? await addressHelper(t)
        : undefined;
      const discovery = helper?.address;
      let relay, grants;
      if (routeName.endsWith('relay')) {
        ({ relay, grants } = await familyRelay(t, 2));
      }
      const token = require('node:crypto').randomBytes(32).toString('hex');
      const identities =
        paired && process.env.CG_TV_CALL_EXCHANGE
          ? pairedProfiles(t, token)
          : undefined;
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
      const browser = await launchSimulatedBrowser({
        args: [
          '--use-fake-ui-for-media-stream',
          '--disable-features=WebRtcHideLocalIpsWithMdns',
          // Capture permission makes Chromium bind ICE to each interface.
          // Keep the lookup fixture on a loopback socket even then.
          ...(discovery
            ? [
                '--force-webrtc-ip-handling-policy=default_public_and_private_interfaces',
              ]
            : []),
        ],
      });
      t.after(async () => {
        await browser.close();
        assert.deepEqual(errors, []);
      });
      let offer, reply, hostError, stopError;
      const knocks = [];
      let releaseReceipt;
      const waitForReceipt = new Promise((resolve) => {
        releaseReceipt = resolve;
      });
      let acknowledge;
      const delivered = new Promise((resolve) => {
        acknowledge = resolve;
      });
      const address = '192.168.1.20';
      async function tv(n) {
        const answering = ring && n === 1;
        const native = await nativeFixture(
          t,
          port,
          token,
          relay,
          discovery,
          answering,
          identities?.[n],
        );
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
          if (request.action === 'ring') {
            knocks.push(request);
            assert.deepEqual(request, {
              action: 'ring',
              family: familyName,
              ...(relay && { relay }),
              ...(discovery && { discovery }),
            });
          }
          if (request.action === 'stop')
            return route.fulfill({ status: stopError || 200, json: {} });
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
            if (identities) {
              for (const identity of identities)
                for (const key of Object.values(identity))
                  assert.ok(
                    !JSON.stringify(json).includes(key),
                    'native pairing key disclosed',
                  );
              if (request.action === 'options') assert.equal(json.paired, true);
              if (request.action.startsWith('family-'))
                assert.equal(json.verifiedPair, true);
              if (request.action === 'family-reply' && missingReceipt) {
                await waitForReceipt;
                delete json.verifiedPair;
              }
            }
            if (direct && request.action === 'reply') await waitForReceipt;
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
                      paired: paired || undefined,
                      answerDirect:
                        answering && !relay && !discovery ? true : undefined,
                      answerDiscovery: answering ? discovery : undefined,
                      answerRelay: answering ? relay : undefined,
                      relay,
                      discovery: discovery || 'stun:family.example:3478',
                    }
                  : {},
              });
            case 'ring':
              await delivered;
              return route.fulfill({ json: {} });
            case 'family-host':
              assert.ok(
                family &&
                  request.family === familyName &&
                  request.discovery === discovery,
              );
              traffic++;
              sendOffer(request.code);
              return route.fulfill({
                json: { code: await answer, verifiedPair: paired || undefined },
              });
            case 'family-join':
              assert.ok(
                family &&
                  request.family === familyName &&
                  request.discovery === discovery,
              );
              traffic++;
              return route.fulfill({
                json: {
                  code: await invitation,
                  verifiedPair: paired || undefined,
                },
              });
            case 'family-reply':
              sendAnswer(request.code);
              if (paired) await waitForReceipt;
              return route.fulfill({
                json: {
                  verifiedPair: (paired && !missingReceipt) || undefined,
                },
              });
            case 'direct-status':
            case 'direct-card':
              return route.fulfill({ json: {} });
            case 'direct-host':
              if (hostError)
                return route.fulfill({ status: hostError, json: {} });
              offer = request.code;
              return route.fulfill({
                json: { invitation: '400000000015400249' },
              });
            case 'direct-join':
              assert.equal(request.invitation, '400000000015400249');
              return route.fulfill({ json: { code: offer } });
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
              if (direct) await waitForReceipt;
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
        if (!answering)
          await page.getByText('Call from TV', { exact: true }).waitFor();
        assert.equal(
          await page.locator('input,textarea,[role=log]').count(),
          0,
        );
        return page;
      }

      if (direct && !process.env.CG_TV_CALL_EXCHANGE) {
        for (const [status, expected] of [
          [422, 'No direct address'],
          [400, 'No matching route'],
          [503, 'Secure setup failed'],
          [409, 'Can’t listen for calls'],
        ]) {
          hostError = status;
          stopError = status === 409 ? 409 : undefined;
          const host = await tv(0);
          await press(host, 'Direct visit');
          await press(host, 'Host directly');
          const message = host.getByRole('alert');
          await message.waitFor();
          assert.ok((await message.innerText()).includes(expected));
          assert.equal(await host.getByLabel('Direct code').count(), 0);
          assert.equal(await host.locator(':focus').innerText(), 'Return Home');
          if (status === 503) {
            assert.equal(await host.getByRole('button').count(), 1);
            await host.close();
            continue;
          }
          await press(host, 'Try direct again');
          if (stopError) {
            await host.getByText(/reopen TV calls before trying again/).waitFor();
            assert.equal(await host.getByText('Try direct again').count(), 0);
          } else {
            await host.getByText('Enter direct code').waitFor();
            assert.equal(await host.getByLabel('Direct code').count(), 0);
            await press(host, 'Host directly');
            await press(host, 'Assisted setup');
            await host.getByText('Review in Home').waitFor();
            assert.equal(await host.locator(':focus').innerText(), 'Return Home');
            await press(host, 'Review in Home');
            await host.waitForFunction(() => document.title === 'Review assisted setup');
          }
          assert.deepEqual(await host.evaluate(() => requests), []);
          await host.close();
        }
        hostError = stopError = undefined;
        const waiting = await tv(0);
        await press(waiting, 'Direct visit');
        await press(waiting, 'Host directly');
        await waiting.getByLabel('Direct code').waitFor();
        await press(waiting, 'Stop and retry');
        await waiting.getByText('Enter direct code').waitFor();
        assert.equal(await waiting.getByLabel('Direct code').count(), 0);
        await press(waiting, 'Host directly');
        await press(waiting, 'Stop and review options');
        await waiting.getByText('Review in Home').waitFor();
        assert.deepEqual(await waiting.evaluate(() => requests), []);
        await waiting.close();
        offer = undefined;
        assert.equal(traffic, 0);
      }
      if (routeName === 'Family meeting' && !process.env.CG_TV_CALL_EXCHANGE) {
        // An installed family setup is a separate audience. Reviewing it
        // must not send a ring, request relay credentials or start capture.
        const page = await tv(0);
        hostError = 422;
        await press(page, 'Direct visit');
        await press(page, 'Host directly');
        await press(page, 'Review other routes');
        await page.getByText(familyName, { exact: true }).waitFor();
        assert.equal(await page.locator(':focus').innerText(), 'Return Home');
        assert.equal(
          await page.getByRole('button', { name: 'Direct', exact: true })
            .getAttribute('aria-pressed'),
          'true',
        );
        assert.equal(traffic, 0);
        assert.deepEqual(knocks, []);
        assert.deepEqual(await page.evaluate(() => requests), []);
        await page.close();
        hostError = undefined;
      }
      const a = await tv(0);
      let b;
      if (ring) {
        await press(a, 'Another home');
        if (discovery) await press(a, 'Address lookup');
        if (relay) await press(a, 'Family relay');
        await shot(
          a,
          relay
            ? 'relay-choice'
            : discovery
              ? 'lookup-choice'
              : 'family-choice',
        );
        assert.equal(traffic, 0);
        await press(a, 'Ring at Home');
        await a.getByText('Ringing the other TV…').waitFor();
        assert.equal(await a.evaluate(() => !!window.pc), false);
        assert.deepEqual(await a.evaluate(() => requests), []);
        if (helper) assert.equal(helper.clients.size, 0);
        if (port)
          await listenForRing(
            t,
            port,
            token,
            relay,
            discovery,
            identities?.[1],
          );
        else acknowledge();
        await a.getByText('Invitation delivered').waitFor();
        assert.equal(knocks.length, 1);
        assert.deepEqual(await a.evaluate(() => requests), []);
        // Simulate the separate, matching Join decision on Home.
        b = await tv(1);
      } else b = await tv(1);
      if (family && !ring) {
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
      } else if (direct) {
        for (const page of [a, b]) await press(page, 'Direct visit');
        await press(a, 'Host directly');
        const code = (await a.getByLabel('Direct code').innerText()).replace(
          /\s/g,
          '',
        );
        await press(b, 'Enter direct code');
        await b.getByRole('button', { name: '4', exact: true }).waitFor();
        // Some remotes send number keys. A bad prefix must not consume
        // the next valid digit, and clearing must return to a valid start.
        await b.keyboard.press('0');
        await b.getByText(/Start with 4 or 6/).waitFor();
        await b.keyboard.press('6');
        assert.equal(await b.getByLabel('Join code').innerText(), '6');
        await press(b, 'Clear');
        assert.equal(await b.locator(':focus').innerText(), '4');
        assert.equal(
          await b.getByRole('button', { name: 'Connect' }).isEnabled(),
          false,
        );
        // A slip near the beginning must be fixable without re-entering
        // the rest. Only the final, explicit OK may start the connection.
        const typo = code[1] === '0' ? '1' : '0';
        for (const digit of code[0] + typo + code.slice(2))
          await b.keyboard.press(digit);
        assert.equal(await b.locator(':focus').innerText(), 'Delete');
        await press(b, 'Fix a digit');
        assert.equal(
          await b.locator(':focus').getAttribute('aria-label'),
          'Digit 2',
        );
        await b.keyboard.press('Enter');
        await press(b, code[1]);
        assert.equal(await b.locator(':focus').innerText(), 'Connect');
        assert.equal(
          (await b.getByLabel('Join code').innerText()).replace(/\s/g, ''),
          code,
        );
        assert.equal(await b.evaluate(() => !!window.pc), false);
        await press(b, 'Connect');
        // Media negotiation can finish before the joining TV receives its
        // final native response. Don't let it confirm or save a partial visit.
        await a.getByText('Numbers match').waitFor();
        await b.waitForFunction(() => pc.connectionState === 'connected');
        assert.equal(await b.locator('strong.visit-number').count(), 0);
        assert.equal(await b.getByText('Numbers match').count(), 0);
        assert.deepEqual(await b.evaluate(() => requests), []);
        releaseReceipt();
      } else if (!family) {
        await shot(a, 'start');
        assert.equal(await a.locator(':focus').innerText(), 'Direct visit');
        await press(b, 'Assisted setup');
        const help = await b.locator('dialog').innerText();
        assert.match(help, /Connect TVs/);
        assert.match(help, /Pair a TV/);
        assert.match(help, /eight digits/);
        assert.match(help, /opt in/);
        assert.match(help, /separate approval/);
        assert.doesNotMatch(help, /tvfamily|Ctrl\+Alt|family\.json|USB/i);
        assert.equal(await b.locator(':focus').innerText(), 'Return Home');
        assert.equal(
          await b
            .locator('dialog')
            .evaluate((el) => el.scrollHeight <= el.clientHeight + 1),
          true,
        );
        await shot(b, 'family-setup');
        await press(b, 'Back to calls');
        assert.deepEqual(await b.evaluate(() => requests), []);
        assert.equal(await b.evaluate(() => !!window.pc), false);
        assert.equal(traffic, 0);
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
      if (paired && (!port || missingReceipt)) {
        // The host may have the answer while the guest is still waiting
        // for the native confirmation of its final receipt.
        await a.getByText('Paired TV verified').waitFor();
        assert.equal(await b.locator('strong.visit-number').count(), 0);
        assert.equal(await b.getByText('Continue visit').count(), 0);
        releaseReceipt();
        if (missingReceipt) {
          await b
            .getByRole('alert')
            .filter({ hasText: 'Couldn’t verify the other TV' })
            .waitFor();
          for (const label of [
            'Continue visit',
            'Numbers match',
            'Audio call',
            'Video call',
          ])
            assert.equal(await b.getByText(label, { exact: true }).count(), 0);
          for (const p of [a, b])
            assert.deepEqual(await p.evaluate(() => requests), []);
          return;
        }
      }
      const numbers = await Promise.all(
        [a, b].map((p) =>
          p.locator('strong.visit-number').innerText({ timeout: 34000 }),
        ),
      );
      assert.ok(/^\d{4} \d{4}$/.test(numbers[0]) && numbers[0] === numbers[1]);
      for (const p of [a, b]) {
        assert.deepEqual(await p.evaluate(() => requests), []);
        const servers = await p.evaluate(() =>
          window.servers.map((s) => s.urls),
        );
        assert.deepEqual(
          servers,
          relay ? [relay] : discovery ? [[discovery]] : [],
        );
        if (relay) {
          assert.equal(
            await p.evaluate(() => pc.getConfiguration().iceTransportPolicy),
            'relay',
          );
          // Chromium may publish the nominated pair and candidate rows
          // after the channel opens. Only missing stats may be retried.
          await p.waitForFunction(
            async () => {
              if (pc.getConfiguration().iceTransportPolicy !== 'relay')
                throw Error('Unexpected ICE policy');
              const stats = await pc.getStats();
              const pair = [...stats.values()].find(
                (s) =>
                  s.type === 'candidate-pair' &&
                  s.nominated &&
                  s.state === 'succeeded',
              );
              if (!pair) return false;
              const ends = [pair.localCandidateId, pair.remoteCandidateId].map(
                (id) => stats.get(id),
              );
              if (ends.some((row) => row && row.candidateType !== 'relay'))
                throw Error('Expected both TV candidates to be relayed');
              return ends.every(Boolean);
            },
            undefined,
            { polling: 100, timeout: 3000 },
          );
        }
        assert.equal(await p.locator(':focus').innerText(), 'Leave visit');
        assert.equal(
          await p.getByText('Paired TV verified').count(),
          paired ? 1 : 0,
        );
        assert.equal(
          await p.getByText('Numbers match').count(),
          paired ? 0 : 1,
        );
        assert.equal(
          await p.getByText('Continue visit').count(),
          paired ? 1 : 0,
        );
        assert.equal(await p.getByText('Audio call').count(), 0);
      }
      if (helper)
        assert.ok(
          helper.clients.size >= 2,
          'both TVs queried the address helper',
        );
      assert.equal(traffic > 0, family);
      if (paired) await shot(b, 'paired-visit');
      const confirm = paired ? 'Continue visit' : 'Numbers match';
      await press(a, confirm);
      await a.getByText('Waiting for confirmation…').waitFor();
      assert.equal(await a.getByText('Audio call').count(), 0);
      await press(b, confirm);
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

test(
  'a cancelled or unanswered ring never starts a visit or captures media',
  { timeout: 75000 },
  async (t) => {
    // These rejection checks open many fresh profiles. Avoid recompiling
    // the Plasma shader on software GPUs. Full TV calls still render it.
    const browser = await launchSimulatedBrowser({
      args: process.env.CG_TV_CALL_SHOTS ? [] : ['--disable-webgl'],
    });
    t.after(() => browser.close());
    for (const [cancel, choice] of [
      'Direct',
      'Family relay',
      'Address lookup',
    ].flatMap((choice) => [
      [true, choice],
      [false, choice],
    ])) {
      const viaRelay = choice === 'Family relay';
      const lookup = choice === 'Address lookup';
      const page = await browser.newPage({
        viewport: { width: 960, height: 540 },
        reducedMotion: 'reduce',
      });
      page.setDefaultTimeout(6000);
      const origin = 'http://127.0.0.1:3105';
      const actions = [];
      let release;
      const waiting = new Promise((resolve) => {
        release = resolve;
      });
      await page.route('**/*', async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        assert.equal(url.origin, origin);
        const asset =
          url.pathname === '/' ? 'visit.html' : url.pathname.slice(1);
        if (['visit.html', 'visit.js', 'visit.css', 'face.ttf'].includes(asset))
          return route.fulfill({ path: join(process.env.CG_TV_VISIT, asset) });
        if (asset !== 'exchange') return route.abort();
        const { action } = request.postDataJSON();
        actions.push(action);
        if (action === 'options')
          return route.fulfill({
            json: {
              family: 'family.example',
              relay: 'turns:relay.example:5349',
              discovery: 'stun:family.example:3478',
            },
          });
        if (action === 'ring') {
          await waiting;
          return route.fulfill({ status: cancel ? 200 : 409, json: {} });
        }
        return route.fulfill({ json: {} });
      });
      await page.addInitScript(() => {
        window.forbidden = [];
        window.prompt = () => {
          forbidden.push('ticket');
          return null;
        };
        window.RTCPeerConnection = class {
          constructor() {
            forbidden.push('peer');
            throw Error();
          }
        };
        navigator.mediaDevices.getUserMedia = async () => {
          forbidden.push('capture');
          throw Error();
        };
      });
      await page.goto(origin + '/#answer-direct=family.example');
      await press(page, 'Another home');
      assert.deepEqual(actions, ['options']);
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await shot(page, 'family-small');
      await press(page, choice);
      if (lookup) await shot(page, 'lookup-small');
      if (viaRelay) await shot(page, 'relay-small');
      const [sent] = await Promise.all([
        page.waitForRequest(
          (req) =>
            req.method() === 'POST' && req.postDataJSON().action === 'ring',
        ),
        press(page, 'Ring at Home'),
      ]);
      assert.deepEqual(sent.postDataJSON(), {
        action: 'ring',
        family: 'family.example',
        ...(viaRelay && { relay: 'turns:relay.example:5349' }),
        ...(lookup && { discovery: 'stun:family.example:3478' }),
      });
      if (cancel) {
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => document.title === 'Visit ended');
      }
      release();
      if (!cancel) await page.getByText(/No answer/).waitFor();
      await page.waitForLoadState('networkidle');
      assert.deepEqual(actions, ['options', 'ring', 'stop']);
      assert.deepEqual(await page.evaluate(() => forbidden), []);
      await page.close();
    }
  },
);

test(
  'stale, ambiguous or revoked approvals never start another route',
  { timeout: 75000 },
  async (t) => {
    // These rejection checks open many fresh profiles. Avoid recompiling
    // the Plasma shader on software GPUs. Full TV calls still render it.
    const browser = await launchSimulatedBrowser({
      args: process.env.CG_TV_CALL_SHOTS ? [] : ['--disable-webgl'],
    });
    t.after(() => browser.close());
    const relay = 'turns:relay.example:5349';
    const discovery = 'stun:family.example:3478';
    const origin = 'http://127.0.0.1:3110';
    for (const instruction of [
      { answerDiscovery: 'stun:family.example:4000' },
      { answerDiscovery: discovery, discovery: undefined },
      { answerDirect: true, answerDiscovery: discovery },
      { answerRelay: relay, answerDiscovery: discovery },
      { answerRelay: 'turns:old.example:5349' },
      { answerDirect: true, answerRelay: relay },
      { answerRelay: relay },
    ]) {
      const page = await browser.newPage({ reducedMotion: 'reduce' });
      page.setDefaultTimeout(6000);
      const actions = [];
      await page.route('**/*', async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        assert.equal(url.origin, origin);
        const asset =
          url.pathname === '/' ? 'visit.html' : url.pathname.slice(1);
        if (['visit.html', 'visit.js', 'visit.css', 'face.ttf'].includes(asset))
          return route.fulfill({ path: join(process.env.CG_TV_VISIT, asset) });
        if (asset !== 'exchange') return route.abort();
        const { action } = request.postDataJSON();
        actions.push(action);
        return route.fulfill({
          json:
            action === 'options'
              ? { family: 'family.example', relay, discovery, ...instruction }
              : {},
        });
      });
      await page.addInitScript(() => {
        window.used = [];
        window.prompt = (prompt, address) => {
          used.push(address);
          return null;
        };
        window.RTCPeerConnection = class {
          constructor() {
            used.push('peer');
            throw Error();
          }
        };
        navigator.mediaDevices.getUserMedia = async () => {
          used.push('capture');
          throw Error();
        };
      });
      await page.goto(origin);
      if (
        instruction.answerRelay === relay &&
        !instruction.answerDirect &&
        !instruction.answerDiscovery
      ) {
        await page
          .getByText(/Couldn’t connect through the family relay/)
          .waitFor();
        await page.waitForLoadState('networkidle');
        assert.deepEqual(await page.evaluate(() => used), [relay]);
        assert.deepEqual(actions, ['options', 'stop']);
      } else {
        await page.getByRole('button', { name: 'Another home' }).waitFor();
        assert.deepEqual(await page.evaluate(() => used), []);
        assert.deepEqual(actions, ['options']);
      }
      await page.close();
    }
  },
);

test(
  'Direct visit remote selects a specific TV and defaults to private choices',
  { timeout: 45000 },
  async (t) => {
    const browser = await launchSimulatedBrowser({});
    t.after(() => browser.close());
    const origin = 'http://127.0.0.1:3020';
    let directory = Array.from({ length: 16 }, (_, i) => ({
      id: 'entry' + i,
      label: i === 13 ? 'J' : 'TV ' + (i + 1),
      ringing: false,
      suggestion: i ? 'call' : 'wait',
    }));
    const events = [];
    const errors = [];
    async function screen(incoming) {
      const page = await browser.newPage({
        viewport: { width: 960, height: 540 },
        reducedMotion: 'reduce',
      });
      page.setDefaultTimeout(5000);
      page.on('pageerror', (e) => errors.push(e.name));
      await page.addInitScript(() => {
        navigator.mediaDevices.getUserMedia = async () => {
          throw Error('Unexpected capture');
        };
        window.RTCPeerConnection = class {
          constructor() {
            throw Error('Unexpected call');
          }
        };
      });
      await page.route('**/*', async (route) => {
        const req = route.request();
        const url = new URL(req.url());
        const asset =
          url.pathname === '/' ? 'visit.html' : url.pathname.slice(1);
        if (
          url.origin === origin &&
          ['visit.html', 'visit.js', 'visit.css', 'face.ttf'].includes(asset)
        )
          return route.fulfill({ path: join(process.env.CG_TV_VISIT, asset) });
        if (
          url.origin !== origin ||
          url.pathname !== '/exchange' ||
          req.method() !== 'POST'
        ) {
          errors.push('Unexpected network request');
          return route.abort();
        }
        const data = req.postDataJSON();
        const found = directory.find((item) => item.id === data.id);
        if (data.action === 'options')
          return route.fulfill({ json: incoming ? { incoming } : {} });
        if (data.action === 'direct-status')
          return route.fulfill({
            json: { saved: !!directory.length, contacts: directory },
          });
        events.push(data);
        if (!found) errors.push('Unknown contact');
        else if (data.action === 'direct-ringing') found.ringing = data.enabled;
        else if (data.action === 'direct-rename') found.label = data.label;
        else if (data.action === 'direct-forget')
          directory = directory.filter((c) => c !== found);
        else errors.push('Unexpected call');
        return route.fulfill({ json: {} });
      });
      await page.goto(origin);
      return page;
    }
    const dial = await screen();
    const focused = async (page, name) => {
      const button = page.getByRole('button', { name, exact: true });
      await button.waitFor();
      assert.equal((await page.locator(':focus').innerText()).replace(/\s+/g,' '), name);
      assert.ok(
        await button.evaluate((b) => {
          const r = b.getBoundingClientRect();
          return (
            r.top >= 0 &&
            r.bottom <= innerHeight &&
            r.left >= 0 &&
            r.right <= innerWidth
          );
        }),
        name + ' should be on screen',
      );
    };
    await press(dial, 'Direct visit');
    await press(dial, 'Visit once');
    await dial.getByText(/16 saved TVs/).waitFor();
    await press(dial, 'Enter direct code');
    const digits = '6' + '123456789'.repeat(5);
    const code = digits + (BigInt(digits) % 97n).toString().padStart(2, '0');
    const wrong = code.slice(0, 42) + '0' + code.slice(43);
    for (const digit of wrong) await dial.keyboard.press(digit);
    await focused(dial, 'Delete');
    await press(dial, 'Fix a digit');
    for (let row = 0; row < 7; row++) await dial.keyboard.press('ArrowDown');
    await dial.keyboard.press('ArrowLeft');
    const position = () => dial.locator(':focus').getAttribute('aria-label');
    assert.equal(await position(), 'Digit 43');
    await dial.keyboard.press('Enter');
    await dial.keyboard.press('Escape');
    assert.equal(await position(), 'Digit 43');
    await dial.keyboard.press('Escape');
    await focused(dial, 'Delete');
    const entry = async () =>
      (await dial.getByLabel('Join code').innerText()).replace(/\s/g, '');
    assert.equal(await entry(), wrong);
    await press(dial, 'Fix a digit');
    for (let row = 0; row < 7; row++) await dial.keyboard.press('ArrowDown');
    await dial.keyboard.press('ArrowLeft');
    await dial.keyboard.press('Enter');
    await press(dial, code[42]);
    assert.equal(await entry(), code);
    await focused(dial, 'Connect');
    assert.deepEqual(events, []);
    await dial.keyboard.press('Escape');
    await dial.waitForFunction(() => document.title === 'Visit ended');
    await dial.close();
    const page = await screen();
    await press(page, 'Direct visit');
    await press(page, 'TV 16 · Silent');
    await focused(page, 'Connect to saved TV');
    for (const action of ['Forget saved TV', 'Allow ringing', 'Rename TV']) {
      await press(page, action);
      await page.keyboard.press('Escape');
      await focused(page, action);
    }
    await page.keyboard.press('Escape');
    await focused(page, 'TV 16 · Silent');
    await page.keyboard.press('Escape');
    await focused(page, 'Direct visit');
    assert.deepEqual(events, []);
    await press(page, 'Direct visit');
    await press(page, 'TV 16 · Silent');
    await focused(page, 'Connect to saved TV');
    await press(page, 'Allow ringing');
    await focused(page, 'Cancel');
    await press(page, 'Cancel');
    assert.deepEqual(events, []);
    await press(page, 'Allow ringing');
    await focused(page, 'Cancel');
    await press(page, 'Allow ringing');
    await press(page, 'Rename TV');
    await focused(page, 'A');
    await page.keyboard.press('ArrowDown');
    await focused(page, 'J');
    await press(page, 'J');
    await page.getByText(/Name already in use/).waitFor();
    assert.ok(
      await page.getByRole('button', { name: 'Save name' }).isDisabled(),
    );
    await press(page, 'O');
    assert.ok(
      await page.getByRole('button', { name: 'Save name' }).isEnabled(),
    );
    for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown');
    await press(page, 'Save name');
    await press(page, 'Saved TVs');
    await focused(page, 'Jo · Ringing on');
    await press(page, 'Jo · Ringing on');
    await press(page, 'Silence ringing');
    await page.getByRole('button', { name: 'Allow ringing' }).waitFor();
    await press(page, 'Forget saved TV');
    await focused(page, 'Cancel');
    await press(page, 'Forget TV');
    await focused(page, 'TV 1 · Silent');
    assert.equal(directory.length, 15);
    await page.getByRole('button', { name: 'Add another TV' }).waitFor();
    assert.deepEqual(events, [
      { action: 'direct-ringing', id: 'entry15', enabled: true },
      { action: 'direct-rename', id: 'entry15', label: 'Jo' },
      { action: 'direct-ringing', id: 'entry15', enabled: false },
      { action: 'direct-forget', id: 'entry15' },
    ]);
    await page.close();
    const ring = await screen({ id: 'entry0', label: 'TV 1' });
    await focused(ring, 'Decline');
    await press(ring, 'Decline');
    await ring.waitForFunction(() => document.title === 'Visit ended');
    assert.equal(events.length, 4);
    assert.deepEqual(errors, []);
  },
);
