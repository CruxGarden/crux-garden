// Synthetic keys and tokens, an actual loopback callback and mocked HTTPS.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  generateKeyPairSync,
  sign,
  createHash,
  randomUUID,
} = require('node:crypto');
const https = require('node:https');
const http = require('node:http');
const { Readable } = require('node:stream');
const { EventEmitter } = require('node:events');
const { signIn, SignInError, refresh, revoke } = require('./openai-signin.cjs');
const issuer = 'https://auth.openai.com';
const exchange = issuer + '/api/accounts/oauth/token';
const discovery = issuer + '/.well-known/openid-configuration';
const jwks = issuer + '/.well-known/jwks.json';
const hostId = 'urn:uuid:' + randomUUID();
const clientId = 'oaiapp_sample';
const subject = 'user-test';
const tokens = {
  accessToken: 'PRIVATE-ACCESS',
  refreshToken: 'PRIVATE-REFRESH',
  clientId,
};
const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
});
const jwk = {
  ...publicKey.export({ format: 'jwk' }),
  kid: 'sample',
  alg: 'RS256',
  use: 'sig',
};
const scope =
  'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';
function encode(value) {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}
function jwt(nonce, options) {
  const now = Math.floor(Date.now() / 1000);
  const head = encode({ alg: 'RS256', kid: jwk.kid, ...options.header });
  const claims = encode({
    iss: issuer,
    aud: clientId,
    sub: subject,
    email: 'person@example.invalid',
    email_verified: true,
    iat: now,
    exp: now + 300,
    nonce,
    ...options.claims,
  });
  const body = head + '.' + claims;
  const signature = sign('RSA-SHA256', Buffer.from(body), privateKey);
  if (options.tamper) signature[0] ^= 1;
  return body + '.' + signature.toString('base64url');
}
function response(data, statusCode = 200) {
  const bytes =
    data === undefined ? Buffer.alloc(0) : Buffer.from(JSON.stringify(data));
  return Object.assign(Readable.from([bytes]), { statusCode, headers: {} });
}
function provider(t, respond) {
  const calls = [];
  const mock = t.mock.method(https, 'request', (url, options, resolve) => {
    const req = new EventEmitter();
    req.end = (body) => {
      calls.push({
        url,
        ...options,
        form: Object.fromEntries(new URLSearchParams(body)),
      });
      const res = respond(url, options);
      if (res instanceof Error) req.emit('error', res);
      else resolve(res);
    };
    return req;
  });
  return { calls, restore: () => mock.mock.restore() };
}
function visit(url, headers = {}) {
  return new Promise((resolve, reject) => {
    http
      .get(url, { headers, agent: false }, (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () =>
          resolve({
            status: res.statusCode,
            body: Buffer.concat(chunks).toString(),
            headers: res.headers,
          }),
        );
        res.on('error', reject);
      })
      .on('error', reject);
  });
}
function start(t, options = {}) {
  const urls = [],
    visits = [],
    responses = [];
  const fake = provider(t, (url) => {
    if (url === options.stopAt)
      options.controller.abort(Error('PRIVATE-CANCEL'));
    if (url === jwks) return response({ keys: options.keys ?? [jwk] });
    if (url !== exchange) throw Error('Unexpected HTTPS');
    if (options.network) return Error('PRIVATE-ERROR');
    if (options.retry && urls.length === 1)
      return response({ error: 'invalid_grant' }, 400);
    if (options.status)
      return response({ error_description: 'PRIVATE-ERROR' }, options.status);
    const grant = {
      token_type: 'Bearer',
      access_token: tokens.accessToken,
      refresh_token: tokens.refreshToken,
      expires_in: 3600,
      scope,
      id_token: jwt(urls.at(-1).searchParams.get('nonce'), options),
      ...options.grant,
    };
    return response(grant);
  });
  const result = signIn({
    hostId,
    registration: options.registration,
    signal: options.signal,
    openBrowser(value) {
      const url = new URL(value);
      urls.push(url);
      const params = url.searchParams;
      const target = new URL(params.get('redirect_uri'));
      target.search = new URLSearchParams({
        state: params.get('state'),
        code: 'PRIVATE-CODE',
        client_id: clientId,
      }).toString();
      if (options.adjust) options.adjust(target.searchParams);
      visits.push(
        (async () => {
          if (options.stray) {
            const wrong = new URL(target);
            wrong.searchParams.append('state', 'wrong');
            responses.push(await visit(wrong));
            responses.push(await visit(target, { Host: 'example.invalid' }));
            wrong.pathname = '/other';
            responses.push(await visit(wrong));
          }
          responses.push(await visit(target));
        })(),
      );
    },
  });
  return {
    urls,
    responses,
    calls: fake.calls,
    done: result.finally(async () => {
      await Promise.all(visits);
      fake.restore();
    }),
  };
}
test('initial registration uses one loopback callback, S256, nonce and a verified issued identity', async (t) => {
  const before = Date.now();
  const { done, urls, calls, responses } = start(t, { stray: true });
  const { expiresAt, ...profile } = await done;
  assert.ok(expiresAt >= before + 3600000 && expiresAt <= Date.now() + 3600000);
  assert.deepEqual(profile, {
    ...tokens,
    subject,
    hostId,
    provider: 'chatgpt',
    email: 'person@example.invalid',
  });
  assert.equal(urls.length, 1);
  const url = urls[0],
    fields = Object.fromEntries(url.searchParams);
  assert.equal(url.origin + url.pathname, issuer + '/api/accounts/authorize');
  assert.equal(fields.client_id, 'dynamic_agent_client');
  assert.equal(fields.ext_agent_host_id, hostId);
  assert.equal(fields.agent_name_hint, 'Crux Garden');
  assert.equal(fields.response_type, 'code');
  assert.equal(fields.scope, scope);
  assert.equal(fields.resource, 'https://api.openai.com/v1');
  assert.match(
    fields.redirect_uri,
    /^http:\/\/127\.0\.0\.1:\d+\/auth\/callback$/,
  );
  assert.notEqual(fields.state, fields.nonce);
  for (const field of [fields.state, fields.nonce, fields.code_challenge])
    assert.match(field, /^[\w-]{43}$/);
  assert.equal(fields.code_challenge_method, 'S256');
  assert.deepEqual(
    calls.map((c) => [c.url, c.method]),
    [
      [exchange, 'POST'],
      [jwks, 'GET'],
    ],
  );
  const { code_verifier, ...form } = calls[0].form;
  assert.equal(
    createHash('sha256').update(code_verifier).digest('base64url'),
    fields.code_challenge,
  );
  assert.deepEqual(form, {
    grant_type: 'authorization_code',
    client_id: clientId,
    resource: fields.resource,
    code: 'PRIVATE-CODE',
    redirect_uri: fields.redirect_uri,
  });
  assert.deepEqual(
    responses.map((r) => r.status),
    [400, 400, 400, 200],
  );
  for (const res of responses) {
    assert.doesNotMatch(res.body, /PRIVATE/);
    assert.equal(res.headers['cache-control'], 'no-store');
  }
  await assert.rejects(visit(fields.redirect_uri));
});
test('returning registration binds client and subject even without an email or client hint', async (t) => {
  const { done, urls } = start(t, {
    registration: { clientId, subject },
    adjust: (q) => q.delete('client_id'),
    claims: { email_verified: false, aud: [clientId, 'other'], azp: clientId },
  });
  assert.equal((await done).email, '');
  assert.equal(urls[0].searchParams.get('client_id'), clientId);
  assert.equal(urls[0].searchParams.has('agent_name_hint'), false);
});
test('invalid grants start a new transaction for the same issued client', async (t) => {
  const { done, urls, calls } = start(t, { retry: true });
  await done;
  assert.equal(urls.length, 2);
  assert.equal(urls[1].searchParams.get('client_id'), clientId);
  for (const key of ['nonce', 'state', 'code_challenge'])
    assert.notEqual(
      urls[0].searchParams.get(key),
      urls[1].searchParams.get(key),
    );
  assert.notEqual(calls[0].form.code_verifier, calls[1].form.code_verifier);
});
const safe = (err) =>
  err instanceof SignInError && !err.message.includes('PRIVATE');
test('decline, callback ambiguity and client substitution consume no code', async (t) => {
  for (const options of [
    { adjust: (q) => q.set('error', 'access_denied') },
    { adjust: (q) => q.delete('client_id') },
    { adjust: (q) => q.append('client_id', clientId) },
    { adjust: (q) => q.set('client_id', 'dynamic_agent_client') },
    { adjust: (q) => q.append('code', 'PRIVATE') },
    {
      registration: { clientId, subject },
      adjust: (q) => q.set('client_id', 'other'),
    },
  ]) {
    const { done, calls } = start(t, options);
    await assert.rejects(done, safe);
    assert.equal(calls.length, 0);
  }
});
test('wrong identity, signature, keys, permissions or expiry fail without exposing provider responses', async (t) => {
  for (const options of [
    { network: true },
    { status: 302 },
    { status: 500 },
    { tamper: true },
    { keys: [] },
    { keys: [jwk, jwk] },
    { keys: [{ ...jwk, use: 'enc' }] },
    { header: { alg: 'none' } },
    { header: { kid: 'unknown' } },
    ...[
      { iss: 'https://other.invalid' },
      { sub: null },
      { iat: Date.now() },
      { exp: 1 },
      { nbf: Date.now() },
      { aud: 'other' },
      { aud: [clientId, 'other'] },
      { azp: 'other' },
      { nonce: 'wrong' },
    ].map((claims) => ({ claims })),
    { registration: { clientId, subject: 'other' } },
    ...[
      { expires_in: 0 },
      { scope: 'openid resource.invoke' },
      { token_type: 'Basic' },
      { access_token: 'PRIVATE\nTOKEN' },
      { id_token: 'PRIVATE' },
    ].map((grant) => ({ grant })),
  ]) {
    const { done } = start(t, options);
    await assert.rejects(done, safe);
  }
});
test('cancellation or failure to open the system browser retires the listener', async () => {
  for (const abort of [true, false]) {
    const control = new AbortController();
    let redirect;
    await assert.rejects(
      signIn({
        hostId,
        signal: control.signal,
        openBrowser(url) {
          redirect = new URL(url).searchParams.get('redirect_uri');
          if (abort) control.abort(Error('PRIVATE-STOP'));
          else throw Error('PRIVATE-BROWSER');
        },
      }),
      safe,
    );
    await assert.rejects(visit(redirect));
  }
  await assert.rejects(signIn({ hostId: 'invalid' }), safe);
});
test('explicit disconnect revokes only the renewable token on the discovered issuer with bounded retry', async (t) => {
  const endpoint = issuer + '/api/accounts/oauth/revoke';
  let first = true;
  const { calls } = provider(t, (url) => {
    if (url === discovery)
      return response({ issuer, revocation_endpoint: endpoint });
    if (first) {
      first = false;
      return response({}, 503);
    }
    return response();
  });
  assert.equal(await revoke(tokens), true);
  assert.deepEqual(
    calls.map((c) => c.url),
    [discovery, endpoint, discovery, endpoint],
  );
  for (const c of calls) {
    assert.equal(c.headers.Authorization, undefined);
    assert.deepEqual(
      c.form,
      c.url === discovery
        ? {}
        : {
            token: tokens.refreshToken,
            token_type_hint: 'refresh_token',
            client_id: clientId,
          },
    );
  }
});
test('foreign discovery, revocation redirects and nonempty responses never confirm disconnect', async (t) => {
  for (const [endpoint, status] of [
    ['https://example.invalid/revoke', 0],
    [issuer + '@else.invalid/revoke', 0],
    [issuer + '/revoke?x=1', 0],
    [issuer + '/revoke', 302],
    [issuer + '/revoke', 200],
  ]) {
    const fake = provider(t, (url) =>
      url === discovery
        ? response({ issuer, revocation_endpoint: endpoint })
        : response({}, status),
    );
    assert.equal(await revoke(tokens), false);
    assert.equal(fake.calls.length, status ? 2 : 1);
    fake.restore();
  }
});

test('a late token or JWKS response cannot complete a cancelled sign-in', async (t) => {
  for (const stopAt of [exchange, jwks]) {
    const controller = new AbortController();
    const { done, calls } = start(t, {
      signal: controller.signal,
      controller,
      stopAt,
    });
    await assert.rejects(done, safe);
    assert.equal(calls.at(-1).url, stopAt);
    assert.equal(calls.at(-1).signal.aborted, true);
  }
});

test('the authorization deadline closes the loopback listener', async (t) => {
  const clock = new AbortController();
  let redirect;
  t.mock.method(AbortSignal, 'timeout', (ms) => {
    assert.equal(ms, 600000);
    return clock.signal;
  });
  await assert.rejects(
    signIn({
      hostId,
      openBrowser(url) {
        redirect = new URL(url).searchParams.get('redirect_uri');
        clock.abort();
      },
    }),
    safe,
  );
  await assert.rejects(visit(redirect));
});

const rotation = {
  token_type: 'Bearer',
  expires_in: 3600,
  scope,
  access_token: 'PRIVATE-ROTATED-ACCESS',
  refresh_token: 'PRIVATE-ROTATED-REFRESH',
};
const old = () =>
  Object.freeze({
    ...tokens,
    hostId,
    subject,
    provider: 'chatgpt',
    email: 'person@example.invalid',
    expiresAt: Date.now() + 1000,
  });
const terminal = (error) => safe(error) && error.terminal === true;

test('refresh posts exactly the original grant, rotates once and preserves the account without an ID token', async (t) => {
  const current = old();
  const earliest = Math.floor(Date.now() / 1000) + 3000;
  const { calls } = provider(t, () =>
    response({ ...rotation, earliest_refresh_at: earliest }),
  );
  const first = refresh(current);
  await assert.rejects(refresh(current), safe);
  const fresh = await first;
  assert.equal(fresh.subject, current.subject);
  assert.equal(fresh.clientId, current.clientId);
  assert.equal(fresh.hostId, current.hostId);
  assert.equal(fresh.accessToken, rotation.access_token);
  assert.equal(fresh.refreshToken, rotation.refresh_token);
  assert.equal(fresh.earliestRefreshAt, earliest * 1000);
  assert.ok(fresh.expiresAt > current.expiresAt);
  await assert.rejects(refresh(current), terminal);
  await assert.rejects(refresh(fresh), safe);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, exchange);
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].rejectUnauthorized, true);
  assert.equal(calls[0].agent, false);
  assert.deepEqual(calls[0].form, {
    grant_type: 'refresh_token',
    resource: 'https://api.openai.com/v1',
    client_id: clientId,
    refresh_token: current.refreshToken,
  });
});

test('sign-in and renewal expose earliest_refresh_at in milliseconds', async (t) => {
  const time = Date.now() + 15000;
  const { done } = start(t, {
    grant: { earliest_refresh_at: new Date(time).toISOString() },
  });
  const current = await done;
  assert.equal(current.earliestRefreshAt, time);
  const { calls } = provider(t, () => response({}));
  await assert.rejects(refresh(current), safe);
  assert.equal(calls.length, 0);
});

test('optional refreshed ID tokens are verified with the original subject, audience and nonce', async (t) => {
  for (const mode of [
    'omitted',
    'match',
    'wrong',
    'tamper',
    'other',
    'changed-audience',
  ]) {
    const { done, urls } = start(t, { grant: { expires_in: 30 } });
    const current = await done;
    const nonce =
      mode === 'omitted'
        ? undefined
        : mode === 'wrong'
          ? 'different'
          : urls[0].searchParams.get('nonce');
    const claims =
      mode === 'other'
        ? { sub: 'wrong' }
        : mode === 'changed-audience'
          ? { aud: [clientId, 'other'], azp: clientId }
          : {};
    const id = jwt(nonce, { claims, tamper: mode === 'tamper' });
    const fake = provider(t, (url) =>
      url === jwks
        ? response({ keys: [jwk] })
        : response({ ...rotation, id_token: id }),
    );
    if (['omitted', 'match'].includes(mode))
      assert.equal((await refresh(current)).subject, subject);
    else await assert.rejects(refresh(current), terminal);
    assert.deepEqual(
      fake.calls.map((c) => c.url),
      [exchange, jwks],
    );
    fake.restore();
  }
});

test('terminal provider responses and invalid replacements prevent repeat use', async (t) => {
  for (const data of [
    ...[
      'invalid_grant',
      'refresh_token_expired',
      'invalid_refresh_token',
      'token_expired',
      'refresh_token_invalidated',
      'refresh_token_reused',
      'invalid_client',
    ].map((error) => response({ error }, 400)),
    response({ error: { code: 'invalid_refresh_token' } }, 400),
    response(undefined, 401),
    ...[
      { scope: 'openid resource.invoke' },
      { scope: undefined },
      { refresh_token: tokens.refreshToken },
      { refresh_token: undefined },
      { access_token: tokens.accessToken },
      { access_token: tokens.refreshToken },
      { refresh_token: rotation.access_token },
      { client_id: 'other' },
      { sub: 'other' },
      { expires_in: 0 },
      { earliest_refresh_at: 'invalid' },
    ].map((change) => response({ ...rotation, ...change })),
  ]) {
    const current = old();
    const fake = provider(t, () => data);
    await assert.rejects(refresh(current), terminal);
    await assert.rejects(refresh(current), terminal);
    assert.equal(fake.calls.length, 1);
    fake.restore();
  }
});

test('temporary errors and cancellation never start automatic retries or a browser flow', async (t) => {
  const current = old();
  const replies = [
    Error('PRIVATE-ERROR'),
    response({}, 503),
    response({}, 429),
    response(rotation),
  ];
  const { calls } = provider(t, () => replies.shift());
  await assert.rejects(refresh(current, AbortSignal.abort()), safe);
  assert.equal(calls.length, 0);
  for (let i = 1; i <= 3; i++) {
    await assert.rejects(
      refresh(current),
      (error) => safe(error) && !error.terminal,
    );
    assert.equal(calls.length, i);
  }
  assert.equal((await refresh(current)).accessToken, rotation.access_token);
});

test('revocation prevents publishing concurrent refreshes and refuses later use', async (t) => {
  const current = old();
  const endpoint = issuer + '/revoke';
  const { calls } = provider(t, (url) => {
    if (url === exchange) return response(rotation);
    if (url === discovery)
      return response({ issuer, revocation_endpoint: endpoint });
    return response();
  });
  const pending = refresh(current);
  const disconnect = revoke(current);
  await assert.rejects(pending, terminal);
  assert.equal(await disconnect, true);
  await assert.rejects(refresh(current), terminal);
  assert.deepEqual(
    calls.map((c) => c.url),
    [exchange, discovery, endpoint],
  );
});
