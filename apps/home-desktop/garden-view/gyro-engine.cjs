// Device only. The owner checks the model digest and explicit permission before
// start. Never take an executable, endpoint or launch options from a chat packet.
const childProcess = require('node:child_process');
const { randomBytes } = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const { setTimeout: delay } = require('node:timers/promises');
const { ReplyLimit, chatBody, readChat } = require('./gyro-inference.cjs');

// Linux exec keeps this PID. Arm the death signal before checking the parent
// to cover owner exit during spawn. Keep the key out of argv, env and files.
// b6153 common/arg.cpp accepts --api-key-file. tools/server/server.cpp
// selects AF_UNIX for a --host ending in .sock, with no public TCP listener.
const launch = `
import ctypes, os, resource, signal, sys
if os.geteuid() == 0:
    sys.exit(1)
libc = ctypes.CDLL(None)
if libc.prctl(1, signal.SIGKILL, 0, 0, 0) or os.getppid() != int(sys.argv[1]):
    sys.exit(1)
os.umask(0o077)
resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
key = sys.stdin.buffer.read(65)
if len(key) != 64:
    sys.exit(1)
fd = os.memfd_create('gyro', 0)
if os.write(fd, key) != len(key):
    sys.exit(1)
os.lseek(fd, 0, 0)
os.set_inheritable(fd, True)
os.execv(sys.argv[2], sys.argv[2:] + ['--api-key-file', '/proc/self/fd/' + str(fd)])
`;

const unavailable = () =>
  new Error('The local model stopped. Disconnect and reconnect in Gyro.');
const busy = () => new Error('The local model is already in use.');

// The weights owner lends the checked descriptor until start settles.
// spawn duplicates it into the child, which can then use it independently.
function spawnModel(fd, model, socket) {
  if (
    !['qwen2.5-0.5b', 'qwen2.5-1.5b'].includes(model) ||
    !Number.isSafeInteger(fd) ||
    fd < 3
  )
    throw unavailable();
  const magic = Buffer.alloc(4);
  const info = fs.fstatSync(fd);
  if (
    !info.isFile() ||
    info.nlink !== 1 ||
    info.uid !== process.getuid() ||
    info.mode & 0o077 ||
    fs.readSync(fd, magic, 0, 4, 0) !== 4 ||
    magic.toString('latin1') !== 'GGUF'
  )
    throw unavailable();
  return childProcess.spawn(
    '/usr/bin/python3',
    [
      '-I',
      '-S',
      '-c',
      launch,
      String(process.pid),
      '/usr/bin/llama-server',
      '--host',
      socket,
      '--model',
      '/proc/self/fd/3',
      '--alias',
      model,
      '--no-webui',
      '--no-slots',
      '--log-disable',
      '--no-context-shift',
      '--parallel',
      '1',
      '--threads',
      '4',
      '--threads-http',
      '2',
      '--ctx-size',
      '16384',
      '--n-predict',
      '1024',
    ],
    {
      cwd: '/',
      env: { LANG: 'C.UTF-8' },
      stdio: ['pipe', 'ignore', 'ignore', fd],
    },
  );
}

function request(run, signal, path, { body, authenticate } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        socketPath: run.socket,
        agent: false,
        path,
        signal,
        method: body ? 'POST' : 'GET',
        headers: {
          Accept: body ? 'text/event-stream' : 'application/json',
          ...(authenticate && { Authorization: 'Bearer ' + run.key }),
          ...(body && {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(body),
          }),
        },
      },
      resolve,
    );
    req.on('error', reject);
    req.end(body);
  });
}

async function ready(run, signal) {
  for (;;) {
    signal.throwIfAborted();
    let health;
    try {
      health = await request(run, signal, '/health');
    } catch (error) {
      if (!['ENOENT', 'ECONNREFUSED'].includes(error.code)) throw error;
    }
    health?.destroy();
    if (health?.statusCode === 200) {
      // /health is public. Ensure private routes actually require the key.
      const probe = await request(run, signal, '/props');
      probe.destroy();
      if (probe.statusCode !== 401) throw unavailable();
      const authorized = await request(run, signal, '/props', {
        authenticate: true,
      });
      authorized.destroy();
      if (authorized.statusCode !== 200) throw unavailable();
      return;
    }
    if (health && health.statusCode !== 503) throw unavailable();
    await delay(150, undefined, { signal });
  }
}

function createEngine() {
  let current;

  function stop(run) {
    if (!run) return;
    if (!run.life.signal.aborted) {
      run.life.abort();
      run.child.kill('SIGKILL');
    }
    return run.done;
  }

  async function start({ fd, model, signal }) {
    if (current) throw busy();
    signal?.throwIfAborted();
    let directory, run;
    try {
      directory = fs.mkdtempSync('/tmp/gyro-');
      const socket = directory + '/gyro.sock';
      const key = randomBytes(32).toString('hex');
      const child = spawnModel(fd, model, socket);
      const life = new AbortController();
      run = current = { child, life, key, socket, model, ready: false };
      run.done = new Promise((resolve) => {
        child.once('error', () => life.abort());
        child.once('exit', () => life.abort());
        child.once('close', () => {
          life.abort();
          run.key = '';
          if (current === run) current = undefined;
          try {
            fs.unlinkSync(socket);
          } catch {}
          try {
            fs.rmdirSync(directory);
          } catch {}
          resolve();
        });
      });
      child.stdin.on('error', () => stop(run));
      child.stdin.end(key);
      const loading = AbortSignal.any([
        life.signal,
        AbortSignal.timeout(120000),
        ...(signal ? [signal] : []),
      ]);
      await ready(run, loading);
      loading.throwIfAborted();
      run.ready = true;
    } catch {
      if (run) await stop(run);
      else if (directory) {
        try {
          fs.rmdirSync(directory);
        } catch {}
      }
      signal?.throwIfAborted();
      throw new Error(
        'Could not load the local model. Check the installation and try again.',
      );
    }
  }

  async function streamChat({ model, messages, signal, onText }) {
    const run = current;
    if (!run?.ready || run.life.signal.aborted || model !== run.model)
      throw unavailable();
    if (run.busy) throw busy();
    signal?.throwIfAborted();
    const body = chatBody(model, messages);
    const reading = AbortSignal.any([
      run.life.signal,
      AbortSignal.timeout(300000),
      ...(signal ? [signal] : []),
    ]);
    let response;
    run.busy = true;
    try {
      response = await request(run, reading, '/v1/chat/completions', {
        body,
        authenticate: true,
      });
      if (
        response.statusCode !== 200 ||
        response.headers['content-type']?.split(';')[0].trim() !==
          'text/event-stream'
      )
        throw unavailable();
      const text = await readChat(response, reading, onText);
      reading.throwIfAborted();
      return text;
    } catch (error) {
      // Cancellation and token limits end only this generation. A broken worker
      // or invalid response requires an explicit reconnect, never a fallback.
      signal?.throwIfAborted();
      if (error instanceof ReplyLimit && !reading.aborted) throw error;
      await stop(run);
      throw unavailable();
    } finally {
      response?.destroy();
      run.busy = false;
    }
  }

  return { start, streamChat, close: () => stop(current) };
}

module.exports = { createEngine };
