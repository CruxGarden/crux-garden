import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import WebSocket from 'ws';
import { startTrial } from './server.mjs';
import { createContact } from './contacts.mjs';
import { openTrial } from './trial.mjs';

async function until(fn) {
  for (let i = 0; i < 300; i++) {
    if (fn()) return;
    await delay(20);
  }
  assert.fail('Signaling did not settle');
}

async function holdResume(trial, guest, id) {
  // Hold just the reconnect handshake. Browser sockets to the media server stay live.
  await guest.evaluate(() => {
    window.release = null;
    window.source = document.querySelector('video').srcObject;
    const send = WebSocket.prototype.send;
    WebSocket.prototype.send = function (data) {
      if (this.url.endsWith('/room') && JSON.parse(data).resume) {
        window.release = () => send.call(this, data);
        WebSocket.prototype.send = send;
        return;
      }
      return send.call(this, data);
    };
  });
  trial.disconnect(id);
  await guest.waitForFunction(() => !!window.release);
}

test(
  'lost control pauses outbound tracks and resumes the same call without widening consent',
  { timeout: 60000 },
  async (t) => {
    const trial = await openTrial();
    t.after(() => trial.close());
    const click = (p, name) =>
      p.getByRole('button', { name, exact: true }).click();
    const owner = await trial.participant('Rowan');
    const guest = await trial.participant('Fern');
    const third = await trial.participant('Ash');
    await click(owner, 'Hosted');
    await click(owner, 'Audio only');
    await click(guest, 'Test mic off');
    await click(guest, 'Join with video');
    await click(third, 'Audio only');
    for (const p of [owner, guest, third])
      await p.waitForFunction(
        () =>
          document.querySelectorAll('video').length === 3 &&
          document
            .querySelector('[role=status]')
            .textContent.startsWith('Connected'),
      );
    await click(guest, 'Mute');
    const before = trial.room.current.epoch;
    await holdResume(trial, guest, 'Fern');
    assert.equal(await guest.locator('[role=status]:focus').count(), 1);
    assert.ok(
      await guest.evaluate(() =>
        window.source.getTracks().every((t) => !t.enabled),
      ),
    );
    await guest.evaluate(() => window.release());
    await guest.getByText(/^Connected/).waitFor();
    assert.equal(await guest.locator('#mute:enabled:focus').count(), 1);
    assert.equal(trial.room.current.epoch, before);
    await owner
      .locator('video[aria-label="Fern"]')
      .evaluate(
        (v) =>
          new Promise((resolve) =>
            v.requestVideoFrameCallback(() => resolve()),
          ),
      );
    assert.ok(
      await guest.evaluate(
        () =>
          window.source === document.querySelector('video').srcObject &&
          !window.source.getAudioTracks()[0].enabled &&
          window.source.getVideoTracks()[0].enabled,
      ),
    );
    await click(owner, 'Direct');
    await owner.getByText(/No permitted connection/).waitFor();
    await click(owner, 'Willow');
    await guest.locator('main[data-host=Willow]').waitFor();
    assert.ok(
      await guest.evaluate(() => !window.source.getAudioTracks()[0].enabled),
    );
    // Losing the old media host during the interruption must force
    // a fresh route, even if one participant still sees the old stream.
    await holdResume(trial, guest, 'Fern');
    // A deliberate pause during the outage survives both restoration of
    // control and the replacement media host. Resume must stay unavailable.
    await click(guest, 'Pause video');
    const resumeVideo = guest.getByRole('button', { name: 'Resume video' });
    assert.ok(await resumeVideo.isDisabled());
    const old = trial.hosts.find((h) => h.id === 'Willow');
    process.kill(old.pid, 'SIGKILL');
    await old.closed;
    await guest.evaluate(() => window.release());
    for (const p of [owner, guest, third])
      await p.locator('main[data-host=Birch]').waitFor();
    assert.ok(await resumeVideo.isEnabled());
    assert.ok(
      await guest.evaluate(() =>
        window.source.getTracks().every((t) => !t.enabled),
      ),
    );
    await resumeVideo.click();
    assert.ok(
      await guest.evaluate(
        () =>
          window.source.getVideoTracks()[0].enabled &&
          !window.source.getAudioTracks()[0].enabled,
      ),
    );

    await holdResume(trial, guest, 'Fern');
    await click(owner, 'Manage people');
    await click(owner, 'Remove Fern');
    await until(() => !trial.room.members.has('Fern'));
    await guest.evaluate(() => window.release());
    await guest.getByText('Invitation closed').waitFor();
    for (const p of [owner, third])
      await p.waitForFunction(
        () =>
          document.querySelector('main')?.dataset.host === 'Birch' &&
          document.querySelectorAll('video').length === 2 &&
          !document.querySelector('video[aria-label="Fern"]'),
      );
    assert.ok(
      await guest.evaluate(() =>
        window.source.getTracks().every((t) => t.readyState === 'ended'),
      ),
    );
    assert.deepEqual(trial.errors, []);
  },
);

test(
  'a muted guest can reach Leave with the remote while control is interrupted',
  { timeout: 30000 },
  async (t) => {
    const trial = await openTrial();
    t.after(() => trial.close());
    const owner = await trial.participant('Rowan');
    const guest = await trial.participant('Fern');
    for (const page of [owner, guest]) {
      await page.getByRole('button', { name: 'Direct', exact: true }).click();
      await page.getByRole('button', { name: 'Audio only' }).click();
      await page.getByText(/^Connected/).waitFor();
    }
    const unmute = guest.getByRole('button', { name: 'Unmute' });
    assert.ok(await unmute.evaluate((el) => el === document.activeElement));
    await holdResume(trial, guest, 'Fern');
    assert.ok(await unmute.isDisabled());
    assert.equal(await guest.locator('[role=status]:focus').count(), 1);
    await guest.keyboard.press('Enter');
    assert.ok(
      await guest.evaluate(() =>
        window.source
          .getTracks()
          .every((track) => track.readyState === 'live' && !track.enabled),
      ),
    );
    await guest.keyboard.press('ArrowRight');
    const leave = guest.getByRole('button', { name: 'Leave' });
    assert.ok(await leave.evaluate((el) => el === document.activeElement));
    await guest.keyboard.press('Enter');
    await guest.getByText('Visit ended').waitFor();
    assert.equal(await guest.locator('video').count(), 0);
    assert.ok(
      await guest.evaluate(() =>
        window.source
          .getTracks()
          .every((track) => track.readyState === 'ended'),
      ),
    );
    assert.deepEqual(trial.errors, []);
  },
);

test(
  'a direct visit releases all tracks when control cannot return',
  { timeout: 30000 },
  async (t) => {
    const trial = await openTrial();
    t.after(() => trial.close());
    const p = await trial.participant('Rowan');
    await p.getByRole('button', { name: 'Direct', exact: true }).click();
    await p.getByRole('button', { name: 'Audio only' }).click();
    await p.getByText(/^Connected/).waitFor();
    await holdResume(trial, p, 'Rowan');
    await p.getByText('Connection closed').waitFor();
    await until(() => !trial.room.members.size);
    assert.ok(
      await p.evaluate(() =>
        window.source.getTracks().every((t) => t.readyState === 'ended'),
      ),
    );
    assert.deepEqual(trial.errors, []);
  },
);

test(
  'only the disconnected seat can use a resume grant once and a normal exit revokes it',
  { timeout: 20000 },
  async (t) => {
    const id = 'Rowan';
    const home = createContact(id);
    const other = createContact('Fern');
    const trial = await startTrial({ contacts: { [id]: home.pin } });
    t.after(() => trial.close());
    async function open() {
      const ws = new WebSocket(
        trial.origin.replace('http://', 'ws://') + '/room',
        { origin: trial.origin },
      );
      const [message] = await once(ws, 'message');
      const { type, nonce } = JSON.parse(message);
      assert.equal(type, 'challenge');
      ws.identify = (msg, signer = home) => ({
        ...msg,
        proof: signer.prove(ws.url, nonce, msg),
      });
      return ws;
    }
    async function exchange(ws, msg, expected) {
      const response = once(ws, 'message');
      ws.send(JSON.stringify(msg.type === 'join' ? msg : ws.identify(msg)));
      const value = JSON.parse((await response)[0]);
      assert.equal(value.type, expected);
      return value;
    }
    async function denied(msg, signer = home) {
      const ws = await open();
      const closed = once(ws, 'close');
      ws.send(JSON.stringify(signer ? ws.identify(msg, signer) : msg));
      assert.equal((await closed)[0], 4003);
    }
    const invitation = trial.invite(id);
    await denied({ invitation }, null);
    await denied({ invitation }, other);
    const a = await open();
    await denied(a.identify({ invitation }), null);
    await exchange(a, { invitation }, 'invited');
    const first = await exchange(
      a,
      { type: 'join', video: false, policy: 'Direct' },
      'granted',
    );
    const reconnect = { id, resume: first.resume };
    await denied(reconnect);
    trial.disconnect(id);
    await once(a, 'close');
    await denied({ invitation });
    await denied(reconnect, null);
    await denied(reconnect, other);

    await denied({ ...reconnect, id: 'Fern' });
    const b = await open();
    const second = await exchange(
      b,
      { ...reconnect, video: true, policy: 'Hosted' },
      'granted',
    );
    assert.ok(!!second.resume && second.resume !== first.resume);
    assert.equal(trial.room.members.get(id).video, false);
    assert.deepEqual(trial.room.members.get(id).allowed, []);
    trial.disconnect(id);
    await once(b, 'close');
    await denied(reconnect);
    const c = await open();
    const third = await exchange(c, { id, resume: second.resume }, 'granted');
    c.close(1000);
    await until(() => !trial.room.members.size);
    await denied({ id, resume: third.resume });
  },
);

test(
  'a silent signaling path cannot leave a live source running indefinitely',
  { timeout: 30000 },
  async (t) => {
    const trial = await openTrial();
    t.after(() => trial.close());
    const p = await trial.participant('Rowan');
    await p.getByRole('button', { name: 'Audio only' }).click();
    await p.getByText(/^Connected/).waitFor();
    // Simulate a read path that silently stops delivering the control heartbeat.
    await p.evaluate(() => {
      window.source = document.querySelector('video').srcObject;
      const parse = JSON.parse;
      JSON.parse = function (data, ...args) {
        const message = parse.call(JSON, data, ...args);
        return message?.type === 'ping' ? {} : message;
      };
    });
    await p.getByText('Connection closed').waitFor();
    assert.ok(
      await p.evaluate(() =>
        window.source.getTracks().every((t) => t.readyState === 'ended'),
      ),
    );
    await until(() => trial.room.members.size === 0);
    assert.deepEqual(trial.errors, []);
  },
);

for (const standby of [false, true]) {
  test(
    'a queued ' +
      (standby ? 'standby' : 'resume') +
      ' grant after sleep cannot restore expired media',
    { timeout: 30000 },
    async (t) => {
      const trial = await openTrial(true, { standby });
      t.after(() => trial.close());
      const p = await trial.participant('Rowan');
      const click = (page, name) =>
        page.getByRole('button', { name, exact: true }).click();
      await click(p, 'Direct');
      if (standby) await click(p, 'Allow Willow to take over');
      await click(p, 'Test mic off');
      await click(p, 'Join with video');
      await p.getByText(/^Connected/).waitFor();
      if (standby) {
        const peer = await trial.participant('Fern');
        await click(peer, 'Direct');
        await click(peer, 'Allow Willow to take over');
        await click(peer, 'Audio only');
        for (const page of [p, peer])
          await page.getByText(/Willow ready/).waitFor();
      }

      // The gateway replies in time, but the browser sleeps before it can
      // dispatch the reply. Its timeout callback is still queued on wake.
      await p.evaluate(
        (field) => {
          const source = document.querySelector('video').srcObject;
          const original = WebSocket.prototype.send;
          WebSocket.prototype.send = function (data) {
            if (this.url.endsWith('/room') && JSON.parse(data)[field]) {
              WebSocket.prototype.send = original;
              const dispatch = this.onmessage;
              this.onmessage = (event) => {
                if (JSON.parse(event.data).type !== 'granted')
                  return dispatch.call(this, event);
                const tracks = source.getTracks();
                const paused = tracks.every(
                  (t) => t.readyState === 'live' && !t.enabled,
                );
                const before = Date.now;
                Date.now = () => before() + 5001;
                try {
                  dispatch.call(this, event);
                } finally {
                  Date.now = before;
                }
                window.wake = {
                  paused,
                  resumed: tracks.some(
                    (t) => t.enabled && t.readyState === 'live',
                  ),
                  ended: tracks.every((t) => t.readyState === 'ended'),
                };
              };
            }
            return original.call(this, data);
          };
        },
        standby ? 'ticket' : 'resume',
      );
      if (standby) await trial.crash();
      else trial.disconnect('Rowan');
      await p.waitForFunction(() => !!window.wake);
      assert.deepEqual(await p.evaluate(() => window.wake), {
        paused: true,
        resumed: false,
        ended: true,
      });
      await p.getByText('Connection closed', { exact: true }).waitFor();
      assert.deepEqual(trial.errors, []);
    },
  );
}

for (const handoff of [true, false]) {
  test(
    handoff
      ? 'camera loss stops both hosted copies during a move'
      : 'microphone loss before a queued resume grant cannot reopen hosted media',
    { timeout: 45000 },
    async (t) => {
      const trial = await openTrial();
      t.after(() => trial.close());
      const owner = await trial.participant('Rowan');
      const peer = await trial.participant('Ash');
      const guest = await trial.participant('Fern');
      const click = (page, name) =>
        page.getByRole('button', { name, exact: true }).click();
      await click(owner, 'Hosted');
      await click(owner, 'Audio only');
      await owner.getByText(/^Connected/).waitFor();
      await click(peer, 'Audio only');
      await peer.getByText(/^Connected/).waitFor();
      await guest.evaluate(() => {
        const clone = MediaStream.prototype.clone;
        window.copies = [];
        MediaStream.prototype.clone = function () {
          const copy = clone.call(this);
          window.copies.push(copy);
          return copy;
        };
      });
      await click(guest, 'Test mic off');
      await click(guest, 'Join with video');
      await guest.getByText(/^Connected/).waitFor();

      if (handoff) {
        // Keep the old route until the candidate is sending and receiving.
        await guest.evaluate(() => {
          const send = WebSocket.prototype.send;
          WebSocket.prototype.send = function (data) {
            if (
              this.url.endsWith('/room') &&
              JSON.parse(data).type === 'ready'
            ) {
              WebSocket.prototype.send = send;
              window.held = true;
              return;
            }
            return send.call(this, data);
          };
        });
        await click(owner, 'Willow');
        await guest.waitForFunction(() => window.held);
      } else {
        await holdResume(trial, guest, 'Fern');
      }
      const before = await guest.evaluate((handoff) => {
        const source = document.querySelector(
          'video[aria-label="You"]',
        ).srcObject;
        window.tracks = [source, ...window.copies].flatMap((s) =>
          s.getTracks(),
        );
        const count = tracks.filter(
          (t) => t.readyState === 'live' && t.enabled === handoff,
        ).length;
        if (handoff) {
          const camera = source.getVideoTracks()[0];
          camera.stop();
          // stop() alone doesn't deliver the track-ended event from a device.
          camera.dispatchEvent(new Event('ended'));
        } else {
          // Deliver the control reply before the queued device event.
          source.getAudioTracks()[0].stop();
          window.release();
        }
        return count;
      }, handoff);
      assert.equal(before, handoff ? 6 : 4);
      if (!handoff)
        await guest.waitForFunction(
          () =>
            tracks.some((t) => t.enabled) ||
            tracks.every((t) => t.readyState === 'ended'),
        );
      assert.deepEqual(
        await guest.evaluate(() =>
          tracks.filter((t) => t.readyState === 'live').map((t) => t.kind),
        ),
        [],
      );
      await guest.getByText('Capture ended', { exact: true }).waitFor();
      await until(() => trial.room.current?.ids.length === 2);
      assert.deepEqual(trial.room.current.ids, ['Rowan', 'Ash']);
      for (const page of [owner, peer])
        await page.waitForFunction(
          () =>
            document
              .querySelector('[role=status]')
              .textContent.startsWith('Connected') &&
            document.querySelectorAll('video').length === 2 &&
            !document.querySelector('video[aria-label="Fern"]'),
        );
      assert.deepEqual(trial.errors, []);
    },
  );
}
