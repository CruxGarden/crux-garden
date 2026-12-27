// No sockets or live accounts. Exercise both the owner session and its
// Graph reader with simulated, time-controlled IncomingMessage streams.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { setImmediate: settle } = require('node:timers/promises');
const { oneDriveSession } = require('./onedrive-signin.cjs');

const clientId = '00000000-0000-0000-0000-000000000001';
const login = 'https://login.microsoftonline.com/consumers/oauth2/v2.0/';
const graph = 'https://graph.microsoft.com/v1.0';
const drives = graph + '/me/drives?$select=id,driveType,owner';
const delta = graph + '/drives/drive-1/root/delta';
const code = {
  verification_uri: 'https://microsoft.com/devicelogin',
  user_code: 'TEST12345',
  device_code: 'PRIVATE+CODE',
  expires_in: 900,
  interval: 3,
  message: 'UNTRUSTED',
};
const grant = {
  access_token: 'PRIVATE-TOKEN',
  token_type: 'Bearer',
  scope: 'Files.Read',
  expires_in: 3600,
};
const personal = {
  id: 'drive-1',
  driveType: 'personal',
  owner: { user: { id: 'user-1' } },
};
const profile = { value: [personal] };
const file = {
  id: 'file!1',
  name: 'a.txt',
  size: 123,
  file: {},
  eTag: 'v1',
  parentReference: { id: 'folder-1', driveId: 'drive-1' },
  '@microsoft.graph.downloadUrl': 'PRIVATE-URL',
};

function reply(value, statusCode = 200, headers = {}) {
  const body = Buffer.isBuffer(value)
    ? value
    : Buffer.from(JSON.stringify(value));
  return Object.assign(Readable.from([body]), { statusCode, headers });
}
function fixture(t, replies, sleep) {
  const calls = [],
    events = [],
    delays = [];
  let clock = 1000;
  const session = oneDriveSession(
    {
      clientId,
      now: () => clock,
      sleep: (ms, signal) => {
        delays.push(ms);
        clock += ms;
        return sleep?.(signal);
      },
      async request(url, options) {
        calls.push({ url, ...options });
        const response = replies.shift();
        if (typeof response === 'function') return response(options);
        return response instanceof Readable ? response : reply(response);
      },
    },
    () => events.push({ state: session.state, prompt: session.prompt }),
  );
  t.after(() => session.disconnect());
  return {
    session,
    calls,
    events,
    delays,
    advance: (ms) => (clock += ms),
    async start() {
      await session.begin();
      await settle();
      return session.client;
    },
  };
}

test('the device shows just the short code and Microsoft URL, while the owner pins one personal drive', async (t) => {
  const f = fixture(t, [
    code,
    reply({ error: 'authorization_pending' }, 400),
    reply({ error: 'slow_down' }, 400),
    () => {
      throw Object.assign(Error(), { code: 'ETIMEDOUT' });
    },
    reply({ error: 'authorization_pending' }, 400),
    grant,
    profile,
  ]);
  const { session, calls, events, delays } = f;
  assert.equal(session.state, 'available');
  assert.equal(calls.length, 0);
  const client = await f.start();
  assert.equal(session.state, 'connected');
  assert.equal(client.identity, 'onedrive:user-1:drive-1');
  assert.equal(JSON.stringify(session), '{"state":"connected"}');
  assert.deepEqual(events, [
    {
      state: 'waiting',
      prompt: {
        verificationUri: code.verification_uri,
        userCode: code.user_code,
        expiresAt: 901000,
      },
    },
    { state: 'waiting', prompt: undefined },
    { state: 'connected', prompt: undefined },
  ]);
  assert.doesNotMatch(JSON.stringify([session, events]), /PRIVATE|UNTRUSTED/);
  assert.deepEqual(delays, [3000, 3000, 8000, 16000, 16000]);
  assert.equal(calls.length, 7);
  assert.equal(calls[0].url, login + 'devicecode');
  assert.deepEqual(Object.fromEntries(new URLSearchParams(calls[0].body)), {
    client_id: clientId,
    scope: 'https://graph.microsoft.com/Files.Read',
  });
  for (const call of calls.slice(0, -1)) {
    assert.equal(call.method, 'POST');
    assert.equal(
      call.headers['Content-Type'],
      'application/x-www-form-urlencoded',
    );
    assert.equal(call.headers['Content-Length'], Buffer.byteLength(call.body));
    assert.equal(call.headers.Authorization, undefined);
    if (call !== calls[0]) {
      assert.equal(call.url, login + 'token');
      assert.deepEqual(Object.fromEntries(new URLSearchParams(call.body)), {
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        client_id: clientId,
        device_code: code.device_code,
      });
    }
  }
  assert.equal(calls.at(-1).url, drives);
  assert.equal(calls.at(-1).method, 'GET');
  assert.equal(
    calls.at(-1).headers.Authorization,
    'Bearer ' + grant.access_token,
  );
  await assert.rejects(session.begin(), /Finish/);
  f.advance(3600000);
  assert.equal(client.closed, true);
  assert.equal(session.state, 'failed');
  assert.equal(session.client, undefined);
  await assert.rejects(client.delta());
  assert.equal(calls.length, 7);
});

test('invalid public application IDs cannot start authorization', () => {
  for (const id of [
    undefined,
    'url',
    '00000000-0000-0000-0000-00000000000Z',
    [clientId],
  ])
    assert.throws(
      () => oneDriveSession({ clientId: id }, () => {}),
      /application ID/,
    );
});

test('malformed or hostile device prompts never reach the shell', async (t) => {
  for (const response of [
    { ...code, verification_uri: code.verification_uri + '?secret=PRIVATE' },
    {
      ...code,
      verification_uri: 'https://microsoft.com.evil.invalid/devicelogin',
    },
    { ...code, user_code: '<a>' },
    { ...code, device_code: code.user_code },
    { ...code, interval: 0 },
    { ...code, expires_in: 901 },
    { ...code, expires_in: 0.5 },
    reply(code, 302, { location: 'https://example.invalid' }),
    reply(code, 200, { 'content-encoding': 'gzip' }),
    reply(Buffer.from([0xff])),
    reply(Buffer.alloc(65537)),
  ]) {
    const f = fixture(t, [response]);
    await f.start();
    assert.deepEqual(f.events, [{ state: 'failed', prompt: undefined }]);
    assert.equal(f.calls.length, 1);
  }
});

test('decline, expiration and incorrect grants end polling without issuing a Graph request', async (t) => {
  for (const response of [
    ...[
      'authorization_declined',
      'access_denied',
      'bad_verification_code',
      'expired_token',
      'unexpected',
    ].map((error) => reply({ error, error_description: 'PRIVATE' }, 400)),
    reply(grant, 302),
    { ...grant, scope: 'Files.Read Files.ReadWrite' },
    { ...grant, scope: undefined },
    { ...grant, refresh_token: 'PRIVATE' },
    { ...grant, token_type: 'Basic' },
    { ...grant, access_token: 'line\nbreak' },
    { ...grant, expires_in: -1 },
    { ...grant, error: 'authorization_pending' },
    () => {
      throw Error('PRIVATE');
    },
  ]) {
    const f = fixture(t, [code, response]);
    assert.equal(await f.start(), undefined);
    assert.equal(f.session.state, 'failed');
    assert.equal(f.session.prompt, undefined);
    assert.doesNotMatch(JSON.stringify(f.events), /PRIVATE/);
    assert.equal(f.calls.length, 2);
  }
});

test('the original code deadline bounds the default interval and late grants', async (t) => {
  const f = fixture(t, [
    { ...code, interval: undefined, expires_in: 6 },
    reply({ error: 'authorization_pending' }, 400),
  ]);
  await f.start();
  assert.deepEqual(f.delays, [5000, 1000]);
  assert.equal(f.calls.length, 2);
  assert.equal(f.session.state, 'failed');
  const late = fixture(t, [
    code,
    () => {
      late.advance(900000);
      return reply(grant);
    },
  ]);
  await late.start();
  assert.equal(late.session.state, 'failed');
  assert.equal(late.calls.length, 2);
});

test('disconnect aborts a pending wait and allows a new attempt', async (t) => {
  let waiting;
  const f = fixture(t, [code], (signal) => {
    waiting = signal;
    return new Promise((_, reject) =>
      signal.addEventListener('abort', () => reject(Error()), { once: true }),
    );
  });
  await f.start();
  assert.equal(f.session.state, 'waiting');
  assert.equal(f.session.prompt.userCode, code.user_code);
  await assert.rejects(f.session.begin(), /Finish/);
  f.session.disconnect();
  assert.equal(waiting.aborted, true);
  assert.equal(f.session.prompt, undefined);
  await settle();
  assert.equal(f.session.state, 'available');
  assert.equal(f.calls.length, 1);
});

test('a late response from every sign-in step cannot replace a newer session', async (t) => {
  const steps = [code, grant, profile];
  for (let i = 0; i < steps.length; ++i) {
    let release;
    const f = fixture(t, [
      ...steps.slice(0, i),
      () => new Promise((resolve) => (release = resolve)),
      ...steps,
    ]);
    await f.start();
    const pending = f.calls.at(-1);
    f.session.disconnect();
    assert.equal(pending.signal.aborted, true);
    const client = await f.start();
    assert.equal(f.session.state, 'connected');
    const count = f.events.length;
    const late = reply(steps[i]);
    release(late);
    await settle();
    assert.equal(late.destroyed, true);
    assert.equal(f.session.client, client);
    assert.equal(f.events.length, count);
    assert.equal(f.calls.length, i + 4);
    f.session.disconnect();
    assert.equal(client.closed, true);
    await assert.rejects(client.verify());
    assert.equal(f.session.state, 'available');
  }
});

test('sign-in requires exactly one existing personal account and namespace', async (t) => {
  for (const data of [
    { value: [] },
    { value: [personal, personal] },
    { ...profile, '@odata.nextLink': 'PRIVATE' },
    { value: [{ ...personal, driveType: 'business' }] },
    { value: [{ ...personal, owner: null }] },
    { value: [{ ...personal, id: '../other' }] },
    reply(profile, 401),
    reply(profile, 302),
  ]) {
    const f = fixture(t, [code, grant, data]);
    assert.equal(await f.start(), undefined);
    assert.equal(f.session.state, 'failed');
    assert.equal(f.calls.length, 3);
  }
});

test('read-only delta pages preserve repeated IDs, moves, removals and the private continuation', async (t) => {
  const next = graph + '/me/drive/delta(token=first)';
  const changes = graph + "/me/drive/root/delta(token='last%3Dtoken')";
  const f = fixture(t, [
    code,
    grant,
    profile,
    profile,
    {
      value: [
        { id: 'root', root: {}, folder: {} },
        {
          id: 'folder-1',
          folder: {},
          name: 'Library',
          parentReference: { id: 'root' },
        },
        file,
      ],
      '@odata.nextLink': next,
    },
    profile,
    {
      value: [
        {
          ...file,
          name: 'b.txt',
          parentReference: { id: 'other' },
          eTag: 'v2',
        },
        { id: 'folder-1', deleted: {} },
        { id: 'remote', remoteItem: {} },
      ],
      '@odata.deltaLink': changes,
    },
    profile,
    { value: [], '@odata.deltaLink': delta + '?token=new' },
  ]);
  const client = await f.start();
  const first = await client.delta();
  assert.equal(first.more, true);
  assert.deepEqual(first.items, [
    { kind: 'root', id: 'root' },
    { kind: 'folder', id: 'folder-1', name: 'Library', parentId: 'root' },
    {
      kind: 'file',
      id: file.id,
      name: 'a.txt',
      size: 123,
      version: 'v1',
      parentId: 'folder-1',
    },
  ]);
  assert.doesNotMatch(JSON.stringify(first), /PRIVATE|token|graph\.microsoft/);
  const second = await first.next();
  assert.equal(second.more, false);
  assert.deepEqual(second.items, [
    {
      kind: 'file',
      id: file.id,
      name: 'b.txt',
      size: 123,
      version: 'v2',
      parentId: 'other',
    },
    { kind: 'removed', id: 'folder-1' },
    { kind: 'unsupported', id: 'remote' },
  ]);
  const fresh = await second.next();
  assert.equal(fresh.more, false);
  assert.deepEqual(fresh.items, []);
  assert.deepEqual(
    f.calls.slice(2).map((call) => call.url),
    [drives, drives, delta, drives, next, drives, changes],
  );
  for (const call of f.calls.slice(2)) {
    assert.equal(call.method, 'GET');
    assert.equal(call.body, undefined);
    assert.equal(call.headers.Authorization, 'Bearer ' + grant.access_token);
  }
  f.session.disconnect();
  await assert.rejects(fresh.next());
  assert.equal(f.calls.length, 9);
});

test('account and drive changes prevent sending the previous cursor', async (t) => {
  for (const drive of [
    { ...personal, id: 'other' },
    { ...personal, owner: { user: { id: 'other' } } },
  ]) {
    const f = fixture(t, [
      code,
      grant,
      profile,
      profile,
      { value: [], '@odata.nextLink': delta + '?$skiptoken=PRIVATE' },
      { value: [drive] },
    ]);
    const client = await f.start();
    const first = await client.delta();
    await assert.rejects(first.next());
    assert.equal(client.closed, true);
    assert.equal(f.session.state, 'failed');
    assert.equal(f.calls.length, 6);
    assert.equal(f.calls.at(-1).url, drives);
  }
});

test('delta refuses ambiguous cursors, out-of-drive metadata and malformed items', async (t) => {
  for (const data of [
    { value: [] },
    {
      value: [],
      '@odata.nextLink': delta + '?token=a',
      '@odata.deltaLink': delta + '?token=b',
    },
    ...[
      'https://example.invalid/',
      graph + '/drives/other/root/delta?token=a',
      delta + '/../../me?token=a',
      delta + '(token=a/../../../../users/me)',
      delta + '(token=a%2f..%2f..%2fusers%2fme)',
      delta + '(token=a%25xx)',
      delta + '?token=a&next=b',
      delta + '?token=a#x',
      delta,
    ].map((url) => ({ value: [], '@odata.nextLink': url })),
    ...[
      { ...file, parentReference: { id: 'ok', driveId: 'other' } },
      { ...file, id: 42 },
      { ...file, name: '../a' },
      { ...file, eTag: null },
      { ...file, size: -1 },
      { ...file, folder: {} },
      { ...file, file: true },
      { ...file, deleted: 'false' },
      null,
    ].map((item) => ({
      value: [item],
      '@odata.deltaLink': delta + '?token=b',
    })),
    { value: Array(1001).fill(file), '@odata.deltaLink': delta + '?token=a' },
    reply({}, 302, { location: 'https://example.invalid/' }),
  ]) {
    const f = fixture(t, [code, grant, profile, profile, data]);
    const client = await f.start();
    await assert.rejects(client.delta(), /Could not verify/);
    assert.equal(f.calls.length, 5);
  }
});

test('an invalidated delta cursor requires explicit restart and ignores the provider redirect', async (t) => {
  const f = fixture(t, [
    code,
    grant,
    profile,
    profile,
    { value: [], '@odata.deltaLink': delta + '?token=PRIVATE' },
    profile,
    reply({}, 410, { location: 'https://example.invalid/' }),
    profile,
    { value: [file], '@odata.deltaLink': delta + '?token=new' },
  ]);
  const client = await f.start();
  const first = await client.delta();
  await assert.rejects(first.next(), { code: 'ONEDRIVE_CURSOR_REJECTED' });
  assert.equal(f.calls.length, 7);
  assert.equal(client.closed, false);
  const restarted = await client.delta();
  assert.equal(restarted.items[0].id, file.id);
  assert.equal(f.calls.at(-1).url, delta);
});

test('cancelling a page or disconnecting drops an in-flight response', async (t) => {
  for (const disconnect of [false, true]) {
    const cancel = new AbortController();
    let release;
    const f = fixture(t, [
      code,
      grant,
      profile,
      profile,
      () => new Promise((resolve) => (release = resolve)),
    ]);
    const client = await f.start();
    const pending = client.delta(cancel.signal);
    await settle();
    if (disconnect) f.session.disconnect();
    else cancel.abort();
    assert.equal(f.calls.at(-1).signal.aborted, true);
    release(reply({ value: [file], '@odata.deltaLink': delta + '?token=new' }));
    await assert.rejects(pending);
    assert.equal(client.closed, disconnect);
  }
});
