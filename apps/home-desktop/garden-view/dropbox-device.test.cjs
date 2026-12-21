// Synthetic, owner-side requests only. The device flow must not start a
// loopback listener or give an authorized client to any browser.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { Readable } = require('node:stream');
const { setImmediate: tick } = require('node:timers/promises');
const { deviceDropboxSession } = require('./cloud-signin.cjs');
const { exchangeDropbox } = require('./dropbox-transport.cjs');

const key = 'public-fixture';
const code = 'synthetic_code-A.1~';
const scope = 'account_info.read files.metadata.read files.content.read';
const tokenUrl = 'https://api.dropboxapi.com/oauth2/token';
const accountUrl = 'https://api.dropboxapi.com/2/users/get_current_account';
const user = {
  account_id: 'dbid:synthetic',
  root_info: { home_namespace_id: '876' },
};
const grant = {
  account_id: user.account_id,
  token_type: 'bearer',
  access_token: 'synthetic-token',
  expires_in: 14400,
  scope,
};
function json(data) {
  return {
    status: 200,
    body: Readable.toWeb(Readable.from([Buffer.from(JSON.stringify(data))])),
  };
}
function fixture(
  reply = (url) => json(url === tokenUrl ? grant : user),
  options = {},
) {
  const calls = [];
  let changes = 0;
  const session = deviceDropboxSession(
    {
      clientId: key,
      ...options,
      request(url, opts) {
        calls.push({ url, ...opts });
        return reply(url, opts);
      },
    },
    () => changes++,
  );
  return { session, calls, changes: () => changes };
}

test('the private prompt uses S256, one online grant, and no callback or application secret', async (t) => {
  const { session, calls, changes } = fixture();
  t.after(() => session.disconnect());
  assert.equal(session.state, 'available');
  await session.begin();
  assert.equal(calls.length, 0);
  assert.equal(session.state, 'waiting');
  assert.equal(JSON.stringify(session), '{"state":"waiting"}');
  await assert.rejects(session.begin(), /Finish/);
  const { authorizationUrl, attempt, expiresAt } = session.prompt;
  assert.deepEqual(Object.keys(session.prompt).sort(), [
    'attempt',
    'authorizationUrl',
    'expiresAt',
  ]);
  assert.match(attempt, /^[a-f0-9]{32}$/);
  assert.ok(expiresAt > Date.now() && expiresAt <= Date.now() + 300000);
  const auth = new URL(authorizationUrl);
  assert.equal(
    auth.origin + auth.pathname,
    'https://www.dropbox.com/oauth2/authorize',
  );
  assert.equal(auth.hash, '');
  const challenge = auth.searchParams.get('code_challenge');
  assert.deepEqual(Object.fromEntries(auth.searchParams), {
    client_id: key,
    response_type: 'code',
    token_access_type: 'online',
    scope,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  });
  assert.throws(() => session.submit(code, 'stale'), /Restart/);
  for (const bad of [
    undefined,
    123,
    '',
    'a'.repeat(513),
    'abc\n123',
    'https://wrong.invalid',
    'ab cd',
  ])
    assert.throws(() => session.submit(bad, attempt), /Enter/);
  assert.equal(calls.length, 0);
  session.submit(code, attempt);
  assert.equal(session.prompt, undefined);
  assert.throws(() => session.submit(code, attempt), /Restart/);
  await tick();
  assert.equal(changes(), 1);
  assert.equal(session.state, 'connected');
  assert.equal(JSON.stringify(session), '{"state":"connected"}');
  assert.deepEqual(
    calls.map((c) => c.url),
    [tokenUrl, accountUrl],
  );
  const form = new URLSearchParams(calls[0].body);
  const verifier = form.get('code_verifier');
  assert.match(verifier, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(
    createHash('sha256').update(verifier).digest('base64url'),
    challenge,
  );
  assert.deepEqual(Object.fromEntries(form), {
    client_id: key,
    grant_type: 'authorization_code',
    code,
    code_verifier: verifier,
  });
  for (const call of calls) {
    assert.equal(call.method, 'POST');
    assert.equal(call.redirect, 'error');
    assert.equal(call.credentials, 'omit');
    assert.equal(call.cache, 'no-store');
  }
  assert.equal(calls[0].headers.Authorization, undefined);
  assert.equal(calls[1].headers.Authorization, 'Bearer ' + grant.access_token);
  assert.equal(calls[1].headers['Dropbox-API-Path-Root'], '{".tag":"home"}');
  const client = session.client;
  assert.equal(client.identity, 'dropbox:dbid:synthetic:home:876');
  await assert.rejects(session.begin(), /Finish/);
  session.disconnect();
  assert.ok(client.closed);
  assert.equal(session.client, undefined);
  assert.equal(session.state, 'available');
  await session.begin();
  assert.notEqual(session.prompt.attempt, attempt);
  assert.notEqual(session.prompt.authorizationUrl, authorizationUrl);
  assert.throws(() => session.submit(code, attempt), /Restart/);
  assert.equal(calls.length, 2);
});

test('invalid registration, denied, redirected, over-scoped and mismatched grants fail closed', async () => {
  for (const clientId of [
    undefined,
    [],
    123,
    '',
    'key&x=1',
    'https://bad.invalid',
    'a'.repeat(257),
  ])
    assert.throws(() => deviceDropboxSession({ clientId }), /configuration/);
  for (const reply of [
    () => {
      throw Error(code);
    },
    () => ({ ...json(grant), status: 400 }),
    () => ({ ...json(grant), redirected: true }),
    () => ({ ...json(grant), url: 'https://invalid.example/' }),
    () => json({ ...grant, error: 'invalid_grant' }),
    () => json({ ...grant, expires_in: 99999999 }),
    () => json({ ...grant, refresh_token: 'unexpected' }),
    () => json({ ...grant, scope: 'account_info.read' }),
    () => json({ ...grant, scope: scope + ' files.content.write' }),
    () => json({ ...grant, token_type: 'invalid' }),
    () => json({ ...grant, account_id: undefined }),
    (url) =>
      json(url === tokenUrl ? grant : { ...user, account_id: 'dbid:wrong' }),
    (url) => json(url === tokenUrl ? grant : { ...user, root_info: {} }),
  ]) {
    const { session, changes } = fixture(reply);
    await session.begin();
    session.submit(code, session.prompt.attempt);
    await tick();
    assert.equal(changes(), 1);
    assert.equal(session.state, 'failed');
    assert.equal(session.prompt, undefined);
    assert.equal(session.client, undefined);
    assert.equal(JSON.stringify(session), '{"state":"failed"}');
  }
});

test('expiry and cancellation defeat late exchanges and never replace a second attempt', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const stage of [tokenUrl, accountUrl]) {
    let release;
    const { session, calls, changes } = fixture((url) =>
      url === stage
        ? new Promise((resolve) => {
            release = () => resolve(json(url === tokenUrl ? grant : user));
          })
        : json(grant),
    );
    await session.begin();
    session.submit(code, session.prompt.attempt);
    await tick();
    const blocked = calls.at(-1);
    assert.equal(blocked.url, stage);
    if (stage === tokenUrl) session.disconnect();
    else t.mock.timers.tick(300001);
    assert.ok(blocked.signal.aborted);
    await session.begin();
    const next = session.prompt;
    release();
    await tick();
    assert.equal(session.prompt, next);
    assert.equal(session.client, undefined);
    assert.equal(changes(), Number(stage === accountUrl));
    assert.equal(calls.length, stage === accountUrl ? 2 : 1);
    session.disconnect();
  }
  const { session, calls } = fixture();
  await session.begin();
  const { attempt } = session.prompt;
  t.mock.timers.tick(300001);
  assert.equal(session.state, 'failed');
  assert.throws(() => session.submit(code, attempt), /Restart/);
  assert.equal(calls.length, 0);
  await session.begin();
  session.submit(code, session.prompt.attempt);
  await tick();
  const client = session.client;
  t.mock.timers.tick(14400001);
  assert.ok(client.closed);
  assert.equal(session.state, 'failed');
  assert.equal(calls.length, 2);
});

test('a sleeping TV cannot use a Dropbox grant before its expiry timer runs', async (t) => {
  let now = 1000;
  const { session, calls } = fixture(undefined, { now: () => now });
  t.after(() => session.disconnect());
  await session.begin();
  session.submit(code, session.prompt.attempt);
  await tick();
  const client = session.client;
  now = client.expiresAt - 1;
  assert.equal(session.state, 'connected');
  now++;
  assert.ok(client.closed);
  now--;
  assert.equal(session.client, undefined);
  assert.equal(session.state, 'failed');
  assert.equal(calls.length, 2);
});

test('desktop exchange retains the registered callback', async () => {
  const redirect = 'http://127.0.0.1:53683/callback/dropbox';
  const calls = [];
  const client = await exchangeDropbox({
    clientId: key,
    code,
    verifier: 'test',
    redirect,
    signal: new AbortController().signal,
    request(url, opts) {
      calls.push(opts);
      return json(
        url === tokenUrl ? { ...grant, refresh_token: 'desktop-only' } : user,
      );
    },
  });
  assert.equal(
    new URLSearchParams(calls[0].body).get('redirect_uri'),
    redirect,
  );
  client.close();
});
