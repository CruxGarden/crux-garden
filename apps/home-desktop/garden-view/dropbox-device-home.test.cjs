// The real Home runtime, a disposable profile and a simulated Dropbox account.
const test = require('node:test');
const assert = require('node:assert/strict');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const fs = require('node:fs');
const { Readable } = require('node:stream');
const { setImmediate: tick } = require('node:timers/promises');
const {
  signInFixture,
} = require('../../../tools/home-runtime/dropbox-fixture.cjs');
const runtime = process.env.HOME_RUNTIME;
const { startHome } = require(join(runtime, 'home.cjs'));

test('device Dropbox sign-in stays on Qt, verifies one import and forgets the grant on restart', async (t) => {
  const { config, file, page, reads, requests } = signInFixture();
  const provider = config.request;
  const dir = fs.mkdtempSync(join(tmpdir(), 'home-dbx-tv-'));
  let home;
  const secret =
    /test-auth-code|test-auth-token|code_challenge|code_verifier|authorizationUrl|oauth2/;
  async function start() {
    return startHome(runtime, dir, {
      access: () => 'off',
      dropboxSignIn: {
        device: true,
        clientId: config.clientId,
        request(url, options) {
          if (!url.endsWith('/oauth2/token')) return provider(url, options);
          const params = new URLSearchParams(options.body);
          assert.equal(params.get('code'), 'test-auth-code');
          assert.equal(params.has('redirect_uri'), false);
          return {
            status: 200,
            body: Readable.toWeb(
              Readable.from([
                Buffer.from(
                  JSON.stringify({
                    account_id: 'dbid:synthetic',
                    token_type: 'bearer',
                    access_token: 'test-auth-token',
                    expires_in: 14400,
                    scope:
                      'account_info.read files.metadata.read files.content.read',
                  }),
                ),
              ]),
            ),
          };
        },
      },
    });
  }
  t.after(async () => {
    await home?.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  home = await start();
  const command = async (op, value = null, browser = false, signal) => {
    const state = await home.request({ op: 'read' });
    const reply = await home.request(
      {
        op,
        value,
        browser,
        id: state.rows[0].id,
        revision: state.revision,
        windowed: true,
      },
      signal,
    );
    assert.doesNotMatch(JSON.stringify(reply), secret);
    return reply;
  };
  const begin = await command('connectDropbox');
  assert.equal(begin.dropboxDevice, true);
  const { attempt, qr } = begin.dropboxPrompt;
  assert.ok(
    qr.length >= 21 &&
      qr.every((row) => row.length === qr.length && /^[01]+$/.test(row)),
  );
  assert.deepEqual((await command('read')).dropboxPrompt, begin.dropboxPrompt);
  const url = new URL(home.url);
  const http = (op) =>
    new Promise((resolve, reject) => {
      const request = require('node:http').request(
        url.origin + '/api/files',
        {
          method: op ? 'POST' : 'GET',
          headers: {
            Authorization: 'Bearer ' + url.hash.slice(1),
            'Content-Type': 'application/json',
          },
        },
        (response) => {
          let body = '';
          response.setEncoding('utf8');
          response.on('data', (part) => {
            body += part;
          });
          response.on('end', () =>
            resolve({ status: response.statusCode, body }),
          );
          response.on('error', reject);
        },
      );
      request.on('error', reject);
      request.end(op ? JSON.stringify({ op }) : undefined);
    });
  assert.ok((await http('submitDropbox')).status >= 400);
  const browser = await http();
  assert.equal(browser.status, 200);
  assert.doesNotMatch(browser.body, /dropbox|attempt|authorizationUrl/i);
  const value = { attempt, code: 'test-auth-code' };
  assert.ok((await command('submitDropbox', value, true)).error);
  assert.ok(
    (await command('submitDropbox', { ...value, attempt: 'invalid' })).error,
  );
  assert.deepEqual(requests, []);
  const sent = await command('submitDropbox', value);
  assert.ifError(sent.error);
  assert.equal(sent.dropboxPrompt, undefined);
  for (let n = 0; n < 30 && !(await command('read')).dropboxConnected; n++)
    await tick();
  assert.equal((await command('read')).dropboxConnected, true);
  assert.ok((await command('submitDropbox', value)).error);
  assert.ok(
    (await command('cloudCheck', { provider: 'dropbox', enabled: true })).error,
  );
  page('signed-page', [file('a', 'Water.txt', 'drop')]);
  const result = await command('inspect', { folder: 'dropbox' });
  assert.ifError(result.error);
  assert.deepEqual(reads, []);
  const pause = new AbortController();
  pause.abort();
  const paused = await command(
    'migrate',
    {
      approve: result.migration.cloud.review,
      downloadBytes: result.migration.bytes,
    },
    false,
    pause.signal,
  );
  assert.equal(paused.migration.started, true);
  assert.deepEqual(reads, []);
  await home.close();
  home = await start();
  assert.ok((await command('migrate')).error);
  const again = await command('connectDropbox');
  const next = again.dropboxPrompt.attempt;
  assert.notEqual(next, attempt);
  assert.ok((await command('submitDropbox', value)).error);
  assert.ifError(
    (await command('submitDropbox', { ...value, attempt: next })).error,
  );
  for (let n = 0; n < 30 && !(await command('read')).dropboxConnected; n++)
    await tick();
  const saved = await command('migrate');
  assert.ifError(saved.error);
  assert.deepEqual(reads, ['id:a']);
  await home.close();
  home = await start();
  const restored = await command('read');
  assert.equal(restored.dropboxState, 'available');
  assert.ok(restored.rows.some((row) => row.title === 'Water.txt'));
  for (const name of fs
    .readdirSync(dir)
    .filter((name) => name.startsWith('files.db')))
    assert.doesNotMatch(
      fs.readFileSync(join(dir, name)).toString('latin1'),
      secret,
    );
});
