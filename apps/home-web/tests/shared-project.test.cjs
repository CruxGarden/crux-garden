const { test } = require('node:test');
const assert = require('node:assert/strict');
const { join } = require('node:path');
const { buildSync } = require('esbuild');
const { runInNewContext } = require('node:vm');

const script = buildSync({
  entryPoints: [join(__dirname, '../src/sharedProject.ts')],
  bundle: true,
  write: false,
  format: 'cjs',
}).outputFiles[0].text;
function pair(t) {
  let now = 0;
  const timers = new Map();
  const window = Object.assign(new EventTarget(), {
    setTimeout(fn, ms) {
      const key = {};
      timers.set(key, { fn, at: now + ms });
      return key;
    },
    clearTimeout(key) {
      timers.delete(key);
    },
  });
  function tick(ms = 100) {
    now += ms;
    for (const [key, timer] of timers) {
      if (timer.at > now) continue;
      timers.delete(key);
      timer.fn();
    }
  }
  const mod = {};
  runInNewContext(script, {
    module: mod,
    performance: { now: () => now },
    crypto,
    window,
  });
  const { SharedProject, mapCaret } = mod.exports;

  const left = new EventTarget(),
    right = new EventTarget(),
    packets = [];
  for (const [src, dst] of [
    [left, right],
    [right, left],
  ]) {
    src.readyState = 'open';
    src.bufferedAmount = 0;
    src.send = (data) => packets.push({ dst, data });
  }
  const a = new SharedProject(left, () => {}),
    b = new SharedProject(right, () => {});
  t.after(() => {
    a.dispose();
    b.dispose();
    assert.equal(timers.size, 0);
  });
  const step = (to) => {
    const index = to ? packets.findIndex(({ dst }) => dst === to) : 0;
    assert.ok(index >= 0 && packets.length);
    const [{ dst, data }] = packets.splice(index, 1);
    dst.dispatchEvent(new MessageEvent('message', { data }));
  };
  const flush = () => {
    while (packets.length) step();
  };
  const project = { title: 'Keep private', body: 'secret', kind: 'file' };
  function start(overrides = {}) {
    assert.ok(a.invite({ ...project, ...overrides }));
    flush();
    assert.ok(b.join());
    flush();
    assert.ok(a.state.editing && b.state.editing);
  }
  return {
    a,
    b,
    right,
    left,
    step,
    flush,
    packets,
    project,
    tick,
    start,
    mapCaret,
  };
}
test('Builder declines private Atlas links in saved drafts, edits and composed text', (t) => {
  const { a, b, packets, project, start, tick, flush } = pair(t);
  const path = '/garden/' + crypto.randomUUID() + '/crux/' + crypto.randomUUID();
  const linked = { ...project, body: 'Private\n[[' + path + ']]' };
  assert.equal(a.invite(linked), false);
  assert.equal(a.invite({ ...project, title: path }), false);
  assert.equal(packets.length, 0);
  start();
  assert.equal(a.setProject(linked), false);
  assert.match(a.state.notice, /Remove private links/);
  assert.equal(b.beginComposition('title'), true);
  assert.equal(b.finishComposition('title', path), false);
  tick();
  assert.equal(packets.length, 0);
  assert.equal(a.state.project.body, project.body);
  assert.equal(b.state.project.title, project.title);
  assert.equal(a.setProject({ ...project, body: 'See /garden/flowers' }), true);
  tick();
  flush();
  assert.equal(b.state.project.body, 'See /garden/flowers');
});

test('Only share content after approval, allow both editors and flush on explicit end', (t) => {
  const { a, b, step, flush, packets, project, tick } = pair(t);
  assert.ok(a.invite(project));
  assert.doesNotMatch(packets[0].data, /secret|private/i);
  step();
  assert.equal(b.setProject(project), false);
  assert.ok(b.join());
  assert.equal(b.setProject(project), false);
  flush();
  assert.equal(b.state.project.body, 'secret');
  assert.ok(a.state.host && !b.state.host);
  assert.ok(a.state.editing && b.state.editing);
  assert.ok(a.setProject({ ...project, title: 'Ours' }));
  assert.ok(b.setProject({ ...project, body: 'Published' }));
  assert.ok(a.state.pending && b.state.pending);
  tick();
  assert.equal(packets.length, 2);
  flush();
  for (const peer of [a, b]) {
    assert.equal(peer.state.project.title, 'Ours');
    assert.equal(peer.state.project.body, 'Published');
    assert.equal(peer.state.pending, false);
  }
  assert.ok(a.setProject({ ...project, body: 'Last change' }));
  a.stop();
  flush();
  assert.equal(b.state.phase, 'idle');
  assert.equal(b.state.project.body, 'Last change');
});
test('Busy and declined invitations disclose no text', (t) => {
  const { a, b, flush, project } = pair(t);
  b.busy = true;
  a.invite(project);
  flush();
  assert.equal(a.state.phase, 'idle');
  assert.equal(b.state.phase, 'idle');
  b.busy = false;
  a.invite(project);
  flush();
  b.stop();
  flush();
  assert.equal(b.state.project.body, '');
  assert.equal(a.state.phase, 'idle');
});
test('Reject broken and oversized drafts. Do not lose the local draft on disconnect', (t) => {
  const { a, b, flush, project, left } = pair(t);
  for (const invalid of [
    { body: 'x'.repeat(12001) },
    { body: '\ud800' },
    { title: 'y'.repeat(121) },
    { kind: 'art' },
    { kind: 'unknown' },
  ])
    assert.equal(a.invite({ ...project, ...invalid }), false);
  const art = {
    ...project,
    kind: 'art',
    body: Array(16).fill('0'.repeat(16)).join('\n'),
  };
  a.invite(art);
  flush();
  b.join();
  flush();
  assert.ok(a.setProject({ ...art, body: art.body.replace('0', '5') }));
  assert.equal(
    a.setProject({ ...art, body: art.body.replace('0', '9') }),
    false,
  );
  left.dispatchEvent(new Event('close'));
  assert.equal(a.state.phase, 'idle');
  assert.equal(a.state.project.body[0], '5');
});

test('Leaving immediately withdraws pending drafts and rejects misleading titles', (t) => {
  const { a, b, flush, project, packets } = pair(t);
  assert.equal(a.invite({ ...project, title: 'Receipt\u202etxt' }), false);
  a.invite(project);
  flush();
  b.join();
  flush();
  a.setProject({ ...project, body: 'pending' });
  a.dispose();
  assert.equal(
    packets.some(({ data }) => data.includes('pending')),
    false,
  );
  flush();
  assert.equal(b.state.phase, 'idle');
  assert.equal(b.state.project.body, project.body);
});

for (const kind of ['file', 'quiz', 'website']) {
  test(
    kind +
      ' preserves simultaneous text at one caret and multiple disjoint edits',
    (t) => {
      const { a, b, start, tick, step, flush, left, right } = pair(t);
      start({ kind, body: 'A💫B🌸C' });
      const set = (peer, body) =>
        assert.ok(peer.setProject({ ...peer.state.project, body }));
      set(a, 'A💫🐞B🌸C');
      set(b, 'A💫🐝B🌸C');
      tick();
      // Keep typing before our own packet is acknowledged.
      set(a, '1A💫🐞B🌸C');
      set(a, '1A💫🐞B🌸C2');
      set(b, 'A💫🐝BZ🌸C');
      tick();
      step(left);
      step(right);
      step(left);
      flush();
      for (const peer of [a, b]) {
        assert.equal(peer.state.project.body, '1A💫🐞🐝BZ🌸C2');
        assert.ok(!peer.state.pending && peer.state.editing);
      }
    },
  );
}

test('deleting a range leaves a collaborator’s concurrent insertion intact', (t) => {
  const { a, b, start, tick, flush, project } = pair(t);
  start();
  a.setProject({ ...project, body: 'st' });
  b.setProject({ ...project, body: 'sec[keep]ret' });
  tick();
  flush();
  for (const peer of [a, b]) assert.equal(peer.state.project.body, 's[keep]t');
});

test('independent pixels merge and conflicting colors have a visible deterministic winner', (t) => {
  const { a, b, start, tick, flush } = pair(t);
  const rows = Array(16).fill('0'.repeat(16)).join('\n');
  start({ kind: 'art', body: rows });
  a.setProject({ ...a.state.project, body: '450' + rows.slice(3) });
  b.setProject({ ...b.state.project, body: '067' + rows.slice(3) });
  tick();
  flush();
  for (const peer of [a, b]) {
    assert.equal(peer.state.project.body, '457' + rows.slice(3));
    assert.match(peer.state.notice, /same pixel/);
  }
});

test('closing with unacknowledged and unsent changes sends edits in order and releases timers', (t) => {
  const { a, b, start, tick, flush, project } = pair(t);
  start();
  a.setProject({ ...project, body: 'first' });
  tick();
  a.setProject({ ...project, body: 'second' });
  a.stop();
  flush();
  assert.equal(b.state.project.body, 'second');
  start();
  tick(10000);
  assert.equal(a.state.phase, 'active');
});

test('a missing acknowledgement cannot queue edits indefinitely or leak the next draft', (t) => {
  const { a, b, start, tick, flush, packets, project } = pair(t);
  start();
  a.setProject({ ...project, body: 'first' });
  tick();
  a.setProject({ ...project, body: 'unsynced' });
  tick(10000);
  assert.equal(a.state.phase, 'idle');
  assert.match(a.state.notice, /disconnected/);
  assert.equal(a.state.project.body, 'unsynced');
  assert.ok(!packets.some(({ data }) => data.includes('unsynced')));
  flush();
  assert.equal(b.state.project.body, 'first');
});

test('reject stale or malformed edits without changing the local draft or sending pending content', (t) => {
  const { a, b, start, tick, flush, packets, project } = pair(t);
  for (const [seq, patch] of [
    [4, []],
    [1, [[7, 1, 'oops']]],
    [
      1,
      [
        [2, 0, 'a'],
        [1, 1, 'b'],
      ],
    ],
    [1, [[0, 0, '\ud800']]],
    [1, [[0, 0, '[[/garden/' + crypto.randomUUID() + ']]']]],
  ]) {
    start();
    a.setProject({ ...project, body: 'local only' });
    b.setProject({ ...project, body: 'remote' });
    tick();
    const packet = packets.pop();
    const [, id] = JSON.parse(packet.data);
    a.setProject({ ...project, body: 'not for sharing' });
    packet.dst.dispatchEvent(
      new MessageEvent('message', {
        data: JSON.stringify([
          'edit',
          id,
          seq,
          0,
          JSON.stringify([[], patch]),
          true,
        ]),
      }),
    );
    assert.equal(a.state.phase, 'idle');
    assert.equal(a.state.project.body, 'not for sharing');
    assert.ok(!packets.some(({ data }) => data.includes('not for sharing')));
    flush();
  }
});

test('over-limit simultaneous edits retain each local draft and warn instead of silently truncating', (t) => {
  const { a, b, start, tick, flush, project } = pair(t);
  const body = 'x'.repeat(11999);
  start({ body });
  a.setProject({ ...project, body: 'A' + body });
  b.setProject({ ...project, body: body + 'B' });
  tick();
  flush();
  assert.equal(a.state.project.body, 'A' + body);
  assert.equal(b.state.project.body, body + 'B');
  for (const peer of [a, b]) {
    assert.equal(peer.state.phase, 'idle');
    assert.match(peer.state.notice, /disconnected/);
  }
});

test('the shared textarea uses normalized lines and UTF-16 selection offsets', (t) => {
  const { a, b, start, mapCaret } = pair(t);
  start({ body: 'a\r\nb\rc' });
  assert.equal(a.state.project.body, 'a\nb\nc');
  assert.equal(b.state.project.body, 'a\nb\nc');
  assert.equal(mapCaret('ab', '🌿ab', 1), 3);
  assert.equal(mapCaret('ab', 'a🌿b', 1), 1);
  assert.equal(mapCaret('abc', 'ac', 2), 1);
});

test('both replicas converge when typing continues across asymmetric queues', (t) => {
  const { a, b, start, tick, flush, step, left, right, packets } = pair(t);
  start({ body: 'Welcome' });
  let seed = 145;
  function pick(limit) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((limit * seed) / 4294967296);
  }
  for (let cycle = 0; cycle < 100; cycle++) {
    for (let n = 0; n < 8; n++) {
      const peer = pick(2) ? a : b;
      const body = Array.from(peer.state.project.body);
      const at = pick(body.length + 1);
      body.splice(at, pick(3), ['🍃', 'a', 'e', '', '✨'][pick(5)]);
      assert.ok(
        peer.setProject({ ...peer.state.project, body: body.join('') }),
      );
      tick();
      for (const to of [left, right])
        if (pick(2) && packets.some(({ dst }) => dst === to)) step(to);
    }
    flush();
    assert.ok(a.state.editing && b.state.editing);
    assert.equal(a.state.project.body, b.state.project.body);
    assert.ok(!a.state.pending && !b.state.pending);
  }
});

test('an old approval cannot open a new draft or disclose owner-only fields', (t) => {
  const { a, b, project, left, step, flush, packets } = pair(t);
  const draft = { ...project, grant: 'owner-only', path: '/private/location' };
  a.invite(draft);
  const old = JSON.parse(packets[0].data)[1];
  step();
  a.stop();
  flush();
  a.invite(draft);
  step();
  left.dispatchEvent(
    new MessageEvent('message', { data: JSON.stringify(['accept', old, 2]) }),
  );
  assert.equal(packets.length, 0);
  assert.equal(a.state.phase, 'asking');
  b.join();
  step();
  assert.equal(packets.length, 1);
  assert.doesNotMatch(packets[0].data, /owner-only|private\/location/);
  flush();
  assert.equal(b.state.project.body, 'secret');
});

test('rate limit withdraws an invitation to edit without flushing private changes', (t) => {
  const { a, left, project, start, packets } = pair(t);
  start();
  a.setProject({ ...project, body: 'local only' });
  for (let i = 0; i < 33; i++)
    left.dispatchEvent(new MessageEvent('message', { data: '[]' }));
  assert.equal(a.state.phase, 'idle');
  assert.equal(a.state.project.body, 'local only');
  assert.ok(!packets.some(({ data }) => data.includes('local only')));
});

test('an IME commits against the original selection without erasing remote input', (t) => {
  const { a, b, project, start, tick, flush, packets } = pair(t);
  start({ body: 'left right' });
  a.setProject({ ...a.state.project, title: 'Notes' });
  tick();
  assert.ok(a.beginComposition('body'));
  assert.equal(a.setProject({ ...project, body: 'left yo right' }), false);
  flush();
  assert.ok(a.state.pending);
  b.setProject({ ...b.state.project, body: 'left 新 right!' });
  tick();
  flush();
  assert.equal(packets.length, 0);
  assert.ok(a.finishComposition('body', 'left 好 right'));
  tick();
  flush();
  for (const peer of [a, b]) {
    assert.equal(peer.state.project.body, 'left 好 新 right!');
    assert.equal(peer.state.project.title, 'Notes');
    assert.equal(peer.state.pending, false);
  }
});

test('full 12,000-unit drafts and escape-heavy updates fit the packet cap and apply atomically', (t) => {
  const { a, b, packets, start, step, tick, flush, project } = pair(t);
  const initial = { title: '"'.repeat(120), body: '\\'.repeat(12000) };
  start(initial);
  assert.equal(b.state.project.body, initial.body);
  const updated = {
    ...project,
    title: '\\'.repeat(120),
    body: '"'.repeat(12000),
  };
  assert.ok(a.setProject(updated));
  tick();
  assert.ok(packets.length > 1);
  assert.ok(packets.every(({ data }) => data.length <= 25000));
  step();
  assert.equal(b.state.project.body, initial.body);
  assert.equal(a.state.pending, true);
  flush();
  assert.equal(b.state.project.body, updated.body);
  assert.equal(b.state.project.title, updated.title);
  assert.equal(a.state.pending, false);
});
test('a missing chunk rejects the entire edit and preserves both local drafts', (t) => {
  const { a, b, start, tick, flush, packets, project } = pair(t);
  start();
  const body = '🫧'.repeat(6000);
  a.setProject({ ...project, body });
  tick();
  packets.shift();
  flush();
  assert.equal(b.state.phase, 'idle');
  assert.equal(b.state.project.body, project.body);
  assert.equal(a.state.project.body, body);
});

test('The accessible Library review identifies every changed music step and pixel', () => {
  const { createElement } = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const result = buildSync({
    entryPoints: [join(__dirname, '../src/AtlasInvitation.tsx')],
    write: false,
    bundle: true,
    packages: 'external',
    jsx: 'automatic',
    format: 'cjs',
  });
  const mod = {};
  runInNewContext(result.outputFiles[0].text, { module: mod, require });
  function review(kind, pattern = '0'.repeat(16)) {
    const rows = Array(kind === 'music' ? 8 : 16).fill('0'.repeat(16));
    rows[1] = pattern;
    const html = renderToStaticMarkup(createElement(mod.exports.ProjectSnapshot, {
      kind, body: rows.join('\n'), voice: 'bell',
    }));
    const description = html.match(/role="img" aria-describedby="([^"]+)"/)[1];
    return html.split('id="' + description + '">')[1].split('</span>')[0];
  }
  assert.equal(review('music'), 'No notes.');
  assert.equal(review('music', '1000000000000001'), 'Row 2, steps 1, 16.');
  assert.equal(review('art'), 'Blank drawing.');
  assert.equal(review('art', '0500000000000007'), 'Row 2, columns 2 Sky, 16 Lime.');
});
