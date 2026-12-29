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
      return { getChannelData: () => new Float32Array(1200) };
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
      input.feed(data);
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
