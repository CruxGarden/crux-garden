// Exercise the bundled owner with real imports, receipts, tag writes and
// restarts. Only inference and the optional personal drive are simulated.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { pathToFileURL } = require('node:url');
const { fixture } = require('../../../tools/home-runtime/onedrive-fixture.cjs');
const runtime = process.env.HOME_RUNTIME;
const { startHome } = require(join(runtime, 'home.cjs'));

const manual = 'private-manual-label';
const contents = 'Private bytes for the original.';
const model = 'small:1b';
const provider = 'ollama';

async function session(t, oneDriveSignIn) {
  const base = fs.mkdtempSync(join(tmpdir(), 'home-organize-'));
  const dir = join(base, 'home');
  const source = join(base, 'private-source');
  fs.mkdirSync(dir);
  fs.mkdirSync(source);
  let home,
    access = 'drafts';
  const streamChat = t.mock.fn(async () => '["botany"]');
  const localInference = { discoverModels: async () => [model], streamChat };
  const chat = (packet) => home.chat(packet);
  const read = () => home.request({ op: 'read', windowed: true });
  async function restart() {
    await home?.close();
    home = await startHome(runtime, dir, {
      access: () => access,
      localInference,
      oneDriveSignIn,
    });
  }
  t.after(async () => {
    await home?.close();
    fs.rmSync(base, { recursive: true, force: true });
  });
  await restart();

  async function choose() {
    assert.deepEqual((await chat({ op: 'models', provider })).models, [model]);
    assert.equal(
      (await chat({ op: 'connect', provider, model })).connected,
      true,
    );
  }
  async function request(op, value, item) {
    const { rows, revision } = await read();
    const response = await home.request({
      op,
      value,
      revision,
      windowed: true,
      id: item?.id ?? rows[0].id,
      contentOnly: op === 'preview',
    });
    assert.ifError(response.error);
    return response;
  }
  async function importFiles(names = ['Fern.txt'], folder = false) {
    const urls = names.map((name) => {
      const file = join(source, name);
      fs.writeFileSync(file, contents);
      return pathToFileURL(file).href;
    });
    const review = await request('inspect', {
      urls: folder ? [pathToFileURL(source).href] : urls,
      folder,
    });
    assert.equal(review.migration.count, names.length);
    const result = await request('migrate');
    assert.equal(result.migration, null);
    return result.rows.filter((row) => names.includes(row.title));
  }
  const history = () => request('transferHistory', { index: 0 });
  const tags = async (file) =>
    (await read()).rows.find((row) => row.id === file.id).tags ?? [];
  const sync = (file, labels) => request('syncTags', { labels }, file);
  const organize = (receipt, action, extra = {}) =>
    chat({
      op: 'organizeImport',
      index: 0,
      stamp: receipt.stamp,
      action,
      confirm: true,
      ...extra,
    });
  async function accept(receipt, action, extra) {
    // Entering the review authorizes local inspection only. Confirm the
    // exact displayed filename before the owner can invoke the model.
    const status =
      action === 'preview' ? await accept(receipt, 'status') : null;
    const reply = await organize(
      receipt,
      action,
      status ? { token: status.nextToken, ...extra } : extra,
    );
    assert.ifError(reply.error);
    const result = reply.organization;
    assert.ok(result);
    if (status) {
      assert.equal(result.title, status.nextTitle);
    } else {
      for (const field of ['title', 'token', 'labels'])
        assert.ok(!(field in result));
      assert.equal(Boolean(result.nextToken), result.remaining > 0);
      assert.equal(Boolean(result.nextTitle), result.remaining > 0);
      assert.equal(Boolean(result.undoToken), result.canUndo);
    }
    return result;
  }
  async function reject(receipt, action, extra) {
    const reply = await organize(receipt, action, extra);
    assert.ok(reply.error);
    assert.equal(reply.organization, undefined);
  }
  async function search(label) {
    const { result } = await home.navigate({
      v: 1,
      id: 42,
      op: 'map',
      windowed: true,
      query: '#' + label + ' type:txt',
    });
    return result.hits.items.map((row) => row.id);
  }
  return {
    read,
    request,
    restart,
    choose,
    importFiles,
    history,
    tags,
    sync,
    search,
    accept,
    reject,
    streamChat,
    setAccess: (value) => {
      access = value;
    },
  };
}

function counts(result, remaining, applied, canUndo) {
  assert.deepEqual(
    [result.remaining, result.applied, result.canUndo],
    [remaining, applied, canUndo],
  );
}

test('verified filenames alone reach Gyro, and applying, skipping and undoing survive restart', async (t) => {
  const s = await session(t);
  const files = await s.importFiles(['Fern.txt', 'Pond.txt']);
  for (const file of files) await s.sync(file, [manual]);
  const receipt = await s.history();
  assert.equal(receipt.receipt.verified, 2);
  assert.equal(receipt.organizable, true);
  assert.doesNotMatch(JSON.stringify(receipt), /Fern|Pond|private-/);
  await s.choose();
  counts(await s.accept(receipt, 'status'), 2, 0, false);
  assert.equal(s.streamChat.mock.callCount(), 0);

  // The model may independently return a tag that is already assigned.
  s.streamChat.mock.mockImplementationOnce(async () =>
    JSON.stringify([manual, 'botany']),
  );
  const first = await s.accept(receipt, 'preview');
  const file = files.find((f) => f.title === first.title);
  assert.ok(file);
  assert.ok(first.token);
  assert.deepEqual(first.labels, ['botany']);
  const [{ messages }] = s.streamChat.mock.calls[0].arguments;
  assert.equal(messages.length, 2);
  assert.deepEqual(JSON.parse(messages[1].content), {
    filename: file.title,
    tags: [],
  });
  assert.doesNotMatch(
    JSON.stringify(messages),
    /Private bytes|private-manual-label|private-source|home-organize-/,
  );
  assert.deepEqual(await s.tags(file), [manual]);
  counts(await s.accept(receipt, 'apply', { token: first.token }), 1, 1, true);
  await s.reject(receipt, 'apply', { token: first.token });
  assert.deepEqual((await s.tags(file)).sort(), ['botany', manual]);
  assert.deepEqual(await s.search('botany'), [file.id]);

  await s.restart();
  await s.choose();
  assert.equal((await s.history()).stamp, receipt.stamp);
  counts(await s.accept(receipt, 'status'), 1, 1, true);
  const second = await s.accept(receipt, 'preview');
  const skipped = files.find((f) => f.title === second.title);
  assert.ok(skipped && skipped.id !== file.id);
  counts(await s.accept(receipt, 'skip', { token: second.token }), 0, 1, true);
  assert.deepEqual(await s.tags(skipped), [manual]);

  await s.restart();
  await s.choose();
  const status = await s.accept(receipt, 'status');
  counts(status, 0, 1, true);
  counts(
    await s.accept(receipt, 'undo', { token: status.undoToken }),
    0,
    0,
    false,
  );
  await s.restart();
  await s.choose();
  counts(await s.accept(receipt, 'status'), 0, 0, false);
  assert.deepEqual(await s.tags(file), [manual]);
  assert.deepEqual(await s.search('botany'), []);
  assert.equal(s.streamChat.mock.callCount(), 2);
  assert.deepEqual((await s.history()).receipt, receipt.receipt);
});

test('only a current confirmed offer can authorize a tag change', async (t) => {
  const s = await session(t);
  const [file] = await s.importFiles();
  const receipt = await s.history();
  await s.reject(receipt, 'preview');
  await s.choose();
  const status = await s.accept(receipt, 'status');
  await s.reject(receipt, 'preview', {
    stamp: 'wrong',
    token: status.nextToken,
  });
  await s.accept(receipt, 'status');
  await s.reject(receipt, 'preview');
  const another = await s.accept(receipt, 'status');
  await s.reject(receipt, 'preview', { token: another.nextToken + '!' });
  const current = await s.accept(receipt, 'status');
  await s.reject(receipt, 'preview', {
    confirm: false,
    token: current.nextToken,
  });
  assert.equal(s.streamChat.mock.callCount(), 0);
  const first = await s.accept(receipt, 'preview');
  await s.accept(receipt, 'status');
  await s.reject(receipt, 'apply', { token: first.token });
  const second = await s.accept(receipt, 'preview');
  await s.reject(receipt, 'skip', { token: second.token + '!' });
  const third = await s.accept(receipt, 'preview');
  await s.sync(file, [manual]);
  await s.reject(receipt, 'apply', { token: third.token });
  const fourth = await s.accept(receipt, 'preview');
  await s.restart();
  await s.choose();
  await s.reject(receipt, 'apply', { token: fourth.token });
  assert.deepEqual(await s.tags(file), [manual]);
  counts(await s.accept(receipt, 'status'), 1, 0, false);
});

test('AI Off and read-only Files prevent inference and revocation blocks a pending approval', async (t) => {
  const s = await session(t);
  s.setAccess('off');
  const [file] = await s.importFiles();
  const receipt = await s.history();
  assert.notEqual(receipt.organizable, true);
  await s.reject(receipt, 'status');
  s.setAccess('drafts');
  await s.choose();
  const { nextToken } = await s.accept(receipt, 'status');
  await s.request('gyroAccess', 'search');
  await s.reject(receipt, 'preview', { token: nextToken });
  await s.reject(receipt, 'status');
  assert.equal(s.streamChat.mock.callCount(), 0);
  await s.request('gyroAccess', 'drafts');
  const preview = await s.accept(receipt, 'preview');
  s.setAccess('off');
  await s.reject(receipt, 'apply', { token: preview.token });
  assert.deepEqual(await s.tags(file), []);
  assert.equal((await s.request('preview', null, file)).text, contents);
  assert.equal(s.streamChat.mock.callCount(), 1);
});

test('Trash hides both a file and the contents of a trashed folder from review', async (t) => {
  const s = await session(t);
  const [file, other] = await s.importFiles(['Fern.txt', 'Pond.txt'], true);
  const receipt = await s.history();
  await s.choose();
  const current = await s.accept(receipt, 'status');
  const removed = current.nextTitle === file.title ? file : other;
  const remaining = removed === file ? other : file;
  await s.request('trash', null, removed);
  await s.reject(receipt, 'preview', { token: current.nextToken });
  assert.equal(s.streamChat.mock.callCount(), 0);
  counts(await s.accept(receipt, 'status'), 1, 0, false);
  const preview = await s.accept(receipt, 'preview');
  assert.equal(preview.title, remaining.title);
  const folder = (await s.read()).rows[remaining.parent];
  await s.request('trash', null, folder);
  await s.reject(receipt, 'apply', { token: preview.token });
  counts(await s.accept(receipt, 'status'), 0, 0, false);
  assert.equal(s.streamChat.mock.callCount(), 1);
});

test('skip before inference never sends the filename and survives a restart', async (t) => {
  const s = await session(t);
  const [file] = await s.importFiles();
  const receipt = await s.history();
  await s.choose();
  const status = await s.accept(receipt, 'status');
  assert.equal(status.nextTitle, file.title);
  await s.reject(receipt, 'skip', { token: status.nextToken + '!' });
  const current = await s.accept(receipt, 'status');
  counts(
    await s.accept(receipt, 'skip', { token: current.nextToken }),
    0,
    0,
    false,
  );
  await s.restart();
  await s.choose();
  counts(await s.accept(receipt, 'status'), 0, 0, false);
  assert.deepEqual(await s.tags(file), []);
  assert.equal(s.streamChat.mock.callCount(), 0);
});

test(
  'a pending suggestion expires when tags change or model access is revoked',
  { timeout: 10000 },
  async (t) => {
    const s = await session(t);
    const [file] = await s.importFiles();
    const receipt = await s.history();
    await s.choose();
    for (const change of [
      () => s.sync(file, [manual]),
      () => s.setAccess('off'),
    ]) {
      const status = await s.accept(receipt, 'status');
      s.streamChat.mock.mockImplementationOnce(async () => {
        await change();
        return '["stale"]';
      });
      await s.reject(receipt, 'preview', { token: status.nextToken });
      assert.deepEqual(await s.tags(file), [manual]);
    }
    assert.equal(s.streamChat.mock.callCount(), 2);
    s.setAccess('drafts');
    counts(await s.accept(receipt, 'status'), 1, 0, false);
  },
);

test('Undo is bound to the last apply and replay cannot remove the previous file’s tags', async (t) => {
  const s = await session(t);
  const files = await s.importFiles(['Fern.txt', 'Pond.txt']);
  const receipt = await s.history();
  await s.choose();
  const first = await s.accept(receipt, 'preview');
  const one = await s.accept(receipt, 'apply', { token: first.token });
  const second = await s.accept(receipt, 'preview');
  const two = await s.accept(receipt, 'apply', { token: second.token });
  counts(two, 0, 2, true);
  assert.notEqual(one.undoToken, two.undoToken);
  await s.reject(receipt, 'undo', { token: one.undoToken });
  await s.accept(receipt, 'status');
  await s.reject(receipt, 'undo');
  const current = await s.accept(receipt, 'status');
  await s.reject(receipt, 'undo', { token: current.undoToken + '!' });
  const status = await s.accept(receipt, 'status');
  counts(status, 0, 2, true);
  counts(
    await s.accept(receipt, 'undo', { token: status.undoToken }),
    0,
    1,
    true,
  );
  await s.reject(receipt, 'undo', { token: status.undoToken });
  assert.deepEqual(
    await s.tags(files.find((file) => file.title === first.title)),
    ['botany'],
  );
  assert.deepEqual(
    await s.tags(files.find((file) => file.title === second.title)),
    [],
  );
  counts(await s.accept(receipt, 'status'), 0, 1, true);
});

test('an intervening manual edit cannot redirect Undo to another file', async (t) => {
  const s = await session(t);
  const files = await s.importFiles(['Fern.txt', 'Pond.txt']);
  const receipt = await s.history();
  await s.choose();
  const first = await s.accept(receipt, 'preview');
  await s.accept(receipt, 'apply', { token: first.token });
  const second = await s.accept(receipt, 'preview');
  const { undoToken } = await s.accept(receipt, 'apply', {
    token: second.token,
  });
  const edited = files.find((file) => file.title === second.title);
  await s.sync(edited, ['botany', manual]);
  await s.reject(receipt, 'undo', { token: undoToken });
  assert.deepEqual((await s.tags(edited)).sort(), ['botany', manual]);
  assert.deepEqual(
    await s.tags(files.find((file) => file.title === first.title)),
    ['botany'],
  );
});

test('a model failure leaves the verified OneDrive original available offline and retryable', async (t) => {
  const { state, config } = fixture();
  const s = await session(t, config);
  await s.request('connectOneDrive');
  for (let i = 0; i < 100 && !(await s.read()).oneDriveConnected; i++) {
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  const { migration: job } = await s.request('inspect', { folder: 'onedrive' });
  assert.equal(state.downloads, 0);
  const result = await s.request('migrate', {
    approve: job.cloud.review,
    downloadBytes: job.bytes,
    deferExports: job.cloud.blocked,
    reviewNew: job.cloud.reviewNew,
    keepLocal: true,
  });
  const file = result.rows.find((row) => row.title === 'Fern.txt');
  assert.ok(file);
  assert.equal(state.downloads, 1);
  await s.request('disconnectOneDrive');
  const requests = state.requests.length;
  const receipt = await s.history();
  assert.equal(receipt.organizable, true);
  await s.choose();
  s.streamChat.mock.mockImplementationOnce(async () => {
    throw Error('private diagnostic');
  });
  const status = await s.accept(receipt, 'status');
  await s.reject(receipt, 'preview', { token: status.nextToken });
  assert.equal(s.streamChat.mock.callCount(), 1);
  assert.equal(
    (await s.request('preview', null, file)).text,
    state.bytes.toString(),
  );
  assert.deepEqual(await s.tags(file), []);
  counts(await s.accept(receipt, 'status'), 1, 0, false);
  const { token } = await s.accept(receipt, 'preview');
  await s.accept(receipt, 'apply', { token });
  assert.deepEqual(await s.tags(file), ['botany']);
  assert.equal(state.requests.length, requests);
});

test('an import larger than eight originals cannot start a filename review', async (t) => {
  const s = await session(t);
  await s.importFiles(Array.from({ length: 9 }, (_, i) => i + '.txt'));
  const receipt = await s.history();
  assert.equal(receipt.receipt.verified, 9);
  assert.notEqual(receipt.organizable, true);
  await s.choose();
  await s.reject(receipt, 'status');
  assert.equal(s.streamChat.mock.callCount(), 0);
});
