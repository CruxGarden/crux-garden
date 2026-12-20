// Exercise only disposable folder identities and artificial metadata stamps.
// No providers, native owner, library database or file contents are needed.
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID, createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { watcher, identity } = require('./incoming.cjs');

const stamp = (s) => createHash('sha256').update(s).digest('hex');

async function setup(t) {
  const base = await fs.realpath(
    await fs.mkdtemp(join(tmpdir(), 'watch-policy-')),
  );
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const root = join(base, 'Export');
  await fs.mkdir(root);
  const source = await identity(root, true);
  const scope = {
    homeId: randomUUID(),
    authorId: randomUUID(),
    profile: stamp('private-profile'),
    destination: randomUUID(),
  };
  const key = 'files:watch:1:' + scope.homeId + ':' + scope.authorId;
  const settings = {};
  const db = {
    async putSetting(k, value) {
      settings[k] = value;
    },
    async removeSetting(k) {
      delete settings[k];
    },
  };
  const initial = stamp('reviewed');
  const job = {
    root,
    watchSource: source,
    watchStamp: initial,
    destination: scope.destination,
  };
  const f = { root, source, key, settings, db, scope, job, digest: initial };
  f.open = (overrides = {}) =>
    watcher(db, { ...scope, ...overrides }, settings, async (dir, signal) => {
      assert.equal(dir, root);
      return f.scan ? f.scan(signal) : f.digest;
    });
  f.watch = f.open();
  await f.watch.reviewed({ ...job, follow: true });
  f.enable = async () => {
    assert.equal(await f.watch.configure(true, f.watch.summary().offer), true);
    assert.equal(f.watch.summary().automatic, true);
  };
  return f;
}

test('a metadata watch defaults to manual and only its latest native offer can enable copying', async (t) => {
  const f = await setup(t);
  const { watch } = f;
  const summary = watch.summary();
  assert.deepEqual(Object.keys(summary).sort(), [
    'checked',
    'name',
    'offer',
    'state',
  ]);
  assert.equal(summary.name, 'Export');
  assert.equal(summary.state, 'current');
  assert.match(summary.offer, /^[0-9a-f-]{36}$/);
  assert.equal(watch.summary().offer, summary.offer);
  assert(!JSON.stringify(f.settings).includes(summary.offer));
  assert(!JSON.stringify(summary).includes(f.source));
  assert(!JSON.stringify(summary).includes(f.root));
  for (const value of ['true', 1, null, {}, undefined])
    assert.equal(await watch.configure(value, summary.offer), false);
  assert.equal(await watch.configure(true, 'unrelated'), false);
  await watch.reviewed(f.job);
  assert.notEqual(watch.summary().offer, summary.offer);
  assert.equal(await watch.configure(true, summary.offer), false);
  const previous = watch.summary().offer;
  const reopened = f.open();
  assert.equal(reopened.summary().offer, undefined);
  assert.equal(await reopened.poll(), true);
  assert.notEqual(reopened.summary().offer, previous);
  assert.equal(await reopened.configure(true, previous), false);
  const demo = f.open({ profile: undefined });
  await demo.poll();
  assert.equal(demo.summary().offer, undefined);
  assert.equal(await demo.configure(true, undefined), false);
  await f.enable();
  assert.equal(watch.summary().offer, undefined);
  await watch.configure(false);
  assert.equal(await watch.configure(true, previous), false);
});

test('the folder must still match the review when the person enables automatic additions', async (t) => {
  const f = await setup(t);
  const offer = f.watch.summary().offer;
  f.digest = stamp('unreviewed');
  assert.equal(await f.watch.configure(true, offer), false);
  assert.equal(f.watch.summary().state, 'changed');
  assert.equal(f.watch.summary().offer, undefined);
  await f.watch.poll();
  await f.watch.poll();
  assert.equal(f.watch.candidate(), undefined);
  f.digest = f.job.watchStamp;
  await f.watch.poll();
  assert.notEqual(f.watch.summary().offer, offer);
  const current = f.watch.summary().offer;
  await fs.rename(f.root, f.root + '-original');
  await fs.mkdir(f.root);
  assert.equal(await f.watch.configure(true, current), false);
  assert.equal(f.watch.summary().state, 'unavailable');
  assert.equal(f.open().summary().automatic, undefined);
});

test('permission survives restart only for the same reviewed source, path, member, Home and destination', async (t) => {
  const f = await setup(t);
  await f.enable();
  const saved = f.settings[f.key];
  const restarted = f.open();
  assert.equal(restarted.summary().automatic, true);
  assert.equal(restarted.candidate(), undefined);
  for (const field of ['profile', 'destination', 'homeId', 'authorId'])
    assert(!f.open({ [field]: randomUUID() }).summary()?.automatic);
  for (const field of ['root', 'stamp', 'source', 'reviewed']) {
    f.settings[f.key] = JSON.stringify({
      ...JSON.parse(saved),
      [field]: field === 'reviewed' ? 10 : randomUUID(),
    });
    assert.equal(f.open().summary().automatic, undefined);
  }
  f.settings[f.key] = JSON.stringify({ ...JSON.parse(saved), automatic: true });
  assert.equal(f.open().summary().automatic, undefined);
});

test('only two consecutive equal complete changes issue a one-use candidate', async (t) => {
  const f = await setup(t);
  await f.enable();
  const watch = f.open();
  for (const digest of [stamp('a'), stamp('b'), null, null, stamp('b')]) {
    f.digest = digest;
    await watch.poll();
    assert.equal(watch.candidate(), undefined);
  }
  assert.equal(await watch.poll(), false);
  const change = watch.candidate();
  assert.equal(change.root, f.root);
  assert.equal(change.source, f.source);
  assert.equal(change.stamp, f.digest);
  assert(change.valid());
  assert.equal(watch.candidate(), undefined);
  await watch.poll();
  assert.equal(watch.candidate(), undefined);
  f.digest = null;
  await watch.poll();
  assert.equal(change.valid(), false);
  assert.equal(watch.summary().automatic, true);
  f.digest = stamp('b');
  await watch.poll();
  assert.equal(watch.candidate(), undefined);
  await fs.rename(f.root, f.root + '-offline');
  await watch.poll();
  assert.equal(watch.summary().state, 'unavailable');
  assert.equal(watch.summary().automatic, true);
  await fs.rename(f.root + '-offline', f.root);
  await watch.poll();
  assert.equal(watch.candidate(), undefined);
  await watch.poll();
  const second = watch.candidate();
  assert(second.valid());
  await watch.close();
  assert(!second.valid());
  assert.equal(watch.candidate(), undefined);
});

test('verified completion advances the grant, risk pauses it durably, and resume cannot restore it', async (t) => {
  const f = await setup(t);
  await f.enable();
  async function next(label) {
    f.digest = stamp(label);
    await f.watch.poll();
    await f.watch.poll();
    return f.watch.candidate();
  }
  const copied = await next('one');
  await f.watch.reviewed({ ...f.job, watchStamp: copied.stamp });
  assert.equal(copied.valid(), false);
  assert.equal(await copied.pause(), false);
  assert.equal(f.open().summary().automatic, true);
  const risky = await next('two');
  assert.equal(await risky.pause(), true);
  assert.equal(risky.valid(), false);
  assert.equal(f.open().summary().automatic, undefined);
  assert.equal(await next('three'), undefined);
  await f.watch.reviewed({
    ...f.job,
    watchStamp: f.digest,
    automatic: true,
    completed: 12,
  });
  assert.equal(f.open().summary().automatic, undefined);
  await f.enable();
  assert.equal(await risky.pause(), false);
  assert.equal(f.watch.summary().automatic, true);
  await f.watch.forget();
  assert.equal(f.open().summary(), null);
  await f.watch.reviewed({ ...f.job, automatic: true });
  assert.equal(f.watch.summary(), null);
});

test('offline revocation stays possible and a late metadata scan cannot resurrect the grant', async (t) => {
  const f = await setup(t);
  await f.enable();
  const started = Promise.withResolvers(),
    finish = Promise.withResolvers();
  f.scan = async (signal) => {
    started.resolve(signal);
    await finish.promise;
    return stamp('late');
  };
  const polling = f.watch.poll();
  const signal = await started.promise;
  await fs.rename(f.root, f.root + '-offline');
  assert.equal(await f.watch.configure(false), true);
  assert.equal(signal.aborted, true);
  finish.resolve();
  assert.equal(await polling, false);
  assert.equal(f.open().summary().automatic, undefined);
  await f.watch.poll();
  assert.equal(f.watch.summary().state, 'unavailable');
  assert.equal(await f.watch.configure(false), true);
  assert.equal(f.watch.candidate(), undefined);
});

test('a failed durable pause blocks further work and allows an explicit retry', async (t) => {
  const f = await setup(t);
  await f.enable();
  f.digest = stamp('risky');
  await f.watch.poll();
  await f.watch.poll();
  const candidate = f.watch.candidate();
  const put = f.db.putSetting;
  f.db.putSetting = async () => {
    throw Error('storage unavailable');
  };
  await assert.rejects(candidate.pause(), /storage unavailable/);
  assert.equal(candidate.valid(), false);
  assert.equal(f.watch.summary().automatic, true);
  f.digest = stamp('different');
  await f.watch.poll();
  await f.watch.poll();
  assert.equal(f.watch.candidate(), undefined);
  f.db.putSetting = put;
  await f.watch.configure(false);
  assert.equal(f.open().summary().automatic, undefined);
});
