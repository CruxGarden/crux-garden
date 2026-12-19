// Private, read-only transport for an owner-issued session. node:https works
// in the --jitless owner and never follows redirects or attaches cookies.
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
async function connectDrive({ grant, request = get, now = Date.now }) {
  if (
    grant?.scope !== scope ||
    typeof grant.access_token !== 'string' ||
    !/^[!-~]{1,16384}$/.test(grant.access_token) ||
    String(grant.token_type).toLowerCase() !== 'bearer' ||
    !Number.isSafeInteger(grant.expires_in) ||
    grant.expires_in <= 0 ||
    grant.expires_in > 86400
  )
    throw denied();
  let token = grant.access_token,
    identity;
  const expiry = now() + grant.expires_in * 1000;
  const controller = new AbortController();
  const close = () => {
    token = undefined;
    controller.abort();
  };
  const expired = () => controller.signal.aborted || now() >= expiry;
  async function open(path, params, media, signal) {
    if (expired()) {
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
  async function json(path, params) {
    if (
      !/^\/(?:about|files(?:\/[A-Za-z0-9_-]{1,256})?|changes(?:\/startPageToken)?)$/.test(
        path,
      ) ||
      params.alt !== undefined
    )
      throw invalid();
    const res = await open(path, params, false);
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
    const about = await json('/about', { fields: 'user(permissionId)' });
    const root = await json('/files/root', { fields: 'id,mimeType' });
    identity = require('./drive.cjs').personalIdentity(about, root);
    return {
      get identity() {
        return identity;
      },
      get closed() {
        return expired();
      },
      json,
      read,
      close,
    };
  } catch {
    close();
    throw denied();
  }
}
module.exports = { connectDrive };
