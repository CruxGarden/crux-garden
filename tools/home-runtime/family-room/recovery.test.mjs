import { SupervisedRoom } from './supervisor.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { openTrial } from './trial.mjs';

async function waitFor(condition) {
  for (let i = 0; i < 500; i++) {
    if (condition()) return;
    await delay(20);
  }
  assert.fail('Controller failed to settle');
}

test(
  'a real coordinator crash preserves active media, consent and authority',
  { timeout: 80000 },
  async (t) => {
    const trial = await openTrial();
    t.after(() => trial.close());
    const { room, hosts } = trial;
    const pages = [];
    const click = (p, name) =>
      p.getByRole('button', { name, exact: true }).click();
    async function connected(host) {
      await Promise.all(
        pages.map((p) =>
          p.waitForFunction(
            ([host, size]) =>
              document.querySelector('main')?.dataset.host === host &&
              document
                .querySelector('[role=status]')
                .textContent.startsWith('Connected') &&
              document.querySelectorAll('video').length === size &&
              [...document.querySelectorAll('video')].filter(
                (v) => v.videoWidth > 0,
              ).length === 1,
            [host, pages.length],
          ),
        ),
      );
    }
    for (const id of ['Rowan', 'Fern', 'Ash']) {
      const p = await trial.participant(id);
      pages.push(p);
      if (id === 'Ash') await click(p, 'Test mic off');
      if (id === 'Rowan') await click(p, 'Hosted');
      await click(p, id === 'Fern' ? 'Join with video' : 'Audio only');
    }
    const [owner, video, guest] = pages;
    await connected('Birch');
    await click(guest, 'Mute');
    const before = room.current.epoch;
    await video.evaluate(
      () => (window.localVideo = document.querySelector('video').srcObject.id),
    );
    const remote = await owner
      .locator('video[aria-label="Fern"]')
      .elementHandle();
    const stream = await remote.evaluate((v) => v.srcObject.id);
    const pid = room.pid;
    assert.ok(pid > 1 && pid !== process.pid);
    process.kill(pid, 'SIGKILL');
    await waitFor(() => room.pid !== pid && room.running);
    await connected('Birch');
    assert.equal(room.current.epoch, before);
    // An old frame left on screen is not evidence that the media survived.
    await remote.evaluate(
      (v) =>
        new Promise((resolve) => v.requestVideoFrameCallback(() => resolve())),
    );
    assert.equal(await remote.evaluate((v) => v.srcObject.id), stream);
    assert.equal(
      await video.evaluate(
        () =>
          document.querySelector('video').srcObject.id === window.localVideo,
      ),
      true,
    );
    await click(owner, 'Direct');
    await owner.getByText(/No permitted connection/).waitFor();
    await click(owner, 'Willow');
    await connected('Willow');
    assert.ok(room.current.epoch > before);
    process.kill(hosts.find((h) => h.id === 'Willow').pid, 'SIGKILL');
    await connected('Birch');
    assert.equal(
      await guest
        .locator('video')
        .first()
        .evaluate((v) => v.srcObject.getAudioTracks()[0].enabled),
      false,
    );
    await click(owner, 'Manage people');
    await click(owner, 'Remove Ash');
    await guest.getByText('Invitation closed').waitFor();
    pages.pop();
    await connected('Birch');
    assert.deepEqual([...room.members.keys()], ['Rowan', 'Fern']);
    assert.deepEqual(trial.errors, []);
  },
);

test(
  'a stalled controller cannot resurrect a departed guest or commit an interrupted offer',
  { timeout: 20000 },
  async (t) => {
    let ended = 0;
    const room = new SupervisedRoom([], () => ended++);
    room.start();
    t.after(() => room.close());
    const events = [];
    function join(id) {
      assert.ok(
        room.join({
          id,
          owner: id === 'Rowan',
          video: false,
          allowDirect: true,
          allowed: [],
          send: (msg) => events.push({ id, ...msg }),
        }),
      );
    }
    join('Rowan');
    join('Fern');
    await waitFor(() => room.pending);
    const stale = room.pending.epoch;
    const first = room.pid;
    process.kill(first, 'SIGSTOP');
    room.receive('Rowan', { type: 'ready', epoch: stale });
    room.leave('Fern');
    const count = events.length;
    await waitFor(() => room.pid !== first && room.running && room.pending);
    const fresh = room.pending.epoch;
    assert.ok(fresh > stale);
    room.receive('Rowan', { type: 'ready', epoch: stale });
    room.receive('Fern', { type: 'ready', epoch: fresh });
    room.receive('Rowan', { type: 'ready', epoch: fresh });
    await waitFor(() => room.current);
    assert.deepEqual(room.current.ids, ['Rowan']);
    assert.equal(room.current.epoch, fresh);
    assert.ok(
      events.slice(count).every((e) => e.id === 'Rowan' && e.epoch !== stale),
    );
    const replacement = room.pid;
    process.kill(replacement, 'SIGKILL');
    await waitFor(() => room.pid !== replacement && room.running);
    assert.equal(room.current.epoch, fresh);
    process.kill(room.pid, 'SIGKILL');
    await waitFor(() => ended);
    assert.equal(ended, 1);
    assert.equal(room.members.size, 0);
    assert.equal(room.stopped, true);
    assert.equal(room.join({ id: 'Fern' }), false);
  },
);
