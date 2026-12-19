// Exercise the packaged owner against a copy of the generated 100K library.
const assert = require('node:assert/strict');
const { resolve } = require('node:path');
const { driveFixture } = require('./drive-fixture.cjs');
const runtime = resolve(process.env.HOME_RUNTIME);
const { startHome } = require(resolve(runtime, 'home.cjs'));
async function run(dir) {
  const { client, requests, reads, file, delta, pages } = driveFixture();
  const initial = Array.from({ length: 500 }, (_, i) =>
    file(
      'record' + i,
      'Draft ' + (i % 250),
      'version ' + i,
      i % 10 ? '' : 'document',
    ),
  );
  const limits = process.argv.includes('--limits');
  const many = process.argv.includes('--changes');
  assert.ok(!(many && limits), 'Run the change and export trials separately.');
  const read = client.read;
  let folder;
  const steps = limits
    ? ['list', 'recover']
    : ['list', 'update', 'hold', 'replay'];
  for (const step of steps) {
    // Reject only the original generated documents. Reopen the owner before
    // offering smaller revisions so the pending list must survive a restart.
    client.read =
      limits && step === 'list'
        ? async (path, query) => {
            const response = await read(path, query);
            return query.mimeType ? { ...response, size: 10000001 } : response;
          }
        : read;
    const home = await startHome(runtime, dir, { driveClient: client });
    try {
      const { ids } = await home.navigate({ v: 1, id: 1, op: 'hello' });
      const id = ids.library;
      let revision;
      const send = async (op, value, extra) => {
        const result = await home.request({
          op,
          value,
          id,
          revision,
          windowed: true,
          shelf: { id, start: 0 },
          ...extra,
        });
        assert.ifError(result.error);
        assert.ok(result.rows.length <= 144);
        revision = result.revision;
        return result;
      };
      await send('read');
      const hold = step === 'hold' || step === 'replay';
      if (step === 'hold')
        await send('trash', null, { id: folder, expectedParent: id });
      const pending = async () => {
        const report = await home.request({
          op: 'driveExports',
          id,
          revision,
          value: { index: 0 },
        });
        assert.ifError(report.error);
        return report.total;
      };
      if (step === 'list') pages.push({ files: initial });
      else if (step === 'recover') {
        assert.equal(await pending(), 50);
        pages.push(
          delta(
            ...initial.map((item, i) =>
              i % 10
                ? item
                : file(
                    item.id,
                    item.name,
                    'small ' + i,
                    'document',
                    undefined,
                    '2',
                  ),
            ),
          ),
        );
      } else {
        const batch = initial.slice();
        batch[0] = file(
          'record0',
          'Draft 0',
          'changed',
          'document',
          undefined,
          '2',
        );
        if (many) {
          for (let i = 1; i < batch.length; i++)
            batch[i] = file(
              initial[i].id,
              initial[i].name,
              'revised ' + i,
              i % 10 ? '' : 'document',
              undefined,
              '2',
            );
        }
        if (hold) batch[1] = file('other', 'Draft 1', 'replacement');
        pages.push({ ...delta(...batch), newStartPageToken: step });
      }
      const before = reads.length;
      const start = performance.now();
      const { migration } = await send('inspect', { folder: 'drive' });
      const reviewMs = Math.round(performance.now() - start);
      assert.equal(reads.length, before);
      const expected = {
        list: 500,
        update: many ? 500 : 1,
        hold: 0,
        replay: 0,
        recover: 50,
      };
      assert.equal(migration.count, expected[step]);
      assert.equal(migration.incoming.held, hold ? 500 : 0);
      if (step === 'update') {
        const { issue, review } = migration.cloud;
        assert.equal(issue.total, expected.update);
        assert.equal(issue.local.edited, false);
        assert.ok(JSON.stringify(migration).length < 8192);
        if (many) {
          const last = await home.request({
            op: 'driveIssue',
            id,
            revision,
            value: { review, index: 499 },
          });
          assert.ifError(last.error);
          assert.equal(last.issue.index, 499);
          assert.equal(last.issue.local.edited, false);
          assert.notEqual(last.issue.local.id, issue.local.id);
          assert.ok(JSON.stringify(last).length < 2048);
        }
        assert.equal(reads.length, before);
      }
      let result = await send('migrate', {
        approve: migration.cloud.review,
        downloadBytes: migration.bytes,
        formats: migration.cloud.formats,
        keepLocal: hold,
      });
      let deferred = 0;
      if (limits && step === 'list') {
        const { cloud, count } = result.migration;
        deferred = cloud.oversized;
        assert.equal(deferred, 50);
        assert.equal(count, 450);
        assert.equal(
          result.rows.some((r) => r.title === 'Google Drive'),
          false,
        );
        result = await send('migrate', {
          approve: cloud.review,
          deferExports: deferred,
        });
      }
      assert.equal(result.migration, null);
      if (limits) assert.equal(await pending(), deferred);
      const activity = await home.request({
        op: 'transferHistory',
        id,
        revision,
        value: { index: 0 },
      });
      assert.ifError(activity.error);
      const { receipt } = activity;
      assert.equal(receipt.verified, migration.count - deferred);
      assert.equal(receipt.deferred, deferred);
      assert.equal(receipt.held, migration.incoming.held);
      assert.equal(receipt.unchanged, migration.incoming.unchanged);
      assert.equal(
        receipt.converted,
        step === 'list' || (many && step === 'update')
          ? 50 - deferred
          : receipt.verified,
      );
      assert.equal(activity.total, steps.indexOf(step) + 1);
      assert.equal(reads.length, before + migration.count);
      const checkStart = performance.now();
      const check = await home.request({
        op: 'checkCopies',
        id,
        revision,
        value: { index: 0, stamp: activity.stamp },
      });
      const checkMs = Math.round(performance.now() - checkStart);
      assert.ifError(check.error);
      const { copies } = check;
      assert.equal(copies.linked, reads.length - (limits ? 50 : 0));
      assert.equal(copies.held, hold ? 500 : 0);
      assert.equal(copies.verified, copies.linked - copies.held);
      assert.equal(copies.unreadable + copies.edited + copies.missing, 0);
      assert.equal(copies.pending, deferred);
      assert.equal(reads.length, before + migration.count);
      assert.ok(JSON.stringify(check).length < 1024);
      if (copies.verified) {
        const { copy } = await home.request({
          op: 'checkedCopy',
          id,
          revision,
          value: {
            checkId: check.checkId,
            state: 'verified',
            index: copies.verified - 1,
          },
        });
        assert.equal(copy.total, copies.verified);
        assert.ok(JSON.stringify(copy).length < 1024);
        const located = await send('read', null, {
          shelf: { id: copy.id, locate: true },
        });
        assert.equal(located.focus, copy.id);
        assert.ok(located.shelf.ids.includes(copy.id));
        if (step === 'list') assert.ok(located.shelf.start > 0);
      }
      if (step === 'list') {
        folder = result.rows.find(
          (r) => r.garden && r.title === 'Google Drive',
        ).id;
        assert.ok(folder);
      }
      console.log(
        JSON.stringify({
          step,
          reviewMs,
          checkMs,
          checked: copies.verified,
          held: migration.incoming.held,
          copied: migration.count - deferred,
          deferred,
          totalReads: reads.length,
        }),
      );
    } finally {
      await home.close();
    }
  }
  assert.deepEqual(
    requests.filter(([p]) => p === '/changes').map(([, q]) => q.pageToken),
    limits ? ['baseline'] : ['baseline', 'update', 'hold'],
  );
  console.log(
    'Peak RSS in MiB',
    Math.round(process.resourceUsage().maxRSS / 1024),
  );
}
require('./cloud-trial.cjs')(run).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
