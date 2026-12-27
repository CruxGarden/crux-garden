'use strict';
const assert = require('node:assert/strict');
const { generateKeyPairSync } = require('node:crypto');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { visitContacts } = require('./visit-contacts.cjs');

const profile = 'a'.repeat(64);
const list = { op: 'listGroups' };
const create = (members, name = 'Family') => ({
  op: 'createGroup',
  name,
  members,
});
const remove = (id) => ({ op: 'removeGroup', id });
function fixture(t) {
  const home = fs.mkdtempSync(join(tmpdir(), 'home-groups-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const directory = join(home, 'visit-contacts');
  const run = visitContacts(home, profile);
  function save(
    name,
    card = generateKeyPairSync('ed25519').publicKey.export({ format: 'jwk' }).x,
  ) {
    const [status, { id }] = run({ op: 'offer', name });
    assert.equal(status, 200);
    assert.deepEqual(run({ op: 'save', id, card }), [200, { ok: true }]);
    return { id, name };
  }
  return { run, home, directory, save };
}

test('a private owner can save an ordered group without issuing invitations or sharing contact details', (t) => {
  const { run, home, directory, save } = fixture(t);
  assert.deepEqual(run(list), [200, { items: [] }]);
  assert.deepEqual(fs.readdirSync(home), []);
  const b = save('Birch'),
    c = save('Cedar');
  const members = [c.id, b.id];
  const meeting = {
    origin: 'fixture',
    ring: assert.fail,
    exchange: assert.fail,
    cancel: assert.fail,
  };
  const managed = visitContacts(home, profile, meeting);
  const [status, group] = managed(create(members, '  Cafe\u0301  '));
  assert.equal(status, 200);
  assert.match(group.id, /^[a-f0-9]{32}$/);
  assert.deepEqual(group, { id: group.id, name: 'Café', members: [c, b] });
  const file = join(directory, group.id + '.group');
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), {
    id: group.id,
    profile,
    name: 'Café',
    members,
  });
  if (process.platform !== 'win32')
    assert.equal(fs.statSync(file).mode & 0o077, 0);
  assert.deepEqual(visitContacts(home, profile)(list), [
    200,
    { items: [group] },
  ]);
  assert.deepEqual(managed(create(members, 'CAFÉ')), [409]);
  assert.equal(run({ op: 'list' })[1].items.length, 2);
  assert.deepEqual(
    managed({ op: 'ring', id: group.id }, new AbortController().signal),
    [404],
  );
  const other = visitContacts(home, 'b'.repeat(64));
  assert.deepEqual(other(list), [200, { items: [] }]);
  assert.deepEqual(other(create(members)), [404]);
  assert.deepEqual(other(remove(group.id)), [404]);
  assert.deepEqual(managed(remove(group.id)), [200, { ok: true }]);
  assert.deepEqual(run(remove(group.id)), [404]);
  assert.deepEqual(run(list), [200, { items: [] }]);
  assert.equal(run({ op: 'list' })[1].items.length, 2);
});

test('only 2–7 distinct saved relationships can be included and extra permission fields are refused', (t) => {
  const { run, save, directory } = fixture(t);
  const ids = Array.from({ length: 8 }, (_, i) => save('Friend ' + i).id);
  const members = ids.slice(0, 2);
  const [, offer] = run({ op: 'offer', name: 'Pending' });
  for (const input of [
    { ...list, path: '/' },
    remove('../unsafe'),
    { ...remove(ids[0]), ring: true },
    create([]),
    create([ids[0]]),
    create(ids),
    create([ids[0], ids[0]]),
    create('invalid'),
    create([ids[0], null]),
    create([ids[0], '../unsafe']),
    create(members, '  '),
    create(members, 'x'.repeat(65)),
    create(members, 'a\u202eb'),
    create(members, '\u200b'),
    create(members, '\u200eabc'),
    create(members, '\u0000'),
    create(members, 12),
    create(members, '\ud800'),
    { ...create(members), ring: true },
    { ...create(members), owner: ids[2] },
  ])
    assert.deepEqual(run(input), [400]);
  assert.deepEqual(run(create([ids[0], offer.id])), [404]);
  assert.deepEqual(run(create([ids[0], 'f'.repeat(32)])), [404]);
  const { peer } = JSON.parse(fs.readFileSync(join(directory, ids[0]), 'utf8'));
  const alias = save('Other name', peer);
  assert.deepEqual(run(create([ids[0], alias.id])), [400]);
  assert.deepEqual(run(list), [200, { items: [] }]);
  assert.equal(run(create(ids.slice(0, 7)))[0], 200);
});

test('forgetting a contact removes whole affected groups, including after restart and re-pairing', (t) => {
  const { run, home, directory, save } = fixture(t);
  const a = save('Ash'),
    b = save('Birch'),
    c = save('Cedar');
  const [, first] = run(create([a.id, b.id], 'Morning'));
  const [, second] = run(create([c.id, a.id, b.id], 'Dinner'));
  const [, other] = run(create([a.id, c.id], 'Walk'));
  assert.deepEqual(visitContacts(home, profile)({ op: 'forget', id: b.id }), [
    200,
    { ok: true },
  ]);
  assert.deepEqual(run(list), [200, { items: [other] }]);
  for (const group of [first, second])
    assert.equal(fs.existsSync(join(directory, group.id + '.group')), false);
  const replacement = save('Birch');
  assert.notEqual(replacement.id, b.id);
  assert.deepEqual(run(create([a.id, b.id])), [404]);
  assert.deepEqual(run(list), [200, { items: [other] }]);
});

test('an interrupted cleanup or a new contact with an old label cannot partially restore membership', (t) => {
  const { run, home, directory, save } = fixture(t);
  const a = save('Ash'),
    b = save('Birch'),
    c = save('Cedar');
  const [, group] = run(create([a.id, b.id, c.id]));
  const file = join(directory, group.id + '.group');
  const stage = file + '.initial-' + require('node:crypto').randomUUID();
  fs.mkdirSync(stage, { mode: 0o700 });
  fs.linkSync(file, join(stage, 'value'));
  assert.deepEqual(visitContacts(home, profile)(list), [
    200,
    { items: [group] },
  ]);
  assert.equal(fs.existsSync(stage), false);
  // Simulate losing power after erasing the relationship, before group cleanup.
  fs.unlinkSync(join(directory, b.id));
  const replacement = save('Birch');
  assert.deepEqual(visitContacts(home, profile)(list), [200, { items: [] }]);
  assert.equal(run(create([a.id, replacement.id, c.id]))[0], 200);
  assert.equal(run(list)[1].items.length, 1);
});

test('a redirected group cannot leak records or block forgetting a member', (t) => {
  const { run, home, directory, save } = fixture(t);
  const a = save('Ash'),
    b = save('Birch');
  const [, group] = run(create([a.id, b.id]));
  const outside = join(home, 'untouched');
  const redirected = 'd'.repeat(32);
  const contents = JSON.stringify({
    profile,
    id: redirected,
    name: 'Private',
    members: [a.id, b.id],
  });
  fs.writeFileSync(outside, contents, { mode: 0o600 });
  fs.linkSync(outside, join(directory, redirected + '.group'));
  assert.throws(() => run(list));
  assert.throws(() => run(remove(redirected)));
  assert.deepEqual(run({ op: 'forget', id: b.id }), [200, { ok: true }]);
  assert.equal(fs.existsSync(join(directory, group.id + '.group')), false);
  assert.equal(fs.readFileSync(outside, 'utf8'), contents);
  assert.deepEqual(run({ op: 'list' }), [200, { items: [a] }]);
});

// With a fresh Home runtime, exercise the owner boundary and actual backup
// pipeline. No configured device, cloud account or mounted drive is used.
const runtime = process.env.HOME_RUNTIME;
test(
  'only a personal owner can use groups and a backup never transfers them',
  {
    skip: !runtime,
  },
  async (t) => {
    const { startHome } = require(join(runtime, 'home.cjs'));
    const { driveStore, backup, restore } = require('./home-backup.cjs');
    const base = fs.mkdtempSync(join(tmpdir(), 'owner-groups-'));
    t.after(() => fs.rmSync(base, { recursive: true, force: true }));
    function directory(name) {
      const path = join(base, name);
      fs.mkdirSync(path);
      return path;
    }
    function post(home, body, token) {
      const { origin, hash } = new URL(home.url);
      return fetch(origin + '/api/visit-contacts', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + (token ?? hash.slice(1)),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });
    }
    const original = directory('owner');
    const home = await startHome(runtime, original);
    const group = create([], 'Private fixture group');
    let id;
    try {
      for (const name of ['Ash', 'Birch']) {
        const offer = await (await post(home, { op: 'offer', name })).json();
        const card = generateKeyPairSync('ed25519').publicKey.export({
          format: 'jwk',
        }).x;
        assert.equal(
          (await post(home, { op: 'save', id: offer.id, card })).status,
          200,
        );
        group.members.push(offer.id);
      }
      assert.equal((await post(home, group, 'wrong')).status, 401);
      const result = await post(home, group);
      assert.equal(result.status, 200);
      id = (await result.json()).id;
      assert.equal((await (await post(home, list)).json()).items[0].id, id);
    } finally {
      await home.close();
    }
    for (const mode of ['device', 'demo']) {
      const blocked = await startHome(runtime, directory(mode), {
        [mode]: true,
      });
      try {
        for (const op of [list, group, remove(id)])
          assert.equal((await post(blocked, op)).status, 403);
      } finally {
        await blocked.close();
      }
    }
    const store = await driveStore(directory('drive'));
    const job = {
      directory: original,
      passphrase: 'only synthetic test contents',
      store,
    };
    const saved = await backup(job);
    const restored = join(base, 'restored');
    await restore({ ...job, directory: restored, id: saved.id });
    assert.ok(fs.existsSync(join(original, 'visit-contacts', id + '.group')));
    assert.ok(!fs.existsSync(join(restored, 'visit-contacts')));
    assert.deepEqual(visitContacts(restored, home.profile)(list), [
      200,
      { items: [] },
    ]);
  },
);
