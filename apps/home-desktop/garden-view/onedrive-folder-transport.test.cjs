// Simulated HTTPS only. No Graph account or live download URLs.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { setImmediate: settle } = require('node:timers/promises');
const { oneDriveSession } = require('./onedrive-signin.cjs');

const base = 'https://graph.microsoft.com/v1.0';
const identity = base + '/me/drives?$select=id,driveType,owner';
const drive = base + '/drives/drive-1';
const folderPath = drive + '/root:/Crux%20Garden';
const children = drive + '/items/folder-1/children';
const filePath = drive + '/items/item!1';
const next = children + '?$top=200&$skiptoken=abc%2Fdef%3D';
const cdn = 'https://test-1.files.1drv.com/download?sig=PRIVATE-URL';
const personal = {
  id: 'drive-1',
  driveType: 'personal',
  owner: { user: { id: 'user-1' } },
};
const account = { value: [personal] };
const folder = {
  id: 'folder-1',
  name: 'Crux Garden',
  folder: {},
  parentReference: { id: 'root', driveId: personal.id, path: '/drive/root:' },
};
const parentReference = {
  id: folder.id,
  driveId: personal.id,
  path: '/drive/root:/Crux%20Garden',
};
const hash = 'a9993e364706816aba3e25717850c26c9cd0d89d';
const item = {
  id: 'item!1',
  name: 'Notes.txt',
  parentReference,
  size: 3,
  eTag: '"revision-1"',
  file: { mimeType: 'text/plain', hashes: { sha1Hash: hash } },
  '@microsoft.graph.downloadUrl': cdn,
  webUrl: 'PRIVATE-LINK',
};
const row = {
  id: item.id,
  name: item.name,
  size: item.size,
  eTag: item.eTag,
  file: item.file,
  parentReference: { id: folder.id, driveId: personal.id },
};
function reply(value, statusCode = 200, headers = {}) {
  const bytes = Buffer.isBuffer(value)
    ? value
    : Buffer.from(JSON.stringify(value));
  return Object.assign(Readable.from([bytes]), { statusCode, headers });
}
async function setup(t) {
  const calls = [];
  const replies = [
    {
      verification_uri: 'https://microsoft.com/devicelogin',
      user_code: 'TEST12345',
      device_code: 'OWNER-ONLY',
      expires_in: 900,
    },
    {
      token_type: 'Bearer',
      scope: 'Files.Read',
      access_token: 'PRIVATE-TOKEN',
      expires_in: 3600,
    },
    account,
  ];
  const session = oneDriveSession(
    {
      clientId: '00000000-0000-0000-0000-000000000001',
      sleep: async () => {},
      async request(url, options) {
        calls.push({ url, ...options });
        const response = replies.shift();
        if (typeof response === 'function') return response();
        if (!response) throw Error('Unexpected request ' + url);
        return response instanceof Readable ? response : reply(response);
      },
    },
    () => {},
  );
  t.after(() => session.disconnect());
  await session.begin();
  await settle();
  assert.equal(session.state, 'connected');
  calls.length = 0;
  return {
    session,
    client: session.client,
    calls,
    replies,
    list: (cursor = null, signal) =>
      session.client.children(folder.id, cursor, signal),
    read: (signal) =>
      session.client.read(folder.id, item.id, item.eTag, signal),
  };
}
async function bytes(body) {
  const parts = [];
  for await (const part of body) parts.push(part);
  return Buffer.concat(parts).toString();
}

test('each call pins the same account and top-level folder, with no overbroad enumeration', async (t) => {
  const { client, replies, calls, list, read } = await setup(t);
  const sub = {
    id: 'sub',
    name: 'nested',
    folder: { childCount: 1 },
    parentReference,
  };
  const deferred = {
    ...item,
    id: 'shared',
    name: 'shared.txt',
    remoteItem: { webUrl: 'PRIVATE' },
  };
  const missing = {
    ...item,
    id: 'missing',
    name: 'other.txt',
    file: { hashes: { quickXorHash: 'AAAAAAAAAAAAAAAAAAAAAAAAAAA=' } },
  };
  replies.push(
    account,
    folder,
    account,
    folder,
    { value: [item, sub, deferred], '@odata.nextLink': next },
    account,
    folder,
    { value: [missing] },
    account,
    folder,
    item,
    account,
    folder,
    item,
    reply(Buffer.from('abc'), 200, { 'content-length': '3' }),
  );
  assert.deepEqual(await client.folder(), { id: folder.id, name: folder.name });
  const first = await list();
  assert.equal(first.next, next);
  assert.deepEqual(first.items, [
    row,
    {
      id: sub.id,
      name: sub.name,
      parentReference: row.parentReference,
      folder: {},
    },
    {
      id: deferred.id,
      name: deferred.name,
      parentReference: row.parentReference,
      remoteItem: {},
    },
  ]);
  const second = await list(first.next);
  assert.equal(second.next, null);
  assert.equal(second.items[0].file.hashes.sha1Hash, undefined);
  assert.deepEqual(await client.metadata(folder.id, item.id), row);
  const result = await read();
  assert.deepEqual(result.metadata, row);
  assert.equal(typeof result.body.destroy, 'function');
  assert.equal(await bytes(result.body), 'abc');
  assert.doesNotMatch(
    JSON.stringify([result, first, second]),
    /PRIVATE|downloadUrl/,
  );
  assert.deepEqual(
    calls.slice(0, -2).map((c) => c.url),
    [
      identity,
      folderPath,
      identity,
      folderPath,
      children + '?$top=200',
      identity,
      folderPath,
      next,
      identity,
      folderPath,
      filePath,
      identity,
      folderPath,
    ],
  );
  const request = calls.at(-2);
  assert.equal(request.url.split('?')[0], filePath);
  assert.match(request.url, /\,@microsoft\.graph\.downloadUrl$/);
  for (const call of calls.slice(0, -1)) {
    assert.equal(call.method, 'GET');
    assert.equal(call.headers.Authorization, 'Bearer PRIVATE-TOKEN');
  }
  assert.equal(calls.at(-1).url, cdn);
  assert.deepEqual(calls.at(-1).headers, { 'Accept-Encoding': 'identity' });
  assert.equal(calls.at(-1).method, 'GET');
  assert.equal(replies.length, 0);
});

test('wrong account, missing folder, shared, nested or replaced folder stops before listing', async (t) => {
  for (const bad of [
    { ...folder, name: 'Other' },
    { ...folder, name: 'crux garden' },
    { ...folder, id: 'changed' },
    { ...folder, folder: undefined, file: {} },
    { ...folder, folder: true },
    { ...folder, file: {} },
    ...[
      'root',
      'remoteItem',
      'deleted',
      'shared',
      'package',
      'malware',
      'specialFolder',
      'bundle',
      'pendingOperations',
    ].map((key) => ({ ...folder, [key]: {} })),
    {
      ...folder,
      parentReference: {
        ...folder.parentReference,
        path: '/drive/root:/elsewhere',
      },
    },
    {
      ...folder,
      parentReference: { ...folder.parentReference, driveId: 'other' },
    },
    reply({}, 404),
    reply(folder, 302, { location: cdn }),
  ]) {
    const { replies, calls, list } = await setup(t);
    replies.push(account, bad);
    await assert.rejects(list(), /Could not verify/);
    assert.deepEqual(
      calls.map((c) => c.url),
      [identity, folderPath],
    );
  }
  const { client, replies, calls, read } = await setup(t);
  replies.push({ value: [{ ...personal, owner: { user: { id: 'new' } } }] });
  await assert.rejects(read(), /Could not verify/);
  assert.equal(client.closed, true);
  assert.deepEqual(
    calls.map((c) => c.url),
    [identity],
  );
});

test('invalid continuations never leave the owner, whether restored or received from Graph', async (t) => {
  const { calls, replies, list } = await setup(t);
  for (const link of [
    next.replace('graph.microsoft.com', 'graph.microsoft.com.evil.invalid'),
    next.replace('drive-1', 'other'),
    next.replace('folder-1', 'sub'),
    children + '?$skiptoken=x&$expand=children',
    children + '?$skiptoken=x&$skiptoken=y',
    children + '?$top=1000&$skiptoken=y',
    children + '?$skiptoken=PRIVATE-TOKEN',
    children + '?$skiptoken=PRIVATE%2DTOKEN',
    children + '?$skiptoken=x%26access_token%3Dy',
    children + '?$skiptoken=abc#fragment',
    children + '?$skiptoken=' + 'x'.repeat(8200),
    children + '?access_token=abc',
    children + '/../children?$skiptoken=a',
    children + '?$skiptoken=%00',
    children + '?$skiptoken=',
    123,
  ]) {
    const before = calls.length;
    await assert.rejects(list(link), /Could not verify/);
    assert.equal(calls.length, before);
    replies.push(account, folder, { value: [], '@odata.nextLink': link });
    await assert.rejects(list(), /Could not verify/);
    assert.equal(calls.length, before + 3);
  }
  replies.push(
    account,
    folder,
    { value: [], '@odata.nextLink': next },
    account,
    folder,
    reply({}, 410, { location: cdn }),
  );
  await assert.rejects(list(next), /Could not verify/);
  await assert.rejects(list(next), { code: 'ONEDRIVE_CURSOR_REJECTED' });
  assert.equal(calls.at(-1).url, next);
});

test('direct child files require a valid id and an unambiguous current parent', async (t) => {
  const { client, calls, replies, list } = await setup(t);
  for (const bad of ['../other', 'a/b', 'item?x', '%2F', 'x#', '.', null]) {
    await assert.rejects(client.metadata(folder.id, bad));
    await assert.rejects(client.children(bad, null));
  }
  assert.equal(calls.length, 0);
  for (const value of [
    [item, item],
    Array(201).fill(item),
    [null],
    [{ ...item, deleted: {} }],
    [{ ...item, name: '../x' }],
    [{ ...item, folder: {} }],
    [{ ...item, size: -1 }],
    [{ ...item, file: { hashes: { sha1Hash: 'bad' } } }],
    [{ ...item, parentReference: { ...parentReference, id: 'sub' } }],
    [{ ...item, parentReference: { ...parentReference, driveId: 'other' } }],
    [
      {
        ...item,
        parentReference: {
          ...parentReference,
          path: '/drive/root:/Crux%20Garden/nested',
        },
      },
    ],
  ]) {
    replies.push(account, folder, { value });
    await assert.rejects(list(), /Could not verify/);
  }
});

test('a moved, changed, unsupported or unverified file cannot reach the CDN', async (t) => {
  const { client, replies, calls, read } = await setup(t);
  for (const data of [
    { ...item, id: 'other' },
    { ...item, deleted: {} },
    { ...item, shared: {} },
    { ...item, remoteItem: {} },
    { ...item, file: undefined, folder: {} },
    { ...item, parentReference: { ...parentReference, id: 'sub' } },
    { ...item, parentReference: { ...parentReference, driveId: 'other' } },
  ]) {
    replies.push(account, folder, data, account, folder, data);
    await assert.rejects(client.metadata(folder.id, item.id));
    await assert.rejects(read());
  }
  for (const data of [
    { ...item, eTag: 'changed' },
    { ...item, file: { hashes: {} } },
  ]) {
    replies.push(account, folder, data);
    await assert.rejects(read());
  }
  assert.ok(calls.every((c) => c.url.startsWith(base + '/')));
});

test('preauthenticated URL rejects foreign hosts, credentials, traversal and redirects without leaking secrets', async (t) => {
  const { replies, calls, read } = await setup(t);
  for (const url of [
    'http://test.files.1drv.com/file',
    'https://test.files.1drv.com.evil.invalid/file',
    'https://test.files.1drv.com@127.0.0.1/file',
    'https://127.0.0.1/file',
    'https://[::1]/file',
    'https://test.files.1drv.com:8443/file',
    'https://user@test.files.1drv.com/file',
    'https://test.files.1drv.com/../file',
    'https://test.files.1drv.com/%2e%2e/file',
    cdn + '#x',
    cdn + '&access_token=PRIVATE',
    cdn + '&x=PRIVATE-TOKEN',
    cdn + '%0d%0a',
    undefined,
    123,
  ]) {
    const before = calls.length;
    replies.push(account, folder, {
      ...item,
      '@microsoft.graph.downloadUrl': url,
    });
    await assert.rejects(
      read(),
      /^Error: Could not verify the OneDrive folder\.$/,
    );
    assert.equal(calls.length, before + 3);
  }
  for (const res of [
    reply({}, 302, { location: 'https://example.invalid/' }),
    reply({}, 206),
    reply({}, 200, { 'content-length': '9000' }),
    reply({}, 200, { 'content-encoding': 'gzip' }),
    () => {
      throw Error('PRIVATE-URL');
    },
  ]) {
    const before = calls.length;
    replies.push(account, folder, item, res);
    await assert.rejects(
      read(),
      /^Error: Could not verify the OneDrive folder\.$/,
    );
    assert.equal(calls.length, before + 4);
    if (res.destroyed !== undefined) assert.equal(res.destroyed, true);
  }
});

test('disconnect, explicit cancellation and broken streams destroy the response and suppress transport details', async (t) => {
  for (const failure of ['disconnect', 'cancel', 'broken', 'stop']) {
    const { session, replies, calls, read } = await setup(t);
    const control = new AbortController();
    const response = Object.assign(
      Readable.from(
        (async function* () {
          yield Buffer.from('a');
          throw Error('PRIVATE-URL');
        })(),
      ),
      { statusCode: 200, headers: {} },
    );
    replies.push(account, folder, item, response);
    const { body } = await read(control.signal);
    if (failure === 'disconnect') session.disconnect();
    if (failure === 'cancel') control.abort(Error('PRIVATE-CANCEL'));
    if (failure === 'stop') body.destroy();
    else
      await assert.rejects(
        bytes(body),
        /^Error: Could not verify the OneDrive folder\.$/,
      );
    assert.equal(response.destroyed, true);
    if (['disconnect', 'cancel'].includes(failure))
      assert.equal(calls.at(-1).signal.aborted, true);
  }
});
