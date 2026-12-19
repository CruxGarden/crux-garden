// Disposable owner, no personal profile or remote transport. The native model
// probes exchange IDs with the harness and never receive the session key.
const { join } = require('node:path');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const assert = require('node:assert/strict');
async function trial() {
  const [, , runtime, dir, target, ...native] = process.argv;
  const { startHome } = require(join(runtime, 'home.cjs'));
  fs.mkdirSync(dir);
  const home = await startHome(runtime, dir);
  try {
    const url = new URL(home.url);
    async function api(command) {
      const r = await fetch(url.origin + '/api/files', {
        headers: {
          Authorization: 'Bearer ' + url.hash.slice(1),
          'Content-Type': 'application/json',
        },
        method: command ? 'POST' : 'GET',
        body: command ? JSON.stringify(command) : undefined,
      });
      assert.equal(r.status, 200);
      return r.json();
    }
    const initial = await api();
    const library = initial.items[0].id;
    const created = await api({
      op: 'create',
      id: library,
      title: 'Observatory',
      garden: true,
      text: '',
      revision: initial.revision,
    });
    const folder = created.focus;
    const text = 'Morning in the Garden';
    const seeded = await api({
      op: 'create',
      id: folder,
      title: 'First light',
      garden: false,
      text,
      revision: created.revision,
    });
    const note = seeded.focus;
    async function observe(dest) {
      const row = (await api()).items.find((i) => i.id === note);
      if (!dest) return !row;
      return (
        row?.parent === (dest === 'Library' ? library : folder) &&
        row.text === text
      );
    }
    if (target === 'web')
      return await require('./probes/files/browser.cjs')(home.url, observe);
    return await mobile(native, api, observe, { library, folder, note });
  } finally {
    await home.close();
  }
}
async function mobile([bin, ...args], api, observe, { library, folder, note }) {
  let snapshot = await api();
  // The fixture protocol is restricted to this test's printable titles and body.
  function client(op, id = '', to = '') {
    const input = snapshot.items
      .map((i) =>
        [
          i.id,
          i.parent || '-',
          +i.garden,
          +i.modifiable,
          +i.canCreate,
          i.title,
          i.text || '-',
        ].join('\t'),
      )
      .join('\n');
    return execFileSync(bin, [...args, op, id, to], {
      input,
      encoding: 'utf8',
      timeout: 15000,
    })
      .trim()
      .split('\t')
      .filter(Boolean);
  }
  const hits = client('find', 'MORNING');
  assert.deepEqual(hits, [note]);
  const [metadata, parent, focus, linked] = client('atlas', note);
  const report = {
    find: hits.length,
    tags: client('tags', note).filter((id) => id === note).length,
    placement: [],
    recovery: [],
    atlas: [
      metadata === note && parent === folder,
      focus === note && linked === folder,
    ],
  };
  async function change(action, to = '') {
    const [op, id, parent, destination] = client(action, note, to);
    assert.equal(op, action);
    snapshot = await api({
      op,
      id,
      parent,
      to: destination,
      revision: snapshot.revision,
    });
  }
  for (const [id, name] of [
    [library, 'Library'],
    [folder, 'Observatory'],
  ]) {
    await change('move', id);
    report.placement.push(await observe(name));
  }
  await change('trash');
  report.recovery.push(
    client('find', 'MORNING').length === 0 && (await observe(null)),
  );
  await change('restore', folder);
  report.recovery.push(await observe('Observatory'));
  return report;
}
trial()
  .then((result) => console.log('FILES ' + JSON.stringify(result)))
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
