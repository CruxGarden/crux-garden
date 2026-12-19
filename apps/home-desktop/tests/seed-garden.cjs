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
  const open = () => openFiles(api, dir, undefined, undefined, false);
  const owner = await open();
  try {
    let data = await owner.request({ op: 'read' });
    const id = data.rows[0].id;
    assert.equal(data.rows.length, 1);
    for (const name of collections) {
      const folder = join(base, 'Sources', name);
      for (const place of locations) {
        const branch = join(folder, place);
        fs.mkdirSync(branch, { recursive: true });
        for (const title of titles) {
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
        if (op === 'inspect') assert.equal(data.migration.count, 90);
      }
    }
  } finally {
    await owner.close();
  }
  const check = await open();
  try {
    const { rows, revision } = await check.request({ op: 'read' });
    assert.equal(rows.length, 1001);
    assert.equal(rows.filter((r) => r.file === 'original').length, 900);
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
      'Verified 900 files, 100 Gardens and ' +
        (ids.size - 1000) +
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
