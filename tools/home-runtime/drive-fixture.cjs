// Isolated My Drive responses. No credentials, network or write operations.
const { createHash } = require('node:crypto');
function driveFixture() {
  const records = new Map(),
    payloads = new Map(),
    requests = [],
    reads = [],
    pages = [];
  const folderType = 'application/vnd.google-apps.folder';
  const root = { id: 'home_root', mimeType: folderType };
  function file(id, name, body, kind = '', parent = root.id, version = '1') {
    const bytes = Buffer.from(body);
    const item = {
      id,
      name,
      mimeType: kind ? 'application/vnd.google-apps.' + kind : 'text/plain',
      version,
      parents: [parent],
      ownedByMe: true,
      capabilities: { canDownload: true },
      ...(!kind
        ? {
            size: String(bytes.length),
            sha256Checksum: createHash('sha256').update(bytes).digest('hex'),
          }
        : {}),
    };
    records.set(id, item);
    payloads.set(id, bytes);
    return item;
  }
  const client = {
    identity: 'drive:owner:home_root',
    async json(path, query) {
      requests.push([path, query]);
      if (path === '/about') return { user: { permissionId: 'owner' } };
      if (path === '/files/root') return root;
      if (path === '/changes/startPageToken')
        return { startPageToken: 'baseline' };
      if (path.startsWith('/files/')) return records.get(path.slice(7));
      if (!['/changes', '/files'].includes(path) || !pages.length)
        throw Error('Unexpected listing');
      const item = pages.shift();
      if (item instanceof Error) throw item;
      return item;
    },
    async read(path, query) {
      reads.push([path, query]);
      const item = records.get(path.split('/')[2]);
      const data = payloads.get(item.id);
      return {
        body: [data],
        size: data.length,
        mimeType: query.mimeType ?? item.mimeType,
      };
    },
  };
  const delta = (...files) => ({
    changes: files.map((file) => ({ fileId: file.id, file })),
    newStartPageToken: 'next',
  });
  return { client, requests, reads, pages, file, delta, records, payloads };
}
module.exports = { driveFixture };

// No network. Exercise Home's loopback callback and the request boundaries
// of the desktop-only transport with generated identities and grants.
function driveLogin() {
  const assert = require('node:assert/strict');
  const { Readable } = require('node:stream');
  const fixture = driveFixture(),
    urls = [],
    calls = [];
  const scope = 'https://www.googleapis.com/auth/drive.readonly';
  const clientId = '1234-synthetic.apps.googleusercontent.com';
  const state = {
    now: 0,
    owner: 'owner',
    count: 0,
    renewals: 0,
    scope,
    refreshScope: scope,
    rate: 0,
  };
  const response = (parts, statusCode = 200, headers = {}) =>
    Object.assign(Readable.from(parts), { statusCode, headers });
  const json = (value, status, headers) =>
    response([Buffer.from(JSON.stringify(value))], status, headers);
  const config = {
    clientId,
    clientSecret: 'test-desktop-secret',
    open(raw) {
      urls.push(new URL(raw));
    },
    now: () => state.now,
    async request(raw, { method, headers, body, signal }) {
      assert.equal(signal.aborted, false);
      const url = new URL(raw);
      calls.push([method, url.pathname]);
      if (raw === 'https://oauth2.googleapis.com/token') {
        assert.equal(method, 'POST');
        assert.equal(headers.Authorization, undefined);
        const params = new URLSearchParams(body);
        assert.equal(params.get('client_id'), clientId);
        assert.equal(params.get('client_secret'), config.clientSecret);
        const first = params.get('grant_type') === 'authorization_code';
        if (first) {
          const pending = urls.at(-1).searchParams;
          assert.equal(params.get('code'), 'test-drive-code');
          assert.equal(params.get('redirect_uri'), pending.get('redirect_uri'));
          assert.equal(
            createHash('sha256')
              .update(params.get('code_verifier'))
              .digest('base64url'),
            pending.get('code_challenge'),
          );
        } else {
          assert.equal(params.get('grant_type'), 'refresh_token');
          assert.equal(params.get('refresh_token'), 'test-drive-refresh');
          state.renewals++;
        }
        return json(
          {
            token_type: 'Bearer',
            access_token: 'test-drive-grant-' + ++state.count,
            expires_in: 3600,
            ...(first
              ? { scope: state.scope, refresh_token: 'test-drive-refresh' }
              : { scope: state.refreshScope }),
          },
          state.tokenStatus ?? 200,
        );
      }
      assert.equal(method, 'GET');
      assert.equal(url.origin, 'https://www.googleapis.com');
      assert.equal(
        headers.Authorization,
        'Bearer test-drive-grant-' + state.count,
      );
      const path = url.pathname.slice('/drive/v3'.length);
      if (path === '/about')
        return json({ user: { permissionId: state.owner } });
      if (path === '/files' && state.rate)
        return json({}, 429, { 'retry-after': String(state.rate) });
      const query = Object.fromEntries(url.searchParams.entries());
      if (query.alt || query.mimeType) {
        const result = await fixture.client.read(path, query);
        return response(result.body, 200, {
          'content-type': result.mimeType,
          'content-length': String(result.size),
        });
      }
      return json(await fixture.client.json(path, query));
    },
  };
  const callback = () => {
    const p = urls.at(-1).searchParams;
    const url = new URL(p.get('redirect_uri'));
    url.searchParams.set('state', p.get('state'));
    url.searchParams.set('code', 'test-drive-code');
    return url;
  };
  return { ...fixture, config, callback, calls, urls, state, scope };
}
module.exports.driveLogin = driveLogin;
