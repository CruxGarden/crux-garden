'use strict';
const assert = require('node:assert/strict');
const { generateKeyPairSync } = require('node:crypto');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const test = require('node:test');
const { openPeople } = require('./people.cjs');
const { visitContacts } = require('./visit-contacts.cjs');

const profile = 'a'.repeat(64);
function save(run, name) {
  const card = generateKeyPairSync('ed25519').publicKey.export({
    format: 'jwk',
  }).x;
  const [, { id }] = run({ op: 'offer', name });
  assert.deepEqual(run({ op: 'save', id, card }), [200, { ok: true }]);
  return { id, name };
}
function group(run) {
  const a = save(run, 'Ash');
  const b = save(run, 'Beech');
  const [status, item] = run({
    op: 'createGroup',
    name: 'Walk',
    members: [b.id, a.id],
  });
  assert.equal(status, 200);
  assert.deepEqual(item.members, [b, a]);
  return item;
}
function fixture(t) {
  const root = fs.mkdtempSync(join(tmpdir(), 'visit-graph-'));
  let index = openPeople(root);
  const admin = index.control({ op: 'create', name: 'Robin', pin: '642057' });
  const db = new DatabaseSync(join(root, 'Profiles-v1', 'people.db'), {
    readOnly: true,
  });
  t.after(() => {
    db.close();
    index.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  function open({ directory, ticket, id }) {
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const person = index.session(directory, ticket);
    person.confirm(id === admin.id ? profile : 'b'.repeat(64));
    const book = person.visitContacts;
    const run = visitContacts(
      directory,
      id === admin.id ? profile : 'b'.repeat(64),
      { ring: assert.fail, exchange: assert.fail, cancel() {} },
      undefined,
      false,
      book,
    );
    return { run, person, book };
  }
  const child = () =>
    open(
      index.control({
        op: 'create',
        name: 'Sky',
        role: 'child',
        pin: '958304',
        authorizer: admin.id,
        pinForCurrent: '642057',
      }),
    );
  function restart() {
    index.close();
    index = openPeople(root);
    return open(index.control({ op: 'unlock', id: admin.id, pin: '642057' }));
  }
  const file = (id) => join(admin.directory, 'visit-contacts', id);
  const links = () =>
    db
      .prepare(
        "SELECT COUNT(*) AS n FROM dimensions WHERE type='graft' AND kind='visit-member' AND deleted IS NULL",
      )
      .get().n;
  return { ...open(admin), file, admin, child, restart, db, links };
}

test('only labels and ordered member IDs enter the profile graph, with no grants or remote activity', (t) => {
  const { run, file, db, admin, links, restart } = fixture(t);
  const item = group(run);
  assert.equal(fs.existsSync(file(item.id + '.group')), false);
  const { id } = item.members[0];
  const credential = JSON.parse(fs.readFileSync(file(id), 'utf8'));
  assert.equal(credential.name, undefined);
  const pass = {
    format: 'crux-family-relay-1',
    address: 'turns:relay.example:443',
    user: '3'.repeat(32),
    credential: '4'.repeat(64),
    expires: Math.floor(Date.now() / 1000) + 1000,
  };
  assert.equal(run({ op: 'attachRelay', id, pass })[0], 200);
  const { proof } = run({
    op: 'seal',
    id,
    invitation: null,
    code: 'Y29kZQ==',
  })[1];
  const content = JSON.stringify(db.prepare('SELECT * FROM store').all());
  for (const secret of [
    credential.own.d,
    credential.own.x,
    credential.peer,
    pass.credential,
    pass.address,
    proof,
  ])
    assert.ok(secret && !content.includes(secret));
  const rows = db
    .prepare(
      `SELECT c.id, s.value FROM cruxes c JOIN dimensions d ON d.target_id=c.id
    JOIN store s ON s.crux_id=c.id WHERE d.source_id=? AND d.type='garden' AND d.deleted IS NULL
    AND c.kind IN ('visit-contact','visit-group') AND c.visibility='private' AND c.discoverable=0
    AND s.mode='protected'`,
    )
    .all(admin.id);
  assert.equal(rows.length, 3);
  const values = new Map(
    rows.map(({ id, value }) => [id.replaceAll('-', ''), JSON.parse(value)]),
  );
  for (const member of item.members)
    assert.deepEqual(values.get(member.id), { name: member.name });
  assert.deepEqual(
    values.get(item.id).members.map((x) => x.replaceAll('-', '')),
    item.members.map((x) => x.id),
  );
  assert.equal(links(), 2);
  const next = restart().run;
  assert.deepEqual(next({ op: 'listGroups' }), [200, { items: [item] }]);
  assert.deepEqual(next({ op: 'removeGroup', id: item.id }), [
    200,
    { ok: true },
  ]);
  assert.equal(links(), 0);
  assert.equal(next({ op: 'list' })[1].items.length, 2);
});

test('profile switch revokes prior sessions, and forget removes approval before re-pairing', (t) => {
  const { run, book, child, admin, restart } = fixture(t);
  const item = group(run);
  const other = child();
  assert.deepEqual(run({ op: 'list' }), [403]);
  assert.throws(() => book.groups(), /Locked/);
  assert.deepEqual(other.run({ op: 'listGroups' }), [200, { items: [] }]);
  assert.deepEqual(other.run({ op: 'removeGroup', id: item.id }), [404]);
  const { id } = save(other.run, 'Ash');
  assert.throws(() =>
    other.book.saveGroup('5'.repeat(32), 'Foreign', [id, item.members[0].id]),
  );
  assert.deepEqual(other.book.groups(), []);
  assert.ok(
    other.person.settings({
      op: 'approveContact',
      authorizer: admin.id,
      pin: '642057',
      contact: id,
      approved: true,
    }).ok,
  );
  assert.ok(other.person.approved(id));
  assert.equal(other.run({ op: 'forget', id })[0], 200);
  assert.equal(other.person.approved(id), false);
  const replacement = save(other.run, 'Ash');
  assert.notEqual(replacement.id, id);
  assert.equal(other.person.approved(replacement.id), false);
  assert.deepEqual(restart().run({ op: 'listGroups' }), [
    200,
    { items: [item] },
  ]);
});

test('existing private files adopt their IDs, and losing a credential never retargets a group', (t) => {
  const { run, admin, file, links, book, restart } = fixture(t);
  const item = group(visitContacts(admin.directory, profile));
  const path = file(item.id + '.group');
  assert.ok(fs.existsSync(path));
  assert.deepEqual(run({ op: 'listGroups' }), [200, { items: [item] }]);
  assert.equal(fs.existsSync(path), false);
  assert.equal(links(), 2);
  const [first, second] = item.members;
  fs.unlinkSync(file(first.id));
  save(run, first.name);
  assert.deepEqual(run({ op: 'listGroups' }), [200, { items: [] }]);
  assert.equal(run({ op: 'forget', id: second.id })[0], 200);
  assert.equal(links(), 0);
  assert.equal(book.label(second.id), undefined);
  assert.deepEqual(restart().book.groups(), []);
});

test('a credential write failure rolls back the label and an uncommitted key remains inert', (t) => {
  const { book, run, file } = fixture(t);
  const { id } = save(run, 'Birch');
  const orphan = '6'.repeat(32);
  assert.throws(
    () =>
      book.save(orphan, 'Uncommitted', () => {
        const entry = JSON.parse(fs.readFileSync(file(id), 'utf8'));
        fs.writeFileSync(
          file(orphan),
          JSON.stringify({ ...entry, id: orphan }),
          { mode: 0o600 },
        );
        throw Error('Interrupted');
      }),
    /Interrupted/,
  );
  assert.equal(book.label(orphan), undefined);
  assert.deepEqual(run({ op: 'list' })[1].items, [{ id, name: 'Birch' }]);
  assert.deepEqual(
    run({ op: 'seal', id: orphan, invitation: null, code: 'Y29kZQ==' }),
    [404],
  );
});

const runtime = process.env.HOME_RUNTIME ?? process.env.FILES_API;
test(
  'profile recovery excludes installation contacts, groups and Visit credentials',
  { skip: !runtime },
  async (t) => {
    const { startHome } = require('./home.cjs');
    const { backup, restore, driveStore } = require('./home-backup.cjs');
    const root = fs.mkdtempSync(join(tmpdir(), 'visit-restore-'));
    const index = openPeople(root);
    t.after(() => {
      index.close();
      fs.rmSync(root, { recursive: true, force: true });
    });
    const { directory, ticket } = index.control({
      op: 'create',
      name: 'Robin',
      pin: '642057',
    });
    fs.mkdirSync(directory, { mode: 0o700 });
    const person = index.session(directory, ticket);
    const owner = await startHome(runtime, directory, { person });
    let excluded;
    try {
      const run = visitContacts(
        directory,
        owner.profile,
        undefined,
        undefined,
        false,
        person.visitContacts,
      );
      const member = save(run, 'Private address book label');
      const other = save(run, 'Another private address book label');
      const [, item] = run({
        op: 'createGroup',
        name: 'Private address book group',
        members: [member.id, other.id],
      });
      const entry = JSON.parse(
        fs.readFileSync(join(directory, 'visit-contacts', member.id), 'utf8'),
      );
      excluded = [
        member.id,
        member.name,
        other.name,
        item.id,
        item.name,
        entry.own.d,
        entry.own.x,
        entry.peer,
      ];
    } finally {
      await owner.close();
    }
    const drive = join(root, 'drive');
    fs.mkdirSync(drive);
    const job = {
      directory,
      store: await driveStore(drive),
      passphrase: 'disposable recovery phrase',
    };
    const { id } = await backup(job);
    const dest = join(root, 'recovered');
    await restore({ ...job, id, directory: dest });
    assert.ok(!fs.existsSync(join(dest, 'visit-contacts')));
    assert.ok(!fs.existsSync(join(dest, 'Profiles-v1')));
    for (const file of fs.readdirSync(dest, {
      recursive: true,
      withFileTypes: true,
    })) {
      if (!file.isFile()) continue;
      const bytes = fs.readFileSync(join(file.parentPath, file.name));
      for (const secret of excluded)
        assert.ok(secret && !bytes.includes(secret));
    }
  },
);
