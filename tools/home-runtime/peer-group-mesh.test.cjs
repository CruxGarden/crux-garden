const assert = require('node:assert/strict');
const { join } = require('node:path');
const { test } = require('node:test');
const { buildSync } = require('esbuild');
const { chromium } = require('playwright');

const script = buildSync({
  entryPoints: [join(__dirname, '../../apps/home-web/src/groupMesh.ts')],
  bundle: true,
  globalName: 'mesh',
  write: false,
}).outputFiles[0].text;

// Isolate signaling failures and delayed media without opening sockets or
// asking for devices. The multi-Home browser test covers the real transport.
async function meshPage(t) {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 60000));
  await page.addScriptTag({ content: script });
  await page.evaluate(() => {
    const audio = new AudioContext();
    const microphone = () =>
      audio.createMediaStreamDestination().stream.getAudioTracks()[0];
    const camera = () =>
      document.createElement('canvas').captureStream().getVideoTracks()[0];
    const description = (type, route, video) => ({
      type,
      sdp:
        'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=sendrecv\r\n' +
        'a=candidate:1 1 udp 1 192.0.2.1 1234 typ ' +
        route +
        '\r\n' +
        (video ? 'm=video 9 UDP/TLS/RTP/SAVPF 96\r\na=' + video + '\r\n' : ''),
    });
    window.RTCPeerConnection = class extends EventTarget {
      iceGatheringState = 'complete';
      connectionState = 'new';
      constructor(config) {
        super();
        this.config = config;
        links.push(this);
      }
      addTrack(track) {
        const sender = {
          track,
          replaceTrack: async (next) => {
            await this.before?.(next);
            sender.track = next;
          },
        };
        if (track.kind === 'audio') this.sender = sender;
        else this.camera = sender;
        return sender;
      }
      addTransceiver(track, { direction }) {
        if (typeof track !== 'string') {
          this.direction = direction;
          return { sender: this.addTrack(track) };
        }
      }
      async setLocalDescription() {
        this.localDescription = description(
          this.remote ? 'answer' : 'offer',
          outgoing,
          this.camera && (this.direction ?? 'sendrecv'),
        );
      }
      async setRemoteDescription(desc) {
        this.remote = desc;
        this.connectionState = 'connected';
        this.arrive(microphone());
        if (desc.sdp.includes('m=video') && !desc.sdp.includes('a=recvonly'))
          this.arrive(camera());
      }
      async getStats() {
        const [local, remote] = this.path ?? [outgoing, outgoing];
        return new Map([
          ['transport', { type: 'transport', selectedCandidatePairId: 'pair' }],
          [
            'pair',
            {
              type: 'candidate-pair',
              localCandidateId: 'l',
              remoteCandidateId: 'r',
            },
          ],
          ['l', { type: 'local-candidate', candidateType: local }],
          ['r', { type: 'remote-candidate', candidateType: remote }],
        ]);
      }
      arrive(track) {
        this.dispatchEvent(
          Object.assign(new Event('track'), {
            track,
            receiver: {
              track,
              getStats: async () =>
                new Map([
                  [
                    1,
                    {
                      type: 'inbound-rtp',
                      kind: track.kind,
                      packetsReceived: 1,
                      bytesReceived: flow ? 32 : 0,
                    },
                  ],
                ]),
            },
          }),
        );
      }
      close() {
        this.connectionState = 'closed';
        this.dispatchEvent(new Event('connectionstatechange'));
      }
    };
    window.makeMic = microphone;
    window.makeCamera = camera;
    window.videoDescription = (type, direction) =>
      description(type, 'host', direction);
    window.offerDescription = () => description('offer', 'host');
    window.start = ({ seat = 2, relay = false, video = false, route } = {}) => {
      window.links = [];
      window.sent = [];
      window.incoming = [];
      window.flow = false;
      window.ready = 0;
      window.lost = 0;
      window.outgoing = route ?? (relay ? 'relay' : 'host');
      window.source = new MediaStream(
        video ? [microphone(), camera()] : [microphone()],
      );
      for (const track of source.getTracks()) track.enabled = false;
      window.handle = mesh.connectGroupMesh({
        seat,
        video: [false, false, video],
        stream: source,
        relay: relay ? { urls: 'turn:family.invalid' } : undefined,
        send: (to, desc) => sent.push([to, desc.type]),
        remote: (from, stream) => incoming.push({ from, stream }),
        ready: () => ready++,
        lost: () => lost++,
      });
    };
    window.offer = (from = 0, route = 'host', extra = '', type = 'offer') => {
      const desc = description(type, route);
      desc.sdp += extra;
      handle.receive(from, desc);
    };
    window.result = () => ({
      lost,
      ready,
      closed: links.filter((pc) => pc.connectionState === 'closed').length,
      applied: links.filter((pc) => pc.remote).length,
    });
  });
  return { page, errors };
}

test('each group media link requires one complete description on the agreed route', async (t) => {
  const { page, errors } = await meshPage(t);
  const result = () => page.evaluate(() => result());
  for (const kind of [
    'direct leak',
    'relay leak',
    'extra route',
    'data',
    'camera',
    'direction',
    'unknown',
    'wrong role',
    'duplicate',
    'wrong local route',
  ]) {
    await page.evaluate((kind) => {
      if (kind === 'wrong local route')
        return start({ seat: 0, relay: true, route: 'host' });
      start({ relay: kind === 'direct leak' });
      switch (kind) {
        case 'direct leak':
          return offer(0, 'host');
        case 'relay leak':
          return offer(0, 'relay');
        case 'extra route':
          return offer(
            0,
            'host',
            'a=candidate:2 1 udp 2 192.0.2.1 1235 typ srflx\r\n',
          );
        case 'data':
          return offer(
            0,
            'host',
            'm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n',
          );
        case 'camera':
          return offer(
            0,
            'host',
            'm=video 9 UDP/TLS/RTP/SAVPF 96\r\na=sendonly\r\n',
          );
        case 'direction':
          return offer(0, 'host', 'a=inactive\r\n');
        case 'unknown':
          return offer(99);
        case 'wrong role':
          return offer(0, 'host', '', 'answer');
        case 'duplicate':
          offer();
          return offer();
      }
    }, kind);
    assert.deepEqual(
      await result(),
      { lost: 1, ready: 0, closed: 2, applied: Number(kind === 'duplicate') },
      kind,
    );
    assert.deepEqual(await page.evaluate(() => sent), [], kind);
  }
  await page.evaluate(() => {
    start({ seat: 1, relay: true });
    offer(0, 'relay');
  });
  assert.deepEqual(await page.evaluate(() => sent), [
    [2, 'offer'],
    [0, 'answer'],
  ]);
  assert.ok(
    await page.evaluate(() =>
      links.every(
        ({ config }) =>
          config.bundlePolicy === 'max-bundle' &&
          config.iceTransportPolicy === 'relay' &&
          config.iceServers[0].urls === 'turn:family.invalid',
      ),
    ),
  );
  await page.evaluate(() =>
    handle.receive(2, { ...links[1].localDescription, type: 'answer' }),
  );
  await page.clock.runFor(300);
  assert.equal((await result()).ready, 0);
  await page.evaluate(() => (window.flow = true));
  await page.clock.runFor(600);
  assert.deepEqual(await result(), {
    lost: 0,
    ready: 1,
    closed: 0,
    applied: 2,
  });
  assert.deepEqual(
    await page.evaluate(() => incoming.map(({ from }) => from)),
    [0, 2],
  );
  await page.evaluate(() => {
    links[0].connectionState = 'disconnected';
    links[0].dispatchEvent(new Event('connectionstatechange'));
    handle.close();
    offer();
  });
  assert.deepEqual(await result(), {
    lost: 1,
    ready: 1,
    closed: 2,
    applied: 2,
  });
  assert.ok(
    await page.evaluate(
      () =>
        source
          .getTracks()
          .every((t) => t.readyState === 'live' && !t.enabled) &&
        incoming.every(({ stream }) =>
          stream.getTracks().every((t) => t.readyState === 'ended'),
        ),
    ),
  );

  await page.evaluate(() => start());
  await page.clock.fastForward(26000);
  assert.deepEqual(await result(), {
    lost: 1,
    ready: 0,
    closed: 2,
    applied: 0,
  });
  await page.evaluate(() => {
    start({ video: true });
    source.getVideoTracks()[0].stop();
  });
  await page.clock.runFor(200);
  assert.deepEqual(await result(), {
    lost: 1,
    ready: 0,
    closed: 2,
    applied: 0,
  });
  await page.evaluate(() => {
    start({ seat: 0 });
    handle.close();
  });
  assert.deepEqual(await page.evaluate(() => sent), []);
  assert.deepEqual(await result(), {
    lost: 0,
    ready: 0,
    closed: 2,
    applied: 0,
  });
  // Simulate waking after the deadline with a queued offer ahead of the timer.
  await page.evaluate(() => start());
  await page.clock.setSystemTime(
    new Date(await page.evaluate(() => Date.now() + 26000)),
  );
  await page.evaluate(() => offer());
  assert.deepEqual(await result(), {
    lost: 1,
    ready: 0,
    closed: 2,
    applied: 0,
  });
  assert.deepEqual(errors, []);
});

test(
  'group TV playback clears a withdrawn camera before expanding the other tile',
  { timeout: 20000 },
  async (t) => {
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const page = await browser.newPage();
    // WebCodecs needs a secure context. Fulfill the whole page in memory.
    await page.route('**/*', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }),
    );
    await page.goto('http://127.0.0.1/');
    const { text } = buildSync({
      entryPoints: [
        join(__dirname, '../../apps/home-web/src/groupPlayback.ts'),
      ],
      bundle: true,
      globalName: 'gallery',
      write: false,
    }).outputFiles[0];
    await page.addScriptTag({ content: text });
    await page.evaluate(() => {
      const context = new AudioContext();
      function source(color) {
        const stream = context.createMediaStreamDestination().stream;
        const canvas = document.createElement('canvas');
        const paint = canvas.getContext('2d');
        paint.fillStyle = color;
        setInterval(
          () => paint.fillRect(0, 0, canvas.width, canvas.height),
          50,
        );
        stream.addTrack(canvas.captureStream(15).getVideoTracks()[0]);
        return stream;
      }
      const canvas = document.createElement('canvas');
      canvas.width = 640;
      canvas.height = 360;
      const ctx = canvas.getContext('2d');
      function tile(x) {
        const [red, , blue] = ctx.getImageData(x, 180, 1, 1).data;
        return red > 200 && blue < 30
          ? 'red'
          : blue > 200 && red < 30
            ? 'blue'
            : 'empty';
      }
      window.samples = [];
      let audio = false;
      const player = gallery.sendGroupPlayback(
        new Map([
          [2, source('blue')],
          [1, source('red')],
        ]),
        new Set(),
        async (frame) => {
          if ('audio' in frame) {
            audio = atob(frame.audio).length === 2400;
            return;
          }
          if ('clear' in frame) {
            if (samples.length) samples.push('clear');
            return;
          }
          const image = new Image();
          image.src = 'data:image/jpeg;base64,' + frame.video;
          await image.decode();
          ctx.drawImage(image, 0, 0);
          const colors = tile(160) + '/' + tile(480);
          if (!samples.length && audio && colors === 'red/blue') {
            samples.push(colors);
            player.update(new Set([2]));
          } else if (samples.length) {
            samples.push(colors);
            player.stop();
          }
        },
        () => samples.push('failed'),
      );
    });
    await page.waitForFunction(
      () => samples.length >= 3 || samples.includes('failed'),
      null,
      { timeout: 10000 },
    );
    assert.deepEqual(await page.evaluate(() => samples), [
      'red/blue',
      'clear',
      'red/red',
    ]);
  },
);

async function callPage(t) {
  const { page, errors } = await meshPage(t);
  const { text } = buildSync({
    entryPoints: [join(__dirname, '../../apps/home-web/src/groupCalls.ts')],
    bundle: true,
    globalName: 'group',
    write: false,
  }).outputFiles[0];
  await page.addScriptTag({ content: text });
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'mediaDevices', {
      value: {
        getUserMedia: async () => local,
      },
    });
    window.joinGroup = async (video, hold = false) => {
      window.calls?.close();
      window.offCount = 0;
      window.links = [];
      window.flow = true;
      window.outgoing = 'host';
      window.mic = makeMic();
      window.local = new MediaStream(video ? [mic, makeCamera()] : [mic]);
      const id = 'a'.repeat(36);
      window.calls = new group.GroupCalls(
        video ? 1 : 2,
        3,
        undefined,
        (_to, [, action, peer, data]) => {
          if (action === 'arrived') {
            window.resumeCall = () => calls.receive(0, [id, 'live']);
            if (!hold) resumeCall();
          }
          if (action === 'off') window.offCount++;
          if (action === 'signal' && data.type === 'offer')
            calls.receive(0, [
              id,
              'signal',
              peer,
              videoDescription('answer', 'recvonly'),
            ]);
        },
        (next) => (window.view = next),
      );
      calls.receive(0, [id, 'invite', video]);
      calls.answer(video);
      calls.receive(0, [id, 'capture']);
      await Promise.resolve();
      if (video) {
        // The middle seat answers one offer and creates the other.
        calls.receive(0, [id, 'begin', [true, true, false]]);
        calls.receive(0, [
          id,
          'signal',
          0,
          videoDescription('offer', 'sendrecv'),
        ]);
        return;
      }
      calls.receive(0, [id, 'begin', [false, false, false]]);
      for (const from of [0, 1])
        calls.receive(0, [id, 'signal', from, offerDescription()]);
    };
    window.handoff = () => {
      window.grant = new AbortController();
      window.voice = makeMic();
      return calls.useTVMic(view.round, local, voice, grant.signal);
    };
    window.snapshot = () => ({
      original: view?.local === local && local.getAudioTracks()[0] === mic,
      computer: mic.enabled,
      tv: voice.enabled,
      locked: view?.tvMic,
      senders: links.map((link) =>
        link.sender.track === voice
          ? 'tv'
          : link.sender.track === mic
            ? 'computer'
            : 'other',
      ),
    });
  });
  async function joinCall(video = false) {
    await page.evaluate((video) => joinGroup(video), video);
    await page.clock.runFor(300);
    assert.equal(await page.evaluate(() => view?.phase), 'live');
  }
  return { page, errors, joinCall };
}

test('a group sends silence and black frames until all paths are confirmed', async (t) => {
  const { page, errors } = await callPage(t);
  await page.evaluate(async () => {
    await joinGroup(true, true);
    links[1].path = [];
  });
  const state = () =>
    page.evaluate(() => [
      view?.phase,
      ...local.getTracks().map((track) => track.enabled),
      !!window.resumeCall,
    ]);
  await page.clock.runFor(600);
  assert.deepEqual(await state(), ['connecting', false, false, false]);
  await page.evaluate(() => {
    calls.toggleMic();
    links[1].path = ['host', 'host'];
  });
  await page.clock.runFor(600);
  assert.deepEqual(await state(), ['connecting', false, false, true]);
  await page.evaluate(() => resumeCall());
  assert.deepEqual(await state(), ['live', true, true, true]);
  await page.evaluate(() => {
    calls.toggleMic();
    resumeCall();
    links[0].path = ['host', 'relay'];
  });
  assert.deepEqual(await state(), ['live', false, true, true]);
  await page.clock.runFor(4000);
  assert.ok(
    await page.evaluate(
      () =>
        !view &&
        links.every((pc) => pc.connectionState === 'closed') &&
        local.getTracks().every((track) => track.readyState === 'ended'),
    ),
  );
  assert.deepEqual(errors, []);
});

test('a stalled path check closes capture and late results cannot restart it', async (t) => {
  const { page, errors, joinCall } = await callPage(t);
  await joinCall(true);
  await page.evaluate(() => {
    const pc = links[1];
    const report = pc.getStats();
    pc.getStats = () =>
      new Promise((resolve) => {
        window.lateStats = () => resolve(report);
      });
  });
  await page.clock.runFor(7500);
  await page.evaluate(() => lateStats());
  await page.clock.runFor(3000);
  assert.ok(
    await page.evaluate(
      () =>
        !view &&
        local.getTracks().every((track) => track.readyState === 'ended'),
    ),
  );
  assert.deepEqual(errors, []);
});

test('group media rejects a mixed selected route even with valid relay descriptions', async (t) => {
  const { page, errors } = await meshPage(t);
  await page.evaluate(() => {
    start({ relay: true });
    offer(0, 'relay');
    offer(1, 'relay');
    links[1].path = ['relay', 'host'];
    window.flow = true;
  });
  await page.clock.runFor(600);
  assert.deepEqual(
    await page.evaluate(() => [lost, ready, incoming.length]),
    [1, 0, 0],
  );
  assert.deepEqual(errors, []);
});

test(
  'one TV microphone switches every group sender or none, always restoring muted',
  { timeout: 20000 },
  async (t) => {
    const { page, errors, joinCall } = await callPage(t);
    const muted = {
      original: true,
      computer: false,
      tv: false,
      locked: false,
      senders: ['computer', 'computer'],
    };
    const active = { ...muted, tv: true, locked: true, senders: ['tv', 'tv'] };
    const status = () => page.evaluate(() => snapshot());
    const closed = () =>
      page.evaluate(
        () =>
          !view &&
          !voice.enabled &&
          links.every((pc) => pc.connectionState === 'closed'),
      );
    await joinCall();
    assert.equal(
      await page.evaluate(() =>
        calls.useTVMic(
          Symbol(),
          local,
          makeMic(),
          new AbortController().signal,
        ),
      ),
      false,
    );
    assert.equal(await page.evaluate(() => mic.enabled), true);
    // Delay one sender. Neither mic may transmit until everyone switches.
    await page.evaluate(() => {
      window.pending = Promise.withResolvers();
      links[1].before = () => pending.promise;
      window.ready = handoff();
      calls.toggleMic();
    });
    assert.deepEqual(await status(), {
      ...muted,
      locked: true,
      senders: ['tv', 'computer'],
    });
    assert.equal(
      await page.evaluate(() => {
        pending.resolve();
        return ready;
      }),
      true,
    );
    assert.deepEqual(await status(), active);
    // Even an explicit toggle must wait for the muted restoration to finish.
    await page.evaluate(() => {
      window.pending = Promise.withResolvers();
      grant.abort();
      calls.toggleMic();
    });
    assert.deepEqual(await status(), {
      ...muted,
      locked: true,
      senders: ['computer', 'tv'],
    });
    await page.evaluate(() => pending.resolve());
    assert.deepEqual(await status(), muted);
    await page.evaluate(() => calls.toggleMic());
    assert.equal(await page.evaluate(() => mic.enabled), true);

    // Revoke during installation. A late sender must roll back too.
    assert.equal(
      await page.evaluate(() => {
        window.pending = Promise.withResolvers();
        const result = handoff();
        grant.abort();
        pending.resolve();
        return result;
      }),
      false,
    );
    assert.deepEqual(await status(), muted);
    // A partial rejection must not leave a TV track in any sender.
    assert.equal(
      await page.evaluate(() => {
        links[1].before = () => {
          throw Error('rejected');
        };
        return handoff();
      }),
      false,
    );
    assert.deepEqual(await status(), muted);
    assert.equal(
      await page.evaluate(() => {
        delete links[1].before;
        return handoff();
      }),
      true,
    );
    await page.evaluate(() => voice.dispatchEvent(new Event('ended')));
    assert.deepEqual(await status(), muted);
    assert.equal(await page.evaluate(() => handoff()), true);
    await page.evaluate(() => {
      links[0].connectionState = 'disconnected';
      links[0].dispatchEvent(new Event('connectionstatechange'));
    });
    assert.deepEqual(await page.evaluate(() => [!!view, voice.enabled]), [
      false,
      false,
    ]);

    // Ending a call while a sender is pending cannot activate it later.
    await joinCall();
    await page.evaluate(() => {
      window.pending = Promise.withResolvers();
      links[0].before = () => pending.promise;
      window.ready = handoff();
      calls.end();
    });
    await joinCall();
    assert.equal(
      await page.evaluate(() => {
        pending.resolve();
        return ready;
      }),
      false,
    );
    assert.deepEqual(await status(), { ...muted, computer: true });
    // If a restore cannot be verified, close every media connection.
    assert.equal(await page.evaluate(() => handoff()), true);
    await page.evaluate(() => {
      links[1].before = () => {
        throw Error('cannot restore');
      };
      grant.abort();
    });
    assert.ok(await closed());

    // A hung browser replacement must not leave the computer locked indefinitely.
    await joinCall();
    await page.evaluate(() => {
      links[0].before = () => new Promise(() => {});
      window.ready = handoff();
    });
    await page.clock.runFor(4001);
    assert.equal(await page.evaluate(() => ready), false);
    assert.ok(await closed());
    assert.deepEqual(errors, []);
  },
);

test(
  'group TV camera requires a live camera and never restarts it after withdrawal',
  { timeout: 20000 },
  async (t) => {
    const { page, errors, joinCall } = await callPage(t);
    await page.evaluate(() => {
      window.useCamera = () => {
        window.cameraGrant = new AbortController();
        window.tv = makeCamera();
        return calls.useTVCamera(view.round, local, tv, cameraGrant.signal);
      };
      window.cameras = () => {
        const original = local.getVideoTracks()[0];
        return {
          live: view?.phase === 'live' && view.local === local,
          computer: original.readyState,
          tv: tv.readyState,
          sending: tv.enabled,
          linked: view.tvCamera,
          off: view.cameraOff.has(1),
          offCount,
          mic: mic.enabled && links.every((link) => link.sender.track === mic),
          senders: links.map((link) =>
            link.camera.track === tv ? 'tv' : 'original',
          ),
        };
      };
    });
    const cameras = () => page.evaluate(() => cameras());
    const stopped = {
      live: true,
      computer: 'ended',
      tv: 'ended',
      sending: false,
      linked: false,
      off: true,
      offCount: 1,
      mic: true,
      senders: ['tv', 'tv'],
    };
    await joinCall();
    assert.equal(await page.evaluate(() => useCamera()), false);
    await joinCall(true);
    // Reject an alias of the original track without stopping the computer.
    assert.equal(
      await page.evaluate(() =>
        calls.useTVCamera(
          view.round,
          local,
          local.getVideoTracks()[0],
          new AbortController().signal,
        ),
      ),
      false,
    );
    assert.equal(
      await page.evaluate(() => local.getVideoTracks()[0].readyState),
      'live',
    );
    await page.evaluate(() => {
      window.pending = Promise.withResolvers();
      links[1].before = () => pending.promise;
      window.ready = useCamera();
    });
    assert.deepEqual(await cameras(), {
      ...stopped,
      tv: 'live',
      linked: true,
      off: false,
      offCount: 0,
      senders: ['tv', 'original'],
    });
    assert.equal(
      await page.evaluate(() => {
        pending.resolve();
        return ready;
      }),
      true,
    );
    assert.deepEqual(await cameras(), {
      ...stopped,
      tv: 'live',
      sending: true,
      linked: true,
      off: false,
      offCount: 0,
    });
    await page.evaluate(() => cameraGrant.abort());
    assert.deepEqual(await cameras(), stopped);
    assert.equal(await page.evaluate(() => useCamera()), false);

    // Back or a simultaneous private stop invalidates even a stalled replacement.
    for (const reason of ['abort', 'stop', 'timeout', 'reject']) {
      await joinCall(true);
      await page.evaluate((reason) => {
        window.pending = Promise.withResolvers();
        links[1].before = () => pending.promise;
        window.ready = useCamera();
        if (reason === 'stop') calls.stopCamera();
        if (reason === 'abort') cameraGrant.abort();
        if (reason === 'reject') pending.reject(Error('no camera'));
      }, reason);
      if (reason === 'timeout') await page.clock.runFor(4001);
      assert.equal(await page.evaluate(() => ready), false, reason);
      assert.deepEqual(
        await cameras(),
        { ...stopped, senders: ['tv', 'original'] },
        reason,
      );
      await page.evaluate(() => {
        pending.resolve();
        calls.stopCamera();
        cameraGrant.abort();
      });
      assert.deepEqual(
        await cameras(),
        reason === 'reject'
          ? { ...stopped, senders: ['tv', 'original'] }
          : stopped,
        reason,
      );
    }
    // One peer rejects while the other is stalled. Announce off immediately.
    await joinCall(true);
    await page.evaluate(() => {
      window.pending = Promise.withResolvers();
      links[0].before = () => Promise.reject(Error('cannot switch'));
      links[1].before = () => pending.promise;
      window.ready = useCamera();
    });
    assert.deepEqual(await cameras(), {
      ...stopped,
      senders: ['original', 'original'],
    });
    await joinCall(true);
    assert.equal(
      await page.evaluate(() => {
        pending.resolve();
        cameraGrant.abort();
        return ready;
      }),
      false,
    );
    assert.ok(
      await page.evaluate(
        () => !offCount && local.getVideoTracks()[0].readyState === 'live',
      ),
    );

    // Camera withdrawal does not revoke a separately approved microphone.
    await joinCall(true);
    assert.equal(await page.evaluate(() => handoff()), true);
    assert.equal(await page.evaluate(() => useCamera()), true);
    await page.evaluate(() => tv.dispatchEvent(new Event('ended')));
    assert.deepEqual(await cameras(), { ...stopped, mic: false });
    assert.ok(
      await page.evaluate(
        () =>
          voice.enabled && links.every((link) => link.sender.track === voice),
      ),
    );
    await page.evaluate(() => grant.abort());
    assert.ok(
      await page.evaluate(
        () => !mic.enabled && links.every((link) => link.sender.track === mic),
      ),
    );
    assert.deepEqual(errors, []);
  },
);

test('a move ignores unapproved, misdirected and expired commands and never opens a muted test source', async (t) => {
  const { page, errors } = await meshPage(t);
  const code = buildSync({
    entryPoints: [join(__dirname, '../../apps/home-web/src/directMove.ts')],
    bundle: true,
    globalName: 'moves',
    write: false,
  }).outputFiles[0].text;
  await page.addScriptTag({ content: code });
  await page.evaluate(() => {
    window.links = [];
    window.flow = true;
    window.outgoing = 'host';
    window.source = makeMic();
    window.actions = [];
    window.move = new moves.DirectMove(1, {
      seat: 2,
      size: 3,
      microphone: source,
      video: false,
      allowed: () => false,
      send: (to, [op]) => actions.push(op),
      show: () => {},
      cancelled: () => actions.push('cancelled'),
      failed: () => { actions.push('failed'); move.close(); },
      commit: () => actions.push('commit'),
    });
    move.start();
    move.receive(0, ['begin']);
    move.receive(0, ['commit']);
  });
  assert.deepEqual(await page.evaluate(() => [links.length, actions]), [0, []]);
  await page.evaluate(() => {
    move.agree();
    move.agree();
    move.receive(1, ['begin']);
  });
  assert.deepEqual(await page.evaluate(() => [links.length, actions]), [0, ['yes']]);
  await page.evaluate(() => {
    move.receive(0, ['begin']);
    move.receive(0, ['commit']);
    for (const i of [0, 1]) move.receive(0, ['signal', i, offerDescription()]);
  });
  await page.clock.runFor(600);
  assert.deepEqual(await page.evaluate(() => [
    actions.includes('ready'), actions.includes('commit'),
    links.map(pc => pc.sender.track.enabled),
  ]), [true, false, [false, false]]);
  await page.evaluate(() => {
    move.receive(0, ['arm']);
    move.receive(1, ['commit']);
  });
  // The organizer vanished once closing the old service was possible.
  await page.clock.runFor(5100);
  await page.evaluate(() => move.receive(0, ['commit']));
  assert.deepEqual(await page.evaluate(() => [
    actions.slice(-2), links.map(pc => pc.sender.track.readyState), source.enabled,
  ]), [['armed', 'failed'], ['ended', 'ended'], true]);
  assert.deepEqual(errors, []);
});

test('a direct video check respects the camera vote and releases disabled copies on cancellation', async (t) => {
  const { page, errors } = await meshPage(t);
  const code = buildSync({
    entryPoints: [join(__dirname, '../../apps/home-web/src/directMove.ts')],
    bundle: true,
    globalName: 'moves',
    write: false,
  }).outputFiles[0].text;
  await page.addScriptTag({ content: code });
  const run = (cameraVote, cameras, stop = false) =>
    page.evaluate(({ cameraVote, cameras, stop }) => {
      window.links = [];
      window.flow = true;
      window.outgoing = 'host';
      const microphone = makeMic();
      const camera = makeCamera();
      const copies = [];
      const actions = [];
      for (const source of [microphone, camera]) {
        const clone = source.clone.bind(source);
        source.clone = () => {
          const copy = clone();
          copies.push(copy);
          return copy;
        };
      }
      const move = new moves.DirectMove(1, {
        seat: 2,
        size: 3,
        microphone,
        camera,
        video: true,
        allowed: (i) => i !== 1,
        send: (to, [op]) => actions.push(op),
        show: () => {},
        cancelled: () => actions.push('cancel'),
        failed: () => actions.push('failed'),
        commit: () => actions.push('commit'),
      });
      move.start();
      move.agree(cameraVote);
      if (stop) camera.stop();
      move.receive(0, ['begin', cameras]);
      const prepared = copies.map((track) => [track.kind, track.enabled]);
      const before = actions.slice();
      move.cancel();
      const result = {
        before, links: links.length, prepared,
        released: copies.every((track) => track.readyState === 'ended'),
        original: [microphone.readyState, camera.readyState],
      };
      microphone.stop();
      camera.stop();
      return result;
    }, { cameraVote, cameras, stop });

  const refused = {
    before: ['yes', 'stop', 'cancel'], links: 0, prepared: [],
    released: true, original: ['live', 'live'],
  };
  const requested = [true, false, true];
  assert.deepEqual(await run(false, requested), refused);
  assert.deepEqual(await run(true, [true, true, true]), refused);
  assert.deepEqual(await run(true, [false, false, true]), refused);
  assert.deepEqual(await run(true, requested, true), {
    ...refused, original: ['live', 'ended'],
  });
  assert.deepEqual(await run(true, requested), {
    ...refused, before: ['yes'], links: 2,
    prepared: [['audio', false], ['video', false]],
  });
  assert.deepEqual(await run(false, [true, false, false]), {
    ...refused, before: ['yes'], links: 2, prepared: [['audio', false]],
  });
  assert.deepEqual(errors, []);
});

test('a backup never activates on a route command alone or a late recovery', async (t) => {
  const { page, errors } = await meshPage(t);
  const code = buildSync({
    entryPoints: [join(__dirname, '../../apps/home-web/src/directMove.ts')],
    bundle: true,
    globalName: 'moves',
    write: false,
  }).outputFiles[0].text;
  await page.addScriptTag({ content: code });
  await page.evaluate(() => {
    window.links = [];
    window.flow = true;
    window.outgoing = 'host';
    window.source = makeMic();
    window.actions = [];
    window.move = new moves.DirectMove(1, {
      seat: 2,
      size: 3,
      microphone: source,
      video: false,
      backup: true,
      allowed: () => false,
      send: (to, data) => actions.push(data),
      show: () => {},
      cancelled: () => actions.push(['cancelled']),
      failed: () => { actions.push(['failed']); move.close(); },
      commit: () => actions.push(['commit']),
    });
    move.start();
    move.agree();
    move.receive(0, ['begin']);
    for (const i of [0, 1]) move.receive(0, ['signal', i, offerDescription()]);
  });
  await page.clock.runFor(600);
  await page.evaluate(() => {
    move.receive(0, ['standby']);
    move.receive(0, ['arm', '1'.repeat(36)]);
    move.receive(0, ['commit']);
  });
  // A healthy service can outlive the original 30-second link check.
  await page.clock.runFor(32000);
  assert.deepEqual(await page.evaluate(() => [
    move.view().stage, actions.at(-1), links.map(pc => pc.sender.track.enabled),
  ]), ['standby', ['ready'], [false, false]]);
  assert.equal(await page.evaluate(() => {
    source.stop(); // SDK disposal closes the service microphone.
    return move.serviceLost();
  }), true);
  await page.evaluate(() => {
    move.receive(1, ['arm', '2'.repeat(36)]);
    move.receive(0, ['arm']);
    move.receive(0, ['commit']);
  });
  assert.deepEqual(await page.evaluate(() => actions.at(-1)), ['lost']);
  await page.clock.runFor(5100);
  await page.evaluate(() => {
    move.receive(0, ['arm', '3'.repeat(36)]);
    move.receive(0, ['commit']);
  });
  assert.deepEqual(await page.evaluate(() => [
    actions.slice(-2), links.map(pc => pc.sender.track.readyState),
  ]), [[['lost'], ['failed']], ['ended', 'ended']]);
  assert.deepEqual(errors, []);
});
