const assert = require('node:assert/strict');
const test = require('node:test');
const {
  receiveMicrophone,
} = require('../../apps/home-web/src/visitMicrophone.ts');

const frame = Buffer.alloc(2400, 32).toString('base64');

// The audio clock advances independently of main-thread ended notifications.
function microphone(t) {
  let clock = 0;
  let failures = 0;
  const connected = new Set();
  const track = {
    readyState: 'live',
    stop() {
      this.readyState = 'ended';
    },
  };
  class Audio {
    get currentTime() {
      return clock;
    }
    createMediaStreamDestination() {
      return { stream: { getAudioTracks: () => [track] } };
    }
    createBuffer() {
      const pcm = new Float32Array(1200);
      return { getChannelData: () => pcm };
    }
    createBufferSource() {
      return {
        connect() {
          connected.add(this);
        },
        disconnect() {
          connected.delete(this);
        },
        start(at) {
          this.startAt = at;
        },
        stop() {},
      };
    }
    async resume() {}
    async close() {}
  }
  const prior = { window: global.window, AudioContext: global.AudioContext };
  Object.assign(global, { window: new EventTarget(), AudioContext: Audio });
  const input = receiveMicrophone(() => failures++);
  t.after(() => {
    input.stop();
    for (const [key, value] of Object.entries(prior)) {
      if (value === undefined) delete global[key];
      else global[key] = value;
    }
  });
  return {
    connected,
    track,
    stop: input.stop,
    get failures() {
      return failures;
    },
    send(at, data = frame) {
      clock = at;
      input.feed([data]);
    },
    batch(at, frames) {
      clock = at;
      input.feed(frames);
    },
  };
}

test('late ended events do not disconnect a steadily playing TV microphone', (t) => {
  const mic = microphone(t);
  const delayed = [];
  for (let i = 0; i < 80; i++) {
    mic.send(i * 0.05);
    assert.equal(mic.failures, 0, 'frame ' + i);
    assert.ok(mic.connected.size <= 6);
    const newest = [...mic.connected].at(-1);
    assert.ok(Math.abs(newest.startAt - (0.04 + i * 0.05)) < 1e-8);
    delayed.push(newest.onended);
    if (delayed.length > 8) delayed.shift()();
    assert.ok(mic.connected.has(newest));
  }
  mic.stop();
  delayed.forEach((fn) => fn());
  assert.equal(mic.connected.size, 0);
  assert.equal(mic.track.readyState, 'ended');
  assert.equal(mic.failures, 0);
});

test('a late reply followed by a three-packet TV mic batch stays live', (t) => {
  const mic = microphone(t);
  // Audio clock offsets from a three-Home call with a delayed audio reply.
  // The TV returns up to three 50 ms frames per playback acknowledgement.
  const arrivals = [0, 42, 298, 304, 304, 304, 368, 421, 480, 480];
  let previousEnd = 0;
  for (const ms of arrivals) {
    const now = ms / 1000;
    mic.send(now);
    assert.equal(mic.failures, 0, 'unexpected disconnect at ' + ms);
    const start = [...mic.connected].at(-1).startAt;
    assert.ok(start >= now && start >= previousEnd);
    previousEnd = start + 0.05;
    assert.ok(previousEnd - now <= 0.25);
    assert.ok(mic.connected.size <= 6);
  }
  assert.equal(mic.track.readyState, 'live');
});

test('back-to-back TV replies keep the freshest speech within the queue limit', (t) => {
  const mic = microphone(t);
  // Audio clock from two delayed acknowledgements in a three-Home call.
  mic.send(1.429);
  mic.batch(1.611, [frame, frame, frame]);
  const newest = Buffer.alloc(2400, 64).toString('base64');
  mic.batch(1.616, [frame, frame, newest]);
  assert.equal(mic.failures, 0);
  assert.equal(mic.track.readyState, 'live');
  const queued = [...mic.connected];
  assert.equal(queued.length, 4);
  assert.equal(queued.at(-1).buffer.getChannelData(0)[0], 0x4040 / 32768);
  assert.ok(queued.at(-1).startAt + 0.05 - 1.616 <= 0.2);
  mic.send(1.622);
  assert.equal(mic.failures, 0);
  assert.ok([...mic.connected].at(-1).startAt + 0.05 - 1.622 <= 0.25);
});

test('a second burst can catch up without overlapping audio', (t) => {
  const mic = microphone(t);
  mic.send(1.355);
  mic.batch(1.573, [frame, frame]);
  mic.batch(1.579, [frame, frame, frame]);
  mic.batch(1.643, [frame, frame]);
  assert.equal(mic.failures, 0);
  let end = 0;
  for (const source of mic.connected) {
    assert.ok(source.startAt >= end);
    end = source.startAt + 0.05;
  }
  assert.ok(end - 1.643 <= 0.2);
});

for (const frames of [[], [frame, frame, frame, frame], ['invalid', frame, frame]]) {
  test('reject the entire TV reply before trimming ' + frames.length + ' frames', (t) => {
    const mic = microphone(t);
    mic.batch(0, [frame, frame, frame]);
    mic.batch(0.01, frames);
    assert.equal(mic.failures, 1);
    assert.equal(mic.track.readyState, 'ended');
    assert.equal(mic.connected.size, 0);
  });
}

test('a brief mic underrun retains the normal jitter buffer', (t) => {
  const mic = microphone(t);
  mic.send(0);
  mic.send(0.1);
  assert.ok(Math.abs([...mic.connected].at(-1).startAt - 0.14) < 1e-8);
  assert.equal(mic.failures, 0);
});

for (const reason of ['overflow', 'late', 'invalid']) {
  test(`TV mic shuts down once for ${reason} input`, (t) => {
    const mic = microphone(t);
    mic.send(0);
    if (reason === 'overflow') {
      for (let j = 0; j < 4; j++) mic.send(0);
    } else if (reason === 'late') mic.send(0.36);
    else mic.send(0.05, 'invalid');
    assert.equal(mic.failures, 1, reason);
    assert.equal(mic.track.readyState, 'ended');
    assert.equal(mic.connected.size, 0);
    mic.send(0.4);
    assert.equal(mic.failures, 1);
    assert.equal(mic.connected.size, 0);
  });
}

// The TV only sends microphone packets back with playback acknowledgements.
// Simulate the 10 ms mono blocks supplied by the browser's receiver track.
function playback() {
  const { tvAudioPackets } = require('../../apps/home-web/src/visitPlayback.ts');
  const sent = [];
  const pack = tvAudioPackets(({ audio }, at) => {
    sent.push({ bytes: Buffer.from(audio, 'base64'), at });
  });
  return {
    sent,
    block(now, value) {
      pack({
        sampleRate: 24000,
        numberOfChannels: 1,
        numberOfFrames: 240,
        copyTo(output, { frameCount }) {
          output.fill(value, 0, frameCount * 2);
        },
      }, now);
    },
  };
}

test('full TV audio retains all samples and a late packet never replays its tail', () => {
  const { sent, block } = playback();
  for (let i = 0; i < 5; i++) block(10 * i, i + 1);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].at, 0);
  assert.deepEqual(sent[0].bytes, Buffer.concat([1, 2, 3, 4, 5].map(n => Buffer.alloc(480, n))));
  block(50, 6);
  block(114, 7);
  assert.equal(sent.length, 1);
  block(115, 8);
  assert.equal(sent.length, 2);
  assert.equal(sent[1].at, 50);
  assert.deepEqual(sent[1].bytes, Buffer.concat([
    Buffer.alloc(480, 6), Buffer.alloc(480, 7), Buffer.alloc(480, 8), Buffer.alloc(960),
  ]));
});

test('slow TV playback still carries microphone replies without sending stale audio', () => {
  const { sent, block } = playback();
  block(0, 99);
  block(151, 1);
  assert.equal(sent.length, 0);
  for (let i = 1; i < 20; i++) block(151 + 80 * i, 1);
  assert.equal(sent.length, 19);
  assert.equal(sent[0].at, 151);
  assert.deepEqual(sent[0].bytes, Buffer.concat([Buffer.alloc(960, 1), Buffer.alloc(1440)]));
  for (const [i, packet] of sent.slice(1).entries()) {
    assert.equal(packet.at, 311 + 80 * i);
    assert.deepEqual(packet.bytes, Buffer.concat([Buffer.alloc(480, 1), Buffer.alloc(1920)]));
  }
});
