const assert = require('node:assert/strict');
const { join } = require('node:path');
const { test } = require('node:test');
const { buildSync } = require('esbuild');
const { chromium } = require('playwright');

const script = buildSync({
  entryPoints: [join(__dirname, '../../apps/home-web/src/hostReview.ts')],
  bundle: true,
  globalName: 'review',
  write: false,
}).outputFiles[0].text;

// Simulate the admitted chat links, including JSON serialization and the
// sender identity from each link. Only the organizer can reach every guest.
async function roomPage(t, size = 3) {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  const origin = 'http://127.0.0.1:8353/';
  await page.route('**/*', (route) =>
    route.request().url() === origin
      ? route.fulfill({ contentType: 'text/html', body: '<!doctype html>' })
      : route.abort(),
  );
  await page.goto(origin);
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 60000));
  await page.addScriptTag({ content: script });
  await page.evaluate((count) => {
    const queue = [],
      wire = [],
      events = [];
    const available = Array(count).fill(true);
    const homes = Array.from({ length: count }, (_, from) => {
      const home = new review.HostReview(
        from,
        count,
        (to, frame) => {
          if (from === to || (from && to) || !Array.isArray(frame))
            throw Error('Unexpected host review destination');
          const packet = JSON.parse(JSON.stringify({ from, to, frame }));
          wire.push(packet);
          queue.push(packet);
        },
        () => available[from],
      );
      home.subscribe(() => events.push([from, home.snapshot()]));
      return home;
    });
    function flush() {
      for (let n = 0; queue.length; n++) {
        if (n > 100) throw Error('Review did not settle');
        const { from, to, frame } = queue.shift();
        homes[to].receive(from, structuredClone(frame));
      }
    }
    function start(video = false) {
      homes[0].start(video);
      flush();
      return homes[0].snapshot().id;
    }
    window.room = {
      homes,
      queue,
      wire,
      events,
      flush,
      start,
      available,
      states: () => homes.map((h) => h.snapshot()),
      results: () => homes.map((h) => h.snapshot()?.result),
    };
  }, size);
  return page;
}

test('eight Homes agree on volunteers without sharing upload speeds', async (t) => {
  const page = await roomPage(t, 8);
  const { estimates, id, initial, pending, states, wire, updates } =
    await page.evaluate(() => {
      const { homes, start, flush, states, wire, events } = room;
      const estimates = [3, 4, 5, 6, 7, 8].map((n) => [
        review.hostUploadMbps(n, false),
        review.hostUploadMbps(n, true),
      ]);
      const id = start(true);
      const initial = states();
      const all = homes.map((_, seat) => seat);
      const speeds = [
        undefined,
        127.4,
        127.399,
        410.125,
        undefined,
        211.75,
        812.375,
      ];
      for (const [seat, speed] of speeds.entries()) {
        // Seat 3 does not volunteer. Seat 7 vetoes seat 5.
        const allowed = seat === 3 ? all.filter((n) => n !== 3) : all;
        homes[seat].submit(id, allowed, speed);
      }
      flush();
      const pending = states();
      homes[7].submit(
        id,
        all.filter((n) => n !== 5),
      );
      flush();
      return {
        estimates,
        id,
        initial,
        pending,
        states: states(),
        wire,
        updates: events.filter(([, s]) => s?.result).map(([seat]) => seat),
      };
    });
  estimates.forEach(([voice, video], i) => {
    assert.ok(Math.abs(voice - (i + 2) ** 2 * 0.1) < 1e-8);
    assert.ok(Math.abs(video - (i + 2) ** 2 * 2.6) < 1e-8);
  });
  assert.ok(initial.every((s) => s.id === id && s.video && !s.submitted));
  assert.ok(pending.every((s, i) => !s.result && s.submitted === (i !== 7)));
  for (const state of states) assert.deepEqual(state.result, [1, 6]);
  assert.deepEqual([...new Set(updates)].sort(), [0, 1, 2, 3, 4, 5, 6, 7]);
  for (const { from, to, frame } of wire) {
    assert.equal(frame.length, 4);
    assert.deepEqual(frame.slice(0, 2), [id, 'host-review']);
    const [, , kind, data] = frame;
    if (kind === 'ask') {
      assert.equal(from, 0);
      assert.equal(data.length, 2);
      assert.ok(Number.isInteger(data[0]) && data[1] === true);
    } else {
      assert.equal(kind, to === 0 ? 'answer' : 'result');
      assert.deepEqual(data, [...new Set(data)].sort());
      assert.ok(data.every((n) => Number.isInteger(n) && n >= 0 && n < 8));
      if (kind === 'result') assert.deepEqual(data, [1, 6]);
    }
  }
});

test('a missing or conflicting ballot cannot nominate a host', async (t) => {
  const page = await roomPage(t);
  const outcome = await page.evaluate(() => {
    const { homes, start, queue, flush, states, results, events } = room;
    const id = start();
    homes[0].submit(id, [0, 1], 0.4);
    homes[1].submit(id, [0, 1], 0.4);
    const ballot = structuredClone(queue[0]);
    queue.push(ballot);
    flush();
    const repeated = states();
    ballot.frame[3] = [0];
    homes[0].receive(1, ballot.frame);
    flush();
    const cancelled = states();
    const next = start();
    homes.forEach((h, seat) => h.submit(next, [seat], 1));
    flush();
    return {
      repeated,
      cancelled,
      results: results(),
      falseHost: events.some(([, s]) => s?.result?.length),
    };
  });
  assert.ok(outcome.repeated.every((s) => s && !s.result));
  assert.ok(outcome.cancelled.every((s) => !s));
  assert.deepEqual(outcome.results, [[], [], []]);
  assert.equal(outcome.falseHost, false);
});

test('a guest cannot initiate a review or impersonate the organizer', async (t) => {
  const page = await roomPage(t);
  const outcome = await page.evaluate(() => {
    const { homes, start, wire, states, flush } = room;
    homes[1].start(true);
    flush();
    const guestStarted = states().some(Boolean);
    const id = start();
    const forged = [id, 'host-review', 'result', [0]];
    homes[2].receive(0, forged);
    const premature = homes[2].snapshot()?.result;
    homes[2].submit(id, [0]);
    flush();
    homes[2].receive(1, forged);
    const impersonated = homes[2].snapshot()?.result;
    // Even the actual organizer may not announce an unapproved host.
    homes[2].receive(0, [id, 'host-review', 'result', [1]]);
    return {
      guestStarted,
      guestAsked: wire.some(({ from, frame }) => from && frame[2] === 'ask'),
      premature,
      impersonated,
      result: states()[2]?.result,
    };
  });
  assert.equal(outcome.guestStarted, false);
  assert.equal(outcome.guestAsked, false);
  assert.equal(outcome.premature, undefined);
  assert.equal(outcome.impersonated, undefined);
  assert.equal(outcome.result, undefined);
});

test('only an admitted seat with a valid ballot can fill the last place', async (t) => {
  const page = await roomPage(t);
  const outcome = await page.evaluate(() => {
    const { homes, start, flush, results, available } = room;
    available[0] = false;
    homes[0].start(true);
    const blocked = !homes[0].snapshot();
    available[0] = true;
    const id = start();
    homes[0].submit(id, [0, 1, 2], 1);
    homes[1].submit(id, [0, 1, 2], Infinity);
    flush();
    const vote = (from, choices) =>
      homes[0].receive(from, [id, 'host-review', 'answer', choices]);
    for (const seat of [-1, 0.5, 3, '2']) vote(seat, [0]);
    for (const invalid of [
      [0, 0],
      [2, 0],
      [0, 3],
      [0, '1'],
      { seat: 2, allowed: [0] },
    ])
      vote(2, invalid);
    flush();
    const pending = results();
    homes[2].submit(id, [0, 1, 2], 0.399);
    flush();
    return { blocked, pending, final: results() };
  });
  assert.ok(outcome.blocked);
  assert.ok(outcome.pending.every((r) => !r));
  assert.deepEqual(outcome.final, [[0], [0], [0]]);
});

test('revocation retires the ballot and stale frames cannot reopen it', async (t) => {
  const page = await roomPage(t);
  const outcome = await page.evaluate(() => {
    const { homes, start, wire, flush, states, results } = room;
    const id = start();
    homes.forEach((h) => h.submit(id, [0], 1));
    flush();
    const initial = results();
    const old = structuredClone(wire);
    homes[2].cancel(id);
    flush();
    const replay = () => {
      for (const { from, to, frame } of old) homes[to].receive(from, frame);
      flush();
    };
    replay();
    const cleared = states();
    const next = start(true);
    replay();
    homes[1].submit(id, [0], 22);
    homes[0].cancel(id);
    flush();
    const current = states();
    homes.forEach((h) => h.close());
    homes[0].start(false);
    replay();
    return { id, initial, cleared, next, current, closed: states() };
  });
  assert.deepEqual(outcome.initial, [[0], [0], [0]]);
  assert.ok(outcome.cleared.every((s) => !s));
  assert.notEqual(outcome.next, outcome.id);
  assert.ok(
    outcome.current.every(
      (s) => s.id === outcome.next && !s.submitted && !s.result,
    ),
  );
  assert.ok(outcome.closed.every((s) => !s));
});

test('a result expires at the original two-minute deadline', async (t) => {
  const page = await roomPage(t);
  await page.evaluate(() => room.start());
  await page.clock.fastForward(119000);
  const results = await page.evaluate(() => {
    const id = room.homes[0].snapshot().id;
    room.homes.forEach((h) => h.submit(id, [1], 0.4));
    room.flush();
    return room.results();
  });
  assert.deepEqual(results, [[1], [1], [1]]);
  await page.clock.fastForward(1000);
  const states = await page.evaluate(() => {
    room.flush();
    return room.states();
  });
  assert.ok(states.every((s) => !s));
});

test('waking to a delayed last vote cannot publish an expired host', async (t) => {
  const page = await roomPage(t);
  const deadline = await page.evaluate(() => {
    const { homes, start, flush } = room;
    const id = start(true);
    homes[0].submit(id, [0], 11);
    homes[1].submit(id, [0]);
    flush();
    homes[2].submit(id, [0]);
    return Date.now() + 120000;
  });
  // Move wall time without running the pending expiry callbacks.
  await page.clock.setSystemTime(new Date(deadline));
  const outcome = await page.evaluate(() => {
    const waiting = room.queue.length;
    room.flush();
    return {
      waiting,
      states: room.states(),
      published: room.wire.some(({ frame }) => frame[2] === 'result'),
    };
  });
  assert.equal(outcome.waiting, 1);
  assert.equal(outcome.published, false);
  assert.ok(outcome.states.every((s) => !s));
});

test('a refusal is final even before the organizer receives it', async (t) => {
  const page = await roomPage(t);
  const result = await page.evaluate(() => {
    let opened = 0;
    window.RTCPeerConnection = class {
      constructor() {
        opened++;
        throw Error('unexpected probe');
      }
    };
    const { start, homes, flush, states } = room;
    const id = start();
    for (const home of homes) home.submit(id, [1], 20);
    flush();
    const [owner, guest, other] = homes;
    owner.requestTest(id, 2);
    other.requestTest(id, 1);
    flush();
    if (states().some((s) => s.test)) throw Error('Invalid proposal');
    owner.requestTest(id, 1);
    flush();
    const run = [id, 'host-review', 'run', 1];
    guest.receive(0, run);
    guest.answerTest(id, false);
    guest.receive(0, run);
    guest.answerTest(id, true);
    flush();
    for (const home of homes) home.receive(0, run);
    return { opened, phases: states().map((s) => s.test.phase) };
  });
  assert.deepEqual(result, { opened: 0, phases: Array(3).fill('declined') });
});

test('a test can only start once and a call or expiry closes every link', async (t) => {
  const page = await roomPage(t);
  const initial = await page.evaluate(() => {
    window.links = [];
    window.RTCPeerConnection = class {
      constructor() {
        window.links.push(this);
      }
      createDataChannel() {
        return { close() {} };
      }
      close() {
        this.closed = true;
      }
      setLocalDescription() {
        return new Promise(() => {});
      }
    };
    window.runCheck = (host) => {
      const { homes, flush, start, states } = room;
      const id = start();
      for (const home of homes) home.submit(id, [host], 10);
      flush();
      homes[0].requestTest(id, host);
      flush();
      homes[1].answerTest(id, true);
      homes[2].answerTest(id, true);
      flush();
      homes[0].receive(1, [id, 'host-review', 'vote', [host, true]]);
      if (states().some((s) => s.test.phase === 'running'))
        throw Error('early start');
      homes[0].answerTest(id, true);
      flush();
      for (const guest of homes.slice(1)) {
        guest.receive(0, [id, 'host-review', 'run', host]);
        guest.receive(0, [id, 'host-review', 'finish', [host, 'passed']]);
      }
      return states().map((s) => s.test.phase);
    };
    return window.runCheck(0);
  });
  assert.deepEqual(initial, Array(3).fill('running'));
  assert.deepEqual(
    await page.evaluate(() => {
      room.homes.forEach((home) => home.endForCall());
      return [
        links.length,
        links.every((link) => link.closed),
        room.states().every((s) => !s),
      ];
    }),
    [4, true, true],
  );
  await page.clock.fastForward(30000);
  await page.evaluate(() => window.runCheck(2));
  await page.clock.fastForward(31000);
  assert.deepEqual(
    await page.evaluate(() => {
      room.flush();
      return [
        links.length,
        links.every((link) => link.closed),
        room.states().map((s) => s.test.phase),
      ];
    }),
    [8, true, Array(3).fill('failed')],
  );
});

test(
  'eight Homes test the organizer and then a different volunteer on fresh links',
  { timeout: 75000 },
  async (t) => {
    const page = await roomPage(t, 8);
    await page.clock.resume();
    await page.evaluate(() => {
      window.links = [];
      window.RTCPeerConnection = class extends RTCPeerConnection {
        constructor(config) {
          super(config);
          window.links.push(this);
        }
      };
    });
    for (const host of [0, 7]) {
      await page.evaluate((host) => {
        const { homes, start, flush } = room;
        window.links = [];
        const id = start(true);
        for (const home of homes) home.submit(id, [0, 7], 130);
        flush();
        homes[0].requestTest(id, host);
        flush();
        for (const home of homes) home.answerTest(id, true);
        flush();
      }, host);
      await page.waitForFunction(
        () => {
          room.flush();
          return room
            .states()
            .every((s) => ['passed', 'failed'].includes(s?.test?.phase));
        },
        null,
        { timeout: 35000 },
      );
      const report = await page.evaluate(() => {
        const state = room.states();
        room.homes[3].cancel(state[3].id);
        room.flush();
        return {
          tests: state.map((s) => s.test),
          closed: links.filter((pc) => pc.connectionState === 'closed').length,
          total: links.length,
          cleared: room.states().every((s) => !s),
        };
      });
      assert.deepEqual(report, {
        tests: Array(8).fill({ host, phase: 'passed' }),
        closed: 14,
        total: 14,
        cleared: true,
      });
    }
  },
);

test('the short test never authorizes the separately budgeted upload', async (t) => {
  const page = await roomPage(t);
  await page.clock.resume();
  await page.evaluate(() => {
    window.links = [];
    window.RTCPeerConnection = class extends RTCPeerConnection {
      constructor(config) {
        super(config);
        window.links.push(this);
      }
    };
    window.beginReview = () => {
      const { homes, start, flush, states } = room;
      const id = start(false);
      for (const home of homes) home.submit(id, [1], 1);
      flush();
      homes[0].requestUpload(id);
      flush();
      if (states().some((s) => s.test)) throw Error('skipped short test');
      homes[0].requestTest(id, 1);
      flush();
      for (const home of homes) home.answerTest(id, true);
      flush();
    };
  });
  for (const cancel of [false, true]) {
    await page.evaluate(() => {
      links.length = 0;
      beginReview();
    });
    await page.waitForFunction(
      () => {
        room.flush();
        return room.states().every((s) => s.test.phase === 'passed');
      },
      null,
      { timeout: 30000 },
    );
    const before = await page.evaluate(() => {
      const { homes, flush, states, wire } = room;
      const [owner, host, guest] = homes;
      const id = owner.snapshot().id;
      // The selected Home, media type and group size determine the budget.
      for (const params of [
        [2, false, 3],
        [1, true, 3],
        [1, false, 8],
      ]) {
        guest.receive(0, [id, 'host-upload', 'test', params]);
      }
      host.requestUpload(id);
      flush();
      if (states().some((s) => s.test.upload))
        throw Error('wrong upload proposal');
      owner.requestUpload(id);
      flush();
      const prior = wire.filter(
        ({ frame }) => frame[0] === id && frame[1] === 'host-review',
      );
      // A delayed tap, launch or success signal cannot cross stages.
      for (const home of homes) home.answerTest(id, true);
      for (const { from, to, frame } of prior) homes[to].receive(from, frame);
      flush();
      return [links.length, states().map((s) => s.test)];
    });
    assert.deepEqual(before, [
      4,
      Array(3).fill({ host: 1, phase: 'asking', upload: true }),
    ]);
    await page.evaluate((cancel) => {
      const { homes, flush, states } = room;
      const [owner, host, guest] = homes;
      const id = owner.snapshot().id;
      owner.answerTest(id, true, true);
      host.answerTest(id, true, true);
      flush();
      owner.receive(2, [id, 'host-review', 'vote', [1, true]]);
      guest.receive(0, [id, 'host-upload', 'run', 1]);
      flush();
      if (links.length !== 4) throw Error('early upload');
      guest.answerTest(id, cancel, true);
      if (!cancel) guest.receive(0, [id, 'host-upload', 'run', 1]);
      flush();
      if (cancel) {
        if (states().some((s) => s.test.phase !== 'running'))
          throw Error('missing launch');
      } else {
        owner.requestUpload(id);
        flush();
        if (states().some((s) => s.test.phase !== 'declined'))
          throw Error('decline lost');
      }
    }, cancel);
    if (cancel)
      await page.waitForFunction(
        () => {
          room.flush();
          return links
            .slice(4)
            .some((pc) => pc.connectionState === 'connected');
        },
        null,
        { timeout: 10000 },
      );
    const after = await page.evaluate(() => {
      const { homes, flush, states } = room;
      homes[2].cancel(homes[2].snapshot().id);
      flush();
      return [
        links.length,
        links.every((pc) => pc.connectionState === 'closed'),
        states().every((s) => !s),
      ];
    });
    assert.deepEqual(after, [cancel ? 8 : 4, true, true]);
  }
});
