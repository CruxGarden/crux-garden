const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture } = require('./fixture.cjs');
const { reader } = require('./reader.cjs');

test('a scoped listing filters links, record metadata, and unrelated files', async (t) => {
  const { owner, rows, draft, close } = await fixture();
  t.after(close);
  const browse = reader(owner, (peer) =>
    peer === 'phone' ? { member: rows[0].id, device: rows[1].id } : null,
  );
  const list = await browse('phone', { op: 'list' });
  assert.equal(list.length, 6);
  assert.deepEqual(
    list.find((x) => x.id === rows[2].id),
    { id: rows[2].id, title: rows[2].title, parent: rows[1].id, links: [] },
  );
  assert.equal(list[0].parent, null);
  assert.equal(JSON.stringify(list).includes(rows[7].id), false);
  assert.equal(JSON.stringify(list).includes('Morning in the Garden'), false);
  assert.equal(await browse('other', { op: 'list', peer: 'phone' }), null);
  assert.equal(await browse('phone', { op: 'read', id: rows[7].id }), null);
  assert.equal(await browse('phone', { op: 'read', id: '../draft.txt' }), null);
  assert.equal(await browse('phone', { op: 'trash', id: draft }), null);
  assert.equal(
    await browse('phone', { op: 'read', id: draft }),
    'Morning in the Garden',
  );
});

test('re-evaluate both scopes after move, ancestor Trash and revocation', async (t) => {
  const { owner, rows, draft, mutate, close } = await fixture();
  t.after(close);
  const grant = { member: rows[1].id, device: rows[0].id };
  const browse = reader(owner, () => grant);
  const read = () => browse('phone', { op: 'read', id: draft });
  assert.equal(await read(), 'Morning in the Garden');
  await mutate('move', draft, rows[6].id);
  assert.equal(await read(), null);
  await mutate('move', draft, rows[1].id);
  await mutate('trash', rows[1].id);
  assert.equal(await read(), null);
  await mutate('trash', rows[1].id);
  assert.equal(await read(), 'Morning in the Garden');
  grant.device = rows[6].id;
  assert.equal(await read(), null);
  grant.device = draft;
  assert.equal((await browse('phone', { op: 'list' })).length, 1);
  grant.member = null;
  assert.equal(await read(), null);
});

test('revocation during a content read suppresses the result', async (t) => {
  const { owner, rows, draft, close } = await fixture();
  t.after(close);
  let grant = { member: rows[0].id, device: draft };
  const browse = reader(
    {
      async request(msg) {
        const result = await owner.request(msg);
        if (msg.op === 'preview') grant = null;
        return result;
      },
    },
    () => grant,
  );
  assert.equal(await browse('phone', { op: 'read', id: draft }), null);
});
