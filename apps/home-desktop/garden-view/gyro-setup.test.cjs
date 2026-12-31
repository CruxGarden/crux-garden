const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const runtime = process.env.HOME_RUNTIME;
const { startHome } = require(join(runtime, 'home.cjs'));
const model = 'qwen2.5-0.5b';
const provider = 'managed';
const inspect = { op: 'localSetup' };
const activate = { op: 'prepareLocal', confirm: true, download: true, model };
const connect = { op: 'connect', provider, model };
const send = {
  op: 'send',
  provider,
  model,
  name: 'Lake',
  prompt: 'What grows here?',
};

async function fixture(t, access = () => 'drafts') {
  const dir = fs.mkdtempSync(join(tmpdir(), 'home-device-setup-'));
  const activity = [];
  let home,
    installed = false;
  const managedLocal = {
    available: () => true,
    weights: {
      async inspect() {
        return {
          models: [
            {
              id: model,
              name: 'Small',
              bytes: 100,
              installed,
              canInstall: true,
            },
          ],
          freeBytes: 400,
          ramBytes: 1024,
        };
      },
      async prepare({ model: id, download, signal, onProgress, onVerified }) {
        signal.throwIfAborted();
        activity.push(download ? 'download' : 'reuse');
        assert.equal(id, model);
        installed = true;
        onProgress({ stage: 'verify', bytes: 100, total: 100 });
        await onVerified(41);
      },
    },
    createEngine: () => ({
      async start({ fd, model: id, signal }) {
        signal.throwIfAborted();
        assert.equal(fd, 41);
        assert.equal(id, model);
        activity.push('started');
      },
      async streamChat({ onText }) {
        activity.push('turn');
        onText('Iris');
        return 'Iris';
      },
      async close() {
        activity.push('closed');
      },
    }),
  };
  async function restart(options = { managedLocal }) {
    await home?.close();
    home = await startHome(runtime, dir, { access, ...options });
  }
  t.after(async () => {
    await home?.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  await restart();
  return {
    managedLocal,
    restart,
    activity,
    chat: (...args) => home.chat(...args),
  };
}

test('setup requires a fresh native review and never accepts a server, path, model or download override', async (t) => {
  const { activity, chat, managedLocal, restart } = await fixture(t);
  assert.ok((await chat(activate)).error);
  assert.ok((await chat({ op: 'models', provider })).error);
  for (const change of [
    { model: 'other' },
    { download: false },
    { path: '/tmp/other' },
    { url: 'https://example.invalid' },
    { confirm: 1 },
    { provider: 'ollama' },
  ]) {
    assert.ok((await chat(inspect)).setup);
    assert.ok((await chat({ ...activate, ...change })).error);
    assert.ok((await chat(activate)).error);
  }
  await chat(inspect);
  await chat({ op: 'off' });
  assert.ok((await chat(activate)).error);
  await chat(inspect);
  managedLocal.available = () => false;
  assert.equal(
    (await chat(activate)).error,
    'Local AI unavailable. Update the system and retry.',
  );
  assert.ok((await chat(connect)).error);
  await restart({});
  assert.ok((await chat(inspect)).error);
  assert.deepEqual(activity, []);
});

test('private setup streams progress, preserves named history and reconnects offline without a second download', async (t) => {
  const { chat, activity, restart } = await fixture(t);
  const { setup } = await chat(inspect);
  assert.equal(setup.models[0].installed, false);
  assert.deepEqual(activity, []);
  const events = [];
  assert.deepEqual(await chat(activate, (e) => events.push(e)), {
    models: [model],
    names: ['Small'],
  });
  assert.deepEqual(
    events.map((e) => e.progress.stage),
    ['verify', 'start'],
  );
  assert.doesNotMatch(JSON.stringify(events), /private/);
  assert.ok((await chat(send)).error);
  assert.ok((await chat(connect)).connected);
  assert.ok((await chat(inspect)).error);
  const { topic } = await chat(send);
  assert.deepEqual(topic.turns, [send.prompt, 'Iris']);
  await restart();
  assert.ok((await chat(send)).error);
  assert.equal((await chat(inspect)).setup.models[0].installed, true);
  assert.ok((await chat(activate)).error);
  await chat(inspect);
  assert.ok((await chat({ ...activate, download: false })).models);
  assert.deepEqual((await chat(connect)).topic, topic);
  await chat({ op: 'off' });
  assert.ok((await chat(send)).error);
  assert.deepEqual(activity, [
    'download',
    'started',
    'turn',
    'closed',
    'reuse',
    'started',
    'closed',
  ]);
});

test('AI Off and cancelled preparation cannot start a model, and a late completion cannot authorize a retry', async (t) => {
  let permission = 'off';
  const { chat, activity, managedLocal } = await fixture(t, () => permission);
  assert.match((await chat(inspect)).error, /off/);
  permission = 'drafts';
  const { promise, resolve } = Promise.withResolvers();
  const entered = Promise.withResolvers();
  managedLocal.weights.prepare = async () => {
    entered.resolve();
    await promise;
    return '/private/model.gguf';
  };
  await chat(inspect);
  const pending = chat({ ...activate, id: 42 });
  await entered.promise;
  await chat({ op: 'cancel', target: 42 });
  resolve();
  assert.match((await pending).error, /Stopped/);
  assert.ok((await chat(activate)).error);
  assert.ok((await chat(connect)).error);
  assert.deepEqual(activity, ['closed']);
});

test('a recovered setup is offline only and needs a new review before retrying a download', async (t) => {
  const { chat, activity, managedLocal } = await fixture(t);
  const read = managedLocal.weights.inspect;
  managedLocal.weights.inspect = async () => {
    const info = await read();
    Object.assign(info.models[0], { recoverable: true, canInstall: false });
    return info;
  };
  await chat(inspect);
  assert.ok((await chat(activate)).error);
  assert.deepEqual(activity, []);
  await chat(inspect);
  assert.ok((await chat({ ...activate, download: false })).models);
  assert.deepEqual(activity, ['reuse', 'started']);
});

test('repair needs the reviewed damaged copy and never authorizes a download', async (t) => {
  let permission = 'drafts';
  const { chat, activity, managedLocal } = await fixture(t, () => permission);
  const remove = {
    op: 'removeDamaged',
    model,
    repair: 'test-ticket',
    confirm: true,
  };
  const weights = managedLocal.weights;
  const inspectInventory = weights.inspect;
  let damaged = true;
  weights.inspect = async () => {
    const info = await inspectInventory();
    if (damaged)
      Object.assign(info.models[0], {
        repair: remove.repair,
        canInstall: false,
      });
    return info;
  };
  weights.removeDamaged = async ({
    beforeRemove,
    model: id,
    repair,
    onProgress,
  }) => {
    assert.equal(id, model);
    assert.equal(repair, remove.repair);
    onProgress({ stage: 'verify', bytes: 100, total: 100 });
    beforeRemove();
    activity.push('removed');
    damaged = false;
  };
  assert.ok((await chat(remove)).error);
  for (const change of [
    { model: 'different' },
    { repair: 'stale' },
    { repair: undefined },
    { download: true },
    { confirm: 1 },
    { path: 'other' },
    { provider: 'managed' },
  ]) {
    await chat(inspect);
    assert.ok((await chat({ ...remove, ...change })).error);
    assert.ok((await chat(remove)).error);
  }
  await chat(inspect);
  await chat({ op: 'off' });
  assert.ok((await chat(remove)).error);
  await chat(inspect);
  assert.ok((await chat(activate)).error);
  await chat(inspect);
  const realNow = Date.now;
  t.mock.method(Date, 'now', () => realNow() + 301000);
  assert.ok((await chat(remove)).error);
  t.mock.restoreAll();
  await chat(inspect);
  assert.ok(
    (
      await chat(remove, () => {
        permission = 'off';
      })
    ).error,
  );
  permission = 'drafts';
  await chat(inspect);
  const cancelled = await chat({ ...remove, id: 28 }, () => {
    void chat({ op: 'cancel', target: 28 });
  });
  assert.match(cancelled.error, /Stopped/);
  assert.ok((await chat(remove)).error);
  assert.deepEqual(activity, []);
  await chat(inspect);
  const events = [];
  const result = await chat(remove, (event) =>
    events.push(event.progress.stage),
  );
  assert.equal(result.setup.models[0].canInstall, true);
  assert.deepEqual(events, ['verify']);
  assert.deepEqual(activity, ['removed']);
  assert.ok((await chat(remove)).error);
  await chat(inspect);
  assert.ok((await chat(activate)).models);
  assert.deepEqual(activity, ['removed', 'download', 'started']);
});
