// End the child mid-stream or at the SQLite publication boundary. All accounts and
// bytes are synthetic, and only the parent is allowed to close cleanly.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { basename, join, resolve } = require('node:path');
const { randomUUID } = require('node:crypto');
const { openFiles } = require('./file-owner.cjs');
const {
  driveFixture,
} = require('../../../tools/home-runtime/drive-fixture.cjs');
const api = resolve(process.env.FILES_API || '../api/build/local-runtime');

async function open(dir, drive, progress, signal) {
  const owner = await openFiles(
    api,
    dir,
    progress,
    undefined,
    false,
    undefined,
    undefined,
    undefined,
    drive,
  );
  const root = (await owner.request({ op: 'read' })).rows[0].id;
  const send = (op, value, id = root) =>
    owner.request(
      {
        op,
        id,
        value,
        revision: owner.currentRevision(),
        windowed: true,
        contentOnly: op === 'preview',
      },
      signal,
    );
  return { send, close: owner.close };
}

const MiB = 1024 * 1024;
function streamingDrive() {
  const drive = driveFixture();
  drive.pages.push({
    files: [
      drive.file('a', 'Lake.txt', Buffer.alloc(MiB + 7, 65)),
      drive.file('b', 'Wave.txt', Buffer.alloc(8 * MiB + 13, 66)),
    ],
  });
  return drive;
}

async function interruptStream(dir) {
  const { client } = streamingDrive();
  const { send } = await open(dir, client);
  const { migration: job } = await send('inspect', { folder: 'drive' });
  const partial = join(dir, 'staging', job.cloud.review, 'download.partial');
  const read = client.read;
  client.read = async (path, query) => {
    const result = await read(path, query);
    if (path === '/files/b') {
      const [bytes] = result.body;
      result.body = (async function* () {
        for (let offset = 0; offset < 4 * MiB; offset += MiB)
          yield bytes.subarray(offset, offset + MiB);
        assert.equal(fs.statSync(partial).size, 4 * MiB);
        process.exit(76);
      })();
    }
    return result;
  };
  const result = await send('migrate', {
    approve: job.cloud.review,
    downloadBytes: job.bytes,
  });
  throw Error(result.error || 'Missing streaming interruption');
}

function twoOriginals() {
  const drive = driveFixture();
  drive.pages.push({
    files: [
      drive.file('a', 'River.txt', 'quiet water'),
      drive.file('b', 'Wave.txt', 'white foam'),
    ],
  });
  return drive;
}

async function interrupt(dir, boundary) {
  if (boundary === 'stream') return interruptStream(dir);
  if (boundary === 'checkpoint') {
    const { send } = await open(dir, twoOriginals().client);
    const { migration: job } = await send('inspect', { folder: 'drive' });
    // Lose the process between the first durable original and its
    // checkpoint. No pause, catch or owner shutdown may repair the gap.
    const runtime = require(api).LocalGraphRuntime.prototype;
    const put = runtime.putSetting;
    const { key } = require('./migrate.cjs');
    runtime.putSetting = function (name, value) {
      if (name === key && JSON.parse(value).verified === 1) process.exit(76);
      return put.call(this, name, value);
    };
    const result = await send('migrate', {
      approve: job.cloud.review,
      downloadBytes: job.bytes,
    });
    throw Error(result.error || 'Missing file checkpoint');
  }
  const { client, file, pages } = driveFixture();
  pages.push({
    files: [
      file('a', 'River.txt', 'quiet water'),
      file('b', 'Separate', 'data', 'document'),
    ],
  });
  const read = client.read;
  client.read = async (path, query) => {
    const response = await read(path, query);
    return path.endsWith('/export')
      ? { ...response, size: 10000001 }
      : response;
  };
  const { send } = await open(dir, client);
  const plan = await send('inspect', { folder: 'drive' });
  assert.ifError(plan.error);
  if (boundary === 'review') process.exit(76);
  const job = plan.migration;
  const paused = await send('migrate', {
    approve: job.cloud.review,
    formats: job.cloud.formats,
    downloadBytes: job.bytes,
  });
  assert.ifError(paused.error);
  assert.equal(paused.migration.cloud.oversized, 1);
  if (boundary === 'approval') process.exit(76);
  const proto = require(api).LocalGraphRuntime.prototype;
  const publish = proto.commitCloudPage;
  if (boundary === 'stop') {
    const stop = proto.commitTransfer;
    proto.commitTransfer = async function (...args) {
      await stop.apply(this, args);
      process.exit(76);
    };
  }
  proto.commitCloudPage = async function (...args) {
    if (boundary === 'before') process.exit(76);
    if (boundary === 'stop') throw Error('Interrupted before page publication');
    await publish.apply(this, args);
    process.exit(76);
  };
  const outcome = await send('migrate', {
    approve: paused.migration.cloud.review,
    deferExports: 1,
  });
  if (boundary === 'stop') {
    assert.equal(outcome.migration.verified, 1);
    await send('cancel');
  }
  throw Error(outcome.error || 'Missing page commit');
}

function profile(t) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'cloud-replay-'));
  let owner;
  t.after(async () => {
    await owner?.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const reopen = async (client, progress, signal) => {
    await owner?.close();
    owner = await open(dir, client, progress, signal);
    return owner.send;
  };
  return { dir, reopen };
}

function scenario(t, boundary) {
  const { dir, reopen } = profile(t);
  const child = spawnSync(
    process.execPath,
    [__filename, '--interrupt', dir, boundary],
    { encoding: 'utf8', timeout: 20000 },
  );
  assert.equal(child.status, 76, child.stderr || child.stdout);
  const staging = join(fs.realpathSync(dir), 'staging');
  const jobs = fs.readdirSync(staging);
  assert.equal(jobs.length, 1);
  const stage = join(staging, jobs[0]);
  return { dir, stage, staging, reopen };
}

async function original(send) {
  const rows = (await send('read')).rows.filter((r) =>
    r.title.startsWith('River ['),
  );
  assert.equal(rows.length, 1);
  const { id } = rows[0];
  const preview = await send('preview', null, id);
  assert.ifError(preview.error);
  assert.equal(preview.text, 'quiet water');
  return id;
}

async function checkReceipt(send, stopped) {
  const result = await send('transferHistory', { index: 0 });
  assert.equal(result.total, 1);
  assert.equal(result.receipt.stopped, stopped);
  assert.equal(result.receipt.verified, 1);
  assert.equal(result.receipt.verifiedBytes, 11);
  assert.equal(result.receipt.deferred, stopped ? 0 : 1);
  assert.equal(result.receipt.unresolved, stopped ? 1 : 0);
  assert.doesNotMatch(
    JSON.stringify(result),
    /River|Separate|origin|staging|\.txt|\.docx/,
  );
}

if (process.argv[2] === '--interrupt') {
  interrupt(process.argv[3], process.argv[4]).catch((e) => {
    console.error(e);
    process.exit(1);
  });
} else {
  const { test } = require('node:test');

  function cursorCount(dir) {
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(join(dir, 'files.db'), { readOnly: true });
    try {
      return db
        .prepare(
          "SELECT count(*) n FROM settings WHERE key LIKE 'files:drive:1:%'",
        )
        .get().n;
    } finally {
      db.close();
    }
  }

  test('an expired download stops reading and discards its partial copy', async (t) => {
    const { dir, reopen } = profile(t);
    const drive = twoOriginals();
    const send = await reopen(drive.client);
    const { migration: job } = await send('inspect', { folder: 'drive' });
    let chunks = 0;
    const read = drive.client.read;
    drive.client.read = async (...args) => {
      const reply = await read(...args);
      const [bytes] = reply.body;
      reply.body = (async function* () {
        for (const byte of bytes) {
          if (++chunks === 2) drive.client.closed = true;
          yield Buffer.from([byte]);
        }
      })();
      return reply;
    };
    const paused = await send('migrate', {
      approve: job.cloud.review,
      downloadBytes: job.bytes,
    });
    assert.ok(paused.error);
    assert.equal(chunks, 2);
    assert.equal(paused.migration.verified, 0);
    assert.deepEqual(paused.migration.names, []);
    const stage = join(dir, 'staging', job.cloud.review);
    assert.equal(fs.existsSync(join(stage, 'download.partial')), false);
    assert.equal(cursorCount(dir), 0);
  });

  for (const boundary of [
    'createCrux',
    'commitCloudPage',
    'recordTransfer',
    'SQLITE_FULL',
    'pause',
  ]) {
    test('final copy stays resumable at ' + boundary, async (t) => {
      const { dir, reopen } = profile(t);
      const drive = twoOriginals();
      const controller = new AbortController();
      const send = await reopen(
        drive.client,
        (done, total) => {
          if (boundary === 'pause' && done === total) controller.abort();
        },
        controller.signal,
      );
      const { migration: job } = await send('inspect', { folder: 'drive' });
      if (boundary !== 'pause') {
        const runtime = require(api).LocalGraphRuntime.prototype;
        const method = boundary === 'SQLITE_FULL' ? 'recordTransfer' : boundary;
        const run = runtime[method];
        let calls = 0;
        t.mock.method(runtime, method, function (...args) {
          if (method === 'recordTransfer') {
            // Fail after writing the receipt but before SQLite commits.
            const result = run.apply(this, args);
            if (boundary === 'SQLITE_FULL') throw full('SQLITE_FULL');
            drive.client.closed = true;
            return result;
          }
          if (
            boundary === 'commitCloudPage' ||
            (args[0].initialFiles && ++calls === 2)
          )
            drive.client.closed = true;
          return run.apply(this, args);
        });
      }
      const stopped = await send('migrate', {
        approve: job.cloud.review,
        downloadBytes: job.bytes,
      });
      t.mock.restoreAll();
      if (boundary === 'SQLITE_FULL') assert.match(stopped.error, /space/i);
      const count = boundary === 'createCrux' ? 1 : 2;
      assert.equal(stopped.migration?.verified, count, stopped.error);
      const offline = await reopen();
      const { migration, rows } = await offline('read');
      assert.deepEqual(migration.names, []);
      assert.equal(migration.cloud.review, undefined);
      const imported = (r) => /^(River|Wave) \[/.test(r.title);
      const ids = rows.filter(imported).map((r) => r.id);
      assert.equal(ids.length, count);
      assert.equal(cursorCount(dir), 0);
      assert.equal((await offline('transferHistory', { index: 0 })).total, 0);
      const other = twoOriginals();
      other.client.identity = 'drive:other:home_root';
      const blocked = await reopen(other.client);
      assert.ok((await blocked('migrate')).error);
      assert.deepEqual(other.reads, []);
      const retry = twoOriginals();
      const again = await reopen(retry.client);
      const result = await again('migrate');
      assert.ifError(result.error);
      assert.equal(result.migration, null);
      assert.equal(cursorCount(dir), 1);
      const history = await again('transferHistory', { index: 0 });
      assert.equal(history.total, 1);
      assert.equal(history.receipt.verified, 2);
      const copies = (await again('read')).rows.filter(imported);
      assert.equal(copies.length, 2);
      for (const id of ids) assert.ok(copies.some((r) => r.id === id));
      retry.pages.length = 0;
      retry.pages.push(retry.delta(...retry.records.values()));
      const rescan = await again('inspect', { folder: 'drive' });
      assert.ifError(rescan.error);
      assert.equal(rescan.migration.incoming.unchanged, 2);
      assert.equal(rescan.migration.count, 0);
      assert.deepEqual(retry.reads, []);
    });
  }

  test('an interrupted review skips replacements and links, then retires only its original folder', async (t) => {
    const { dir, stage, reopen } = scenario(t, 'review');
    const original = stage + '-original';
    const other = stage + '-other';
    fs.renameSync(stage, original);
    fs.mkdirSync(stage);
    fs.writeFileSync(join(stage, 'unrelated'), 'keep');
    const offline = async () => {
      const send = await reopen();
      assert.equal((await send('read')).migration, null);
      assert.equal(cursorCount(dir), 0);
    };
    await offline();
    fs.renameSync(stage, other);
    fs.symlinkSync(other, stage, 'junction');
    await offline();
    assert.ok(fs.lstatSync(stage).isSymbolicLink());
    fs.unlinkSync(stage);
    fs.renameSync(original, stage);
    await offline();
    assert.equal(fs.existsSync(stage), false);
    assert.equal(fs.readFileSync(join(other, 'unrelated'), 'utf8'), 'keep');
  });

  test('a busy abandoned review cannot block offline startup', async (t) => {
    const { stage, reopen } = scenario(t, 'review');
    const remove = fs.rmSync;
    const stub = t.mock.method(fs, 'rmSync', (path, ...args) => {
      if (path === stage) throw Object.assign(Error('busy'), { code: 'EBUSY' });
      return remove(path, ...args);
    });
    const first = await reopen();
    assert.equal((await first('read')).migration, null);
    assert.ok(fs.existsSync(stage));
    stub.mock.restore();
    const second = await reopen();
    assert.equal((await second('read')).migration, null);
    assert.equal(fs.existsSync(stage), false);
  });

  test('an unpaired draft ID cannot authorize removal', async (t) => {
    const { dir, stage, reopen } = scenario(t, 'review');
    const db = await require(api).LocalGraphRuntime.open(join(dir, 'files.db'));
    try {
      await db.removeSetting(require('./migrate.cjs').draftKey + ':stage');
    } finally {
      await db.close();
    }
    const send = await reopen();
    assert.equal((await send('read')).migration, null);
    assert.ok(fs.existsSync(stage));
  });

  test('review failure leaves a substituted folder alone', async (t) => {
    const { reopen } = profile(t);
    const drive = streamingDrive();
    const send = await reopen(drive.client);
    const write = fs.writeFileSync;
    let marker;
    const stub = t.mock.method(fs, 'writeFileSync', (path, ...args) => {
      if (typeof path === 'string' && basename(path) === 'links') {
        const stage = join(path, '..');
        fs.renameSync(stage, stage + '-original');
        fs.mkdirSync(stage);
        marker = join(stage, 'unrelated');
        write(marker, 'keep');
        throw full('ENOSPC');
      }
      return write(path, ...args);
    });
    const result = await send('inspect', { folder: 'drive' });
    stub.mock.restore();
    assert.match(result.error, /space.*review/i);
    assert.equal(result.migration, null);
    assert.deepEqual(drive.reads, []);
    await reopen();
    assert.equal(fs.readFileSync(marker, 'utf8'), 'keep');
  });

  // Fault only the active private transfer. Never consume real free space.
  function full(code) {
    return Object.assign(Error('private directory and account details'), {
      code,
    });
  }

  test('full storage during review needs a new review and leaves no downloads', async (t) => {
    const { dir, reopen } = profile(t);
    const drive = streamingDrive();
    const send = await reopen(drive.client);
    const write = fs.writeFileSync;
    const stub = t.mock.method(fs, 'writeFileSync', (path, ...args) => {
      if (typeof path === 'string' && basename(path) === 'links')
        throw full('ENOSPC');
      return write(path, ...args);
    });
    const failed = await send('inspect', { folder: 'drive' });
    stub.mock.restore();
    assert.match(failed.error, /space.*review/i);
    assert.doesNotMatch(failed.error, /Resume|private|connection/);
    assert.equal(failed.migration, null);
    assert.deepEqual(drive.reads, []);
    assert.deepEqual(fs.readdirSync(join(dir, 'staging')), []);
    assert.equal(cursorCount(dir), 0);
  });

  test('full storage before the first checkpoint leaves a review requiring explicit approval', async (t) => {
    const { dir, reopen } = profile(t);
    const drive = streamingDrive();
    const send = await reopen(drive.client);
    const { migration: job } = await send('inspect', { folder: 'drive' });
    const approve = { approve: job.cloud.review, downloadBytes: job.bytes };
    const proto = require(api).LocalGraphRuntime.prototype;
    const put = proto.putSetting;
    const stub = t.mock.method(
      proto,
      'putSetting',
      async function (key, value) {
        if (key === require('./migrate.cjs').key) throw full('SQLITE_FULL');
        return put.call(this, key, value);
      },
    );
    const failed = await send('migrate', approve);
    stub.mock.restore();
    assert.equal(failed.migration.started, false);
    assert.match(failed.error, /space.*review/i);
    assert.doesNotMatch(failed.error, /Resume|private/);
    assert.ok((await send('migrate')).error);
    assert.deepEqual(drive.reads, []);
    assert.equal(cursorCount(dir), 0);
    assert.ifError((await send('migrate', approve)).error);
    assert.equal(cursorCount(dir), 1);
  });

  for (const boundary of [
    'preflight',
    'stream',
    'ready-page-0',
    'ready-manifest',
  ]) {
    test(
      'cloud storage exhaustion at ' +
        boundary +
        ' preserves the approved batch',
      async (t) => {
        const { dir, stage, reopen } = scenario(t, 'stream');
        const drive = streamingDrive();
        const send = await reopen(drive.client);
        let stub;
        if (boundary === 'preflight') {
          stub = t.mock.method(fs, 'statfsSync', () => ({
            bavail: 1n,
            bsize: 4096n,
          }));
        } else if (boundary === 'stream') {
          const open = fs.promises.open;
          stub = t.mock.method(fs.promises, 'open', async (...args) => {
            const handle = await open(...args);
            if (
              args[0] === join(stage, 'download.partial') &&
              args[1] === 'wx'
            ) {
              handle.writeFile = async (bytes) => {
                await handle.write(bytes.subarray(0, 4096));
                drive.client.retrySeconds = 60;
                throw full('ENOSPC');
              };
            }
            return handle;
          });
        } else {
          const write = fs.writeFileSync;
          stub = t.mock.method(fs, 'writeFileSync', (path, data, options) => {
            if (path !== join(stage, boundary))
              return write(path, data, options);
            write(path, data.slice(0, 3), options);
            throw full('EDQUOT');
          });
        }
        const failed = await send('migrate');
        stub.mock.restore();
        delete drive.client.retrySeconds;
        assert.match(failed.error, /space.*Resume/i);
        assert.doesNotMatch(failed.error, /private|busy|verify|Lake|Wave/);
        assert.equal(failed.migration.started, true);
        assert.equal(failed.migration.needsSpace, true);
        assert.equal(failed.migration.verified, 0);
        assert.equal(cursorCount(dir), 0);
        assert.equal(fs.existsSync(join(stage, 'download.partial')), false);
        const saved = fs.readdirSync(join(stage, 'Google Drive'));
        assert.equal(saved.length, boundary.startsWith('ready-') ? 2 : 1);
        assert.equal(drive.reads.length, boundary === 'preflight' ? 0 : 1);
        const offline = await reopen();
        const state = await offline('read');
        assert.deepEqual(state.migration.names, []);
        assert.equal(state.migration.started, true);
        assert.equal(state.migration.cloud.review, undefined);
        assert.equal((await offline('transferHistory', { index: 0 })).total, 0);
        if (boundary === 'ready-page-0') {
          const blockStop = t.mock.method(
            require(api).LocalGraphRuntime.prototype,
            'commitTransfer',
            async () => {
              throw full('SQLITE_FULL');
            },
          );
          assert.match((await offline('cancel')).error, /space/i);
          blockStop.mock.restore();
          assert.ok(fs.existsSync(stage));
          const retryStop = await reopen();
          assert.equal((await retryStop('read')).migration.started, true);
          assert.ifError((await retryStop('cancel')).error);
          const stopped = await retryStop('transferHistory', { index: 0 });
          assert.equal(stopped.receipt.stopped, true);
          assert.equal(stopped.receipt.verified, 0);
          assert.equal(stopped.receipt.remaining, 2);
          assert.equal(cursorCount(dir), 0);
        } else {
          drive.reads.length = 0;
          const resume = await reopen(drive.client);
          assert.equal((await resume('read')).migration.started, true);
          assert.deepEqual(drive.reads, []);
          const result = await resume('migrate');
          assert.ifError(result.error);
          assert.equal(result.migration, null);
          assert.equal(cursorCount(dir), 1);
          assert.deepEqual(
            drive.reads.map(([path]) => path),
            boundary === 'ready-manifest' ? [] : ['/files/b'],
          );
          const history = await resume('transferHistory', { index: 0 });
          assert.equal(history.total, 1);
          assert.equal(history.receipt.verifiedBytes, 9 * MiB + 20);
          const check = await resume('checkCopies', {
            index: 0,
            stamp: history.stamp,
          });
          assert.equal(check.copies.linked, 2);
        }
        assert.equal(fs.existsSync(stage), false);
      },
    );
  }

  for (const fault of ['intact', 'truncated', 'corrupt']) {
    test('cold exit mid-stream with cached original ' + fault, async (t) => {
      const { dir, stage, reopen } = scenario(t, 'stream');
      assert.equal(cursorCount(dir), 0);
      const root = join(stage, 'Google Drive');
      const partial = join(stage, 'download.partial');
      const [first] = fs.readdirSync(root);
      assert.match(first, /^Lake \[/);
      const cached = join(root, first);
      assert.equal(fs.statSync(cached).size, MiB + 7);
      if (fault === 'truncated') fs.truncateSync(cached, 4);
      if (fault === 'corrupt') fs.writeFileSync(cached, Buffer.alloc(MiB + 7));
      const wrong = streamingDrive();
      wrong.client.identity = 'drive:someone_else:home_root';
      for (const client of [undefined, wrong.client]) {
        const blocked = await reopen(client);
        assert.ok((await blocked('migrate')).error);
        assert.equal(cursorCount(dir), 0);
        assert.equal(fs.statSync(partial).size, 4 * MiB);
        assert.ok(fs.existsSync(cached));
        assert.equal((await blocked('transferHistory', { index: 0 })).total, 0);
      }
      assert.deepEqual(wrong.reads, []);
      const drive = streamingDrive();
      let send = await reopen(drive.client);
      if (fault !== 'intact') {
        const failed = await send('migrate');
        assert.match(failed.error, /Resume/);
        assert.equal(cursorCount(dir), 0);
        assert.deepEqual(drive.reads, []);
        assert.equal(fs.existsSync(partial), false);
        assert.equal(fs.existsSync(cached), false);
        assert.equal((await send('transferHistory', { index: 0 })).total, 0);
        send = await reopen(drive.client);
      }
      const finished = await send('migrate');
      assert.ifError(finished.error);
      assert.equal(finished.migration, null);
      assert.equal(cursorCount(dir), 1);
      assert.deepEqual(
        drive.reads.map(([path]) => path),
        fault === 'intact' ? ['/files/b'] : ['/files/a', '/files/b'],
      );
      assert.equal(fs.existsSync(stage), false);
      const ids = (rows) =>
        rows.filter((r) => /^(Lake|Wave) \[/.test(r.title)).map((r) => r.id);
      const originals = ids(finished.rows);
      assert.equal(originals.length, 2);
      assert.equal(new Set(originals).size, 2);
      const offline = await reopen();
      assert.deepEqual(ids((await offline('read')).rows), originals);
      const history = await offline('transferHistory', { index: 0 });
      assert.equal(history.total, 1);
      assert.equal(history.receipt.verifiedBytes, 9 * MiB + 20);
      const check = await offline('checkCopies', {
        index: 0,
        stamp: history.stamp,
      });
      assert.ifError(check.error);
      assert.equal(check.copies.linked, 2);
    });
  }

  test('Resume leaves substituted staging and unrecognized partial links alone', async (t) => {
    const { stage, reopen } = scenario(t, 'stream');
    const drive = streamingDrive();
    const moved = stage + '-moved';
    fs.renameSync(stage, moved);
    fs.mkdirSync(stage);
    // Even if the original inner folder survives, the outer one changed.
    for (const name of fs.readdirSync(moved))
      fs.renameSync(join(moved, name), join(stage, name));
    const partial = join(stage, 'download.partial');
    const send = await reopen(drive.client);
    assert.ok((await send('migrate')).error);
    assert.equal(fs.statSync(partial).size, 4 * MiB);
    for (const name of fs.readdirSync(stage))
      fs.renameSync(join(stage, name), join(moved, name));
    fs.rmdirSync(stage);
    fs.renameSync(moved, stage);
    const other = stage + '-other';
    fs.linkSync(partial, other);
    assert.ok((await send('migrate')).error);
    assert.equal(fs.statSync(other).nlink, 2);
    assert.deepEqual(drive.reads, []);
    fs.unlinkSync(other);
    assert.ifError((await send('migrate')).error);
  });

  test('cold exit after page commit removes private staging offline without replaying a completed import', async (t) => {
    const { stage, staging, reopen } = scenario(t, 'after');
    const unknown = join(staging, randomUUID());
    fs.mkdirSync(unknown);
    const send = await reopen();
    assert.equal((await send('read')).migration, null);
    await checkReceipt(send, false);
    const id = await original(send);
    assert.equal(fs.existsSync(stage), false);
    assert.deepEqual(fs.readdirSync(staging), [basename(unknown)]);
    const drive = driveFixture();
    const again = await reopen(drive.client);
    assert.equal(await original(again), id);
    const deferred = await again('driveExports', { index: 0 });
    assert.equal(deferred.total, 1);
    assert.match(deferred.issue.path, /Separate/);
    drive.pages.push(drive.delta());
    assert.ifError((await again('inspect', { folder: 'drive' })).error);
    assert.equal(
      drive.requests.find(([p]) => p === '/changes')[1].pageToken,
      'baseline',
    );
    assert.ifError((await again('cancel')).error);
    assert.deepEqual(drive.reads, []);
  });

  test('offline Stop verifies a cloud original committed just before a crash and rescan skips it', async (t) => {
    const { dir, stage, reopen } = scenario(t, 'checkpoint');
    const send = await reopen();
    const { migration } = await send('read');
    assert.equal(migration.verified, 0);
    assert.deepEqual(migration.names, []);
    assert.equal(migration.cloud.review, undefined);
    assert.ifError((await send('cancel')).error);
    assert.equal(fs.existsSync(stage), false);
    assert.equal(cursorCount(dir), 0);
    const id = await original(send);
    const history = await send('transferHistory', { index: 0 });
    assert.equal(history.receipt.stopped, true);
    assert.equal(history.receipt.verified, 1);
    assert.equal(history.receipt.verifiedBytes, 11);
    assert.equal(history.receipt.remaining, 1);
    assert.doesNotMatch(
      JSON.stringify(history),
      /River|Wave|origin|staging|\.txt/,
    );
    const drive = twoOriginals();
    const again = await reopen(drive.client);
    const { migration: fresh } = await again('inspect', { folder: 'drive' });
    assert.equal(fresh.incoming.unchanged, 1);
    assert.equal(fresh.count, 1);
    const copied = await again('migrate', {
      approve: fresh.cloud.review,
      downloadBytes: fresh.bytes,
    });
    assert.ifError(copied.error);
    assert.equal(copied.migration, null);
    assert.deepEqual(
      drive.reads.map(([path]) => path),
      ['/files/b'],
    );
    assert.equal(await original(again), id);
    assert.equal(cursorCount(dir), 1);
  });

  test('offline Stop never counts an unreadable cloud copy as verified', async (t) => {
    const { dir, stage, reopen } = scenario(t, 'checkpoint');
    const send = await reopen();
    const runtime = require(api).LocalGraphRuntime.prototype;
    const fail = () => {
      throw Error('Original temporarily unavailable');
    };
    const read = t.mock.method(runtime, 'readFileContent', fail);
    assert.ifError((await send('cancel')).error);
    assert.equal(read.mock.callCount(), 1);
    read.mock.restore();
    assert.equal(cursorCount(dir), 0);
    assert.equal(fs.existsSync(stage), false);
    const { stamp, receipt, checkable } = await send('transferHistory', {
      index: 0,
    });
    assert.equal(checkable, true);
    assert.equal(receipt.stopped, true);
    assert.equal(receipt.unconfirmed, true);
    assert.equal(receipt.verified, 0);
    assert.equal(receipt.verifiedBytes, 0);
    assert.equal(receipt.remaining, 2);
    const lookup = t.mock.method(runtime, 'lookupFileContent', fail);
    const check = async () => {
      const result = await send('checkCopies', { stamp, index: 0 });
      assert.ifError(result.error);
      return result.copies;
    };
    assert.equal((await check()).unreadable, 1);
    lookup.mock.restore();
    assert.equal((await check()).verified, 1);
    assert.deepEqual(
      (await send('transferHistory', { index: 0 })).receipt,
      receipt,
    );
  });

  test('a lost offline Stop reply keeps a single stopped receipt and retires the cached downloads', async (t) => {
    const { stage, reopen } = scenario(t, 'stop');
    const send = await reopen();
    assert.equal((await send('read')).migration, null);
    await checkReceipt(send, true);
    assert.equal(fs.existsSync(stage), false);
    const id = await original(send);
    const drive = driveFixture();
    const again = await reopen(drive.client);
    assert.equal(await original(again), id);
    await checkReceipt(again, true);
    assert.equal((await again('driveExports', { index: 0 })).total, 0);
    drive.pages.push({ files: [drive.file('a', 'River.txt', 'quiet water')] });
    const fresh = await again('inspect', { folder: 'drive' });
    assert.ifError(fresh.error);
    assert.equal(fresh.migration.incoming.unchanged, 1);
    assert.equal(fresh.migration.count, 0);
    assert.ok(drive.requests.some(([p]) => p === '/files'));
    assert.ifError((await again('cancel')).error);
  });

  test('recovery skips pending IDs and receipts from a different owner', async (t) => {
    const { dir, stage, reopen } = scenario(t, 'after');
    const db = await require(api).LocalGraphRuntime.open(join(dir, 'files.db'));
    try {
      const { recoverCloud } = require('./migrate.cjs');
      const settings = Object.fromEntries(
        (await db.listSettings()).map(({ key, value }) => [key, value]),
      );
      const scope = {
        homeId: settings['cruxgarden:local:homeId'],
        authorId: settings['cruxgarden:local:authorId'],
      };
      await recoverCloud(db, { ...scope, authorId: randomUUID() }, dir);
      assert.ok(fs.existsSync(stage));
      await recoverCloud(db, scope, dir, { job: basename(stage) });
      assert.ok(fs.existsSync(stage));
    } finally {
      await db.close();
    }
    await checkReceipt(await reopen(), false);
    assert.equal(fs.existsSync(stage), false);
  });

  test('recovery leaves replacement folders and aliases untouched, then retries only the original', async (t) => {
    const { stage, reopen } = scenario(t, 'after');
    const moved = stage + '-moved';
    fs.renameSync(stage, moved);
    fs.mkdirSync(stage);
    const marker = join(stage, 'unrelated');
    fs.writeFileSync(marker, 'preserve');
    await checkReceipt(await reopen(), false);
    assert.equal(fs.readFileSync(marker, 'utf8'), 'preserve');
    fs.renameSync(stage, stage + '-replacement');
    fs.symlinkSync(moved, stage, 'junction');
    await checkReceipt(await reopen(), false);
    assert.ok(fs.lstatSync(stage).isSymbolicLink());
    assert.ok(fs.existsSync(moved));
    fs.unlinkSync(stage);
    fs.renameSync(moved, stage);
    await checkReceipt(await reopen(), false);
    assert.equal(fs.existsSync(stage), false);
  });

  test('a busy cache cannot re-open a committed page or block offline startup', async (t) => {
    const { stage, reopen } = scenario(t, 'after');
    const remove = fs.rmSync;
    const failure = t.mock.method(fs, 'rmSync', function (path, ...args) {
      if (path === stage) throw Object.assign(Error('busy'), { code: 'EBUSY' });
      return remove(path, ...args);
    });
    const send = await reopen();
    assert.equal((await send('read')).migration, null);
    await checkReceipt(send, false);
    const id = await original(send);
    assert.ok(fs.existsSync(stage));
    failure.mock.restore();
    assert.equal(await original(await reopen()), id);
    assert.equal(fs.existsSync(stage), false);
  });

  test('cold exit before page commit keeps the verified ID and can stop offline without publishing the deferred export', async (t) => {
    const { stage, reopen } = scenario(t, 'before');
    const send = await reopen();
    const state = await send('read');
    assert.equal(state.migration.verified, 1);
    assert.equal(state.migration.cloud.review, undefined);
    assert.equal((await send('transferHistory', { index: 0 })).total, 0);
    assert.ok((await send('migrate')).error);
    assert.ok(fs.existsSync(stage));
    const id = await original(send);
    assert.ifError((await send('cancel')).error);
    assert.equal(fs.existsSync(stage), false);
    const again = await reopen(driveFixture().client);
    await checkReceipt(again, true);
    assert.equal(await original(again), id);
    assert.equal((await again('driveExports', { index: 0 })).total, 0);
  });

  for (const boundary of ['approval', 'before']) {
    test(
      'cold replay at ' +
        boundary +
        ' needs the original Drive and preserves oversized review decisions',
      async (t) => {
        const { stage, reopen } = scenario(t, boundary);
        const other = driveFixture();
        other.client.identity = 'drive:someone_else:home_root';
        const refused = await reopen(other.client);
        const state = await refused('read');
        assert.equal(state.migration.cloud.review, undefined);
        assert.deepEqual(state.migration.names, []);
        assert.ok((await refused('migrate')).error);
        assert.ok(fs.existsSync(stage));
        const drive = driveFixture();
        const send = await reopen(drive.client);
        const { migration } = await send('read');
        const id = boundary === 'before' ? await original(send) : undefined;
        if (!id) {
          assert.match(migration.cloud.issue.path, /Separate/);
          assert.ok((await send('migrate')).error);
          assert.ok(
            (
              await send('migrate', {
                approve: migration.cloud.review,
                deferExports: 0,
              })
            ).error,
          );
        }
        const result = await send(
          'migrate',
          id ? undefined : { approve: migration.cloud.review, deferExports: 1 },
        );
        assert.ifError(result.error);
        assert.equal(result.migration, null);
        await checkReceipt(send, false);
        assert.equal((await send('driveExports', { index: 0 })).total, 1);
        const recovered = await original(send);
        if (id) assert.equal(recovered, id);
        assert.equal(await original(await reopen()), recovered);
        assert.equal(fs.existsSync(stage), false);
        assert.deepEqual(drive.reads, []);
      },
    );
  }
}
