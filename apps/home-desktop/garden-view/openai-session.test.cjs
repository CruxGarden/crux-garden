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
    async restart(enabled = true) {
      await app?.close();
      app = await startHome(runtime, root, {
        localInference,
        access: () => session.access,
        personalOpenAI: enabled === 'native' ? true : enabled && { client },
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

test('only private desktops can enable cloud chat and explicit consent never enables Files tags or background inference', async (t) => {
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

test('bundled desktop API key uses the OpenAI endpoint and suspends on quota without rerouting', async (t) => {
  const f = await fixture(t);
  await f.restart('native');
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
              code: 'insufficient_quota',
              message: 'private diagnostic',
            },
          };
      callback(
        Object.assign(Readable.from([Buffer.from(JSON.stringify(payload))]), {
          statusCode: discovery ? 200 : 429,
          headers: { 'content-type': 'application/json' },
        }),
      );
    };
    return req;
  });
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
