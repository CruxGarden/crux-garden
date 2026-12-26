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
  // These peers share one page. Avoid an mDNS resolution race that can
  // turn the selected host pair into a peer-reflexive one mid-test.
  const browser = await chromium.launch({
    args: ['--disable-features=WebRtcHideLocalIpsWithMdns'],
  });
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
    window.authorized = true;
    window.nomination = null;
    window.rechecked = new Set();
    function renominate(pc) {
      const ice = pc.sctp.transport.iceTransport;
      // This event is synthetic. Chromium's live getter can still return
      // a peer-reflexive candidate after getStats reports host/host.
      // Supply the intended pair only during this synchronous dispatch.
      // Native events and the follow-up stats checks use the real links.
      const original = ice.getSelectedCandidatePair;
      const remote = mode === 'paced-prflx' ? 'prflx' : 'host';
      ice.getSelectedCandidatePair = () => {
        window.nomination = ['host', remote];
        return { local: { type: 'host' }, remote: { type: remote } };
      };
      try {
        ice.dispatchEvent(new Event('selectedcandidatepairchange'));
      } finally {
        ice.getSelectedCandidatePair = original;
      }
    }
    window.times = [];
    window.acks = [];
    const paced = mode.startsWith('paced');
    const overlap = mode === 'paced-overlap' || mode === 'paced-overlap-revoked';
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
        if (mode === 'paced-backlog' && this.seat === host) {
          Object.defineProperty(ch, 'bufferedAmount', {
            get: () => (blocks.length >= 2 ? 256 * 1024 : 0),
          });
        }
        if (overlap && this.seat === 2) {
          ch.addEventListener('message', ({ data }) => {
            // Deliver checkpoint two while the first route check is still
            // pending. Release it in the next task, within the 750 ms budget.
            if (data.startsWith('20-0') && window.releaseStats) {
              window.overlapped = true;
              setTimeout(() => {
                if (mode === 'paced-overlap-revoked') window.authorized = false;
                window.releaseStats();
              }, 0);
            }
          });
        }
        const write = ch.send.bind(ch);
        ch.send = (data) => {
          if (data.startsWith('ack')) {
            acks.push([this.seat, data]);
            if (mode === 'paced-slow' && this.seat === 2) return;
            if (mode === 'paced-early' && this.seat === 2) write('ack20');
          }
          if (data.length > 32) times.push(performance.now());
          if (data === 'received') {
            receipts++;
            if (this.seat === 2) {
              window.release = () => write(data);
              return;
            }
          }
          if (data.length > 32)
            blocks.push([connections.indexOf(this), data.length]);
          if (mode === 'paced-stall' && blocks.length === 2) {
            const now = performance.now.bind(performance);
            performance.now = () => now() + 400;
          }
          write(data);
          if (
            ['paced-video', 'paced-route', 'paced-prflx'].includes(mode) &&
            blocks.length === 2 &&
            this.seat === host &&
            !window.nomination
          ) {
            queueMicrotask(() => renominate(this));
          }
        };
        return ch;
      }
      async getStats() {
        if (overlap && this.seat === 2 && blocks.length && !window.releaseStats)
          await new Promise((resolve) => {
            window.releaseStats = resolve;
          });
        const stats = new Map(await super.getStats());
        // The host must recheck both real paths before the second batch.
        if (this.seat === host && window.nomination && blocks.length === 4)
          rechecked.add(this);
        if (
          (mode === 'wrong-route' ||
            (mode === 'paced-route' && blocks.length)) &&
          this.seat === host
        ) {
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
        upload: paced
          ? { video: mode === 'paced-video' || mode === 'paced-prflx' }
          : undefined,
        authorized: () => window.authorized,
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

test('overlapping receipt checks preserve order and the full upload sample', async (t) => {
  const page = await star(t, 'paced-overlap');
  await page.waitForFunction(() => results.length >= 3);
  const state = await page.evaluate(() => ({
    overlapped: window.overlapped,
    outcome: results.sort(),
    receipts: acks.filter(([seat]) => seat === 2).map(([, ack]) => ack),
    bytes: blocks.reduce((sum, [, length]) => sum + length, 0),
  }));
  assert.equal(state.overlapped, true);
  assert.deepEqual(state.outcome, [[0, true], [1, true], [2, true]]);
  assert.deepEqual(state.receipts, Array.from({ length: 12 }, (_, i) => 'ack' + (i + 1) * 10));
  assert.equal(state.bytes, 300_000);
});

test('revoking consent with two receipts pending suppresses both', async (t) => {
  const page = await star(t, 'paced-overlap-revoked');
  await page.waitForFunction(() => results.length >= 3);
  const state = await page.evaluate(() => ({
    overlapped: window.overlapped,
    outcome: results.sort(),
    receipts: acks.filter(([seat]) => seat === 2),
  }));
  assert.equal(state.overlapped, true);
  assert.deepEqual(state.outcome, [[0, false], [1, false], [2, false]]);
  assert.deepEqual(state.receipts, []);
});

test('paced video sends exactly six seconds of test payload to both guests with periodic receipts', async (t) => {
  const page = await star(t, 'paced-video');
  await page.waitForFunction(() => results.length >= 3);
  // Keep diagnostics bounded to counts and candidate types, never addresses.
  const { outcome, ...progress } = await page.evaluate(() => ({
    outcome: results.sort(),
    descriptions: signals.length,
    nomination,
    rechecked: rechecked.size,
    blocksSent: blocks.length,
    receipts: acks.length,
  }));
  assert.deepEqual(
    outcome,
    [
      [0, true],
      [1, true],
      [2, true],
    ],
    JSON.stringify(progress),
  );
  assert.deepEqual(progress.nomination, ['host', 'host']);
  assert.equal(progress.rechecked, 2);
  const metrics = await page.evaluate(() => ({
    totals: [1, 2].map((i) =>
      blocks.filter(([id]) => id === i).reduce((n, [, size]) => n + size, 0),
    ),
    bounded: blocks.every(
      ([id, size], i) => id === 1 + (i % 2) && size <= 16384,
    ),
    duration: times.at(-1) - times[0],
    receipts: [0, 2].map((i) =>
      acks.filter(([seat]) => seat === i).map(([, value]) => value),
    ),
  }));
  assert.deepEqual(metrics.totals, [3900000, 3900000]);
  assert.equal(metrics.bounded, true);
  assert.ok(metrics.duration >= 5700 && metrics.duration <= 6200);
  for (const list of metrics.receipts)
    assert.deepEqual(
      list,
      Array.from({ length: 12 }, (_, n) => 'ack' + (n + 1) * 10),
    );
});

for (const [mode, reason] of [
  ['paced-slow', 'a missing receipt'],
  ['paced-route', 'a route change'],
  ['paced-prflx', 'a peer-reflexive nomination after host-only checks'],
  ['paced-early', 'a future receipt'],
  ['paced-backlog', 'a full send buffer'],
  ['paced-stall', 'an overdue send interval'],
]) {
  test('a paced transfer stops on ' + reason, async (t) => {
    const page = await star(t, mode);
    await page.waitForFunction(() => results.length >= 3);
    assert.deepEqual(await page.evaluate(() => results.sort()), [
      [0, false],
      [1, false],
      [2, false],
    ]);
    const count = await page.evaluate(() => blocks.length);
    assert.ok(count > 0 && count <= 50);
    if (
      mode === 'paced-backlog' ||
      mode === 'paced-stall' ||
      mode === 'paced-route'
    )
      assert.equal(count, 2);
    if (mode === 'paced-prflx') {
      assert.deepEqual(await page.evaluate(() => nomination), [
        'host',
        'prflx',
      ]);
      assert.equal(count, 4); // Only the first 50 ms video batch.
    }
  });
}

test('paced cancellation stops both links without a late report', async (t) => {
  const page = await star(t, 'paced-cancel');
  await page.waitForFunction(() => blocks.length > 2);
  const count = await page.evaluate(() => {
    homes.forEach((home) => home.close());
    return blocks.length;
  });
  await page.waitForTimeout(200);
  assert.deepEqual(await page.evaluate(() => [blocks.length, results]), [
    count,
    [],
  ]);
});

test('expired consent prevents another paced send', async (t) => {
  const page = await star(t, 'paced-expired');
  await page.waitForFunction(() => blocks.length > 2);
  const count = await page.evaluate(() => {
    window.authorized = false;
    return blocks.length;
  });
  await page.waitForFunction(() => results.length >= 3);
  assert.deepEqual(await page.evaluate(() => [blocks.length, results.sort()]), [
    count,
    [
      [0, false],
      [1, false],
      [2, false],
    ],
  ]);
});
