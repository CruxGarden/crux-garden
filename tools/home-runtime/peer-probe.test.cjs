// Exercise the exact probe appended to the Fedora TV bundle. No browser,
// networking, or media devices are needed to check failure paths.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(
  path.resolve(__dirname, '../../os/poc/visit/probe.js'),
  'utf8',
);

async function simulate(cancel, fault) {
  const requests = [];
  let closed = false;
  const getUserMedia = async ({ audio, video }) => {
    assert.equal(audio, true);
    requests.push(video);
    if (requests.length === 1 && cancel) throw cancel;
    // The second request is a combined stream. Declining the camera
    // after confirming the microphone must still refuse the entire stream.
    if (requests.length === 2 && fault !== 'open-camera') throw cancel;
    if (requests.length === 3 && fault === 'later') throw cancel;
    const kinds = video && fault !== 'missing' ? ['audio', 'video'] : ['audio'];
    const tracks = kinds.map((kind) => ({
      kind,
      readyState: 'live',
      stop() {
        if (fault !== 'stuck') this.readyState = 'ended';
      },
    }));
    return { getTracks: () => tracks };
  };
  await vm.runInNewContext(source, {
    DOMException,
    navigator: { mediaDevices: { getUserMedia } },
    RTCPeerConnection: class {
      addTransceiver() {}
      createDataChannel() {}
      createOffer() {
        return { sdp: 'opus/48000 VP8/90000 webrtc-datachannel' };
      }
      close() {}
    },
    document: {
      querySelector: () => ({
        innerText: 'Close',
        click() {
          closed = true;
        },
      }),
    },
  });
  assert.deepEqual(requests, [false, true, false, false, true]);
  assert.equal(closed, true);
}

const qtDenial = new DOMException('Invalid state', 'AbortError');

test('TV Cancel accepts Chromium and Qt 6.11 denial results', async () => {
  await simulate(new DOMException('Permission denied', 'NotAllowedError'));
  await simulate(qtDenial);
});

test('TV Cancel rejects accidental access, unrelated failures and lookalikes', async () => {
  await assert.rejects(simulate(null), /Cancel granted access/);
  await assert.rejects(
    simulate(qtDenial, 'open-camera'),
    /Cancel granted access/,
  );
  for (const error of [
    new DOMException('Device failure', 'AbortError'),
    new DOMException('Invalid state', 'NotFoundError'),
    Object.assign(new Error('Invalid state'), { name: 'AbortError' }),
  ]) {
    await assert.rejects(simulate(error), (reason) => reason === error);
  }
});

test('a later denial, missing camera or live track fails the TV probe', async () => {
  await assert.rejects(
    simulate(qtDenial, 'later'),
    (reason) => reason === qtDenial,
  );
  await assert.rejects(
    simulate(qtDenial, 'missing'),
    /Unexpected simulated tracks/,
  );
  await assert.rejects(simulate(qtDenial, 'stuck'), /capture did not end/);
});
