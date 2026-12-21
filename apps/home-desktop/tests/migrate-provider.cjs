// Preloaded only by the isolated TV check. Never forward a request to a server.
const { EventEmitter } = require('node:events');
const { Readable } = require('node:stream');
const { fixture } = require('../../../tools/home-runtime/onedrive-fixture.cjs');
const {
  signInFixture,
} = require('../../../tools/home-runtime/dropbox-fixture.cjs');
const { config, state } = fixture();
const dropbox = signInFixture();
if (
  process.argv[3] !== 'off' ||
  process.argv[4] !== 'home' ||
  process.argv[5] !== 'device:' + dropbox.config.clientId ||
  process.argv[6] !== '' ||
  process.argv[7] !== config.clientId ||
  process.argv.length !== 8
)
  throw Error('Expected an isolated test device with AI off');

const json = (value, statusCode = 200) =>
  Object.assign(Readable.from([Buffer.from(JSON.stringify(value))]), {
    headers: {},
    statusCode,
  });
// Return an otherwise successful reply only after the owner has revoked
// the attempt. This exercises failures that a fast in-memory reply misses.
const afterCancel = (signal) =>
  signal.aborted
    ? undefined
    : new Promise((done) =>
        signal.addEventListener('abort', done, { once: true }),
      );

async function dropboxRequest(url, options) {
  if (url === 'https://api.dropboxapi.com/oauth2/token') {
    const params = new URLSearchParams(options.body);
    if (params.has('redirect_uri')) throw Error('Unexpected redirect');
    if (params.get('code') === 'late-code') await afterCancel(options.signal);
    else if (params.get('code') !== 'test-auth-code') return json({}, 400);
    return json({
      account_id: 'dbid:synthetic',
      token_type: 'bearer',
      access_token: 'test-auth-token',
      expires_in: 14400,
      scope: 'account_info.read files.metadata.read files.content.read',
    });
  }
  const result = await dropbox.config.request(url, {
    ...options,
    redirect: 'error',
    credentials: 'omit',
  });
  return Object.assign(Readable.fromWeb(result.body), {
    statusCode: result.status,
    headers: result.headers.raw,
  });
}

let attempt = 0;
require('node:https').request = (url, options, resolve) => {
  const req = new EventEmitter();
  req.end = async (body) => {
    try {
      if (url.startsWith('https://api.dropboxapi.com/'))
        return resolve(await dropboxRequest(url, { ...options, body }));
      if (url.endsWith('/devicecode')) {
        ++attempt;
        state.user = attempt === 5 ? 'another-user' : 'test-user';
      }
      if (url.endsWith('/token') && attempt === 2)
        return resolve(json({ error: 'expired_token' }, 400));
      if (
        attempt === 4 &&
        url.startsWith('https://graph.microsoft.com/v1.0/me/drives?')
      )
        await afterCancel(options.signal);
      resolve(await config.request(url, { ...options, body }));
    } catch {
      req.emit('error', Error('Unexpected fixture request'));
    }
  };
  return req;
};
