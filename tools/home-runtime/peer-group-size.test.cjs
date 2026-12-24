const assert = require('node:assert/strict');
const { join } = require('node:path');
const { test } = require('node:test');
const { buildSync } = require('esbuild');
const { visitBrowser } = require('./visit-fixtures.cjs');

// One isolated tab exercises fan-out and teardown under load. It bypasses
// admission. peer-contacts.test.cjs checks real admission in three profiles.
const script = buildSync({
  entryPoints: [join(__dirname, '../../apps/home-web/src/groupCalls.ts')],
  bundle: true,
  globalName: 'testGroup',
  write: false,
}).outputFiles[0].text;

test(
  'four mixed seats and eight audio seats release capture and keep chat',
  { timeout: 120000 },
  async (t) => {
    const browser = await visitBrowser(t);
    t.after(() => browser.close());
    const page = await browser.newPage({
      permissions: ['camera', 'microphone', 'local-network-access'],
    });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.name));
    const origin = 'http://127.0.0.1:8372/';
    await page.route('**/*', (route) =>
      route.request().url() === origin
        ? route.fulfill({
            contentType: 'text/html',
            body: '<!doctype html><title>Isolated</title>',
          })
        : route.abort(),
    );
    await page.goto(origin);
    await page.addScriptTag({ content: script });
    for (const [count, cameras] of [
      [4, 2],
      [8, 0],
    ]) {
      const result = await page.evaluate(
        async ({ count, cameras }) => {
          const pcs = [],
            seats = [],
            views = [],
            links = Array.from({ length: count }, () => new Map()),
            devices = new Set(),
            params = { iceServers: [] };
          const timeout = (ms) => new Promise((r) => setTimeout(r, ms));
          async function until(pred, msg) {
            for (let i = 0; i < 300; i++) {
              if (pred()) return;
              await timeout(100);
            }
            throw Error(
              msg +
                ' ' +
                Array.from(views, (v) => v?.phase || 'idle').join(','),
            );
          }
          try {
            for (let i = 0; i < count; i++)
              seats.push(
                new testGroup.GroupCalls(
                  i,
                  count,
                  undefined,
                  (to, payload) => {
                    const ch = links[i].get(to);
                    if (ch.bufferedAmount > 65536)
                      throw Error('Too much pending call signaling');
                    ch.send('call:' + JSON.stringify(payload));
                  },
                  (view) => {
                    views[i] = view;
                    view?.local?.getTracks().forEach((t) => devices.add(t));
                  },
                ),
              );
            // Set up real ordered channels. This fixture supplies no server addresses.
            await Promise.all(
              seats.slice(1).map(async (_, j) => {
                const k = j + 1;
                const a = new RTCPeerConnection(params),
                  b = new RTCPeerConnection(params);
                pcs.push(a, b);
                for (const [i, h, pc] of [
                  [0, k, a],
                  [k, 0, b],
                ]) {
                  const ch = pc.createDataChannel('group-text', {
                    negotiated: true,
                    id: 0,
                  });
                  links[i].set(h, ch);
                  ch.onmessage = (e) =>
                    seats[i].receive(h, JSON.parse(e.data.slice(5)));
                }
                const gather = (pc) =>
                  new Promise((r) => {
                    pc.onicecandidate = (e) => {
                      if (!e.candidate) r();
                    };
                  });
                const left = gather(a);
                await a.setLocalDescription();
                await left;
                await b.setRemoteDescription(a.localDescription);
                const right = gather(b);
                await b.setLocalDescription();
                await right;
                await a.setRemoteDescription(b.localDescription);
              }),
            );
            const channelsOpen = () =>
              links.every((m) =>
                [...m.values()].every((c) => c.readyState === 'open'),
              );
            await until(channelsOpen, 'opening chat');
            async function round(videoCount) {
              seats[0].invite(!!videoCount);
              await until(
                () =>
                  seats
                    .slice(1)
                    .every((_, i) => views[i + 1]?.phase === 'invite'),
                'inviting',
              );
              for (let i = 1; i < count; i++) seats[i].answer(i < videoCount);
              await until(
                () =>
                  seats.every(
                    (_, i) =>
                      views[i]?.phase === 'live' &&
                      views[i].remote.size === count - 1,
                  ),
                'connecting',
              );
            }
            const released = () =>
              seats.every((_, i) => !views[i]) &&
              Array.from(devices).every((t) => t.readyState === 'ended');
            await round(cameras);
            if (cameras) {
              // Interrupt one microphone. Start a new voice call on the same links.
              views[1].local
                .getAudioTracks()[0]
                .dispatchEvent(new Event('ended'));
              await until(released, 'interruption');
              await round(0);
            }
            seats[count - 1].end();
            await until(released, 'release');
            return { tracks: devices.size, chat: channelsOpen() };
          } finally {
            for (const s of seats) s.close();
            for (const pc of pcs) pc.close();
          }
        },
        { count, cameras },
      );
      assert.deepEqual(result, {
        tracks: count + cameras + (cameras ? count : 0),
        chat: true,
      });
    }
    assert.deepEqual(errors, []);
  },
);
