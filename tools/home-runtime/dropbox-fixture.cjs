const assert = require('node:assert/strict');
// Frozen Dropbox-shaped replies. No transport or account data comes from a
// renderer. The fixture has no upload, update or delete capability.
function dropboxFixture() {
  const sha = (data) =>
    require('node:crypto').createHash('sha256').update(data).digest();
  const content = new Map(),
    reads = [],
    cursors = [];
  function file(id, title, body, rev = 'abcdef12345') {
    const bytes = Buffer.from(body);
    const blocks = [];
    for (let start = 0; start < bytes.length; start += 4194304)
      blocks.push(sha(bytes.subarray(start, start + 4194304)));
    const item = {
      '.tag': 'file',
      id: 'id:' + id,
      path_display: '/' + title,
      name: title.split('/').at(-1),
      size: bytes.length,
      content_hash: sha(Buffer.concat(blocks)).toString('hex'),
      rev,
    };
    content.set(item.id, { bytes, item });
    return item;
  }
  const client = {
    identity: 'dropbox:dbid:synthetic:home:100',
    account: async () => ({
      account_id: 'dbid:synthetic',
      root_info: { home_namespace_id: '100' },
    }),
    async list(query) {
      cursors.push(query.cursor ?? null);
      return client.page;
    },
    async metadata(id) {
      return content.get(id).item;
    },
    async read({ path, rev }) {
      reads.push(path);
      const { bytes, item } = content.get(path);
      assert.equal(rev, item.rev);
      return {
        metadata: item,
        body: (async function* () {
          for (let i = 0; i < bytes.length; i += 131071)
            yield bytes.subarray(i, i + 131071);
        })(),
      };
    },
  };
  function page(cursor, entries, has_more = false) {
    client.page = { cursor, entries, has_more };
  }
  return { file, client, reads, cursors, page };
}
module.exports = { dropboxFixture };

// Only the loopback callback uses a socket. No browser or provider account.
function signInFixture() {
  const { createHash } = require('node:crypto');
  const fixture = dropboxFixture();
  const { Readable } = require('node:stream');
  // Match the owner transport even under Node --jitless, where constructing
  // a global Response starts the unavailable WebAssembly parser.
  const response = (parts, headers = {}) => ({
    status: 200,
    headers: { get: (name) => headers[name] ?? null, raw: headers },
    body: Readable.toWeb(Readable.from(parts)),
  });
  const json = (value) => response([Buffer.from(JSON.stringify(value))]);
  const urls = [],
    requests = [];
  const clientId = 'synthetic-public-key';
  const config = {
    clientId,
    port: 0,
    open(url) {
      urls.push(new URL(url));
    },
    async request(url, options) {
      const { headers, body, signal } = options;
      assert.equal(options.redirect, 'error');
      assert.equal(options.method, 'POST');
      assert.equal(options.credentials, 'omit');
      assert.equal(signal.aborted, false);
      requests.push(url);
      if (url === 'https://api.dropboxapi.com/oauth2/token') {
        assert.equal(headers.Authorization, undefined);
        const args = new URLSearchParams(body);
        const params = urls.at(-1).searchParams;
        assert.equal(args.get('client_id'), clientId);
        assert.equal(args.get('grant_type'), 'authorization_code');
        assert.equal(args.get('code'), 'test-auth-code');
        assert.equal(args.get('redirect_uri'), params.get('redirect_uri'));
        assert.equal(args.has('client_secret'), false);
        assert.equal(
          createHash('sha256')
            .update(args.get('code_verifier'))
            .digest('base64url'),
          params.get('code_challenge'),
        );
        return json({
          access_token: 'test-auth-token',
          refresh_token: 'test-renewal-token',
          expires_in: 14400,
          scope: params.get('scope'),
        });
      }
      assert.equal(headers.Authorization, 'Bearer test-auth-token');
      assert.equal(headers['Dropbox-API-Path-Root'], '{".tag":"home"}');
      if (url === 'https://content.dropboxapi.com/2/files/download') {
        const { metadata, body: parts } = await fixture.client.read(
          JSON.parse(headers['Dropbox-API-Arg']),
        );
        return response(parts, {
          'dropbox-api-result': JSON.stringify(metadata),
        });
      }
      switch (url) {
        case 'https://api.dropboxapi.com/2/users/get_current_account':
          return json(await fixture.client.account());
        case 'https://api.dropboxapi.com/2/files/list_folder':
        case 'https://api.dropboxapi.com/2/files/list_folder/continue':
          return json(await fixture.client.list(JSON.parse(body)));
        case 'https://api.dropboxapi.com/2/files/get_metadata':
          return json(await fixture.client.metadata(JSON.parse(body).path));
        default:
          throw Error('Unrecognized route.');
      }
    },
  };
  function callback() {
    const params = urls.at(-1).searchParams;
    const result = new URL(params.get('redirect_uri'));
    assert.equal(result.origin, 'http://127.0.0.1:' + result.port);
    assert.equal(result.pathname, '/callback/dropbox');
    result.searchParams.set('state', params.get('state'));
    result.searchParams.set('code', 'test-auth-code');
    return result;
  }
  return { ...fixture, config, urls, requests, callback };
}
module.exports.signInFixture = signInFixture;

// Run only in a dedicated offline child. Replace the socket boundary so
// the full packaged request path, including node:https response handling,
// can run without an external connection or a real provider credential.
function offlineProvider() {
  const { Readable } = require('node:stream');
  const { EventEmitter } = require('node:events');
  const fixture = signInFixture();
  const request = fixture.config.request;
  require('node:https').request = (url, options, callback) => {
    const outgoing = new EventEmitter();
    outgoing.end = (body) => {
      request(url, {
        ...options,
        redirect: 'error',
        credentials: 'omit',
        body,
      })
        .then((result) => {
          const inbound = Readable.fromWeb(result.body);
          inbound.headers = result.headers.raw;
          inbound.statusCode = result.status;
          callback(inbound);
        })
        .catch((error) => outgoing.emit('error', error));
    };
    return outgoing;
  };
  delete fixture.config.request;
  fixture.complete = () =>
    new Promise((resolve, reject) => {
      require('node:http')
        .get(fixture.callback(), (response) => {
          let message = '';
          response.on('data', (chunk) => (message += chunk));
          response.on('end', () => resolve(message));
        })
        .on('error', reject);
    });
  return fixture;
}
module.exports.offlineProvider = offlineProvider;
