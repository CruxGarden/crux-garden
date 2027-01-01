const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { join, resolve } = require('node:path');
const { openSharedFolder } = require('./shared-folder.cjs');

const runtime = resolve(process.env.FILES_API || '../api/build/local-runtime');
const alex = { id: 'first-private-id', name: 'Alex' };
const kim = { id: 'second-private-id', name: 'Kim' };

async function fixture(t) {
  const directory = fs.mkdtempSync(
    join(require('node:os').tmpdir(), 'shared-'),
  );
  const owners = [];
  t.after(async () => {
    for (const owner of owners) await owner.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });
  async function open() {
    const owner = await openSharedFolder({ runtime, directory });
    owners.push(owner);
    return owner;
  }
  const owner = await open();
  const root = await owner.run({ op: 'list' }, alex);
  assert.ifError(root.error);
  assert.deepEqual(root.rows, []);
  assert.equal(root.folder.parent, null);
  return { owner, root, directory, open };
}

test('shared identities, attribution and verified note bytes survive switching people and reopening', async (t) => {
  const { owner, root, open } = await fixture(t);
  const folder = await owner.run(
    {
      op: 'folder',
      id: root.folder.id,
      title: 'Plans',
      revision: root.revision,
    },
    alex,
  );
  assert.ifError(folder.error);
  const id = folder.rows[0].id;
  assert.deepEqual(folder.rows, [
    { id, title: 'Plans', kind: 'folder', by: 'Alex' },
  ]);
  const created = await owner.run(
    { op: 'note', id, title: 'Today', text: '🌱', revision: folder.revision },
    alex,
  );
  assert.ifError(created.error);
  assert.deepEqual(created.folder, {
    id,
    title: 'Plans',
    parent: root.folder.id,
  });
  assert.deepEqual(created.note, {
    id: created.rows[0].id,
    title: 'Today',
    text: '🌱',
    by: 'Alex',
  });
  assert.equal(created.rows[0].kind, 'note');
  assert.ok(!JSON.stringify(created).includes(alex.id));
  await owner.close();
  const next = await open();
  const noteId = created.note.id;
  const read = await next.run({ op: 'open', id: noteId }, kim);
  assert.deepEqual(read, created);
  const edited = await next.run(
    {
      op: 'save',
      id: noteId,
      revision: read.revision,
      title: 'Tomorrow',
      text: 'New',
    },
    kim,
  );
  assert.ifError(edited.error);
  assert.deepEqual(edited.note, {
    id: noteId,
    title: 'Tomorrow',
    by: 'Kim',
    text: 'New',
  });
  assert.notEqual(edited.revision, read.revision);
  assert.deepEqual(
    (await next.run({ op: 'list', id }, alex)).rows,
    edited.rows,
  );
  assert.deepEqual(await next.run({ op: 'open', id: noteId }, alex), edited);
  assert.ok((await owner.run({ op: 'list' }, kim)).error);
});

test('one writer wins a stale edit, with no partial title changes across simultaneous requests', async (t) => {
  const { owner, root, open } = await fixture(t);
  const created = await owner.run(
    { op: 'note', id: root.folder.id, title: 'Note', revision: root.revision },
    alex,
  );
  assert.ifError(created.error);
  await assert.rejects(open());
  const input = { op: 'save', id: created.note.id, revision: created.revision };
  const [a, b] = await Promise.all([
    owner.run({ ...input, title: 'A', text: 'one' }, alex),
    owner.run({ ...input, title: 'B', text: 'two' }, kim),
  ]);
  assert.notEqual(!!a.error, !!b.error);
  const saved = a.error ? b : a;
  assert.ok(
    (await owner.run({ ...input, title: 'C', text: 'late' }, kim)).error,
  );
  assert.deepEqual(await owner.run({ op: 'open', id: input.id }, alex), saved);
  const clear = await owner.run(
    { ...input, text: '', revision: saved.revision },
    kim,
  );
  assert.equal(clear.note.title, saved.note.title);
  assert.equal(clear.note.text, '');
});

test('rejects arbitrary commands, extra authority, invalid fields and foreign identities', async (t) => {
  const { owner, root, directory } = await fixture(t);
  const other = await fixture(t);
  const create = {
    op: 'note',
    id: root.folder.id,
    title: 'Share',
    revision: root.revision,
  };
  for (const input of [
    { op: 'list', path: directory },
    { op: 'list', id: other.root.folder.id },
    { op: 'list', person: kim },
    { op: 'list', id: null },
    { op: 'save', id: create.id, text: 'oops', revision: create.revision },
    ...[
      'read',
      'export',
      'importOriginal',
      'exportOriginal',
      'grant',
      'gyro',
      'shell',
      '__proto__',
    ].map((op) => ({ ...create, op })),
    { ...create, by: kim.name },
    { ...create, personId: alex.id },
    { ...create, id: other.root.folder.id },
    { ...create, title: '../bad' },
    { ...create, revision: undefined },
    { ...create, title: '  ' },
    { ...create, text: 'x'.repeat(16001) },
    { ...create, text: 42 },
  ]) {
    const response = await owner.run(input, alex);
    assert.deepEqual(Object.keys(response), ['error']);
    assert.ok(!response.error.includes(directory));
  }
  for (const person of [null, {}, { name: 'Alex' }, { id: 'id', name: '' }])
    assert.ok((await owner.run({ op: 'list' }, person)).error);
  assert.deepEqual(await owner.run({ op: 'list' }, alex), root);
});

test('only trusted copies transfer an isolated, immutable original', async (t) => {
  const { owner, root, directory, open } = await fixture(t);
  const bytes = Buffer.alloc(70000, 0xad);
  const input = {
    id: root.folder.id,
    revision: root.revision,
    title: 'Picture.jpg',
    bytes,
  };
  for (const title of [
    '../Secrets',
    'a/b',
    'C:\\Secrets',
    '/private',
    'CON',
    'a\n.txt',
  ])
    assert.ok((await owner.importOriginal({ ...input, title }, alex)).error);
  assert.ok(
    (await owner.importOriginal({ ...input, bytes: Buffer.alloc(0) }, alex))
      .error,
  );
  assert.ok(
    (
      await owner.importOriginal(
        { ...input, bytes: Buffer.alloc(16 * 1024 ** 2 + 1) },
        alex,
      )
    ).error,
  );
  const shared = owner.importOriginal(input, alex);
  bytes.fill(0);
  const page = await shared;
  assert.ifError(page.error);
  const item = page.rows[0];
  assert.deepEqual(item, {
    id: item.id,
    title: input.title,
    kind: 'file',
    by: 'Alex',
    size: bytes.length,
  });
  const selection = { id: item.id, revision: page.revision };
  assert.ok((await owner.run({ op: 'open', id: item.id }, kim)).error);
  assert.ok(
    (await owner.run({ op: 'save', ...selection, text: 'replace' }, kim)).error,
  );
  assert.ok(
    (await owner.exportOriginal({ ...selection, revision: root.revision }, kim))
      .error,
  );
  assert.ok(
    (await owner.exportOriginal({ ...selection, path: directory }, kim)).error,
  );
  await owner.close();
  const reopened = await open();
  const original = await reopened.exportOriginal(selection, kim);
  const expected = Buffer.alloc(bytes.length, 0xad);
  assert.deepEqual(original, { title: input.title, bytes: expected });
  const hash = require('node:crypto')
    .createHash('sha256')
    .update(expected)
    .digest('hex');
  fs.writeFileSync(join(directory, 'shared-v1', 'objects', hash), bytes);
  assert.deepEqual(Object.keys(await reopened.exportOriginal(selection, kim)), [
    'error',
  ]);
});

test('never adopts a personal profile or follows redirected storage', async (t) => {
  const { directory, owner, open } = await fixture(t);
  await owner.close();
  const privateDir = fs.mkdtempSync(
    join(require('node:os').tmpdir(), 'personal-'),
  );
  t.after(() => fs.rmSync(privateDir, { recursive: true, force: true }));
  const personal = await require('./file-owner.cjs').openFiles(
    runtime,
    privateDir,
    undefined,
    undefined,
    false,
  );
  await personal.close();
  await assert.rejects(openSharedFolder({ runtime, directory: privateDir }));
  assert.equal(fs.existsSync(join(privateDir, 'shared-v1')), false);
  const redirected = join(privateDir, 'redirected');
  fs.symlinkSync(directory, redirected, 'junction');
  await assert.rejects(openSharedFolder({ runtime, directory: redirected }));
  fs.linkSync(
    join(privateDir, 'files.db'),
    join(directory, 'shared-v1', 'files.db-journal'),
  );
  await assert.rejects(open());
});

test('profile lock or grant withdrawal aborts the transaction and withholds original bytes', async (t) => {
  const { owner, root } = await fixture(t);
  const request = {
    id: root.folder.id,
    revision: root.revision,
    title: 'Shared.txt',
    bytes: Buffer.from('reviewed'),
  };
  let checks = 0;
  const rejected = await owner.importOriginal(
    request,
    alex,
    () => ++checks < 3,
  );
  assert.ok(rejected.error);
  assert.equal(checks, 3);
  assert.deepEqual(await owner.run({ op: 'list' }, kim), root);
  const page = await owner.importOriginal(request, alex, () => true);
  assert.ifError(page.error);
  const input = { id: page.rows[0].id, revision: page.revision };
  checks = 0;
  assert.deepEqual(
    Object.keys(await owner.exportOriginal(input, kim, () => ++checks < 3)),
    ['error'],
  );
  assert.ok((await owner.run({ op: 'list' }, kim, () => false)).error);
  assert.ok((await owner.run({ op: 'list' }, kim, async () => true)).error);
});

test('accepts the profile name and editor limits without putting text in listing rows', async (t) => {
  const { owner, root } = await fixture(t);
  const title = 'n'.repeat(80),
    text = '春'.repeat(16000);
  const person = { id: 'local-3', name: 'Jo / Sam' };
  const input = {
    op: 'note',
    id: root.folder.id,
    revision: root.revision,
    title,
    text,
  };
  assert.ok((await owner.run({ ...input, title: title + 'x' }, person)).error);
  const page = await owner.run(input, person);
  assert.ifError(page.error);
  assert.equal(page.note.text, text);
  assert.equal(page.note.by, person.name);
  assert.equal(page.rows[0].title, title);
  const listing = await owner.run({ op: 'list' }, kim);
  assert.ok(!JSON.stringify(listing).includes('春'));
  assert.ok(
    (
      await owner.run(
        {
          op: 'save',
          id: page.note.id,
          revision: page.revision,
          title: 'Oops',
        },
        kim,
      )
    ).error,
  );
});

test('a stale identity cannot reopen data underneath a removed folder', async (t) => {
  const { owner, root, directory, open } = await fixture(t);
  const folder = await owner.run(
    {
      op: 'folder',
      id: root.folder.id,
      title: 'Plans',
      revision: root.revision,
    },
    alex,
  );
  const id = folder.rows[0].id;
  const page = await owner.run(
    {
      op: 'note',
      id,
      title: 'Note',
      text: 'hidden',
      revision: folder.revision,
    },
    kim,
  );
  await owner.close();
  const db = await require(runtime).LocalGraphRuntime.open(
    join(directory, 'shared-v1', 'files.db'),
  );
  try {
    await db.setCruxTrashed(id, true);
  } finally {
    await db.close();
  }
  const next = await open();
  for (const input of [
    { op: 'list', id },
    { op: 'open', id: page.note.id },
    {
      op: 'save',
      id: page.note.id,
      revision: page.revision,
      text: 'overwrite',
    },
    { op: 'folder', id, revision: page.revision, title: 'Nested' },
  ])
    assert.deepEqual(Object.keys(await next.run(input, kim)), ['error']);
});

async function inspectShared(directory, visit) {
  const db = await require(runtime).LocalGraphRuntime.open(
    join(directory, 'shared-v1', 'files.db'),
  );
  try {
    return await visit(db);
  } finally {
    await db.close();
  }
}

const writers = (db) =>
  db.all(`SELECT d.id, d.source_id AS item, c.id AS writer
  FROM dimensions d JOIN cruxes c ON c.id=d.target_id
  JOIN dimensions p ON p.target_id=c.id AND p.type='garden' AND p.kind='private-content'
  WHERE d.type='gate' AND d.kind='shared-writer' AND d.deleted IS NULL
    AND c.kind='shared-writer' AND c.deleted IS NULL AND p.deleted IS NULL
    AND c.visibility='private' AND c.discoverable=0 ORDER BY item`);

test('Shared binds the last writer by private identity, never by display name', async (t) => {
  const { owner, root, directory, open } = await fixture(t);
  const write = (revision, person) =>
    owner.run(
      { op: 'note', id: root.folder.id, title: 'Plans', revision },
      person,
    );
  const first = await write(root.revision, alex);
  const second = await write(first.revision, { ...alex, name: 'Kim' });
  const third = await write(second.revision, kim);
  assert.equal(third.rows.length, 3);
  await owner.close();
  const links = await inspectShared(directory, writers);
  assert.equal(links.length, 3);
  const writer = (page) =>
    links.find((row) => row.item === page.note.id).writer;
  assert.equal(writer(first), writer(second));
  assert.notEqual(writer(second), writer(third));
  assert.ok(!JSON.stringify(third).includes(writer(first)));
  const next = await open();
  const saved = await next.run(
    {
      op: 'save',
      id: first.note.id,
      text: 'revised',
      revision: third.revision,
    },
    kim,
  );
  assert.equal(saved.note.by, 'Kim');
  await next.close();
  const updated = await inspectShared(directory, writers);
  assert.equal(updated.length, 3);
  assert.equal(
    updated.find((row) => row.item === first.note.id).writer,
    writer(third),
  );
  assert.equal(
    updated.find((row) => row.item === second.note.id).writer,
    writer(first),
  );
});

test('Old Shared bylines migrate atomically without guessing profile identities', async (t) => {
  const { owner, root, directory, open } = await fixture(t);
  const one = await owner.run(
    {
      op: 'folder',
      id: root.folder.id,
      title: 'Projects',
      revision: root.revision,
    },
    alex,
  );
  const two = await owner.run(
    {
      op: 'note',
      id: root.folder.id,
      title: 'Note',
      text: 'Hello',
      revision: one.revision,
    },
    alex,
  );
  await owner.close();
  const ids = two.rows.map((row) => row.id).sort();
  async function prior(db, id, by) {
    await db.execute(async ({ crux }) => {
      const { meta } = await crux.findById(id);
      await crux.update(id, {
        meta: { ...meta, shared: { ...meta.shared, by } },
      });
    });
  }
  await inspectShared(directory, async (db) => {
    for (const { id } of await writers(db)) await db.deleteDimension(id);
    await db.execute(({ crux }) =>
      crux.update(root.folder.id, { meta: { sharedRevision: two.revision } }),
    );
    await prior(db, ids[0], 'Alex');
    await prior(db, ids[1], '');
  });
  await assert.rejects(open());
  await inspectShared(directory, async (db) => {
    assert.deepEqual(await writers(db), []);
    await prior(db, ids[1], 'Alex');
  });
  const next = await open();
  assert.deepEqual(await next.run({ op: 'open', id: two.note.id }, kim), two);
  await next.close();
  const links = await inspectShared(directory, writers);
  assert.equal(links.length, 2);
  assert.notEqual(links[0].writer, links[1].writer);
  const reopened = await open();
  assert.deepEqual(
    await reopened.run({ op: 'open', id: two.note.id }, kim),
    two,
  );
  await reopened.close();
  assert.deepEqual(await inspectShared(directory, writers), links);
});

test('A revoked write leaves no author and a missing byline never falls back to the reader', async (t) => {
  const { owner, root, directory, open } = await fixture(t);
  const input = {
    op: 'note',
    id: root.folder.id,
    title: 'Local',
    text: 'Private',
    revision: root.revision,
  };
  let live = 0;
  assert.ok((await owner.run(input, alex, () => ++live < 3)).error);
  const page = await owner.run(input, kim);
  const edit = {
    op: 'save',
    id: page.note.id,
    revision: page.revision,
    text: 'Edit',
  };
  const renamed = await owner.run(edit, { ...kim, name: 'K' });
  assert.equal(renamed.note.by, 'K');
  await owner.close();
  await inspectShared(directory, async (db) => {
    const [{ count }] = await db.all(
      "SELECT count(*) AS count FROM cruxes WHERE kind='shared-writer'",
    );
    assert.equal(count, 1);
    const links = await writers(db);
    assert.equal(links.length, 1);
    await db.deleteDimension(links[0].id);
  });
  const next = await open();
  const reply = await next.run({ op: 'open', id: page.note.id }, alex);
  assert.deepEqual(Object.keys(reply), ['error']);
});
