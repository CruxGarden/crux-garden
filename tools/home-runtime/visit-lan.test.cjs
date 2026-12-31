// Exercise the shipped personal and shared services. Use only loopback,
// disposable profiles and the TV's existing private child transport.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { randomUUID } = require('node:crypto');
const runtime = process.env.HOME_RUNTIME;
const { startHome } = require(join(runtime, 'home.cjs'));
const nonce = () => randomUUID().replaceAll('-', '');
const host = '127.0.0.1';
async function next(read) {
  for (let i = 0; i < 300; i++) {
    const value = await read();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.fail('No reply from TV');
}

async function sharedTV(t) {
  const root = fs.mkdtempSync(join(tmpdir(), 'tv-controller-'));
  const dir = join(root, '.local', 'share', 'Crux Garden Home', 'Home-v1');
  fs.mkdirSync(dir, { recursive: true });
  const gardens = [];
  const status = [],
    remote = [];
  let onPlayback;
  const tv = await startHome(runtime, dir, {
    device: true,
    tvHome: root,
    loopbackPairing: true,
    offerDisplay: (p) => remote.push(p),
    offerLink: (p) => {
      status.push(p);
      if (p.state === 'media' && p.audio) onPlayback?.();
    },
    offerGardens: (p) => gardens.push(p),
  });
  t.after(async () => {
    await tv.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  return {
    gardens,
    status,
    remote,
    tv,
    // Only start after consent and comparison. Pace the synthetic microphone
    // from the TV's 50 ms playback frames. A separate Node clock can queue
    // stale packets when the browser stalls. Never send received bytes back.
    startMicrophone(input) {
      assert.equal(onPlayback, undefined);
      const sample = Buffer.alloc(2400, 32).toString('base64');
      onPlayback = () => input('voice', sample);
      return () => { onPlayback = undefined; };
    },
    async enter(address, action = 'start') {
      const id = nonce();
      tv.visitLink({ id, action, address });
      const setup = await next(() => status.shift());
      assert.equal(setup.state, 'compare');
      assert.equal(setup.id, id);
      assert.ok(/^[0-9]{8}$/.test(setup.code));
      assert.equal(remote.length, 0);
      return setup;
    },
    async rejected(id) {
      assert.deepEqual(await next(() => status.shift()), { id, state: 'failed' });
      assert.equal(remote.length, 0);
    },
    async resumed(expected = 'returning') {
      const id = nonce();
      tv.visitLink({ id, action: 'resume' });
      assert.deepEqual(await next(() => status.shift()), { id, state: expected });
      assert.deepEqual(remote, []);
      return id;
    },
    async remembered(id) {
      assert.deepEqual(await next(() => status.shift()), { id, state: 'remembered' });
    },
    async closed() {
      assert.equal((await next(() => remote.shift())).stage, 'closed');
      // A final frame may already have crossed the socket when the
      // owner disconnects. No frame may follow the idle notification.
      await next(() => {
        const message = status.shift();
        if (!message || message.state === 'media') return false;
        assert.equal(message.state, 'idle');
        return true;
      });
    },
    async offer(stage) {
      const packet = await next(() => remote.shift());
      assert.deepEqual(Object.keys(packet).sort(), ['key', 'offer', 'stage']);
      assert.equal(packet.stage, stage);
      assert.equal((await next(() => status.shift())).state, 'ready');
      const act = async (action) => {
        tv.visitDisplay({ key: packet.key, action });
        const reply = await next(() => remote.shift());
        assert.equal(reply.key, packet.key);
        return reply.stage;
      };
      act.stage = packet.stage;
      return act;
    },
  };
}

async function fixture(t, action = 'start') {
  const dir = fs.mkdtempSync(join(tmpdir(), 'tv-private-'));
  const personal = await startHome(runtime, dir, {
    loopbackPairing: true,
    offerDisplay: () => assert.fail('Grant escaped to another screen'),
  });
  t.after(async () => {
    await personal.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  assert.equal(personal.visitLink, undefined);
  assert.equal(personal.tvGardens, undefined);
  const url = new URL(personal.url);
  const screen = await sharedTV(t);
  const id = nonce();
  const send = async (action, extra = {}, expected = 200) => {
    const response = await fetch(url.origin + '/api/visit-contacts', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + url.hash.slice(1),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ op: 'tvLink', id, action, ...extra }),
    });
    assert.equal(response.status, expected, action);
    if (expected === 200) return response.json();
  };
  await send('start', { host: 'example.invalid' }, 400);
  const { address, remainingMs } = await send('start', { host });
  assert.ok(remainingMs > 110000 && remainingMs <= 120000);
  assert.ok(address.startsWith(host + ':'));
  const setup = await screen.enter(address, action);
  const comparison = await next(async () => {
    const reply = await send('sync');
    return reply.state === 'compare' && reply;
  });
  assert.deepEqual(comparison, action === 'pair' ?
    { state: 'compare', remember: true } : { state: 'compare' });
  await send('sync', { id: nonce() }, 410);
  await send('start', { op: 'tvRequest' }, 403);
  await send('start', { op: 'callRequest' }, 409);
  return { ...screen, send, setup, address };
}

if (require.main === module) {
  test('a TV can ask to review one saved group without gaining call access', async (t) => {
    const { send, setup, offer, closed } = await fixture(t);
    const visit = { op: 'tvGroupVisit' };
    await send('start', visit, 403);
    await send('approve', { code: setup.code });
    await send('start', { ...visit, group: 'private' }, 400);
    assert.deepEqual(await send('start', visit), { state: 'ready' });
    const act = await offer('groupReady');
    await send('keep', visit, 409);
    assert.equal(await act('poll'), 'groupReady');
    assert.equal(await act('ring'), 'groupAsked');
    assert.deepEqual(await send('sync', visit), { state: 'asked' });
    assert.equal(await act('poll'), 'groupAsked');
    const { nextId: id } = await send('keep', visit);
    await send('sync', visit, 410);
    await send('start', { id, op: 'tvRequest' }, 409);
    await send('start', { id, op: 'tvGroup', video: false, muted: false }, 409);
    await send('incomingBoth', { id, op: 'tvGroupRequest' }, 409);
    await send('start', { id, op: 'tvGroupRequest' });
    assert.equal(await act('poll'), 'waitingGroupCall');
    assert.equal(await act('poll'), 'chooseCall');
    assert.equal(await act('requestAudio'), 'reviewAudio');
    const kept = await send('keepAudio', { id, op: 'tvGroupRequest' });
    assert.equal(await act('poll'), 'waitingGroup');
    await send('stop', { id: kept.nextId });
    await closed();
  });
  test('leaving the group request on TV prevents a later private approval', async (t) => {
    const { send, setup, offer, closed } = await fixture(t);
    await send('approve', { code: setup.code });
    const visit = { op:'tvGroupVisit' };
    await send('start', visit);
    const act = await offer('groupReady');
    assert.equal(await act('ring'), 'groupAsked');
    assert.equal(await act('leave'), 'closed');
    await next(async () => {
      try { await send('sync', visit, 410); return true; } catch { return false; }
    });
    await send('keep', visit, 410);
  });
  const listTVs = (send) => send('hosts', { id: undefined });
  async function recent(t) {
    const screen = await fixture(t, 'pair');
    const { send, setup, remembered, offer, closed } = screen;
    assert.deepEqual(await listTVs(send), { hosts: [host] });
    await send('approve', { code: setup.code, remember: true });
    await remembered(setup.id);
    const control = { op: 'tvGroup', video: true, muted: false };
    await send('start', control);
    await offer('groupLiveVideo');
    await send('stop', control);
    await closed();
    assert.deepEqual(await listTVs(send), { hosts: [host], saved: true });
    return screen;
  }
  test('recent TV returns once, with a fresh owner choice and no device or playback grants', async (t) => {
    const { send, resumed, offer, closed, remote } = await recent(t);
    const id = nonce();
    const { remainingMs, ...reply } = await send('resume', { id });
    assert.deepEqual(reply, { state: 'waiting' });
    assert.ok(remainingMs > 110000 && remainingMs <= 120000);
    assert.deepEqual(await send('sync', { id }), { state: 'waiting' });
    await resumed();
    assert.deepEqual(await send('sync', { id }), { state: 'returning' });
    await send('sync', {}, 410);
    const control = { id, op: 'tvGroup', video: false, muted: true };
    await send('start', control, 403);
    assert.deepEqual(remote, []);
    assert.deepEqual(await send('approve', { id }), { state: 'approved' });
    await send('start', control);
    await offer('groupMuted');
    for (const action of ['start', 'allowCamera', 'allowMic'])
      await send(action, { id, op: 'tvGroupPlayback' }, 403);
    await send('stop', control);
    await closed();
    assert.deepEqual(await listTVs(send), { hosts: [host] });
    await send('resume', { id: nonce() }, 410);
    await resumed('failed');
  });
  test('recent TV needs opt-in on both screens', async (t) => {
    const once = await fixture(t);
    await once.send('approve', { code: once.setup.code, remember: true }, 403);
    assert.deepEqual(await listTVs(once.send), { hosts: [host] });
    const ask = await fixture(t, 'pair');
    await ask.send('approve', { code: ask.setup.code });
    const control = { op: 'tvGroup', video: false, muted: false };
    await ask.send('start', control);
    await ask.offer('groupLive');
    await ask.send('stop', control);
    await ask.closed();
    assert.deepEqual(await listTVs(ask.send), { hosts: [host] });
    await ask.resumed('failed');
  });
  test('a recent TV reports only the time left on the single-use shortcut', async (t) => {
    const { send, remote } = await recent(t);
    const id = nonce();
    let now = Date.now() + 30 * 60000 - 5000;
    t.mock.method(Date, 'now', () => now);
    const { remainingMs } = await send('resume', { id });
    assert.ok(remainingMs > 0 && remainingMs <= 5000);
    now += 5001;
    await send('sync', { id }, 410);
    await send('approve', { id }, 410);
    assert.deepEqual(remote, []);
  });
  test('recent TV expires across sleep and neither service reopens it', async (t) => {
    const { send, resumed } = await recent(t);
    const later = Date.now() + 30 * 60000 + 1;
    t.mock.method(Date, 'now', () => later);
    assert.deepEqual(await listTVs(send), { hosts: [host] });
    await send('resume', { id: nonce() }, 410);
    await resumed('failed');
  });
  for (const choice of ['forget', 'expire', 'replay'])
    test('recent TV loses pending approval on ' + choice, async (t) => {
      const { send, resumed, remote, status, setup } = await recent(t);
      const id = nonce();
      await send('resume', { id });
      await resumed();
      assert.deepEqual(await send('sync', { id }), { state: 'returning' });
      if (choice === 'forget') await send('forget', { id: undefined });
      if (choice === 'expire') {
        const later = Date.now() + 30 * 60000 + 1;
        t.mock.method(Date, 'now', () => later);
      }
      if (choice === 'replay') await send('approve', { id, code: setup.code }, 403);
      await send('approve', { id }, 410);
      assert.equal((await next(() => status.shift())).state, 'failed');
      assert.deepEqual(remote, []);
      await send('resume', { id: nonce() }, 410);
    });
  test('recent TV can be forgotten on either screen', async (t) => {
    const owner = await recent(t);
    assert.deepEqual(await owner.send('forget', { id: undefined }), { state: 'forgotten' });
    assert.deepEqual(await listTVs(owner.send), { hosts: [host] });
    await owner.send('resume', { id: nonce() }, 410);
    const other = await recent(t);
    other.tv.visitLink({ id: nonce(), action: 'forget' });
    await other.send('resume', { id: nonce() });
    await other.resumed('failed');
  });
  test('recent TV refuses a different computer occupying the same address', async (t) => {
    const { address, resumed, remote } = await recent(t);
    const { key, cert } = await bundled(t, 'devices').identity(host);
    const server = require('node:tls').createServer({
      key, cert, minVersion: 'TLSv1.3',
      ALPNProtocols: ['crux-visit-remember-1', 'crux-visit-control-1'],
    }, (socket) => {
      socket.on('error', () => {});
      socket.write('groupLiveVideo\n');
    });
    server.listen(+address.split(':')[1], host);
    await require('node:events').once(server, 'listening');
    t.after(() => server.close());
    await resumed('failed');
    assert.deepEqual(remote, []);
    await resumed('failed');
  });
  test('recent TV listener rejects a different household and burns the attempt', async (t) => {
    const { send, address, remote } = await recent(t);
    const stranger = await sharedTV(t);
    const id = nonce();
    await send('resume', { id });
    stranger.tv.visitLink({ id: nonce(), action: 'pair', address });
    await next(() => stranger.status.find(packet => packet.state === 'failed'));
    await send('sync', { id }, 410);
    await send('resume', { id: nonce() }, 410);
    assert.deepEqual(remote, []);
    assert.deepEqual(stranger.remote, []);
  });
  test('the private Home rejects group hang-up even without the Qt checks', () => {
    const { callDisplay } = require('../../apps/home-desktop/garden-view/visit-call-display.cjs');
    const packets = [];
    const request = { op: 'groupDisplay', id: nonce(), muted: false, video: true };
    const owner = callDisplay((data) => packets.push(data), () => false, 8000);
    assert.equal(owner.owner({ ...request, action: 'start' })[0], 200);
    const { key } = packets.shift();
    assert.deepEqual(owner.control(key, 'end'), { key, stage: 'closed' });
    assert.equal(owner.owner({ ...request, action: 'sync' })[0], 410);
    assert.equal(owner.control(key, 'poll'), undefined);
  });

  test('a stale camera update cannot restore a group TV video grant', async (t) => {
    const { send, act, control, closed } = await groupTV(t, true);
    assert.equal(await act('audio'), 'groupSwitching');
    await send('sync', { ...control, video: false });
    assert.equal(await act('poll'), 'groupLive');
    await send('sync', control, 409);
    await closed();
    await send('sync', control, 410);
  });

  async function groupTV(t, video, muted = false) {
    const screen = await fixture(t);
    const control = { op: 'tvGroup', video, muted };
    await screen.send('start', control, 403);
    await screen.send('approve', { code: screen.setup.code });
    assert.deepEqual(await screen.send('start', control), { state: 'linked' });
    const stage =
      (muted ? 'groupMuted' : 'groupLive') + (video ? 'Video' : '');
    const act = await screen.offer(stage);
    // A local Back or rejected input may close the TV end of the socket
    // before the private Home sees the disconnect.
    const released = () =>
      next(async () => {
        try {
          await screen.send('sync', control, 410);
          return true;
        } catch (error) {
          if (error.actual !== 200) throw error;
          return false;
        }
      });
    return { ...screen, control, act, released };
  }

  for (const video of [false, true])
    test('group TV waits for owner updates, video=' + video, async (t) => {
      const { act, send, control, closed } = await groupTV(t, video);
      const suffix = video ? 'Video' : '';
      assert.equal(await act('mute'), 'groupMuting' + suffix);
      assert.deepEqual(await send('sync', control), { state: 'mute' });
      assert.equal(await act('poll'), 'groupMuting' + suffix);
      control.muted = true;
      assert.deepEqual(await send('sync', control), { state: 'linked' });
      assert.equal(await act('poll'), 'groupMuted' + suffix);
      if (video) {
        assert.equal(await act('audio'), 'groupSwitching');
        assert.deepEqual(await send('sync', control), { state: 'audio' });
        assert.equal(await act('poll'), 'groupSwitching');
        control.video = false;
        assert.deepEqual(await send('sync', control), { state: 'linked' });
        assert.equal(await act('poll'), 'groupMuted');
      }
      await send('sync', { ...control, video: true }, 409);
      await closed();
      await send('sync', control, 410);
    });

  test('group TV requires a separate grant with exact state fields', async (t) => {
    const { setup, send, offer, closed } = await fixture(t);
    const group = { op: 'tvGroup', video: true, muted: false };
    await send('approve', { code: setup.code });
    for (const invalid of [
      { op: group.op, muted: false },
      { ...group, video: 1 },
      { ...group, muted: 'false' },
      { ...group, name: 'Private' },
    ])
      await send('start', invalid, 400);
    const personal = { ...group, op: 'tvControl' };
    await send('start', personal);
    const act = await offer('liveVideo');
    await send('start', group, 409);
    await send('sync', group, 410);
    await send('stop', group, 410);
    assert.equal(await act('poll'), 'liveVideo');
    await send('stop', personal);
    await closed();
  });

  async function groupPlayback({ setup, tv, send, control }) {
    const media = { op: 'tvGroupPlayback' };
    await send('start', media, 403);
    tv.visitLink({ id: setup.id, action: 'watch' });
    await next(async () => (await send('sync', control)).watch);
    assert.deepEqual(await send('sync', control), { state: 'linked', watch: true });
    await send('audio', { ...media, data: 'AAA=' }, 403);
    await send('start', { op: 'tvPlayback' }, 403);
    assert.deepEqual(await send('start', media), { state: 'ready' });
    return media;
  }

  test('group TV cannot take personal controls or playback', async (t) => {
    const screen = await groupTV(t, true, true);
    const { send, act, control, closed } = screen;
    const personal = { ...control, op: 'tvControl' };
    await send('start', control, 409);
    await send('start', personal, 409);
    await send('sync', personal, 410);
    await send('stop', personal, 410);
    const media = await groupPlayback(screen);
    assert.equal(await act('poll'), 'groupMutedVideo');
    for (const action of ['start', 'allowMic', 'allowCamera'])
      await send(action, { op: 'tvPlayback' }, 403);
    await send('audio', { op: 'tvPlayback', data: 'AAA=' }, 403);
    for (const action of ['allowMic', 'allowCamera'])
      await send(action, media, 403);
    await send('stop', control);
    await closed();
  });

  for (const video of [false, true]) {
    const camera = video ? 'switched off' : 'off from the start';
    test('group TV playback with local camera ' + camera, async (t) => {
      const screen = await groupTV(t, video);
      const { status, setup, send, act, control, closed } = screen;
      const media = await groupPlayback(screen);
      await send('start', media, 409);
      if (video) {
        assert.equal(await act('audio'), 'groupSwitching');
        assert.equal((await send('sync', control)).state, 'audio');
        control.video = false;
        assert.deepEqual(await send('sync', control), {
          state: 'linked',
          watch: true,
        });
        assert.equal(await act('poll'), 'groupLive');
      }
      for (const [action, data] of [
        ['audio', 'AAA='],
        ['video', '/9j/2Q=='],
        ['clear'],
      ]) {
        assert.deepEqual(await send(action, { ...media, data }), {
          state: 'sent',
        });
        const packet = await next(() => status.shift());
        assert.ok(Number.isSafeInteger(packet.received));
        assert.deepEqual(packet, {
          id: setup.id,
          state: 'media',
          received: packet.received,
          [action]: data ?? true,
        });
      }
      await send('stop', control);
      await closed();
      await send('audio', { ...media, data: 'AAA=' }, 410);
    });
  }

  const speech = Buffer.alloc(2400, 49).toString('base64');
  const picture = '/9j/2Q==';

  async function requestGroupCamera({ send, control, tv, setup }, media) {
    await send('allowCamera', media, 403);
    tv.visitLink({ id: setup.id, action: 'requestCamera' });
    await next(async () => (await send('sync', control)).requestCamera);
  }

  async function approveGroupCamera(screen, media) {
    const { setup, send, status } = screen;
    await requestGroupCamera(screen, media);
    await send('allowCamera', { op: 'tvPlayback' }, 403);
    await send('allowCamera', { ...media, id: nonce() }, 410);
    const grant = await send('allowCamera', media);
    assert.equal(grant.state, 'compareCamera');
    assert.match(grant.code, /^[0-9]{8}$/);
    assert.deepEqual(await next(() => status.shift()), {
      id: setup.id,
      state: 'compareCamera',
      code: grant.code,
    });
    await send('allowCamera', media, 403);
  }

  test('group TV camera uses a separate grant and stops before the owner acknowledges', async (t) => {
    const screen = await groupTV(t, true);
    const { setup, tv, send, act, control, closed } = screen;
    const media = await groupPlayback(screen);
    await approveGroupCamera(screen, media);
    const play = () => send('audio', { ...media, data: 'AAA=' });
    const camera = () =>
      tv.visitLink({ id: setup.id, action: 'camera', data: picture });
    await send('allowMic', media, 403);
    assert.deepEqual(await play(), { state: 'sent' });
    camera();
    assert.equal(await act('poll'), 'groupLiveVideo');
    assert.deepEqual(await play(), { state: 'sent', cameraFrame: picture });
    assert.deepEqual(await play(), { state: 'sent' });
    camera();
    const switching = act('audio');
    camera();
    assert.equal(await switching, 'groupSwitching');
    assert.deepEqual(await play(), { state: 'sent' });
    assert.equal((await send('sync', control)).state, 'audio');
    await send('allowCamera', media, 403);
    await send('sync', { ...control, video: false });
    assert.equal(await act('poll'), 'groupLive');
    await send('stop', control);
    await closed();
  });

  test('group TV camera off drops queued and in-flight pictures but keeps approved speech', async (t) => {
    const screen = await groupTV(t, true, true);
    const { setup, tv, send, act, control, closed } = screen;
    const media = await requestGroupMic(screen);
    await approveGroupMic(screen, media);
    await approveGroupCamera(screen, media);
    const link = (action, data) => tv.visitLink({ id: setup.id, action, data });
    link('camera', picture);
    assert.equal(await act('poll'), 'groupMutedVideo');
    control.video = false;
    await send('sync', control);
    // The TV has yet to see the camera-off update.
    link('camera', picture);
    const update = act('poll');
    link('camera', picture);
    assert.equal(await update, 'groupMuted');
    await send('allowCamera', media, 403);
    link('voice', speech);
    assert.equal(await act('poll'), 'groupMuted');
    assert.deepEqual(await send('audio', { ...media, data: 'AAA=' }), {
      state: 'sent',
      voice: [speech],
    });
    await send('stop', control);
    await closed();
  });

  test('turning the camera off cancels a pending group TV request', async (t) => {
    const screen = await groupTV(t, true);
    const { send, act, control, closed } = screen;
    const media = await groupPlayback(screen);
    await requestGroupCamera(screen, media);
    control.video = false;
    assert.deepEqual(await send('sync', control), { state: 'linked', watch: true });
    await send('allowCamera', media, 403);
    assert.equal(await act('poll'), 'groupLive');
    await send('stop', control);
    await closed();
  });

  test('audio-only group TV playback cannot enable a camera', async (t) => {
    const screen = await groupTV(t, false);
    const media = await groupPlayback(screen);
    await screen.send('allowCamera', media, 403);
    screen.tv.visitLink({ id: screen.setup.id, action: 'requestCamera' });
    await screen.closed();
  });

  async function requestGroupMic(screen) {
    const media = await groupPlayback(screen);
    const { setup, tv, send, control } = screen;
    await send('allowMic', media, 403);
    tv.visitLink({ id: setup.id, action: 'requestMic' });
    await next(async () => (await send('sync', control)).requestMic);
    return media;
  }

  async function approveGroupMic({ setup, send, status }, media) {
    const grant = await send('allowMic', media);
    assert.equal(grant.state, 'compareMic');
    assert.match(grant.code, /^[0-9]{8}$/);
    assert.deepEqual(await next(() => status.shift()), {
      id: setup.id,
      state: 'compareMic',
      code: grant.code,
    });
  }

  test('group TV microphone requires approval and a muted computer', async (t) => {
    const screen = await groupTV(t, true);
    const { setup, send, control, tv, act, closed } = screen;
    const media = await requestGroupMic(screen);
    await send('allowMic', media, 403);
    control.muted = true;
    assert.deepEqual(await send('sync', control), {
      state: 'linked',
      watch: true,
      requestMic: true,
    });
    await send('allowMic', { op: 'tvPlayback' }, 403);
    await send('allowMic', { ...media, id: nonce() }, 410);
    await approveGroupMic(screen, media);
    assert.equal(await act('poll'), 'groupMutedVideo');
    assert.equal((await send('sync', control)).requestMic, undefined);
    await send('allowMic', media, 403);
    await send('allowCamera', media, 403);
    const play = () => send('audio', { ...media, data: 'AAA=' });
    assert.deepEqual(await play(), { state: 'sent' });
    tv.visitLink({ id: setup.id, action: 'voice', data: speech });
    assert.deepEqual(await next(async () => (await play()).voice), [speech]);
    assert.deepEqual(await play(), { state: 'sent' });
    await send('sync', { ...control, muted: false }, 409);
    await closed();
    await send('audio', { ...media, data: 'AAA=' }, 410);
  });

  test('group TV cannot send speech before seeing the computer mute', async (t) => {
    const screen = await groupTV(t, false);
    const { setup, tv, send, control, closed } = screen;
    const media = await requestGroupMic(screen);
    await send('sync', { ...control, muted: true });
    await approveGroupMic(screen, media);
    tv.visitLink({ id: setup.id, action: 'voice', data: speech });
    await closed();
  });

  for (const camera of [false, true])
    for (const approved of [false, true]) {
      const device = camera ? 'Camera' : 'Mic';
      test('group TV ' + device + ' expires, approved=' + approved, async (t) => {
        const screen = await groupTV(t, camera, true);
        const { setup, tv, send, control, act, closed } = screen;
        const media = camera
          ? await groupPlayback(screen)
          : await requestGroupMic(screen);
        if (camera) {
          if (approved) await approveGroupCamera(screen, media);
          else await requestGroupCamera(screen, media);
        } else if (approved) await approveGroupMic(screen, media);
        // Keep the controls alive beyond the device's own deadline.
        let now = Date.now();
        t.mock.method(Date, 'now', () => now);
        for (let i = 0; i < 10; i++) {
          now += 5000;
          assert.equal(
            await act('poll'),
            camera ? 'groupMutedVideo' : 'groupMuted',
          );
          await send('sync', control);
        }
        assert.equal((await send('sync', control))['request' + device], undefined);
        await send('allow' + device, media, 403);
        tv.visitLink({
          id: setup.id,
          action: camera ? 'camera' : 'voice',
          data: camera ? picture : speech,
        });
        await closed();
      });
    }

  for (const action of [
    'end',
    'requestVideo',
    'requestMic',
    'requestCamera',
    'voice',
    'camera',
  ])
    test('group TV disconnects on an unauthorized ' + action, async (t) => {
      const screen = await groupTV(t, true);
      const { setup, tv, act, closed, released } = screen;
      if (['requestMic', 'requestCamera', 'voice', 'camera'].includes(action)) {
        if (action === 'requestMic' || action === 'requestCamera') {
          tv.visitLink({ id: setup.id, action: 'watch' });
          await next(async () => (await screen.send('sync', screen.control)).watch);
        }
        if (action === 'voice') await requestGroupMic(screen);
        if (action === 'camera')
          await requestGroupCamera(screen, await groupPlayback(screen));
        tv.visitLink({
          id: setup.id,
          action,
          data: { voice: speech, camera: picture }[action],
        });
        await closed();
      } else assert.equal(await act(action), 'closed');
      await released();
    });

  test('Back stops group TV playback, microphone and camera', async (t) => {
    const screen = await groupTV(t, true, true);
    const { act, send, control, status, released } = screen;
    const media = await requestGroupMic(screen);
    await approveGroupMic(screen, media);
    await approveGroupCamera(screen, media);
    await send('audio', { ...media, data: 'AAA=' });
    assert.equal((await next(() => status.shift())).audio, 'AAA=');
    assert.equal(await act('leave'), 'closed');
    assert.equal((await next(() => status.shift())).state, 'idle');
    await released();
    await send('allowMic', media, 410);
    await send('allowCamera', media, 410);
    await send('audio', { ...media, data: 'AAA=' }, 410);
    await send('start', control, 410);
  });

  test('revoked group TV commands cannot reach a replacement grant', async (t) => {
    const screen = await groupTV(t, false);
    const { send, tv, control, remote, status, enter, offer, closed } = screen;
    const media = await groupPlayback(screen);
    await send('stop', control);
    const retired = await next(() => remote.shift());
    assert.equal(retired.stage, 'closed');
    assert.equal((await next(() => status.shift())).state, 'idle');
    const id = nonce();
    const { address } = await send('start', { host, id });
    const setup = await enter(address);
    await next(async () => (await send('sync', { id })).state === 'compare');
    await send('approve', { id, code: setup.code });
    const fresh = { ...control, id };
    await send('start', fresh);
    const act = await offer('groupLive');
    await send('sync', control, 410);
    await send('stop', control, 410);
    await send('audio', { ...media, data: 'AAA=' }, 410);
    tv.visitLink({ id: screen.setup.id, action: 'watch' });
    tv.visitDisplay({ key: retired.key, action: 'mute' });
    assert.equal(await act('poll'), 'groupLive');
    assert.deepEqual(await send('sync', fresh), { state: 'linked' });
    await send('start', { ...media, id }, 403);
    await send('stop', fresh);
    await closed();
  });

  test('group TV expires with an unacknowledged mute', async (t) => {
    const { send, act, control, closed } = await groupTV(t, false);
    assert.equal(await act('mute'), 'groupMuting');
    const ahead = Date.now() + 9000;
    t.mock.method(Date, 'now', () => ahead);
    await send('sync', control, 410);
    await closed();
  });

  function bundled(t, name) {
    // Match build.mjs resolution for node-forge without changing NODE_PATH.
    const dir = fs.mkdtempSync(join(tmpdir(), 'visit-screen-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const outfile = join(dir, 'display.cjs');
    require('esbuild').buildSync({
      platform: 'node',
      bundle: true,
      outfile,
      nodePaths: [join(__dirname, 'node_modules')],
      entryPoints: [
        require.resolve('../../apps/home-desktop/garden-view/' + name + '.cjs'),
      ],
    });
    return require(outfile);
  }

  // Drive the signed request lifecycle directly to test both clocks and
  // intentionally stale owners. The browser test exercises the real receipt.
  async function ringTV(t, incoming = false, keep = true) {
    const { visitDisplays } = bundled(t, 'visit-display');
    const personal = visitDisplays(
      () => assert.fail('Unexpected private display'),
      true,
    );
    t.after(() => personal.close());
    const tv = await sharedTV(t);
    const id = nonce(),
      waitId = nonce();
    const owner = (action, extra = {}) =>
      personal.screen({ op: 'tvLink', id, action, ...extra });
    const [status, { address }] = await owner('start', { host });
    assert.equal(status, 200);
    const setup = await tv.enter(address);
    await next(async () => (await owner('sync'))[1].state === 'compare');
    assert.equal(owner('approve', { code: setup.code })[0], 200);
    const controller = new AbortController();
    const wait = personal.begin(
      waitId,
      Date.now() + 60000,
      incoming ? undefined : controller,
    );
    t.after(() => wait.close());
    const connect = { op: 'tvVisit', id, waitId };
    for (const bad of [false, 'true', 1, null])
      assert.equal(personal.owner({ ...connect, keep: bad })[0], 400);
    assert.equal(
      personal.owner({ ...connect, ...(keep && { keep: true }) })[0],
      200,
    );
    const remote = await tv.offer(incoming ? 'waiting' : 'prepared');
    assert.equal(wait.retain(), undefined);
    if (incoming) {
      wait.ready(Date.now() + 30000);
      assert.equal(await remote('poll'), 'request');
      assert.equal(wait.keeping(), false);
      assert.equal(await remote('ask'), 'review');
    } else {
      const result = wait.waitForRing(controller.signal);
      assert.equal(await remote('ring'), 'asking');
      await result;
    }
    assert.equal(wait.keeping(), keep);
    return { remote, owner, wait, closed: tv.closed };
  }
  test('normal ring closes after receipt without an explicit hold', async (t) => {
    const { wait, closed } = await ringTV(t, false, false);
    assert.equal(wait.retain(), undefined);
    wait.close();
    await closed();
  });
  for (const incoming of [false, true])
    test(
      'only allow a fresh call choice on the retained ' +
        (incoming ? 'receiving' : 'ringing') +
        ' TV',
      async (t) => {
        const { remote, owner, wait, closed } = await ringTV(t, incoming);
        const id = wait.retain();
        assert.match(id, /^[0-9a-f]{32}$/);
        assert.equal(wait.retain(), undefined);
        wait.close();
        assert.equal(owner('stop')[0], 410);
        assert.deepEqual(owner('sync', { id }), [
          200,
          { state: 'waitingCall' },
        ]);
        assert.equal(
          owner('start', {
            id,
            op: 'tvControl',
            video: false,
            muted: false,
          })[0],
          409,
        );
        assert.equal(owner('incomingBoth', { op: 'tvRequest', id })[0], 409);
        assert.equal(owner('start', { op: 'tvPlayback', id })[0], 403);
        if (incoming) assert.equal(await remote('poll'), 'waitingCall');
        const request = { op: 'tvRequest', id };
        assert.equal(owner('start', request)[0], 200);
        if (!incoming) assert.equal(await remote('poll'), 'waitingCall');
        assert.equal(await remote('poll'), 'chooseCall');
        assert.equal(await remote('requestAudio'), 'reviewAudio');
        const [status, ack] = owner('keepAudio', request);
        assert.equal(status, 200);
        assert.equal(owner('stop', { id })[0], 410);
        assert.equal(await remote('poll'), 'waitingControls');
        assert.equal(
          owner('start', {
            id: ack.nextId,
            op: 'tvControl',
            muted: true,
            video: false,
          })[0],
          200,
        );
        assert.equal(await remote('poll'), 'muted');
        assert.equal(owner('stop', { id: ack.nextId })[0], 200);
        await closed();
      },
    );
  test('a fresh call request is denied after Back from waitingCall', async (t) => {
    const { remote, owner, wait } = await ringTV(t);
    const id = wait.retain();
    wait.close();
    assert.equal(await remote('poll'), 'waitingCall');
    assert.equal(await remote('leave'), 'closed');
    await next(() => owner('sync', { id })[0] === 410);
    assert.equal(owner('start', { id, op: 'tvRequest' })[0], 410);
  });
  test('two minutes is absolute even with both screens checking in', async (t) => {
    const { remote, owner, wait, closed } = await ringTV(t, true);
    const id = wait.retain();
    wait.close();
    let clock = Date.now();
    t.mock.method(Date, 'now', () => clock);
    for (let i = 0; i < 17; i++) {
      clock += 7000;
      assert.equal(await remote('poll'), 'waitingCall');
      assert.equal(owner('sync', { id })[0], 200);
    }
    clock += 1100;
    assert.equal(owner('start', { id, op: 'tvRequest' })[0], 410);
    await closed();
  });
  async function hold(t, video = false, group = false) {
    const screen = await fixture(t);
    const { send, setup, offer } = screen;
    const request = { op: group ? 'tvGroupRequest' : 'tvRequest' };
    const mode = video ? 'Video' : 'Audio';
    await send('approve', { code: setup.code });
    await send(video ? 'start' : 'incomingBoth', request);
    const act = await offer(video ? 'chooseCall' : 'incomingBoth');
    await send('keep' + mode, request, 409);
    assert.equal(await act('request' + mode), 'review' + mode);
    await send('keep' + mode, { op: group ? 'tvRequest' : 'tvGroupRequest' }, 409);
    await send(video ? 'keepAudio' : 'keepVideo', request, 409);
    await send('keep' + mode, { ...request, extra: true }, 400);
    const { state, nextId: id } = await send('keep' + mode, request);
    assert.equal(state, 'confirmed');
    assert.match(id, /^[a-f0-9]{32}$/);
    await send('keep' + mode, request, 410);
    await send('stop', {}, 410);
    await send('start', { ...request, id }, 409);
    await send('start', { op: 'tvPlayback', id }, 403);
    return {
      ...screen,
      act,
      id,
      control: { op: 'tvControl', id, muted: false, video },
    };
  }
  for (const video of [false, true]) {
    test('group TV request waits for matching controls, video=' + video, async (t) => {
      const { act, send, id, control, closed } = await hold(t, video, true);
      const group = { ...control, op: 'tvGroup' };
      assert.deepEqual(await send('sync', { id }), { state: 'waitingGroup' });
      await send('start', control, 409);
      if (!video) await send('start', { ...group, video: true }, 409);
      await send('start', group);
      assert.equal(await act('poll'), 'waitingGroup');
      assert.equal(await act('poll'), video ? 'groupLiveVideo' : 'groupLive');
      await send('start', { op: 'tvGroupPlayback', id }, 403);
      assert.equal(await act('mute'), video ? 'groupMutingVideo' : 'groupMuting');
      assert.equal((await send('sync', group)).state, 'mute');
      await send('stop', { id });
      await closed();
    });
  }
  test('keeping the same TV requires fresh controls, never upgrades an audio answer', async (t) => {
    const { act, send, id, setup, tv, control, closed } = await hold(t);
    assert.equal(await act('poll'), 'waitingControls');
    assert.deepEqual(await send('sync', { id }), { state: 'waitingControls' });
    tv.visitLink({ id: setup.id, action: 'watch' });
    assert.equal(await act('poll'), 'waitingControls');
    await send('start', { ...control, op: 'tvGroup' }, 409);
    await send('start', { ...control, video: true }, 409);
    assert.deepEqual(await send('start', control), { state: 'linked' });
    assert.equal(await act('poll'), 'live');
    assert.deepEqual(await send('sync', control), { state: 'linked' });
    await send('start', { op: 'tvPlayback', id }, 403);
    assert.equal(await act('mute'), 'muting');
    assert.equal((await send('sync', control)).state, 'mute');
    await send('stop', { id });
    await closed();
  });
  test('even immediate controls approval shows the waiting state before video, playback stays off', async (t) => {
    const { act, send, id, setup, tv, control, closed } = await hold(t, true);
    await send('start', { ...control, muted: true });
    assert.equal(await act('poll'), 'waitingControls');
    assert.equal(await act('poll'), 'mutedVideo');
    await send('start', { op: 'tvPlayback', id }, 403);
    tv.visitLink({ id: setup.id, action: 'watch' });
    await next(async () => (await send('sync', control)).watch);
    await send('start', { op: 'tvPlayback', id });
    await send('allowCamera', { op: 'tvPlayback', id }, 403);
    await send('stop', { id });
    await closed();
  });
  test('disconnecting a waiting TV cannot affect another call on the same screen', async (t) => {
    const { act, send, id, control, enter, offer, closed } = await hold(
      t,
      true,
    );
    assert.equal(await act('poll'), 'waitingControls');
    await send('stop', { id });
    await closed();
    const fresh = nonce();
    const { address } = await send('start', { id: fresh, host });
    const setup = await enter(address);
    await next(
      async () => (await send('sync', { id: fresh })).state === 'compare',
    );
    await send('approve', { id: fresh, code: setup.code });
    await send('start', control, 410);
    await send('stop', { id }, 410);
    await send('start', { ...control, id: fresh, video: false });
    const current = await offer('live');
    await send('sync', control, 410);
    assert.equal(await current('poll'), 'live');
    await send('stop', { id: fresh });
    await closed();
  });
  test('a TV cannot issue call commands while waiting for permission', async (t) => {
    const { act, send, control } = await hold(t, true);
    assert.equal(await act('poll'), 'waitingControls');
    assert.equal(await act('end'), 'closed');
    await send('start', control, 410);
  });
  test('Back cancels the waiting TV and blocks late controls', async (t) => {
    const { act, send, control } = await hold(t);
    assert.equal(await act('poll'), 'waitingControls');
    assert.equal(await act('leave'), 'closed');
    await next(async () => {
      try {
        await send('sync', { id: control.id }, 410);
        return true;
      } catch {
        return false;
      }
    });
    await send('start', control, 410);
  });
  for (const lost of ['owner', 'screen', 'neither'])
    test(
      'waiting TV expires when absent or after one minute, missing ' + lost,
      async (t) => {
        const { act, send, id, control, closed } = await hold(t);
        let now = Date.now();
        t.mock.method(Date, 'now', () => now);
        for (let i = 0; i < (lost === 'neither' ? 8 : 1); ++i) {
          now += 7000;
          if (lost !== 'owner') await send('sync', { id });
          if (lost !== 'screen')
            assert.equal(await act('poll'), 'waitingControls');
        }
        now += 5000;
        await send('start', control, 410);
        await closed();
      },
    );
  test('camera approval is separate, video only and forwards just the latest fresh picture', async (t) => {
    const { setup, send, tv, offer, status, closed } = await fixture(t);
    const media = { op: 'tvPlayback' };
    const control = { op: 'tvControl', video: true, muted: true };
    const link = (action, data) => tv.visitLink({ id: setup.id, action, data });
    await send('approve', { code: setup.code });
    await send('start', control);
    const act = await offer('mutedVideo');
    await send('allowCamera', media, 403);
    link('watch');
    await next(async () => (await send('sync', control)).watch);
    await send('start', media);
    const play = () =>
      send('audio', { ...media, data: Buffer.alloc(2400).toString('base64') });
    await send('allowCamera', media, 403);
    link('requestCamera');
    await next(async () => (await send('sync', control)).requestCamera);
    await send('allowCamera', { op: 'tvGroupPlayback' }, 403);
    await send('allowMic', media, 403);
    await send('allowCamera', { ...media, id: nonce() }, 410);
    await send('allowCamera', { ...media, data: '' }, 403);
    const grant = await send('allowCamera', media);
    assert.match(grant.code, /^[0-9]{8}$/);
    assert.deepEqual(await next(() => status.shift()), {
      id: setup.id,
      state: 'compareCamera',
      code: grant.code,
    });
    await send('allowCamera', media, 403);
    assert.equal((await play()).cameraFrame, undefined);
    const jpeg = (size) =>
      Buffer.concat([
        Buffer.from([255, 216]),
        Buffer.alloc(size),
        Buffer.from([255, 217]),
      ]).toString('base64');
    link('camera', jpeg(12));
    link('camera', jpeg(49148));
    assert.equal(await act('poll'), 'mutedVideo');
    assert.equal((await play()).cameraFrame, jpeg(49148));
    assert.equal((await play()).cameraFrame, undefined);
    link('camera', jpeg(40));
    await new Promise((resolve) => setTimeout(resolve, 350));
    assert.equal((await play()).cameraFrame, undefined);
    link('camera', jpeg(24));
    assert.equal(await act('audio'), 'switching');
    assert.equal((await play()).cameraFrame, undefined);
    assert.equal((await send('sync', control)).state, 'audio');
    await send('sync', { ...control, video: false });
    await send('allowCamera', media, 403);
    link('camera', jpeg(40));
    await closed();
  });
  for (const video of [true, false])
    test(
      'no camera frames under a mic-only grant, video=' + video,
      async (t) => {
        const { setup, send, tv, offer, status, closed } = await fixture(t);
        const control = { op: 'tvControl', video, muted: false };
        const media = { op: 'tvPlayback' };
        const link = (action, data) =>
          tv.visitLink({ id: setup.id, action, data });
        await send('approve', { code: setup.code });
        await send('start', control);
        await offer(video ? 'liveVideo' : 'live');
        link('watch');
        await next(async () => (await send('sync', control)).watch);
        await send('start', media);
        link('requestMic');
        await next(async () => (await send('sync', control)).requestMic);
        await send('allowMic', media);
        assert.equal((await next(() => status.shift())).state, 'compareMic');
        await send('allowCamera', media, 403);
        if (video) link('camera', '/9j/2Q==');
        else link('requestCamera');
        await closed();
      },
    );
  test('TV microphone needs playback, a fresh request and explicit owner approval', async (t) => {
    const { setup, send, tv, offer, status, closed } = await fixture(t);
    const media = { op: 'tvPlayback' };
    const control = { op: 'tvControl', video: false, muted: true };
    const link = (action, data) => tv.visitLink({ id: setup.id, action, data });
    await send('approve', { code: setup.code });
    await send('start', control);
    await offer('muted');
    await send('allowMic', media, 403);
    link('watch');
    await next(async () => (await send('sync', control)).watch);
    await send('start', media);
    const sample = Buffer.alloc(2400, 49).toString('base64');
    const play = () => send('audio', { ...media, data: sample });
    await play();
    assert.equal((await next(() => status.shift())).state, 'media');
    await send('allowMic', media, 403);
    link('requestMic');
    await next(async () => (await send('sync', control)).requestMic);
    await send('allowMic', { op: 'tvGroupPlayback' }, 403);
    await send('allowMic', { ...media, id: nonce() }, 410);
    await send('allowMic', { ...media, data: 'unexpected' }, 403);
    const grant = await send('allowMic', media);
    assert.match(grant.code, /^[0-9]{8}$/);
    assert.deepEqual(await next(() => status.shift()), {
      id: setup.id,
      state: 'compareMic',
      code: grant.code,
    });
    await send('allowMic', media, 403);
    assert.equal((await play()).voice, undefined);
    link('voice', sample);
    const frames = await next(async () => (await play()).voice);
    assert.deepEqual(frames, [sample]);
    assert.equal((await play()).voice, undefined);
    link('voice', sample);
    await new Promise((resolve) => setTimeout(resolve, 250));
    assert.equal((await play()).voice, undefined);
    link('voice', 'AAAA');
    await closed();
    await send('allowMic', media, 410);
  });
  test('an unapproved microphone packet retires the TV connection', async (t) => {
    const { setup, send, tv, offer, closed } = await fixture(t);
    await send('approve', { code: setup.code });
    await send('start', { op: 'tvControl', video: false, muted: true });
    await offer('muted');
    tv.visitLink({
      id: setup.id,
      action: 'voice',
      data: Buffer.alloc(2400).toString('base64'),
    });
    await closed();
  });
  for (const video of [false, true])
    test(
      'playback requires a live call and both screens, video=' + video,
      async (t) => {
        const { setup, send, tv, offer, status, closed } = await fixture(t);
        const media = { op: 'tvPlayback' };
        const control = { op: 'tvControl', video, muted: false };
        await send('approve', { code: setup.code });
        await send('start', media, 403);
        await send('start', control);
        const act = await offer(video ? 'liveVideo' : 'live');
        await send('start', media, 403);
        assert.equal((await send('sync', control)).watch, undefined);
        tv.visitLink({ id: setup.id, action: 'watch' });
        await next(async () => (await send('sync', control)).watch);
        await send('audio', { ...media, data: 'AAA=' }, 403);
        await send('start', { ...media, id: nonce() }, 410);
        await send('start', { op: 'tvGroupPlayback' }, 403);
        await send('start', media);
        await send('audio', { op: 'tvGroupPlayback', data: 'AAA=' }, 403);
        await send('start', media, 409);
        await send('audio', { ...media, data: 'AA==' }, 400);
        await send('audio', { ...media, data: 'AAAA'.repeat(1601) }, 400);
        await send('video', { ...media, data: '////' }, 400);
        await send('audio', { ...media, data: 'AAA=' });
        const packet = await next(() => status.shift());
        assert.ok(Number.isSafeInteger(packet.received));
        assert.deepEqual(packet, {
          id: setup.id,
          state: 'media',
          received: packet.received,
          audio: 'AAA=',
        });
        await send('video', { ...media, data: '/9j/2Q==' }, video ? 200 : 403);
        if (video) {
          assert.equal((await next(() => status.shift())).video, '/9j/2Q==');
          await send('clear', media);
          assert.equal((await next(() => status.shift())).clear, true);
        }
        assert.equal(await act('mute'), video ? 'mutingVideo' : 'muting');
        assert.equal((await send('sync', control)).state, 'mute');
        control.muted = true;
        await send('sync', control);
        if (video) {
          assert.equal(await act('audio'), 'switching');
          assert.equal(
            (await send('video', { ...media, data: '/9j/2Q==' })).state,
            'skipped',
          );
          assert.equal((await next(() => status.shift())).clear, true);
          assert.equal((await send('sync', control)).state, 'audio');
          control.video = false;
          await send('sync', control);
        }
        assert.equal(await act('end'), 'ending');
        assert.equal(
          (await send('audio', { ...media, data: 'AAA=' })).state,
          'skipped',
        );
        assert.equal((await send('sync', control)).state, 'end');
        await send('stop', control);
        await closed();
        await send('audio', { ...media, data: 'AAA=' }, 410);
      },
    );
  test('lost owner during setup expires the connection before a late approval', async (t) => {
    const { setup, send, status } = await fixture(t);
    const ahead = Date.now() + 9000;
    t.mock.method(Date, 'now', () => ahead);
    await send('approve', { code: setup.code }, 410);
    assert.equal((await next(() => status.shift())).state, 'failed');
  });
  test('losing the TV before the owner confirms cancels the choice', async (t) => {
    const { setup, send, tv, offer } = await fixture(t);
    await send('approve', { code: setup.code });
    const op = 'tvRequest';
    await send('incomingBoth', { op });
    const remote = await offer('incomingBoth');
    assert.equal(await remote('requestAudio'), 'reviewAudio');
    assert.equal((await send('sync', { op })).state, 'requestAudio');
    tv.visitLink({ id: setup.id, action: 'cancel' });
    await next(async () => {
      try {
        await send('sync', { op }, 410);
        return true;
      } catch {
        return false;
      }
    });
    await send('confirmAudio', { op }, 410);
  });
  test('idle call controls expire even with a live network socket', async (t) => {
    const { setup, send, offer, closed } = await fixture(t);
    await send('approve', { code: setup.code });
    const control = { op: 'tvControl', video: false, muted: false };
    await send('start', control);
    await offer('live');
    const ahead = Date.now() + 9000;
    t.mock.method(Date, 'now', () => ahead);
    await send('sync', control, 410);
    await closed();
  });
  test('one wrong code closes the listener and grants nothing', async (t) => {
    const { setup, send, status, remote } = await fixture(t);
    const wrong = setup.code === '11111111' ? '00000000' : '11111111';
    await send('approve', { code: wrong }, 403);
    await send('approve', { code: setup.code }, 410);
    assert.equal((await next(() => status.shift())).state, 'failed');
    assert.equal(remote.length, 0);
  });
  test('one audio request, fresh approval and no upgrade to a live controller', async (t) => {
    const { setup, send, status, offer } = await fixture(t);
    await send('approve', { code: setup.code });
    const op = 'tvRequest';
    await send('start', { op });
    const act = await offer('chooseCall');
    assert.equal(await act('requestAudio'), 'reviewAudio');
    assert.equal((await send('sync', { op })).state, 'requestAudio');
    await send('confirmVideo', { op }, 409);
    await send('start', { op: 'tvControl', video: true, muted: false }, 409);
    assert.equal((await send('confirmAudio', { op })).state, 'confirmed');
    assert.equal((await next(() => status.shift())).state, 'idle');
    await send('start', { op }, 410);
  });
  test('TV Back relinquishes an incoming call without declining or answering', async (t) => {
    const { setup, send, offer } = await fixture(t);
    await send('approve', { code: setup.code });
    const op = 'tvRequest';
    await send('incomingAudio', { op });
    const act = await offer('incomingAudio');
    assert.equal(await act('leave'), 'closed');
    await next(async () => {
      try {
        await send('sync', { op }, 410);
        return true;
      } catch {
        return false;
      }
    });
    await send('confirmAudio', { op }, 410);
  });
  test('revoking a live controller retires its actions and comparison digits', async (t) => {
    const { setup, send, offer, tv, remote, status } = await fixture(t);
    await send('approve', { code: setup.code });
    const live = { op: 'tvControl', video: true, muted: false };
    await send('start', live);
    const act = await offer('liveVideo');
    assert.equal(await act('mute'), 'mutingVideo');
    assert.equal((await send('sync', live)).state, 'mute');
    await send('sync', { ...live, muted: true });
    assert.equal(await act('poll'), 'mutedVideo');
    await send('stop', live);
    const retired = await next(() => remote.shift());
    assert.equal(retired.stage, 'closed');
    assert.equal((await next(() => status.shift())).state, 'idle');
    tv.visitDisplay({ key: retired.key, action: 'end' });
    await send('sync', live, 410);
    await send('approve', { code: setup.code }, 410);
    assert.equal(remote.length, 0);
  });
  test('no connection to a public address, hostname, privileged port or malformed target', async (t) => {
    const { tv, status } = await sharedTV(t);
    for (const address of [
      'example.invalid:4082',
      '127.0.0.1:80',
      '127.0.0.1:65536',
      '127.0.0.1:4444/path',
      '127.0.0.1:4444\n',
      '[::1]:1234',
      '203.0.113.5:3232',
    ]) {
      tv.visitLink({ id: nonce(), action: 'start', address });
      assert.equal(status.shift().state, 'failed');
    }
  });
}
module.exports = { sharedTV };

test('only the installed TV owner pipe can enable saved TV calls', async (t) => {
  const { tv, gardens } = await sharedTV(t);
  assert.deepEqual(gardens, []);
  tv.tvGardens({ action: 'init' });
  assert.equal(gardens.at(-1).view.enabled, false);
  await tv.tvGardens({ action: 'enable' });
  assert.equal(gardens.at(-1).view.enabled, true);
  await tv.tvGardens({ action: 'availability', value: false });
  assert.equal(gardens.at(-1).view.available, false);
  await tv.tvGardens({ action: 'disable' });
  assert.equal(gardens.at(-1).view.enabled, false);
  assert.ok(gardens.every((packet) => !packet.launch));
});
