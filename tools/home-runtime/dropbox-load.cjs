// Opt-in rehearsal with the installed Home service and synthetic replies.
// The only writable profile is a temporary copy of the closed Atlas trial.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve, basename } = require('node:path');
const { dropboxFixture } = require('./dropbox-fixture.cjs');
const runtime = resolve(process.env.HOME_RUNTIME);
const { startHome } = require(join(runtime, 'home.cjs'));

function copyTrial(trial, dir) {
  assert.match(basename(trial), /^Garden-Trial-[A-Za-z0-9]+$/);
  assert.ok(fs.lstatSync(join(trial, 'Sources', 'Expeditions')).isDirectory());
  const base = join(trial, 'Home-v1');
  assert.ok(fs.lstatSync(base).isDirectory());
  assert.ok(!fs.existsSync(join(base, 'owner.lock')));
  assert.equal(fs.readdirSync(join(base, 'objects')).length, 0);
  for (const file of ['files.db', 'objects.db', 'files.version']) {
    const from = join(base, file);
    assert.ok(fs.lstatSync(from).isFile());
    assert.ok(!fs.existsSync(from + '-wal'));
    fs.copyFileSync(from, join(dir, file), fs.constants.COPYFILE_EXCL);
  }
}
async function run(dir) {
  const { client, page, cursors, file, reads } = dropboxFixture();
  let folder;
  for (const step of [
    'copy',
    'move',
    'replace',
    'repeat',
    'restore',
    'defer',
    'report',
  ]) {
    const home = await startHome(runtime, dir, { dropboxClient: client });
    try {
      const { ids } = await home.navigate({ v: 1, id: 1, op: 'hello' });
      const id = ids.library;
      let revision;
      async function send(op, value, extra) {
        const res = await home.request({
          op,
          id,
          value,
          revision,
          windowed: true,
          shelf: { id, start: 0 },
          ...extra,
        });
        assert.ifError(res.error);
        if (op !== 'dropboxIssue' && op !== 'dropboxExports')
          assert.ok(res.rows.length <= 144);
        revision = res.revision;
        return res;
      }
      await send('read');
      if (step === 'defer') {
        page(
          step,
          Array.from({ length: 500 }, (_, i) => ({
            ...file('paper' + i, 'Drafts/Entry-' + i + '.paper', ''),
            is_downloadable: false,
          })),
          true,
        );
        const { migration } = await send('inspect', { folder: 'dropbox' });
        assert.equal(migration.cloud.blocked, 500);
        assert.equal(migration.count, 0);
        const deferred = await send('migrate', {
          approve: migration.cloud.review,
          downloadBytes: 0,
          deferExports: 500,
        });
        assert.equal(deferred.migration, null);
        assert.equal(reads.length, 500);
        continue;
      }
      if (step === 'report') {
        const last = await send('dropboxExports', { index: 499 });
        assert.equal(last.total, 500);
        assert.equal(last.issue.kind, 'pending');
        const detailBytes = Buffer.byteLength(JSON.stringify(last));
        assert.ok(detailBytes < 256);
        page(step, [file('later', 'After.txt', 'next page')]);
        const { migration } = await send('inspect', { folder: 'dropbox' });
        assert.equal(migration.cloud.outstanding, 500);
        assert.equal(migration.count, 1);
        const copied = await send('migrate', {
          approve: migration.cloud.review,
          downloadBytes: migration.bytes,
        });
        assert.equal(copied.migration, null);
        assert.equal(reads.length, 501);
        assert.equal((await send('dropboxExports', { index: 0 })).total, 500);
        console.log(
          JSON.stringify({
            step,
            outstanding: last.total,
            detailBytes,
            readTotal: reads.length,
          }),
        );
        continue;
      }
      const hold = step === 'replace' || step === 'repeat';
      if (step === 'replace' || step === 'restore')
        await send('trash', null, { id: folder, expectedParent: id });
      const path = step === 'copy' ? 'Originals' : 'Moved';
      page(
        step,
        Array.from({ length: 500 }, (_, i) =>
          file(
            (hold ? 'replacement' : 'original') + i,
            path + '/Record-' + i + '.txt',
            (hold ? 'replacement ' : 'record ') + i,
          ),
        ),
      );
      const start = performance.now();
      const { migration } = await send('inspect', { folder: 'dropbox' });
      const reviewMs = Math.round(performance.now() - start);
      assert.equal(migration.count, step === 'copy' ? 500 : 0);
      assert.equal(migration.incoming.held, hold ? 500 : 0);
      assert.equal(reads.length, step === 'copy' ? 0 : 500);
      const { review, issue } = migration.cloud;
      let detailBytes = 0;
      if (hold || step === 'move') {
        assert.equal(issue.total, 500);
        const last = await send('dropboxIssue', { review, index: 499 });
        assert.equal(last.issue.index, 499);
        assert.equal(last.issue.kind, hold ? 'held' : 'moved');
        assert.deepEqual(Object.keys(last).sort(), [
          'issue',
          'review',
          'revision',
        ]);
        detailBytes = Buffer.byteLength(JSON.stringify(last));
      } else assert.equal(issue, undefined);
      const copied = await send('migrate', {
        approve: review,
        downloadBytes: migration.bytes,
        keepLocal: hold,
      });
      assert.equal(copied.migration, null);
      assert.equal(reads.length, 500);
      if (step === 'copy') {
        const result = copied.rows.filter(
          (r) => r.garden && r.title === 'Dropbox',
        );
        assert.equal(result.length, 1);
        folder = result[0].id;
      }
      console.log(
        JSON.stringify({
          step,
          reviewMs,
          detailBytes,
          held: migration.incoming.held,
          readTotal: reads.length,
        }),
      );
    } finally {
      await home.close();
    }
  }
  assert.deepEqual(cursors, [
    null,
    'copy',
    'move',
    'replace',
    'repeat',
    'restore',
    'defer',
  ]);
  console.log(
    'Peak RSS in MiB',
    Math.round(process.resourceUsage().maxRSS / 1024),
  );
}
async function main() {
  const dir = fs.mkdtempSync(join(tmpdir(), 'dropbox-rehearsal-'));
  try {
    copyTrial(resolve(process.argv[2]), dir);
    await run(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
