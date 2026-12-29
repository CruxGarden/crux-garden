const { test } = require('node:test');
const assert = require('node:assert/strict');
const { join } = require('node:path');
const { buildSync } = require('esbuild');
const { runInNewContext } = require('node:vm');

const exportsOfModule = {};
const script = buildSync({
  entryPoints: [join(__dirname, '../src/sharedProject.ts')],
  write: false,
  format: 'cjs',
}).outputFiles[0].text;
runInNewContext(script, {
  module: exportsOfModule,
  performance,
  crypto,
  window: Object.assign(new EventTarget(), { setTimeout, clearTimeout }),
});
const { SharedProject } = exportsOfModule.exports;

function pair(t) {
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
  });
  const step = () => {
    const { dst, data } = packets.shift();
    dst.dispatchEvent(new MessageEvent('message', { data }));
  };
  const flush = () => {
    while (packets.length) step();
  };
  const project = { title: 'Keep private', body: 'secret', kind: 'file' };
  return { a, b, right, left, step, flush, packets, project };
}
test('Only share a draft after approval. Flush edits on handoff and end', (t) => {
  const { a, b, step, flush, packets, project } = pair(t);
  assert.ok(a.invite(project));
  assert.doesNotMatch(packets[0].data, /secret|private/);
  step();
  assert.ok(b.join());
  flush();
  assert.equal(b.state.project.body, 'secret');
  assert.equal(b.setProject(project), false);
  assert.ok(a.setProject({ ...project, body: 'Final before handoff' }));
  assert.ok(a.pass());
  assert.equal(a.setProject(project), false);
  assert.equal(b.setProject(project), false);
  step();
  assert.ok(a.state.passing);
  assert.equal(b.state.project.body, 'Final before handoff');
  assert.ok(b.setProject({ ...project, body: 'Next turn' }));
  assert.ok(b.pass());
  flush();
  assert.ok(a.state.editing);
  assert.equal(a.state.project.body, 'Next turn');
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
