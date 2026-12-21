const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join, basename, dirname } = require('node:path');
const { createHash } = require('node:crypto');
const { Readable } = require('node:stream');
const { EventEmitter } = require('node:events');
const vm = require('node:vm');

const model = 'qwen2.5-0.5b';
const bytes = Buffer.from('GGUF synthetic model');
const good = () => ({
  statusCode: 200,
  headers: { 'content-length': String(bytes.length) },
  chunks: [bytes.subarray(0, 4), bytes.subarray(4)],
  complete: true,
});
const redirect = (location) => ({ statusCode: 302, headers: { location } });

// Keep fixture pins out of production. Evaluate the unmodified module with
// only a fake HTTPS implementation, then substitute a tiny in-memory pin.
async function fixture(t) {
  const dir = await fs.mkdtemp(join(tmpdir(), 'gyro-weights-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const root = join(await fs.realpath(dir), 'gyro-models');
  const file = join(root, model + '-instruct-q4_k_m.gguf');
  const requests = [],
    responses = [];
  const disk = { bavail: 2n ** 21n, bsize: 4096n };
  const io = { ...fs, statfs: async () => disk };
  const transport = {
    get(url, options, accept) {
      requests.push({ url, options });
      const req = new EventEmitter();
      req.setTimeout = () => {};
      queueMicrotask(() => {
        const reply = responses.shift();
        if (!reply || reply instanceof Error)
          return req.emit('error', reply ?? Error('Unplanned request'));
        accept(Object.assign(Readable.from(reply.chunks || []), reply));
      });
      return req;
    },
  };
  const module = {};
  vm.runInNewContext(
    (await fs.readFile(join(__dirname, 'gyro-weights.cjs'), 'utf8')) +
      '\nmodule.pins = catalog;',
    {
      module,
      Buffer,
      process,
      URL,
      AbortSignal,
      require(id) {
        if (id === 'node:https') return transport;
        if (id === 'node:fs/promises') return io;
        assert(['node:os', 'node:path', 'node:crypto'].includes(id));
        return require(id);
      },
    },
  );
  const { createWeights, WeightError } = module.exports;
  const service = createWeights(dir);
  const pins = module.pins.map((value) => ({ ...value }));
  Object.assign(module.pins[0], {
    bytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  });
  return {
    dir,
    root,
    file,
    disk,
    io,
    pins,
    requests,
    responses,
    WeightError,
    ...service,
  };
}

test('catalog is fixed, inspect is offline and a string cannot authorize a download', async (t) => {
  const f = await fixture(t);
  const { models, freeBytes, ramBytes } = await f.inspect();
  assert.equal(f.pins[0].bytes, 491400032);
  assert.equal(f.pins[1].bytes, 1117320736);
  assert.equal(models.length, 2);
  for (const pin of f.pins) {
    assert.match(pin.revision, /^[a-f0-9]{40}$/);
    assert.match(pin.sha256, /^[a-f0-9]{64}$/);
  }
  assert(models.every((item) => !item.installed && item.canInstall));
  assert(!JSON.stringify(models).includes('https:'));
  assert(freeBytes > 0 && ramBytes > 0);
  for (const download of [false, undefined, 1, 'true'])
    await assert.rejects(f.prepare({ model, download }), /Download this model/);
  for (const id of ['https://attacker.invalid/', '../escape', {}, 'qwen'])
    await assert.rejects(f.prepare({ model: id, download: true }), /supported/);
  assert.deepEqual(await fs.readdir(f.dir), []);
  f.disk.bavail = 1n;
  assert((await f.inspect()).models.every((item) => !item.canInstall));
  await assert.rejects(f.prepare({ model, download: true }), /space/);
  assert.equal(f.requests.length, 0);
});

test('explicit install redirects to the CDN, verifies disk bytes and reuses offline', async (t) => {
  const f = await fixture(t);
  const cdn = 'https://us.aws.cdn.hf.co/synthetic?signature=test';
  f.responses.push(redirect(cdn), good());
  const events = [];
  const result = await f.prepare({
    model,
    download: true,
    onProgress: (e) => events.push(e),
  });
  assert.equal(result, f.file);
  assert.deepEqual(await fs.readFile(result), bytes);
  assert.equal(f.requests.length, 2);
  assert.equal(
    f.requests[0].url.href,
    'https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/9217f5db79a29953eb74d5343926648285ec7e67/qwen2.5-0.5b-instruct-q4_k_m.gguf',
  );
  assert.equal(f.requests[1].url.href, cdn);
  for (const { options } of f.requests) {
    assert.equal(options.agent, false);
    assert.equal(options.rejectUnauthorized, true);
    assert.deepEqual(Object.keys(options.headers), ['Accept-Encoding']);
  }
  assert.deepEqual(
    events.map((e) => e.stage),
    ['download', 'download', 'verify', 'verify'],
  );
  assert.deepEqual(
    events.map((e) => e.bytes),
    [0, bytes.length, 0, bytes.length],
  );
  assert(events.every((e) => e.total === bytes.length));
  if (process.getuid) {
    assert.equal((await fs.stat(f.root)).mode & 0o777, 0o700);
    assert.equal((await fs.stat(f.file)).mode & 0o777, 0o600);
  }
  assert((await f.inspect()).models[0].installed);
  f.disk.bavail = 0n;
  assert.equal(await f.prepare({ model }), result);
  await fs.writeFile(result, Buffer.alloc(bytes.length));
  await assert.rejects(f.prepare({ model }), /failed verification/);
  assert(!(await f.inspect()).models[0].installed);
  assert.equal(f.requests.length, 2);
  f.disk.bavail = 2n ** 21n;
  f.responses.push(good());
  assert.equal(await f.prepare({ model, download: true }), result);
  assert.deepEqual(await fs.readFile(result), bytes);
});

test('refuse credentialed, off-host, downgraded or repeated redirects and sanitize failures', async (t) => {
  const f = await fixture(t);
  for (const url of [
    'http://huggingface.co/model',
    'https://huggingface.co:444/model',
    'https://huggingface.co.evil.invalid/data',
    'https://SECRET@huggingface.co/data',
    '//127.0.0.1/data',
    'file:///etc/passwd',
    'https://us.aws.cdn.hf.co/data#SECRET',
  ]) {
    const count = f.requests.length;
    f.responses.push(redirect(url));
    await assert.rejects(
      f.prepare({ model, download: true }),
      /Unexpected model download address/,
    );
    assert.equal(f.requests.length, count + 1);
  }
  f.responses.push(...Array(5).fill(redirect('/cycle')));
  await assert.rejects(f.prepare({ model, download: true }), /redirects/);
  f.responses.push(Error('SECRET ' + f.dir + ' https://example.invalid/path'));
  await assert.rejects(
    f.prepare({ model, download: true }),
    (error) =>
      error instanceof f.WeightError &&
      !/SECRET|https|gyro-weights/.test(error.message),
  );
  assert.deepEqual(await fs.readdir(f.root), []);
});

test('short, excessive, encoded, partial and corrupt bodies never become available', async (t) => {
  const f = await fixture(t);
  for (const patch of [
    { statusCode: 206 },
    { headers: { 'content-length': '2' } },
    { headers: { 'content-encoding': 'gzip' } },
    { complete: false },
    { chunks: [bytes.subarray(1)] },
    { chunks: [bytes, bytes] },
    { chunks: [Buffer.alloc(bytes.length)] },
  ]) {
    f.responses.push({ ...good(), ...patch });
    await assert.rejects(f.prepare({ model, download: true }), f.WeightError);
    assert.deepEqual(await fs.readdir(f.root), []);
  }
});

test('cancellation during either stage cleans up and cannot replace an existing model', async (t) => {
  const f = await fixture(t);
  await fs.mkdir(f.root, { mode: 0o700 });
  await fs.writeFile(f.file, 'old', { mode: 0o600 });
  for (const stage of ['download', 'verify']) {
    const cancel = new AbortController();
    f.responses.push(good());
    const work = f.prepare({
      model,
      download: true,
      signal: cancel.signal,
      onProgress(e) {
        if (e.stage === stage && e.bytes === e.total)
          cancel.abort(Error('SECRET'));
      },
    });
    await assert.rejects(f.prepare({ model }), /already/);
    await assert.rejects(work, /canceled/);
    assert.deepEqual(await fs.readFile(f.file, 'utf8'), 'old');
    assert.equal((await fs.readdir(f.root)).length, 1);
  }
});

test(
  'reject symlinked folders and linked files without touching their targets',
  {
    skip: process.platform === 'win32',
  },
  async (t) => {
    const f = await fixture(t);
    const other = join(f.dir, 'other');
    await fs.mkdir(other, { mode: 0o700 });
    await fs.symlink(other, f.root);
    await assert.rejects(f.inspect(), f.WeightError);
    await assert.rejects(f.prepare({ model, download: true }), f.WeightError);
    assert.deepEqual(await fs.readdir(other), []);
    await fs.unlink(f.root);
    await fs.mkdir(f.root, { mode: 0o700 });
    const target = join(other, 'target');
    await fs.writeFile(target, bytes, { mode: 0o600 });
    for (const link of [fs.symlink, fs.link]) {
      await link(target, f.file);
      await assert.rejects(f.prepare({ model, download: true }), f.WeightError);
      await fs.unlink(f.file);
      assert.deepEqual(await fs.readFile(target), bytes);
    }
    await fs.chmod(f.root, 0o755);
    await assert.rejects(f.inspect(), f.WeightError);
    assert.equal(f.requests.length, 0);
  },
);

test('an explicit prepare recovers only private UUID-v4 staging files after a crash', async (t) => {
  const f = await fixture(t);
  await fs.mkdir(f.root, { mode: 0o700 });
  const name = (n) => '.12345678-1234-4abc-8def-123456789ab' + n + '.part';
  const part = (n) => join(f.root, name(n));
  const write = (file) => fs.writeFile(file, 'keep', { mode: 0o600 });
  await write(part(0));
  await write(join(f.dir, name(1)));
  await fs.mkdir(part(2), { mode: 0o700 });
  await write(join(part(2), name(3)));
  await write(join(f.root, name(4).replace('-4abc', '-1abc')));
  await write(join(f.root, 'other.part'));
  await write(join(f.root, name(5) + '.bak'));
  if (process.getuid) {
    await fs.symlink(join(f.dir, name(1)), part(6));
    await fs.link(join(f.dir, name(1)), part(7));
    await write(part(8));
    await fs.chmod(part(8), 0o644);
  }
  const before = (await fs.readdir(f.root)).sort();
  await f.inspect();
  await assert.rejects(f.prepare({ model: '../invalid' }));
  await assert.rejects(
    f.prepare({ model, signal: AbortSignal.abort() }),
    /canceled/,
  );
  assert.deepEqual((await fs.readdir(f.root)).sort(), before);
  await assert.rejects(f.prepare({ model }), /Download this model/);
  assert.deepEqual(
    (await fs.readdir(f.root)).sort(),
    before.filter((s) => s !== name(0)),
  );
  assert.equal(await fs.readFile(join(f.dir, name(1)), 'utf8'), 'keep');
  assert.equal(await fs.readFile(join(part(2), name(3)), 'utf8'), 'keep');
  assert.equal(f.requests.length, 0);
});

test('cleanup leaves a replacement at an interrupted path untouched', async (t) => {
  const f = await fixture(t);
  await fs.mkdir(f.root, { mode: 0o700 });
  const part = join(f.root, '.01234567-1234-4abc-8def-0123456789ab.part');
  await fs.writeFile(part, 'part', { mode: 0o600 });
  f.io.lstat = async (name, ...args) => {
    const info = await fs.lstat(name, ...args);
    if (name === part) {
      f.io.lstat = fs.lstat;
      await fs.rename(part, part + '.old');
      await fs.writeFile(part, bytes, { mode: 0o600 });
    }
    return info;
  };
  await assert.rejects(f.prepare({ model, download: true }), f.WeightError);
  assert.deepEqual(await fs.readFile(part), bytes);
  assert.equal(f.requests.length, 0);
});

test('the larger model selects its own revision and lowercase Qwen filename', async (t) => {
  const f = await fixture(t);
  f.responses.push({ statusCode: 503, headers: {} });
  await assert.rejects(
    f.prepare({ model: 'qwen2.5-1.5b', download: true }),
    /unavailable/,
  );
  assert.equal(
    f.requests[0].url.href,
    'https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/91cad51170dc346986eccefdc2dd33a9da36ead9/qwen2.5-1.5b-instruct-q4_k_m.gguf',
  );
  assert.deepEqual(await fs.readdir(f.root), []);
});

test(
  'setup can retry a low-space crash but still checks actual free space before HTTPS',
  {
    skip: process.platform === 'win32',
  },
  async (t) => {
    const f = await fixture(t);
    await fs.mkdir(f.root, { mode: 0o700 });
    const part = join(f.root, '.01234567-1234-4abc-8def-0123456789ab.part');
    await fs.writeFile(part, Buffer.alloc(8192, 'w'), { mode: 0o600 });
    f.disk.bsize = 1n;
    f.disk.bavail = BigInt(256 * 1024 ** 2 + bytes.length - 1);
    const { models, freeBytes } = await f.inspect();
    assert.equal(freeBytes, Number(f.disk.bavail));
    assert(models[0].canInstall);
    assert.equal((await fs.stat(part)).size, 8192);
    // Another process consumed the released space between review and setup.
    await assert.rejects(f.prepare({ model, download: true }), /space/);
    assert.equal(f.requests.length, 0);
    assert.deepEqual(await fs.readdir(f.root), []);
    assert(!(await f.inspect()).models[0].canInstall);
  },
);

test('a full staging file survives restart for a fresh offline verification even when disk space is tight', async (t) => {
  const f = await fixture(t);
  await fs.mkdir(f.root, { mode: 0o700 });
  const part = join(f.root, '.01234567-1234-4abc-8def-0123456789ab.part');
  await fs.writeFile(part, bytes, { mode: 0o600 });
  f.disk.bavail = 0n;
  const inventory = await f.inspect();
  const [small, large] = inventory.models;
  assert.equal(small.installed, false);
  assert.equal(small.recoverable, true);
  assert.equal(small.canInstall, false);
  assert.equal(large.recoverable, false);
  assert(!JSON.stringify(inventory).includes('01234567'));
  const abort = new AbortController();
  await assert.rejects(
    f.prepare({
      model,
      download: false,
      signal: abort.signal,
      onProgress: () => abort.abort(),
    }),
    /canceled/,
  );
  assert.deepEqual(await fs.readFile(part), bytes);
  const events = [];
  assert.equal(
    await f.prepare({
      model,
      download: false,
      onProgress: (e) => events.push(e.stage),
    }),
    f.file,
  );
  assert.deepEqual(events, ['verify', 'verify']);
  assert.deepEqual(await fs.readFile(f.file), bytes);
  assert.deepEqual(await fs.readdir(f.root), [basename(f.file)]);
  assert((await f.inspect()).models[0].installed);
  assert.equal(f.requests.length, 0);
});

test('a bad candidate cannot discard another complete offline download of the same size', async (t) => {
  const f = await fixture(t);
  await fs.mkdir(f.root, { mode: 0o700 });
  for (const digit of ['1', '2']) {
    const name = '.01234567-1234-4abc-8def-0123456789a' + digit + '.part';
    await fs.writeFile(join(f.root, name), bytes, { mode: 0o600 });
  }
  // The directory order is filesystem-specific. Damage the first entry.
  const dir = await fs.opendir(f.root);
  const first = await dir.read();
  await dir.close();
  await fs.writeFile(join(f.root, first.name), Buffer.alloc(bytes.length));
  f.disk.bavail = 0n;
  assert((await f.inspect()).models[0].recoverable);
  await f.prepare({ model, download: false });
  assert.deepEqual(await fs.readFile(f.file), bytes);
  assert.equal(f.requests.length, 0);
});

test(
  'recovery syncs saved bytes and published names before launch and can retry a failed flush offline',
  { skip: process.platform === 'win32' },
  async (t) => {
    const f = await fixture(t);
    await fs.mkdir(f.root, { mode: 0o700 });
    const part = join(f.root, '.01234567-1234-4abc-8def-0123456789ab.part');
    await fs.writeFile(part, bytes, { mode: 0o600 });
    const events = [];
    let failed = false;
    f.io.open = async (name, ...args) => {
      const handle = await fs.open(name, ...args);
      const sync = handle.sync.bind(handle);
      handle.sync = async () => {
        if (name === f.root) {
          assert.deepEqual(await fs.readFile(f.file), bytes);
          if (!failed) {
            failed = true;
            throw Error('Flush failed');
          }
        }
        await sync();
        events.push(name);
      };
      return handle;
    };
    const start = () =>
      f.prepare({
        model,
        download: false,
        onVerified: () => events.push('start'),
      });
    await assert.rejects(start(), f.WeightError);
    assert.deepEqual(events, [part]);
    assert.equal(await start(), f.file);
    assert(events.includes(f.root));
    assert(events.includes(dirname(f.root)));
    assert.equal(events.at(-1), 'start');
    assert.equal(f.requests.length, 0);
  },
);

test('a corrupt interrupted model cannot replace an existing file or silently start a new download', async (t) => {
  const f = await fixture(t);
  await fs.mkdir(f.root, { mode: 0o700 });
  await fs.writeFile(f.file, 'old', { mode: 0o600 });
  const part = join(f.root, '.01234567-1234-4abc-8def-0123456789ab.part');
  await fs.writeFile(part, Buffer.alloc(bytes.length), { mode: 0o600 });
  assert((await f.inspect()).models[0].recoverable);
  await assert.rejects(
    f.prepare({ model, download: false }),
    /failed verification/,
  );
  assert.deepEqual(await fs.readFile(f.file, 'utf8'), 'old');
  assert.equal((await f.inspect()).models[0].recoverable, false);
  assert.equal(f.requests.length, 0);
  f.responses.push(good());
  await f.prepare({ model, download: true });
  assert.deepEqual(await fs.readFile(f.file), bytes);
});

test(
  'launch borrows exactly the verified descriptor on install, recovery and reuse and cannot leak it',
  { skip: process.platform === 'win32' },
  async (t) => {
    const f = await fixture(t);
    const io = require('node:fs');
    const part = join(f.root, '.01234567-1234-4abc-8def-0123456789ab.part');
    f.responses.push(good());
    for (const step of ['install', 'recover', 'reuse', 'failed-start']) {
      if (step === 'recover') await fs.rename(f.file, part);
      let borrowed;
      const work = f.prepare({
        model,
        download: step === 'install',
        async onVerified(fd) {
          borrowed = fd;
          const copy = Buffer.alloc(bytes.length);
          assert.equal(io.readSync(fd, copy), bytes.length);
          assert.deepEqual(copy, bytes);
          assert.equal(io.fstatSync(fd).ino, io.statSync(f.file).ino);
          if (step === 'failed-start') throw Error('private failure');
        },
      });
      if (step === 'failed-start') {
        await assert.rejects(work, /verified but could not start/);
        assert((await f.inspect()).models[0].installed);
      } else await work;
      assert(Number.isInteger(borrowed));
      assert.throws(() => io.fstatSync(borrowed), { code: 'EBADF' });
    }
    assert.equal(f.requests.length, 1);
  },
);

async function damagedFixture(t) {
  const f = await fixture(t);
  await fs.mkdir(f.root, { mode: 0o700 });
  await fs.writeFile(f.file, Buffer.alloc(bytes.length), { mode: 0o600 });
  f.disk.bavail = 0n;
  const before = (await f.inspect()).models[0];
  assert(before.installed && !before.canInstall && !before.repair);
  await assert.rejects(f.prepare({ model }), /failed verification/);
  const [small, large] = (await f.inspect()).models;
  assert(!small.installed && !small.canInstall && !small.recoverable);
  assert(!large.repair);
  assert.match(small.repair, /^[a-f0-9-]{36}$/);
  return { ...f, repair: small.repair };
}

test('low space allows a separate offline recheck and removal of only the damaged copy', async (t) => {
  const f = await damagedFixture(t);
  const part = join(f.root, '.01234567-1234-4abc-8def-0123456789ab.part');
  await fs.writeFile(part, 'keep', { mode: 0o600 });
  const events = [];
  await f.removeDamaged({
    model,
    repair: f.repair,
    beforeRemove: () => {},
    onProgress: (e) => events.push([e.stage, e.bytes]),
  });
  assert.deepEqual(events, [
    ['verify', 0],
    ['verify', bytes.length],
  ]);
  assert.deepEqual(await fs.readdir(f.root), [basename(part)]);
  assert.equal(f.requests.length, 0);
  const item = (await f.inspect()).models[0];
  assert(!item.installed && !item.repair);
});

const removal = (f, options = {}) =>
  f.removeDamaged({ model, repair: f.repair, beforeRemove() {}, ...options });

test('inventory, preparation, denied access and cancellation retire removal choices', async (t) => {
  const f = await damagedFixture(t);
  const review = async () => (await f.inspect()).models[0].repair;
  const repair = await review();
  assert.notEqual(repair, f.repair);
  await assert.rejects(removal(f), f.WeightError);
  await assert.rejects(f.prepare({ model }), /failed verification/);
  await assert.rejects(removal(f, { repair }), f.WeightError);
  const abort = new AbortController();
  for (const options of [
    { model: 'qwen2.5-1.5b' },
    { beforeRemove: undefined },
    {
      beforeRemove() {
        throw Error('denied');
      },
    },
    {
      signal: abort.signal,
      onProgress(e) {
        if (e.bytes) abort.abort();
      },
    },
  ]) {
    f.repair = await review();
    await assert.rejects(removal(f, options), f.WeightError);
    await assert.rejects(removal(f), f.WeightError);
    assert.deepEqual(await fs.readFile(f.file), Buffer.alloc(bytes.length));
  }
  assert.equal(f.requests.length, 0);
});

test('room for a normal install or a complete staging file prevents removal', async (t) => {
  const f = await damagedFixture(t);
  f.disk.bavail = 2n ** 21n;
  await assert.rejects(removal(f), f.WeightError);
  assert(!(await f.inspect()).models[0].repair);
  f.disk.bavail = 0n;
  f.repair = (await f.inspect()).models[0].repair;
  assert(f.repair);
  const part = join(f.root, '.01234567-1234-4abc-8def-0123456789ab.part');
  await fs.writeFile(part, bytes, { mode: 0o600 });
  await assert.rejects(removal(f), f.WeightError);
  assert(!(await f.inspect()).models[0].repair);
  assert.deepEqual(await fs.readFile(part), bytes);
  assert.deepEqual(await fs.readFile(f.file), Buffer.alloc(bytes.length));
  assert.equal(f.requests.length, 0);
});

test(
  'a changed file, link, or redirected model directory cannot inherit a failed digest',
  { skip: process.platform === 'win32' },
  async (t) => {
    for (const change of [
      'replace',
      'rewrite',
      'link',
      'redirect',
      'private',
    ]) {
      const f = await damagedFixture(t);
      const other = join(f.dir, 'other');
      if (change === 'replace') {
        await fs.rename(f.file, other);
        await fs.writeFile(f.file, Buffer.alloc(bytes.length), { mode: 0o600 });
      }
      if (change === 'rewrite') await fs.writeFile(f.file, bytes);
      if (change === 'link') await fs.link(f.file, other);
      if (change === 'redirect') {
        await fs.rename(f.root, other);
        await fs.symlink(other, f.root);
      }
      if (change === 'private') await fs.chmod(f.root, 0o755);
      await assert.rejects(removal(f), f.WeightError);
      assert.deepEqual(
        await fs.readFile(f.file),
        change === 'rewrite' ? bytes : Buffer.alloc(bytes.length),
      );
      if (['replace', 'rewrite'].includes(change)) {
        const item = (await f.inspect()).models[0];
        assert(item.installed && !item.repair);
      }
    }
  },
);

test('size alone and incomplete verification cannot authorize removal', async (t) => {
  const f = await fixture(t);
  await fs.mkdir(f.root, { mode: 0o700 });
  f.disk.bavail = 0n;
  await fs.writeFile(f.file, 'short', { mode: 0o600 });
  await assert.rejects(f.prepare({ model }), /failed verification/);
  assert(!(await f.inspect()).models[0].repair);
  await fs.writeFile(f.file, Buffer.alloc(bytes.length));
  await assert.rejects(
    f.prepare({
      model,
      onProgress() {
        throw Error('read failed');
      },
    }),
    f.WeightError,
  );
  assert(!(await f.inspect()).models[0].repair);
});

test('the second digest rejects repaired or different bytes even with indistinguishable metadata', async (t) => {
  for (const contents of [bytes, Buffer.alloc(bytes.length, 1)]) {
    const f = await damagedFixture(t);
    const original = await fs.lstat(f.file, { bigint: true });
    await fs.writeFile(f.file, contents);
    f.io.lstat = (name, options) =>
      name === f.file ? original : fs.lstat(name, options);
    f.io.open = async (name, ...args) => {
      const handle = await fs.open(name, ...args);
      if (name === f.file) handle.stat = async () => original;
      return handle;
    };
    await assert.rejects(removal(f), f.WeightError);
    assert.deepEqual(await fs.readFile(f.file), contents);
    assert(!(await f.inspect()).models[0].repair);
  }
});

test(
  'an unlink failure needs a new choice and a failed directory flush leaves inventory usable',
  { skip: process.platform === 'win32' },
  async (t) => {
    const f = await damagedFixture(t);
    f.io.unlink = async () => {
      throw Error('busy');
    };
    await assert.rejects(removal(f), f.WeightError);
    f.io.unlink = fs.unlink;
    await assert.rejects(removal(f), f.WeightError);
    f.repair = (await f.inspect()).models[0].repair;
    let flushed = false;
    f.io.open = async (name, ...args) => {
      const handle = await fs.open(name, ...args);
      if (name === f.root)
        handle.sync = async () => {
          assert.deepEqual(await fs.readdir(f.root), []);
          flushed = true;
          throw Error('flush failed');
        };
      return handle;
    };
    await assert.rejects(removal(f), f.WeightError);
    assert(flushed);
    const item = (await f.inspect()).models[0];
    assert(!item.installed && !item.repair);
    assert.equal(f.requests.length, 0);
  },
);
