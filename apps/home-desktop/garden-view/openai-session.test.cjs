// Exercise the bundled Home owner. No transport here can talk to a real account.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { join } = require('node:path');
const runtime = process.env.HOME_RUNTIME;
const { startHome } = require(join(runtime, 'home.cjs'));
const plan = { op: 'models', provider: 'chatgpt', confirm: true };
const key = { ...plan, provider: 'openai', apiKey: 'sk-test-ONLY-fixture-key' };
const model = 'gpt-test';
const message = {
  op: 'send',
  provider: plan.provider,
  model,
  name: 'Pond',
  prompt: 'What grows here?',
  confirm: true,
};
const end = { op: 'off' };
const ref = ({ id, revision }) => ({ topicId: id, revision });
async function fixture(t) {
  const root = fs.mkdtempSync(
    join(require('node:os').tmpdir(), 'home-openai-test-'),
  );
  let app;
  const client = {
    signIn: t.mock.fn(async ({ hostId, openBrowser, registration }) => {
      openBrowser('https://auth.openai.com/api/accounts/authorize?test');
      return {
        provider: 'chatgpt',
        hostId,
        clientId: registration?.clientId || 'client_A',
        subject: 'user_1',
        email: 'person@example.test',
        accessToken: 'opaque-access',
        refreshToken: 'opaque-refresh',
        expiresAt: Date.now() + 3600000,
      };
    }),
    discoverModels: t.mock.fn(async ({ onDisplayName }) => {
      onDisplayName(model, 'Apple Iris');
      return [model];
    }),
    streamChat: t.mock.fn(async ({ onText }) => {
      onText('Iris');
      return 'Iris';
    }),
    revoke: t.mock.fn(async () => true),
  };
  const localInference = {
    discoverModels: t.mock.fn(async () => ['local']),
    streamChat: t.mock.fn(async () => 'local-only'),
  };
  const session = {
    root,
    client,
    localInference,
    access: 'drafts',
    chat: (...args) => app.chat(...args),
    async companion(input) {
      const url = new URL(app.url);
      const response = await fetch(url.origin + '/api/gyro', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + url.hash.slice(1),
          Origin: url.origin,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(input),
      });
      assert.equal(response.status, 200);
      return response.json();
    },
    read: () => app.request({ op: 'read', windowed: true }),
    request: (packet) => app.request({ ...packet, windowed: true }),
    gyro: (...args) => app.gyro(...args),
    async restart(enabled = true) {
      await app?.close();
      app = await startHome(runtime, root, {
        localInference,
        access: () => session.access,
        personalOpenAI:
          enabled === 'native'
            ? true
            : enabled === 'native-device'
              ? { device: true }
              : enabled && { client, device: enabled === 'device' },
      });
    },
    async choose(packet = plan) {
      const result = await app.chat(packet);
      assert.deepEqual(result.models, [model]);
      assert.deepEqual(result.names, ['Apple Iris']);
      const login = await app.chat({
        op: 'connect',
        provider: packet.provider,
        model,
      });
      assert.ok(login.connected && login.cloud);
      return result;
    },
  };
  t.after(async () => {
    await app?.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  await session.restart();
  return session;
}

test('personal sign-in requires a private desktop and never enables Files tags or background inference', async (t) => {
  const f = await fixture(t);
  const { chat, client } = f;
  await f.restart(false);
  for (const packet of [plan, key, { op: 'accounts' }])
    assert.ok((await chat(packet)).error);
  await f.restart();
  f.access = 'off';
  for (const packet of [plan, key, { op: 'accounts' }])
    assert.match((await chat(packet)).error, /AI is off/);
  f.access = 'search';
  for (const packet of [
    { ...plan, confirm: false },
    { ...key, confirm: false },
    { ...key, apiKey: 'invalid' },
    { ...plan, registrationId: 'unknown' },
  ])
    assert.ok((await chat(packet)).error);
  assert.equal(client.signIn.mock.callCount(), 0);
  assert.equal(client.discoverModels.mock.callCount(), 0);
  const parts = [];
  const login = await chat(plan, (p) => parts.push(p));
  assert.ok(login.firstUse);
  assert.equal(parts.length, 1);
  assert.match(parts[0].authorizeOpenAI, /^https:\/\/auth.openai.com/);
  assert.ok((await chat({ op: 'connect', provider: 'openai', model })).error);
  assert.ok((await chat({ op: 'connect', provider: 'chatgpt', model })).cloud);
  for (const packet of [
    { ...message, confirm: false },
    { ...message, provider: 'openai' },
    { op: 'suggestTags' },
    { op: 'organizeImport' },
    key,
  ]) {
    assert.ok((await chat(packet)).error);
  }
  assert.equal(client.streamChat.mock.callCount(), 0);
  const reply = await chat(message, (p) => parts.push(p));
  assert.deepEqual(reply.topic.turns, [message.prompt, 'Iris']);
  assert.deepEqual(parts[1], { delta: 'Iris' });
  const follow = await chat({
    ...message,
    ...ref(reply.topic),
    prompt: 'When?',
  });
  assert.equal(follow.topic.turns.length, 4);
  assert.doesNotMatch(
    JSON.stringify([login, reply, follow, parts]),
    /opaque-|user_1|client_A|urn:uuid/,
  );
  assert.equal((await chat(end)).connected, false);
  assert.equal(client.revoke.mock.callCount(), 1);
  assert.ok((await chat(message)).error);
  assert.equal(f.localInference.streamChat.mock.callCount(), 0);
});

const project = {
  ...key,
  apiKey: 'sk-proj-test-ONLY-fixture-key',
  confirmDevice: true,
};
const deviceMessage = {
  ...message,
  provider: 'openai',
  confirmDevice: true,
};

test('a shared Home requires a project key and approval for each message and its history', async (t) => {
  const f = await fixture(t);
  const { chat, client } = f;
  await f.restart('device');
  for (const packet of [
    { op: 'accounts' },
    { ...project, provider: 'chatgpt' },
    { ...project, registrationId: 'saved' },
    { ...project, another: true },
    { ...project, apiKey: key.apiKey },
    { ...project, confirm: false },
    { ...project, confirmDevice: false },
  ])
    assert.ok((await chat(packet)).error);
  assert.equal(client.signIn.mock.callCount(), 0);
  assert.equal(client.discoverModels.mock.callCount(), 0);
  await f.choose(project);
  for (const packet of [
    { ...deviceMessage, confirm: false },
    { ...deviceMessage, confirmDevice: false },
    { ...deviceMessage, createFiles: true },
  ])
    assert.ok((await chat(packet)).error);
  assert.equal(client.streamChat.mock.callCount(), 0);
  const first = await chat(deviceMessage);
  assert.deepEqual(first.topic.turns, [message.prompt, 'Iris']);
  const again = { ...deviceMessage, ...ref(first.topic), prompt: 'When?' };
  assert.ok((await chat(again)).error);
  const approved = { ...again, shareHistory: true };
  assert.ok((await chat({ ...approved, confirmDevice: false })).error);
  assert.equal(client.streamChat.mock.callCount(), 1);
  const second = await chat(approved);
  assert.deepEqual(second.topic.turns, [...first.topic.turns, 'When?', 'Iris']);
  assert.ok((await chat({ ...again, ...ref(second.topic) })).error);
  const draft = await chat({
    op: 'draftReply',
    confirm: true,
    ...ref(second.topic),
  });
  await chat({ ...end, keepNote: true });
  const { revision } = await f.read();
  assert.equal((await f.gyro(draft.draftIntent, revision)).description, 'Iris');
  assert.ok((await f.gyro(draft.draftIntent, revision)).error);
  assert.ok((await chat(deviceMessage)).error);
  assert.equal(client.streamChat.mock.callCount(), 2);
  assert.equal(f.localInference.streamChat.mock.callCount(), 0);
  await f.restart('device');
  assert.ok((await chat(deviceMessage)).error);
  assert.deepEqual(await chat({ op: 'history' }), second);
  for (const name of fs
    .readdirSync(f.root)
    .filter((n) => n.startsWith('files.db')))
    assert.equal(
      fs.readFileSync(join(f.root, name)).includes(project.apiKey),
      false,
    );
});

test('discarding a project conversation leaves the shared screen blank until an explicit choice', async (t) => {
  const f = await fixture(t);
  await f.restart('device');
  await f.choose(project);
  const first = await f.chat(deviceMessage);
  const second = await f.chat({
    ...deviceMessage,
    name: 'Fern',
    prompt: 'How tall?',
  });
  const removed = await f.chat({
    op: 'delete',
    ...ref(second.topic),
    confirm: true,
  });
  const blank = { topics: first.topics, topic: null };
  assert.deepEqual(removed, blank);
  assert.deepEqual(await f.chat({ op: 'history' }), blank);
  assert.deepEqual(
    await f.chat({ op: 'history', topicId: first.topic.id }),
    first,
  );
  const [entry] = (await f.chat({ op: 'trashed' })).trashed;
  const restored = await f.chat({
    op: 'restoreTopic',
    ...ref(entry),
    confirm: true,
  });
  assert.deepEqual(restored.topic.turns, second.topic.turns);
  assert.ok((await f.chat({ ...deviceMessage, ...ref(restored.topic) })).error);
  assert.equal(f.client.streamChat.mock.callCount(), 2);
});

test('a full history rejects new conversations before any billable request', async (t) => {
  const f = await fixture(t);
  await f.restart('device');
  await f.choose(project);
  let saved;
  for (let i = 0; i < 100; i++) {
    saved = await f.chat({ ...deviceMessage, name: 'Pond ' + i });
    assert.ifError(saved.error);
  }
  assert.match((await f.chat(deviceMessage)).error, /make room/);
  assert.equal(f.client.streamChat.mock.callCount(), 100);
  assert.ok(
    (
      await f.chat({
        ...deviceMessage,
        ...ref(saved.topic),
        shareHistory: true,
      })
    ).topic,
  );
  assert.equal(f.client.streamChat.mock.callCount(), 101);
});

test('a device key expires after five idle minutes even without a UI disconnect', async (t) => {
  const f = await fixture(t);
  await f.restart('device');
  f.access = 'off';
  assert.match((await f.chat(project)).error, /AI is off/);
  assert.equal(f.client.discoverModels.mock.callCount(), 0);
  f.access = 'drafts';
  await f.choose(project);
  const later = performance.now() + 300001;
  t.mock.method(performance, 'now', () => later);
  assert.match((await f.chat(deviceMessage)).error, /session ended/);
  assert.ok((await f.chat(deviceMessage)).error);
  assert.equal(f.client.streamChat.mock.callCount(), 0);
});

test('per-profile registration survives restart, holds no secrets and cannot silently change identity or workspace', async (t) => {
  const f = await fixture(t);
  const { client, chat } = f;
  const first = await f.choose();
  await chat(message);
  await f.restart();
  assert.ok((await chat(message)).error);
  const original = (await chat({ op: 'accounts' })).accounts[0];
  assert.equal(first.account, original.label);
  assert.deepEqual(Object.keys(original).sort(), ['id', 'label']);
  const second = await f.choose({ ...plan, registrationId: original.id });
  assert.equal(second.firstUse, false);
  assert.equal(second.account, original.label);
  const [initial, returning] = client.signIn.mock.calls.map(
    (c) => c.arguments[0],
  );
  assert.match(initial.hostId, /^urn:uuid:/);
  assert.equal(initial.hostId, returning.hostId);
  assert.deepEqual(returning.registration, {
    clientId: 'client_A',
    subject: 'user_1',
  });
  await chat(end);
  const auth = await client.signIn.mock.calls[0].result;
  client.signIn.mock.mockImplementationOnce(async () => ({
    ...auth,
    subject: 'different',
  }));
  assert.ok((await chat(plan)).error);
  client.signIn.mock.mockImplementationOnce(async () => ({
    ...auth,
    clientId: 'client_B',
  }));
  assert.ok((await chat(plan)).error);
  client.signIn.mock.mockImplementationOnce(async () => ({
    ...auth,
    clientId: 'client_B',
  }));
  const other = await f.choose({ ...plan, another: true });
  assert.notEqual(other.account, first.account);
  assert.equal((await chat({ op: 'accounts' })).accounts.length, 2);
  await chat(end);
  await f.choose(key);
  await chat({ ...message, provider: 'openai' });
  await f.restart();
  assert.ok((await chat({ ...message, provider: 'openai' })).error);
  for (const name of fs
    .readdirSync(f.root)
    .filter((n) => n.startsWith('files.db'))) {
    const data = fs.readFileSync(join(f.root, name));
    for (const secret of ['opaque-access', 'opaque-refresh', key.apiKey])
      assert.equal(data.includes(secret), false);
  }
});

test('switching billing paths requires approval for existing context, preserving local-only history', async (t) => {
  const f = await fixture(t),
    { client, chat } = f;
  await chat({ op: 'models', provider: 'ollama' });
  await chat({ op: 'connect', provider: 'ollama', model: 'local' });
  const saved = await chat({ ...message, provider: 'ollama', model: 'local' });
  await chat(end);
  await f.choose(key);
  const packet = { ...message, ...ref(saved.topic), provider: 'openai' };
  assert.match((await chat(packet)).error, /Approve sharing/);
  assert.equal(client.streamChat.mock.callCount(), 0);
  const shared = await chat({ ...packet, shareHistory: true });
  assert.ok(shared.topic.id);
  const [{ credential, messages }] = client.streamChat.mock.calls[0].arguments;
  assert.equal(credential.accessToken, key.apiKey);
  assert.equal(messages[2].content, 'local-only');
  await chat(end);
  assert.equal(client.revoke.mock.callCount(), 0);
  await f.choose();
  assert.match(
    (await chat({ ...message, ...ref(shared.topic) })).error,
    /Approve sharing/,
  );
  assert.equal(client.streamChat.mock.callCount(), 1);
  await chat(message);
  assert.equal(client.streamChat.mock.calls[1].arguments[0].messages.length, 2);
});

test('disconnect stops an in-flight personal turn, reports failed revocation and keeps the partial answer out of history', async (t) => {
  const f = await fixture(t),
    { client, chat } = f;
  await f.choose();
  const { promise, resolve } = Promise.withResolvers();
  client.streamChat.mock.mockImplementationOnce(async ({ signal, onText }) => {
    onText('Partial');
    resolve();
    await new Promise((done) =>
      signal.addEventListener('abort', done, { once: true }),
    );
    onText('Late');
    return 'Partial Late';
  });
  client.revoke.mock.mockImplementationOnce(async () => false);
  const chunks = [];
  const sending = chat(message, (part) => chunks.push(part));
  await promise;
  assert.match((await chat(end)).warning, /not confirmed/);
  assert.match((await sending).error, /Stopped/);
  assert.deepEqual(chunks, [{ delta: 'Partial' }]);
  assert.deepEqual((await chat({ op: 'history' })).topics, []);
  assert.ok((await chat(message)).error);
});

test('failed sign-in or API replies never expose diagnostics or switch providers', async (t) => {
  const f = await fixture(t),
    { client, chat } = f;
  client.signIn.mock.mockImplementationOnce(async () => {
    throw Error('private provider secret');
  });
  assert.match((await chat(plan)).error, /Unable to connect/);
  assert.equal(client.discoverModels.mock.callCount(), 0);
  await f.choose();
  client.streamChat.mock.mockImplementationOnce(async () => {
    throw Error(key.apiKey);
  });
  assert.match((await chat(message)).error, /Unable to connect/);
  assert.equal(f.localInference.streamChat.mock.callCount(), 0);
  assert.equal(client.streamChat.mock.callCount(), 1);
  assert.deepEqual((await chat({ op: 'history' })).topics, []);
});

test('only an approved prompt can renew a plan and disconnect revokes the rotated token', async (t) => {
  const f = await fixture(t),
    { chat, client } = f;
  const { promise: started, resolve: begin } = Promise.withResolvers();
  const { promise, resolve } = Promise.withResolvers();
  client.refresh = t.mock.fn(async (credential) => {
    begin();
    await promise;
    return {
      ...credential,
      refreshToken: 'replacement',
      expiresAt: Date.now() + 3600000,
    };
  });
  await f.choose();
  const original = await client.signIn.mock.calls[0].result;
  original.expiresAt = Date.now() - 1;
  await chat({ op: 'history' });
  await chat({ ...message, confirm: false });
  assert.equal(client.refresh.mock.callCount(), 0);
  const sending = chat(message);
  await started;
  const disconnecting = chat(end);
  resolve();
  assert.match((await sending).error, /Stopped/);
  assert.equal((await disconnecting).connected, false);
  assert.equal(
    client.revoke.mock.calls[0].arguments[0].refreshToken,
    'replacement',
  );
  assert.equal(client.streamChat.mock.callCount(), 0);
});

test('renewal checks current permission again before sending, terminal errors stop the session', async (t) => {
  const f = await fixture(t),
    { chat, client } = f;
  await f.choose();
  const original = await client.signIn.mock.calls[0].result;
  original.expiresAt = Date.now() - 1;
  client.refresh = t.mock.fn(async (credential) => {
    f.access = 'off';
    return {
      ...credential,
      accessToken: 'new-token',
      expiresAt: Date.now() + 3600000,
    };
  });
  assert.match((await chat(message)).error, /AI is off/);
  assert.equal(client.streamChat.mock.callCount(), 0);
  f.access = 'search';
  await chat(end);
  await f.choose();
  (await client.signIn.mock.calls[1].result).expiresAt = Date.now() - 1;
  client.refresh.mock.mockImplementationOnce(async () => {
    throw Object.assign(Error('private'), { terminal: true });
  });
  for (let i = 0; i < 2; i++)
    assert.match((await chat(message)).error, /Unable to connect/);
  assert.equal(client.refresh.mock.callCount(), 2);
  assert.equal(client.streamChat.mock.callCount(), 0);
});

function mockProviderDecline(t, code, status) {
  const { EventEmitter } = require('node:events');
  const { Readable } = require('node:stream');
  const calls = [];
  t.mock.method(require('node:https'), 'request', (options, callback) => {
    const req = new EventEmitter();
    req.end = (body) => {
      calls.push({ options, body });
      const discovery = options.path === '/v1/models';
      const payload = discovery
        ? { data: [{ id: model }] }
        : {
            error: {
              code,
              message: 'private diagnostic',
            },
          };
      callback(
        Object.assign(Readable.from([Buffer.from(JSON.stringify(payload))]), {
          statusCode: discovery ? 200 : status,
          headers: { 'content-type': 'application/json' },
        }),
      );
    };
    return req;
  });
  return calls;
}

test('bundled desktop API key uses the OpenAI endpoint and suspends on quota without rerouting', async (t) => {
  const f = await fixture(t);
  await f.restart('native');
  const calls = mockProviderDecline(t, 'insufficient_quota', 429);
  const result = await f.chat(key);
  assert.deepEqual(result.models, [model]);
  assert.equal(
    (await f.chat({ op: 'connect', provider: 'openai', model })).cloud,
    true,
  );
  for (let i = 0; i < 2; i++)
    assert.match(
      (await f.chat({ ...message, provider: 'openai' })).error,
      /API quota/,
    );
  assert.deepEqual(
    calls.map(({ options }) => options.path),
    ['/v1/models', '/v1/responses'],
  );
  for (const { options } of calls) {
    assert.equal(options.hostname, 'api.openai.com');
    assert.equal(options.headers.Authorization, 'Bearer ' + key.apiKey);
  }
  const body = JSON.parse(calls[1].body);
  assert.equal(body.store, false);
  assert.equal(body.stream, true);
  assert.deepEqual(body.input, [{ role: 'user', content: message.prompt }]);
  assert.equal(f.localInference.streamChat.mock.callCount(), 0);
});

test('a completed ChatGPT answer becomes a one-time editable Note draft only on request', async (t) => {
  const f = await fixture(t);
  await f.choose();
  const { topic } = await f.chat(message);
  const draft = { op: 'draftReply', confirm: true, ...ref(topic) };
  assert.ok((await f.chat({ ...draft, confirm: false })).error);
  assert.ok((await f.chat({ ...draft, revision: 'stale' })).error);
  const { draftIntent } = await f.chat(draft);
  assert.match(draftIntent, /^reply:/);
  assert.doesNotMatch(draftIntent, /Iris|Pond/);
  const { rows, revision } = await f.read();
  const note = await f.gyro(draftIntent, revision);
  assert.equal(note.description, 'Iris');
  assert.equal(note.title, 'Pond');
  assert.ok((await f.gyro(draftIntent, revision)).error);
  assert.equal((await f.read()).rows.length, rows.length);
  const save = {
    op: 'confirmGyro',
    revision,
    id: rows[0].id,
    value: {
      token: note.token,
      garden: false,
      title: 'Iris notes',
      description: note.description + ' garden',
    },
  };
  assert.ifError((await f.request(save)).error);
  assert.ok((await f.request(save)).error);
  await f.restart();
  const stored = (await f.read()).rows.find(
    (row) => row.title === 'Iris notes',
  );
  assert.equal(stored.description, 'Iris garden');
  assert.equal(f.client.streamChat.mock.callCount(), 1);
  await f.choose();
  const other = await f.chat(draft);
  await f.chat(end);
  assert.ok((await f.gyro(other.draftIntent, (await f.read()).revision)).error);
});

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);
const citation = {
  containerId: 'cntr_42',
  fileId: 'cfile_abc',
  filename: 'Iris.png',
};
async function filesTurn(f) {
  await f.choose(key);
  f.client.streamChat.mock.mockImplementationOnce(async ({ onFiles }) => {
    onFiles([citation, { ...citation, filename: '../x.pdf' }]);
    return 'Created Iris.';
  });
  const result = await f.chat({
    ...message,
    provider: 'openai',
    createFiles: true,
  });
  assert.ifError(result.error);
  assert.deepEqual(
    result.files.map((x) => x.filename),
    ['Iris.png'],
  );
  assert.doesNotMatch(JSON.stringify(result), /cntr_|cfile_/);
  return {
    op: 'saveFile',
    ...ref(result.topic),
    confirm: true,
    token: result.files[0].token,
  };
}
test('Companion chat preserves pending desktop files only while their answer is current', async (t) => {
  const f = await fixture(t);
  f.client.downloadFile = t.mock.fn(async ({ write }) => write(png));
  const send = async (topicId, revision) => {
    const { session } = await f.companion({ op: 'list' });
    const reply = await f.companion({
      op: 'send', session, topicId, revision, text: 'What else?', share: true,
    });
    assert.ifError(reply.error);
    assert.equal(reply.files, undefined);
    return reply.topic;
  };
  const save = await filesTurn(f);
  const separate = await send('', '');
  assert.notEqual(separate.id, save.topicId);
  assert.deepEqual(await f.chat(save), { savedFile: 'Iris.png' });
  assert.ok((await f.chat(save)).error);

  await f.chat(end);
  const stale = await filesTurn(f);
  const updated = await send(stale.topicId, stale.revision);
  assert.equal(updated.id, stale.topicId);
  assert.notEqual(updated.revision, stale.revision);
  assert.ok((await f.chat(stale)).error);
  assert.equal(f.client.downloadFile.mock.callCount(), 1);
});

test('a generated original survives restart and exports byte for byte without a second provider call', async (t) => {
  const f = await fixture(t);
  const save = await filesTurn(f);
  const destination = fs.mkdtempSync(
    join(require('node:os').tmpdir(), 'export-gyro-'),
  );
  t.after(() => fs.rmSync(destination, { recursive: true, force: true }));
  f.client.downloadFile = t.mock.fn(
    async ({ write, credential, containerId, fileId }) => {
      assert.equal(credential.accessToken, key.apiKey);
      assert.equal(containerId, citation.containerId);
      assert.equal(fileId, citation.fileId);
      await write(png.subarray(0, 25));
      await write(png.subarray(25));
    },
  );
  for (const invalid of [
    { confirm: false },
    { token: 'no' },
    { topicId: 'wrong' },
    { revision: 'wrong' },
  ])
    assert.ok((await f.chat({ ...save, ...invalid })).error);
  assert.equal(f.client.downloadFile.mock.callCount(), 0);
  assert.deepEqual(
    await f.chat({
      ...save,
      filename: '../../else.png',
      url: 'https://invalid.test',
    }),
    { savedFile: 'Iris.png' },
  );
  assert.ok((await f.chat(save)).error);
  await f.restart();
  assert.ok((await f.chat(save)).error);
  const { rows, revision } = await f.read();
  const found = rows.filter((row) => row.title === 'Iris.png');
  assert.equal(found.length, 1);
  assert.equal(found[0].file, 'original');
  const file = join(destination, 'Iris.png');
  assert.ifError(
    (
      await f.request({
        op: 'export',
        id: found[0].id,
        revision,
        value: require('node:url').pathToFileURL(file).href,
      })
    ).error,
  );
  assert.deepEqual(fs.readFileSync(file), png);
  assert.equal(f.client.downloadFile.mock.callCount(), 1);
  assert.equal(f.client.streamChat.mock.callCount(), 1);
});
test('plan billing, search-only, revoked access, a changed library and cancellation fail closed', async (t) => {
  const f = await fixture(t);
  await f.choose();
  assert.ok((await f.chat({ ...message, createFiles: true })).error);
  assert.equal(f.client.streamChat.mock.callCount(), 0);
  await f.chat(end);
  const save = await filesTurn(f);
  f.access = 'search';
  f.client.downloadFile = t.mock.fn(async () => {});
  assert.ok((await f.chat(save)).error);
  assert.equal(f.client.downloadFile.mock.callCount(), 0);
  f.access = 'drafts';
  for (const action of [
    async () => {
      f.access = 'off';
    },
    () => f.chat({ op: 'cancel', target: 45 }),
    async () => {
      const { revision, rows } = await f.read();
      assert.ifError(
        (
          await f.request({
            op: 'create',
            revision,
            id: rows[0].id,
            value: {
              garden: false,
              title: 'Manual',
              description: 'Still here.',
            },
          })
        ).error,
      );
    },
  ]) {
    f.client.downloadFile.mock.mockImplementationOnce(async ({ write }) => {
      await write(png);
      await action();
    });
    assert.ok((await f.chat({ ...save, id: 45 })).error);
    f.access = 'drafts';
    assert.ok(
      !(await f.read()).rows.some((row) => row.title === citation.filename),
    );
  }
  assert.equal(f.client.downloadFile.mock.callCount(), 3);
  await f.chat(end);
  assert.ok((await f.chat(save)).error);
});

test('local document export works with ChatGPT plan and makes no additional inference or hosted tool call', async (t) => {
  const f = await fixture(t);
  await f.choose();
  const { topic } = await f.chat(message);
  const request = {
    op: 'exportReply',
    ...ref(topic),
    confirm: true,
    filename: 'My slides.pptx',
  };
  for (const bad of [
    { confirm: false },
    { revision: 'old' },
    { filename: '../oops.pptx' },
    { filename: 'Report.exe' },
    { filename: 'Report.pdf', pdf: png.toString('base64') },
  ]) {
    assert.ok((await f.chat({ ...request, ...bad })).error);
  }
  f.access = 'search';
  assert.ok((await f.chat(request)).error);
  f.access = 'drafts';
  assert.deepEqual(await f.chat(request), { savedFile: request.filename });
  const rows = (await f.read()).rows.filter((r) => r.file === 'original');
  assert.deepEqual(
    rows.map((row) => row.title),
    [request.filename],
  );
  assert.equal(f.client.streamChat.mock.callCount(), 1);
  assert.equal(
    f.client.streamChat.mock.calls[0].arguments[0].onFiles,
    undefined,
  );
  const history = await f.chat({ op: 'history' });
  assert.deepEqual(history.topic.turns, [message.prompt, 'Iris']);
});

test('a device timeout aborts a stalled project turn and keeps the last complete conversation across restart', async (t) => {
  const f = await fixture(t);
  await f.restart('device');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await f.choose(project);
  const first = await f.chat(deviceMessage);
  const next = {
    ...deviceMessage,
    ...ref(first.topic),
    prompt: 'Again?',
    shareHistory: true,
  };
  const waiting = Promise.withResolvers();
  const release = Promise.withResolvers();
  const chunks = [];
  f.client.streamChat.mock.mockImplementationOnce(
    async ({ onText, signal }) => {
      onText('Private fragment');
      waiting.resolve(signal);
      await release.promise;
      onText('Late');
      return 'Late';
    },
  );
  const pending = f.chat(next, (part) => chunks.push(part));
  const signal = await waiting.promise;
  t.mock.timers.tick(300000);
  release.resolve();
  const result = await pending;
  assert.equal(signal.aborted, true);
  assert.equal(result.deviceSessionEnded, true);
  assert.match(result.error, /session ended/);
  assert.deepEqual(chunks, [{ delta: 'Private fragment' }]);
  assert.ok((await f.chat(next)).error);
  assert.equal(f.client.streamChat.mock.callCount(), 2);
  t.mock.timers.reset();
  await f.restart('device');
  assert.deepEqual(await f.chat({ op: 'history' }), first);
  await f.choose(project);
  assert.ok((await f.chat({ ...next, shareHistory: false })).error);
  assert.deepEqual((await f.chat(next)).topic.turns, [
    ...first.topic.turns,
    'Again?',
    'Iris',
  ]);
});

test('sleep and AI Off end a device connection even before the idle timer fires', async (t) => {
  const f = await fixture(t);
  await f.restart('device');
  await f.choose(project);
  const first = await f.chat(deviceMessage);
  const next = { ...deviceMessage, ...ref(first.topic), shareHistory: true };
  const now = Date.now();
  const clock = t.mock.method(Date, 'now', () => now + 301000);
  const slept = await f.chat(next);
  clock.mock.restore();
  assert.equal(slept.deviceSessionEnded, true);
  assert.equal(f.client.streamChat.mock.callCount(), 1);
  await f.choose(project);
  f.access = 'off';
  const denied = await f.chat(next);
  assert.match(denied.error, /AI is off/);
  assert.equal(denied.deviceSessionEnded, true);
  f.access = 'drafts';
  assert.ok((await f.chat(next)).error);
  assert.equal(f.client.streamChat.mock.callCount(), 1);
  assert.deepEqual(await f.chat({ op: 'history' }), first);
});

test('timeout during project discovery rejects late results and requires new device consent', async (t) => {
  const f = await fixture(t);
  await f.restart('device');
  let clock;
  f.client.discoverModels.mock.mockImplementationOnce(async () => {
    // Advance from discovery itself, after the session has recorded activity.
    const later = performance.now() + 300001;
    clock = t.mock.method(performance, 'now', () => later);
    return [model];
  });
  const late = await f.chat(project);
  clock.mock.restore();
  assert.equal(late.deviceSessionEnded, true);
  assert.equal(late.models, undefined);
  assert.ok((await f.chat({ op: 'connect', provider: 'openai', model })).error);
  await f.choose(project);
  assert.ok((await f.chat(deviceMessage)).topic);
});

test('idle expiry invalidates a private reply draft before a delayed Save and leaves the next local session alone', async (t) => {
  const f = await fixture(t);
  await f.restart('device');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await f.choose(project);
  const first = await f.chat(deviceMessage);
  const draft = await f.chat({
    op: 'draftReply',
    confirm: true,
    ...ref(first.topic),
  });
  assert.ok(draft.draftIntent);
  t.mock.timers.tick(300001);
  await f.chat({ ...end, keepNote: true });
  const { revision } = await f.read();
  assert.ok((await f.gyro(draft.draftIntent, revision)).error);
  await f.choose(project);
  await f.chat(end);
  await f.chat({ op: 'models', provider: 'ollama' });
  const local = { provider: 'ollama', model: 'local' };
  assert.ok((await f.chat({ op: 'connect', ...local })).connected);
  t.mock.timers.tick(300001);
  assert.ok((await f.chat({ ...message, ...local })).topic);
  assert.equal(f.client.streamChat.mock.callCount(), 1);
  t.mock.timers.reset();
});

test('revoked project key clears the device session without replaying a saved conversation', async (t) => {
  const f = await fixture(t);
  await f.restart('device');
  await f.choose(project);
  const first = await f.chat(deviceMessage);
  const calls = mockProviderDecline(t, 'invalid_api_key', 401);
  await f.restart('native-device');
  const login = await f.chat(project);
  assert.deepEqual(login.models, [model]);
  assert.ok((await f.chat({ op: 'connect', provider: 'openai', model })).cloud);
  const next = {
    ...deviceMessage,
    ...ref(first.topic),
    prompt: 'Next?',
    shareHistory: true,
  };
  const denied = await f.chat(next);
  assert.equal(denied.deviceSessionEnded, true);
  assert.match(denied.error, /Check your OpenAI API key/);
  assert.doesNotMatch(JSON.stringify(denied), /diagnostic|fixture|grows here/);
  assert.ok((await f.chat(next)).error);
  assert.deepEqual(await f.chat({ op: 'history' }), first);
  assert.deepEqual(
    calls.map(({ options }) => options.path),
    ['/v1/models', '/v1/responses'],
  );
  assert.equal(f.localInference.streamChat.mock.callCount(), 0);
});

test('a declined request does not keep a device key alive, but a successful foreground request does', async (t) => {
  const f = await fixture(t);
  await f.restart('device');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await f.choose(project);
  t.mock.timers.tick(295000);
  assert.ok((await f.chat({ ...deviceMessage, confirm: false })).error);
  t.mock.timers.tick(5001);
  assert.ok((await f.chat(deviceMessage)).deviceSessionEnded);
  assert.equal(f.client.streamChat.mock.callCount(), 0);
  await f.choose(project);
  t.mock.timers.tick(295000);
  await f.chat({ op: 'history' });
  t.mock.timers.tick(5001);
  assert.ok((await f.chat(deviceMessage)).topic);
  assert.equal(f.client.streamChat.mock.callCount(), 1);
  t.mock.timers.reset();
});
