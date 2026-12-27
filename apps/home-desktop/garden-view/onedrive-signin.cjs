// Owner-only personal OneDrive sign-in. No application secret, browser,
// refresh grant, persisted credentials or caller-supplied endpoints.
// https://learn.microsoft.com/entra/identity-platform/v2-oauth2-device-code
const { setTimeout: delay } = require('node:timers/promises');
const { folderTransport } = require('./onedrive-folder-transport.cjs');
const { deltaReader } = require('./onedrive-delta.cjs');
const login = 'https://login.microsoftonline.com/consumers/oauth2/v2.0/';
const graph = 'https://graph.microsoft.com/v1.0';
const account = graph + '/me/drives?$select=id,driveType,owner';
const scope = 'https://graph.microsoft.com/Files.Read';
const invalid = () => Error('Could not verify personal OneDrive access.');

// As in drive-transport.cjs, node:https runs under --jitless, with no
// automatic redirects or cookies. Only tests supply a different request.
function https(url, { body, ...options }) {
  return new Promise((resolve, reject) => {
    const req = require('node:https').request(url, options, resolve);
    req.on('error', reject);
    req.end(body);
  });
}

async function json(request, url, options, limit = 65536) {
  const signal = AbortSignal.any([options.signal, AbortSignal.timeout(30000)]);
  signal.throwIfAborted();
  const res = await request(url, { ...options, signal });
  try {
    signal.throwIfAborted();
    const status = res.statusCode;
    if (status === 410 && options.method === 'GET' && url !== account)
      throw Object.assign(invalid(), { code: 'ONEDRIVE_CURSOR_REJECTED' });
    if (
      (status !== 200 && !(status === 400 && url === login + 'token')) ||
      (res.headers['content-encoding'] &&
        res.headers['content-encoding'] !== 'identity')
    )
      throw invalid();
    const parts = [];
    let bytes = 0;
    for await (const chunk of res) {
      signal.throwIfAborted();
      if ((bytes += chunk.length) > limit) throw invalid();
      parts.push(chunk);
    }
    signal.throwIfAborted();
    const data = JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(parts)),
    );
    if (
      !data ||
      typeof data !== 'object' ||
      Array.isArray(data) ||
      (status === 200 && Object.hasOwn(data, 'error'))
    )
      throw invalid();
    return { status, data };
  } finally {
    res.destroy();
  }
}

function seconds(value, max) {
  if (!Number.isSafeInteger(value) || value < 1 || value > max) throw invalid();
  return value * 1000;
}

function opaque(value) {
  return typeof value === 'string' && /^[!-~]{1,16384}$/.test(value);
}

async function authorize({ clientId, request, now, sleep }, signal, show) {
  function post(path, fields, stop) {
    const body = new URLSearchParams({
      client_id: clientId,
      ...fields,
    }).toString();
    return json(request, login + path, {
      method: 'POST',
      signal: stop,
      body,
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Content-Length': Buffer.byteLength(body),
      },
    });
  }
  const started = now();
  const { data: code } = await post('devicecode', { scope }, signal);
  const expiresAt = started + seconds(code.expires_in, 900);
  let interval = seconds(code.interval === undefined ? 5 : code.interval, 900);
  if (
    expiresAt <= now() ||
    code.verification_uri !== 'https://microsoft.com/devicelogin' ||
    typeof code.user_code !== 'string' ||
    !/^[A-Z0-9-]{4,32}$/.test(code.user_code) ||
    !opaque(code.device_code) ||
    code.device_code === code.user_code
  )
    throw invalid();
  signal.throwIfAborted();
  const stop = AbortSignal.any([
    signal,
    AbortSignal.timeout(Math.max(0, expiresAt - now())),
  ]);
  // Expose only the exact approved Microsoft URL and the temporary user code.
  show(
    Object.freeze({
      verificationUri: code.verification_uri,
      userCode: code.user_code,
      expiresAt,
    }),
  );
  while (now() < expiresAt) {
    await sleep(Math.min(interval, expiresAt - now()), stop);
    stop.throwIfAborted();
    if (now() >= expiresAt) break;
    const sent = now();
    let result;
    try {
      result = await post(
        'token',
        {
          grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
          device_code: code.device_code,
        },
        stop,
      );
    } catch (error) {
      stop.throwIfAborted();
      // RFC 8628 section 3.5. A timeout slows all subsequent polls.
      if (
        error.code !== 'ETIMEDOUT' &&
        error.name !== 'TimeoutError' &&
        error.cause?.name !== 'TimeoutError'
      )
        throw invalid();
      interval *= 2;
      continue;
    }
    stop.throwIfAborted();
    if (now() >= expiresAt) break;
    const { status, data } = result;
    if (status === 400) {
      if (data.error === 'slow_down') interval += 5000;
      else if (data.error !== 'authorization_pending') throw invalid();
      continue;
    }
    if (
      !opaque(data.access_token) ||
      data.token_type !== 'Bearer' ||
      ![scope, 'Files.Read'].includes(data.scope) ||
      data.refresh_token !== undefined ||
      data.id_token !== undefined
    )
      throw invalid();
    return {
      token: data.access_token,
      expiry: sent + seconds(data.expires_in, 86400),
    };
  }
  throw invalid();
}

async function connect({ request, now }, control, { token, expiry }) {
  const { signal } = control;
  const close = () => control.abort();
  signal.addEventListener(
    'abort',
    () => {
      token = undefined;
    },
    { once: true },
  );
  const closed = () => {
    // A device may wake before its timer runs and then correct the clock.
    if (!signal.aborted && now() >= expiry) close();
    return signal.aborted;
  };
  async function get(url, cancel, limit) {
    if (closed()) throw invalid();
    try {
      const { data } = await json(
        request,
        url,
        {
          method: 'GET',
          headers: {
            Authorization: 'Bearer ' + token,
            'Accept-Encoding': 'identity',
          },
          signal: cancel ? AbortSignal.any([signal, cancel]) : signal,
        },
        limit,
      );
      if (closed()) throw invalid();
      cancel?.throwIfAborted();
      return data;
    } catch (error) {
      if (error.code === 'ONEDRIVE_CURSOR_REJECTED')
        throw Object.assign(invalid(), { code: error.code });
      if (!cancel?.aborted) close();
      throw invalid();
    }
  }
  // GET /me/drive can provision a drive. Ask for the existing collection
  // instead, and decline to guess if more than one namespace is available.
  async function identify(cancel) {
    const drives = await get(account, cancel);
    const drive = drives.value?.[0];
    const user = drive?.owner?.user?.id;
    if (
      !Array.isArray(drives.value) ||
      drives.value.length !== 1 ||
      Object.hasOwn(drives, '@odata.nextLink') ||
      drive?.driveType !== 'personal' ||
      ![user, drive.id].every(
        (id) => typeof id === 'string' && /^[a-zA-Z0-9!_-]{1,256}$/.test(id),
      )
    ) {
      close();
      throw invalid();
    }
    return { identity: 'onedrive:' + user + ':' + drive.id, driveId: drive.id };
  }
  const { identity, driveId } = await identify();
  async function verify(cancel) {
    if ((await identify(cancel)).identity !== identity) {
      close();
      throw invalid();
    }
  }
  return {
    get sessionSignal() {
      return signal;
    },
    get closed() {
      return closed();
    },
    toJSON() {
      return undefined;
    },
    get identity() {
      return identity;
    },
    close,
    verify,
    ...folderTransport({
      graph,
      driveId,
      verify,
      get,
      request,
      signal,
      closed,
      containsGrant: (value) => !token || value.includes(token),
    }),
    delta: deltaReader(graph, driveId, verify, get),
  };
}

function oneDriveSession(
  {
    clientId,
    request = https,
    now = Date.now,
    sleep = (ms, signal) => delay(ms, undefined, { signal }),
  },
  changed,
) {
  if (
    typeof changed !== 'function' ||
    typeof clientId !== 'string' ||
    !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(clientId)
  )
    throw Error('Invalid Microsoft application ID.');
  const config = { clientId, request, now, sleep };
  let active,
    prompt,
    client,
    failed = false,
    timer;
  function disconnect() {
    clearTimeout(timer);
    active?.abort();
    client?.close();
    active = prompt = client = undefined;
    failed = false;
  }
  async function run(attempt) {
    try {
      const grant = await authorize(config, attempt.signal, (value) => {
        prompt = value;
        changed();
      });
      attempt.signal.throwIfAborted();
      prompt = undefined;
      changed();
      const reader = await connect(config, attempt, grant);
      if (reader.closed) throw invalid();
      client = reader;
      timer = setTimeout(
        () => {
          reader.close();
          changed();
        },
        Math.max(0, grant.expiry - now()),
      );
      timer.unref();
    } catch {
      attempt.abort();
      if (active === attempt) failed = true;
    }
    if (active === attempt) {
      active = prompt = undefined;
      changed();
    }
  }
  return {
    // Only an explicit owner projection may include the short-lived prompt.
    toJSON() {
      return { state: this.state };
    },
    async begin() {
      if (active || (client && !client.closed))
        throw Error('Finish the current OneDrive connection first.');
      disconnect();
      active = new AbortController();
      // Keep the writer queue available for disconnect during network I/O.
      void run(active);
    },
    disconnect,
    get prompt() {
      return prompt && now() < prompt.expiresAt ? prompt : undefined;
    },
    get client() {
      return client?.closed ? undefined : client;
    },
    get state() {
      return active
        ? 'waiting'
        : client?.closed || failed
          ? 'failed'
          : client
            ? 'connected'
            : 'available';
    },
  };
}
module.exports = { oneDriveSession };
