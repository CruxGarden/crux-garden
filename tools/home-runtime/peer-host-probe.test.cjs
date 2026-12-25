const assert = require('node:assert/strict');
const { join } = require('node:path');
const { test } = require('node:test');
const { buildSync } = require('esbuild');
const { chromium } = require('playwright');

const script = buildSync({
  entryPoints: [join(__dirname, '../../apps/home-web/src/hostProbe.ts')],
  bundle: true,
  globalName: 'probe',
  write: false,
}).outputFiles[0].text;

async function fixture(t) {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  const origin = 'http://127.0.0.1:8353/';
  await page.route('**/*', (route) =>
    route.request().url() === origin
      ? route.fulfill({ contentType: 'text/html', body: '<!doctype html>' })
      : route.abort(),
  );
  await page.goto(origin);
  await page.addScriptTag({ content: script });
  return page;
}

// Keep one guest's receipt off the wire until every link has carried its load.
async function star(t, mode = 'hold') {
  const page = await fixture(t);
  await page.evaluate((mode) => {
    window.results = [];
    window.connections = [];
    window.blocks = [];
    window.signals = [];
    window.receipts = 0;
    const host = 1;
    let seat;
    window.RTCPeerConnection = class extends RTCPeerConnection {
      constructor(config) {
        super(config);
        this.seat = seat;
        connections.push(this);
      }
      createDataChannel(...args) {
        const ch = super.createDataChannel(...args);
        const write = ch.send.bind(ch);
        ch.send = (data) => {
          if (data === 'received') {
            receipts++;
            if (this.seat === 2) {
              window.release = () => write(data);
              return;
            }
          }
          if (data.length > 32)
            blocks.push([connections.indexOf(this), data.length]);
          write(data);
        };
        return ch;
      }
      async getStats() {
        const stats = new Map(await super.getStats());
        if (mode === 'wrong-route' && this.seat === host) {
          for (const row of stats.values())
            if (row.type === 'remote-candidate') row.candidateType = 'relay';
        }
        return stats;
      }
    };
    window.homes = [0, 1, 2].map((i) => {
      seat = i;
      return probe.hostProbe({
        seat: i,
        host,
        size: 3,
        send: (to, desc) => {
          signals.push([i, to, desc.type]);
          homes[to].receive(i, JSON.parse(JSON.stringify(desc)));
        },
        done: (ok) => results.push([i, ok]),
      });
    });
  }, mode);
  return page;
}

test('a guest host sends eight interleaved 16 KiB blocks per peer and waits for every receipt', async (t) => {
  const page = await star(t);
  await page.waitForFunction(() => receipts === 2 || results.length);
  assert.deepEqual(await page.evaluate(() => results), []);
  assert.deepEqual(await page.evaluate(() => signals.sort()), [
    [0, 1, 'answer'],
    [1, 0, 'offer'],
    [1, 2, 'offer'],
    [2, 1, 'answer'],
  ]);
  assert.deepEqual(
    await page.evaluate(() => blocks),
    Array.from({ length: 16 }, (_, i) => [1 + (i % 2), 16384]),
  );
  await page.evaluate(() => release());
  await page.waitForFunction(() => results.length >= 3);
  assert.deepEqual(await page.evaluate(() => results.sort()), [
    [0, true],
    [1, true],
    [2, true],
  ]);
  assert.equal(
    await page.evaluate(
      () =>
        connections.length === 4 &&
        connections.every(
          (pc) =>
            pc.connectionState === 'connected' &&
            !pc.getTransceivers().length &&
            !pc.getConfiguration().iceServers.length,
        ),
    ),
    true,
  );
  await page.evaluate(() => homes.forEach((home) => home.close()));
  assert.equal(
    await page.evaluate(() =>
      connections.every((pc) => pc.connectionState === 'closed'),
    ),
    true,
  );
});

test('losing one guest before its receipt fails the whole transfer', async (t) => {
  const page = await star(t);
  await page.waitForFunction(() => receipts === 2 || results.length);
  assert.equal(await page.evaluate(() => receipts), 2);
  await page.evaluate(() => homes[2].close());
  await page.waitForFunction(() => results.length >= 2);
  assert.deepEqual(await page.evaluate(() => results.sort()), [
    [0, false],
    [1, false],
  ]);
});

test('a conflicting selected remote path prevents even the first block', async (t) => {
  const page = await star(t, 'wrong-route');
  await page.waitForFunction(() => results.length >= 3);
  assert.deepEqual(await page.evaluate(() => results.sort()), [
    [0, false],
    [1, false],
    [2, false],
  ]);
  assert.deepEqual(await page.evaluate(() => blocks), []);
});

test('wrong seat, mixed routes, media and duplicate offers fail before generating an answer', async (t) => {
  const page = await fixture(t);
  const outcomes = await page.evaluate(async () => {
    const outcomes = [];
    const direct =
      'v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\na=candidate:1 1 udp 123 127.0.0.1 9000 typ host\r\n';
    const mixed =
      direct + 'a=candidate:2 1 udp 123 127.0.0.1 9001 typ relay\r\n';
    let accepted = 0;
    window.RTCPeerConnection = class extends RTCPeerConnection {
      async setRemoteDescription() {
        accepted++;
        await new Promise(() => {});
      }
    };
    for (const [from, sdp] of [
      [2, direct],
      [1, mixed],
      [1, direct + 'm=video 9 UDP/TLS/RTP/SAVPF 96\r\n'],
      [1, direct],
    ]) {
      const home = probe.hostProbe({
        seat: 0,
        host: 1,
        size: 3,
        send: () => outcomes.push('sent'),
        done: (ok) => outcomes.push(ok),
      });
      home.receive(from, { type: 'offer', sdp });
      home.receive(from, { type: 'offer', sdp });
      home.close();
    }
    return { accepted, outcomes };
  });
  assert.deepEqual(outcomes, {
    accepted: 1,
    outcomes: [false, false, false, false],
  });
});

test('cancellation suppresses late offers and a missing host times out only once', async (t) => {
  const page = await fixture(t);
  await page.clock.install();
  await page.evaluate(() => {
    window.outcomes = [];
    const opts = {
      host: 0,
      size: 3,
      send: () => outcomes.push('late'),
      done: (ok) => outcomes.push(ok),
    };
    const host = probe.hostProbe({ ...opts, seat: 0 });
    host.close();
    host.receive(1, { type: 'answer', sdp: '' });
    window.guest = probe.hostProbe({ ...opts, seat: 2 });
  });
  await page.clock.fastForward(26000);
  assert.deepEqual(
    await page.evaluate(() => {
      guest.receive(0, { type: 'offer', sdp: '' });
      guest.close();
      return outcomes;
    }),
    [false],
  );
});
