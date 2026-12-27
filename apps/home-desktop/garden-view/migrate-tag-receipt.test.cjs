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
    run(query, args = []) {
      return sql.prepare(query).run(...args);
    },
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
    500,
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
  const history = (include, page) =>
    migration.history(db, scope, 0, include, page);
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

test('unindexed stopped, empty and web batches leave no binding or partial prefix', async (t) => {
  for (const [count, mode] of [
    [9, 'upload'],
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

async function paused(t, count, verified, mode = true) {
  const f = await fixture(t, count, mode);
  const abort = new AbortController();
  assert.equal(
    await f.transfer({
      signal: abort.signal,
      progress: () => {
        if (f.job.verified === verified) abort.abort();
      },
    }),
    false,
  );
  const job = f.resume();
  assert.equal(job.verified, verified);
  assert.deepEqual(await f.history(), { total: 0 });
  fs.renameSync(job.root, job.root + '-offline');
  return {
    ...f,
    job,
    stop: () => migration.stop({ db: f.db, scope, job, dir: f.dir }),
  };
}

async function privatePrefix(f, bindings) {
  const report = f.report();
  assert.equal(report.stopped, true);
  assert.equal(report.verified, bindings.length);
  assert.equal(report.verifiedPrefix, bindings.length);
  assert.equal(report.remaining, f.job.count - bindings.length);
  assert.doesNotMatch(JSON.stringify(report), /private-|same contents/);
  const visible = await f.history();
  const publicText = JSON.stringify(visible);
  assert.doesNotMatch(
    publicText,
    /private-|candidate|verifiedPrefix|fingerprint|same contents|job/,
  );
  const pages = Math.ceil(bindings.length / 8);
  for (let i = 0; i < pages; i++) {
    const owner = await f.history(true, i);
    assert.deepEqual(owner.receipt, visible.receipt);
    assert.equal(owner.job, f.job.job);
    assert.equal(owner.pages, pages);
    assert.deepEqual(owner.candidates, bindings.slice(i * 8, i * 8 + 8));
  }
  assert.deepEqual((await f.history(true, pages)).candidates, []);
  for (const { id, fingerprint } of bindings) {
    assert.ok(!publicText.includes(id));
    assert.ok(!publicText.includes(fingerprint));
  }
}

test('Stop publishes only the verified prefix across inline and SQLite page boundaries', async (t) => {
  for (const count of [1, 8, 9, 127, 128, 129]) {
    const f = await paused(t, 135, count);
    const original = structuredClone(f.job);
    const reads = t.mock.method(f.db, 'readFileContent');
    await f.stop();
    assert.equal(reads.mock.callCount(), 0);
    assert.deepEqual(f.job, original);
    assert.equal(
      f.report().candidatePages,
      count <= 8 ? undefined : Math.ceil(count / 8),
    );
    await privatePrefix(f, expected(f.job).slice(0, count));
  }
});

test('Stop after a failed final receipt binds every checkpointed file without a second readback', async (t) => {
  const f = await fixture(t, 9);
  const commit = t.mock.method(f.db, 'commitTransfer', () => {
    throw Error('interrupted before receipt');
  });
  await assert.rejects(f.transfer(), /interrupted before receipt/);
  commit.mock.restore();
  const job = f.resume();
  assert.equal(job.completed, job.length);
  fs.renameSync(job.root, job.root + '-offline');
  const reads = t.mock.method(f.db, 'readFileContent');
  await migration.stop({ dir: f.dir, job, db: f.db, scope });
  assert.equal(reads.mock.callCount(), 0);
  await privatePrefix(f, expected(job));
});

test('stopping midway through a second inventory page keeps the verified prefix private', async (t) => {
  const f = await paused(t, 270, 257);
  assert.equal(f.job.entries, undefined);
  const actual = [...f.rows]
    .filter(([, row]) => row.kind === 'page')
    .map(([id, row]) => ({
      id,
      fingerprint: digest(
        row.title,
        row.parent,
        JSON.parse(row.meta).files.sha256,
      ),
    }));
  await f.stop();
  await privatePrefix(f, actual);
  f.sql.exec(
    "UPDATE files_import_review_pages SET seal='invalid' WHERE page=0",
  );
  assert.deepEqual((await f.history(true)).candidates, []);
  assert.deepEqual((await f.history(true, 32)).candidates, actual.slice(-1));
});

test('the verified ninth original recovered after a lost acknowledgement moves the stopped review onto two pages', async (t) => {
  const f = await fixture(t, 12);
  const put = f.db.putSetting;
  f.db.putSetting = (key, value) => {
    if (JSON.parse(value).verified === 9) throw Error('lost acknowledgement');
    put(key, value);
  };
  await assert.rejects(f.transfer(), /lost acknowledgement/);
  const job = f.resume();
  assert.equal(job.verified, 8);
  fs.renameSync(job.root, job.root + '-offline');
  const reads = t.mock.method(f.db, 'readFileContent');
  await migration.stop({ dir: f.dir, job, db: f.db, scope });
  const bindings = expected(job).slice(0, 9);
  assert.deepEqual(
    reads.mock.calls.map((c) => c.arguments[0].cruxId),
    [bindings[8].id],
  );
  assert.equal(job.verified, 8);
  assert.equal(f.report().candidatePages, 2);
  await privatePrefix(f, bindings);
});

test('Stop never authorizes an empty, unconfirmed, mismatched, uploaded or provider prefix', async (t) => {
  const empty = await paused(t, 3, 0);
  await empty.stop();
  assert.equal(empty.report().verified, 0);
  assert.deepEqual((await empty.history(true)).candidates, []);
  for (const change of [
    { unconfirmed: true },
    { verified: 1 },
    { verifiedBytes: 1 },
    { cloud: { provider: 'onedrive', source: 'a'.repeat(64), ready: true } },
  ]) {
    const f = await paused(t, 5, 2);
    Object.assign(f.job, change);
    await f.stop();
    assert.equal(f.report().stopped, true);
    assert.equal(f.report().candidates, undefined);
    assert.deepEqual((await f.history(true)).candidates, []);
  }
  const upload = await paused(t, 3, 1, 'upload');
  await upload.stop();
  assert.equal(upload.report().verified, 1);
  assert.deepEqual((await upload.history(true)).candidates, []);
});

test('a stopped receipt needs an exact private prefix marker even if its bindings are intact', async (t) => {
  const f = await paused(t, 4, 2);
  await f.stop();
  const report = f.report();
  assert.equal(report.candidates.length, 2);
  for (const patch of [
    { verifiedPrefix: undefined },
    { verifiedPrefix: 1 },
    { verifiedPrefix: '2' },
    { remaining: undefined },
    { unconfirmed: true },
  ]) {
    f.sql
      .prepare('UPDATE files_transfer_receipts SET report=?')
      .run(JSON.stringify({ ...report, ...patch }));
    assert.deepEqual((await f.history(true)).candidates, []);
    assert.doesNotMatch(
      JSON.stringify(await f.history()),
      /verifiedPrefix|candidate/,
    );
  }
  // A corrupt public count now blocks the whole summary, even when
  // the private marker would otherwise allow the review to proceed.
  f.sql
    .prepare('UPDATE files_transfer_receipts SET report=?')
    .run(JSON.stringify({ ...report, remaining: -1 }));
  await assert.rejects(f.history(true), /Invalid transfer count/);
  await assert.rejects(f.history(), /Invalid transfer count/);
});

test('Stop writes only the final partial page and repairs damaged staging without rewriting intact pages', async (t) => {
  const f = await paused(t, 135, 129);
  const changes = () => f.sql.prepare('SELECT total_changes() n').get().n;
  f.sql.exec("UPDATE files_import_review_pages SET entries='[]' WHERE page=3");
  const before = changes();
  await f.stop();
  // One repaired page, one new page and one receipt.
  assert.equal(changes() - before, 3);
  await privatePrefix(f, expected(f.job).slice(0, 129));
});

test('a failed stopped index does not expose an earlier staged page or prevent the receipt', async (t) => {
  const f = await paused(t, 135, 129);
  assert.equal(
    f.sql.prepare('SELECT count(*) n FROM files_import_review_pages').get().n,
    16,
  );
  const run = f.db.run;
  f.db.run = (sql, args) => {
    if (sql.includes('INTO files_import_review_pages'))
      throw Error('index unavailable');
    return run(sql, args);
  };
  await f.stop();
  assert.equal(f.report().verified, 129);
  assert.equal(f.report().verifiedPrefix, undefined);
  assert.equal(f.report().candidatePages, undefined);
  assert.deepEqual((await f.history(true)).candidates, []);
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
    await transfer({ checkSession() {} });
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

test('paged review publishes only after verification, replay replaces staging and reads one indexed page', async (t) => {
  const { db, job, transfer, history, report, resume, sql, rows } =
    await fixture(t, 145);
  const stop = new AbortController();
  const flushSizes = [];
  const run = db.run;
  db.run = (statement, args) => {
    if (statement.includes('INTO files_import_review_pages'))
      flushSizes.push(JSON.parse(args[2]).length);
    return run(statement, args);
  };
  assert.equal(
    await transfer({
      signal: stop.signal,
      progress: () => {
        if (job.verified === 130) stop.abort();
      },
    }),
    false,
  );
  assert.deepEqual(flushSizes, [16]);
  assert.equal((await history()).total, 0);
  const checkpoint = resume(),
    bindings = expected(job);
  assert.equal(checkpoint.verified, 130);
  assert.ok(!JSON.stringify(checkpoint).includes('candidatePages'));
  const saved = rows.get(bindings[0].id);
  const bytes = saved.bytes;
  saved.bytes = Buffer.from('changed');
  await assert.rejects(transfer({ job: checkpoint }), /verify stored bytes/);
  assert.equal((await history()).total, 0);
  saved.bytes = bytes;
  sql.exec("UPDATE files_import_review_pages SET entries='[]' WHERE page=0");
  await transfer({ job: checkpoint });
  assert.deepEqual(flushSizes, [16, 16, 3]);
  assert.equal(rows.size, job.length);
  assert.equal(report().candidatePages, 19);
  assert.doesNotMatch(
    JSON.stringify(report()),
    /private-|candidates|fingerprint/,
  );
  assert.doesNotMatch(
    JSON.stringify(await history()),
    /candidate|fingerprint|pages/,
  );
  const queries = [];
  const get = db.get;
  db.get = (statement, args) => {
    if (statement.includes('FROM files_import_review_pages'))
      queries.push([statement, args]);
    return get(statement, args);
  };
  assert.deepEqual((await history(true, 18)).candidates, bindings.slice(144));
  assert.equal(queries.length, 1);
  assert.match(
    sql.prepare('EXPLAIN QUERY PLAN ' + queries[0][0]).get(...queries[0][1])
      .detail,
    /SEARCH .*PRIMARY KEY/,
  );
  for (const page of [0, 1, 15, 16, 17])
    assert.deepEqual(
      (await history(true, page)).candidates,
      bindings.slice(page * 8, page * 8 + 8),
    );
  sql.exec(
    'UPDATE files_import_review_pages SET entries=(SELECT entries FROM files_import_review_pages WHERE page=1) WHERE page=0',
  );
  assert.deepEqual((await history(true)).candidates, []);
  assert.deepEqual((await history(true, 1)).candidates, bindings.slice(8, 16));
  assert.equal((await history()).receipt.verified, 145);
});
test('a failed optional index write never publishes a partial review or rejects a good copy', async (t) => {
  const { db, job, transfer, history, report, rows } = await fixture(t, 129);
  const run = db.run;
  let writes = 0;
  db.run = (statement, args) => {
    if (statement.startsWith('INSERT') && ++writes === 2)
      throw Error('synthetic unavailable index');
    return run(statement, args);
  };
  assert.equal(await transfer(), true);
  assert.equal(writes, 2);
  assert.equal(report().verified, 129);
  assert.equal(rows.size, job.length);
  assert.equal(report().candidatePages, undefined);
  assert.deepEqual((await history(true)).candidates, []);
});

test('the receipt transaction retires stopped and expired pages for just that owner', async (t) => {
  const { randomUUID } = require('node:crypto');
  const { collector } = require('./import-review-pages.cjs');
  const dir = fs.mkdtempSync(join(tmpdir(), 'home-review-retention-'));
  const db = await require(process.env.FILES_API).LocalGraphRuntime.create(
    join(dir, 'test.db'),
  );
  t.after(async () => {
    await db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const owner = 'a'.repeat(64),
    other = 'b'.repeat(64);
  const stage = async (owner, id) => {
    const review = collector(db, owner, { job: id, count: 9 });
    for (let i = 0; i < 9; i++)
      await review.add(randomUUID(), 'Fern ' + i, 'parent', 'd'.repeat(64));
    const index = await review.finish();
    assert.equal(index.candidatePages, 2);
    return { owner, id, report: JSON.stringify({ verified: 9, ...index }) };
  };
  const n = async (owner, id) =>
    (
      await db.get(
        'SELECT count(*) AS n FROM files_import_review_pages WHERE owner=? AND job=?',
        [owner, id],
      )
    ).n;
  const partial = randomUUID();
  await stage(owner, partial);
  await db.commitTransfer({
    owner,
    id: partial,
    report: JSON.stringify({ stopped: true }),
  });
  assert.equal(await n(owner, partial), 0);
  const first = randomUUID(),
    second = randomUUID();
  await db.commitTransfer(await stage(owner, first));
  await db.commitTransfer(await stage(other, first));
  await db.commitTransfer(await stage(owner, second));
  for (let i = 0; i < 98; i++)
    await db.commitTransfer({ owner, id: randomUUID(), report: '{}' });
  assert.equal(await n(owner, first), 2);
  await db.commitTransfer({ owner, id: randomUUID(), report: '{}' });
  assert.equal(await n(owner, first), 0);
  assert.equal(await n(owner, second), 2);
  assert.equal(await n(other, first), 2);
});
