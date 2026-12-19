// Navigation only. Use the same local API as the pinned Qt scale trial.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { join, resolve, basename } = require('node:path');
const { openFiles } = require('../garden-view/file-owner.cjs');
const trial = fs.realpathSync(process.argv[2]);
const count = Number(process.argv[3]);
const dir = join(trial, 'Home-v1');
assert.match(basename(trial), /^Garden-Trial-[a-zA-Z0-9]+$/);
assert.equal(
  fs.readFileSync(join(trial, '.scale-atlas'), 'utf8'),
  'Expeditions 100K\n',
);
assert.ok(!fs.existsSync(join(dir, 'owner.lock')));
const copies = count / 100000;

async function bench(name, repeats, fn, prepare) {
  const times = [];
  let cpuMicros = 0;
  let result;
  for (let i = 0; i < repeats; i++) {
    if (prepare) await prepare();
    const cpu = process.cpuUsage();
    const started = performance.now();
    result = await fn(i);
    times.push(performance.now() - started);
    const { user, system } = process.cpuUsage(cpu);
    cpuMicros += user + system;
  }
  times.sort((a, b) => a - b);
  const quantile = (q) => Number(times[Math.ceil(q * repeats) - 1].toFixed(2));
  console.log(
    JSON.stringify({
      name,
      repeats,
      p50: quantile(0.5),
      p95: quantile(0.95),
      cpuMsPerCall: Math.round(cpuMicros / repeats / 10) / 100,
      peakMiB: Math.round(process.resourceUsage().maxRSS / 1024),
    }),
  );
  return result;
}

async function run() {
  const owner = await bench('open', 1, () =>
    openFiles(resolve(process.env.FILES_API), dir, undefined, undefined, false),
  );
  try {
    const map = async (params = {}) =>
      (
        await owner.navigate({
          v: 1,
          id: 1,
          op: 'map',
          windowed: true,
          ...params,
        })
      ).result;
    const home = await bench('first', 1, () => map());
    assert.equal(home.window.count, 13 + 101023 * copies);
    const broad = await bench('broad', 5, () => map({ query: 'First light' }));
    assert.equal(broad.hits.total, 9000 * copies);
    const match = await bench('single', 5, () =>
      map({ query: 'Specimen 9999' }),
    );
    assert.equal(match.hits.total, 1);
    const leaf = match.hits.items[0];
    const branch = await map({ focus: leaf.id });
    const wide = branch.nodes.find((x) => x.title === 'Research library 2026');
    const page = await bench('atlas', 100, async (i) => {
      const result = await map({ focus: wide.id, offset: i * 96 });
      assert.equal(result.window.start, i * 96);
      return result;
    });
    assert.equal(
      page.nodes.reduce((n, r) => n + 1 + r.folded, 0),
      home.window.count,
    );
    const shelf = await bench('files', 100, async (i) => {
      const result = await owner.request({
        op: 'read',
        windowed: true,
        revision: home.revision,
        shelf: { id: wide.id, start: i * 96 },
      });
      assert.equal(result.shelf.start, i * 96);
      return result;
    });
    assert.equal(shelf.shelf.total, 10000);
    const title = copies === 1 ? 'Expeditions' : 'Archive ' + copies;
    const newest = (await map({ query: title })).hits.items.find(
      (x) => x.title === title,
    );
    assert.ok(newest);
    const newestPage = await map({ focus: newest.id });
    assert.ok(newestPage.window.ids.length);
    if (process.argv.includes('--type-pages')) {
      // The last item is both a deep page and a history anchor. A query
      // in the other pane cannot displace the authorized return target.
      for (const [query, total] of [
        ['type:file', count],
        ['type:csv', count / 4],
      ]) {
        const offset = total - 1 - ((total - 1) % 24);
        const last = await bench(query + '-last', 5, () =>
          map({ query, offset }),
        );
        assert.equal(last.hits.total, total);
        assert.equal(last.hits.start, offset);
        assert.equal(last.hits.items.length, total - offset);
        const target = last.hits.items.at(-1).id;
        const other = await map({ query: 'Specimen 9999', secondPane: true });
        assert.equal(other.hits.total, 1);
        const back = await bench(query + '-return', 5, () =>
          map({ query, anchors: ['missing', target] }),
        );
        assert.deepEqual(back.hits, last.hits);
      }
    }
    if (process.argv.includes('--scope-search')) {
      // Alternate away from the measured term to evict only the last result.
      // Reuse the loaded owner, SQLite indexes and OS filesystem cache.
      const reset = () => map({ query: 'unrelated benchmark' });
      for (const [name, query, all, here] of [
        ['title', 'Specimen 9999', 1, 1],
        ['type', 'type:csv', 25000 * copies, 2500],
        ['year', 'year:1986', 0, 0],
      ]) {
        for (const [suffix, within, expected] of [
          ['all', undefined, all],
          ['here', wide.id, here],
        ]) {
          const result = await bench(
            name + '-' + suffix,
            10,
            async () => {
              const result = await map({ query, within });
              assert.equal(result.hits.total, expected);
              return result;
            },
            reset,
          );
          assert.equal(result.hits.within, within);
        }
      }
    }
    console.log(
      JSON.stringify({
        count,
        identities: home.window.count,
        nodes: page.nodes.length,
        bytes: Buffer.byteLength(JSON.stringify(page)),
        newest: title,
      }),
    );
  } finally {
    await owner.close();
  }
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
