const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const { setImmediate } = require('node:timers/promises');
const { discoverModels, streamChat } = require('./gyro-inference.cjs');

const host = '127.0.0.1';
const model = 'garden/test:1b';
const messages = [{ role: 'user', content: 'Hello 🌿' }];
const chat = { provider: 'ollama', model, messages };
const tags = { models: [{ name: model }] };
const done = 'data: [DONE]\n\n';
const delta = (content) =>
  'data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\n';
function list(res, value) {
  res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(value));
}

// An ephemeral port keeps tests independent of any installed servers. Record
// the actual destination before routing every request to the fixture.
async function fixture(t, respond) {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    const body = [];
    for await (const chunk of req) body.push(chunk);
    await respond(req, res, Buffer.concat(body).toString());
  });
  server.listen(0, host);
  await once(server, 'listening');
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const request = http.request;
  t.mock.method(http, 'request', (options, callback) => {
    const { hostname, port, method, path } = options;
    calls.push([hostname, port, method, path]);
    return request(
      { ...options, hostname: host, port: server.address().port },
      callback,
    );
  });
  return calls;
}

for (const provider of ['ollama', 'lmstudio']) {
  test(
    provider + ' discovers installed models and streams only assistant text',
    { timeout: 5000 },
    async (t) => {
      const ollama = provider === 'ollama';
      const port = ollama ? 11434 : 1234;
      const get = [host, port, 'GET', ollama ? '/api/tags' : '/v1/models'];
      const ids = [
        model,
        model,
        null,
        '',
        'x\n',
        'x'.repeat(257),
        'xyz:cloud',
        'example:4b-cloud',
        'small',
      ];
      const models = ids.map((id) => (ollama ? { model: id } : { id }));
      const first = Promise.withResolvers();
      let posted;
      const calls = await fixture(t, async (req, res, body) => {
        assert.equal(req.headers.authorization, undefined);
        assert.equal(req.headers.cookie, undefined);
        if (req.method === 'GET')
          return list(res, ollama ? { models } : { data: models });
        posted = JSON.parse(body);
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=UTF-8',
        });
        res.write(': ping\r\nevent: message\r\ndata: {"choices":[\r');
        await setImmediate();
        res.write('\ndata: {"delta":{"role":"assistant"}}]}\r\n\r\n');
        const bytes = Buffer.from(delta('🪴'));
        const split = bytes.indexOf('🪴') + 2;
        res.write(bytes.subarray(0, split));
        await setImmediate();
        res.write(bytes.subarray(split));
        await first.promise;
        res.write(delta(' tea'));
        res.write(
          'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
        );
        res.end('data: {"choices":[],"usage":{}}\n\n' + done);
      });
      assert.deepEqual(await discoverModels({ provider }), [model, 'small']);
      const seen = [];
      const answer = await streamChat({
        provider,
        model,
        messages: [{ ...messages[0], internal: 'ignored' }],
        onText(text) {
          seen.push(text);
          first.resolve();
        },
      });
      assert.deepEqual(calls, [
        get,
        get,
        [host, port, 'POST', '/v1/chat/completions'],
      ]);
      assert.deepEqual(posted, { model, messages, stream: true });
      assert.deepEqual(seen, ['🪴', ' tea']);
      assert.equal(answer, seen.join(''));
    },
  );
}

test('invalid settings, oversized input and pre-cancellation make no requests', async (t) => {
  const calls = await fixture(t, (_, res) => res.end());
  for (const provider of ['__proto__', 'off', 'http://127.0.0.1:5555'])
    await assert.rejects(discoverModels({ provider }), /Choose Ollama/);
  await assert.rejects(
    streamChat({ ...chat, model: 'large:cloud' }),
    /local model/,
  );
  await assert.rejects(
    streamChat({
      ...chat,
      messages: [{ role: 'user', content: 'x'.repeat(262144) }],
    }),
    /too long/,
  );
  await assert.rejects(streamChat({ ...chat, signal: AbortSignal.abort() }), {
    name: 'AbortError',
  });
  assert.deepEqual(calls, []);
});

test('a stale model choice or remote alias never receives a prompt', async (t) => {
  const calls = await fixture(t, (_, res) =>
    list(res, {
      models: [
        { name: model, remote_host: 'relay' },
        { name: 'alias', remote_model: 'other' },
      ],
    }),
  );
  for (const id of [model, 'alias', 'uninstalled'])
    await assert.rejects(streamChat({ ...chat, model: id }), /unavailable/);
  assert.equal(calls.length, 3);
  assert.ok(calls.every((call) => call[2] === 'GET'));
});

test('HTTP errors and redirects are closed without replay or error body disclosure', async (t) => {
  let status = 307;
  const calls = await fixture(t, (req, res) => {
    if (req.method === 'GET') return list(res, tags);
    res.writeHead(status, { Location: '/another-endpoint' });
    res.write('private message');
  });
  for (status of [307, 500])
    await assert.rejects(streamChat(chat), /declined the request/);
  assert.equal(calls.length, 4);
});

test('discovery rejects a malformed or oversized response', async (t) => {
  let result;
  await fixture(t, (_, res) => list(res, result));
  result = { models: 'private message' };
  await assert.rejects(discoverModels(chat), /invalid or incomplete/);
  result = { models: [], padding: 'x'.repeat(1024 * 1024) };
  await assert.rejects(discoverModels(chat), /too much data/);
});

test('incomplete, failed and oversized replies never resolve as an answer', async (t) => {
  let reply;
  await fixture(t, (req, res) => {
    if (req.method === 'GET') return list(res, tags);
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.end(reply);
  });
  for (reply of [
    done,
    delta('partial'),
    delta('partial') + 'data: [DONE]\n',
    delta('partial') + 'data: {"error":"private"}\n\n' + done,
    'data: private\n\n' + done,
    'data: {"choices":[{"delta":{"role":"user","content":"private"}}]}\n\n' +
      done,
    'data: {"choices":[{"delta":{"tool_calls":[{}]}}]}\n\n' + done,
    'data: ' + 'x'.repeat(65536),
    delta('🌿'.repeat(8193)) + done,
  ])
    await assert.rejects(streamChat(chat), (e) => {
      assert.match(e.message, /invalid or incomplete|too long/);
      return !e.message.includes('private');
    });
});

test(
  'abort cancels the stream before any buffered next delta is delivered',
  { timeout: 5000 },
  async (t) => {
    const stop = new AbortController();
    const closed = Promise.withResolvers();
    await fixture(t, (req, res) => {
      if (req.method === 'GET') return list(res, tags);
      res.on('close', closed.resolve);
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(delta('one') + delta('two') + done);
    });
    const seen = [];
    await assert.rejects(
      streamChat({
        ...chat,
        signal: stop.signal,
        onText(text) {
          seen.push(text);
          stop.abort();
        },
      }),
      { name: 'AbortError' },
    );
    await closed.promise;
    assert.deepEqual(seen, ['one']);
  },
);

test(
  'discovery and streaming each have a deadline even on a stalled socket',
  { timeout: 5000 },
  async (t) => {
    let stalled = 'GET';
    const deadlines = [];
    const timeout = AbortSignal.timeout;
    t.mock.method(AbortSignal, 'timeout', (ms) => {
      deadlines.push(ms);
      return timeout(stalled === 'GET' || ms === 300000 ? 100 : ms);
    });
    await fixture(t, (req, res) => {
      if (req.method !== stalled) return list(res, tags);
      res.writeHead(200, { 'Content-Type': req.headers.accept });
      res.write(' ');
    });
    await assert.rejects(discoverModels(chat), /too long/);
    stalled = 'POST';
    await assert.rejects(streamChat(chat), /too long/);
    assert.deepEqual(deadlines, [5000, 5000, 300000]);
  },
);
