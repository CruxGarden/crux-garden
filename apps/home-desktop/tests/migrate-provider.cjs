// Preloaded only by the isolated TV check. Never forward a request to a server.
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');
const { fixture } = require('../../../tools/home-runtime/onedrive-fixture.cjs');
const {
  signInFixture,
} = require('../../../tools/home-runtime/dropbox-fixture.cjs');
const { config, state } = fixture();
const dropbox = signInFixture();
const brookBytes = Buffer.from('Light on the water.');
const brook = dropbox.file('brook', 'Brook.txt', brookBytes);
dropbox.page('fixture-page', [brook]);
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
    const code = params.get('code');
    const other = code === 'other-account-code';
    if (code === 'late-code') await afterCancel(options.signal);
    else if (!other && code !== 'test-auth-code') return json({}, 400);
    return json({
      account_id: other ? 'dbid:other' : 'dbid:synthetic',
      token_type: 'bearer',
      access_token: other ? 'other-account-token' : 'test-auth-token',
      expires_in: 14400,
      scope: 'account_info.read files.metadata.read files.content.read',
    });
  }
  // This grant is valid, but owns a different personal Dropbox.
  if (options.headers.Authorization === 'Bearer other-account-token') {
    if (!url.endsWith('/users/get_current_account')) return json({}, 403);
    return json({
      account_id: 'dbid:other',
      root_info: { home_namespace_id: '200' },
    });
  }
  // Replay the unchanged entry under a new cursor, as a delta can.
  if (url.endsWith('/list_folder/continue')) {
    if (fs.existsSync(proof('batch'))) {
      // Replay this page after Stop. A new owner has no in-memory cursor
      // or download cache to tell it which originals are already safe.
      const samples = Array.from({ length: 40 }, (_, n) =>
        dropbox.file('sample' + n, 'Sample-' + n + '.txt', 'Leaf ' + n),
      );
      dropbox.page(
        fs.existsSync(proof('awake')) ? 'fixture-rescan' : 'fixture-batch',
        samples,
      );
    } else dropbox.page('fixture-replay', [brook]);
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

// Only counts leave this fixture. The disposable profile survives an
// owner restart. Any provider access after disconnect fails the check.
const proof = (provider) => path.join(process.argv[2], 'fixture-' + provider);
// Simulate a device waking from sleep at the last checkpoint. Only the
// disposable owner clock jumps. Its real expiry timer hasn't fired yet.
const clock = Date.now;
let elapsed = 0;
Date.now = () => clock() + elapsed;
const write = process.stdout.write;
process.stdout.write = function (line, ...args) {
  if (
    typeof line === 'string' &&
    line.startsWith('{"done":') &&
    fs.existsSync(proof('sleep'))
  ) {
    const { done, total } = JSON.parse(line);
    if (done === total) {
      fs.renameSync(proof('sleep'), proof('awake'));
      elapsed = 5 * 60 * 60 * 1000;
    }
  }
  return write.call(this, line, ...args);
};
const offline = path.join(process.argv[2], 'fixture-offline');
if (fs.existsSync(offline)) fs.appendFileSync(offline, 'R');
// Interrupt each provider once. On OneDrive recovery the first login
// also returns a different account, then the original on explicit retry.
const recovering = fs.existsSync(proof('onedrive'));
const retryDropbox = fs.existsSync(proof('dropbox'));
function stall(reply, bytes) {
  const partial = new Readable({ read() {} });
  partial.push(bytes.subarray(0, 8));
  return Object.assign(partial, {
    headers: reply.headers,
    statusCode: reply.statusCode,
  });
}
let attempt = 0;
require('node:https').request = (url, options, resolve) => {
  if (fs.existsSync(offline)) {
    fs.appendFileSync(offline, '!');
    throw Error('Provider requested while offline');
  }
  const content = url.startsWith('https://test.files.1drv.com/');
  const dropboxContent =
    url === 'https://content.dropboxapi.com/2/files/download';
  if (content) fs.appendFileSync(proof('onedrive'), '1');
  if (dropboxContent)
    fs.appendFileSync(
      fs.existsSync(proof('batch')) ? proof('batch') : proof('dropbox'),
      '1',
    );
  const req = new EventEmitter();
  req.end = async (body) => {
    try {
      if (url.startsWith('https://api.dropboxapi.com/') || dropboxContent) {
        const reply = await dropboxRequest(url, { ...options, body });
        if (dropboxContent && !retryDropbox)
          return resolve(stall(reply, brookBytes));
        return resolve(reply);
      }
      if (url.endsWith('/devicecode')) {
        ++attempt;
        state.user =
          attempt === (recovering ? 1 : 5) ? 'another-user' : 'test-user';
      }
      if (!recovering && url.endsWith('/token') && attempt === 2)
        return resolve(json({ error: 'expired_token' }, 400));
      if (
        attempt === 4 &&
        url.startsWith('https://graph.microsoft.com/v1.0/me/drives?')
      )
        await afterCancel(options.signal);
      const reply = await config.request(url, { ...options, body });
      if (content && !recovering) return resolve(stall(reply, state.bytes));
      resolve(reply);
    } catch {
      req.emit('error', Error('Unexpected fixture request'));
    }
  };
  return req;
};
