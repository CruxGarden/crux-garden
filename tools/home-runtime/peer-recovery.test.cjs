const assert = require('node:assert/strict');
const { createSocket } = require('node:dgram');
const { join } = require('node:path');
const test = require('node:test');
const { buildSync } = require('esbuild');
const { chromium } = require('playwright');

const script = buildSync({
  entryPoints: [join(__dirname, '../../apps/home-web/src/gardenPeer.ts')],
  bundle: true,
  globalName: 'visit',
  write: false,
}).outputFiles[0].text;

async function setup(t) {
  const browser = await chromium.launch({
    args: ['--disable-features=WebRtcHideLocalIpsWithMdns'],
  });
  t.after(() => browser.close());
  const page = await browser.newPage({
    // Match the other headless visit fixtures without granting media access.
    permissions: ['local-network-access'],
  });
  page.setDefaultTimeout(5000);
  await page.route('**/*', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<body></body>' }),
  );
  await page.goto('http://localhost/');
  await page.clock.install();
  await page.addScriptTag({ content: script });
  await page.evaluate(() => {
    let pc;
    window.RTCPeerConnection = class extends RTCPeerConnection {
      constructor(configuration) {
        super(configuration);
        pc = this;
      }
    };
    window.makePeer = (relay) => {
      const events = [],
        notices = [];
      const peer = new visit.GardenPeer(
        (event) => events.push(event),
        relay,
        (notice) => notices.push(notice),
      );
      return { peer, events, notices, pc };
    };
  });
  return page;
}

async function finishPair(page) {
  // Like GardenVisit, observe the peer events. Closing a stalled connection
  // can leave setRemoteDescription pending even after the 30s error event.
  await page.evaluate(() => {
    void a.peer.finish(b.events[0].value);
  });
  const outcome = await page.waitForFunction(
    () => {
      const states = [a, b].map((p) => p.events.at(-1).state);
      if (states.includes('error') || states.every((s) => s === 'compare'))
        return states;
    },
    undefined,
    { timeout: 32000 },
  );
  // Only report state names. The event values may contain private codes.
  assert.deepEqual(await outcome.jsonValue(), ['compare', 'compare']);
}

test('a silent family relay does not prevent a direct visit', async (t) => {
  // A loopback socket accepts TURN packets but never answers.
  const socket = createSocket('udp4');
  await new Promise((resolve) => socket.bind(0, '127.0.0.1', resolve));
  t.after(() => socket.close());
  let contacted = false;
  socket.on('message', () => {
    contacted = true;
  });
  const page = await setup(t);
  await page.evaluate((port) => {
    window.a = makePeer({
      urls: 'turn:127.0.0.1:' + port,
      username: 'visit',
      credential: 'fixture',
    });
    // Keep gathering pending even if the browser gives up on TURN early.
    Object.defineProperty(a.pc, 'iceGatheringState', { value: 'gathering' });
    void a.peer.start();
  }, socket.address().port);
  await page.waitForFunction(() =>
    a.pc.localDescription?.sdp.includes(' typ host'),
  );
  await page.clock.fastForward(7000);
  assert.equal(await page.evaluate(() => a.events[0]?.state), 'invite');
  assert.equal(contacted, true);
  await page.evaluate(async () => {
    window.b = makePeer();
    await b.peer.start(a.events[0].value);
  });
  await finishPair(page);
  assert.deepEqual(
    await page.evaluate(() => b.pc.getConfiguration().iceServers),
    [],
  );
  assert.equal(await page.evaluate(() => b.peer.route()), 'Direct');
});

test('a stalled reply frees the caller without contacting any fallback', async (t) => {
  const page = await setup(t);
  await page.evaluate(async () => {
    window.a = makePeer();
    const b = makePeer();
    await a.peer.start();
    await b.peer.start(a.events[0].value);
    const reply = b.events[0].value;
    b.peer.close();
    // Keep the browser waiting for signaling. No connection or media can open.
    a.pc.setRemoteDescription = () => new Promise(() => {});
    void a.peer.finish(reply);
  });
  await page.clock.fastForward(29000);
  assert.equal(await page.evaluate(() => a.events.at(-1).state), 'connecting');
  await page.clock.fastForward(2000);
  assert.equal(await page.evaluate(() => a.events.at(-1).state), 'error');
  assert.match(
    await page.evaluate(() => a.events.at(-1).value),
    /family relay/,
  );
  assert.equal(await page.evaluate(() => a.pc.signalingState), 'closed');
  await page.clock.fastForward(300000);
  assert.equal(
    await page.evaluate(
      () => a.events.filter((e) => e.state === 'error').length,
    ),
    1,
  );
});

test('confirmation is deliberate and a short outage preserves the same visit', async (t) => {
  const page = await setup(t);
  await page.evaluate(async () => {
    window.a = makePeer();
    window.b = makePeer();
    a.peer.confirm(); // Before the digits are available, this must do nothing.
    await a.peer.start();
    await b.peer.start(a.events[0].value);
    window.signal = (value) => {
      Object.defineProperty(a.pc, 'connectionState', {
        value,
        configurable: true,
      });
      a.pc.dispatchEvent(new Event('connectionstatechange'));
    };
  });
  await finishPair(page);
  // Exchanging the digits privately can take longer than finding a route.
  await page.clock.fastForward(31000);
  const digits = await page.evaluate(() => a.events.at(-1).value);
  assert.match(digits, /^\d{4} \d{4}$/);
  await page.evaluate(() => {
    a.peer.confirm();
    a.peer.confirm();
  });
  assert.deepEqual(await page.evaluate(() => a.events.at(-1)), {
    state: 'waiting',
    value: digits,
  });
  await page.evaluate(() => b.peer.confirm());
  await page.waitForFunction(() =>
    [a, b].every((p) => p.events.at(-1).state === 'connected'),
  );
  await page.evaluate(() => signal('disconnected'));
  await page.clock.fastForward(8000);
  assert.match(await page.evaluate(() => a.notices.at(-1)), /reconnect/);
  assert.equal(await page.evaluate(() => a.peer.send('too soon')), false);
  await page.evaluate(() => signal('connected'));
  await page.clock.fastForward(31000);
  assert.equal(await page.evaluate(() => a.notices.at(-1)), '');
  assert.equal(await page.evaluate(() => a.peer.send('back')), true);
  await page.waitForFunction(() => b.events.at(-1).state === 'message');
  assert.equal(await page.evaluate(() => b.events.at(-1).value), 'back');
  await page.evaluate(() => signal('disconnected'));
  await page.clock.fastForward(20000);
  await page.evaluate(() => signal('connecting'));
  await page.clock.fastForward(11000);
  assert.equal(await page.evaluate(() => a.events.at(-1).state), 'error');
  assert.equal(await page.evaluate(() => a.pc.signalingState), 'closed');
});

async function textPair(t, legacy = false) {
  const page = await setup(t);
  await page.evaluate(async (legacy) => {
    const offer = (code) => {
      if (!legacy) return code;
      const [prefix, body] = code.split('.');
      const data = JSON.parse(atob(body));
      delete data.receipts;
      return prefix + '.' + btoa(JSON.stringify(data));
    };
    window.a = makePeer();
    window.b = makePeer();
    await a.peer.start();
    await b.peer.start(offer(a.events[0].value));
  }, legacy);
  await finishPair(page);
  await page.evaluate(() => {
    a.peer.confirm();
    b.peer.confirm();
  });
  await page.waitForFunction(() =>
    [a, b].every((p) => p.events.at(-1).state === 'connected'),
  );
  return page;
}

test('receipts only advance for matching messages in the current visit', async (t) => {
  const page = await textPair(t);
  await page.evaluate(() => {
    a.peer.send('first');
    a.peer.send('second');
  });
  await page.waitForFunction(() => a.events.at(-1).sequence === 2);
  await page.evaluate(() => b.peer.text.send('a:3'));
  await page.waitForFunction(() => a.events.at(-1).state === 'error');
  assert.deepEqual(
    await page.evaluate(() =>
      a.events.filter((e) => e.state === 'receipt').map((e) => e.sequence),
    ),
    [1, 2],
  );
  assert.deepEqual(
    await page.evaluate(() =>
      b.events.filter((e) => e.state === 'message').map((e) => e.value),
    ),
    ['first', 'second'],
  );
});

test('a visit without negotiated receipts keeps plain messages', async (t) => {
  const page = await textPair(t, true);
  assert.equal(await page.evaluate(() => a.peer.send('a:1')), true);
  await page.waitForFunction(() => b.events.at(-1).state === 'message');
  assert.equal(await page.evaluate(() => a.peer.lastSent), undefined);
  assert.equal(await page.evaluate(() => b.events.at(-1).value), 'a:1');
});

test('without a candidate Home emits no code and closes the peer', async (t) => {
  const page = await setup(t);
  const result = await page.evaluate(async () => {
    const { pc, peer, events } = makePeer();
    Object.defineProperty(pc, 'localDescription', {
      value: { type: 'offer', sdp: 'v=0\r\na=other:a=candidate:invalid\r\n' },
    });
    await peer.start();
    return [events.map((event) => event.state), pc.signalingState];
  });
  assert.deepEqual(result, [['error'], 'closed']);
});
