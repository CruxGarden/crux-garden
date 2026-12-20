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
  const countSteps = process.argv.includes('--count-steps');
  const firstRows = countSteps || process.argv.includes('--first-rows');
  const owner = await bench('open', 1, () =>
    openFiles(
      resolve(process.env.FILES_API),
      dir,
      undefined,
      undefined,
      false,
      firstRows ? async () => {} : undefined,
    ),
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
    const route = await bench('home-route', 1, () =>
      owner.navigate({ op: 'open', v: 1, id: 22 }),
    );
    assert.equal(route.result.status, 'ready');
    assert.equal(route.result.role, 'home');
    if (process.argv.includes('--continuous-dates')) {
      // Use Files before any Atlas query or title work. Compare with the
      // original Crux records only after measuring the indexed reads.
      const { ids } = await owner.navigate({ op: 'hello', v: 1, id: 23 });
      const query = 'year:2002';
      const read = (query, params = {}, revision = route.result.revision) =>
        owner.request({
          op: 'read',
          windowed: true,
          revision,
          firstRows: true,
          shelf: { id: ids.library, query, ...params },
        });
      const untilPage = async (...args) => {
        let result;
        do {
          result = await read(...args);
        } while (result.progress);
        return result;
      };
      const first = await bench('mixed-files-first', 1, () => untilPage(query));
      const { revision, shelf } = first;
      assert.equal(shelf.ids.length, 96);
      const step = (query, rev = revision) =>
        owner.request({
          op: 'read',
          windowed: true,
          revision: rev,
          shelfCount: 1,
          query,
        });
      assert.equal(shelf.counting, true);
      assert.equal(shelf.total, undefined);
      const slice = await bench('mixed-step', 1, () => step(query));
      assert.equal(slice.shelfCount, 1);
      if (count >= 1000000) assert.ok(slice.progress);
      // Change filters without draining the first count. Stale requests
      // cannot advance the projection or expose a total.
      const stale = await step(query, 'stale');
      assert.equal(stale.total, undefined);
      assert.equal(stale.progress, undefined);
      const other = await bench('mixed-switch', 1, () =>
        untilPage('year:1993'),
      );
      assert.equal(other.shelf.ids.length, 96);
      assert.notDeepEqual(other.shelf.ids, shelf.ids);
      const next = await untilPage(query, { start: 96 }, revision);
      assert.equal(next.shelf.start, 96);
      assert.equal(next.shelf.ids.length, 96);
      assert.equal(new Set([...shelf.ids, ...next.shelf.ids]).size, 192);
      const previous = await untilPage(query, { start: 0 }, revision);
      assert.deepEqual(previous.shelf.ids, shelf.ids);
      const exact = await bench('mixed-finish', 1, async () => {
        let result;
        do {
          result = await step(query);
        } while (result.progress);
        assert.ok(Number.isSafeInteger(result.total));
        return result;
      });
      const year = await map({ query });
      assert.equal(year.hits.total, exact.total);
      assert.deepEqual(
        year.hits.items.map((r) => r.id),
        shelf.ids.slice(0, 24),
      );
      const end = await map({
        query,
        offset: Math.floor((exact.total - 1) / 24) * 24,
        secondPane: true,
      });
      const last = end.hits.items.at(-1).id;
      const anchored = await untilPage(
        query,
        { anchors: ['gone', last] },
        revision,
      );
      assert.equal(anchored.shelf.ids.at(-1), last);
      assert.equal(anchored.shelf.total, exact.total);
      const gap = await bench('mixed-files-miss', 1, () =>
        untilPage('after:2002-05-03 before:2002-05-04'),
      );
      assert.equal(gap.shelf.total, 0);
      // The standalone reference scan never shares the owner connection.
      const db = new (require('node:sqlite').DatabaseSync)(
        join(dir, 'files.db'),
        { readOnly: true },
      );
      try {
        const reference = db
          .prepare(
            "SELECT id FROM cruxes WHERE json_extract(meta,'$.files.modified')>=? AND json_extract(meta,'$.files.modified')<? ORDER BY rowid",
          )
          .all(+new Date(2002, 0, 1), +new Date(2003, 0, 1));
        assert.equal(reference.length, exact.total);
        assert.deepEqual(
          shelf.ids,
          reference.slice(0, 96).map((r) => r.id),
        );
        assert.deepEqual(
          next.shelf.ids,
          reference.slice(96, 192).map((r) => r.id),
        );
        assert.equal(reference.at(-1).id, last);
        console.log(JSON.stringify({ mixedMatches: exact.total }));
      } finally {
        db.close();
      }
      return;
    }
    const home = await bench('first', 1, () => map());
    assert.equal(home.window.count, 14 + 101022 * copies);
    if (firstRows) {
      // Use the same 4096-row title slices as the desktop owner. Deliberately
      // leave the final count outstanding while checking the other pane.
      const page = await bench('first-title-page', 1, () =>
        map({ query: 'First light', firstRows: true }),
      );
      assert.equal(page.hits.counting, true);
      assert.equal(page.hits.total, undefined);
      assert.equal(page.hits.items.length, 24);
      const csv = await bench('first-csv-page', 1, () =>
        map({ query: 'type:csv', firstRows: true, secondPane: true }),
      );
      assert.equal(csv.hits.counting, true);
      assert.equal(csv.hits.items.length, 24);
      await bench('remaining-title-slices', 1, async () => {
        while (await owner.indexSlice()) {}
      });
      for (const sample of [page, csv]) {
        const exact = await bench('exact-' + sample.hits.query, 1, () =>
          map({ query: sample.hits.query, secondPane: sample === csv }),
        );
        assert.equal(
          exact.hits.total,
          (sample === csv ? 25000 : 9000) * copies,
        );
        assert.deepEqual(exact.hits.items, sample.hits.items);
      }
    }
    if (countSteps) {
      // Unseen terms. Alternate panes with a fresh Home route between
      // steps. Keep the earlier exact-query measurements independent.
      const terms = ['First lig', 'type:.csv'];
      const work = [];
      for (const [pane, query] of terms.entries()) {
        const page = await map({ query, firstRows: true, secondPane: !!pane });
        assert.equal(page.hits.counting, true);
        work.push({
          query,
          secondPane: !!pane,
          revision: page.revision,
          pages: new Map([[0, page.hits.items]]),
          times: [],
          done: 0,
        });
      }
      for (const offset of [24, 48, 24, 0]) {
        for (const { query, secondPane, pages } of work) {
          const { hits } = await map({
            query,
            secondPane,
            firstRows: true,
            offset,
          });
          assert.equal(hits.start, offset);
          assert.equal(hits.items.length, 24);
          assert.equal(hits.counting, true);
          assert.equal(hits.total, undefined);
          if (pages.has(offset))
            assert.deepEqual(hits.items, pages.get(offset));
          pages.set(offset, hits.items);
        }
      }
      const routes = [];
      while (work.length) {
        const step = work.shift();
        const { query, secondPane, revision, times } = step;
        const start = performance.now();
        const { hits } = await map({
          query,
          secondPane,
          revision,
          countOnly: true,
        });
        times.push(performance.now() - start);
        assert.equal(hits.items, undefined);
        if (hits.progress) {
          assert.equal(hits.total, undefined);
          assert.ok(
            hits.progress.done > step.done &&
              hits.progress.done - step.done <= 131072,
          );
          step.done = hits.progress.done;
          work.push(step);
        } else {
          assert.equal(hits.total, (secondPane ? 25000 : 9000) * copies);
          const cached = await map({ query, firstRows: true, secondPane });
          assert.equal(cached.hits.total, hits.total);
          assert.equal(cached.hits.items.length, 24);
          for (const [offset, items] of step.pages) {
            const exact = await map({ query, secondPane, offset });
            assert.deepEqual(exact.hits.items, items);
          }
          console.log(
            JSON.stringify({
              name: 'count-step-' + query,
              steps: times.length,
              maxMs: Math.max(...times),
              sumMs: times.reduce((a, b) => a + b, 0),
            }),
          );
        }
        const then = performance.now();
        const reply = await owner.navigate({ op: 'open', v: 1, id: 23 });
        routes.push(performance.now() - then);
        assert.equal(reply.result.role, 'home');
      }
      console.log(
        JSON.stringify({
          name: 'between-counts',
          requests: routes.length,
          maxMs: Math.max(...routes),
          peakMiB: Math.round(process.resourceUsage().maxRSS / 1024),
        }),
      );
    }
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
    if (process.argv.includes('--date-pages')) {
      // The untouched scale corpus has one day of original timestamps
      // and the folders use their live Crux dates. Check both ends in
      // Atlas and Files without assuming that system destinations are files.
      const common = 'year:2026';
      const missing = 'year:1986';
      const files = async (query, params = {}) =>
        (
          await owner.request({
            op: 'read',
            windowed: true,
            revision: home.revision,
            shelf: { id: wide.id, query, ...params },
          })
        ).shelf;
      const first = async (query, secondPane) => {
        let hits;
        do {
          ({ hits } = await map({ query, firstRows: true, secondPane }));
        } while (hits.progress);
        return hits;
      };
      const page = await bench('date-first', 1, () => first(common, false));
      assert.equal(page.items.length, 24);
      assert.deepEqual(page.matchFields, ['modified']);
      assert.equal(page.counting, true);
      const next = await map({ query: common, firstRows: true, offset: 24 });
      assert.equal(next.hits.start, 24);
      assert.equal(next.hits.counting, true);
      const miss = await bench('date-miss', 1, () => first(missing, true));
      assert.equal(miss.total, 0);
      const exact = await bench('date-total', 1, async () => {
        let hits;
        do {
          ({ hits } = await map({
            query: common,
            revision: home.revision,
            countOnly: true,
          }));
        } while (hits.progress);
        assert.equal(hits.total, home.window.count);
        return first(common, false);
      });
      assert.equal(exact.total, home.window.count);
      assert.deepEqual(exact.items, page.items);
      assert.deepEqual(
        (await map({ query: common, offset: 24 })).hits.items,
        next.hits.items,
      );
      const offset = Math.floor((exact.total - 1) / 24) * 24;
      const end = (await map({ query: common, offset })).hits;
      assert.equal(end.start, offset);
      const anchors = ['missing', end.items.at(-1).id];
      const shelf = await bench('date-files', 1, () =>
        files(common, { anchors }),
      );
      assert.equal(shelf.total, exact.total - 14);
      assert.equal(shelf.ids.at(-1), anchors[1]);
      assert.equal((await files(missing)).total, 0);
      assert.deepEqual((await map({ query: common, anchors })).hits, end);
      assert.deepEqual(await files(common, { anchors }), shelf);
    }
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
        // Return to the same identity in the larger Files page after
        // leaving the filtered view. A stale anchor must be ignored.
        const files = async (params) =>
          (
            await owner.request({
              op: 'read',
              windowed: true,
              revision: home.revision,
              shelf: { id: wide.id, ...params },
            })
          ).shelf;
        const end = total - 1 - ((total - 1) % 96);
        const shelf = await files({ query, start: end });
        assert.equal(shelf.total, total);
        assert.equal(shelf.start, end);
        assert.equal(shelf.ids.at(-1), target);
        assert.equal((await files({})).total, 10000);
        const returned = await bench(query + '-files-return', 5, () =>
          files({ query, anchors: ['missing', target] }),
        );
        assert.deepEqual(returned, shelf);
      }
    }
    if (process.argv.includes('--sparse-search')) {
      // --rare changes names and dates on a separate scale copy. The last
      // tree holds the matching PDF and all 33 .c names, far from the start.
      const request = (query, secondPane = false) =>
        map({ query, firstRows: true, secondPane });
      if (count >= 1000000) {
        const pending = await request('txt type:h');
        assert.ok(pending.hits.progress);
        assert.deepEqual(pending.hits.items, []);
        const other = await request('Range marker type:h', true);
        assert.ok(other.hits.progress);
        assert.deepEqual(other.hits.items, []);
        const replacement = await request('Specimen 9999 type:txt');
        assert.equal(replacement.hits.total, 1);
        assert.equal(replacement.hits.items[0].id, leaf.id);
        // Do not expose an incomplete page. The first hit has already
        // passed, and its ID must survive the other pane changing query.
        let continued = other;
        while (continued.hits.progress) {
          const done = continued.hits.progress.done;
          continued = await request('Range marker type:h', true);
          if (continued.hits.progress) {
            assert.ok(continued.hits.progress.done > done);
            assert.deepEqual(continued.hits.items, []);
          }
        }
        assert.equal(continued.hits.total, 2);
        assert.equal(
          new Set(continued.hits.items.map((row) => row.id)).size,
          2,
        );
        const markers = await map({
          query: 'Range marker type:h',
          secondPane: true,
        });
        assert.deepEqual(continued.hits.items, markers.hits.items);
        const restarted = await request('txt type:h');
        assert.ok(restarted.hits.progress.done <= 524288);
      }
      for (const [label, query, total] of [
        ['rare', 'After rain type:pdf', 1],
        ['absent', 'After rain type:zip', 0],
        ['common-miss', 'First light type:csv', 0],
        ['heavy-miss', 'txt type:csv', 0],
        ['unseen', 'UnseenXYZ type:csv', 0],
        ['unseen-shared-prefix', 'First glacier type:csv', 0],
        ['short', 'txt type:x', 0],
        ['late', 'Last light type:c', 33],
        ['date-late', 'year:1999', 33],
        ['date-gap', 'year:2000', 0],
        ['date-clusters', 'year:2008', 1210],
        ['date-scattered', 'year:2014', 900 * copies],
        ['date-mixed-gap', 'year:2020', 0],
        ['distributed', 'First light type:h', 0],
        ['partial', 'Range marker type:h', 2],
        ['common-hit', 'After rain type:txt', 4500 * copies - 1],
      ]) {
        let steps = 0,
          worst = 0,
          done = 0;
        const first = await bench('sparse-' + label, 1, async () => {
          for (;;) {
            const before = performance.now();
            const page = await request(query);
            worst = Math.max(worst, performance.now() - before);
            steps++;
            if (!page.hits.progress) return page;
            const progress = page.hits.progress;
            assert.ok(
              progress.done > done &&
                progress.done - done <= 524288 &&
                progress.done < progress.total,
            );
            assert.deepEqual(page.hits.items, []);
            done = progress.done;
            const route = await owner.navigate({ op: 'open', v: 1, id: 24 });
            assert.equal(route.result.role, 'home');
          }
        });
        if (label === 'distributed' && count >= 1000000) assert.ok(steps > 1);
        const { hits } = first;
        assert.equal(hits.items.length, Math.min(24, total));
        if (total === 1) assert.equal(hits.items[0].title, 'After rain 9.pdf');
        if (total <= 24) assert.equal(hits.total, total);
        console.log(
          JSON.stringify({
            name: 'sparse-steps-' + label,
            steps,
            maxMs: +worst.toFixed(2),
          }),
        );
        if (label === 'late' || label === 'date-late') {
          const second = await map({ query, firstRows: true, offset: 24 });
          assert.equal(second.hits.total, 33);
          assert.equal(second.hits.items.length, 9);
          const anchor = second.hits.items.at(-1).id;
          assert.deepEqual(
            (await map({ query, anchors: [leaf.id, anchor] })).hits,
            second.hits,
          );
        }
        const exact = await bench('sparse-exact-' + label, 1, () =>
          map({ query }),
        );
        assert.equal(exact.hits.total, total);
        assert.deepEqual(hits.items, exact.hits.items);
        const files = await bench(
          'sparse-files-' + label,
          1,
          async () =>
            (
              await owner.request({
                op: 'read',
                windowed: true,
                revision: home.revision,
                shelf: { id: wide.id, query },
              })
            ).shelf,
        );
        assert.equal(files.total, total);
        assert.deepEqual(
          files.ids.slice(0, 24),
          hits.items.map((r) => r.id),
        );
        if (label === 'date-clusters' || label === 'date-scattered') {
          // The middle Atlas and Files pages have different sizes. Verify
          // the anchor resolves to the same identities in the other pane.
          const offset = Math.floor(total / 48) * 24;
          const start = Math.floor(offset / 96) * 96;
          const middle = await bench('middle-' + label, 1, () =>
            map({ query, offset, secondPane: true }),
          );
          assert.equal(middle.hits.start, offset);
          const anchor = middle.hits.items[7].id;
          const anchors = [leaf.id, anchor];
          const returned = await bench('return-' + label, 1, () =>
            map({ query, anchors }),
          );
          assert.deepEqual(returned.hits, middle.hits);
          const { shelf } = await owner.request({
            op: 'read',
            windowed: true,
            revision: home.revision,
            shelf: { id: wide.id, query, anchors },
          });
          assert.equal(shelf.start, start);
          assert.deepEqual(
            shelf.ids.slice(offset - start, offset - start + 24),
            middle.hits.items.map((r) => r.id),
          );
        }
        if (label === 'rare') {
          const target = hits.items[0].id;
          assert.deepEqual(
            (await map({ query, anchors: [leaf.id, target] })).hits,
            exact.hits,
          );
          assert.equal((await map({ query, within: wide.id })).hits.total, 0);
          await map({ query: 'year:1986', secondPane: true });
          const returned = await owner.request({
            op: 'read',
            windowed: true,
            revision: home.revision,
            shelf: { id: wide.id, query, anchors: [leaf.id, target] },
          });
          assert.deepEqual(returned.shelf.ids, [target]);
        }
      }
    }
    if (process.argv.includes('--compound-search')) {
      // Force each pane and Files to replace the previous result. Measure
      // the first usable page independently from any deferred exact total.
      const files = async (query) =>
        (
          await owner.request({
            op: 'read',
            windowed: true,
            revision: home.revision,
            shelf: { id: wide.id, query },
          })
        ).shelf;
      const reset = 'unrelated benchmark type:file';
      if (firstRows) {
        // A separate spelling keeps this count cold even if Atlas has
        // already asked for the same words in the opposite field order.
        const query = 'type:file First light';
        const read = async (start = 0, term = query, anchors) => {
          let reply;
          do {
            reply = await owner.request({
              op: 'read',
              windowed: true,
              revision: home.revision,
              firstRows: true,
              shelf: { id: wide.id, query: term, start, anchors },
            });
          } while (reply.progress);
          return reply.shelf;
        };
        const step = (revision = home.revision) =>
          owner.request({
            op: 'read',
            windowed: true,
            revision,
            shelfCount: 7,
            query,
          });
        const first = await bench('compound-shelf-first', 1, () => read());
        assert.equal(first.counting, true);
        assert.equal(first.total, undefined);
        assert.equal(first.ids.length, 96);
        const stale = await step('old');
        assert.equal(stale.total, undefined);
        assert.equal(stale.progress, undefined);
        const partial = await step();
        assert.equal(partial.shelfCount, 7);
        if (copies >= 10) assert.ok(partial.progress);
        await map({ query: 'First light type:txt', firstRows: true });
        await map({
          query: 'Row type:file',
          firstRows: true,
          secondPane: true,
        });
        const second = await read(96);
        assert.equal(second.start, 96);
        assert.equal(new Set([...first.ids, ...second.ids]).size, 192);
        assert.deepEqual((await read()).ids, first.ids);
        assert.equal((await read(0, 'Specimen 9999 type:file')).total, 1);
        assert.deepEqual((await read()).ids, first.ids);
        const exact = await bench('compound-shelf-finish', 1, async () => {
          let result;
          do {
            result = await step();
          } while (result.progress);
          return result;
        });
        assert.equal(exact.total, 9000 * copies);
        assert.equal((await read()).total, exact.total);
        assert.deepEqual((await read(96)).ids, second.ids);
        assert.deepEqual((await files(query)).ids, first.ids);
        const restored = await read(0, query, [leaf.id, second.ids[95]]);
        assert.equal(restored.start, 96);
        assert.deepEqual(restored.ids, second.ids);
      }
      for (const [label, query, total] of [
        ['broad', 'First light type:file', 9000 * copies],
        ['single', 'Specimen 9999 type:file', 1],
      ]) {
        const first = await bench(
          'compound-' + label + '-atlas',
          5,
          () => map({ query, firstRows: true }),
          () => map({ query: reset }),
        );
        assert.equal(first.hits.items.length, Math.min(24, total));
        if (label === 'broad') {
          assert.equal(first.hits.counting, true);
          assert.equal(first.hits.total, undefined);
          const steps = [];
          let hits,
            done = 0;
          do {
            const start = performance.now();
            ({ hits } = await map({
              query,
              countOnly: true,
              revision: first.revision,
            }));
            steps.push(performance.now() - start);
            if (hits.progress) {
              assert.ok(
                hits.progress.done > done &&
                  hits.progress.done - done <= 131072,
              );
              done = hits.progress.done;
            }
          } while (hits.progress);
          assert.equal(hits.total, total);
          console.log(
            JSON.stringify({
              name: 'compound-count',
              steps: steps.length,
              sumMs: +steps.reduce((x, y) => x + y, 0).toFixed(2),
              maxMs: +Math.max(...steps).toFixed(2),
            }),
          );
        }
        const exact = await map({ query });
        assert.equal(exact.hits.total, total);
        assert.deepEqual(first.hits.items, exact.hits.items);
        const shelf = await bench(
          'compound-' + label + '-files',
          5,
          () => files(query),
          () => files(reset),
        );
        assert.equal(shelf.total, total);
        assert.deepEqual(
          shelf.ids.slice(0, 24),
          exact.hits.items.map((item) => item.id),
        );
      }
      // Check the last partial Files page by identity after both panes
      // have replaced the hit tables. Unrelated rows cannot act as anchors.
      const query = 'First light type:file';
      const total = 9000 * copies;
      const tail = await map({ query, offset: total - 24 });
      const target = tail.hits.items.at(-1).id;
      const readTail = async () =>
        (
          await owner.request({
            op: 'read',
            windowed: true,
            revision: home.revision,
            shelf: { id: wide.id, query, anchors: [leaf.id, target] },
          })
        ).shelf;
      const late = await readTail();
      assert.equal(late.start, Math.floor((total - 1) / 96) * 96);
      assert.equal(late.ids.at(-1), target);
      await map({ query: 'Specimen 9999 type:file', within: wide.id });
      await map({ query: 'year:1986', secondPane: true });
      assert.deepEqual(await readTail(), late);
      const scoped = await bench(
        'compound-single-here',
        5,
        () =>
          map({
            query: 'Specimen 9999 type:file',
            within: wide.id,
            secondPane: true,
          }),
        () => map({ query: reset, secondPane: true }),
      );
      assert.equal(scoped.hits.within, wide.id);
      assert.equal(scoped.hits.total, 1);
      assert.equal(scoped.hits.items[0].id, leaf.id);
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
// Opt-in only. Use a separate, closed copy because this changes the fixture.
async function appendTrial() {
  // A real owner with smaller internal limits exercises the same boundary
  // logic as a large local folder. No limit override is exposed over IPC.
  const split = process.argv.includes('--split-batches');
  const { pathToFileURL } = require('node:url');
  const source = join(trial, 'Append-check');
  fs.mkdirSync(source);
  for (let i = 0; i < 1000; i++)
    fs.writeFileSync(join(source, 'Append-check-' + i + '.txt'), 'Test ' + i);
  const controller = new AbortController();
  let completed = 0,
    reads = 0,
    visible = count;
  let owner, revision, id, old, after;
  async function between() {
    if (!completed || completed % 100 !== 0 || completed === old) return;
    old = completed;
    const t = performance.now();
    const reply = await owner.navigate({
      v: 1,
      id: 12,
      op: 'map',
      query: 'type:file',
      windowed: true,
    });
    assert.equal(reply.result.hits.total, visible);
    assert.ok(reply.result.hits.items.length <= 24);
    reads++;
    console.log(
      'concurrent read',
      completed,
      (performance.now() - t).toFixed(2),
      'ms',
    );
  }
  const open = async () => {
    owner = await openFiles(
      resolve(process.env.FILES_API),
      dir,
      (n, total) => {
        if (total) completed = n;
        if (total && n === 501) controller.abort();
      },
      undefined,
      false,
      between,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      split ? { entries: 167 } : undefined,
    );
    id = (await owner.navigate({ op: 'hello', id: 1, v: 1 })).ids.library;
    const state = await owner.request({ op: 'read', windowed: true });
    revision = state.revision;
    return state;
  };
  const send = async (op, signal) => {
    const reply = await owner.request(
      {
        op,
        windowed: true,
        revision,
        id,
        value: { folder: true, urls: [pathToFileURL(source).href] },
      },
      signal,
    );
    assert.ifError(reply.error);
    revision = reply.revision;
    return reply;
  };
  const verify = async (n) => {
    const reply = await owner.navigate({
      v: 1,
      id: 12,
      op: 'map',
      query: 'type:file',
      windowed: true,
    });
    assert.equal(reply.result.hits.total, count + n);
    while (await owner.indexSlice()) {}
    const found = await owner.navigate({
      v: 1,
      id: 13,
      op: 'map',
      query: 'Append-check-',
      windowed: true,
    });
    assert.equal(found.result.hits.total, n);
    // Check both the live import folder and the fixed file times, even
    // after a partial commit, a reopen and a second tail extension.
    const dates = await owner.navigate({
      v: 1,
      id: 14,
      op: 'map',
      query: 'before:9999-12-31',
      windowed: true,
    });
    assert.equal(dates.result.hits.total, 14 + 101022 * copies + n + 1);
  };
  try {
    await open();
    const review = (await send('inspect')).migration;
    assert.equal(review.count, 1000);
    assert.equal(review.batches, split ? 6 : undefined);
    const paused = await bench('pause', 1, () =>
      send('migrate', controller.signal),
    );
    assert.equal(paused.migration.completed, 501);
    await verify(500);
    await owner.close();
    owner = null;
    visible += 500;
    const recovered = (await open()).migration;
    assert.equal(recovered.completed, 501);
    assert.equal(recovered.batches, review.batches);
    await verify(500);
    after = await bench('resume', 1, () => send('migrate'));
    assert.equal(after.migration, null);
    await verify(1000);
    await owner.close();
    owner = null;
    await open();
    await verify(1000);
    assert.ok(reads >= 8);
    console.log(
      'verified pause, reopen, concurrent frozen reads, resume, title lookup and second reopen',
      reads,
    );
  } finally {
    if (owner) await owner.close();
  }
}

(process.argv.includes('--append-trial') ? appendTrial() : run()).catch(
  (error) => {
    console.error(error);
    process.exitCode = 1;
  },
);
