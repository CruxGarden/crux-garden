// Interrupt only disposable local owners. No provider clients or accounts.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const { createHash, randomUUID } = require('node:crypto');
const { openFiles } = require('./file-owner.cjs');
const migration = require('./migrate.cjs');
const api = resolve(process.env.FILES_API || '../api/build/local-runtime');
const runtime = require(api).LocalGraphRuntime.prototype;

async function interrupted(t, bytes) {
  const base = fs.mkdtempSync(join(tmpdir(), 'keep-copies-'));
  const dir = join(base, 'home'),
    source = join(base, 'export');
  fs.mkdirSync(dir);
  fs.mkdirSync(source);
  fs.writeFileSync(join(source, 'a.txt'), 'first');
  fs.writeFileSync(join(source, 'b.bin'), bytes);
  fs.writeFileSync(join(source, 'c.txt'), 'last');
  const open = () => openFiles(api, dir, undefined, () => 'drafts', false);
  let owner = await open();
  t.after(async () => {
    await owner.close();
    fs.rmSync(base, { recursive: true, force: true });
  });
  let state = await owner.request({ op: 'read' });
  const id = state.rows[0].id;
  async function send(op, value, blocked = false) {
    const result = await owner.request({
      op,
      id,
      value,
      revision: state.revision,
    });
    if (blocked) assert.ok(result.error);
    else assert.ifError(result.error);
    if (op !== 'transferHistory' && op !== 'saveReceipt') state = result;
    return result;
  }
  await send('gyroAccess', 'drafts');
  await send('inspect', {
    folder: 'drive-export',
    urls: [pathToFileURL(source).href],
  });
  // The initial garden and first original are durable. The next original
  // commits to the graph but its checkpoint never lands.
  const put = runtime.putSetting;
  const inject = t.mock.method(runtime, 'putSetting', function (key, value) {
    if (key === migration.key && JSON.parse(value).completed === 3)
      throw Error('lost checkpoint');
    return put.call(this, key, value);
  });
  const broken = await send('migrate', null, true);
  inject.mock.restore();
  assert.equal(broken.migration.verified, 1);
  await owner.close();
  fs.renameSync(source, source + '-offline');
  owner = await open();
  state = await owner.request({ op: 'read' });
  assert.equal(state.migration.completed, 2);
  const second = state.rows.find((row) => row.title === 'b.bin');
  assert(second);
  const ids = state.rows.map((row) => row.id);
  return {
    id: second.id,
    send,
    async keep() {
      const done = await send('cancel');
      assert.deepEqual(
        done.rows.map((row) => row.id),
        ids,
      );
      assert.equal(done.migration, null);
      const { receipt, total, stamp, organizable } = await send(
        'transferHistory',
        { index: 0 },
      );
      assert.equal(total, 1);
      assert.equal(receipt.stopped, true);
      assert.equal(receipt.source, 'Google Drive export');
      assert.equal(organizable, receipt.unconfirmed ? undefined : true);
      const path = join(base, 'summary.json');
      await send('saveReceipt', {
        index: 0,
        stamp,
        url: pathToFileURL(path).href,
      });
      const json = fs.readFileSync(path, 'utf8');
      assert.deepEqual(JSON.parse(json), { version: 1, receipt });
      assert.doesNotMatch(
        json,
        /candidate|verifiedPrefix|fingerprint|origin|job|a\.txt|b\.bin|c\.txt|[\da-f]{64}/i,
      );
      for (const id of ids) assert(!json.includes(id));
      return receipt;
    },
  };
}

test('Keep completed copies verifies only the lost acknowledgement, even after receipt rollback', async (t) => {
  const { id, send, keep } = await interrupted(t, 'next');
  const read = runtime.readFileContent;
  const reads = [];
  t.mock.method(runtime, 'readFileContent', function (request, store) {
    reads.push(request.cruxId);
    return read.call(this, request, store);
  });
  const rollback = t.mock.method(runtime, 'commitTransfer', () => {
    throw Error('receipt failed');
  });
  assert.equal((await send('cancel', null, true)).migration.verified, 1);
  rollback.mock.restore();
  const receipt = await keep();
  assert.deepEqual(reads, [id, id]);
  assert.equal(receipt.unconfirmed, undefined);
  assert.deepEqual(
    [receipt.verified, receipt.verifiedBytes, receipt.remaining],
    [2, 9, 1],
  );
});

test('an interrupted loose original is verified independently of the disconnected drive', async (t) => {
  const size = 1024 ** 2 + 17;
  const { keep } = await interrupted(t, Buffer.alloc(size, 7));
  const receipt = await keep();
  assert.deepEqual(
    [receipt.verified, receipt.verifiedBytes, receipt.remaining],
    [2, size + 5, 1],
  );
});

test('an altered local copy cannot inflate verified counts or block Stop', async (t) => {
  const { id, keep } = await interrupted(t, 'next');
  const read = runtime.readFileContent;
  t.mock.method(runtime, 'readFileContent', function (request, store) {
    if (request.cruxId === id) return { bytes: Buffer.from('fake') };
    return read.call(this, request, store);
  });
  const receipt = await keep();
  assert.equal(receipt.unconfirmed, true);
  assert.deepEqual(
    [receipt.verified, receipt.verifiedBytes, receipt.remaining],
    [1, 5, 2],
  );
});

test('a checked paged inventory resumes counting at the first outstanding ID only', async (t) => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'keep-page-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const scope = { authorId: 'member', homeId: 'home' };
  const job = {
    job: randomUUID(),
    count: 3,
    completed: 2,
    length: 4,
    verified: 1,
    verifiedBytes: 4,
    cloud: { ready: true, source: 'private', provider: 'drive' },
  };
  const stage = join(dir, 'staging', job.job);
  fs.mkdirSync(stage, { recursive: true });
  const hash = (data) => createHash('sha256').update(data).digest('hex');
  function page(name, body) {
    const data = JSON.stringify(body);
    fs.writeFileSync(join(stage, name), data);
    return hash(data);
  }
  const file = {
    path: 'b',
    size: 4,
    sha256: hash('next'),
    exportMime: 'application/pdf',
    change: { local: { edited: true } },
  };
  const entry = { id: 'b', title: 'B', parent: 'folder', file };
  job.manifest = page('ready-manifest', [
    page('ready-page-0', [{ id: 'folder' }, { id: 'a' }]),
    page('ready-page-1', [entry, { id: 'c' }]),
  ]);
  const row = {
    author_id: 'member',
    home_id: 'home',
    kind: 'page',
    title: 'B',
    meta: JSON.stringify({
      files: { job: job.job, source: 'b', sha256: file.sha256 },
    }),
  };
  const ids = [];
  let receipt;
  const db = {
    get(sql, [id]) {
      ids.push(id);
      return row;
    },
    gardenParents() {
      return [{ id: 'folder' }];
    },
    fileContentHead() {
      return 'head';
    },
    readFileContent() {
      return { bytes: Buffer.from('next') };
    },
    commitTransfer(value) {
      receipt = JSON.parse(value.report);
    },
  };
  const stop = () => migration.stop({ db, scope, job, dir });
  await stop();
  assert.deepEqual(ids, ['b']);
  assert.equal(receipt.candidates, undefined);
  assert.equal(receipt.candidatePages, undefined);
  assert.deepEqual(
    [
      receipt.verified,
      receipt.verifiedBytes,
      receipt.converted,
      receipt.conflicts,
    ],
    [2, 8, 1, 1],
  );
  row.title = 'changed';
  await stop();
  assert.equal(receipt.unconfirmed, true);
  assert.equal(receipt.verified, 1);
  fs.writeFileSync(join(stage, 'ready-page-1'), 'tampered');
  await stop();
  assert.equal(receipt.unconfirmed, true);
  assert.equal(receipt.verified, 1);
  assert.deepEqual(ids, ['b', 'b']);
});

test('a cloud download still in staging can stop without an inventory, provider or graph lookup', async () => {
  let receipt;
  await migration.stop({
    db: {
      commitTransfer(value) {
        receipt = JSON.parse(value.report);
      },
    },
    scope: { authorId: 'member', homeId: 'home' },
    job: {
      job: randomUUID(),
      completed: 0,
      count: 3,
      cloud: { provider: 'drive', source: 'private' },
    },
  });
  assert.equal(receipt.stopped, true);
  assert.equal(receipt.unconfirmed, undefined);
  assert.deepEqual(
    [receipt.verified, receipt.verifiedBytes, receipt.remaining],
    [0, 0, 3],
  );
});
