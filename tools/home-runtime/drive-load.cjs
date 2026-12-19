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
  let folder;
  for (const step of ['list', 'update', 'hold', 'replay']) {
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
      if (step === 'list') pages.push({ files: initial });
      else {
        const batch = initial.slice();
        batch[0] = file(
          'record0',
          'Draft 0',
          'changed',
          'document',
          undefined,
          '2',
        );
        if (hold) batch[1] = file('other', 'Draft 1', 'replacement');
        pages.push({ ...delta(...batch), newStartPageToken: step });
      }
      const before = reads.length;
      const start = performance.now();
      const { migration } = await send('inspect', { folder: 'drive' });
      const reviewMs = Math.round(performance.now() - start);
      assert.equal(reads.length, before);
      assert.equal(migration.count, step === 'list' ? 500 : hold ? 0 : 1);
      assert.equal(migration.incoming.held, hold ? 500 : 0);
      const result = await send('migrate', {
        approve: migration.cloud.review,
        downloadBytes: migration.bytes,
        formats: migration.cloud.formats,
        keepLocal: hold,
      });
      assert.equal(result.migration, null);
      assert.equal(reads.length, before + migration.count);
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
          held: migration.incoming.held,
          copied: migration.count,
          totalReads: reads.length,
        }),
      );
    } finally {
      await home.close();
    }
  }
  assert.deepEqual(
    requests.filter(([p]) => p === '/changes').map(([, q]) => q.pageToken),
    ['baseline', 'update', 'hold'],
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
