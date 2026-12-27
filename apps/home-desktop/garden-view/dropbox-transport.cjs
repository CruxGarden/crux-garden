// Read-only HTTP port of migration-engine/src/cloud/dropbox.ts at 314ee31.
// Only the owner constructs a session. Never store its grants in the
// migration checkpoint or pass them through a renderer command.
const { Readable } = require('node:stream');
const { personalIdentity } = require('./dropbox.cjs');
const api = 'https://api.dropboxapi.com/';
const content = 'https://content.dropboxapi.com/2/files/download';
const access = [
  'account_info.read',
  'files.metadata.read',
  'files.content.read',
];
const denied = () => Error('Reconnect Dropbox with read access.');
const invalid = () => Error('Could not verify the Dropbox response.');

// The packaged Qt owner runs Node with --jitless. Its built-in fetch
// requires WebAssembly for HTTP parsing. node:https works with this policy,
// has no cookie jar and never follows a redirect.
function postDropbox(url, { headers, body, signal }) {
  return new Promise((resolve, reject) => {
    const outgoing = require('node:https').request(
      url,
      { method: 'POST', headers, signal },
      (res) => {
        resolve({
          status: res.statusCode,
          headers: { get: (name) => res.headers[name.toLowerCase()] ?? null },
          body: Readable.toWeb(res, { strategy: { highWaterMark: 1 } }),
        });
      },
    );
    outgoing.on('error', reject);
    outgoing.end(body);
  });
}

async function json(response, limit) {
  const chunks = [];
  let length = 0;
  if (!response.body) throw invalid();
  for await (const chunk of response.body) {
    if ((length += chunk.length) > limit) throw invalid();
    chunks.push(chunk);
  }
  return JSON.parse(
    new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)),
  );
}

async function connectDropbox({
  clientId,
  grant,
  request = postDropbox,
  now = Date.now,
  setupSignal,
  expectedAccountId,
}) {
  if (typeof clientId !== 'string' || !/^[a-zA-Z0-9_-]{1,256}$/.test(clientId))
    throw denied();
  const controller = new AbortController();
  let token,
    refresh,
    expires,
    renewing,
    identity,
    retryAt = 0;
  const closed = controller.signal;
  function close() {
    controller.abort();
    token = refresh = undefined;
  }
  function accept(next, first = false) {
    const valid = (value) =>
      typeof value === 'string' && /^[!-~]{1,16384}$/.test(value);
    const scopes = typeof next?.scope === 'string' ? next.scope.split(' ') : [];
    if (
      closed.aborted ||
      !valid(next?.access_token) ||
      (next.refresh_token !== undefined && !valid(next.refresh_token)) ||
      !Number.isSafeInteger(next.expires_in) ||
      next.expires_in <= 0 ||
      (next.token_type !== undefined &&
        String(next.token_type).toLowerCase() !== 'bearer') ||
      ((first || next.scope !== undefined) &&
        (!access.every((s) => scopes.includes(s)) ||
          scopes.some((s) => !access.includes(s))))
    )
      throw denied();
    token = next.access_token;
    refresh = next.refresh_token ?? refresh;
    expires = now() + next.expires_in * 1000;
  }
  async function post(url, headers, body, signal) {
    const res = await request(url, {
      method: 'POST',
      headers,
      body,
      signal,
      redirect: 'error',
      credentials: 'omit',
      cache: 'no-store',
    });
    if (closed.aborted || res.redirected || (res.url && res.url !== url)) {
      await res.body?.cancel();
      throw invalid();
    }
    return res;
  }
  async function authorize() {
    if (closed.aborted) throw denied();
    if (renewing) return renewing;
    if (now() < expires - 60000) return;
    if (!refresh) {
      close();
      throw denied();
    }
    renewing = (async () => {
      const result = await post(
        api + 'oauth2/token',
        { 'Content-Type': 'application/x-www-form-urlencoded' },
        new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token: refresh,
          client_id: clientId,
        }).toString(),
        // One caller pausing a download must not revoke a shared renewal.
        timeout(),
      );
      if (result.status !== 200) {
        await result.body?.cancel();
        throw denied();
      }
      accept(await json(result, 65536));
      // Verify a renewed grant before it can address even one file.
      if (identity) await account(true);
    })()
      .catch(() => {
        close();
        throw denied();
      })
      .finally(() => {
        renewing = undefined;
      });
    return renewing;
  }
  async function open(route, args, signal, checking = false) {
    if (!checking) await authorize();
    signal.throwIfAborted();
    if (closed.aborted) throw denied();
    const headers = {
      Authorization: 'Bearer ' + token,
      'Dropbox-API-Path-Root': '{".tag":"home"}',
    };
    const download = route === 'files/download';
    if (download) headers['Dropbox-API-Arg'] = JSON.stringify(args);
    else headers['Content-Type'] = 'application/json';
    // Retry one explicitly zero-delay read. Never sleep inside the Home
    // writer queue or replay a partially consumed download. The next manual
    // review or resume must honor a provider cooldown across all routes.
    let result;
    for (let attempt = 0; attempt < 2; attempt++) {
      if (now() < retryAt) throw invalid();
      result = await post(
        download ? content : api + '2/' + route,
        headers,
        download ? undefined : JSON.stringify(args),
        signal,
      );
      if (result.status === 200) return result;
      if (result.status !== 429 && result.status !== 503) break;
      await result.body?.cancel();
      const raw = result.headers.get('retry-after');
      if (raw === '0' && !attempt) continue;
      const seconds = raw && /^\d{1,9}$/.test(raw) ? Number(raw) : 30;
      retryAt = Math.max(retryAt, now() + 1000 * Math.max(1, seconds));
      throw invalid();
    }
    if (route === 'files/list_folder/continue' && result.status === 409) {
      const failure = await json(result, 65536);
      if (failure?.error?.['.tag'] === 'reset')
        throw Object.assign(invalid(), { code: 'DROPBOX_CURSOR_RESET' });
      throw invalid();
    }
    await result.body?.cancel();
    if (result.status === 401 || result.status === 403) {
      close();
      throw denied();
    }
    throw invalid();
  }
  const timeout = () =>
    AbortSignal.any([
      closed,
      AbortSignal.timeout(30000),
      ...(setupSignal ? [setupSignal] : []),
    ]);
  async function rpc(route, args, checking = false, signal) {
    try {
      const result = await open(
        route,
        args,
        signal ? AbortSignal.any([timeout(), signal]) : timeout(),
        checking,
      );
      return await json(
        result,
        route.startsWith('files/list_folder') ? 16 * 1024 * 1024 : 256 * 1024,
      );
    } catch (e) {
      if (
        route === 'files/list_folder/continue' &&
        e?.code === 'DROPBOX_CURSOR_RESET'
      )
        throw Object.assign(invalid(), { code: 'DROPBOX_CURSOR_RESET' });
      throw closed.aborted ? denied() : invalid();
    }
  }
  async function account(checking = false) {
    const value = await rpc('users/get_current_account', null, checking);
    const key = personalIdentity(value);
    if (
      (expectedAccountId && value.account_id !== expectedAccountId) ||
      (identity && identity !== key)
    ) {
      close();
      throw denied();
    }
    identity = key;
    return {
      account_id: value.account_id,
      root_info: { home_namespace_id: value.root_info.home_namespace_id },
    };
  }
  accept(grant, true);
  grant = undefined;
  await account();
  setupSignal = undefined;
  return {
    get closed() {
      // A TV can wake before the expiry timer runs. Retire that grant
      // permanently, even if the clock is subsequently set back.
      if (!closed.aborted && !refresh && now() >= expires) close();
      return closed.aborted;
    },
    get expiresAt() {
      return expires;
    },
    get retrySeconds() {
      return Math.max(0, Math.ceil((retryAt - now()) / 1000));
    },
    identity,
    close,
    account: () => account(),
    list: ({ cursor }, signal) =>
      cursor === undefined
        ? rpc('files/list_folder', {
            path: '',
            recursive: true,
            include_deleted: true,
            limit: 500,
          })
        : rpc('files/list_folder/continue', { cursor }, false, signal),
    metadata: (path) =>
      rpc('files/get_metadata', { path, include_deleted: false }),
    async read({ path, rev }, signal) {
      if (
        !/^id:[a-zA-Z0-9_-]{1,512}$/.test(path) ||
        !/^[a-fA-F0-9]{9,64}$/.test(rev)
      )
        throw invalid();
      let response;
      const idle = new AbortController();
      const timer = setTimeout(() => idle.abort(), 30000);
      timer.unref();
      try {
        const cancel = AbortSignal.any([
          closed,
          idle.signal,
          ...(signal ? [signal] : []),
        ]);
        response = await open('files/download', { path, rev }, cancel);
        const raw = response.headers.get('dropbox-api-result');
        if (!raw || raw.length > 16384 || !response.body) throw invalid();
        const metadata = JSON.parse(raw);
        const length = response.headers.get('content-length');
        if (
          metadata?.id !== path ||
          metadata.rev !== rev ||
          (length !== null && String(metadata.size) !== length)
        )
          throw invalid();
        const body = Readable.fromWeb(response.body, { signal: cancel });
        // A deadline on the whole transfer would reject large recordings.
        // Reset the timeout when the consumer takes each part instead.
        body.on('close', () => clearTimeout(timer));
        body.on('error', () => clearTimeout(timer));
        return {
          metadata,
          body: {
            async *[Symbol.asyncIterator]() {
              for await (const part of body) {
                timer.refresh();
                yield part;
              }
            },
            destroy() {
              clearTimeout(timer);
              body.destroy();
            },
          },
        };
      } catch {
        clearTimeout(timer);
        await response?.body?.cancel().catch(() => {});
        throw invalid();
      }
    },
  };
}
async function exchangeDropbox({
  clientId,
  request = postDropbox,
  code,
  verifier,
  redirect,
  signal,
  device = false,
  now,
}) {
  if (device && redirect !== undefined) throw denied();
  signal.throwIfAborted();
  const url = api + 'oauth2/token';
  const result = await request(url, {
    method: 'POST',
    redirect: 'error',
    credentials: 'omit',
    cache: 'no-store',
    signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      code,
      code_verifier: verifier,
      grant_type: 'authorization_code',
      // A code shown by Dropbox is bound to the no-redirect flow.
      ...(device ? {} : { redirect_uri: redirect }),
    }).toString(),
  });
  if (
    result.status !== 200 ||
    result.redirected ||
    (result.url && result.url !== url)
  ) {
    await result.body?.cancel();
    throw denied();
  }
  const grant = await json(result, 65536);
  signal.throwIfAborted();
  if (
    device &&
    (!grant ||
      grant.error !== undefined ||
      grant.refresh_token !== undefined ||
      grant.id_token !== undefined ||
      typeof grant.account_id !== 'string' ||
      !/^dbid:[A-Za-z0-9_-]{1,512}$/.test(grant.account_id) ||
      typeof grant.token_type !== 'string' ||
      grant.expires_in > 86400)
  )
    throw denied();
  return connectDropbox({
    clientId,
    request,
    grant,
    setupSignal: signal,
    now,
    expectedAccountId: device ? grant.account_id : undefined,
  });
}
module.exports = { connectDropbox, exchangeDropbox, access };
