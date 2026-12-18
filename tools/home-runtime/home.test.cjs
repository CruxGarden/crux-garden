const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const runtime = process.env.HOME_RUNTIME;
const { startHome } = require(join(runtime, 'home.cjs'));
async function session(t) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'garden-'));
  let home,
    changes = 0;
  async function open() {
    home = await startHome(runtime, dir, { changed: () => changes++ });
    const url = new URL(home.url);
    const endpoint = url.origin + '/api/files';
    const headers = {
      Authorization: 'Bearer ' + url.hash.slice(1),
      'Content-Type': 'application/json',
    };
    const get = () => fetch(endpoint, { headers }).then((r) => r.json());
    const post = (data) =>
      fetch(endpoint, { headers, method: 'POST', body: JSON.stringify(data) });
    return {
      home,
      url,
      endpoint,
      headers,
      get,
      post,
      changes: () => changes,
      restart: async () => {
        await home.close();
        return open();
      },
    };
  }
  t.after(async () => {
    await home?.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return open();
}
test('one empty profile, two transports, durable notes and stale-write protection', async (t) => {
  const { get, post, home, changes, restart, headers } = await session(t);
  const initial = await get();
  assert.equal(initial.items.length, 1);
  const parent = initial.items[0].id;
  const created = await home.request({
    op: 'create',
    revision: initial.revision,
    id: parent,
    value: { title: 'Lagoon', garden: true },
  });
  const fresh = await get();
  assert.equal(fresh.items[1].title, 'Lagoon');
  assert.equal(fresh.revision, created.revision);
  const request = {
    op: 'create',
    id: created.focus,
    garden: false,
    title: 'Night',
    text: 'Rain',
    revision: fresh.revision,
  };
  const [first, second] = await Promise.all([post(request), post(request)]);
  assert.deepEqual([first.status, second.status].sort(), [200, 409]);
  assert.equal(changes(), 1);
  const desktop = await home.request({ op: 'read' });
  const note = desktop.rows[2];
  assert.equal(note.description, 'Rain');
  assert.equal(note.parent, 1);
  const edit = await home.request({
    op: 'edit',
    id: note.id,
    value: 'Leaves',
    revision: desktop.revision,
  });
  assert.equal((await get()).items[2].text, 'Leaves');
  assert.equal(
    (
      await post({
        op: 'edit',
        id: note.id,
        text: 'Lost',
        revision: desktop.revision,
      })
    ).status,
    409,
  );
  assert.equal(
    (
      await post({
        op: 'edit',
        id: note.id,
        text: 'Mist',
        revision: edit.revision,
      })
    ).status,
    200,
  );
  assert.equal(
    (await home.request({ op: 'read' })).rows[2].description,
    'Mist',
  );
  const next = await restart();
  assert.equal((await next.get()).items[2].text, 'Mist');
  assert.equal((await fetch(next.endpoint, { headers })).status, 401);
});
test('only same-origin clients with a current grant can read or write', async (t) => {
  const { get, post, home, url, headers, endpoint } = await session(t);
  assert.equal(url.hostname, '127.0.0.1');
  const index = await fetch(url.origin);
  assert.ok(
    index.headers
      .get('content-security-policy')
      .includes("frame-ancestors 'none'"),
  );
  assert.equal((await index.text()).includes(url.hash.slice(1)), false);
  assert.equal((await fetch(endpoint)).status, 401);
  assert.equal(
    (
      await fetch(endpoint, {
        headers: { ...headers, Origin: 'https://example.com' },
      })
    ).status,
    403,
  );
  assert.equal((await fetch(url.origin + '/home.cjs')).status, 404);
  assert.equal(
    (
      await fetch(endpoint, {
        method: 'POST',
        headers,
        body: 'x'.repeat(82000),
      })
    ).status,
    413,
  );
  const initial = await get();
  for (const op of [
    'inspect',
    'migrate',
    'export',
    'gyro',
    'trash',
    'read',
    '__proto__',
  ])
    assert.equal(
      (
        await post({
          op,
          id: initial.items[0].id,
          text: '',
          revision: initial.revision,
        })
      ).status,
      400,
    );
  const sub = await home.request({
    op: 'create',
    id: initial.items[0].id,
    revision: initial.revision,
    value: { title: 'Sub', garden: true },
  });
  const child = await home.request({
    op: 'create',
    id: sub.focus,
    revision: sub.revision,
    value: { title: 'Secret', description: 'Private' },
  });
  const trash = await home.request({
    op: 'trash',
    id: sub.focus,
    revision: child.revision,
  });
  assert.equal(trash.error, undefined);
  assert.equal((await get()).items.length, 1);
  assert.equal(
    (
      await post({
        op: 'edit',
        id: child.focus,
        text: '',
        revision: trash.revision,
      })
    ).status,
    404,
  );
});
