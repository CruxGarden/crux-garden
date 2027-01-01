const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { visitHistory, maxVisitBytes } = require('./visit-history.cjs');

const profile = 'a'.repeat(64);
const save = {
  op: 'save',
  title: 'Sunday lunch',
  lines: [
    { mine: true, body: 'Hi!\n🌱', at: 1760000000000 },
    { mine: false, body: 'こんにちは', at: 1760000001000 },
  ],
};
const list = { op: 'list' };

function fixture(t) {
  const base = fs.mkdtempSync(join(tmpdir(), 'home-visits-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const home = join(base, 'Home-v1');
  fs.mkdirSync(home);
  const directory = join(home, 'visits');
  const command = (input) => visitHistory(home, profile, input);
  return { base, home, directory, command };
}

test('only explicit saves persist and list reveals metadata for this profile', (t) => {
  const { home, directory, command } = fixture(t);
  assert.deepEqual(command(list), [200, { items: [] }]);
  assert.deepEqual(fs.readdirSync(home), []);
  t.mock.timers.enable({ apis: ['Date'], now: 1700000000000 });
  const [status, { id }] = command(save);
  assert.equal(status, 200);
  t.mock.timers.tick(1000);
  const [, { id: second }] = command({ ...save, title: 'Again' });
  assert.deepEqual(command(list), [
    200,
    {
      items: [
        { id: second, title: 'Again', at: 1700000001000, count: 2 },
        { id, title: save.title, at: 1700000000000, count: 2 },
      ],
    },
  ]);
  const other = (input) => visitHistory(home, 'b'.repeat(64), input);
  assert.deepEqual(other(list), [200, { items: [] }]);
  assert.deepEqual(other({ op: 'open', id }), [404]);
  assert.deepEqual(other({ op: 'delete', id }), [404]);
  assert.deepEqual(command({ op: 'open', id }), [200, { lines: save.lines }]);
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(directory).mode & 0o077, 0);
    assert.equal(fs.statSync(join(directory, id)).mode & 0o077, 0);
  }
  assert.deepEqual(command({ op: 'delete', id }), [200, { ok: true }]);
  assert.deepEqual(command({ op: 'open', id }), [404]);
  assert.deepEqual(command({ op: 'delete', id }), [404]);
  assert.deepEqual(fs.readdirSync(directory), [second]);
});

test('retrying a lost save reply finds one private copy and cannot replace it', (t) => {
  const { home, command } = fixture(t);
  const attempt = { ...save, nonce: 'd'.repeat(32) };
  const [status, result] = command(attempt);
  assert.equal(status, 200);
  const { id } = result;
  assert.notEqual(id, attempt.nonce);
  const original = command(list);
  assert.deepEqual(command(attempt), [200, { id }]);
  assert.deepEqual(command({ ...attempt, title: 'Another' }), [409]);
  assert.deepEqual(command({ ...attempt, lines: save.lines.slice(1) }), [409]);
  assert.deepEqual(command(list), original);
  assert.deepEqual(command({ op: 'open', id }), [200, { lines: save.lines }]);
  const other = (input) => visitHistory(home, 'b'.repeat(64), input);
  const [otherStatus, { id: otherId }] = other(attempt);
  assert.equal(otherStatus, 200);
  assert.notEqual(otherId, id);
  assert.deepEqual(other({ op: 'open', id }), [404]);
  assert.deepEqual(command({ op: 'open', id: otherId }), [404]);
  assert.deepEqual(command({ op: 'delete', id }), [200, { ok: true }]);
  assert.deepEqual(command(list), [200, { items: [] }]);
  assert.deepEqual(other({ op: 'open', id: otherId }), [
    200,
    { lines: save.lines },
  ]);
});

test('visit commands reject arbitrary paths, extra data and invalid lines before writing', (t) => {
  const { home, command } = fixture(t);
  for (const malformed of [
    { op: 'open', id: '../files.db' },
    { op: 'delete', id: ['a'.repeat(32)] },
    { op: 'list', path: '/' },
    { ...save, token: 'ignored?' },
    { ...save, nonce: '../files.db' },
    { ...save, nonce: null },
    { ...save, nonce: 'a'.repeat(32), path: '/' },
    { ...save, title: ' ' },
    { ...save, title: 'a'.repeat(81) },
    { ...save, lines: [] },
    { ...save, lines: Array(201).fill(save.lines[0]) },
    { ...save, lines: [null] },
    ...[
      { mine: 1 },
      { at: -1 },
      { at: 9e15 },
      { at: 1.5 },
      { body: '\n' },
      { body: 'a'.repeat(2001) },
      { url: '/files.db' },
      { alias: null },
      { alias: 'Guest', id: 'secret' },
      { alias: 'A'.repeat(25) },
      { alias: 'Name\nOther' },
      { alias: 'Name ' },
    ].map((change) => ({
      ...save,
      lines: [{ ...save.lines[0], ...change }],
    })),
  ])
    assert.deepEqual(command(malformed), [400]);
  assert.deepEqual(fs.readdirSync(home), []);
});

test('an explicit group save retains public aliases only in the private transcript', (t) => {
  const { command } = fixture(t);
  const lines = save.lines.map((line, i) => ({
    ...line,
    alias: ['Willow', 'Sky'][i],
  }));
  const [status, { id }] = command({ ...save, lines });
  assert.equal(status, 200);
  assert.equal(JSON.stringify(command(list)).includes('Willow'), false);
  assert.deepEqual(command({ op: 'open', id }), [200, { lines }]);
  assert.equal(command({ op: 'delete', id })[0], 200);
  assert.deepEqual(command({ op: 'open', id }), [404]);
});

test('the request limit fits a full transcript even after JSON escaping', (t) => {
  const { command } = fixture(t);
  const lines = Array(200).fill({
    mine: false,
    body: '\u0001'.repeat(2000),
    at: 0,
  });
  const input = { ...save, title: '🌱'.repeat(40), lines };
  assert.ok(Buffer.byteLength(JSON.stringify(input)) <= maxVisitBytes);
  const [, { id }] = command(input);
  assert.deepEqual(command({ op: 'open', id }), [200, { lines }]);
});

test('visit files and folders cannot redirect reads, writes or deletion', (t) => {
  const { base, directory, command } = fixture(t);
  const outside = join(base, 'outside');
  fs.mkdirSync(outside);
  fs.symlinkSync(outside, directory, 'junction');
  assert.throws(() => command(save));
  assert.throws(() => command(list));
  assert.deepEqual(fs.readdirSync(outside), []);
  fs.unlinkSync(directory);
  const [, { id }] = command(save);
  const file = join(directory, id);
  const target = join(outside, id);
  fs.renameSync(file, target);
  const original = fs.readFileSync(target);
  for (const link of process.platform === 'win32'
    ? [fs.linkSync]
    : [fs.linkSync, fs.symlinkSync]) {
    link(target, file);
    assert.throws(() => command({ op: 'open', id }));
    assert.throws(() => command({ op: 'delete', id }));
    assert.deepEqual(fs.readFileSync(target), original);
    fs.unlinkSync(file);
  }
});

test('saved visit has one private address and rejects a changed placement', (t) => {
  const { directory, command } = fixture(t);
  const [, { id }] = command(save);
  const file = join(directory, id);
  const [header, lines] = fs.readFileSync(file, 'utf8').split('\n');
  const { profile, record } = JSON.parse(header);
  assert.equal(
    record.address,
    '/garden/' + record.dimension.sourceId + '/crux/' + record.crux.id,
  );
  assert.equal(record.dimension.targetId, record.crux.id);
  assert.equal(record.crux.kind, 'saved-visit');
  record.dimension.sourceId = require('node:crypto').randomUUID();
  fs.writeFileSync(file, JSON.stringify({ profile, record }) + '\n' + lines);
  assert.throws(() => command({ op: 'open', id }));
  fs.writeFileSync(
    file,
    JSON.stringify({ ...record.value, profile }) + '\n' + lines,
  );
  assert.deepEqual(command({ op: 'open', id }), [200, { lines: save.lines }]);
});
test('the mobile archive fixture uses the same private API contract', () => {
  const {
    garden,
    record,
  } = require('../../../tools/home-runtime/portable-content.json');
  const { readPortableContent } = require('./content-graph.cjs');
  assert.deepEqual(readPortableContent(garden, record, 'saved-visit'), {
    parent: garden.id,
    id: record.crux.id,
    value: record.value,
  });
});
