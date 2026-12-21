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

async function session(t, oneDriveSignIn, scheduleFolderCheck) {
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
  async function restart(whenClosed) {
    await home?.close();
    home = undefined;
    if (whenClosed) whenClosed(join(dir, 'files.db'));
    home = await startHome(runtime, dir, {
      access: () => access,
      localInference,
      oneDriveSignIn,
      scheduleFolderCheck,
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
  async function saveReceipt({ index, stamp }) {
    const file = join(base, 'receipt.json');
    const result = await request('saveReceipt', {
      index,
      stamp,
      url: pathToFileURL(file).href,
    });
    assert.equal(result.saved, true);
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  }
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
    const page = extra?.page ?? 0;
    const status =
      action === 'preview' ? await accept(receipt, 'status', { page }) : null;
    const reply = await organize(
      receipt,
      action,
      status ? { token: status.nextToken, ...extra } : extra,
    );
    assert.ifError(reply.error);
    const result = reply.organization;
    assert.ok(result);
    assert.equal(result.page, page);
    assert.equal(result.pages, Math.ceil(receipt.receipt.verified / 8));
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
    source,
    nativePacket: (packet) => home.request(packet),
    request,
    restart,
    choose,
    importFiles,
    history,
    saveReceipt,
    tags,
    sync,
    search,
    accept,
    reject,
    streamChat,
    organize,
    chat,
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

for (const size of [8, 9])
  test(
    'export issue counts survive offline restart with ' +
      size +
      ' Gyro candidates',
    async (t) => {
      const s = await session(t);
      const date = (title) =>
        JSON.stringify({ title, photoTakenTime: { timestamp: '123' } });
      const originals = {
        'sunrise.jpg': 'image',
        'sunrise.jpg.json': date('sunrise.jpg'),
        'sunrise.jpg.supplemental-metadata.json': date('sunrise.jpg'),
        'lost.mov.json': date('lost.mov'),
        'bad.jpg.json': '{',
        'private.m3u': 'missing.mp3\n'.repeat(12),
        'lily.png': 'second image',
        'lily.png.json': date('lily.png'),
      };
      if (size === 9) originals['fern.png'] = 'third image';
      for (const [name, text] of Object.entries(originals))
        fs.writeFileSync(join(s.source, name), text);
      const inspect = () =>
        s.request('inspect', {
          folder: 'takeout',
          urls: [pathToFileURL(s.source).href],
        });
      await inspect();
      const saved = await s.request('migrate');
      const ids = (rows) =>
        rows
          .filter((r) => Object.hasOwn(originals, r.title))
          .map((r) => r.id)
          .sort();
      const initial = ids(saved.rows);
      assert.equal(new Set(initial).size, size);
      assert.equal((await inspect()).migration.previous, true);
      await s.request('cancel');
      await s.restart(() => fs.rmSync(s.source, { recursive: true }));
      const history = await s.history();
      assert.equal(history.total, 1);
      assert.equal(history.receipt.verified, size);
      assert.deepEqual(history.receipt.metadataIssues, {
        missingPhotos: 1,
        ambiguousPhotos: 2,
        unmatchedTracks: 12,
        unread: 1,
      });
      assert.deepEqual(ids((await s.read()).rows), initial);
      const json = await s.saveReceipt(history);
      assert.deepEqual(json, { version: 1, receipt: history.receipt });
      assert.doesNotMatch(
        JSON.stringify(json),
        /private|sunrise|lily|lost|missing\.mp3|\.jpg|candidate|stamp|origin|\.m3u/,
      );
      assert.equal(history.organizable, true);
      await s.choose();
      const status = await s.accept(history, 'status', {
        page: size === 8 ? 0 : 1,
      });
      assert.equal(status.remaining, size === 8 ? 8 : 1);
      s.setAccess('off');
      assert.equal((await s.history()).organizable, undefined);
      await s.reject(history, 'status');
      assert.equal(s.streamChat.mock.callCount(), 0);
    },
  );

test('a watched download survives restart, local tag review, offline Atlas search and Undo', async (t) => {
  let tick;
  const s = await session(t, undefined, (fn) => {
    tick = fn;
    return { unref() {} };
  });
  fs.writeFileSync(join(s.source, 'First.txt'), 'Already copied');
  await s.request('inspect', {
    folder: 'incoming',
    urls: [pathToFileURL(s.source).href],
  });
  const first = await s.request('migrate', { watch: true });
  await s.request('watchAuto', { enable: true, offer: first.watch.offer });

  // Folder consent survives a cold owner restart. Inference requires its
  // own approval even with a local model already connected.
  await s.restart();
  await s.choose();
  for (let i = 0; i < 200 && (await s.read()).watch.state === 'checking'; i++)
    await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal((await s.read()).watch.state, 'current');
  const title = 'Fern.txt';
  fs.writeFileSync(join(s.source, title), contents);
  await tick();
  assert.equal((await s.history()).total, 1);
  assert.equal((await s.read()).watch.state, 'changed');
  await tick();
  await tick();
  const receipt = await s.history();
  assert.equal(receipt.total, 2);
  assert.equal(receipt.receipt.verified, 1);
  assert.equal(receipt.organizable, true);
  const copies = (await s.read()).rows.filter((row) => row.title === title);
  assert.equal(copies.length, 1);
  const [file] = copies;
  fs.renameSync(s.source, s.source + '-offline');
  const review = await s.accept(receipt, 'status');
  assert.equal(review.nextTitle, title);
  assert.equal(s.streamChat.mock.callCount(), 0);
  const preview = await s.accept(receipt, 'preview');
  const [{ messages }] = s.streamChat.mock.calls[0].arguments;
  assert.deepEqual(JSON.parse(messages[1].content), {
    filename: title,
    tags: [],
  });
  assert.doesNotMatch(
    JSON.stringify(messages),
    /First.txt|Private bytes|private-source/,
  );
  assert.deepEqual(await s.tags(file), []);
  await s.accept(receipt, 'apply', { token: preview.token });

  await s.restart();
  assert.deepEqual(await s.search('botany'), [file.id]);
  assert.equal((await s.request('preview', null, file)).text, contents);
  await s.choose();
  const unchanged = await s.history();
  assert.equal(unchanged.stamp, receipt.stamp);
  const saved = await s.accept(unchanged, 'status');
  counts(saved, 0, 1, true);
  await s.accept(unchanged, 'undo', { token: saved.undoToken });
  assert.deepEqual(await s.search('botany'), []);
  assert.equal((await s.request('preview', null, file)).text, contents);
  assert.equal(s.streamChat.mock.callCount(), 1);
});

test('a stopped export offers only the verified copies for local tag review across restart', async (t) => {
  const s = await session(t);
  const kept = Array.from({ length: 9 }, (_, i) => 'Fern-' + i + '.txt');
  const absent = 'Zenith-unverified.txt';
  for (const name of [...kept, absent])
    fs.writeFileSync(join(s.source, name), contents);
  const review = await s.request('inspect', {
    folder: 'drive-export',
    urls: [pathToFileURL(s.source).href],
  });
  fs.unlinkSync(join(s.source, absent));
  const failed = await s.nativePacket({
    op: 'migrate',
    id: review.rows[0].id,
    windowed: true,
    revision: review.revision,
  });
  assert.ok(failed.error);
  assert.equal(failed.migration.verified, 9);
  fs.renameSync(s.source, s.source + '-away');
  await s.restart();
  await s.request('cancel');
  await s.restart();
  const receipt = await s.history();
  assert.equal(receipt.receipt.stopped, true);
  assert.equal(receipt.receipt.remaining, 1);
  assert.equal(receipt.organizable, true);
  assert.doesNotMatch(
    JSON.stringify(receipt),
    /Fern-|Zenith|verifiedPrefix|candidates/,
  );
  await s.choose();
  const first = await s.accept(receipt, 'status');
  assert.deepEqual(first.filenames, kept.slice(0, 8));
  const last = await s.accept(receipt, 'status', { page: 1 });
  assert.equal(last.nextTitle, kept[8]);
  assert.equal(last.batchToken, undefined);
  await s.reject(receipt, 'preview', { token: first.nextToken, page: 1 });
  await s.reject(receipt, 'status', { page: 2 });
  assert.equal(s.streamChat.mock.callCount(), 0);
  const draft = await s.accept(receipt, 'preview', { page: 1 });
  assert.equal(s.streamChat.mock.callCount(), 1);
  const [{ messages }] = s.streamChat.mock.calls[0].arguments;
  assert.deepEqual(JSON.parse(messages[1].content), {
    filename: kept[8],
    tags: [],
  });
  const saved = await s.accept(receipt, 'apply', {
    page: 1,
    token: draft.token,
  });
  counts(saved, 0, 1, true);
  const file = (await s.read()).rows.find((row) => row.title === kept[8]);
  assert.deepEqual(await s.search('botany'), [file.id]);
  await s.restart();
  await s.choose();
  const again = await s.accept(receipt, 'status', { page: 1 });
  counts(again, 0, 1, true);
  counts(
    await s.accept(receipt, 'undo', { page: 1, token: again.undoToken }),
    0,
    0,
    false,
  );
  assert.deepEqual(await s.tags(file), []);
  assert.deepEqual(await s.search('botany'), []);
  const current = await s.history();
  assert.equal(current.stamp, receipt.stamp);
  assert.deepEqual(current.receipt, receipt.receipt);
  assert.equal(s.streamChat.mock.callCount(), 1);
});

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

async function largeReview(t) {
  const s = await session(t);
  const files = await s.importFiles(
    Array.from(
      { length: 17 },
      (_, i) => 'Specimen ' + String(i + 1).padStart(2, '0') + '.txt',
    ),
  );
  assert.equal(files.length, 17);
  const receipt = await s.history();
  assert.equal(receipt.receipt.verified, 17);
  assert.equal(receipt.organizable, true);
  await s.choose();
  return {
    s,
    files,
    receipt,
    status: (page) => s.accept(receipt, 'status', { page }),
  };
}

test('seventeen originals stay on three review pages through Apply, Skip, Undo and restart', async (t) => {
  const { s, files, receipt, status } = await largeReview(t);
  const first = await s.accept(receipt, 'status');
  const middle = await status(1);
  const last = await status(2);
  counts(first, 8, 0, false);
  counts(middle, 8, 0, false);
  counts(last, 1, 0, false);
  assert.equal(
    new Set([first.nextTitle, middle.nextTitle, last.nextTitle]).size,
    3,
  );
  counts(
    await s.accept(receipt, 'skip', { page: 2, token: last.nextToken }),
    0,
    0,
    false,
  );
  assert.equal(s.streamChat.mock.callCount(), 0);

  for (const [page, shown] of [first, middle].entries()) {
    const draft = await s.accept(receipt, 'preview', { page });
    assert.equal(draft.title, shown.nextTitle);
    counts(draft, 8, 0, false);
    counts(
      await s.accept(receipt, 'apply', { page, token: draft.token }),
      7,
      1,
      true,
    );
  }
  const firstFile = files.find((file) => file.title === first.nextTitle);
  const middleFile = files.find((file) => file.title === middle.nextTitle);
  assert.deepEqual(await s.tags(firstFile), ['botany']);
  assert.deepEqual(await s.tags(middleFile), ['botany']);

  await s.restart();
  await s.choose();
  assert.equal((await s.history()).stamp, receipt.stamp);
  counts(await status(2), 0, 0, false);
  counts(await status(0), 7, 1, true);
  const undo = await status(1);
  counts(undo, 7, 1, true);
  assert.notEqual(undo.nextTitle, middle.nextTitle);
  counts(
    await s.accept(receipt, 'undo', { page: 1, token: undo.undoToken }),
    7,
    0,
    false,
  );
  await s.restart();
  await s.choose();
  const restored = await status(1);
  counts(restored, 7, 0, false);
  assert.equal(restored.nextTitle, undo.nextTitle);
  counts(await status(2), 0, 0, false);
  counts(await status(0), 7, 1, true);
  assert.deepEqual(await s.search('botany'), [firstFile.id]);
  assert.deepEqual(await s.tags(middleFile), []);
  assert.equal(s.streamChat.mock.callCount(), 2);

  const current = await s.history();
  assert.deepEqual(current.receipt, receipt.receipt);
  const ordinary = JSON.stringify(current);
  assert.doesNotMatch(
    ordinary,
    /Specimen|private-source|candidate|fingerprint|nextTitle|nextToken|undoToken|botany|\bseal\b/i,
  );
  for (const file of files) assert.ok(!ordinary.includes(file.id));
  const saved = await s.saveReceipt(current);
  assert.deepEqual(saved, { version: 1, receipt: receipt.receipt });
  assert.doesNotMatch(JSON.stringify(saved), /stamp|[0-9a-f]{64}/i);
});

test('page changes never transfer approval to another filename or Undo target', async (t) => {
  const { s, receipt, status } = await largeReview(t);
  for (const page of [
    -1,
    3,
    1.5,
    '1',
    null,
    false,
    {},
    Number.MAX_SAFE_INTEGER,
  ])
    await s.reject(receipt, 'status', { page });
  const other = await status(1);
  // Omitting the page addresses the first page only.
  await s.reject(receipt, 'preview', { token: other.nextToken });
  const first = await status(0);
  await s.reject(receipt, 'skip', { page: 1, token: first.nextToken });
  const stale = await status(2);
  await status(1);
  await s.reject(receipt, 'preview', { page: 2, token: stale.nextToken });
  assert.equal(s.streamChat.mock.callCount(), 0);

  const draft = await s.accept(receipt, 'preview', { page: 1 });
  await s.reject(receipt, 'apply', { page: 0, token: draft.token });
  counts(await status(0), 8, 0, false);
  counts(await status(1), 8, 0, false);
  for (const page of [0, 1]) {
    const { token } = await s.accept(receipt, 'preview', { page });
    await s.accept(receipt, 'apply', { page, token });
  }
  const second = await status(1);
  await s.reject(receipt, 'undo', { page: 0, token: second.undoToken });
  counts(await status(0), 7, 1, true);
  counts(await status(1), 7, 1, true);
  counts(await status(2), 1, 0, false);
  assert.equal(s.streamChat.mock.callCount(), 3);
});

test('a missing private review page cannot authorize an inference or change the verified files', async (t) => {
  const { s, receipt, status, files } = await largeReview(t);
  const middle = await status(1);
  await s.restart((filename) => {
    // The disposable Home is closed and contains exactly this transfer.
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(filename);
    try {
      const removed = db
        .prepare('DELETE FROM files_import_review_pages WHERE page=?')
        .run(1);
      assert.equal(removed.changes, 1);
    } finally {
      db.close();
    }
  });
  await s.choose();
  await s.reject(receipt, 'status', { page: 1 });
  await s.reject(receipt, 'preview', { page: 1, token: middle.nextToken });
  await s.reject(receipt, 'skip', { page: 1, token: middle.nextToken });
  assert.equal(s.streamChat.mock.callCount(), 0);
  const original = files.find((file) => file.title === middle.nextTitle);
  assert.equal((await s.request('preview', null, original)).text, contents);
  assert.deepEqual(await s.tags(original), []);
});

test('page preview sends only the eight disclosed names and each decision needs a fresh offer', async (t) => {
  const { s, receipt, status, files } = await largeReview(t);
  const page = 1;
  const shown = await status(page);
  assert.equal(shown.filenames.length, 8);
  assert.equal(shown.filenames[0], shown.nextTitle);
  assert.notEqual(shown.nextToken, shown.batchToken);
  await s.reject(receipt, 'previewPage', { page, token: shown.nextToken });
  await s.reject(receipt, 'previewPage', {
    page: 0,
    token: (await status(page)).batchToken,
  });
  await s.reject(receipt, 'apply', {
    page,
    token: (await status(page)).batchToken,
  });
  assert.equal((await status(2)).batchToken, undefined);
  assert.equal(s.streamChat.mock.callCount(), 0);
  const run = async (action, token) => {
    const reply = await s.organize(receipt, action, { page, token });
    assert.ifError(reply.error);
    return reply.organization;
  };
  let item = await run('previewPage', (await status(page)).batchToken);
  assert.deepEqual(
    s.streamChat.mock.calls.map((call) =>
      JSON.parse(call.arguments[0].messages[1].content),
    ),
    shown.filenames.map((filename) => ({ filename, tags: [] })),
  );
  assert.deepEqual(await s.search('botany'), []);
  for (const [i, name] of shown.filenames.entries()) {
    assert.equal(item.title, name);
    assert.deepEqual(item.labels, ['botany']);
    assert.ok(item.token);
    const last = item.token;
    item = await run(i % 2 ? 'skip' : 'apply', last);
    assert.notEqual(item.token, last);
  }
  counts(item, 0, 4, true);
  const expected = files.filter((f) =>
    shown.filenames.filter((_, i) => !(i % 2)).includes(f.title),
  );
  assert.deepEqual(
    (await s.search('botany')).sort(),
    expected.map((f) => f.id).sort(),
  );
  counts(await run('undo', item.undoToken), 0, 3, true);
  await s.restart();
  await s.choose();
  counts(await status(page), 0, 3, true);
  counts(await status(0), 8, 0, false);
  assert.equal(s.streamChat.mock.callCount(), 8);
  assert.doesNotMatch(
    JSON.stringify(await s.saveReceipt(receipt)),
    /Specimen|botany|batchToken|filenames/,
  );
});

test('cancellation, access loss and a manual edit stop a page before the next filename', async (t) => {
  const { s, receipt, status, files } = await largeReview(t);
  for (const change of [
    () => s.chat({ op: 'cancel', target: 31 }),
    () => s.setAccess('off'),
    () => s.sync(files[3], [manual]),
    () => s.chat({ op: 'off' }),
  ]) {
    const { batchToken } = await status(0);
    const before = s.streamChat.mock.callCount();
    s.streamChat.mock.mockImplementationOnce(async () => {
      await change();
      return '["botany"]';
    });
    await s.reject(receipt, 'previewPage', { id: 31, token: batchToken });
    assert.equal(s.streamChat.mock.callCount(), before + 1);
    s.setAccess('drafts');
    await s.choose();
    counts(await status(0), 8, 0, false);
  }
  assert.deepEqual(await s.tags(files[3]), [manual]);
  assert.deepEqual(await s.search('botany'), []);
});

test('unapproved proposals never replay after restart and edits retire outstanding choices', async (t) => {
  const s = await session(t);
  const files = await s.importFiles(['Moon.txt', 'Star.txt', 'Sun.txt']);
  const receipt = await s.history();
  await s.choose();
  const preview = async () => {
    const { batchToken } = await s.accept(receipt, 'status');
    const reply = await s.organize(receipt, 'previewPage', {
      token: batchToken,
    });
    assert.ifError(reply.error);
    return reply.organization;
  };
  const first = await preview();
  const second = await s.organize(receipt, 'apply', { token: first.token });
  assert.ifError(second.error);
  await s.restart();
  await s.choose();
  await s.reject(receipt, 'apply', { token: second.organization.token });
  counts(await s.accept(receipt, 'status'), 2, 1, true);
  assert.equal(s.streamChat.mock.callCount(), 3);
  const next = await preview();
  const file = files.find((f) => f.title === next.title);
  await s.sync(file, [manual]);
  await s.reject(receipt, 'apply', { token: next.token });
  assert.deepEqual(await s.tags(file), [manual]);
  assert.equal(s.streamChat.mock.callCount(), 5);
});

test('page undo discloses only unchanged Gyro additions and requires fresh page consent', async (t) => {
  const { s, files, status, receipt } = await largeReview(t);
  const targets = [];
  for (const page of [0, 1, 1, 1]) {
    const name = (await status(page)).nextTitle;
    const item = files.find((f) => f.title === name);
    targets.push(item);
    await s.sync(item, [manual]);
    const offer = await s.accept(receipt, 'preview', { page });
    const shown = await s.accept(receipt, 'apply', {
      page,
      token: offer.token,
    });
    if (targets.length <= 2) assert.equal(shown.undoPageToken, undefined);
    else assert.equal(shown.undoItems.length, targets.length - 1);
  }
  const [, edited, one, two] = targets;
  const previous = await status(1);
  assert.notEqual(previous.undoPageToken, previous.undoToken);
  await s.reject(receipt, 'undoPage', { page: 1, token: previous.undoToken });
  await s.reject(receipt, 'undo', {
    page: 1,
    token: (await status(1)).undoPageToken,
  });
  await s.reject(receipt, 'undoPage', {
    page: 0,
    token: (await status(1)).undoPageToken,
  });
  const before = await status(1);
  await s.sync(edited, [manual, 'botany', 'mine']);
  await s.reject(receipt, 'undoPage', { page: 1, token: before.undoPageToken });
  const stale = await status(1);
  s.setAccess('search');
  await s.reject(receipt, 'undoPage', { page: 1, token: stale.undoPageToken });
  s.setAccess('drafts');
  await s.restart();
  await s.choose();
  await s.reject(receipt, 'undoPage', { page: 1, token: stale.undoPageToken });
  const current = await status(1);
  assert.deepEqual(
    current.undoItems,
    [one, two].map(({ title }) => ({ title, labels: ['botany'] })),
  );
  const undo = () =>
    s.accept(receipt, 'undoPage', { page: 1, token: current.undoPageToken });
  const done = await undo();
  counts(done, 5, 0, false);
  assert.equal(done.undoPageToken, undefined);
  await s.reject(receipt, 'undoPage', {
    page: 1,
    token: current.undoPageToken,
  });
  for (const file of [one, two]) assert.deepEqual(await s.tags(file), [manual]);
  assert.deepEqual((await s.tags(edited)).sort(), ['botany', 'mine', manual]);
  assert.deepEqual(
    (await s.search('botany')).sort(),
    [targets[0].id, edited.id].sort(),
  );
  assert.equal(s.streamChat.mock.callCount(), 4);
  assert.doesNotMatch(
    JSON.stringify(await s.saveReceipt(receipt)),
    /undoItems|botany|undoPageToken|Specimen/,
  );
  await s.restart();
  await s.choose();
  counts(await status(1), 5, 0, false);
  counts(await status(0), 7, 1, true);
});

test('a failed second write rolls back every removal on the page', async (t) => {
  const s = await session(t);
  const files = await s.importFiles(['Pond.txt', 'Fern.txt']);
  const receipt = await s.history();
  await s.choose();
  for (let i = 0; i < files.length; i++) {
    const { token } = await s.accept(receipt, 'preview');
    await s.accept(receipt, 'apply', { token });
  }
  const { DatabaseSync } = require('node:sqlite');
  await s.restart((filename) => {
    const db = new DatabaseSync(filename);
    try {
      db.exec(`CREATE TRIGGER refuse_undo BEFORE UPDATE OF meta ON cruxes
        WHEN json_extract(OLD.meta,'$.importTags.order')=2
        BEGIN SELECT RAISE(ABORT,'fixture rejects second removal'); END`);
    } finally {
      db.close();
    }
  });
  await s.choose();
  const { undoPageToken } = await s.accept(receipt, 'status');
  assert.ok(undoPageToken);
  await s.reject(receipt, 'undoPage', { token: undoPageToken });
  for (const file of files) assert.deepEqual(await s.tags(file), ['botany']);
  await s.restart((filename) => {
    const db = new DatabaseSync(filename);
    try {
      db.exec('DROP TRIGGER refuse_undo');
    } finally {
      db.close();
    }
  });
  await s.choose();
  const status = await s.accept(receipt, 'status');
  counts(status, 0, 2, true);
  counts(
    await s.accept(receipt, 'undoPage', { token: status.undoPageToken }),
    0,
    0,
    false,
  );
  assert.deepEqual(await s.search('botany'), []);
});

test('a full page can be undone right after the last approval without requeueing any name', async (t) => {
  const { s, receipt, status } = await largeReview(t);
  const shown = await status(0);
  let reply = await s.organize(receipt, 'previewPage', {
    token: shown.batchToken,
  });
  for (const name of shown.filenames) {
    assert.ifError(reply.error);
    assert.equal(reply.organization.title, name);
    assert.equal(reply.organization.undoPageToken, undefined);
    reply = await s.organize(receipt, 'apply', {
      token: reply.organization.token,
    });
  }
  assert.ifError(reply.error);
  const current = reply.organization;
  counts(current, 0, 8, true);
  assert.deepEqual(
    current.undoItems.map((item) => item.title),
    shown.filenames,
  );
  assert.equal((await s.search('botany')).length, 8);
  const done = await s.accept(receipt, 'undoPage', {
    token: current.undoPageToken,
  });
  counts(done, 0, 0, false);
  assert.deepEqual(await s.search('botany'), []);
  await s.restart();
  await s.choose();
  counts(await status(0), 0, 0, false);
  counts(await status(1), 8, 0, false);
  assert.equal(s.streamChat.mock.callCount(), 8);
});

async function ruleTrial(t) {
  const { state, config } = fixture();
  const s = await session(t, config);
  async function connect() {
    await s.request('connectOneDrive');
    for (let i = 0; i < 100 && !(await s.read()).oneDriveConnected; i++)
      await new Promise((r) => setTimeout(r, 2));
    assert.equal((await s.read()).oneDriveConnected, true);
  }
  async function copy() {
    const { migration: job } = await s.request('inspect', {
      folder: 'onedrive',
    });
    await s.request('migrate', {
      approve: job.cloud.review,
      downloadBytes: job.bytes,
      deferExports: job.cloud.blocked,
      reviewNew: job.cloud.reviewNew,
      keepLocal: true,
    });
    return s.history();
  }
  await connect();
  const initial = await copy();
  await s.choose();
  const sample = await s.accept(initial, 'preview');
  assert.ok(sample.ruleToken);
  assert.notEqual(sample.ruleToken, sample.token);
  assert.equal(sample.ruleModel, model);
  assert.equal(sample.ruleProvider, provider);
  assert.match(sample.ruleAccount, /^[A-F0-9]{8}$/);
  const enable = async () => {
    const shown = await s.organize(initial, 'saveRule', {
      token: sample.ruleToken,
    });
    assert.ifError(shown.error);
    const result = shown.organization;
    assert.equal(result.title, 'Fern.txt');
    assert.ok(result.savedRule);
    assert.notEqual(result.token, sample.token);
    return result;
  };
  return { s, state, connect, copy, initial, sample, enable };
}

test('OneDrive rule is a separate choice after a preview and never backfills old receipts', async (t) => {
  const { s, initial, sample } = await ruleTrial(t);
  await s.reject(initial, 'saveRule', { token: sample.token });
  assert.equal((await s.read()).oneDriveRule, undefined);
  await s.reject(initial, 'saveRule', { token: sample.ruleToken });
  const second = await s.accept(initial, 'preview');
  const response = await s.organize(initial, 'saveRule', {
    token: second.ruleToken,
  });
  assert.ifError(response.error);
  await s.reject(initial, 'saveRule', { token: second.ruleToken });
  const old = await s.accept(initial, 'openPage');
  counts(old, 1, 0, false);
  assert.equal(old.manualReason, 'earlier');
  assert.equal(s.streamChat.mock.callCount(), 2);
});

test('OneDrive rule waits for a later verified copy, a local model and foreground review, survives restart and never auto-applies', async (t) => {
  const { s, state, connect, copy, initial, enable } = await ruleTrial(t);
  const saved = await enable();
  await s.accept(initial, 'skip', { token: saved.token });
  const pref = (await s.read()).oneDriveRule;
  assert.ok(pref?.revision);
  await s.restart();
  assert.deepEqual((await s.read()).oneDriveRule, pref);
  await connect();
  state.extra = Buffer.from('A second flower.');
  const later = await copy();
  const file = (await s.read()).rows.find((f) => f.title === 'Iris.txt');
  assert.ok(file);
  await s.reject(later, 'openPage');
  await s.choose();
  const requests = state.requests.length;
  counts(await s.accept(later, 'status'), 1, 0, false);
  assert.equal(s.streamChat.mock.callCount(), 1);
  const review = await s.organize(later, 'openPage');
  assert.ifError(review.error);
  assert.equal(review.organization.title, 'Iris.txt');
  assert.equal(review.organization.byRule, true);
  assert.deepEqual(await s.tags(file), []);
  assert.equal(state.requests.length, requests);
  assert.equal(s.streamChat.mock.callCount(), 2);
  await s.accept(later, 'apply', { token: review.organization.token });
  assert.deepEqual(await s.tags(file), ['botany']);
  assert.doesNotMatch(
    JSON.stringify(await s.saveReceipt(later)),
    /test-user|rule|Iris|botany|ollama|folder-1|sourceId/i,
  );
  assert.equal((await copy()).receipt.verified, 0);
  assert.equal(state.downloads, 2);
});

test('a replaced OneDrive folder and a different account never inherit rule access', async (t) => {
  for (const key of ['folder', 'user']) {
    const { s, state, connect, copy, enable } = await ruleTrial(t);
    await enable();
    await s.request('disconnectOneDrive');
    state[key] += '-other';
    await connect();
    const other = await copy();
    const held = await s.accept(other, 'openPage');
    counts(held, 1, 0, false);
    assert.equal(held.manualReason, 'source');
    assert.equal(s.streamChat.mock.callCount(), 1);
  }
});

test('revocation aborts pending OneDrive suggestions, rejects late replies and works offline with AI off', async (t) => {
  const { s, state, copy, enable } = await ruleTrial(t);
  await enable();
  const pref = (await s.read()).oneDriveRule;
  state.extra = Buffer.from('New');
  const later = await copy();
  let entered;
  const start = new Promise((resolve) => {
    entered = resolve;
  });
  let finish;
  s.streamChat.mock.mockImplementationOnce(
    ({ signal }) =>
      new Promise((resolve) => {
        finish = () => resolve('["late"]');
        entered(signal);
      }),
  );
  const pending = s.organize(later, 'openPage');
  const signal = await start;
  await s.request('forgetOneDriveRule', pref.revision);
  assert.ok(signal.aborted);
  finish();
  assert.ok((await pending).error);
  await s.restart();
  assert.equal((await s.read()).oneDriveRule, undefined);
  assert.deepEqual(await s.search('late'), []);
  const offline = await ruleTrial(t);
  const { savedRule } = await offline.enable();
  await offline.s.restart();
  offline.s.setAccess('off');
  const requests = offline.state.requests.length;
  await offline.s.request('forgetOneDriveRule', savedRule.revision);
  assert.equal((await offline.s.read()).oneDriveRule, undefined);
  assert.equal(offline.state.requests.length, requests);
});

test('a rule cannot send changed versions, manually tagged originals or files under a different model connection', async (t) => {
  const { s, state, copy, enable } = await ruleTrial(t);
  await enable();
  state.bytes = Buffer.from('Different edition.');
  const changed = await copy();
  counts(await s.accept(changed, 'openPage'), 1, 0, false);
  state.extra = Buffer.from('New file');
  const later = await copy();
  const fresh = (await s.read()).rows.find((f) => f.title === 'Iris.txt');
  assert.ok(fresh);
  await s.chat({ op: 'models', provider: 'lmstudio' });
  const result = await s.chat({ op: 'connect', provider: 'lmstudio', model });
  assert.equal(result.connected, true);
  assert.equal((await s.accept(later, 'openPage')).manualReason, 'model');
  await s.choose();
  await s.sync(fresh, [manual]);
  counts(await s.accept(later, 'openPage'), 1, 0, false);
  assert.equal(s.streamChat.mock.callCount(), 1);
  assert.deepEqual(await s.tags(fresh), [manual]);
});

test('a failed suggestion stays manual after restart and reconnection', async (t) => {
  const { s, state, connect, copy, enable } = await ruleTrial(t);
  await enable();
  state.extra = Buffer.from('Manual recovery');
  const later = await copy();
  s.streamChat.mock.mockImplementationOnce(async () => {
    throw Error('Model offline');
  });
  await s.reject(later, 'openPage');
  counts(await s.accept(later, 'openPage'), 1, 0, false);
  await s.restart();
  await s.choose();
  await connect();
  await copy();
  const run = async (action, extra = {}) =>
    s.organize(later, action, { index: 1, ...extra });
  const manualPage = await run('openPage');
  assert.ifError(manualPage.error);
  counts(manualPage.organization, 1, 0, false);
  assert.equal(s.streamChat.mock.callCount(), 2);
  const preview = await run('preview', {
    token: manualPage.organization.nextToken,
  });
  assert.ifError(preview.error);
  assert.equal(preview.organization.title, 'Iris.txt');
  assert.equal(s.streamChat.mock.callCount(), 3);
});

test('an outstanding OneDrive offer is invalidated by revocation or disconnect', async (t) => {
  for (const disconnect of [false, true]) {
    const { s, state, copy, enable } = await ruleTrial(t);
    const { savedRule } = await enable();
    state.extra = Buffer.from('A new original');
    const later = await copy();
    const { organization } = await s.organize(later, 'openPage');
    assert.ok(organization.byRule);
    if (disconnect) await s.request('disconnectOneDrive');
    else await s.request('forgetOneDriveRule', savedRule.revision);
    await s.reject(later, 'apply', { token: organization.token });
    assert.deepEqual(await s.search('botany'), []);
    assert.equal(s.streamChat.mock.callCount(), 2);
  }
});

test('browser calls and stale stop controls cannot read or revoke the private preference', async (t) => {
  const { s, enable } = await ruleTrial(t);
  const { savedRule } = await enable();
  const { rows, revision } = await s.read();
  const stop = {
    op: 'forgetOneDriveRule',
    windowed: true,
    id: rows[0].id,
    revision,
    value: savedRule.revision,
  };
  const web = await s.nativePacket({
    op: 'read',
    windowed: true,
    browser: true,
  });
  assert.equal(web.oneDriveRule, undefined);
  assert.ok((await s.nativePacket({ ...stop, browser: true })).error);
  assert.ok((await s.nativePacket({ ...stop, value: 'old' })).error);
  assert.deepEqual((await s.read()).oneDriveRule, savedRule);
});

test('an interrupted automatic preview stays manual and an expired connection cannot apply a late result', async (t) => {
  for (const expired of [true, false]) {
    const { s, state, copy, enable } = await ruleTrial(t);
    await enable();
    state.extra = Buffer.from('Sky');
    const later = await copy();
    s.streamChat.mock.mockImplementationOnce(async () => {
      if (expired) state.offset = 3600 * 1000;
      else await s.chat({ op: 'cancel', target: 67 });
      return '["late"]';
    });
    await s.reject(later, 'openPage', { id: 67 });
    counts(await s.accept(later, 'openPage'), 1, 0, false);
    assert.equal(s.streamChat.mock.callCount(), 2);
    assert.deepEqual(await s.search('late'), []);
  }
});

test('a mixed OneDrive page offers only the new neighbor and keeps the changed file manual', async (t) => {
  for (const action of ['apply', 'skip']) {
    const { s, state, copy, enable } = await ruleTrial(t);
    await enable();
    state.bytes = Buffer.from('Another edition.');
    state.extra = Buffer.from('New file.');
    const receipt = await copy();
    const { organization: offered, error } = await s.organize(
      receipt,
      'openPage',
    );
    assert.ifError(error);
    assert.equal(offered.byRule, true);
    assert.equal(offered.title, 'Iris.txt');
    assert.equal(offered.manualCount, 1);
    assert.doesNotMatch(JSON.stringify(offered), /Fern|test-user|folder-1/i);
    const next = await s.accept(receipt, action, { token: offered.token });
    assert.equal(next.manualReason, 'edited');
    assert.match(next.nextTitle, /Fern/);
    const iris = (await s.read()).rows.find((f) => f.title === 'Iris.txt');
    assert.deepEqual(await s.tags(iris), action === 'apply' ? ['botany'] : []);
    assert.equal((await s.accept(receipt, 'openPage')).manualReason, 'visited');
    assert.equal(s.streamChat.mock.callCount(), 2);
    const manualFile = await s.accept(receipt, 'preview');
    assert.equal(manualFile.title, next.nextTitle);
    assert.equal(s.streamChat.mock.callCount(), 3);
  }
});

test('clearing manual tags before first review never re-enrolls a OneDrive filename', async (t) => {
  const { s, state, copy, enable } = await ruleTrial(t);
  await enable();
  state.extra = Buffer.from('Hand organized.');
  const receipt = await copy();
  const file = (await s.read()).rows.find((f) => f.title === 'Iris.txt');
  await s.sync(file, [manual]);
  await s.sync(file, []);
  const held = await s.accept(receipt, 'openPage');
  assert.equal(held.manualReason, 'edited');
  assert.equal(s.streamChat.mock.callCount(), 1);
  assert.equal((await s.accept(receipt, 'preview')).title, 'Iris.txt');
});

test('missing originals keep their page manual even after restoration', async (t) => {
  const { s, state, copy, enable } = await ruleTrial(t);
  await enable();
  const before = (await s.read()).rows.map((f) => f.id);
  state.bytes = Buffer.from('Updated.');
  state.extra = Buffer.from('New.');
  const receipt = await copy();
  const file = (await s.read()).rows.find(
    (f) => !before.includes(f.id) && f.title.includes('Fern'),
  );
  assert.ok(file);
  await s.request('trash', undefined, file);
  const held = await s.accept(receipt, 'openPage');
  assert.equal(held.manualReason, 'unavailable');
  assert.equal(held.nextTitle, 'Iris.txt');
  assert.doesNotMatch(JSON.stringify(held), /Fern|test-user|folder-1/i);
  await s.request('undo');
  assert.equal((await s.accept(receipt, 'openPage')).manualReason, 'visited');
  assert.equal(s.streamChat.mock.callCount(), 1);
});

test('editing a manual exception retires a pending OneDrive choice for its new neighbor', async (t) => {
  for (const action of ['apply', 'skip']) {
    const { s, state, copy, enable } = await ruleTrial(t);
    await enable();
    const old = (await s.read()).rows.map((row) => row.id);
    state.bytes = Buffer.from('Another edition.');
    state.extra = Buffer.from('New file.');
    const receipt = await copy();
    const { organization: offered } = await s.organize(receipt, 'openPage');
    assert.equal(offered.title, 'Iris.txt');
    const changed = (await s.read()).rows.find(
      (f) => !old.includes(f.id) && f.title.includes('Fern'),
    );
    await s.sync(changed, [manual]);
    await s.reject(receipt, action, { token: offered.token });
    const held = await s.accept(receipt, 'openPage');
    counts(held, 2, 0, false);
    assert.equal(held.manualReason, 'visited');
    assert.deepEqual(await s.tags(changed), [manual]);
    assert.deepEqual(await s.search('botany'), []);
    assert.equal(s.streamChat.mock.callCount(), 2);
  }
});

test('a verified OneDrive receipt needs a live folder pin after restart', async (t) => {
  const { s, state, copy, enable } = await ruleTrial(t);
  await enable();
  state.extra = Buffer.from('Later');
  const receipt = await copy();
  await s.restart();
  await s.choose();
  const held = await s.accept(receipt, 'openPage');
  assert.equal(held.manualReason, 'reconnect');
  assert.equal(s.streamChat.mock.callCount(), 1);
  assert.equal(held.nextTitle, 'Iris.txt');
});

test('expiry during commit acknowledges the decision without revealing the next automatic suggestion', async () => {
  const { organize } = require('./import-tags.cjs');
  let active = true;
  const batch = {
    pending: ['a', 'b'].map((id) => ({
      id,
      version: id,
      title: id + '.txt',
      tags: [],
    })),
    revision: 1,
    manualCount: 0,
    applied: [],
    page: 0,
    pages: 1,
  };
  const owner = {
    inspect: async () => batch,
    rule: {
      claim: async () => ({ grant: { pin: {} } }),
      valid: () => active,
    },
    async commit() {
      active = false;
      batch.pending.shift();
      return 2;
    },
  };
  const options = {
    serial: (fn) => fn(),
    owner,
    localModel: { provider, model },
    propose: async () => ['private'],
    beginWrite: () => {},
  };
  const packet = { stamp: 'sample', action: 'openPage', confirm: true };
  const first = await organize(packet, options);
  const second = await organize(
    { ...packet, action: 'skip', token: first.organization.token },
    { ...options, prior: first.draft },
  );
  assert.equal(second.revision, 2);
  assert.equal(second.organization.nextTitle, 'b.txt');
  assert.equal(second.organization.manualReason, 'reconnect');
  assert.doesNotMatch(JSON.stringify(second), /private|byRule/);
});
