const test = require('node:test');
const assert = require('node:assert/strict');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const fs = require('node:fs');
const { setImmediate: tick } = require('node:timers/promises');
const { fixture } = require('../../../tools/home-runtime/onedrive-fixture.cjs');
const runtime = process.env.HOME_RUNTIME;
const { startHome } = require(join(runtime, 'home.cjs'));
const privateTerms =
  /never-show-device-key|synthetic-access-grant|synthetic-private-ticket|files\.1drv\.com|@microsoft\.graph\.downloadUrl/;
async function setup(t, enabled = true) {
  const { state, config } = fixture();
  const dir = fs.mkdtempSync(join(tmpdir(), 'home-onedrive-'));
  let home;
  async function restart() {
    await home?.close();
    home = await startHome(runtime, dir, {
      oneDriveSignIn: enabled ? config : undefined,
      progress: (done, total) => state.onProgress?.(done, total),
      access: () => 'off',
    });
  }
  t.after(async () => {
    await home?.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  await restart();
  const send = async (op, value = null, signal, browser = false) => {
    const { rows, revision } = await home.request({ op: 'read' });
    const reply = await home.request(
      {
        op,
        id: op === 'preview' ? value.id : rows[0].id,
        revision,
        windowed: true,
        browser,
        contentOnly: op === 'preview',
        value,
      },
      signal,
    );
    assert.doesNotMatch(JSON.stringify(reply), privateTerms);
    return reply;
  };
  const connect = async () => {
    const response = await send('connectOneDrive');
    assert.ifError(response.error);
    for (let n = 0; n < 100; n++) {
      const result = await send('read');
      if (result.oneDriveConnected) return;
      assert.equal(result.oneDriveState, 'waiting');
      await new Promise((r) => setTimeout(r, 2));
    }
    assert.fail('Personal folder session did not start.');
  };
  const inspect = async () => {
    const response = await send('inspect', { folder: 'onedrive' });
    assert.ifError(response.error);
    assert.equal(response.migration.cloud.provider, 'OneDrive');
    return response.migration;
  };
  const approve = (job) => ({
    approve: job.cloud.review,
    downloadBytes: job.bytes,
    reviewNew: job.cloud.reviewNew,
    deferExports: job.cloud.blocked,
    keepLocal: true,
  });
  return {
    state,
    request: (msg) => home.request(msg),
    send,
    connect,
    inspect,
    approve,
    restart,
    dir,
    url: home.url,
  };
}

test('OneDrive stays disabled without a registration', async (t) => {
  const { send, state } = await setup(t, false);
  assert.equal((await send('read')).oneDriveState, undefined);
  assert.ok((await send('connectOneDrive')).error);
  assert.ok((await send('inspect', { folder: 'onedrive' })).error);
  assert.deepEqual(state.requests, []);
});

test('Device sign-in code stays on the native pipe and can be cancelled with AI Off', async (t) => {
  const { send, url, state } = await setup(t);
  const target = new URL(url);
  // Exercise HTTP under the same --jitless policy as packaged Home.
  const http = (op) =>
    new Promise((resolve, reject) => {
      const req = require('node:http').request(
        target.origin + '/api/files',
        {
          method: op ? 'POST' : 'GET',
          headers: {
            Authorization: 'Bearer ' + target.hash.slice(1),
            'Content-Type': 'application/json',
          },
        },
        (response) => {
          let body = '';
          response.setEncoding('utf8');
          response.on('data', (chunk) => (body += chunk));
          response.on('error', reject);
          response.on('end', () =>
            resolve({ status: response.statusCode, body }),
          );
        },
      );
      req.on('error', reject);
      req.end(op ? JSON.stringify({ op }) : undefined);
    });
  state.wait = (signal) =>
    new Promise((_, reject) =>
      signal.addEventListener('abort', () => reject(Error()), { once: true }),
    );
  for (const op of [
    'connectOneDrive',
    'disconnectOneDrive',
    'oneDriveExports',
    'oneDriveIssue',
  ])
    assert.ok((await http(op)).status >= 400);
  assert.ok((await send('connectOneDrive', { clientId: 'caller' })).error);
  assert.deepEqual(state.requests, []);
  await send('connectOneDrive');
  await tick();
  const page = await send('read');
  assert.equal(page.oneDriveState, 'waiting');
  assert.equal(page.oneDrivePrompt.userCode, 'TEST-1234');
  assert.doesNotMatch((await http()).body, /onedrive|TEST-1234|devicelogin/i);
  assert.ok((await send('connectOneDrive')).error);
  assert.equal((await send('disconnectOneDrive')).oneDriveState, 'available');
  assert.equal((await send('read')).oneDrivePrompt, undefined);
  assert.equal(state.requests.length, 1);
});

test('Review one personal folder, confirm bytes, import, reopen offline and recheck without duplicates', async (t) => {
  const { send, state, connect, inspect, approve, restart, dir } =
    await setup(t);
  await connect();
  state.more = true;
  const review = await inspect();
  assert.equal(review.count, 1);
  assert.equal(review.cloud.more, true);
  assert.equal(state.downloads, 0);
  assert.ok(
    (await send('migrate', { ...approve(review), downloadBytes: 0 })).error,
  );
  assert.equal(state.downloads, 0);
  assert.ifError((await send('migrate', approve(review))).error);
  assert.equal(state.downloads, 1);
  await restart();
  assert.equal((await send('read')).oneDriveState, 'available');
  const items = (await send('read')).rows;
  const file = items.find((row) => row.title === 'Fern.txt');
  assert.ok(file);
  assert.equal(
    items.some((row) => row.title === 'Nested'),
    false,
  );
  assert.equal(
    (await send('preview', { id: file.id })).text,
    state.bytes.toString(),
  );
  await connect();
  const second = await inspect();
  assert.equal(second.count, 0);
  assert.equal(second.cloud.more, false);
  assert.ifError((await send('migrate', approve(second))).error);
  const again = await inspect();
  assert.equal(again.count, 0);
  assert.equal(again.incoming.unchanged, 1);
  assert.ifError((await send('migrate', approve(again))).error);
  assert.equal(state.downloads, 1);
  assert.equal(
    (await send('read')).rows.filter((row) => row.title === 'Fern.txt').length,
    1,
  );
  assert.ok(!state.requests.some((url) => url.includes('/delta')));
  for (const name of fs
    .readdirSync(dir)
    .filter((n) => n.startsWith('files.db'))) {
    const text = fs.readFileSync(join(dir, name)).toString('latin1');
    assert.doesNotMatch(text, privateTerms);
    assert.doesNotMatch(text, /TEST-1234/);
  }
});

test('OneDrive requires Resume after a restart even when the old approval has a fresh shelf revision', async (t) => {
  const { send, state, connect, inspect, approve, restart } = await setup(t);
  await connect();
  const approval = approve(await inspect());
  const paused = await send('migrate', approval, AbortSignal.abort());
  assert.equal(paused.migration.started, true);
  assert.equal(state.downloads, 0);
  await restart();
  await connect();
  const replay = await send('migrate', approval);
  assert.match(replay.error, /Resume/);
  assert.equal(state.downloads, 0);
  assert.equal((await send('read')).migration.started, true);
  assert.ifError((await send('migrate')).error);
  assert.equal(state.downloads, 1);
});

test('OneDrive pause and restart require the original folder and reject changed bytes', async (t) => {
  const { send, state, connect, inspect, approve, restart } = await setup(t);
  await connect();
  const review = await inspect();
  const stopped = await send('migrate', approve(review), AbortSignal.abort());
  assert.equal(stopped.migration.started, true);
  assert.equal(state.downloads, 0);
  await restart();
  assert.ok((await send('migrate')).error);
  state.folder = 'other';
  await connect();
  assert.ok((await send('migrate')).error);
  assert.equal(state.downloads, 0);
  await send('disconnectOneDrive');
  state.folder = 'folder-1';
  state.corrupt = true;
  await connect();
  assert.ok((await send('migrate')).error);
  assert.equal(
    (await send('read')).rows.some((row) => row.title === 'Fern.txt'),
    false,
  );
  state.corrupt = false;
  assert.ifError((await send('migrate')).error);
  assert.equal(
    (await send('read')).rows.filter((row) => row.title === 'Fern.txt').length,
    1,
  );
});

test('OneDrive expiry during cached copy requires the same personal folder to finish offline-staged bytes', async (t) => {
  const { send, state, connect, inspect, approve, restart } = await setup(t);
  state.extra = Buffer.from('A second flower.');
  await connect();
  const review = await inspect();
  state.onProgress = (done, total) => {
    if (total && done === 2) state.offset += 3600001;
  };
  const paused = await send('migrate', approve(review));
  assert.match(paused.error, /Reconnect the original OneDrive account/);
  assert.equal(paused.oneDriveConnected, false);
  assert.equal(paused.migration.verified, 1);
  assert.deepEqual(paused.migration.names, []);
  assert.equal(paused.migration.cloud.review, undefined);
  assert.equal(state.downloads, 2);
  state.onProgress = undefined;
  await restart();
  state.folder = 'replacement';
  await connect();
  assert.ok((await send('migrate')).error);
  await send('disconnectOneDrive');
  state.folder = 'folder-1';
  await connect();
  const resumed = await send('migrate');
  assert.ifError(resumed.error);
  assert.equal(resumed.migration, null);
  await restart();
  const { rows } = await send('read');
  for (const [name, bytes] of [
    ['Fern.txt', state.bytes],
    ['Iris.txt', state.extra],
  ]) {
    const hits = rows.filter((row) => row.title === name);
    assert.equal(hits.length, 1);
    assert.equal(
      (await send('preview', { id: hits[0].id })).text,
      bytes.toString(),
    );
  }
  assert.equal(state.downloads, 2);
});

test('OneDrive deferrals require review and stay isolated from other account reports', async (t) => {
  const { send, state, connect, inspect, approve } = await setup(t);
  state.defer = true;
  await connect();
  const job = await inspect();
  assert.equal(job.cloud.blocked, 1);
  const issue = { index: 0, review: job.cloud.review };
  assert.ok((await send('dropboxIssue', issue)).error);
  assert.equal(
    (await send('oneDriveIssue', issue)).issue.path,
    'Missing digest.txt',
  );
  assert.ok(
    (await send('migrate', { ...approve(job), deferExports: 0 })).error,
  );
  assert.equal(state.downloads, 0);
  assert.ifError((await send('migrate', approve(job))).error);
  assert.equal((await send('oneDriveExports', { index: 0 })).total, 1);
  await send('disconnectOneDrive');
  assert.ok((await send('oneDriveExports', { index: 0 })).error);
  state.user = 'other-user';
  await connect();
  assert.equal((await send('oneDriveExports', { index: 0 })).total, 0);
});

test('After a restart only the new original downloads, and an expired grant cannot copy it', async (t) => {
  const { send, state, connect, inspect, approve, restart } = await setup(t);
  await connect();
  const first = await inspect();
  assert.ifError((await send('migrate', approve(first))).error);
  await restart();
  state.extra = Buffer.from('A second flower.');
  await connect();
  const next = await inspect();
  assert.equal(next.incoming.unchanged, 1);
  assert.equal(next.count, 1);
  assert.equal(next.bytes, state.extra.length);
  state.offset += 3600001;
  assert.equal((await send('read')).oneDriveConnected, false);
  assert.ok((await send('migrate', approve(next))).error);
  assert.equal(state.downloads, 1);
  await connect();
  assert.ok((await send('migrate', approve(first))).error);
  assert.equal(state.downloads, 1);
  assert.ifError((await send('migrate', approve(next))).error);
  const iris = (await send('read')).rows.filter(
    (row) => row.title === 'Iris.txt',
  );
  assert.equal(iris.length, 1);
  assert.equal(
    (await send('preview', { id: iris[0].id })).text,
    state.extra.toString(),
  );
  const again = await inspect();
  assert.equal(again.count, 0);
  assert.equal(again.incoming.unchanged, 2);
  assert.ifError((await send('migrate', approve(again))).error);
  assert.equal(state.downloads, 2);
});

function withheld(reply) {
  assert.deepEqual(reply.migration.names, []);
  assert.equal(reply.migration.cloud.issue, undefined);
  assert.equal(reply.migration.cloud.review, undefined);
  assert.doesNotMatch(JSON.stringify(reply), /Fern\.txt|Missing digest\.txt/);
}

for (const queued of [false, true]) {
  test('OneDrive expires while preparing ' + (queued ? 'a queued read' : 'the shelf'), async (t) => {
    const { state, connect, request, send } = await setup(t);
    state.defer = true;
    await connect();
    const { rows, revision } = await request({ op: 'read' });
    const root = { id: rows[0].id, revision, windowed: true };
    let expired = false, read;
    function expire() {
      if (expired) return;
      expired = true;
      state.offset += 3600001;
    }
    const reply = await request({
      ...root,
      op: 'inspect',
      value: { folder: 'onedrive' },
      // The shelf is resolved after the review snapshot. A read joining
      // the import now runs as the owner drains its queue before delivery.
      shelf: {
        get query() {
          if (!queued) expire();
          else read ??= request({
            ...root,
            op: 'read',
            get shelfCount() {
              expire();
              return 1;
            },
          });
          return '';
        },
      },
    });
    await read;
    assert.ok(expired);
    withheld(reply);
    assert.equal(reply.oneDriveConnected, false);
    assert.equal(reply.oneDriveState, 'failed');
    assert.deepEqual(reply.sourceReviews, []);
    assert.equal(state.downloads, 0);
    withheld(await send('read'));
  });
}

test('a staged review stays private after expiry or account change until the same folder is verified', async (t) => {
  const { send, state, connect, inspect, approve } = await setup(t);
  state.defer = true;
  await connect();
  const job = await inspect();
  const issue = { index: 0, review: job.cloud.review };
  assert.equal(job.cloud.issue.path, 'Missing digest.txt');
  assert.deepEqual(job.names, ['Fern.txt']);
  const requests = state.requests.length;
  withheld(await send('read', null, undefined, true));
  assert.ok((await send('oneDriveIssue', issue, undefined, true)).error);
  assert.equal(state.requests.length, requests);

  state.offset += 3600001;
  withheld(await send('read'));
  state.offset = 0;
  withheld(await send('read'));
  assert.ok((await send('oneDriveIssue', issue)).error);
  assert.equal(state.requests.length, requests);

  state.user = 'different-user';
  await connect();
  withheld(await send('read'));
  assert.ok((await send('oneDriveIssue', issue)).error);
  const wrong = await send('migrate', approve(job));
  assert.ok(wrong.error);
  withheld(wrong);
  withheld(await send('disconnectOneDrive'));
  state.user = 'test-user';
  state.folder = 'replacement';
  await connect();
  withheld(await send('read'));
  assert.ok((await send('oneDriveIssue', issue)).error);
  assert.equal(state.downloads, 0);

  await send('disconnectOneDrive');
  state.folder = 'folder-1';
  await connect();
  const restored = await send('read');
  assert.deepEqual(restored.migration.names, job.names);
  assert.equal(restored.migration.cloud.review, issue.review);
  assert.equal(
    (await send('oneDriveIssue', issue)).issue.path,
    'Missing digest.txt',
  );
  assert.equal(state.downloads, 0);
  assert.ifError((await send('migrate', approve(job))).error);
  assert.equal(state.downloads, 1);
});

test('a changed folder or explicit disconnect blocks the next private issue and keeps Cancel available', async (t) => {
  const { send, state, connect, inspect } = await setup(t);
  state.defer = true;
  await connect();
  const job = await inspect();
  const issue = { index: 0, review: job.cloud.review };
  state.folder = 'replacement';
  assert.ok((await send('oneDriveIssue', issue)).error);
  withheld(await send('read'));
  withheld(await send('disconnectOneDrive'));
  assert.ok((await send('oneDriveIssue', issue)).error);
  assert.equal((await send('cancel')).migration, null);
  assert.equal(state.downloads, 0);
});
