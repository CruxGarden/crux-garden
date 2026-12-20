const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const https = require('node:https');
const { Readable } = require('node:stream');
const {
  CloudError,
  discoverModels,
  streamChat,
} = require('./openai-responses.cjs');

const plan = {
  provider: 'chatgpt',
  accessToken: 'private.token',
  clientId: 'private.client',
  subject: 'private.subject',
  hostId: 'private.host',
};
const key = { provider: 'openai', accessToken: 'sk-private' };
const turn = {
  credential: plan,
  model: 'gpt-example',
  messages: [{ role: 'user', content: 'Hello' }],
};
function replies(t, ...queue) {
  const calls = [];
  t.mock.method(https, 'request', (options, resolve) => {
    const req = new EventEmitter();
    req.end = (body) => {
      calls.push({ options, body });
      const next = queue.shift();
      queueMicrotask(() => {
        if (next instanceof Error || !next)
          req.emit('error', next || Error('Unexpected request'));
        else resolve(next);
      });
    };
    return req;
  });
  return calls;
}
function response(statusCode, type, ...bytes) {
  return Object.assign(Readable.from(bytes), {
    statusCode,
    headers: { 'content-type': type + '; charset=utf-8' },
  });
}
function json(value, status = 200) {
  return response(
    status,
    'application/json',
    Buffer.from(JSON.stringify(value)),
  );
}
const sse = 'text/event-stream';
const event = (value) => 'data: ' + JSON.stringify(value) + '\n\n';
const delta = (text) =>
  event({ type: 'response.output_text.delta', delta: text });
const done = event({
  type: 'response.completed',
  response: { status: 'completed' },
});
const stream = (...events) =>
  response(200, sse, ...events.map((x) => Buffer.from(x)));
function safe(code, status) {
  return (error) => {
    assert.ok(error instanceof CloudError);
    assert.doesNotMatch(
      error.message + JSON.stringify(error),
      /private|https:|secret/,
    );
    assert.equal(error.code, code);
    if (status) assert.equal(error.status, status);
    return true;
  };
}
function checkRoute({ options, body }, credential, post) {
  assert.equal(options.hostname, 'api.openai.com');
  assert.equal(options.path, post ? '/v1/responses' : '/v1/models');
  assert.equal(options.method, post ? 'POST' : 'GET');
  assert.equal(options.agent, false);
  assert.equal(options.rejectUnauthorized, true);
  assert.ok(options.signal instanceof AbortSignal);
  assert.deepEqual(options.headers, {
    Authorization: 'Bearer ' + credential.accessToken,
    Accept: post ? sse : 'application/json',
    'Accept-Encoding': 'identity',
    ...(post && {
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(body),
    }),
  });
}

test('ChatGPT lists only visible slugs with safe labels and keeps API model IDs separate', async (t) => {
  const row = {
    slug: 'chat-model',
    display_name: 'Chat Model',
    visibility: 'list',
  };
  const chat = {
    models: [
      row,
      row,
      { ...row, slug: 'hidden', visibility: 'hide' },
      { ...row, slug: 'no-label', display_name: '<img>' },
      { ...row, slug: 'https://secret' },
    ],
  };
  const api = {
    data: [
      'gpt-example',
      'o3',
      'gpt-example',
      'gpt-image-1',
      'gpt-4o-audio-preview',
      'text-embedding-3-small',
      'gpt-4o-mini-tts',
      'gpt-4o-realtime-preview',
      'gpt-\nsecret',
    ].map((id) => ({ id })),
  };
  const calls = replies(t, json(chat), json(api), json(api), json(chat));
  const labels = [];
  assert.deepEqual(
    await discoverModels({
      credential: plan,
      onDisplayName: (...args) => labels.push(args),
    }),
    ['chat-model', 'no-label'],
  );
  assert.deepEqual(labels, [['chat-model', 'Chat Model']]);
  assert.deepEqual(await discoverModels({ credential: key }), [
    'gpt-example',
    'o3',
  ]);
  await assert.rejects(discoverModels({ credential: plan }), safe('invalid'));
  await assert.rejects(discoverModels({ credential: key }), safe('invalid'));
  assert.equal(calls.length, 4);
  checkRoute(calls[0], plan, false);
  checkRoute(calls[1], key, false);
  assert.equal(calls[0].body, null);
});

test('stateless Responses sends only approved text and forwards completed UTF-8 deltas across split SSE records', async (t) => {
  const wire =
    ': keepalive\r\nevent: response.output_text.delta\r\ndata: {"type":"response.output_text.delta",\r\ndata: "delta":"🌱"}\r\n\r\n' +
    event({ type: 'response.reasoning_text.delta', delta: 'secret' }) +
    delta(' garden') +
    done;
  const calls = replies(
    t,
    response(200, sse, ...Array.from(Buffer.from(wire), (b) => Buffer.of(b))),
    stream(
      event({ type: 'response.refusal.delta', delta: 'Cannot help' }),
      done,
    ),
  );
  const input = [
    { role: 'user', content: 'Hello' },
    { role: 'assistant', content: 'Hi' },
    { role: 'user', content: 'More?' },
  ];
  const messages = [
    { role: 'system', content: 'Be brief.' },
    ...input.map((x) => ({ ...x, metadata: 'private' })),
  ];
  const received = [];
  assert.equal(
    await streamChat({
      ...turn,
      messages,
      onText: (text) => received.push(text),
    }),
    '🌱 garden',
  );
  assert.deepEqual(received, ['🌱', ' garden']);
  assert.equal(await streamChat({ ...turn, credential: key }), 'Cannot help');
  checkRoute(calls[0], plan, true);
  checkRoute(calls[1], key, true);
  assert.deepEqual(JSON.parse(calls[0].body), {
    model: turn.model,
    instructions: 'Be brief.',
    input,
    store: false,
    stream: true,
  });
  assert.deepEqual(JSON.parse(calls[1].body), {
    model: turn.model,
    input: turn.messages,
    store: false,
    stream: true,
  });
});

test('HTTP errors, network failures and redirects are sanitized without retry or billing fallback', async (t) => {
  const redirect = json({}, 307);
  redirect.headers.location = 'https://secret.invalid';
  const cases = [
    [redirect, 'declined', 307],
    [json({ error: { message: 'secret' } }, 401), 'unauthorized', 401],
    [
      json({ error: { code: 'subscription_sharing_user_not_eligible' } }, 403),
      'denied',
      403,
    ],
    [
      json(
        { error: { code: 'subscription_sharing_usage_limit_exceeded' } },
        429,
      ),
      'quota',
      429,
    ],
    [json({ error: { code: 'insufficient_quota' } }, 429), 'quota', 429, key],
    [
      json({ error: { type: 'rate_limit_exceeded' } }, 429),
      'rate_limit',
      429,
      key,
    ],
    [json({ error: { code: 'secret' } }, 503), 'unavailable', 503],
    [new Error('private.token secret'), 'connection'],
  ];
  const calls = replies(t, ...cases.map(([reply]) => reply));
  for (const [, code, status, credential = plan] of cases)
    await assert.rejects(discoverModels({ credential }), safe(code, status));
  assert.equal(calls.length, cases.length);
  assert.ok(redirect.destroyed);
});

test('a partial answer never succeeds without completion, including midstream subscription errors', async (t) => {
  const cases = [
    [
      event({
        type: 'response.failed',
        response: {
          error: {
            code: 'subscription_sharing_usage_limit_exceeded',
            message: 'secret',
          },
        },
      }),
      'quota',
    ],
    [
      event({
        type: 'response.failed',
        response: { error: { code: 'subscription_sharing_usage_unavailable' } },
      }),
      'unavailable',
    ],
    [
      event({ type: 'error', code: 'invalid_api_key', message: 'secret' }),
      'unauthorized',
    ],
    [event({ type: 'response.incomplete' }), 'incomplete'],
    [
      event({ type: 'response.completed', response: { status: 'failed' } }),
      'invalid',
    ],
    ['data: [DONE]\n\n', 'invalid'],
    ['data: {"type":"response.completed"}\n', 'invalid'],
    ['', 'invalid'],
  ];
  replies(t, ...cases.map(([tail]) => stream(delta('start'), tail)));
  for (const [, code] of cases) {
    const seen = [];
    await assert.rejects(
      streamChat({ ...turn, onText: (x) => seen.push(x) }),
      safe(code),
    );
    assert.deepEqual(seen, ['start']);
  }
});

test('catalog, stream, event, encoding and answer bounds are enforced before forwarding', async (t) => {
  replies(
    t,
    json({ data: [], junk: 'x'.repeat(1024 * 1024) }),
    json({}),
    stream(Buffer.of(255)),
    stream('x'.repeat(65537)),
    stream(Buffer.alloc(4 * 1024 * 1024 + 1)),
    stream(delta('é'.repeat(16385)), done),
    stream(done),
  );
  await assert.rejects(discoverModels({ credential: key }), safe('invalid'));
  const seen = [];
  for (const code of [
    'invalid',
    'invalid',
    'invalid',
    'invalid',
    'limit',
    'invalid',
  ])
    await assert.rejects(
      streamChat({ ...turn, onText: (x) => seen.push(x) }),
      safe(code),
    );
  assert.deepEqual(seen, []);
});

test('invalid credentials, prompts and aborted jobs never open a connection', async (t) => {
  const calls = replies(t);
  await assert.rejects(
    discoverModels({
      credential: { ...plan, accessToken: 'private\r\nsecret' },
    }),
    safe('credential'),
  );
  await assert.rejects(
    streamChat({ ...turn, model: 'https://secret.invalid' }),
    safe('input'),
  );
  await assert.rejects(
    streamChat({
      ...turn,
      messages: [{ role: 'user', content: 'é'.repeat(150000) }],
    }),
    safe('input'),
  );
  await assert.rejects(
    streamChat({ ...turn, signal: AbortSignal.abort(Error('private')) }),
    { name: 'AbortError', message: 'Stopped.' },
  );
  assert.equal(calls.length, 0);
});

test('cancellation stops further output even from the same chunk', async (t) => {
  const reply = stream(delta('first') + delta('second') + done);
  const calls = replies(t, reply);
  const controller = new AbortController();
  const seen = [];
  await assert.rejects(
    streamChat({
      ...turn,
      signal: controller.signal,
      onText(text) {
        seen.push(text);
        controller.abort(Error('private'));
      },
    }),
    { name: 'AbortError', message: 'Stopped.' },
  );
  assert.deepEqual(seen, ['first']);
  assert.ok(calls[0].options.signal.aborted);
  assert.ok(reply.destroyed);
});
