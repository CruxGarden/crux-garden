const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture } = require('./paired-fixture.cjs');

test('Phone imports require a current device grant and stay inside the chosen folder', async (t) => {
  const { pair, home } = await fixture(t);
  const { send, grant } = await pair('Phone', true);
  const reader = await pair('Reader', false);
  const shelf = await send('/api/shelf');
  const folder = await send('/api/shelf', {
    op: 'create',
    id: shelf.items[0].id,
    revision: shelf.revision,
    text: '',
    garden: true,
    title: 'Holiday',
  });
  const id = folder.focus;
  const revision = folder.revision;
  const batch = (path = 'Sea.bin', target = id) =>
    Buffer.concat([
      Buffer.from(
        JSON.stringify({
          id: target,
          revision,
          files: [
            { path, size: 4 },
            { path: 'Sky.txt', size: 1 },
          ],
        }) + '\n',
      ),
      Buffer.from([0, 255, 1, 10, 65]),
    ]);
  const drop = '/api/drop';
  await send(drop, batch(), 403);
  await reader.grant(true, 400);
  await grant(true);
  assert.equal((await send('/api/shelf?id=' + id)).canImport, true);
  await reader.send(drop, batch(), 403);
  await send(drop, batch('Sea.bin', '../outside'), 409);
  await send(drop + '?endpoint=browser', batch(), 403);
  await send(drop, batch(), 415, null, { 'Content-Type': 'application/json' });
  await send(drop, Buffer.from('{"files":[]}\n'), 400);
  await send(drop, batch().subarray(0, -1), 400);
  for (const name of [
    '../outside',
    '/abs',
    'folder/name',
    'file://host',
    '.hidden',
    'Sky.txt',
  ]) {
    await send(drop, batch(name), 400);
  }
  await send(drop, batch(), 403, null, { 'X-Garden-Visit': 'single' });
  await send(drop, batch(), 403, async () => {
    await grant(false);
    await grant(true);
  });
  assert.equal((await send('/api/shelf?id=' + id)).revision, revision);
  await send(drop, batch(), 201);
  await send(drop, batch(), 409);
  await grant(false);
  assert.equal((await send('/api/shelf?id=' + id)).canImport, undefined);
  const { rows } = await home.request({ op: 'read' });
  const saved = rows.filter((row) => rows[row.parent]?.id === id);
  assert.deepEqual(saved.map((row) => [row.title, row.size]).sort(), [
    ['Sea.bin', 4],
    ['Sky.txt', 1],
  ]);
});

test('Desktop, web and phone see the same Library Favorites and reject stale changes', async (t) => {
  const { home, pair } = await fixture(t);
  const { send } = await pair('Phone', true);
  const reader = await pair('Reader', false);
  const initial = await send('/api/shelf?view=files');
  const parent = initial.items[0].id;
  const folder = await send('/api/shelf', {
    op: 'create',
    id: parent,
    revision: initial.revision,
    text: '',
    garden: true,
    title: 'Holiday',
  });
  const note = await send('/api/shelf', {
    op: 'create',
    id: folder.focus,
    revision: folder.revision,
    text: 'Sea',
    garden: false,
    title: 'Blue',
  });
  const favorite = {
    op: 'star',
    id: note.focus,
    parent: folder.focus,
    revision: note.revision,
    favorite: true,
  };
  await reader.send('/api/shelf', favorite, 403);
  await send('/api/shelf', { ...favorite, parent }, 404);
  const saved = await send('/api/shelf', favorite);
  await send('/api/shelf', favorite, 409);
  await send('/api/shelf', { ...favorite, revision: saved.revision }, 409);
  const page = '/api/shelf?query=is%3Afavorite';
  const result = await reader.send(page);
  assert.deepEqual(result.shelf.ids, [note.focus]);
  assert.equal(result.items.find((row) => row.id === note.focus).star, true);
  assert.deepEqual((await send(page + '%20blue')).shelf.ids, [note.focus]);
  assert.deepEqual((await send(page + '%20missing')).shelf.ids, []);
  const pageAgain = await send(page + '&start=1000');
  assert.deepEqual(pageAgain.shelf.ids, [note.focus]);
  assert.equal(pageAgain.shelf.start, 0);
  const desktop = await home.request({ op: 'read' });
  assert.equal(desktop.rows.find((row) => row.id === note.focus).star, true);
  const root = new URL(home.url);
  const toggle = await fetch(root.origin + '/api/shelf', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + root.hash.slice(1),
      'Content-Type': 'application/json',
      'X-Home-History': 'start',
    },
    body: JSON.stringify({
      ...favorite,
      favorite: false,
      revision: saved.revision,
    }),
  });
  assert.equal(toggle.status, 200);
  assert.equal((await toggle.json()).history.undo, 'star');
  assert.deepEqual((await send(page)).shelf.ids, []);
  const rootFavorite = await home.request({
    op: 'star',
    id: folder.focus,
    revision: (await send(page)).revision,
    expectedParent: parent,
  });
  assert.ok(!rootFavorite.error);
  assert.deepEqual((await send(page)).shelf.ids, [folder.focus]);
  const hidden = await home.request({
    op: 'trash',
    id: folder.focus,
    revision: rootFavorite.revision,
    expectedParent: parent,
  });
  assert.ok(!hidden.error);
  assert.deepEqual((await send(page)).shelf.ids, []);
});

test('Home reviews phone imports and navigates Favorites in Files and Atlas', async (t) => {
  const { home, pair } = await fixture(t);
  const { send } = await pair('Phone', true);
  const browser = await require('playwright').chromium.launch({
    headless: true,
  });
  t.after(() => browser.close());
  const page = await browser.newPage({
    deviceScaleFactor: 0.35,
    reducedMotion: 'reduce',
  });
  page.setDefaultTimeout(15000);
  const button = (name) => page.getByRole('button', { name, exact: true });
  const press = (name) => button(name).click();
  await page.goto(home.url);
  await press('Devices');
  for (const name of ['Gyro', 'Wikipedia']) {
    await press('Share ' + name);
    await press('Cancel');
    await press('Share ' + name);
    await press('Allow ' + name);
    await press('Turn off ' + name);
    await button('Share ' + name).waitFor();
  }
  await send('/api/gyro', { op: 'list' }, 403);
  await send('/api/offline', { op: 'search', text: 'Sky' }, 403);
  await press('Enable imports');
  await press('Cancel');
  assert.equal((await send('/api/shelf')).canImport, undefined);
  await press('Enable imports');
  await press('Allow imports');
  await button('Turn off imports').waitFor();
  assert.equal((await send('/api/shelf')).canImport, true);
  await press('Turn off imports');
  await button('Enable imports').waitFor();
  assert.equal((await send('/api/shelf')).canImport, undefined);
  await press('Done');
  await press('New note');
  await page.getByLabel('Name').fill('First light');
  await page.getByLabel('Note').fill('Sky and sea');
  await press('Save');
  await press('Favorite');
  await button('Unfavorite').waitFor();
  await press('Undo favorite change');
  await button('Favorite').waitFor();
  await press('Redo favorite change');
  await button('Unfavorite').waitFor();
  await press('Favorites');
  await page.getByRole('button', { name: /^First light ›/ }).waitFor();
  await press('Atlas');
  await page.getByRole('region', { name: 'Atlas' }).waitFor();
  await page.getByRole('button', { name: /^First light ›/ }).click();
  await press('Atlas');
  await press('Unfavorite');
  await button('Favorite').waitFor();
  await press('Favorites');
  await page.getByText('No results', { exact: true }).waitFor();
});

test('Compact Atlas sends known artwork names without assigning tools by title', async (t) => {
  const { home, pair } = await fixture(t);
  const { ids } = await home.navigate({ v: 1, id: 1, op: 'hello' });
  const { send } = await pair('Phone', true);
  const compact = id => send('/api/atlas?compact=1&id=' + id);
  const root = await compact(ids.home);
  for (const role of ['home', 'gyro', 'mood', 'settings', 'library', 'apps']) {
    const item = root.items.find(row => row.id === ids[role]);
    assert.equal(item?.symbol, role);
    assert.equal(item.role, undefined);
  }
  const apps = await compact(ids.apps);
  for (const role of ['apps', 'music', 'photos', 'calendar']) {
    const item = apps.items.find(row => row.id === ids[role]);
    assert.equal(item?.symbol, role);
    assert.equal(item.openable, false);
    assert.equal(item.role, undefined);
  }
  const shelf = await send('/api/shelf?view=files');
  const folder = await send('/api/shelf', {
    op: 'create',
    id: shelf.items[0].id,
    revision: shelf.revision,
    text: '',
    garden: true,
    title: 'Music',
  });
  const copy = (await compact(folder.focus)).items.find(row => row.id === folder.focus);
  assert.equal(copy.garden, true);
  assert.equal(copy.symbol, undefined);
  assert.equal(copy.openable, true);
});

test('A saved Builder project keeps its mark when moving between Files and Atlas', async (t) => {
  const { home, pair } = await fixture(t);
  const { send } = await pair('Reader', false);
  const { revision } = await send('/api/shelf?view=files');
  const { result } = await home.navigate({
    v: 1, op: 'builder', id: 1, revision,
    value: { action: 'save', kind: 'app', title: 'Photos', body: '# Game\n= Stars' },
  });
  assert.ifError(result.error);
  const id = result.project.id;
  for (const url of ['/api/atlas?compact=1&id=' + id, '/api/shelf?view=files']) {
    const item = (await send(url)).items.find(row => row.id === id);
    assert.equal(item.title, 'Photos');
    assert.equal(item.symbol, 'app', url.split('?')[0]);
    assert.equal(item.builder, undefined);
  }
});
