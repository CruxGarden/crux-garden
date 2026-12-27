// Bundled Home, disposable SQLite profile, synthetic account and byte streams.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { PassThrough, Readable } = require('node:stream');
const runtime = process.env.HOME_RUNTIME;
const { startHome } = require(join(runtime, 'home.cjs'));
const { homeAccount } = require('./home-account.cjs');
const provider = 'garden';
const model = 'garden-included';
const review = { op: 'models', provider, confirm: true };
const choose = { op: 'connect', provider, model };
const message = {
  op: 'send',
  provider,
  model,
  name: 'A local title',
  prompt: 'Fern?',
  confirm: true,
};
const ref = ({ id, revision }) => ({ topicId: id, revision });

function events(text = '🌿 Fern', end = 'end_turn') {
  return [
    { type: 'message_start', message: { role: 'assistant', content: [] } },
    { type: 'ping' },
    {
      type: 'content_block_start',
      index: 0,
      content_block: { type: 'text', text: '' },
    },
    {
      type: 'content_block_delta',
      index: 0,
      delta: { type: 'text_delta', text },
    },
    { type: 'content_block_stop', index: 0 },
    {
      type: 'message_delta',
      delta: { stop_reason: end },
      usage: { output_tokens: 4 },
    },
    { type: 'message_stop' },
  ];
}
function wire(list) {
  return Buffer.from(
    list
      .map(
        (e) =>
          'event: ' + e.type + '\r\ndata: ' + JSON.stringify(e) + '\r\n\r\n',
      )
      .join(''),
  );
}
function response(
  list = events(),
  statusCode = 200,
  type = 'text/event-stream; charset=utf-8',
) {
  const data = wire(list);
  const split = Math.max(1, data.indexOf('🌿') + 2);
  return Object.assign(
    Readable.from([data.subarray(0, split), data.subarray(split)]),
    {
      statusCode,
      headers: { 'content-type': type },
    },
  );
}

async function fixture(t, options = {}) {
  const root = mkdtempSync(join(tmpdir(), 'home-garden-test-'));
  const f = {
    session: { opaque: 'Never send or save this' },
    enabled: true,
    inference: t.mock.fn(async () => response()),
    local: t.mock.fn(async () => 'Local fallback'),
  };
  t.after(async () => {
    await f.home?.close();
    rmSync(root, { recursive: true, force: true });
  });
  f.home = await startHome(runtime, root, {
    access: () => (f.enabled ? 'search' : 'off'),
    personalOpenAI: true,
    localInference: {
      streamChat: f.local,
      discoverModels: async () => ['local'],
    },
    account: { identity: () => f.session, inference: f.inference },
    ...options,
  });
  f.chat = (...args) => f.home.chat(...args);
  f.connect = async () => {
    const display = await f.chat(review);
    assert.deepEqual(display.models, [model]);
    assert.doesNotMatch(JSON.stringify(display), /Never send/);
    assert.ok((await f.chat(choose)).cloud);
  };
  return f;
}

test('included chat requires explicit private desktop consent and a live account', async (t) => {
  for (const options of [
    { device: true },
    { personalOpenAI: false },
    { demo: true },
  ]) {
    const f = await fixture(t, options);
    assert.ok((await f.chat(review)).error);
    assert.equal(f.inference.mock.callCount(), 0);
  }
  const f = await fixture(t);
  f.enabled = false;
  assert.match((await f.chat(review)).error, /AI is off/);
  f.enabled = true;
  const identity = f.session;
  f.session = undefined;
  assert.match((await f.chat(review)).error, /Sign in/);
  f.session = identity;
  for (const packet of [
    choose,
    { ...review, confirm: false },
    { ...review, apiKey: 'forbidden' },
    message,
  ])
    assert.ok((await f.chat(packet)).error);
  await f.connect();
  for (const packet of [
    { ...message, confirm: false },
    { ...message, model: 'other' },
    { ...message, provider: 'openai' },
    { ...message, createFiles: true },
    { op: 'organizeImport' },
    { op: 'suggestTags' },
    { op: 'assistAction', provider, model, confirm: true, text: 'Move a file' },
  ])
    assert.ok((await f.chat(packet)).error);
  assert.equal(f.inference.mock.callCount(), 0);
  assert.equal(f.local.mock.callCount(), 0);
});

test('Home authenticates the metered Messages endpoint and keeps credentials off the chat pipe', async (t) => {
  const calls = [];
  const account = homeAccount(async (request) => {
    calls.push(request);
    if (request.path === '/auth/login') {
      const body = JSON.stringify({
        accessToken: 'fixture-access',
        refreshToken: 'fixture-refresh',
        expiresIn: 3600,
      });
      return Object.assign(Readable.from([Buffer.from(body)]), {
        statusCode: 200,
      });
    }
    return response();
  });
  await account.authenticate({
    op: 'login',
    email: 'test@example.test',
    code: 'fixture-code',
  });
  const f = await fixture(t, { account });
  await f.connect();
  assert.equal(calls.length, 1);
  const result = await f.chat(message);
  assert.ifError(result.error);
  assert.doesNotMatch(JSON.stringify(result), /fixture-|example\.test/);
  assert.equal(calls.length, 2);
  const request = calls[1];
  assert.equal(request.path, '/inference/v1/messages');
  assert.equal(request.method, 'POST');
  assert.equal(request.headers.authorization, 'Bearer fixture-access');
  assert.match(request.headers['x-request-id'], /^[a-f0-9-]{36}$/);
  assert.equal(JSON.parse(request.body).model, model);
  assert.doesNotMatch(request.body.toString(), /fixture-|example\.test/);
  account.signOut();
  assert.ok(request.signal.aborted);
  assert.ok((await f.chat(message)).gardenSessionEnded);
  assert.equal(calls.length, 2);
});

test('included chat sends approved text only, meters each turn once and renews history consent', async (t) => {
  const f = await fixture(t);
  await f.connect();
  const deltas = [];
  const { topic } = await f.chat(
    { ...message, requestId: 'ignore', system: 'ignore', tools: [{}] },
    (e) => deltas.push(e.delta),
  );
  assert.deepEqual(topic.turns, ['Fern?', '🌿 Fern']);
  assert.deepEqual(deltas, ['🌿 Fern']);
  const [first] = f.inference.mock.calls[0].arguments;
  assert.equal(first.identity, f.session);
  assert.match(first.requestId, /^[a-f0-9-]{36}$/);
  assert.equal(first.body.model, model);
  assert.equal(first.body.stream, true);
  assert.equal(first.body.max_tokens, 4096);
  assert.match(first.body.system, /^You are Gyro/);
  assert.deepEqual(first.body.messages, [
    { role: 'user', content: message.prompt },
  ]);
  assert.doesNotMatch(
    JSON.stringify(first.body),
    /local title|Never send|ignore|tools|topicId/,
  );
  await f.chat({ op: 'off' });
  await f.connect();
  const next = { ...message, prompt: 'More?', ...ref(topic) };
  assert.match((await f.chat(next)).error, /Approve sharing/);
  assert.equal(f.inference.mock.callCount(), 1);
  const answer = await f.chat({ ...next, shareHistory: true });
  assert.ifError(answer.error);
  const [second] = f.inference.mock.calls[1].arguments;
  assert.notEqual(second.requestId, first.requestId);
  assert.deepEqual(second.body.messages, [
    ...first.body.messages,
    { role: 'assistant', content: '🌿 Fern' },
    { role: 'user', content: next.prompt },
  ]);
  assert.ifError((await f.chat({ ...message, ...ref(answer.topic) })).error);
  assert.equal(f.inference.mock.callCount(), 3);
  assert.equal(f.local.mock.callCount(), 0);
});

test('declines, incomplete streams and unexpected tools never save, replay, leak details or fall back', async (t) => {
  const f = await fixture(t);
  await f.connect();
  const secret = [{ type: 'error', error: { message: 'private detail' } }];
  const tool = events();
  tool[2].content_block = { type: 'tool_use', name: 'private detail' };
  const replies = [
    ...[302, 401, 402, 403, 409, 429, 503].map((status) =>
      response(secret, status),
    ),
    response(events(), 200, 'text/plain'),
    response(events().slice(0, -1)),
    response([...events().slice(0, 4), ...secret]),
    response(tool),
    response(events('short', 'max_tokens')),
    response(events('a'.repeat(32769))),
  ];
  for (const stream of replies) {
    f.inference.mock.mockImplementationOnce(async () => stream);
    const result = await f.chat(message);
    assert.ok(result.error);
    assert.doesNotMatch(result.error, /private detail|Fern/);
    if (stream.statusCode === 429) assert.match(result.error, /Usage/);
    if (stream.statusCode === 402) assert.match(result.error, /Gardener/);
    assert.ok(stream.destroyed);
  }
  f.inference.mock.mockImplementationOnce(async () => {
    throw new Error('private detail');
  });
  assert.match((await f.chat(message)).error, /Check Account/);
  assert.equal(f.inference.mock.callCount(), replies.length + 1);
  assert.equal(f.local.mock.callCount(), 0);
  assert.deepEqual((await f.chat({ op: 'history' })).topics, []);
});

test('account replacement, AI off and Stop retire a partial included turn', async (t) => {
  const f = await fixture(t);
  await f.connect();
  for (const mode of ['stop', 'off', 'switch']) {
    const partial = Promise.withResolvers();
    const stream = Object.assign(new PassThrough(), {
      statusCode: 200,
      headers: { 'content-type': 'text/event-stream' },
    });
    let signal;
    f.inference.mock.mockImplementationOnce(async (request) => {
      signal = request.signal;
      stream.write(wire(events().slice(0, 4)));
      return stream;
    });
    const pending = f.chat({ ...message, id: 83 }, () => partial.resolve());
    await partial.promise;
    if (mode === 'stop') {
      await f.chat({ op: 'cancel', target: 83 });
      assert.ok(signal.aborted);
    } else if (mode === 'off') f.enabled = false;
    else f.session = {};
    stream.end(wire(events().slice(4)));
    const result = await pending;
    assert.ok(result.error);
    f.enabled = true;
    if (mode === 'switch') {
      assert.equal(result.gardenSessionEnded, true);
      assert.ok((await f.chat(message)).error);
      await f.connect();
    }
    assert.deepEqual((await f.chat({ op: 'history' })).topics, []);
  }
  assert.equal(f.inference.mock.callCount(), 3);
});
