// Run with Node 22 and FILES_API pointing at the local runtime. Never open an
// existing installation. Use the same review, import and preview paths as Home.
const fs = require('node:fs');
const { resolve, join } = require('node:path');
const { pathToFileURL } = require('node:url');
const assert = require('node:assert/strict');
const { openFiles } = require('../garden-view/file-owner.cjs');

const collections = [
  'Field recordings',
  'Family archive',
  'Expeditions',
  'Botanical studies',
  'Light experiments',
  'Studio sessions',
  'Sketchbooks',
  'Story drafts',
  'Workshops',
  'Research library',
];
const locations = [
  'Aurora',
  'Cove',
  'Estuary',
  'Glacier',
  'Lagoon',
  'Mesa',
  'Observatory',
  'Rainforest',
  'Wetlands',
];
const titles = [
  'Arrival',
  'First light',
  'Still water',
  'Swallows',
  'Crossing',
  'Shelter',
  'West wind',
  'After rain',
  'Blue hour',
  'Last light',
];

async function run() {
  const large = process.argv[3] === '10000';
  const count = large ? 10000 : 1000;
  const api = resolve(
    process.env.FILES_API ||
      'tools/home-runtime/node_modules/@cruxgarden/local-api',
  );
  const base = fs.mkdtempSync(
    join(
      resolve(process.argv[2] || require('node:os').tmpdir()),
      'Garden-Trial-',
    ),
  );
  console.log(base);
  const dir = join(base, 'Home-v1');
  fs.mkdirSync(dir);
  const open = () => openFiles(api, dir, undefined, undefined, false, large);
  const owner = await open();
  try {
    let data = await owner.request({ op: 'read' });
    const id = data.rows[0].id;
    assert.equal(data.rows.length, 1);
    const groups = large
      ? Array.from(
          { length: 100 },
          (_, i) => collections[i % 10] + ' ' + (2017 + Math.floor(i / 10)),
        )
      : collections;
    for (const [index, name] of groups.entries()) {
      const folder = join(base, 'Sources', name);
      // Include a single wide sibling list and a deeper branch with the
      // same combined number of files and folders as two regular batches.
      const wide = large && index === 99;
      const deep = large && index === 98;
      const paths = wide
        ? ['']
        : deep
          ? locations.map((p) => join(p, 'Journal'))
          : locations;
      for (const place of paths) {
        const branch = join(folder, place);
        fs.mkdirSync(branch, { recursive: true });
        const names = wide
          ? Array.from({ length: 99 }, (_, j) => 'Specimen ' + (j + 1))
          : deep
            ? titles.slice(0, 9)
            : titles;
        for (const title of names) {
          fs.writeFileSync(
            join(branch, title + '.txt'),
            [name, place, title, '', 'Sample for navigation and preview.'].join(
              '\n',
            ),
            { flag: 'wx' },
          );
        }
      }
      for (const op of ['inspect', 'migrate']) {
        data = await owner.request({
          op,
          id,
          revision: data.revision,
          value: { folder: true, urls: [pathToFileURL(folder).href] },
        });
        assert.ifError(data.error);
        if (op === 'inspect')
          assert.equal(data.migration.count, wide ? 99 : deep ? 81 : 90);
      }
      if (large && (index + 1) % 10 === 0)
        console.log(data.rows.length - 1, 'imported');
    }
  } finally {
    await owner.close();
  }
  const check = await open();
  try {
    const { rows, revision } = await check.request({ op: 'read' });
    assert.equal(rows.length, count + 1);
    assert.equal(rows.filter((r) => r.file === 'original').length, count * 0.9);
    const graph = (await check.navigate({ v: 1, id: 1, op: 'map' })).result;
    const ids = new Set(graph.nodes.map((n) => n.id));
    assert.ok(rows.every((r) => ids.has(r.id)));
    const leaf = rows.find((r) => r.title === 'First light.txt');
    const preview = await check.request({
      op: 'preview',
      revision,
      id: leaf.id,
    });
    assert.match(preview.text, /First light/);
    console.log(
      'Verified ' +
        count * 0.9 +
        ' files, ' +
        count * 0.1 +
        ' Gardens and ' +
        (ids.size - count) +
        ' built-ins after restart.',
    );
  } finally {
    await check.close();
  }
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
