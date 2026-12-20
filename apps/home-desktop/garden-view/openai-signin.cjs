// Owner-only public client. https://developers.openai.com/siwc/token-sharing-open-source/sign-in
// No secrets, refresh credentials or ID tokens go to the renderer or disk.
const { createServer } = require('node:http');
const https = require('node:https');
const {
  randomBytes,
  createHash,
  createPublicKey,
  verify,
} = require('node:crypto');

const issuer = 'https://auth.openai.com';
const authorize = issuer + '/api/accounts/authorize';
const exchange = issuer + '/api/accounts/oauth/token';
const jwks = issuer + '/.well-known/jwks.json';
const resource = 'https://api.openai.com/v1';
const scope =
  'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';
// The owner keeps the original object for its session. Weak keys let us
// retain the original OIDC binding without serializing it or the ID token.
const bindings = new WeakMap();
const rotating = new WeakMap();
const retired = new WeakSet();
const unusable = new Set([
  'invalid_grant',
  'invalid_refresh_token',
  'token_expired',
  'refresh_token_expired',
  'refresh_token_invalidated',
  'refresh_token_reused',
  'invalid_client',
]);
const dynamic = 'dynamic_agent_client';
const random = () => randomBytes(32).toString('base64url');
const opaque = (value) =>
  typeof value === 'string' && /^[!-~]{1,256}$/.test(value);
const issued = (id) =>
  opaque(id) && /^[a-zA-Z0-9_-]+$/.test(id) && id !== dynamic;

class SignInError extends Error {
  constructor(
    message = 'ChatGPT sign-in could not be verified. Please try again.',
  ) {
    super(message);
    this.name = 'SignInError';
  }
}
function check(valid) {
  if (!valid) throw new SignInError();
}

// No redirect following, proxy configuration, cookie jar or WebAssembly.
async function json(url, signal, form, revoking = false) {
  const stop = AbortSignal.any([signal, AbortSignal.timeout(30000)]);
  stop.throwIfAborted();
  const body = form && new URLSearchParams(form).toString();
  const headers = { Accept: 'application/json', 'Accept-Encoding': 'identity' };
  if (body) {
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
    headers['Content-Length'] = Buffer.byteLength(body);
  }
  const res = await new Promise((resolve, reject) => {
    const req = https.request(
      url,
      {
        method: body ? 'POST' : 'GET',
        headers,
        signal: stop,
        rejectUnauthorized: true,
        agent: false,
      },
      resolve,
    );
    req.on('error', reject);
    req.end(body);
  });
  try {
    stop.throwIfAborted();
    if (
      form?.grant_type === 'refresh_token' &&
      (res.statusCode === 401 || res.statusCode === 403)
    )
      return null;
    if (res.statusCode >= 500 && res.statusCode <= 599) throw Error();
    check(
      res.statusCode === 200 ||
        (!revoking && url === exchange && res.statusCode === 400),
    );
    check(
      !res.headers['content-encoding'] ||
        res.headers['content-encoding'] === 'identity',
    );
    let length = 0;
    const parts = [];
    for await (const chunk of res) {
      stop.throwIfAborted();
      check((length += chunk.length) <= 256 * 1024);
      parts.push(chunk);
    }
    stop.throwIfAborted();
    if (revoking) return length === 0;
    const data = parse(Buffer.concat(parts));
    if (
      form?.grant_type === 'refresh_token' &&
      (res.statusCode !== 200 || data.error)
    ) {
      if (
        [data.error?.code, data.error, data.code].some((code) =>
          unusable.has(code),
        )
      )
        return null;
      throw Error();
    }
    if (res.statusCode === 400 && data.error === 'invalid_grant') return null;
    check(res.statusCode === 200 && !Object.hasOwn(data, 'error'));
    return data;
  } finally {
    res.destroy();
  }
}

function parse(bytes) {
  const value = JSON.parse(
    new TextDecoder('utf-8', { fatal: true }).decode(bytes),
  );
  check(value && typeof value === 'object' && !Array.isArray(value));
  return value;
}
function decode(part) {
  const bytes = Buffer.from(part, 'base64url');
  check(bytes.length && bytes.toString('base64url') === part);
  return bytes;
}
async function identity(token, clientId, nonce, signal, originalAudience) {
  check(typeof token === 'string' && token.length <= 65536);
  const parts = token.split('.');
  check(parts.length === 3);
  const [head, claims, signature] = parts;
  const header = parse(decode(head));
  check(
    header.alg === 'RS256' &&
      opaque(header.kid) &&
      header.crit === undefined &&
      header.b64 === undefined,
  );
  // Never resolve a key URL or use key material from a JWT header.
  const { keys } = await json(jwks, signal);
  check(Array.isArray(keys));
  const matches = keys.filter((key) => key?.kid === header.kid);
  const key = matches[0];
  check(
    matches.length === 1 &&
      key.kty === 'RSA' &&
      key.d === undefined &&
      (key.use === undefined || key.use === 'sig') &&
      (key.alg === undefined || key.alg === 'RS256') &&
      (key.key_ops === undefined ||
        (Array.isArray(key.key_ops) && key.key_ops.includes('verify'))),
  );
  const publicKey = createPublicKey({ key, format: 'jwk' });
  check(
    publicKey.asymmetricKeyDetails.modulusLength >= 2048 &&
      verify(
        'RSA-SHA256',
        Buffer.from(head + '.' + claims),
        publicKey,
        decode(signature),
      ),
  );
  const id = parse(decode(claims));
  const now = Math.floor(Date.now() / 1000);
  const audience = Array.isArray(id.aud) ? id.aud : [id.aud];
  check(
    id.iss === issuer &&
      audience.every(opaque) &&
      audience.includes(clientId) &&
      ((audience.length === 1 && id.azp === undefined) ||
        id.azp === clientId) &&
      (!originalAudience ||
        JSON.stringify(audience) === JSON.stringify(originalAudience)) &&
      (id.nonce === nonce || (originalAudience && id.nonce === undefined)) &&
      opaque(id.sub) &&
      (id.sid === undefined || opaque(id.sid)) &&
      Number.isSafeInteger(id.exp) &&
      id.exp > now &&
      Number.isSafeInteger(id.iat) &&
      id.iat > 0 &&
      id.iat <= now + 5 &&
      id.iat < id.exp &&
      (id.nbf === undefined ||
        (Number.isSafeInteger(id.nbf) && id.nbf <= now + 5)),
  );
  return {
    audience,
    subject: id.sub,
    email:
      id.email_verified === true &&
      typeof id.email === 'string' &&
      id.email.length <= 320 &&
      /^[^\s@<>\x00-\x1f\x7f]+@[^\s@<>\x00-\x1f\x7f]+$/.test(id.email)
        ? id.email
        : '',
  };
}

// A fresh loopback listener and transaction per attempt. A stray request
// cannot consume the callback. A matching state can be used only once.
function callback(hostId, client, signal, openBrowser) {
  const state = random(),
    nonce = random(),
    verifier = random();
  const server = createServer({
    requestTimeout: 10000,
    headersTimeout: 10000,
    maxHeaderSize: 16384,
  });
  let redirect,
    used = false,
    abort;
  return new Promise((resolve, reject) => {
    abort = () =>
      reject(new SignInError('ChatGPT sign-in stopped or timed out.'));
    signal.throwIfAborted();
    signal.addEventListener('abort', abort, { once: true });
    server.once('error', reject);
    server.on('request', (req, res) => {
      const reply = (status, text) => {
        res
          .writeHead(status, {
            'Cache-Control': 'no-store',
            'Referrer-Policy': 'no-referrer',
            'Content-Security-Policy':
              "default-src 'none'; frame-ancestors 'none'",
            'Content-Type': 'text/plain; charset=utf-8',
            Connection: 'close',
          })
          .end(text);
      };
      const invalid = () => reply(400, 'Invalid sign-in response.');
      if (
        !redirect ||
        used ||
        signal.aborted ||
        req.method !== 'GET' ||
        req.headers.host !== redirect.host ||
        !req.url.startsWith('/auth/callback?') ||
        req.url.includes('#')
      )
        return invalid();
      const query = new URLSearchParams(
        req.url.slice(req.url.indexOf('?') + 1),
      );
      if (query.getAll('state').length !== 1 || query.get('state') !== state)
        return invalid();
      used = true;
      const clientId = query.get('client_id') ?? client;
      const code = query.get('code');
      if (
        query.has('error') ||
        query.getAll('client_id').length > 1 ||
        !issued(clientId) ||
        (client && clientId !== client) ||
        query.getAll('code').length !== 1 ||
        !/^[!-~]{1,8192}$/.test(code)
      ) {
        invalid();
        reject(
          new SignInError(
            query.get('error') === 'access_denied'
              ? 'ChatGPT access was declined.'
              : 'ChatGPT sign-in was incomplete.',
          ),
        );
        return;
      }
      reply(200, 'Return to Crux Garden to finish signing in.');
      resolve({ clientId, code, verifier, nonce, redirect: redirect.href });
    });
    server.listen({ host: '127.0.0.1', port: 0 }, () => {
      if (signal.aborted) return server.close();
      try {
        redirect = new URL(
          'http://127.0.0.1:' + server.address().port + '/auth/callback',
        );
        const url = new URL(authorize);
        url.search = new URLSearchParams({
          client_id: client ?? dynamic,
          ...(!client ? { agent_name_hint: 'Crux Garden' } : {}),
          ext_agent_host_id: hostId,
          response_type: 'code',
          redirect_uri: redirect.href,
          scope,
          resource,
          state,
          nonce,
          code_challenge_method: 'S256',
          code_challenge: createHash('sha256')
            .update(verifier)
            .digest('base64url'),
        }).toString();
        if (openBrowser(url.href) === false)
          reject(new SignInError('Could not open your browser.'));
      } catch {
        reject(new SignInError('Could not open your browser.'));
      }
    });
  }).finally(() => {
    signal.removeEventListener('abort', abort);
    server.close();
    server.closeAllConnections();
  });
}

function timing(data, started) {
  const expiresAt = started + data.expires_in * 1000;
  check(expiresAt > Date.now());
  const value = data.earliest_refresh_at;
  if (value == null) return { expiresAt };
  let earliestRefreshAt;
  if (Number.isSafeInteger(value))
    earliestRefreshAt = value < 1e12 ? value * 1000 : value;
  else if (
    typeof value === 'string' &&
    /^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(value)
  )
    earliestRefreshAt = Date.parse(value);
  check(Number.isSafeInteger(earliestRefreshAt) && earliestRefreshAt >= 0);
  return { expiresAt, earliestRefreshAt };
}
function checkTokens(data) {
  check(
    typeof data.token_type === 'string' &&
      data.token_type.toLowerCase() === 'bearer' &&
      typeof data.access_token === 'string' &&
      /^[!-~]{1,32768}$/.test(data.access_token) &&
      typeof data.refresh_token === 'string' &&
      /^[!-~]{1,32768}$/.test(data.refresh_token) &&
      data.refresh_token !== data.access_token &&
      Number.isSafeInteger(data.expires_in) &&
      data.expires_in > 0 &&
      data.expires_in <= 3600,
  );
  const granted = typeof data.scope === 'string' ? data.scope.split(' ') : [];
  if (
    !['openid', 'resource.invoke', 'chatgpt.tokens.use.direct'].every((s) =>
      granted.includes(s),
    )
  )
    throw new SignInError(
      'ChatGPT plan access was not granted. Please sign in again.',
    );
}

async function signIn({ hostId, registration, signal, openBrowser }) {
  try {
    check(
      typeof hostId === 'string' &&
        /^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
          hostId,
        ),
    );
    check(
      registration == null ||
        (issued(registration.clientId) && opaque(registration.subject)),
    );
    const deadline = AbortSignal.timeout(600000);
    const stop = signal ? AbortSignal.any([signal, deadline]) : deadline;
    let client = registration?.clientId;
    const subject = registration?.subject;
    // A rejected code is never replayed. Keep the issued client for one
    // fresh browser attempt, without committing an unverified identity.
    for (let attempt = 0; attempt < 2; attempt++) {
      const { clientId, code, verifier, nonce, redirect } = await callback(
        hostId,
        client,
        stop,
        openBrowser,
      );
      const started = Date.now();
      const data = await json(exchange, stop, {
        grant_type: 'authorization_code',
        client_id: clientId,
        code,
        code_verifier: verifier,
        redirect_uri: redirect,
        resource,
      });
      if (!data) {
        client = clientId;
        continue;
      }
      checkTokens(data);
      const account = await identity(data.id_token, clientId, nonce, stop);
      if (subject && account.subject !== subject)
        throw new SignInError(
          'Choose the ChatGPT account you used previously.',
        );
      stop.throwIfAborted();
      const credential = {
        provider: 'chatgpt',
        accessToken: data.access_token,
        refreshToken: data.refresh_token,
        clientId,
        hostId,
        subject: account.subject,
        email: account.email,
        ...timing(data, started),
      };
      bindings.set(credential, { nonce, audience: account.audience });
      return credential;
    }
    throw new SignInError();
  } catch (error) {
    if (error instanceof SignInError) throw error;
    throw new SignInError(
      signal?.aborted ? 'ChatGPT sign-in cancelled.' : undefined,
    );
  }
}

function terminal() {
  return Object.assign(
    new SignInError('ChatGPT access ended. Disconnect and sign in again.'),
    { terminal: true },
  );
}

// Invoked only by the owner on a deliberate turn near expiry. Never race
// or automatically retry a rotating grant. A temporary outage before a
// replacement arrives leaves the current credential available.
async function refresh(credential, signal) {
  if (
    credential?.provider !== 'chatgpt' ||
    !issued(credential.clientId) ||
    !opaque(credential.subject) ||
    !opaque(credential.hostId) ||
    typeof credential.refreshToken !== 'string' ||
    !/^[!-~]{1,32768}$/.test(credential.refreshToken) ||
    retired.has(credential)
  )
    throw terminal();
  if (rotating.has(credential))
    throw new SignInError('ChatGPT access is already being renewed.');
  const { clientId, subject, hostId, refreshToken } = credential;
  const binding = bindings.get(credential);
  const started = Date.now();
  if (started < credential.earliestRefreshAt)
    throw new SignInError(
      'ChatGPT access cannot be renewed yet. Please try again later.',
    );
  const controller = new AbortController();
  const stop = signal
    ? AbortSignal.any([signal, controller.signal])
    : controller.signal;
  rotating.set(credential, controller);
  try {
    const data = await json(exchange, stop, {
      grant_type: 'refresh_token',
      client_id: clientId,
      refresh_token: refreshToken,
      resource,
    });
    // The service has consumed or invalidated the original refresh token.
    // If the replacement cannot be verified, neither set may be used.
    retired.add(credential);
    check(data);
    checkTokens(data);
    check(
      data.refresh_token !== refreshToken &&
        data.refresh_token !== credential.accessToken &&
        data.access_token !== refreshToken &&
        data.access_token !== credential.accessToken &&
        (data.client_id === undefined || data.client_id === clientId) &&
        (data.sub === undefined || data.sub === subject),
    );
    if (data.id_token !== undefined) {
      // OIDC Core §12.2 allows an omitted ID token or nonce on refresh.
      const account = await identity(
        data.id_token,
        clientId,
        binding?.nonce,
        stop,
        binding?.audience ?? [clientId],
      );
      check(account.subject === subject);
    }
    stop.throwIfAborted();
    const replacement = {
      provider: 'chatgpt',
      clientId,
      hostId,
      subject,
      email: credential.email,
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      ...timing(data, started),
    };
    if (binding) bindings.set(replacement, binding);
    return replacement;
  } catch {
    if (retired.has(credential)) throw terminal();
    throw new SignInError(
      stop.aborted
        ? 'ChatGPT renewal cancelled.'
        : 'Could not renew ChatGPT access. Please try again.',
    );
  } finally {
    rotating.delete(credential);
  }
}

// Explicit disconnect only. Discovery never gets either token. A timeout,
// network error or 5xx gets one retry within a short, bounded budget.
async function revoke(credential) {
  if (
    !issued(credential?.clientId) ||
    typeof credential.refreshToken !== 'string' ||
    !/^[!-~]{1,32768}$/.test(credential.refreshToken)
  )
    return false;
  retired.add(credential);
  rotating.get(credential)?.abort();
  for (let attempt = 0; attempt < 2; attempt++) {
    const stop = AbortSignal.timeout(3000);
    try {
      const config = await json(
        issuer + '/.well-known/openid-configuration',
        stop,
      );
      const url = config.revocation_endpoint;
      check(
        config.issuer === issuer &&
          typeof url === 'string' &&
          url.startsWith(issuer + '/') &&
          /^\/[a-zA-Z0-9_/-]{1,256}$/.test(url.slice(issuer.length)) &&
          new URL(url).origin === issuer,
      );
      return await json(
        url,
        stop,
        {
          token: credential.refreshToken,
          token_type_hint: 'refresh_token',
          client_id: credential.clientId,
        },
        true,
      );
    } catch (error) {
      if (error instanceof SignInError || attempt) return false;
      await require('node:timers/promises').setTimeout(200);
    }
  }
  return false;
}
module.exports = { signIn, SignInError, refresh, revoke };
