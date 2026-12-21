// Optional two-build check. Use absolute paths to unpacked Home runtimes.
// PREVIOUS_HOME_RUNTIME=/old/runtime HOME_RUNTIME=/new/runtime node --test tools/home-runtime/atlas-rollback.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');

const previous = process.env.PREVIOUS_HOME_RUNTIME;
const current = process.env.HOME_RUNTIME;
const photo = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGPgTNQEAAEKAJRDd0sCAAAAAElFTkSuQmCC',
  'base64',
);
const name = 'Winter journal';
const turns = ['Where?', 'In the greenhouse.'];

// Only the membership metadata needed to reach the persistent index path.
// The named conversation and the photo use the installed owner throughout.
async function addMemberships(db, root) {
  const rows = Array.from({ length: 10000 }, () => [randomUUID(), randomUUID()]);
  const now = new Date().toISOString();
  await db.run(
    `INSERT INTO cruxes(id,slug,title,kind,author_id,home_id,meta,created,updated)
     SELECT j.value->>0,j.value->>0,'Page','page',c.author_id,c.home_id,'{}',?,?
     FROM json_each(?) j CROSS JOIN cruxes c ON c.id=?`,
    [now, now, rows, root],
  );
  await db.run(
    `INSERT INTO dimensions(id,source_id,target_id,type,kind,author_id,home_id,created,updated)
     SELECT j.value->>1,c.id,j.value->>0,'garden','membership',c.author_id,c.home_id,?,?
     FROM json_each(?) j CROSS JOIN cruxes c ON c.id=?`,
    [now, now, rows, root],
  );
}

const skip =
  process.platform === 'win32' || !previous || !current
    ? 'Use both Home runtime paths on a Unix host'
    : false;
test('Atlas recovers a closed profile across interruption and rollback', { skip }, async (t) => {
  const base = fs.mkdtempSync(join(tmpdir(), 'atlas-rollback-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const dir = join(base, '.local', 'share', 'Crux Garden Home', 'Home-v1');
  const source = join(base, 'takeout');
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(source);
  fs.writeFileSync(join(source, 'Dawn.png'), photo);
  fs.writeFileSync(
    join(source, 'Dawn.png.supplemental-metadata.json'),
    JSON.stringify({
      title: 'Dawn.png',
      photoTakenTime: { timestamp: '1630258942' },
    }),
  );

  let profile, root, photoId, topic;
  let access = 'drafts';
  async function session(runtime, run) {
    const { startHome } = require(join(runtime, 'home.cjs'));
    const home = await startHome(runtime, dir, {
      // Every launch starts without Qt's in-memory retry identity. The
      // current TV owner must adopt the older installation exactly once.
      tvHome: runtime === current ? base : undefined,
      access: () => access,
      localInference: {
        discoverModels: async () => ['fixture'],
        streamChat: async ({ onText }) => {
          onText(turns[1]);
          return turns[1];
        },
      },
    });
    try {
      profile ??= home.profile;
      assert.ok(profile);
      assert.equal(home.profile, profile);
      await run(home);
    } finally {
      await home.close();
    }
  }
  async function closed(runtime, run) {
    const db = await require(runtime).LocalGraphRuntime.open(
      join(dir, 'files.db'),
    );
    try {
      await run(db);
    } finally {
      await db.close();
    }
  }

  await session(previous, async (home) => {
    const provider = 'lmstudio',
      model = 'fixture';
    await home.chat({ op: 'models', provider });
    const connected = await home.chat({ op: 'connect', provider, model });
    assert.equal(connected.connected, true);
    const answer = await home.chat({
      op: 'send',
      provider,
      model,
      name,
      prompt: turns[0],
    });
    assert.ifError(answer.error);
    topic = answer.topic;
    assert.ok(topic.id);
    assert.equal(topic.name, name);
    assert.deepEqual(topic.turns, turns);
    const first = await home.request({ op: 'read' });
    root = first.rows[0].id;
    const review = await home.request({
      op: 'inspect',
      id: root,
      revision: first.revision,
      value: { folder: 'takeout', urls: [pathToFileURL(source).href] },
    });
    assert.ifError(review.error);
    const imported = await home.request({
      op: 'migrate',
      id: root,
      revision: review.revision,
    });
    assert.ifError(imported.error);
    assert.equal(imported.migration, null);
    photoId = imported.rows.find((row) => row.title === 'Dawn.png').id;
  });
  fs.rmSync(source, { recursive: true });
  await closed(previous, (db) => addMemberships(db, root));

  async function checkSeal(db, version, id = 1) {
    const seals = await db.all('SELECT id,owner FROM home_atlas_cache');
    assert.equal(seals.length, 1);
    assert.equal(seals[0].id, id);
    assert.equal(JSON.parse(seals[0].owner)[0], version);
  }
  async function reopen(runtime, version) {
    await session(runtime, async (home) => {
      let id = 0;
      async function navigate(op, options) {
        const reply = await home.navigate({
          v: 1,
          id: ++id,
          op,
          windowed: true,
          ...options,
        });
        return reply.result;
      }
      const query = version === 7 ? 'captured:2021' : 'type:png';
      const { hits, revision } = await navigate('map', { query });
      assert.deepEqual(hits.items.map((row) => row.id), [photoId]);
      const preview = (cruxId) => navigate('atlasPreview', { cruxId, revision });
      assert.equal((await preview(photoId)).detail.captured, 1630258942000);
      assert.deepEqual(await preview(topic.id), { status: 'unavailable' });
      const output = join(base, 'recovered.png');
      const exported = await home.request({
        op: 'export',
        id: photoId,
        revision,
        value: pathToFileURL(output).href,
        windowed: true,
      });
      assert.ifError(exported.error);
      assert.deepEqual(fs.readFileSync(output), photo);
      fs.unlinkSync(output);
      access = 'off';
      const denied = await home.chat({ op: 'history' });
      assert.match(denied.error, /AI is off/);
      assert.ok(!JSON.stringify(denied).includes(name));
      assert.equal(denied.topic, undefined);
      access = 'drafts';
      const history = await home.chat({ op: 'history' });
      assert.deepEqual(history.topic, topic);
    });
    await closed(runtime, (db) => checkSeal(db, version));
  }

  await reopen(previous, 6);
  // Fail the worker's last statement. Its partial projection must never
  // become a reusable seal, even for another launch of the same version.
  await closed(previous, (db) =>
    db.run(`
    CREATE TRIGGER interrupt_upgrade BEFORE UPDATE ON home_atlas_cache
    WHEN OLD.id=2 AND NEW.id=1 BEGIN SELECT RAISE(ABORT,'stop before seal'); END`),
  );
  await session(current, async (home) => {
    await assert.rejects(
      home.navigate({
        v: 1,
        id: 1,
        op: 'map',
        windowed: true,
        query: 'captured:2021',
      }),
      /stop before seal/,
    );
  });
  await closed(current, async (db) => {
    await checkSeal(db, 7, 2);
    await db.run('DROP TRIGGER interrupt_upgrade');
  });
  await reopen(current, 7);
  await reopen(previous, 6);
  assert.equal(fs.readFileSync(join(base, '.crux-home-profile'), 'utf8'), profile);
  await reopen(current, 7);
});
