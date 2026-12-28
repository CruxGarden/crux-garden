// The desktop owner alone holds credentials. No configurable host, redirects,
// token persistence, automatic inference retries or credential-bearing links.
const https = require('node:https');
const { randomBytes } = require('node:crypto');

const objectLimit = 5 * 1024 * 1024;
class AccountError extends Error {}
function requireValue(ok, message = 'Unexpected reply from crux.garden.') {
  if (!ok) throw new AccountError(message);
}
function transport({ method, path, headers, body, signal }) {
  return new Promise((resolve, reject) => {
    const request = https.request(
      { hostname: 'api.crux.garden', method, path, headers, signal },
      resolve,
    );
    request.on('error', reject);
    request.setTimeout(60000, () => request.destroy(Error('Request timeout')));
    request.end(body);
  });
}
async function read(response, max) {
  let size = 0;
  const chunks = [];
  for await (const bytes of response) {
    size += bytes.length;
    requireValue(size <= max);
    chunks.push(bytes);
  }
  return Buffer.concat(chunks);
}
function id(value) {
  requireValue(typeof value === 'string' && /^[a-f0-9]{64}$/.test(value));
  return value;
}
function count(n) {
  requireValue(Number.isSafeInteger(n) && n >= 0);
  return n;
}

function homeAccount(send = transport, now = Date.now) {
  let current, signingIn;
  function signOut() {
    signingIn?.abort();
    signingIn = undefined;
    const old = current;
    current = undefined;
    old?.controller.abort();
  }
  function checked(identity) {
    requireValue(
      identity && current?.identity === identity,
      'Sign in to crux.garden again.',
    );
    return current;
  }
  async function post(path, payload, options = {}) {
    const { session, signal, stream, requestId, binary } = options;
    const headers = {};
    if (session) headers.authorization = 'Bearer ' + session.access;
    if (requestId) headers['x-request-id'] = requestId;
    let body,
      method = 'GET';
    if (Buffer.isBuffer(payload)) {
      requireValue(payload.length > 0 && payload.length <= objectLimit);
      const boundary = randomBytes(24).toString('hex');
      method = 'PUT';
      headers['content-type'] = 'multipart/form-data; boundary=' + boundary;
      body = Buffer.concat([
        Buffer.from(
          '--' +
            boundary +
            '\r\nContent-Disposition: form-data; name="file"; filename="object"\r\nContent-Type: application/octet-stream\r\n\r\n',
        ),
        payload,
        Buffer.from('\r\n--' + boundary + '--\r\n'),
      ]);
    } else if (payload !== undefined) {
      method = 'POST';
      headers['content-type'] = 'application/json';
      body = Buffer.from(JSON.stringify(payload));
    }
    if (body) headers['content-length'] = String(body.length);
    const combined = AbortSignal.any(
      [
        signal,
        session?.controller.signal,
        AbortSignal.timeout(stream ? 300000 : 120000),
      ].filter(Boolean),
    );
    combined.throwIfAborted();
    const response = await send({
      method,
      path,
      headers,
      body,
      signal: combined,
    });
    if (combined.aborted) {
      response.destroy();
      combined.throwIfAborted();
    }
    if (stream) {
      if (response.statusCode === 401 && session === current) signOut();
      return response;
    }
    const status = response.statusCode;
    if (status < 200 || status >= 300) {
      response.destroy();
      if (status === 401 && current && session === current) signOut();
      const err = new AccountError(
        {
          401: session
            ? 'Sign in to crux.garden again.'
            : 'Check the emailed code or request another.',
          402: 'Storage limit reached. Check your subscription and try again.',
          403: 'This account cannot use that service.',
          404: 'This backup or service is unavailable.',
          429: 'Too many requests. Please wait before trying again.',
        }[status] || 'Could not complete the request to crux.garden.',
      );
      err.status = status;
      err.retry = Number(response.headers?.['retry-after']);
      throw err;
    }
    const data = await read(response, binary ? objectLimit : 1024 * 1024);
    combined.throwIfAborted();
    if (binary) return data;
    try {
      return data.length ? JSON.parse(data.toString()) : {};
    } catch {
      throw new AccountError('Unexpected reply from crux.garden.');
    }
  }
  function credentials(creds) {
    requireValue(
      typeof creds?.accessToken === 'string' &&
        creds.accessToken &&
        typeof creds.refreshToken === 'string' &&
        creds.refreshToken,
    );
    return {
      access: creds.accessToken,
      refresh: creds.refreshToken,
      renew: now() + Math.max(1, count(creds.expiresIn) - 90) * 1000,
    };
  }
  function renewIfNeeded(identity) {
    const s = checked(identity);
    if (s.renew <= now()) {
      s.refreshing ??= post(
        '/auth/token',
        { refreshToken: s.refresh },
        { signal: s.controller.signal },
      )
        .then((value) => Object.assign(checked(identity), credentials(value)))
        .catch((error) => {
          if (error.status === 401 && current === s) signOut();
          throw error;
        })
        .finally(() => {
          s.refreshing = undefined;
        });
      return s.refreshing;
    }
  }
  async function call(identity, path, body, options) {
    const renewal = renewIfNeeded(identity);
    if (renewal) await renewal;
    return post(path, body, { ...options, session: checked(identity) });
  }
  // Keep snapshot IDs, private site names and payment details out of Usage.
  async function subscription(identity) {
    const data = await call(identity, '/billing/me');
    checked(identity);
    requireValue(
      typeof data?.plan?.id === 'string' && /^[a-z_]{1,48}$/.test(data.plan.id),
    );
    const plan = data.plan.id;
    // Give cancellation and payment issues precedence over a period boundary.
    // Never send customer, checkout or payment details to the browser.
    function event(kind, at) {
      return {
        plan,
        kind,
        ...(typeof at === 'string' &&
          Number.isFinite(Date.parse(at)) && {
            at: new Date(at).toISOString(),
          }),
      };
    }
    if (
      data.attention ||
      ['past_due', 'unpaid', 'incomplete'].includes(data.status)
    )
      return event('attention', data.graceEndsAt);
    if (data.pendingCheckout === true) return event('pending');
    if (data.cancelAtPeriodEnd === true) return event('ending', data.endsAt);
    if (data.status === 'trialing') return event('trial', data.trialEndsAt);
    if (data.status === 'active') return event('active', data.renewsAt);
    return event(plan === 'free' ? 'free' : 'unknown');
  }
  async function allowance(identity) {
    const data = await call(identity, '/home-backups/usage');
    checked(identity);
    requireValue(
      typeof data?.planName === 'string' &&
        data.planName.length > 0 &&
        data.planName.length <= 64 &&
        typeof data.planId === 'string' &&
        /^[a-z_]{1,48}$/.test(data.planId),
    );
    const result = { plan: data.planId, name: data.planName };
    for (const field of [
      'storageBytes',
      'usedBytes',
      'limitBytes',
      'hardLimitBytes',
      'publishedBytes',
      'transferBytes',
      'transferLimitBytes',
      'publishedTransferBytes',
    ])
      result[field] = count(data[field]);
    requireValue(
      result.limitBytes <= result.hardLimitBytes &&
        result.storageBytes + result.publishedBytes <= result.usedBytes &&
        result.publishedTransferBytes <= result.transferBytes,
    );
    return result;
  }
  async function usage(identity) {
    const data = await call(identity, '/inference/usage');
    checked(identity);
    requireValue(
      Array.isArray(data?.windows) &&
        data.windows.every((w) => w && typeof w === 'object'),
    );
    return {
      available: data.available === true,
      eligible: data.eligible === true,
      plan: typeof data.planId === 'string' ? data.planId.slice(0, 48) : '',
      ...(typeof data.nextRequest?.fits === 'boolean' && {
        fits: data.nextRequest.fits,
      }),
      windows: data.windows.slice(0, 2).map((w) => ({
        hours: count(w.durationHours),
        limit: count(w.limitMicrodollars),
        remaining: count(w.remainingMicrodollars),
        ...(typeof w.nextReleaseAt === 'string' &&
          Number.isFinite(Date.parse(w.nextReleaseAt)) && {
            nextRelease: new Date(w.nextReleaseAt).toISOString(),
          }),
      })),
    };
  }
  function remoteStore(signal) {
    const identity = current?.identity;
    checked(identity);
    // Only immutable, idempotent backup requests can be retried.
    const request = async (path, data, options) => {
      const cancel = AbortSignal.any(
        [checked(identity).controller.signal, signal].filter(Boolean),
      );
      for (let attempt = 0; ; attempt++) {
        cancel.throwIfAborted();
        // Rotation can consume the refresh token even if its reply is lost.
        // Keep it outside the retry handler for the immutable backup request.
        const renewal = renewIfNeeded(identity);
        if (renewal) await renewal;
        try {
          return await post('/home-backups/' + path, data, {
            ...options,
            session: checked(identity),
            signal: cancel,
          });
        } catch (error) {
          const retryable =
            error.code === 'ECONNRESET' || [409, 429].includes(error.status);
          if (attempt >= 3 || !retryable) throw error;
          const seconds =
            error.retry || (error.status === 429 ? 60 : 2 ** attempt);
          if (seconds > 90) throw error;
          await require('node:timers/promises').setTimeout(
            Math.max(1, seconds) * 1000,
            undefined,
            { signal: cancel },
          );
        }
      }
    };
    return {
      remote: true,
      async missing(ids) {
        requireValue(ids.length <= 256);
        const result = await request('missing', { ids: ids.map(id) });
        requireValue(
          Array.isArray(result.missing) &&
            result.missing.every((x) => ids.includes(x)),
        );
        return result.missing;
      },
      async put(key, data) {
        requireValue(Buffer.isBuffer(data));
        await request('objects/' + id(key), data);
      },
      get: (key) => request('objects/' + id(key), undefined, { binary: true }),
      async commit(key) {
        const result = await request('snapshots', { id: id(key) });
        requireValue(result.id === key);
        return { id: key, createdAt: result.createdAt };
      },
      async list(cursor) {
        const data = await request(
          'snapshots' + (cursor ? '?cursor=' + id(cursor) : ''),
        );
        return {
          nextCursor: data.nextCursor ? id(data.nextCursor) : undefined,
          snapshots: data.snapshots.map((x) => ({
            id: id(x.id),
            createdAt: new Date(x.createdAt).toISOString(),
          })),
          usedBytes: count(data.usedBytes),
          storageBytes: count(data.storageBytes),
          limitBytes: count(data.limitBytes),
        };
      },
    };
  }
  return {
    identity: () => current?.identity,
    email: () => current?.email,
    signOut,
    remoteStore,
    subscription: () => subscription(current?.identity),
    allowance: () => allowance(current?.identity),
    usage: () => usage(current?.identity),
    async authenticate({ op, email, code }) {
      requireValue(!current && !signingIn, 'Another sign-in is active.');
      requireValue(
        typeof email === 'string' &&
          email.length <= 254 &&
          /^[^\s@]+@[^\s@]+$/.test(email),
        'Enter your email.',
      );
      requireValue(
        op === 'code' ||
          (op === 'login' &&
            typeof code === 'string' &&
            code.length > 0 &&
            code.length <= 256),
        'Enter the code from your email.',
      );
      const pending = (signingIn = new AbortController());
      try {
        const result = await post(
          '/auth/' + op,
          op === 'code' ? { email } : { email, code },
          { signal: pending.signal },
        );
        pending.signal.throwIfAborted();
        if (op === 'login')
          current = {
            identity: {},
            email,
            controller: new AbortController(),
            ...credentials(result),
          };
      } finally {
        if (signingIn === pending) signingIn = undefined;
      }
    },
    inference: ({ identity, body, signal, requestId }) =>
      call(identity, '/inference/v1/messages', body, {
        stream: true,
        signal,
        requestId,
      }),
  };
}
module.exports = { homeAccount, AccountError };
