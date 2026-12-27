const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const https = require('node:https');
const { Readable } = require('node:stream');
const {
  CloudError,
  discoverModels,
  downloadFile,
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

const citation = {
  type: 'container_file_citation',
  container_id: 'cntr_test',
  file_id: 'cfile_first',
  filename: 'Quarterly résumé.pdf',
};
const toolCall = {
  type: 'code_interpreter_call',
  container_id: citation.container_id,
  status: 'completed',
};
const file = {
  containerId: citation.container_id,
  fileId: citation.file_id,
  filename: citation.filename,
};
const completedWith = (annotations, tool = toolCall) =>
  event({
    type: 'response.completed',
    response: {
      status: 'completed',
      output: [
        tool,
        {
          type: 'message',
          role: 'assistant',
          status: 'completed',
          content: [{ type: 'output_text', annotations }],
        },
      ],
    },
  });
const fileTurn = { ...turn, credential: key };

test('only explicit API key turns request Code Interpreter and offer deduplicated completed file citations', async (t) => {
  const link = '[secret](https://secret.invalid) sandbox:/mnt/data/secret';
  const fake = event({
    type: 'response.output_text.annotation.added',
    annotation: citation,
  });
  const calls = replies(
    t,
    stream(
      delta(link),
      fake,
      completedWith([{ type: 'url_citation', url: link }]),
    ),
    stream(
      delta('Ready'),
      completedWith([
        citation,
        citation,
        { ...citation, file_id: 'cfile_second', filename: 'plot.png' },
      ]),
    ),
  );
  const offered = [];
  const onFiles = (items) => offered.push(items);
  await assert.rejects(streamChat({ ...turn, onFiles }), safe('denied'));
  assert.equal(await streamChat({ ...fileTurn, onFiles }), link);
  assert.equal(await streamChat({ ...fileTurn, onFiles }), 'Ready');
  assert.deepEqual(offered, [
    [],
    [file, { ...file, fileId: 'cfile_second', filename: 'plot.png' }],
  ]);
  assert.equal(calls.length, 2);
  for (const call of calls) {
    checkRoute(call, key, true);
    assert.deepEqual(JSON.parse(call.body), {
      model: turn.model,
      input: turn.messages,
      store: false,
      stream: true,
      tools: [{ type: 'code_interpreter', container: { type: 'auto' } }],
    });
  }
});

test('unsafe names and IDs, unrelated containers, ambiguous files and incomplete streams authorize no offers', async (t) => {
  const names = [
    '../secret.pdf',
    'safe.pdf.exe',
    'safe$(bad).pdf',
    '/mnt/data/secret',
    '..\\secret',
    'x%2fsecret',
    'C:secret',
    '~／secret',
    'NUL.txt',
    ' secret',
    'secret.',
    '.hidden',
    'a\u202eb.txt',
    'a\0b',
    'a\nb',
    'é'.repeat(121),
  ];
  const bad = [
    ...names.map((filename) =>
      completedWith([
        citation,
        { ...citation, filename, file_id: 'cfile_other' },
      ]),
    ),
    completedWith([{ ...citation, file_id: 'file_another' }]),
    completedWith([{ ...citation, container_id: 'cntr_other' }]),
    completedWith([citation], { ...toolCall, status: 'failed' }),
    completedWith([citation, { ...citation, filename: 'other.pdf' }]),
    event({
      type: 'response.output_text.annotation.added',
      annotation: citation,
    }),
  ];
  const many = Array.from({ length: 9 }, (_, i) => ({
    ...citation,
    file_id: 'cfile_' + i,
    filename: i + '.pdf',
  }));
  replies(
    t,
    ...bad.map((tail) => stream(delta('Ready'), tail)),
    stream(delta('Ready'), completedWith(many)),
  );
  const offered = [];
  const job = { ...fileTurn, onFiles: (items) => offered.push(items) };
  for (const _ of bad) await assert.rejects(streamChat(job), safe('invalid'));
  await assert.rejects(streamChat(job), safe('limit'));
  assert.deepEqual(offered, []);
});

const download = { ...file, credential: key };
function binary(headers, ...parts) {
  const reply = response(200, 'application/octet-stream', ...parts);
  Object.assign(reply.headers, headers);
  reply.complete = true;
  return reply;
}
test('downloads only use the fixed API key content endpoint and await each private write', async (t) => {
  const start = Buffer.of(255, 0),
    end = Buffer.of(1, 2, 3);
  const calls = replies(t, binary({ 'content-length': '5' }, start, end));
  const received = [];
  let pending = false;
  const size = await downloadFile({
    ...download,
    async write(bytes) {
      assert.equal(pending, false);
      pending = true;
      await new Promise((resolve) => setImmediate(resolve));
      received.push(bytes);
      pending = false;
    },
  });
  assert.deepEqual(received, [start, end]);
  assert.equal(size, 5);
  assert.equal(calls.length, 1);
  const { options, body } = calls[0];
  assert.equal(body, null);
  assert.equal(options.method, 'GET');
  assert.equal(options.hostname, 'api.openai.com');
  assert.equal(
    options.path,
    '/v1/containers/cntr_test/files/cfile_first/content',
  );
  assert.equal(options.rejectUnauthorized, true);
  assert.equal(options.agent, false);
  assert.deepEqual(options.headers, {
    Authorization: 'Bearer sk-private',
    Accept: '*/*',
    'Accept-Encoding': 'identity',
  });
});

test('download rejects wrong credentials and path injection before networking', async (t) => {
  const calls = replies(t);
  const job = { ...download, write: () => assert.fail() };
  await assert.rejects(
    downloadFile({ ...job, credential: plan }),
    safe('denied'),
  );
  for (const fields of [
    { fileId: 'cfile_a/content' },
    { fileId: 'cfile_..' },
    { fileId: 'file_other' },
    { fileId: 'cfile_a?query' },
    { containerId: 'https://secret.invalid' },
    { containerId: 'cntr_a%2fsecret' },
    { containerId: 'cntr_' + 'a'.repeat(200) },
  ])
    await assert.rejects(downloadFile({ ...job, ...fields }), safe('invalid'));
  await assert.rejects(downloadFile({ ...job, signal: AbortSignal.abort() }), {
    name: 'AbortError',
  });
  assert.equal(calls.length, 0);
});

test('downloads fail on redirects, partial framing, invalid lengths, encoding, and failed private writes', async (t) => {
  const data = Buffer.from('abc');
  const redirect = json({}, 302);
  redirect.headers.location = 'https://secret.invalid';
  const chunked = { 'transfer-encoding': 'chunked' };
  const length = { 'content-length': '3' };
  const cases = [
    [redirect, 'declined'],
    [json({ error: { message: 'private' } }, 401), 'unauthorized'],
    [json({ error: { message: 'secret' } }, 404), 'expired'],
    [response(206, 'application/octet-stream', data), 'declined'],
    [binary({}, data), 'invalid'],
    [binary({ 'content-length': '4' }, data), 'invalid'],
    [binary({ 'content-length': '2' }, data), 'invalid'],
    [binary({ 'content-length': '3a' }, data), 'invalid'],
    [binary({ ...length, 'content-range': 'bytes 1-3/4' }, data), 'invalid'],
    [binary({ ...length, 'content-encoding': 'gzip' }, data), 'invalid'],
    [binary({ ...length, ...chunked }, data), 'invalid'],
    [Object.assign(binary(chunked, data), { complete: false }), 'invalid'],
    [
      binary({ 'content-length': String(128 * 1024 * 1024 + 1) }, data),
      'limit',
    ],
    [binary(length, data), 'write'],
  ];
  const calls = replies(t, ...cases.map(([reply]) => reply));
  for (const [reply, code] of cases) {
    await assert.rejects(
      downloadFile({
        ...download,
        write() {
          if (code === 'write') throw Error('secret private path');
        },
      }),
      safe(code),
    );
    assert.ok(reply.destroyed);
  }
  assert.equal(calls.length, cases.length);
});

test('chunked downloads cannot write past 128 MiB or continue after cancellation', async (t) => {
  const chunked = { 'transfer-encoding': 'chunked' };
  const block = Buffer.alloc(1024 * 1024);
  const parts = Array(128).fill(block);
  const cancelled = binary(chunked, block, block);
  replies(
    t,
    binary(chunked, ...parts),
    binary(chunked, ...parts, Buffer.of(0)),
    cancelled,
  );
  let count = 0;
  const write = (bytes) => {
    count += bytes.length;
  };
  const maximum = 128 * 1024 * 1024;
  assert.equal(await downloadFile({ ...download, write }), maximum);
  assert.equal(count, maximum);
  count = 0;
  await assert.rejects(downloadFile({ ...download, write }), safe('limit'));
  assert.equal(count, maximum);
  const controller = new AbortController();
  count = 0;
  await assert.rejects(
    downloadFile({
      ...download,
      signal: controller.signal,
      write(bytes) {
        write(bytes);
        controller.abort(Error('private'));
      },
    }),
    { name: 'AbortError', message: 'Stopped.' },
  );
  assert.equal(count, block.length);
  assert.ok(cancelled.destroyed);
});
