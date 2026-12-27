// Private, read-only transport for an owner-issued session. node:https works
// in the --jitless owner and never follows redirects or attaches cookies.
const { ExportLimit } = require('./cloud-page.cjs');
const scope = 'https://www.googleapis.com/auth/drive.readonly';
const origin = 'https://www.googleapis.com/drive/v3';
const denied = () => Error('Reconnect Google Drive with read access.');
const invalid = () => Error('Could not verify the Google Drive response.');
function get(url, options) {
  return new Promise((resolve, reject) => {
    require('node:https').get(url, options, resolve).on('error', reject);
  });
}
async function parse(res, limit) {
  try {
    const parts = [];
    let bytes = 0;
    for await (const chunk of res) {
      bytes += chunk.length;
      if (bytes > limit) throw invalid();
      parts.push(chunk);
    }
    return JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(parts)),
    );
  } finally {
    res.destroy();
  }
}
const endpoint = 'https://oauth2.googleapis.com/token';
function post(url, { body, ...options }) {
  return new Promise((resolve, reject) => {
    const req = require('node:https').request(url, options, resolve);
    req.on('error', reject);
    req.end(body);
  });
}
async function exchangeDrive({
  clientId,
  clientSecret,
  request,
  code,
  verifier,
  redirect,
  signal,
  now,
}) {
  async function exchange(params, stop) {
    const body = new URLSearchParams({
      client_id: clientId,
      ...(clientSecret ? { client_secret: clientSecret } : {}),
      ...params,
    }).toString();
    const res = await (request ?? post)(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Content-Length': Buffer.byteLength(body),
      },
      body,
      signal: AbortSignal.any([stop, AbortSignal.timeout(30000)]),
    });
    if (stop.aborted || res.statusCode !== 200) {
      res.destroy();
      throw denied();
    }
    return parse(res, 65536);
  }
  const grant = await exchange(
    {
      code,
      code_verifier: verifier,
      redirect_uri: redirect,
      grant_type: 'authorization_code',
    },
    signal,
  );
  signal.throwIfAborted();
  return connectDrive({
    grant,
    request,
    now,
    setupSignal: signal,
    renew: (refresh, stop) =>
      exchange({ refresh_token: refresh, grant_type: 'refresh_token' }, stop),
  });
}

async function connectDrive({
  grant,
  request = get,
  now = Date.now,
  renew,
  setupSignal,
}) {
  let token,
    refresh,
    expiry,
    renewing,
    identity,
    retryAt = 0;
  const controller = new AbortController();
  const close = () => {
    token = refresh = undefined;
    controller.abort();
  };
  const valid = (value) =>
    typeof value === 'string' && /^[!-~]{1,16384}$/.test(value);
  function accept(next, first) {
    if (
      controller.signal.aborted ||
      !valid(next?.access_token) ||
      ((first || next.scope !== undefined) && next.scope !== scope) ||
      (next.refresh_token !== undefined && !valid(next.refresh_token)) ||
      String(next.token_type).toLowerCase() !== 'bearer' ||
      !Number.isSafeInteger(next.expires_in) ||
      next.expires_in <= 0 ||
      next.expires_in > 86400
    )
      throw denied();
    token = next.access_token;
    if (renew) refresh = next.refresh_token ?? refresh;
    expiry = now() + next.expires_in * 1000;
  }
  accept(grant, true);
  const expired = () => {
    // A later clock correction cannot revive a session seen to expire.
    if (!controller.signal.aborted && !refresh && now() >= expiry) close();
    return controller.signal.aborted;
  };
  const retrySeconds = () => Math.max(0, Math.ceil((retryAt - now()) / 1000));
  async function identify() {
    const about = await json('/about', { fields: 'user(permissionId)' }, true);
    const root = await json('/files/root', { fields: 'id,mimeType' }, true);
    return require('./drive.cjs').personalIdentity(about, root);
  }
  async function authorize() {
    if (renewing) return renewing;
    if (!refresh || now() < expiry - 60000) return;
    // Keep every other request behind the account and root checks. Never
    // issue a content request with a grant for a different identity.
    renewing = (async () => {
      try {
        accept(await renew(refresh, controller.signal), false);
        if ((await identify()) !== identity) throw denied();
      } catch {
        close();
        throw denied();
      }
    })().finally(() => {
      renewing = undefined;
    });
    return renewing;
  }
  async function open(path, params, media, signal, checking = false) {
    if (retrySeconds()) throw invalid();
    if (!checking) await authorize();
    if (controller.signal.aborted || now() >= expiry) {
      close();
      throw denied();
    }
    const url = new URL(origin + path);
    for (const [key, value] of Object.entries(params))
      url.searchParams.set(key, value);
    const signals = [
      controller.signal,
      AbortSignal.timeout(media ? 3600000 : 30000),
    ];
    if (signal) signals.push(signal);
    if (!identity && setupSignal) signals.push(setupSignal);
    const res = await request(url.href, {
      method: 'GET',
      headers: {
        Authorization: 'Bearer ' + token,
        'Accept-Encoding': 'identity',
      },
      signal: AbortSignal.any(signals),
    });
    if (res.statusCode === 401 || expired()) {
      close();
      res.destroy();
      throw denied();
    }
    if (res.statusCode === 429 || res.statusCode === 503) {
      const delay = res.headers['retry-after'];
      retryAt =
        now() +
        1000 *
          (typeof delay === 'string' && /^\d{1,9}$/.test(delay)
            ? Math.min(86400, Math.max(1, Number(delay)))
            : 30);
      res.destroy();
      throw invalid();
    }
    if (res.statusCode === 403 && media && path.endsWith('/export')) {
      const { error } = await parse(res, 32768);
      if (
        error?.code === 403 &&
        Array.isArray(error.errors) &&
        error.errors.length === 1 &&
        error.errors[0]?.reason === 'exportSizeLimitExceeded'
      )
        throw new ExportLimit();
      throw invalid();
    }
    if (res.statusCode === 400 && path === '/files' && params.pageToken) {
      const reply = await parse(res, 32768);
      if (
        reply.error?.errors?.some(
          (e) => e.reason === 'invalid' && e.location === 'pageToken',
        )
      )
        throw Object.assign(invalid(), { code: 'DRIVE_LIST_TOKEN_REJECTED' });
      throw invalid();
    }
    if (
      res.statusCode !== 200 ||
      (res.headers['content-encoding'] &&
        res.headers['content-encoding'] !== 'identity')
    ) {
      res.destroy();
      throw invalid();
    }
    return res;
  }
  async function json(path, params, checking = false, signal) {
    if (
      !/^\/(?:about|files(?:\/[A-Za-z0-9_-]{1,256})?|changes(?:\/startPageToken)?)$/.test(
        path,
      ) ||
      params.alt !== undefined
    )
      throw invalid();
    const res = await open(path, params, false, signal, checking);
    return parse(res, 8 * 1024 * 1024);
  }
  async function read(path, params, signal) {
    if (
      !/^\/files\/[A-Za-z0-9_-]{1,256}(?:\/export)?$/.test(path) ||
      (path.endsWith('/export') ? !params.mimeType : params.alt !== 'media')
    )
      throw invalid();
    const res = await open(path, params, true, signal);
    const length = res.headers['content-length'];
    if (length !== undefined && !/^\d{1,15}$/.test(length)) {
      res.destroy();
      throw invalid();
    }
    return {
      body: res,
      mimeType: res.headers['content-type']?.split(';')[0].trim(),
      size: length === undefined ? undefined : Number(length),
    };
  }
  try {
    identity = await identify();
    setupSignal?.throwIfAborted();
    return {
      get identity() {
        return identity;
      },
      get closed() {
        return expired();
      },
      get retrySeconds() {
        return retrySeconds();
      },
      json: (path, params, signal) => json(path, params, false, signal),
      read,
      close,
    };
  } catch {
    close();
    throw denied();
  }
}
module.exports = { connectDrive, exchangeDrive, scope };
