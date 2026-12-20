// Exercise actual review, byte verification, replay and receipt projections
// with synthetic files, an in-memory graph and no installation or provider.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');
const { tmpdir } = require('node:os');
const { DatabaseSync } = require('node:sqlite');
const { createHash } = require('node:crypto');
const { digest } = require('./cloud-page.cjs');
const migration = require('./migrate.cjs');

const scope = { homeId: 'home', authorId: 'member' };
async function fixture(t, count, mode = true) {
  const base = fs.mkdtempSync(join(tmpdir(), 'receipt-test-'));
  const dir = join(base, 'home'),
    folder = join(base, 'private-source');
  fs.mkdirSync(dir);
  fs.mkdirSync(folder);
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  sql.exec(
    'CREATE TABLE files_transfer_receipts(sequence INTEGER PRIMARY KEY, owner TEXT, job TEXT, report TEXT)',
  );
  const rows = new Map();
  let checkpoint;
  const db = {
    get(query, args = []) {
      if (query.includes('FROM cruxes')) return rows.get(args[0]);
      return sql.prepare(query).get(...args);
    },
    putSetting(key, value) {
      assert.equal(key, migration.key);
      assert.doesNotMatch(value, /candidates/);
      checkpoint = JSON.parse(value);
    },
    createCrux(input) {
      assert.ok(!rows.has(input.id));
      rows.set(input.id, {
        author_id: input.authorId,
        home_id: input.homeId,
        kind: input.kind,
        title: input.title,
        parent: input.gardenId,
        meta: JSON.stringify(input.meta),
        bytes: input.initialFiles?.[0],
      });
    },
    fileContentHead() {
      return 'head';
    },
    gardenParents(id) {
      return [{ id: rows.get(id).parent }];
    },
    readFileContent({ cruxId }) {
      return { bytes: rows.get(cruxId).bytes };
    },
    commitTransfer({ owner, id, report }) {
      assert.ok(report.length <= 2048);
      sql
        .prepare(
          'INSERT INTO files_transfer_receipts(owner,job,report) VALUES(?,?,?)',
        )
        .run(owner, id, report);
    },
    commitCloudPage(...args) {
      db.commitTransfer(args.at(-1));
    },
  };
  for (let i = 0; i < count; i++)
    fs.writeFileSync(join(folder, 'private-' + i + '.txt'), 'same contents');
  const job = await migration.inspect(
    dir,
    [pathToFileURL(folder).href],
    mode,
    'root',
    100,
  );
  const transfer = (options = {}) =>
    migration.transfer({
      dir,
      db,
      scope,
      job,
      progress() {},
      put: (_, bytes) => bytes,
      ...options,
    });
  const history = (include) => migration.history(db, scope, 0, include);
  const report = () =>
    JSON.parse(
      sql.prepare('SELECT report FROM files_transfer_receipts').get().report,
    );
  return {
    job,
    db,
    rows,
    dir,
    report,
    sql,
    transfer,
    history,
    resume: () => checkpoint,
  };
}

function expected(job) {
  return job.entries
    .filter((e) => e.file)
    .map(({ id, title, parent, file }) => ({
      id,
      fingerprint: digest(title, parent, file.sha256),
    }));
}

test('small verified batches retain opaque owner-only bindings for files, excluding parents', async (t) => {
  const { job, history, transfer, report, db } = await fixture(t, 8);
  assert.deepEqual(await history(), { total: 0 });
  await transfer();
  const bindings = expected(job);
  assert.equal(bindings.length, 8);
  assert.equal(new Set(bindings.map((e) => e.fingerprint)).size, 8);
  assert.doesNotMatch(JSON.stringify(report()), /private-|same contents/);
  for (const flag of [undefined, false, 'true', 1, {}]) {
    const result = await history(flag);
    assert.equal(result.receipt.verified, 8);
    assert.doesNotMatch(JSON.stringify(result), /candidates|fingerprint|job/);
    for (const { id, fingerprint } of bindings) {
      assert.ok(!JSON.stringify(result).includes(id));
      assert.ok(!JSON.stringify(result).includes(fingerprint));
    }
  }
  const owner = await history(true);
  assert.equal(owner.job, job.job);
  assert.deepEqual(owner.candidates, bindings);
  assert.deepEqual(owner.receipt, (await history()).receipt);
  assert.deepEqual(
    await migration.history(db, { ...scope, authorId: 'other' }, 0),
    { total: 0 },
  );
});

test('replay rebuilds bindings from bytes and refuses a damaged checkpointed copy', async (t) => {
  const { job, transfer, resume, rows, history, db } = await fixture(t, 2);
  const commit = db.commitTransfer;
  db.commitTransfer = () => {
    throw Error('interruption');
  };
  await assert.rejects(transfer(), /interruption/);
  db.commitTransfer = commit;
  const checkpoint = resume();
  assert.equal(checkpoint.completed, job.length);
  const bindings = expected(job);
  const row = rows.get(bindings[1].id);
  const original = row.bytes;
  row.bytes = Buffer.from('damaged');
  await assert.rejects(transfer({ job: checkpoint }), /verify stored bytes/);
  assert.equal((await history()).total, 0);
  row.bytes = original;
  await transfer({ job: checkpoint });
  assert.deepEqual((await history(true)).candidates, bindings);
  assert.equal(rows.size, job.length);
});

test('stopped, empty, web and oversized batches leave no binding or partial prefix', async (t) => {
  for (const [count, mode] of [
    [9, true],
    [1, 'upload'],
  ]) {
    const { transfer, history, report } = await fixture(t, count, mode);
    await transfer();
    assert.equal(report().candidates, undefined);
    assert.deepEqual((await history(true)).candidates, []);
  }
  const { job, db, transfer, history, report } = await fixture(t, 2);
  const abort = new AbortController();
  assert.equal(
    await transfer({
      signal: abort.signal,
      progress: () => {
        if (job.verified) abort.abort();
      },
    }),
    false,
  );
  await migration.settle(db, scope, job, true);
  assert.equal(report().verified, 1);
  assert.equal(report().candidates, undefined);
  assert.deepEqual((await history(true)).candidates, []);
  await migration.settle(db, scope, {
    ...job,
    count: 0,
    verified: 0,
    verifiedBytes: 0,
  });
  assert.deepEqual((await history(true)).candidates, []);
});

test('cloud commit keeps its source private and omits bindings if the report would overflow', async (t) => {
  for (const size of [64, 1200]) {
    const { dir, job, transfer, history } = await fixture(t, 8);
    const stage = join(dir, 'staging', job.job);
    fs.mkdirSync(stage, { recursive: true });
    fs.writeFileSync(join(stage, 'links'), '[]');
    job.cloud = {
      provider: 'onedrive',
      source: 'a'.repeat(size),
      ready: true,
      blocked: 0,
      links: createHash('sha256').update('[]').digest('hex'),
    };
    await transfer();
    const owner = await history(true);
    assert.equal(owner.origin.source, job.cloud.source);
    assert.equal(owner.checkable, true);
    assert.deepEqual(owner.candidates, size === 64 ? expected(job) : []);
    assert.doesNotMatch(
      JSON.stringify(owner.receipt),
      /origin|candidates|fingerprint/,
    );
  }
});

test('legacy or damaged rows produce no private selection or public candidate fields', async (t) => {
  const { transfer, history, sql, report } = await fixture(t, 2);
  await transfer();
  const saved = report();
  const [one, two] = saved.candidates;
  for (const candidates of [
    undefined,
    null,
    'private',
    [one],
    [one, one],
    [one, [two[0], 'invalid']],
    [[null, one[1]], two],
  ]) {
    sql
      .prepare('UPDATE files_transfer_receipts SET report=?')
      .run(JSON.stringify({ ...saved, candidates }));
    const owner = await history(true);
    assert.deepEqual(owner.candidates, []);
    assert.deepEqual(owner.receipt, (await history()).receipt);
    assert.ok(!Object.hasOwn(owner.receipt, 'candidates'));
  }
});
