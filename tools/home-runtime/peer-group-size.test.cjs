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

async function groupPage(t) {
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
  return { page, errors };
}

test(
  'four mixed seats and eight audio seats release capture and keep chat',
  { timeout: 120000 },
  async (t) => {
    const { page, errors } = await groupPage(t);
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
          let releaseLast;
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
                    const send = () =>
                      ch.send('call:' + JSON.stringify(payload));
                    if (i === count - 1 && payload[1] === 'arrived')
                      releaseLast = send;
                    else send();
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
              releaseLast = undefined;
              seats[0].invite(!!videoCount);
              await until(
                () =>
                  seats
                    .slice(1)
                    .every((_, i) => views[i + 1]?.phase === 'invite'),
                'inviting',
              );
              for (let i = 1; i < count; i++) seats[i].answer(i < videoCount);
              // Real ICE and RTP on every pair, with one guest's final
              // confirmation deliberately withheld on the control link.
              await until(
                () =>
                  releaseLast &&
                  views.every((v) => v?.remote.size === count - 1),
                'checking media before the final confirmation',
              );
              if (
                views.some(
                  (v) =>
                    v.phase !== 'connecting' ||
                    v.local.getTracks().some((t) => t.enabled),
                )
              )
                throw Error('Sending live media before everyone was ready');
              releaseLast();
              await until(
                () =>
                  seats.every(
                    (_, i) =>
                      views[i]?.phase === 'live' &&
                      views[i].remote.size === count - 1 &&
                      views[i].local.getTracks().every((t) => t.enabled),
                  ),
                'connecting',
              );
            }
            const released = () =>
              seats.every((_, i) => !views[i]) &&
              Array.from(devices).every((t) => t.readyState === 'ended');
            await round(cameras);
            if (cameras) {
              // Once connected, watching on another display or switching
              // tabs must leave the active call and its controls intact.
              Object.defineProperty(document, 'hidden', {
                value: true,
                configurable: true,
              });
              document.dispatchEvent(new Event('visibilitychange'));
              seats[1].toggleMic();
              if (
                views.some((v) => v?.phase !== 'live') ||
                views[1].local.getAudioTracks()[0].enabled
              )
                throw Error('Lost active call while hidden');
              delete document.hidden;
              document.dispatchEvent(new Event('visibilitychange'));
              // A lost camera must not end audio or re-enable a muted mic.
              const camera = views[1].local.getVideoTracks()[0];
              camera.dispatchEvent(new Event('ended'));
              await until(
                () => views.every((v) => v?.cameraOff.has(1)),
                'camera interruption',
              );
              if (
                camera.readyState !== 'ended' ||
                views[1].local.getAudioTracks()[0].enabled
              )
                throw Error('Camera loss changed local capture choices');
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

test('call approval belongs to one local round and never enters the control channel', async (t) => {
  const { page, errors } = await groupPage(t);
  await page.evaluate(() => {
    const invites = [],
      answers = [];
    let hostView, guestView;
    function seat(id, send, update) {
      return new testGroup.GroupCalls(
        id,
        3,
        undefined,
        (_, frame) => send.push(frame),
        update,
      );
    }
    const host = seat(0, invites, (view) => (hostView = view));
    const guest = seat(1, answers, (view) => (guestView = view));
    if (!host.matches(undefined)) throw Error('Expected an idle organizer');
    host.hostReview.start(true);
    const [plan] = invites.splice(0);
    guest.receive(0, plan);
    guest.hostReview.submit(plan[0], [1], 12);
    const [late] = answers.splice(0);
    if (!guest.hostReview.snapshot()?.submitted || hostView || guestView)
      throw Error('Planning must stay separate from a call');
    const first = host.invite(false);
    if (
      typeof first !== 'symbol' ||
      hostView.round !== first ||
      !host.matches(first) ||
      host.matches(undefined)
    )
      throw Error('Organizer missing a local round');
    const frame = invites[0];
    guest.receive(0, frame);
    host.receive(1, late);
    host.hostReview.start(false);
    guest.receive(0, plan);
    if (host.hostReview.snapshot() || guest.hostReview.snapshot())
      throw Error('A call must dismiss planning and reject late choices');
    const incoming = guestView.round;
    if (guest.answer(true) !== undefined)
      throw Error('Unexpected video approval');
    const second = guest.answer(false);
    if (
      typeof second !== 'symbol' ||
      second === first ||
      second !== incoming ||
      second !== guestView.round ||
      !guest.matches(second)
    )
      throw Error('Guest lost the incoming round');
    if (
      frame.length !== 3 ||
      frame[1] !== 'invite' ||
      frame[2] !== false ||
      answers[0].length !== 3 ||
      answers[0][0] !== frame[0] ||
      answers[0][1] !== 'accept' ||
      answers[0][2] !== false
    )
      throw Error('Unexpected control frame');
    if (guest.answer(false) !== undefined || host.invite(true) !== undefined)
      throw Error('Duplicate approval');
    host.end();
    guest.end();
    guest.receive(0, plan);
    if (guest.hostReview.snapshot())
      throw Error('Old planning request reopened after hangup');
    if (
      host.matches(first) ||
      guest.matches(second) ||
      !guest.matches(undefined)
    )
      throw Error('Stale approval after hangup');
    const next = host.invite(true);
    guest.receive(0, invites.at(-1));
    if (
      !host.matches(next) ||
      host.matches(first) ||
      guest.matches(second) ||
      !guest.matches(guestView.round)
    )
      throw Error('Reused an approval from another call');
    host.close();
    guest.close();
    if (
      host.matches(next) ||
      guest.matches(undefined) ||
      host.invite(false) !== undefined ||
      guest.answer(true) !== undefined
    )
      throw Error('Closed chat still accepts calls');
  });
  assert.deepEqual(errors, []);
});

test('a hidden Home releases pending capture and cannot negotiate a queued call in the background', async (t) => {
  const { page, errors } = await groupPage(t);
  const results = await page.evaluate(async () => {
    const audio = new AudioContext();
    let hidden = false,
      opened = 0;
    Object.defineProperty(document, 'hidden', { get: () => hidden });
    window.RTCPeerConnection = class {
      constructor() {
        opened++;
        throw Error('Unexpected peer');
      }
    };
    async function round(stage) {
      let view, grant;
      const sent = [];
      const controller = new testGroup.GroupCalls(
        1,
        3,
        undefined,
        (_, frame) => sent.push(frame[1]),
        (v) => (view = v),
      );
      const source = audio.createMediaStreamDestination().stream;
      source.addTrack(
        document.createElement('canvas').captureStream().getVideoTracks()[0],
      );
      navigator.mediaDevices.getUserMedia = () =>
        new Promise((resolve) => {
          grant = () => resolve(source);
        });
      const id = crypto.randomUUID();
      controller.receive(0, [id, 'invite', true]);
      controller.answer(true);
      controller.receive(0, [id, 'capture']);
      if (stage !== 'permission') {
        grant();
        await Promise.resolve();
      }
      hidden = true;
      if (stage === 'queued')
        controller.receive(0, [id, 'begin', [true, true, false]]);
      document.dispatchEvent(new Event('visibilitychange'));
      hidden = false;
      document.dispatchEvent(new Event('visibilitychange'));
      if (stage === 'permission') {
        grant();
        await Promise.resolve();
      }
      const state = {
        stage,
        closed: !view,
        released: source.getTracks().every((t) => t.readyState === 'ended'),
        ends: sent.filter((x) => x === 'end').length,
        opened,
      };
      controller.close();
      return state;
    }
    const result = [];
    for (const stage of ['queued', 'permission', 'connecting'])
      result.push(await round(stage));
    await audio.close();
    return result;
  });
  for (const { stage, ...state } of results)
    assert.deepEqual(
      state,
      { closed: true, released: true, ends: 1, opened: 0 },
      stage,
    );
  assert.deepEqual(errors, []);
});
