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

async function setup(t, prepare) {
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
  if (prepare) await page.evaluate(prepare);
  await page.evaluate(() => {
    let pc;
    window.RTCPeerConnection = class extends RTCPeerConnection {
      constructor(configuration) {
        super(configuration);
        pc = this;
      }
      close() {
        // Chromium replaces the useful transport states with "closed".
        this.beforeClose = [
          this.signalingState,
          this.iceGatheringState,
          this.iceConnectionState,
          this.connectionState,
          this.sctp?.state,
        ].filter(Boolean);
        super.close();
      }
    };
    window.makePeer = (relay, contacts, directOnly, helper) => {
      const events = [],
        notices = [];
      const peer = new visit.GardenPeer(
        (event) => events.push(event),
        relay,
        (notice) => notices.push(notice),
        contacts,
        directOnly,
        helper,
      );
      return { peer, events, notices, pc };
    };
  });
  return page;
}

async function finishPair(page, expected = ['compare', 'compare']) {
  // Like GardenVisit, observe the peer events. Closing a stalled connection
  // can leave setRemoteDescription pending even after the 30s error event.
  await page.evaluate(() => {
    // Never pass an error message to the other peer as a signaling code.
    const reply = b.events.at(-1);
    if (reply.state === 'reply') void a.peer.finish(reply.value);
  });
  const outcome = await page.waitForFunction(
    () => {
      const states = [a, b].map((p) => p.events.at(-1).state);
      if (states.every((s) => s === 'compare')) return states;
      if (!states.includes('error')) return;
      function cause(value) {
        if (value.includes('No direct route')) return 'no-candidate';
        if (value.includes('No working route')) return 'no-route';
        if (value.includes('invalid or expired')) return 'invalid-code';
        if (value.includes('cannot negotiate')) return 'media';
        return 'closed';
      }
      return [a, b].map(({ events, pc }) => {
        const { state, value } = events.at(-1);
        if (state !== 'error') return state;
        return [...events.map((e) => e.state), cause(value), ...pc.beforeClose]
          .join('/');
      });
    },
    undefined,
    { timeout: 32000 },
  );
  // Only report states and fixed categories. Event values may be private.
  assert.deepEqual(await outcome.jsonValue(), expected);
}

test('only an unrestricted TURN address adds both paths to the same relay', async (t) => {
  const page = await setup(t);
  const urls = (value) => page.evaluate((s) => visit.relayUrls(s), value);
  for (const address of ['turn:example.test', 'turn:[::1]:3478']) {
    assert.deepEqual(await urls(address), [
      address + '?transport=udp',
      address + '?transport=tcp',
    ]);
  }
  for (const address of [
    'turn:example.test?transport=udp',
    'turn:example.test:3478?transport=tcp',
    'turns:example.test:443',
    'turns:example.test:443?transport=tcp',
  ]) assert.deepEqual(await urls(address), [address]);
  for (const invalid of [
    'turn:example.test:0',
    'turn:example.test:65536',
    'turn:example.test?transport=tcp&other=1',
    'turn:user@example.test',
    'stun:example.test',
  ]) assert.deepEqual(await urls(invalid), []);
});

test('connection checks release both transports on cancel, timeout and a failed second constructor', async t=>{
  const page=await setup(t);
  const code=buildSync({
    entryPoints: [join(__dirname, '../../apps/home-web/src/connectionCheck.ts')],
    bundle:true,globalName:'health',write:false,
  }).outputFiles[0].text;
  await page.addScriptTag({content:code});
  await page.evaluate(()=>{
    window.openCount=0;
    window.RTCPeerConnection=class {
      constructor(){
        if(openCount===1 && window.failSecond) throw Error();
        openCount++;
      }
      createDataChannel(){return {}}
      setLocalDescription(){return new Promise(()=>{})}
      close(){openCount--}
    };
    window.tryCheck=()=>{
      window.cancel=new AbortController();
      window.outcome=health.checkConnection(cancel.signal).then(()=>false,()=>true);
    };
    tryCheck();
    cancel.abort();
  });
  assert.deepEqual(await page.evaluate(async()=>[await outcome,openCount]),[true,0]);
  await page.evaluate(()=>tryCheck());
  await page.clock.fastForward(8100);
  assert.deepEqual(await page.evaluate(async()=>[await outcome,openCount]),[true,0]);
  await page.evaluate(()=>{window.failSecond=true;tryCheck()});
  assert.deepEqual(await page.evaluate(async()=>[await outcome,openCount]),[true,0]);
});

test('optional discovery gives a direct visit a mapped address without a forwarding service', async t => {
  const socket = createSocket('udp4');
  await new Promise(resolve=>socket.bind(0,'127.0.0.1',resolve));
  t.after(()=>socket.close());
  let count=0;
  // A loopback-only fixture reports a documentation address. The two peers
  // still use the working local path. No Internet reachability is inferred.
  socket.on('message',(packet,remote)=>{
    if (packet.length < 20 || packet.readUInt16BE() !== 1 || remote.address!=='127.0.0.1') return;
    count++;
    const reply=Buffer.alloc(32);
    packet.copy(reply,0,0,20);
    reply.writeUInt16BE(0x0101);
    reply.writeUInt16BE(12,2);
    reply.writeUInt16BE(0x0020,20);
    reply.writeUInt16BE(8,22);
    reply[25]=1;
    reply.writeUInt16BE(remote.port ^ 0x2112,26);
    reply.writeUInt32BE((0xc0000201 ^ 0x2112a442) >>> 0,28);
    socket.send(reply,remote.port,'127.0.0.1');
  });
  const page=await setup(t);
  const helper='stun:127.0.0.1:'+socket.address().port;
  await page.evaluate(async address=>{
    window.a=makePeer(undefined,undefined,true,address);
    await a.peer.start();
  },helper);
  assert.ok(count>0);
  assert.match(await page.evaluate(()=>a.peer.discoveryResult),/found a route to try/);
  assert.ok(await page.evaluate(s=>!atob(a.events[0].value.split('.')[1]).includes(s),helper));
  await page.evaluate(async ()=>{
    window.b=makePeer(undefined,undefined,true);
    // Keep connectivity checks inside this fixture. Withhold the synthetic
    // mapped address and let this visit use only the working local path.
    const [prefix,raw]=a.events[0].value.split('.');
    const offer=JSON.parse(atob(raw));
    offer.sdp=offer.sdp.split('\r\n').filter(line=>!line.includes(' typ srflx')).join('\r\n');
    await b.peer.start(prefix+'.'+btoa(JSON.stringify(offer)));
  });
  await finishPair(page);
  assert.deepEqual(await page.evaluate(()=>b.pc.getConfiguration().iceServers),[]);
  assert.equal(await page.evaluate(()=>a.peer.route()),'Direct');
});

test('direct-only refuses an offered relay and malformed address helpers', async t=>{
  const page=await setup(t);
  const result=await page.evaluate(async ()=>{
    const bad=['turn:localhost:1','stun:a:0','stun:foo:65536','stun:user@a:1','stun:foo:1?transport=udp','stun:a:1,stun:b:2'];
    for (const item of bad){
      try { visit.discoveryServer(item);return false; }catch {}
    }
    const source=makePeer();
    await source.peer.start();
    const [prefix,body]=source.events[0].value.split('.');
    const data=JSON.parse(atob(body));
    data.sdp=data.sdp.replace(' typ host',' typ relay');
    const other=makePeer(undefined,undefined,true);
    await other.peer.start(prefix+'.'+btoa(JSON.stringify(data)));
    return other.events.at(-1).value.includes('offered a relay') && other.pc.signalingState==='closed' && !other.pc.remoteDescription;
  });
  assert.equal(result,true);
});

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
  assert.equal(await page.evaluate(() => a.events[0].relayUnavailable), true);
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

test('even an authenticated meeting offer cannot be reused manually or with a new meeting', async (t) => {
  const page = await setup(t);
  const results = await page.evaluate(async () => {
    const sender = makePeer();
    await sender.peer.start();
    const data = JSON.parse(atob(sender.events[0].value.split('.')[1]));
    sender.peer.close();
    data.meeting = '1'.repeat(64);
    data.contact = 'return';
    const code = 'crux-return-1.' + btoa(JSON.stringify(data)) + '.' + 'A'.repeat(86);
    const results = [];
    for (const meeting of [undefined, '2'.repeat(64)]) {
      let verified = false, applied = false;
      const receiver = makePeer(undefined, {
        selected: {}, meeting, close() {}, async open() { verified = true; },
      });
      receiver.pc.setRemoteDescription = async () => { applied = true; };
      await receiver.peer.start(code);
      results.push([verified, applied, receiver.events.at(-1).state]);
    }
    return results;
  });
  assert.deepEqual(results, [[true, false, 'error'], [true, false, 'error']]);
});

test('a late reply shares the original deadline and cannot extend the invitation', async (t) => {
  const page = await setup(t);
  await page.evaluate(async () => {
    window.a = makePeer();
    await a.peer.start();
  });
  await page.clock.fastForward(270000);
  const commonDeadline = await page.evaluate(async () => {
    window.b = makePeer();
    const code = a.events[0].value;
    await b.peer.start(code);
    const deadline = value=>JSON.parse(atob(value.split('.')[1])).until;
    return deadline(code) === deadline(b.events[0].value);
  });
  assert.equal(commonDeadline,true);
  await page.clock.fastForward(31000);
  assert.deepEqual(await page.evaluate(()=>[a,b].map(({events,pc})=>[events.at(-1).state,pc.signalingState])),[['error','closed'],['error','closed']]);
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
  await page.waitForFunction(() => a.events.at(-1).state === 'receipt');
  assert.equal(await page.evaluate(() => a.events.at(-1).sequence), 1);
  await page.evaluate(() => signal('disconnected'));
  await page.clock.fastForward(20000);
  await page.evaluate(() => signal('connecting'));
  await page.clock.fastForward(11000);
  assert.equal(await page.evaluate(() => a.events.at(-1).state), 'error');
  assert.equal(await page.evaluate(() => a.pc.signalingState), 'closed');
});

// Exercise GardenPeer's offer, reply, confirmation and receipt handling
// without asking ICE to find a route for every invalid-packet case.
// The bundled direct and relay visits check receipts over real WebRTC.
function orderedChannels() {
  const links = Array.from({ length: 3 }, () => new MessageChannel());
  let next = 1;
  window.RTCPeerConnection = class extends EventTarget {
    side = 'port' + next++;
    iceGatheringState = 'complete';
    createDataChannel(_label, { id }) {
      const port = links[id][this.side];
      port.send = (data) => port.postMessage(data);
      port.bufferedAmount = 0;
      port.readyState = 'open';
      return port;
    }
    addTransceiver() {}
    getTransceivers() {
      return ['audio', 'video'].map((kind) => ({
        receiver: { track: { kind } },
        sender: {},
        currentDirection: 'sendrecv',
      }));
    }
    setLocalDescription() {
      this.localDescription = {
        type: this.remoteDescription ? 'answer' : 'offer',
        sdp:
          'v=0\r\nm=audio\r\nm=video\r\nm=application\r\n' +
          'a=candidate:fixture\r\na=fingerprint:sha-256 AA:BB\r\n',
      };
    }
    setRemoteDescription(description) {
      this.remoteDescription = description;
      if (description.type === 'answer') {
        links[0].port1.onopen();
        links[0].port2.onopen();
      }
    }
    close() {}
  };
}

async function textPair(t, legacy = false) {
  const page = await setup(t, orderedChannels);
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

test('a second receipt cannot skip an outstanding first message', async (t) => {
  const page = await textPair(t);
  await page.evaluate(() => {
    const channel = b.peer.text;
    const send = channel.send;
    channel.send = (data) => {
      if (data !== 'a:1') send(data);
    };
    a.peer.send('first');
    a.peer.send('second');
  });
  await page.waitForFunction(() => a.events.at(-1).state === 'error');
  assert.equal(
    await page.evaluate(() => a.events.some((e) => e.state === 'receipt')),
    false,
  );
  assert.equal(
    await page.evaluate(
      () => b.events.filter((e) => e.state === 'message').length,
    ),
    2,
  );
});

test('a missing reply candidate never becomes a reply code', async (t) => {
  const page = await setup(t, orderedChannels);
  await page.evaluate(async () => {
    window.a = makePeer();
    window.b = makePeer();
    b.pc.setLocalDescription = () => {
      b.pc.localDescription = { type: 'answer', sdp: 'v=0\r\n' };
    };
    await a.peer.start();
    await b.peer.start(a.events[0].value);
  });
  await finishPair(page, ['invite', 'error/no-candidate/complete']);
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

test('open channels cannot start a comparison until the answer settles', async (t) => {
  const page = await setup(t);
  await page.evaluate(async () => {
    window.a = makePeer();
    window.b = makePeer();
    await a.peer.start();
    await b.peer.start(a.events.at(-1).value);
    // Hold the browser's answer completion after the actual ICE handshake.
    // The media direction may still be unavailable to the JS caller.
    const apply = a.pc.setRemoteDescription.bind(a.pc);
    const gate = new Promise((resolve) => {
      window.releaseAnswer = resolve;
    });
    a.pc.setRemoteDescription = async (description) => {
      await apply(description);
      const media = a.pc.getTransceivers();
      for (const t of media)
        Object.defineProperty(t, 'currentDirection', {
          value: null,
          configurable: true,
        });
      await gate;
      for (const t of media) delete t.currentDirection;
    };
    void a.peer.finish(b.events.at(-1).value);
  });
  await page.waitForFunction(
    () =>
      a.events.at(-1).state === 'error' ||
      (b.events.at(-1).state === 'compare' &&
        [a.peer.calls, a.peer.files, a.peer.text].every(
          (c) => c.readyState === 'open',
        )),
  );
  assert.equal(await page.evaluate(() => a.events.at(-1).state), 'connecting');
  await page.evaluate(() => {
    a.peer.confirm();
    window.releaseAnswer();
  });
  await page.waitForFunction(() => a.events.at(-1).state === 'compare');
  assert.ok(
    await page.evaluate(
      () =>
        a.events.at(-1).value === b.events.at(-1).value &&
        a.events.filter((e) => e.state === 'compare').length === 1 &&
        a.pc.getSenders().every((s) => !s.track) &&
        !a.peer.send('too soon'),
    ),
  );
});

test('a settled answer without two-way video still fails closed', async (t) => {
  const page = await setup(t);
  await page.evaluate(async () => {
    window.a = makePeer();
    window.b = makePeer();
    await a.peer.start();
    await b.peer.start(a.events.at(-1).value);
    const media = a.pc.getTransceivers();
    Object.defineProperty(media[1], 'currentDirection', { value: 'recvonly' });
    void a.peer.finish(b.events.at(-1).value);
  });
  await page.waitForFunction(() => a.events.at(-1).state === 'error');
  assert.ok(
    await page.evaluate(
      () =>
        a.events.at(-1).value.includes('cannot negotiate') &&
        !a.events.some((e) => e.state === 'compare') &&
        a.pc.connectionState === 'closed',
    ),
  );
});
