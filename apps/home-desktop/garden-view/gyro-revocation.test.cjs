// Real Files and chat owners with no listener. Only the model and the
// timing of a post-commit acknowledgement are simulated.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');
const { openFiles } = require('./file-owner.cjs');
const { chatSession } = require('./gyro-chat.cjs');

async function fixture(t) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'gyro-revoke-'));
  const profile = join(dir, 'home');
  fs.mkdirSync(profile);
  let owner, chat;
  t.after(async () => {
    await chat?.close();
    await owner?.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  owner = await openFiles(
    process.env.FILES_API || process.env.HOME_RUNTIME,
    profile,
    undefined,
    () => 'drafts',
    false,
  );
  const provider = 'ollama',
    model = 'fixture';
  const streamChat = t.mock.fn(async () => '["green"]');
  chat = chatSession(
    owner.conversations,
    () => true,
    (task) => task(),
    { discoverModels: async () => [model], streamChat },
    owner.tagSource,
    owner.gyroFiles,
    owner.imports,
  );
  const read = () => owner.request({ op: 'read', windowed: true });
  const root = (await read()).rows[0].id;
  async function request(op, value) {
    const reply = await owner.request({
      op,
      id: root,
      value,
      revision: owner.currentRevision(),
      windowed: true,
    });
    assert.ifError(reply.error);
    return reply;
  }
  const urls = ['Iris.txt', 'Rose.txt'].map((name) => {
    const path = join(dir, name);
    fs.writeFileSync(path, 'Private original.');
    return pathToFileURL(path).href;
  });
  await request('inspect', { urls, folder: false });
  const imported = await request('migrate');
  const cruxId = imported.rows.find((row) => row.title === 'Iris.txt').id;
  const { stamp } = await request('transferHistory', { index: 0 });
  await chat.handle({ op: 'models', provider });
  assert.equal(
    (await chat.handle({ op: 'connect', provider, model })).connected,
    true,
  );
  let id = 0;
  return {
    owner,
    chat,
    streamChat,
    read,
    access: (mode) => request('gyroAccess', mode),
    cancel: () => chat.handle({ op: 'cancel', target: id }),
    single: () =>
      chat.handle({
        op: 'suggestTags',
        id: --id,
        cruxId,
        revision: owner.currentRevision(),
      }),
    organize: (action, token) =>
      chat.handle({
        op: 'organizeImport',
        id: --id,
        index: 0,
        stamp,
        action,
        token,
        confirm: true,
      }),
  };
}

test('restoring search does not reactivate a private file choice', async (t) => {
  const s = await fixture(t);
  const search = { op: 'findFiles', query: 'Iris', confirm: true };
  const open = async () => {
    const { choices } = await s.chat.handle(search);
    return { op: 'openFile', token: choices[0].token, confirm: true };
  };
  const stale = await open();
  await s.access('off');
  await s.access('search');
  assert.ok((await s.chat.handle(stale)).error);
  assert.equal(
    (await s.chat.handle(await open())).reader.text,
    'Private original.',
  );
  assert.equal(s.streamChat.mock.callCount(), 0);
});

test('restoring drafts requires a new file change review', async (t) => {
  const s = await fixture(t);
  const plan = { op: 'proposeAction', text: 'Rename "Iris.txt" to "Dawn.txt"' };
  const { proposal } = await s.chat.handle(plan);
  assert.ok(proposal?.token);
  await s.access('search');
  await s.access('drafts');
  const result = await s.chat.handle({
    op: 'confirmAction',
    token: proposal.token,
    confirm: true,
  });
  assert.ok(result.error);
  assert.ok((await s.read()).rows.some((row) => row.title === 'Iris.txt'));
  assert.ok((await s.chat.handle(plan)).proposal?.token);
  assert.equal(s.streamChat.mock.callCount(), 0);
});

test('revoking Files drafts aborts preflight for single, preview and page even after re-enabling', async (t) => {
  const s = await fixture(t);
  let sent = 0;
  for (const action of ['single', 'preview', 'previewPage']) {
    const entered = Promise.withResolvers(),
      resume = Promise.withResolvers();
    s.streamChat.mock.mockImplementationOnce(async ({ signal }) => {
      entered.resolve(signal);
      await resume.promise;
      signal.throwIfAborted();
      sent++;
      return '["late"]';
    });
    const { organization } = await s.organize('status');
    const pending =
      action === 'single'
        ? s.single()
        : s.organize(
            action,
            action === 'preview'
              ? organization.nextToken
              : organization.batchToken,
          );
    const signal = await entered.promise;
    await s.access(action === 'preview' ? 'search' : 'off');
    await s.access('drafts');
    resume.resolve();
    const result = await pending;
    assert.equal(signal.aborted, true);
    assert.ok(result.error);
    assert.equal(result.organization, undefined);
    assert.equal(result.labels, undefined);
    assert.equal(sent, 0);
  }
  assert.equal(s.streamChat.mock.callCount(), 3);
  assert.deepEqual((await s.single()).labels, ['green']);
});

test('dismissal and permission changes retire completed preview, apply and undo tokens', async (t) => {
  const s = await fixture(t);
  const status = async () => (await s.organize('status')).organization;
  const preview = async () =>
    (await s.organize('preview', (await status()).nextToken)).organization;
  const page = await status();
  await s.cancel();
  assert.ok((await s.organize('previewPage', page.batchToken)).error);
  assert.equal(s.streamChat.mock.callCount(), 0);
  for (const revoke of [
    s.cancel,
    async () => {
      await s.access('search');
      await s.access('drafts');
    },
  ]) {
    const proposal = await preview();
    await revoke();
    assert.ok((await s.organize('apply', proposal.token)).error);
  }
  const current = await preview();
  // A delayed dismissal for an older popup cannot invalidate a newer review.
  await s.chat.handle({ op: 'cancel', target: -1 });
  const applied = await s.organize('apply', current.token);
  const undo = applied.organization.undoToken;
  assert.ok(undo);
  await s.cancel();
  assert.ok((await s.organize('undo', undo)).error);
  const next = await status();
  await s.access('off');
  await s.access('drafts');
  assert.ok((await s.organize('undo', next.undoToken)).error);
  assert.equal((await status()).applied, 1);
});

test('session shutdown aborts a waiting page and ignores a late reply', async (t) => {
  const s = await fixture(t);
  const { organization } = await s.organize('status');
  const entered = Promise.withResolvers(),
    resume = Promise.withResolvers();
  s.streamChat.mock.mockImplementationOnce(({ signal }) => {
    entered.resolve(signal);
    return resume.promise;
  });
  const pending = s.organize('previewPage', organization.batchToken);
  const signal = await entered.promise;
  const closing = s.chat.close();
  resume.resolve('["late"]');
  await closing;
  assert.equal(signal.aborted, true);
  assert.ok((await pending).error);
  assert.equal(s.streamChat.mock.callCount(), 1);
});

test('dismissal during an approved write cannot reissue the next proposal', async (t) => {
  const s = await fixture(t);
  const { organization } = await s.organize('status');
  const first = await s.organize('previewPage', organization.batchToken);
  const saved = Promise.withResolvers(),
    resume = Promise.withResolvers();
  const commit = s.owner.imports.commit;
  t.mock.method(s.owner.imports, 'commit', async (...args) => {
    const revision = await commit(...args);
    saved.resolve();
    await resume.promise;
    return revision;
  });
  const pending = s.organize('apply', first.organization.token);
  await saved.promise;
  await s.cancel();
  resume.resolve();
  const late = await pending;
  assert.equal(late.organization, undefined);
  assert.equal(late.fileChanged, true);
  assert.equal(
    (await s.read()).rows.filter((row) => row.tags?.includes('green')).length,
    1,
  );
  const next = await s.organize('status');
  assert.equal(next.organization.remaining, 1);
  assert.equal(next.organization.token, undefined);
});
