const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const { join, resolve } = require('node:path');
const { tmpdir } = require('node:os');
const { openFiles } = require('./file-owner.cjs');
const { openSharedFolder } = require('./shared-folder.cjs');
const { sharedTransfer } = require('./shared-transfer.cjs');

const runtime = resolve(process.env.FILES_API || '../api/build/local-runtime');
const person = { id: 'not-public', name: 'Alex' };
const bytes = Buffer.from('synthetic bytes');
const title = 'Paper.txt';
const originals = { op: 'originals', query: '', start: 0 };

async function setup(t) {
  const root = fs.mkdtempSync(join(tmpdir(), 'shared-transfer-'));
  const handles = [];
  t.after(async () => {
    for (const handle of handles) await handle.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const folder = await openSharedFolder({
    runtime,
    directory: join(root, 'shared'),
  });
  handles.push(folder);
  const library = async (name) => {
    const path = join(root, name);
    fs.mkdirSync(path);
    const owner = await openFiles(runtime, path, undefined, undefined, false);
    handles.push(owner);
    return owner;
  };
  const owner = await library('first');
  const second = await library('second');
  const send = (input, source = owner, valid = () => true) =>
    sharedTransfer({ owner: source, folder, input, person, valid });
  const page = () => folder.run({ op: 'list' }, person);
  const { folder: top, revision } = await page();
  assert.equal(await owner.receiveShared(title, bytes, () => true), true);
  const { rows, privateRevision } = await send(originals);
  assert.equal(rows.length, 1);
  const input = {
    op: 'shareFile',
    id: top.id,
    revision,
    privateRevision,
    privateId: rows[0].id,
    title,
    size: bytes.length,
  };
  return { owner, second, input, send, page };
}

test('an explicit two-way copy gives each profile independent original bytes and identity', async (t) => {
  const { owner, second, input, send } = await setup(t);
  const id = input.privateId;
  const first = await send({ ...originals, query: 'Paper' });
  assert.deepEqual(first.rows, [{ id, title, size: bytes.length }]);
  assert.equal(first.more, false);
  assert.deepEqual((await send(originals, second)).rows, []);
  const shared = await send(input);
  assert.ifError(shared.error);
  assert.notEqual(shared.rows[0].id, id);
  assert.equal(shared.rows[0].by, person.name);
  assert.ok(!JSON.stringify(shared).includes(id));
  const copy = {
    op: 'copyFile',
    id: shared.rows[0].id,
    revision: shared.revision,
  };
  assert.deepEqual(await send(copy, second), { ok: true });
  const latest = await send(originals, second);
  const key = latest.rows[0].id;
  assert.notEqual(key, id);
  assert.notEqual(key, copy.id);
  assert.deepEqual(
    Buffer.from(
      await second.visitOriginal(
        key,
        latest.privateRevision,
        title,
        bytes.length,
      ),
    ),
    bytes,
  );
  assert.equal(owner.currentRevision(), first.privateRevision);
  const undo = await second.request({
    op: 'undo',
    revision: latest.privateRevision,
  });
  assert.ifError(undo.error);
  assert.deepEqual((await send(originals, second)).rows, []);
});

test('unreviewed paths, stale metadata and unauthorized requests do not disclose or copy', async (t) => {
  const { owner, second, input, send, page } = await setup(t);
  for (const bad of [
    { ...input, path: 'hidden' },
    { ...input, privateId: input.id },
    { ...input, person },
    { ...input, title: '../Paper.txt' },
    { ...input, title: 'Other.txt' },
    { ...input, size: 1 },
    { ...input, size: 32 * 1024 ** 2 },
    { ...originals, start: -1 },
    { ...originals, query: 'text:synthetic' },
    { ...originals, folder: input.id },
  ]) {
    const result = await send(bad);
    assert.deepEqual(Object.keys(result), ['error']);
    assert.ok(!result.error.includes(title));
  }
  assert.ok((await send(input, second)).error);
  assert.ok((await send(originals, owner, () => false)).error);
  assert.ok((await send(input, owner, () => false)).error);
  assert.equal(await owner.receiveShared('Other.txt', bytes, () => true), true);
  assert.ok((await send(input)).error);
  assert.deepEqual((await page()).rows, []);
});

test('revocation before commit leaves both Libraries unchanged', async (t) => {
  const { owner, second, input, send, page } = await setup(t);
  let live = true;
  const source = {
    ...owner,
    async visitOriginal(...args) {
      const value = await owner.visitOriginal(...args);
      live = false;
      return value;
    },
  };
  assert.ok((await send(input, source, () => live)).error);
  assert.deepEqual((await page()).rows, []);
  const shared = await send(input);
  const copy = {
    op: 'copyFile',
    id: shared.rows[0].id,
    revision: shared.revision,
  };
  assert.ok((await send({ ...copy, revision: input.revision }, second)).error);
  let checks = 0;
  const target = {
    ...second,
    receiveShared: (name, body) =>
      second.receiveShared(name, body, () => ++checks < 3),
  };
  assert.ok((await send(copy, target)).error);
  assert.equal(checks, 3);
  assert.deepEqual((await send(originals, second)).rows, []);
});

test('wire create cannot supply original bytes and the private picker excludes notes', async (t) => {
  const { owner, send } = await setup(t);
  const { rows, revision } = await owner.request({ op: 'read' });
  const result = await owner.request({
    op: 'create',
    id: rows[0].id,
    revision,
    value: {
      title: 'Looks.txt',
      file: 'original',
      bytes,
      sharedOriginal: bytes,
    },
  });
  assert.ifError(result.error);
  assert.equal(
    result.rows.find((row) => row.title === 'Looks.txt').file,
    'note.txt',
  );
  assert.deepEqual((await send({ ...originals, query: 'Looks' })).rows, []);
});

test(
  'only native Home can pick and copy originals while AI is off',
  { timeout: 15000 },
  async (t) => {
    const root = fs.mkdtempSync(join(tmpdir(), 'shared-native-'));
    const people = require('./people.cjs').openPeople(root);
    let home;
    t.after(async () => {
      await home?.close();
      people.close();
      fs.rmSync(root, { recursive: true, force: true });
    });
    const launch = people.control({
      op: 'create',
      name: 'Alex',
      pin: '314752',
    });
    fs.mkdirSync(launch.directory, { mode: 0o700 });
    const person = people.session(launch.directory, launch.ticket);
    const folder = await openSharedFolder({
      runtime,
      directory: person.shared,
    });
    let shared;
    try {
      const page = await folder.run({ op: 'list' }, person.me);
      shared = await folder.importOriginal(
        { id: page.folder.id, revision: page.revision, title, bytes },
        person.me,
      );
    } finally {
      await folder.close();
    }
    home = await require('./home.cjs').startHome(runtime, launch.directory, {
      person,
      access: () => 'off',
    });
    let serial = 710000;
    const native = async (value) =>
      (
        await home.navigate({
          op: 'household',
          v: 1,
          id: 'household-' + serial++,
          area: 'shared',
          value,
        })
      ).result;
    const { origin, hash } = new URL(home.url);
    const web = async (value) => {
      const r = await fetch(origin + '/api/shared', {
        method: 'POST',
        headers: {
          Origin: origin,
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + hash.slice(1),
        },
        body: JSON.stringify(value),
      });
      assert.equal(r.status, 200);
      const body = await r.json();
      assert.deepEqual(Object.keys(body), ['error']);
    };
    const copy = {
      op: 'copyFile',
      id: shared.rows[0].id,
      revision: shared.revision,
    };
    await web(copy);
    assert.deepEqual((await native(originals)).rows, []);
    assert.deepEqual(await native(copy), { ok: true });
    const picker = await native(originals);
    assert.equal(picker.rows[0].title, title);
    await web(originals);
    const share = {
      op: 'shareFile',
      id: shared.folder.id,
      revision: shared.revision,
      title,
      size: bytes.length,
      privateRevision: picker.privateRevision,
      privateId: picker.rows[0].id,
    };
    await web(share);
    const result = await native(share);
    assert.equal(result.rows.length, 2);
    people.control({ op: 'unlock', id: launch.id, pin: '314752' });
    assert.deepEqual(Object.keys(await native(originals)), ['error']);
  },
);
