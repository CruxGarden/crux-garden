// Real Files owner, synthetic downloads. Poll explicitly without a clock,
// network account, HTTP listener or access to an existing Home.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
// The migration module captures hashStream when loaded. Keep a test-local
// spy on that reference to simulate one large digest without large I/O.
const hashStream = test.mock.method(
  require('./object-store.cjs'),
  'hashStream',
);
const { openFiles } = require('./file-owner.cjs');
hashStream.mock.restore();
const api = resolve(process.env.FILES_API || '../api/build/local-runtime');

async function folder(t) {
  const base = fs.realpathSync(
    fs.mkdtempSync(join(tmpdir(), 'incoming-auto-')),
  );
  const profile = join(base, 'profile');
  const root = join(base, 'downloads');
  fs.mkdirSync(profile);
  fs.mkdirSync(root);
  let owner;
  t.after(async () => {
    await owner?.close();
    fs.rmSync(base, { recursive: true, force: true });
  });
  async function restart() {
    await owner?.close();
    owner = await openFiles(api, profile, undefined, undefined, false);
  }
  await restart();
  const read = () => owner.request({ op: 'read' });
  async function request(op, value, overrides = {}) {
    const { rows, revision } = await read();
    return owner.request({ op, value, id: rows[0].id, revision, ...overrides });
  }
  async function send(...args) {
    const result = await request(...args);
    assert.ifError(result.error);
    return result;
  }
  async function poll(count = 1) {
    for (let i = 0; i < count; i++) await owner.pollChanges();
    return read();
  }
  function write(name, bytes) {
    const file = join(root, name);
    fs.writeFileSync(file, bytes);
    return file;
  }
  const history = () => send('transferHistory', { index: 0 });
  const inspect = () =>
    send('inspect', { folder: 'incoming', urls: [pathToFileURL(root).href] });
  const original = write('first.txt', 'original bytes');
  await inspect();
  const initial = await send('migrate', { watch: true });
  assert.equal(initial.watch.state, 'current');
  assert.notEqual(initial.watch.automatic, true);
  const first = initial.rows.find((row) => row.title === 'first.txt');
  assert.ok(first);
  async function enable() {
    const { watch } = await read();
    assert.ok(watch.offer);
    const reply = await send('watchAuto', { enable: true, offer: watch.offer });
    assert.equal(reply.watch.automatic, true);
    return reply;
  }
  async function onlyOriginal() {
    const state = await read();
    assert.deepEqual(state.rows, initial.rows);
    assert.equal(state.migration, null);
    assert.equal((await history()).total, 1);
    assert.equal(
      (await send('preview', undefined, { id: first.id })).text,
      'original bytes',
    );
    return state;
  }
  return {
    base,
    root,
    initial,
    first,
    original,
    write,
    read,
    request,
    send,
    restart,
    poll,
    schedule: (enqueue) => owner.pollChanges(enqueue),
    history,
    inspect,
    enable,
    onlyOriginal,
  };
}

test('metadata watching alone never authorizes copying and only the current native root may opt in', async (t) => {
  const f = await folder(t);
  const grant = { enable: true, offer: f.initial.watch.offer };
  for (const [value, opts] of [
    [{ enable: true }],
    [{ ...grant, offer: 'not-the-offer' }],
    [grant, { browser: true }],
    [grant, { id: f.first.id }],
    [grant, { revision: 'stale' }],
  ]) {
    assert.ok((await f.request('watchAuto', value, opts)).error);
    assert.notEqual((await f.read()).watch.automatic, true);
  }
  f.write('later.txt', 'waiting for approval');
  assert.equal((await f.poll(3)).watch.state, 'changed');
  assert.ok((await f.request('watchAuto', grant)).error);
  await f.onlyOriginal();
  await f.restart();
  await f.poll(2);
  await f.onlyOriginal();
  const review = await f.send('inspect', { folder: 'watched' });
  assert.equal(review.migration.incoming.added, 1);
  assert.equal((await f.send('migrate')).watch.state, 'current');
});

test('consent cannot be replayed after a restart, a folder change during confirmation or revocation', async (t) => {
  const f = await folder(t);
  const grant = (offer) => f.request('watchAuto', { enable: true, offer });
  await f.restart();
  const current = await f.poll();
  assert.equal(current.watch.state, 'current');
  assert.ok((await grant(f.initial.watch.offer)).error);
  // No timer tick between showing the offer and clicking Enable.
  const extra = f.write('unexpected.txt', 'arrived during confirmation');
  const denied = await grant(current.watch.offer);
  assert.ok(denied.error);
  assert.equal(denied.watch.state, 'changed');
  fs.unlinkSync(extra);
  const fresh = await f.poll();
  assert.ok((await grant(current.watch.offer)).error);
  await f.enable();
  await f.send('watchAuto', { enable: false });
  assert.ok((await grant(fresh.watch.offer)).error);
  await f.onlyOriginal();
});

test('revocation after the second observation invalidates the queued copy', async (t) => {
  const f = await folder(t);
  await f.enable();
  f.write('queued.txt', 'withdrawn');
  await f.poll();
  let queued = 0;
  await f.schedule(async (copy) => {
    queued++;
    await f.send('watchAuto', { enable: false });
    return copy();
  });
  assert.equal(queued, 1);
  await f.restart();
  assert.notEqual((await f.poll(2)).watch.automatic, true);
  await f.onlyOriginal();
});

test('an unrelated foreground review cannot strand a queued automatic addition', async (t) => {
  const f = await folder(t);
  await f.enable();
  f.write('queued.txt', 'waiting');
  await f.poll();
  const other = join(f.base, 'other');
  fs.mkdirSync(other);
  fs.writeFileSync(join(other, 'manual.txt'), 'manual');
  await f.schedule(async (copy) => {
    // Another review acquired the owner after the scan but before dispatch.
    const review = await f.send('inspect', {
      folder: 'incoming',
      urls: [pathToFileURL(other).href],
    });
    assert.equal(review.migration.count, 1);
    assert.equal(await copy(), false);
  });
  await f.send('cancel');
  await f.onlyOriginal();
  const saved = await f.poll();
  assert.equal(saved.watch.state, 'current');
  assert.equal(
    saved.rows.filter((row) => row.title === 'queued.txt').length,
    1,
  );
  assert.equal(
    saved.rows.some((row) => row.title === 'manual.txt'),
    false,
  );
  await f.restart();
  await f.poll(2);
  assert.equal((await f.history()).total, 2);
});

test('a partial download between identical scans breaks the pair of stable observations', async (t) => {
  const f = await folder(t);
  await f.enable();
  f.write('complete.txt', 'ready');
  await f.poll();
  const placeholder = f.write('partial.crdownload', 'not ready');
  await f.poll(2);
  fs.unlinkSync(placeholder);
  await f.poll();
  await f.onlyOriginal();
  const saved = await f.poll();
  assert.equal(saved.watch.state, 'current');
  assert.equal(saved.rows.filter((r) => r.title === 'complete.txt').length, 1);
  assert.equal((await f.history()).total, 2);
});

test('Trash exclusions survive restart without bringing back a held original or accepting its siblings', async (t) => {
  const f = await folder(t);
  await f.enable();
  const trashed = await f.send('trash', undefined, { id: f.first.id });
  await f.restart();
  f.write('also-new.txt', 'wait for review');
  const blocked = await f.poll(3);
  assert.equal(blocked.watch.state, 'changed');
  assert.notEqual(blocked.watch.automatic, true);
  assert.deepEqual(blocked.rows, trashed.rows);
  assert.equal((await f.history()).total, 1);
  const review = await f.send('inspect', { folder: 'watched' });
  assert.equal(review.migration.incoming.held, 1);
  assert.equal(review.migration.incoming.added, 1);
});

test('a stable addition is verified once, restarts keep consent and the same folder never duplicates a receipt', async (t) => {
  const f = await folder(t);
  await f.enable();
  assert.ok(
    (await f.request('watchAuto', { enable: false }, { browser: true })).error,
  );
  await f.restart();
  assert.equal((await f.poll()).watch.automatic, true);
  f.write('new.txt', 'unfinished');
  assert.equal((await f.poll()).watch.state, 'changed');
  await f.onlyOriginal();
  const final = 'all bytes 🌱';
  f.write('new.txt', final);
  await f.poll();
  await f.onlyOriginal();
  const saved = await f.poll();
  assert.equal(saved.watch.state, 'current');
  assert.equal(saved.watch.automatic, true);
  assert.equal(saved.migration, null);
  assert.deepEqual(
    saved.rows.find((row) => row.id === f.first.id),
    f.first,
  );
  const copies = saved.rows.filter((row) => row.title === 'new.txt');
  assert.equal(copies.length, 1);
  assert.equal(
    (await f.send('preview', undefined, { id: copies[0].id })).text,
    final,
  );
  const { total, receipt } = await f.history();
  assert.equal(total, 2);
  assert.equal(receipt.verified, 1);
  assert.equal(receipt.verifiedBytes, Buffer.byteLength(final));
  assert.equal(receipt.stopped, false);
  assert.equal(receipt.remaining, 0);
  assert.doesNotMatch(
    JSON.stringify(receipt),
    /incoming-auto-|new\.txt|all bytes/,
  );
  await f.restart();
  const again = await f.poll(3);
  assert.deepEqual(again.rows, saved.rows);
  assert.equal((await f.history()).total, 2);
  assert.equal((await f.inspect()).migration.count, 0);
});

test('a replacement at the same path gets no authority and offline revocation survives reconnect', async (t) => {
  const f = await folder(t);
  await f.enable();
  f.write('pending.txt', 'not copied');
  await f.poll();
  const parked = join(f.base, 'parked');
  fs.renameSync(f.root, parked);
  fs.mkdirSync(f.root);
  f.write('private.txt', 'different folder');
  const replaced = await f.poll(2);
  assert.equal(replaced.watch.state, 'unavailable');
  assert.doesNotMatch(JSON.stringify(replaced), /private\.txt|incoming-auto-/);
  await f.onlyOriginal();
  fs.rmSync(f.root, { recursive: true });
  assert.equal((await f.poll()).watch.state, 'unavailable');
  const off = await f.send('watchAuto', { enable: false });
  assert.notEqual(off.watch.automatic, true);
  fs.renameSync(parked, f.root);
  await f.restart();
  const again = await f.poll(3);
  assert.equal(again.watch.state, 'changed');
  assert.notEqual(again.watch.automatic, true);
  await f.onlyOriginal();
});

for (const reason of [
  'changed source',
  'missing source',
  'outside hard link',
  'a batch of 101 additions',
  'one file over 1 GiB',
  'a combined size over 1 GiB',
]) {
  test(reason + ' pauses automatic copying for the entire batch', async (t) => {
    const f = await folder(t);
    await f.enable();
    f.write('also-new.txt', 'must wait');
    hashStream.mock.resetCalls();
    if (reason === 'changed source') f.write('first.txt', 'new version');
    if (reason === 'missing source') fs.unlinkSync(f.original);
    if (reason === 'outside hard link') {
      const outside = join(f.base, 'outside.txt');
      fs.writeFileSync(outside, 'unapproved bytes');
      try {
        fs.linkSync(outside, join(f.root, 'linked.txt'));
      } catch (error) {
        if (['EPERM', 'ENOTSUP', 'ENOSYS'].includes(error.code))
          return t.skip('Hard links unavailable');
        throw error;
      }
    }
    if (reason === 'a batch of 101 additions')
      for (let i = 0; i < 100; i++) f.write(i + '.txt', 'x');
    const combined = reason === 'a combined size over 1 GiB';
    if (combined || reason === 'one file over 1 GiB') {
      // An individual file of exactly 1 GiB fits, but not alongside
      // also-new.txt. Larger files must fail even before the digest.
      const large = f.write('large.bin', 'x');
      const bytes = 1024 ** 3 + (combined ? 0 : 1);
      const { lstat } = fs.promises;
      t.mock.method(fs.promises, 'lstat', async (path, ...args) => {
        const stat = await lstat(path, ...args);
        if (path === large)
          stat.size = typeof stat.size === 'bigint' ? BigInt(bytes) : bytes;
        return stat;
      });
      if (combined)
        hashStream.mock.mockImplementationOnce(async () => 'a'.repeat(64));
    }
    const blocked = await f.poll(3);
    assert.equal(hashStream.mock.callCount(), Number(combined));
    assert.equal(blocked.watch.state, 'changed');
    assert.notEqual(blocked.watch.automatic, true);
    await f.onlyOriginal();
    if (reason === 'missing source')
      assert.equal(fs.existsSync(f.original), false);
    if (reason === 'changed source')
      assert.equal(fs.readFileSync(f.original, 'utf8'), 'new version');
  });
}

test('the hundred-file limit counts additions in the transfer, not unchanged originals', async (t) => {
  const f = await folder(t);
  await f.enable();
  for (let i = 0; i < 100; i++) f.write(i + '.txt', 'x');
  await f.poll();
  await f.onlyOriginal();
  const saved = await f.poll();
  assert.equal(saved.watch.automatic, true);
  assert.equal(saved.watch.state, 'current');
  assert.equal(saved.rows.filter((r) => r.file === 'original').length, 101);
  const { total, receipt } = await f.history();
  assert.equal(total, 2);
  assert.equal(receipt.verified, 100);
  assert.equal(receipt.verifiedBytes, 100);
});
