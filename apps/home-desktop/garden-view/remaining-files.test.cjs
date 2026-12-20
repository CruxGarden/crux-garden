// Paused imports in disposable owner profiles. The tests never use a provider.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { dirname, join, resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const { openFiles } = require('./file-owner.cjs');
const { key } = require('./migrate.cjs');
const api = resolve(process.env.FILES_API || '../api/build/local-runtime');

function unavailable(reply) {
  assert.match(reply.error, /unavailable/i);
  assert.deepEqual(Object.keys(reply).sort(), ['error', 'revision']);
}

async function pause(t, paths, through, smallPages = false, folder = true) {
  const base = fs.mkdtempSync(join(tmpdir(), 'remaining-originals-'));
  const dir = join(base, 'profile'),
    source = join(base, 'disposable-source');
  fs.mkdirSync(dir);
  const files = paths.map((path, i) => {
    const file = join(source, path);
    fs.mkdirSync(dirname(file), { recursive: true });
    fs.writeFileSync(file, 'x'.repeat(i + 1));
    return { path, size: i + 1 };
  });
  const pause = new AbortController();
  const open = (progress) =>
    openFiles(
      api,
      dir,
      progress,
      undefined,
      false,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      smallPages ? { entries: 3 } : undefined,
    );
  let owner = await open((done, total) => {
    if (total && done === through) pause.abort();
  });
  t.after(async () => {
    await owner?.close();
    fs.rmSync(base, { recursive: true, force: true });
  });
  let state = await owner.request({ op: 'read' });
  const id = state.rows[0].id;
  const request = (op, value, extra = {}, signal) =>
    owner.request(
      { op, id, revision: state.revision, value, ...extra },
      signal,
    );
  async function command(op, value, signal) {
    state = await request(op, value, {}, signal);
    assert.ifError(state.error);
    return state;
  }
  const page = (start, extra = {}, review = state.migration?.remainingReview) =>
    request('remainingFiles', { review, start }, extra);
  const inspected = await command('inspect', {
    folder,
    urls: [pathToFileURL(source).href],
  });
  assert.equal(inspected.migration.remainingReview, undefined);
  unavailable(await page(0));
  const paused = await command('migrate', undefined, pause.signal);
  assert.equal(paused.migration.completed, through);
  async function reopen(change) {
    await owner.close();
    owner = null;
    fs.renameSync(source, source + '-offline');
    const db = await require(api).LocalGraphRuntime.open(join(dir, 'files.db'));
    try {
      const value = (await db.listSettings()).find(
        (item) => item.key === key,
      ).value;
      const job = JSON.parse(value);
      if (smallPages) {
        assert.ok(value.length < 2048);
        assert.equal(job.entries, undefined);
        assert.ok(job.fileEnds);
      }
      await change?.(join(dir, 'staging', job.job), job, db);
    } finally {
      await db.close();
    }
    owner = await open();
    return command('read');
  }
  return { paused, request, command, page, reopen, files };
}

test('a garden checkpoint skips no original, sanitizes relative names and exposes the list only on a matching native request', async (t) => {
  const f = await pause(t, ['nested/a\u202ename.txt', 'nested/b.txt'], 1);
  const { revision, migration } = f.paused;
  const review = migration.remainingReview;
  assert.ok(review);
  assert.equal(migration.verified, 0);
  assert.deepEqual(await f.page(0), {
    revision,
    review,
    remaining: {
      start: 0,
      total: 2,
      items: [
        { path: 'nested/a�name.txt', size: 1 },
        { path: 'nested/b.txt', size: 2 },
      ],
    },
  });
  for (const start of [
    -1,
    0.5,
    '0',
    false,
    null,
    undefined,
    2,
    Number.MAX_SAFE_INTEGER + 1,
  ])
    unavailable(await f.page(start));
  for (const override of [
    { browser: true },
    { revision: 'stale' },
    { id: f.paused.rows.at(-1).id },
  ])
    unavailable(await f.page(0, override));
  unavailable(await f.page(0, {}, 'another-review'));
  const browser = await f.request('read', undefined, { browser: true });
  assert.equal(browser.migration?.remainingReview, undefined);
  const after = await f.command('read');
  assert.equal(after.revision, revision);
  assert.equal(after.migration.completed, 1);
  assert.equal((await f.command('migrate')).migration, null);
  unavailable(await f.page(0, {}, review));
});

const names = Array.from(
  { length: 12 },
  (_, i) => 'item-' + String(i + 1).padStart(2, '0') + '.txt',
);
test('a cold offline transfer can seek across short inventory pages, counting only outstanding originals', async (t) => {
  const f = await pause(t, names, 2, true);
  const reopened = await f.reopen();
  const review = reopened.migration.remainingReview;
  assert.ok(review);
  assert.equal(reopened.migration.verified, 1);
  unavailable(await f.page(0, { revision: f.paused.revision }));
  for (const start of [0, 4, 1, 10, 7]) {
    const result = await f.page(start);
    assert.deepEqual(result, {
      revision: reopened.revision,
      review,
      remaining: {
        start,
        total: 11,
        items: f.files.slice(1 + start, 6 + start),
      },
    });
  }
  unavailable(await f.page(11));
  const done = await f.command('cancel');
  assert.equal(done.migration, null);
  unavailable(await f.page(0, {}, review));
  const { receipt } = await f.request('transferHistory', { index: 0 });
  assert.equal(receipt.verified, 1);
  assert.equal(receipt.remaining, 11);
  assert.doesNotMatch(
    JSON.stringify(receipt),
    /item-|disposable-source|fileEnds|remainingReview/,
  );
});

test('seeking to the tail skips unrelated inventory pages but refuses a changed selected page', async (t) => {
  const f = await pause(t, names, 2, true);
  await f.reopen((stage) => fs.writeFileSync(join(stage, 'page-0'), '[]'));
  const tail = await f.page(10);
  assert.deepEqual(tail.remaining, {
    start: 10,
    total: 11,
    items: f.files.slice(-1),
  });
  unavailable(await f.page(0));
  assert.equal((await f.command('cancel')).migration, null);
});

for (const damaged of ['file-ends', 'manifest']) {
  test(
    'a changed ' +
      damaged +
      ' invalidates the private page without blocking Stop',
    async (t) => {
      const f = await pause(t, names, 2, true);
      const reopened = await f.reopen((stage) =>
        fs.writeFileSync(join(stage, damaged), '[]'),
      );
      assert.equal(reopened.migration.completed, 2);
      unavailable(await f.page(0));
      assert.equal((await f.command('cancel')).migration, null);
    },
  );
}

test('a prior paged checkpoint without file counts remains stoppable without offering a scan', async (t) => {
  const f = await pause(t, names, 2, true);
  const reopened = await f.reopen(async (stage, job, db) => {
    fs.unlinkSync(join(stage, 'file-ends'));
    delete job.fileEnds;
    await db.putSetting(key, JSON.stringify(job));
  });
  assert.equal(reopened.migration.remainingReview, undefined);
  unavailable(await f.page(0, {}, f.paused.migration.remainingReview));
  assert.equal((await f.command('cancel')).migration, null);
});

test('uploads do not expose a native remaining file list', async (t) => {
  const f = await pause(t, names.slice(0, 2), 1, false, 'upload');
  assert.equal(f.paused.migration.remainingReview, undefined);
  unavailable(await f.page(0));
  assert.equal((await f.command('cancel')).migration, null);
});

test('a split export shows each actual part path after the source has gone offline', async (t) => {
  const f = await pause(
    t,
    ['Part A/garden.txt', 'Part B/garden.txt'],
    1,
    false,
    'parts',
  );
  await f.reopen();
  assert.deepEqual((await f.page(0)).remaining.items, f.files);
  assert.equal((await f.command('cancel')).migration, null);
});

test('a fully verified checkpoint waiting for its receipt offers no page', async (t) => {
  const f = await pause(t, names.slice(0, 2), 1, false, 'drive-export');
  const oldReview = f.paused.migration.remainingReview;
  const failure = t.mock.method(
    require(api).LocalGraphRuntime.prototype,
    'commitTransfer',
    () => {
      throw Error('interrupted before receipt');
    },
  );
  const pending = await f.request('migrate');
  failure.mock.restore();
  assert.ok(pending.error);
  assert.equal(pending.migration.verified, 2);
  assert.equal(pending.migration.remainingReview, undefined);
  const current = await f.command('read');
  assert.equal(current.migration.remainingReview, undefined);
  unavailable(await f.page(0, {}, oldReview));
  assert.equal((await f.command('migrate')).migration, null);
});
