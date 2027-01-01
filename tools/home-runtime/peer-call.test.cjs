const assert = require('node:assert/strict');
const { join } = require('node:path');
const test = require('node:test');
const { build } = require('esbuild');
const { chromium } = require('playwright');

// Exercise the timing of prompts and sender failures separately from the
// two-browser call test. No real devices, permissions or media are needed.
test('peer calls require consent and release late, failed and active captures', async (t) => {
  const { outputFiles } = await build({
    stdin: {
      contents: `
        import { createRoot } from 'react-dom/client';
        import { PeerCall } from './PeerCall';
        window.mount = (props, host = document.querySelector('main')) => {
          const root = createRoot(host);
          root.render(<PeerCall {...props}/>);
          return () => root.unmount();
        };
      `,
      loader: 'tsx',
      resolveDir: join(__dirname, '../../apps/home-web/src'),
    },
    jsx: 'automatic',
    bundle: true,
    write: false,
  });
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.setDefaultTimeout(3500);
  await page.route('http://localhost/', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<main></main>',
    }),
  );
  await page.goto('http://localhost/');
  await page.addScriptTag({ content: outputFiles[0].text });
  await page.evaluate(() => {
    const context = new AudioContext();
    const audio = () =>
      context.createMediaStreamDestination().stream.getAudioTracks()[0];
    const video = () =>
      document.createElement('canvas').captureStream().getVideoTracks()[0];
    window.requests = [];
    window.captures = [];
    window.sent = [];
    navigator.mediaDevices.getUserMedia = (constraints) =>
      new Promise((resolve, reject) => {
        requests.push({
          constraints,
          deny: () => reject(new Error('Permission denied')),
          allow: () => {
            const stream = new MediaStream(
              constraints.video ? [audio(), video()] : [audio()],
            );
            captures.push(...stream.getTracks());
            resolve(stream);
          },
        });
      });
    const channel = Object.assign(new EventTarget(), {
      readyState: 'open',
      send: (data) => sent.push(data),
    });
    const slot = (track) => ({
      receiver: { track },
      sender: {
        async replaceTrack(next) {
          if (next?.kind === 'video' && window.failVideo)
            throw Error('Cannot attach');
          this.track = next;
        },
      },
    });
    window.link = { channel, audio: slot(audio()), video: slot(video()) };
    window.receive = (data) =>
      channel.dispatchEvent(new MessageEvent('message', { data }));
    window.invite = (kind) => {
      window.id = crypto.randomUUID();
      receive(kind + ' ' + id);
    };
    window.unmount = mount(link);
  });

  const click = (name) =>
    page.getByRole('button', { name, exact: true }).click();
  const status = (text) => page.getByText(text, { exact: true }).waitFor();
  const released = () =>
    page.waitForFunction(
      () =>
        captures.every((track) => track.readyState === 'ended') &&
        [link.audio, link.video].every(
          ({ sender, receiver }) => !sender.track && !receiver.track.enabled,
        ) &&
        !document.querySelector('audio, video'),
    );

  await click('Video call');
  await click('Cancel call');
  await page.getByRole('button', { name: 'Audio call' }).focus();
  await page.evaluate(() => {
    receive('accept ' + sent[0].split(' ')[1]);
    invite('video');
    receive('ready ' + id);
    receive('accept ' + id);
    receive('voice ' + id);
    receive('downgrade ' + id);
  });
  await status('Incoming video call');
  // Peers that did not advertise support keep ordinary audio/video calls.
  assert.equal(
    await page.getByRole('button', { name: 'Audio only' }).count(),
    0,
  );
  await page.keyboard.press('Enter');
  await status('Incoming video call');
  await click('Decline');
  assert.equal(await page.evaluate(() => requests.length), 0);
  await released();

  // A fresh call can arrive before the previous answer controls unmount.
  // Even reuse of the peer's same ID cannot turn audio consent into video.
  for (const key of ['Space', 'mouse']) {
    await page.evaluate(() => invite('audio'));
    const accept = page.getByRole('button', { name: 'Accept', exact: true });
    if (key === 'Space') {
      await accept.focus();
      await page.keyboard.down('Space');
    } else {
      await accept.hover();
      await page.mouse.down();
    }
    await page.evaluate(() => {
      receive('end ' + id);
      receive('video ' + id);
    });
    await status('Incoming video call');
    if (key === 'Space') await page.keyboard.up('Space');
    else await page.mouse.up();
    assert.equal(await page.evaluate(() => requests.length), 0);
    await click('Decline');
    await released();
  }

  await page.evaluate(() => invite('video'));
  await click('Answer with video');
  await page.evaluate(() => receive('end ' + id));
  await status('Call ended.');
  await page.evaluate(() => {
    invite('audio');
    requests[0].allow();
  });
  await status('Incoming audio call');
  await released();
  await click('Accept');
  assert.deepEqual(await page.evaluate(() => requests[1].constraints), {
    audio: true,
    video: false,
  });
  await page.evaluate(() => requests[1].deny());
  await status('Check your microphone access.');
  assert(await page.evaluate(() => sent.at(-1) === 'end ' + id));
  await released();

  await page.evaluate(() => invite('video'));
  await click('Answer with video');
  await page.evaluate(() => {
    window.failVideo = true;
    requests[2].allow();
  });
  await status('Check your microphone and camera access.');
  await released();

  const startVideo = async () => {
    await page.evaluate(() => invite('video'));
    await click('Answer with video');
    await page.evaluate(() => {
      window.failVideo = false;
      requests.at(-1).allow();
    });
    await page.waitForFunction(() => sent.at(-1) === 'ready ' + id);
  };
  const finishSetup = async () => {
    await page.evaluate(() => receive('ready ' + id));
    await status('Video call connected');
  };
  const loseDevice = (kind) =>
    page.evaluate((kind) => {
      const track = link[kind].sender.track;
      // A real device loss fires ended. A scripted stop alone does not.
      track.stop();
      track.dispatchEvent(new Event('ended'));
    }, kind);

  await startVideo();
  assert(
    await page.evaluate(() =>
      captures.every((track) => track.readyState === 'ended' || !track.enabled),
    ),
  );
  await finishSetup();
  assert(
    await page.evaluate(() =>
      [link.audio, link.video].every(
        ({ sender, receiver }) =>
          sender.track.enabled && receiver.track.enabled,
      ),
    ),
  );
  // A peer without audio-only support still needs a fresh call.
  await loseDevice('video');
  await status('A device disconnected.');
  await released();

  await page.evaluate(() => {
    unmount();
    window.unmount = mount({ ...link, supportsVoiceOnly: true });
  });
  await status('Video call');
  // Never start sending audio if the camera vanished during setup.
  await startVideo();
  await loseDevice('video');
  await status('A device disconnected.');
  await released();

  await startVideo();
  await finishSetup();
  await click('Mute');
  const prompts = await page.evaluate(() => requests.length);
  await page.getByRole('button', { name: 'Pause video' }).focus();
  await loseDevice('video');
  assert(await page.evaluate(() => sent.at(-1) === 'downgrade ' + id));
  await status('Camera disconnected. Audio call continues.');
  await status('Unmute');
  assert.equal(
    await page.evaluate(() => document.activeElement.textContent),
    'Unmute',
  );
  await page.waitForFunction(
    () =>
      !link.video.sender.track &&
      !link.video.receiver.track.enabled &&
      !document.querySelector('video') &&
      link.audio.receiver.track.enabled &&
      !link.audio.sender.track.enabled &&
      link.audio.sender.track.readyState === 'live',
  );
  assert.equal(await page.evaluate(() => requests.length), prompts);
  await loseDevice('audio');
  await status('A device disconnected.');
  await released();
  assert(await page.evaluate(() => sent.at(-1) === 'end ' + id));

  await startVideo();
  await finishSetup();
  await page.evaluate(() => unmount());
  await released();
  assert(await page.evaluate(() => sent.at(-1) === 'end ' + id));
  // Only the caller has entered the call UI. Its first listener signal
  // disappears, as it does while the other client is confirming the visit.
  await page.evaluate(() => {
    sent.length = 0;
    window.unmount = mount({ ...link, supportsCallReady: true });
  });
  const video = page.getByRole('button', { name: 'Video call', exact: true });
  await video.waitFor();
  assert.ok(await video.isDisabled());
  await page.evaluate(() => {
    document.querySelector('main button').click();
    invite('video');
  });
  assert.equal(await page.getByRole('button', { name: 'Answer with video' }).count(), 0);
  assert.deepEqual(await page.evaluate(() => sent), ['listener hello']);

  // Mount the second client late. Both independent listeners must become
  // ready, and only a fresh user action can ring the other client.
  const before = await page.evaluate(() => {
    const other = Object.assign(new EventTarget(), {
      readyState: 'open', send: data => queueMicrotask(() => receive(data)),
    });
    link.channel.send = data => queueMicrotask(() =>
      other.dispatchEvent(new MessageEvent('message', { data })));
    const host = document.body.appendChild(document.createElement('aside'));
    window.leave = mount({ ...link, channel: other, supportsCallReady: true }, host);
    return requests.length;
  });
  await page.locator('main').getByRole('button', { name: 'Video call' }).click();
  await status('Incoming video call');
  assert.equal(await page.evaluate(() => requests.length), before);
  await click('Decline');
  await page.locator('main').getByText('Call declined.').waitFor();
  await page.evaluate(() => {
    window.dispatchEvent(new Event('pagehide'));
    receive('listener hello');
    invite('video');
  });
  await page.waitForFunction(() =>
    [...document.querySelectorAll('.peer-call button')].every(button => button.disabled));
  assert.equal(await page.evaluate(() => requests.length), before);
  await page.evaluate(() => { unmount(); leave(); });
  assert.deepEqual(errors, []);
});
