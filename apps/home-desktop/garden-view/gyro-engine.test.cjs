const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const childProcess = require('node:child_process');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { createEngine } = require('./gyro-engine.cjs');

const model = 'qwen2.5-0.5b';
const messages = [
  { role: 'user', content: 'private question', untrusted: 'omit me' },
];
const chat = { model, messages };
const options = { timeout: 5000, skip: process.platform === 'win32' };
const delta = (content) =>
  'data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\n';
const success =
  delta('Blue') +
  delta(' iris') +
  'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n';

// No binary is executed. Each simulated child owns a private test socket.
// The only model bytes are a synthetic four-byte header.
function fixture(t) {
  const folder = fs.realpathSync(fs.mkdtempSync('/tmp/engine-test-'));
  const file = path.join(folder, 'sample.gguf');
  fs.writeFileSync(file, 'GGUF', { mode: 0o600 });
  const engine = createEngine();
  const state = {
    engine,
    file,
    folder,
    async start(signal, alias = model) {
      const fd = fs.openSync(file, 'r');
      try {
        await engine.start({ fd, model: alias, signal });
      } finally {
        fs.closeSync(fd);
      }
    },
    children: [],
    calls: [],
    auth: 401,
    authorized: 200,
    health: () => 200,
    reply: (res) => res.end(success),
  };
  t.after(async () => {
    await engine.close();
    fs.rmSync(folder, { recursive: true, force: true });
  });
  t.mock.method(childProcess, 'spawn', (bin, args, opts) => {
    assert.equal(bin, '/usr/bin/python3');
    assert.equal(args[5], '/usr/bin/llama-server');
    assert.ok(args.includes('--log-disable') && args.includes('--no-webui'));
    assert.equal(args[args.indexOf('--model') + 1], '/proc/self/fd/3');
    assert.equal(fs.fstatSync(opts.stdio[3]).ino, fs.statSync(file).ino);
    assert.deepEqual(opts.stdio.slice(0, 3), ['pipe', 'ignore', 'ignore']);
    assert.deepEqual(opts.env, { LANG: 'C.UTF-8' });
    assert.ok(!args.includes(file));
    const socket = args[args.indexOf('--host') + 1];
    assert.match(socket, /^\/tmp\/gyro-[a-zA-Z0-9]+\/gyro\.sock$/);
    assert.equal(fs.statSync(path.dirname(socket)).mode & 0o077, 0);
    const child = new EventEmitter();
    state.children.push(child);
    child.socket = socket;
    child.stdin = new PassThrough();
    child.stdin.once('data', (chunk) => {
      child.key = chunk.toString();
      assert.match(child.key, /^[a-f0-9]{64}$/);
      assert.ok(!JSON.stringify(args).includes(child.key));
    });
    const server = http.createServer(async (req, res) => {
      state.calls.push(req.url);
      if (req.url === '/health') return res.writeHead(state.health()).end();
      if (req.url === '/props') {
        if (req.headers.authorization) {
          assert.equal(req.headers.authorization, 'Bearer ' + child.key);
          return res.writeHead(state.authorized).end();
        }
        return res.writeHead(state.auth).end();
      }
      assert.equal(req.url, '/v1/chat/completions');
      assert.equal(req.method, 'POST');
      assert.equal(req.headers.authorization, 'Bearer ' + child.key);
      let body = '';
      for await (const chunk of req) body += chunk;
      assert.deepEqual(JSON.parse(body), {
        model,
        stream: true,
        messages: [{ role: 'user', content: 'private question' }],
      });
      res.setHeader('Content-Type', 'text/event-stream');
      state.reply(res);
    });
    server.listen(socket);
    child.kill = (signal) => {
      child.killed = signal;
      child.emit('exit');
      server.close(() => child.emit('close'));
      server.closeAllConnections();
    };
    return child;
  });
  return state;
}

test(
  'managed worker starts only on request, probes auth and streams over its own socket',
  options,
  async (t) => {
    const f = fixture(t);
    assert.equal(f.children.length, 0);
    await assert.rejects(f.engine.streamChat(chat), /reconnect/);
    let checks = 0;
    f.health = () => (++checks === 1 ? 503 : 200);
    await f.start();
    await assert.rejects(f.start(), /in use/);
    await assert.rejects(
      f.engine.streamChat({ ...chat, model: 'wrong' }),
      /reconnect/,
    );
    await assert.rejects(
      f.engine.streamChat({ ...chat, messages: [{ role: 'tool' }] }),
    );
    const chunks = [];
    assert.equal(
      await f.engine.streamChat({
        ...chat,
        onText: (text) => chunks.push(text),
      }),
      'Blue iris',
    );
    assert.deepEqual(chunks, ['Blue', ' iris']);
    assert.deepEqual(f.calls, [
      '/health',
      '/health',
      '/props',
      '/props',
      '/v1/chat/completions',
    ]);
    await Promise.all([f.engine.close(), f.engine.close()]);
    const [first] = f.children;
    assert.equal(first.killed, 'SIGKILL');
    assert.equal(fs.existsSync(path.dirname(first.socket)), false);
    await f.start();
    assert.notEqual(f.children[1].socket, first.socket);
    assert.notEqual(f.children[1].key, first.key);
  },
);

test(
  'rejects invalid paths, aliases, cancelled starts and missing auth',
  options,
  async (t) => {
    const f = fixture(t);
    const link = path.join(f.folder, 'link.gguf');
    fs.symlinkSync(f.file, link);
    for (const path of [
      link,
      './sample.gguf',
      'https://example.invalid/model.gguf',
    ])
      await assert.rejects(f.engine.start({ path, model }), /Could not load/);
    await assert.rejects(f.start(undefined, '--model-url'), /Could not load/);
    fs.chmodSync(f.file, 0o644);
    await assert.rejects(f.start(), /Could not load/);
    fs.chmodSync(f.file, 0o600);
    fs.writeFileSync(f.file, 'FAKE');
    await assert.rejects(f.start(), /Could not load/);
    fs.writeFileSync(f.file, 'GGUF');
    await assert.rejects(f.start(AbortSignal.abort()), { name: 'AbortError' });
    assert.equal(f.children.length, 0);
    const waiting = Promise.withResolvers();
    const controller = new AbortController();
    f.health = () => {
      waiting.resolve();
      return 503;
    };
    const pending = f.start(controller.signal);
    await waiting.promise;
    controller.abort();
    await assert.rejects(pending, { name: 'AbortError' });
    assert.equal(f.children[0].killed, 'SIGKILL');
    f.health = () => 200;
    f.auth = 200;
    await assert.rejects(f.start(), /Could not load/);
    assert.equal(f.children[1].killed, 'SIGKILL');
  },
);

test(
  'one turn at a time, cancellation keeps the worker available, disconnect shuts it down',
  options,
  async (t) => {
    const f = fixture(t);
    await f.start();
    f.reply = (res) => res.write(delta('Partial'));
    const controller = new AbortController();
    const first = Promise.withResolvers();
    const pending = f.engine.streamChat({
      ...chat,
      signal: controller.signal,
      onText: first.resolve,
    });
    assert.equal(await first.promise, 'Partial');
    await assert.rejects(f.engine.streamChat(chat), /in use/);
    controller.abort();
    await assert.rejects(pending, { name: 'AbortError' });
    assert.equal(f.children[0].killed, undefined);
    f.reply = (res) => res.end(success);
    assert.equal(await f.engine.streamChat(chat), 'Blue iris');
    f.reply = (res) => res.write(delta('Partial'));
    const again = Promise.withResolvers();
    const closed = assert.rejects(
      f.engine.streamChat({ ...chat, onText: again.resolve }),
      /reconnect/,
    );
    await again.promise;
    await f.engine.close();
    await closed;
    assert.equal(f.children.length, 1);
    assert.equal(f.children[0].killed, 'SIGKILL');
  },
);

test(
  'no redirect or fallback, no error body, secret or protocol fragments in failures',
  options,
  async (t) => {
    const f = fixture(t);
    for (const reply of [
      (res) => res.writeHead(302, { Location: '/other' }).end(),
      (res) => res.end('data: private question\n\n'),
      (res) => res.end(delta('partial')),
      (res) => res.end(delta('x'.repeat(32769))),
      (res) => res.end(delta('x'.repeat(65537))),
      (res) => f.children.at(-1).kill('simulated crash'),
    ]) {
      await f.start();
      f.reply = reply;
      await assert.rejects(f.engine.streamChat(chat), {
        message: 'The local model stopped. Disconnect and reconnect in Gyro.',
      });
      assert.ok(f.children.at(-1).killed);
      assert.ok(!f.calls.includes('/other'));
    }
  },
);

test(
  'startup verifies the worker accepts the private key before selecting it',
  options,
  async (t) => {
    const f = fixture(t);
    f.authorized = 401;
    await assert.rejects(f.start(), /Could not load/);
    assert.equal(f.children[0].killed, 'SIGKILL');
    assert.deepEqual(f.calls, ['/health', '/props', '/props']);
  },
);

test(
  'a generation reaching the token limit can be retried without reconnecting',
  options,
  async (t) => {
    const f = fixture(t);
    await f.start();
    f.reply = (res) => res.end(success.replace('"stop"', '"length"'));
    await assert.rejects(f.engine.streamChat(chat), /shorter answer/);
    assert.equal(f.children[0].killed, undefined);
    f.reply = (res) => res.end(success);
    assert.equal(await f.engine.streamChat(chat), 'Blue iris');
  },
);
