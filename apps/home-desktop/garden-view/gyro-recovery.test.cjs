const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const runtime = process.env.HOME_RUNTIME;
const { startHome } = require(join(runtime, 'home.cjs'));
const { LocalGraphRuntime } = require(runtime);

const local = { provider: 'ollama', model: 'synthetic:1b' };
const history = { op: 'history' };
const bin = { op: 'trashed' };
const ref = ({ id, revision }) => ({ topicId: id, revision });
const summary = ({ id, name, revision }) => ({ id, name, revision });
const only = (topic) => ({ topic, topics: [summary(topic)] });
const name = 'Moonfall Almanac';
const turns = ['Where is the lantern?', 'Under the silver pine.'];

async function fixture(t) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'gyro-recovery-'));
  const localInference = {
    discoverModels: t.mock.fn(async () => [local.model]),
    streamChat: t.mock.fn(async ({ onText }) => {
      onText(turns[1]);
      return turns[1];
    }),
  };
  let home;
  t.after(async () => {
    await home?.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  async function restart(inspect, access = 'drafts') {
    const profile = home?.profile;
    await home?.close();
    home = undefined;
    if (inspect) {
      const db = await LocalGraphRuntime.open(join(dir, 'files.db'));
      try {
        await inspect(db, profile);
      } finally {
        await db.close();
      }
    }
    home = await startHome(runtime, dir, {
      access: () => access,
      localInference,
    });
    if (profile) assert.equal(home.profile, profile);
  }
  await restart();
  const chat = (packet) => home.chat(packet);
  async function connect() {
    assert.deepEqual(await chat({ op: 'models', provider: local.provider }), {
      models: [local.model],
    });
    assert.equal((await chat({ op: 'connect', ...local })).connected, true);
  }
  return {
    chat,
    connect,
    restart,
    localInference,
    get home() {
      return home;
    },
  };
}

// Inspect only while Home is shut down. The public Crux fields must never
// contain transcript text, even when the conversation moves to Trash.
function persisted(topic, deleted) {
  return async (db, profile) => {
    const rows = await db.all(
      `SELECT c.*, t.revision AS savedRevision, t.turns AS savedTurns, t.gyro_id AS gyroId
      FROM cruxes c JOIN home_gyro_topics t ON t.id=c.id
      WHERE t.profile=? AND t.id=?`,
      [profile, topic.id],
    );
    assert.equal(rows.length, 1);
    const { savedRevision, savedTurns, gyroId, ...crux } = rows[0];
    const plan = (await db.listSettings()).find(
      (s) => s.key === 'home:destinations:1',
    );
    assert.equal(gyroId, JSON.parse(plan.value).ids.gyro);
    assert.equal(crux.kind, 'gyro-topic');
    assert.equal(crux.visibility, 'private');
    assert.equal(crux.discoverable, 0);
    assert.ok(!JSON.stringify(crux).includes(topic.name));
    assert.equal(crux.deleted !== null, deleted);
    assert.equal(savedRevision, topic.revision);
    assert.equal(savedTurns, '');
    const edges = await db.all(
      `SELECT d.source_id AS parent FROM dimensions d
      WHERE d.target_id=? AND d.deleted IS NULL AND d.type='garden' AND d.kind='private-content'`,
      [topic.id],
    );
    assert.deepEqual(edges, [{ parent: gyroId }]);
    const rowsByTurn = await db.all(
      `SELECT c.id,s.value FROM dimensions d JOIN cruxes c ON c.id=d.target_id
      JOIN store s ON s.crux_id=c.id AND s.visitor_id=c.author_id AND s.key='private:content'
      WHERE d.source_id=? AND d.deleted IS NULL AND d.type='garden' AND c.kind='gyro-turn'
      AND c.deleted IS NULL AND s.mode='protected' ORDER BY d.weight`,
      [topic.id],
    );
    assert.deepEqual(
      rowsByTurn.map((r) => JSON.parse(r.value)),
      topic.turns,
    );
    for (const [i, turn] of rowsByTurn.entries()) {
      const links = await db.all(
        `SELECT d.kind,c.id,c.kind AS role FROM dimensions d JOIN cruxes c ON c.id=d.target_id
         WHERE d.source_id=? AND d.deleted IS NULL AND d.type='gate' AND c.deleted IS NULL
         ORDER BY d.kind`,
        [turn.id],
      );
      if (i % 2) {
        assert.deepEqual(links, [
          { kind: 'reply-to', id: rowsByTurn[i - 1].id, role: 'gyro-turn' },
          { kind: 'sender', id: gyroId, role: 'page' },
        ]);
      } else {
        assert.equal(links.length, 1);
        assert.equal(links[0].kind, 'sender');
        assert.equal(links[0].role, 'gyro-speaker');
      }
    }
    for (const turn of topic.turns)
      assert.ok(!JSON.stringify(crux).includes(turn));
  };
}

async function privateSurfaces(home, topic) {
  const privateValues = [topic.id, topic.name, topic.revision, ...topic.turns];
  function check(data) {
    for (const value of privateValues)
      assert.ok(!data.includes(value), 'Private conversation leaked');
  }
  const files = await home.request({ op: 'read' });
  assert.ok(files.rows.length);
  check(JSON.stringify(files));
  const atlas = await home.navigate({ v: 1, id: 1, op: 'map' });
  assert.ok(atlas.result.nodes.length);
  check(JSON.stringify(atlas));
  const { ids } = await home.navigate({ v: 1, id: 2, op: 'hello' });
  const matches = await home.navigate({
    v: 1,
    id: 3,
    op: 'map',
    windowed: true,
    query: 'Moonfall',
    within: ids.home,
  });
  assert.deepEqual(matches.result.hits.items, []);
  check(JSON.stringify(matches));

  // Use only the random loopback listener and browser grant of this fixture.
  const url = new URL(home.url);
  assert.equal(url.hostname, '127.0.0.1');
  assert.ok(url.port);
  async function browser(path, packet) {
    const response = await new Promise((resolve, reject) => {
      const req = require('node:http').request(
        new URL(path, url),
        {
          method: packet ? 'POST' : 'GET',
          headers: {
            Authorization: 'Bearer ' + url.hash.slice(1),
            'Content-Type': 'application/json',
          },
        },
        resolve,
      );
      req.on('error', reject);
      req.end(JSON.stringify(packet));
    });
    let body = '';
    for await (const bytes of response) body += bytes;
    check(body);
    return response.statusCode;
  }
  for (const path of [
    '/api/files',
    '/api/trash',
    '/api/atlas',
    '/api/atlas?id=' + topic.id,
    '/api/shelf?view=files&query=Moonfall',
  ])
    assert.equal(await browser(path), 200);
  for (const packet of [
    bin,
    { op: 'restoreTopic', ...ref(topic), confirm: true },
  ]) {
    assert.equal(await browser('/api/chat', packet), 404);
    assert.equal(await browser('/api/files', packet), 400);
  }
}

async function seedLegacy(db, profile, topic) {
  // Construct the prior schema directly, without invoking the new save path.
  await db.run(`CREATE TABLE IF NOT EXISTS home_gyro_conversations(
      profile TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL,
      revision TEXT NOT NULL, turns TEXT NOT NULL, touched INTEGER NOT NULL,
      PRIMARY KEY(profile,id))`);
  await db.run(
    `INSERT INTO home_gyro_conversations(profile,id,name,revision,turns,touched)
      VALUES(?,?,?,?,?,?)`,
    [
      profile,
      topic.id,
      topic.name,
      topic.revision,
      JSON.stringify(topic.turns),
      1234567890000,
    ],
  );
}

test('a colliding legacy ID rolls back the whole migration without replacing the built-in Gyro', async (t) => {
  const f = await fixture(t);
  const { ids } = await f.home.navigate({ v: 1, id: 1, op: 'hello' });
  const topic = { id: randomUUID(), name, turns, revision: randomUUID() };
  await f.restart(async (db, profile) => {
    await seedLegacy(db, profile, topic);
    await seedLegacy(db, profile, { ...topic, id: ids.gyro });
  });
  const result = await f.chat(history);
  assert.ok(result.error);
  assert.deepEqual(Object.keys(result), ['error']);
  await f.restart(async (db, profile) => {
    assert.deepEqual(
      await db.all(
        'SELECT id FROM home_gyro_conversations WHERE profile=? ORDER BY rowid',
        [profile],
      ),
      [{ id: topic.id }, { id: ids.gyro }],
    );
    assert.deepEqual(
      await db.all('SELECT id,kind FROM cruxes WHERE id IN (?,?)', [
        topic.id,
        ids.gyro,
      ]),
      [{ id: ids.gyro, kind: 'page' }],
    );
    // Resolve only the injected collision and verify a retry can migrate.
    await db.run(
      'DELETE FROM home_gyro_conversations WHERE profile=? AND id=?',
      [profile, ids.gyro],
    );
  });
  assert.deepEqual(await f.chat(history), only(topic));
});

test('a pre-Crux conversation gains one private Crux without changing its identity or transcript', async (t) => {
  const f = await fixture(t);
  const topic = {
    id: randomUUID(),
    name,
    revision: randomUUID(),
    turns: [...turns, 'At dusk?', 'Yes, at dusk.'],
  };
  await f.restart(async (db, profile) => {
    await seedLegacy(db, profile, topic);
    await db.run(
      `INSERT INTO home_gyro_conversations(profile,id,name,revision,turns,touched)
      SELECT 'another-profile',id,'Other record',revision,turns,touched
      FROM home_gyro_conversations WHERE profile=?`,
      [profile],
    );
    assert.deepEqual(
      await db.all('SELECT id FROM cruxes WHERE id=?', [topic.id]),
      [],
    );
  });
  assert.deepEqual(await f.chat(history), only(topic));
  await privateSurfaces(f.home, topic);
  await f.restart(async (db, profile) => {
    await persisted(topic, false)(db, profile);
    assert.deepEqual(
      await db.all('SELECT profile,name FROM home_gyro_conversations'),
      [{ profile: 'another-profile', name: 'Other record' }],
    );
    assert.deepEqual(await db.all('SELECT profile,id FROM home_gyro_topics'), [
      { profile, id: topic.id },
    ]);
  });
  assert.deepEqual(
    await f.chat({ ...history, topicId: topic.id }),
    only(topic),
  );
  await f.restart(persisted(topic, false));
  assert.deepEqual(await f.chat(history), only(topic));
  assert.equal(f.localInference.discoverModels.mock.callCount(), 0);
  assert.equal(f.localInference.streamChat.mock.callCount(), 0);
});

test('Gyro Trash survives restart, hides turns and requires a current confirmed restore on a connected session', async (t) => {
  const f = await fixture(t);
  await f.connect();
  const { topic } = await f.chat({
    op: 'send',
    ...local,
    name,
    prompt: turns[0],
  });
  assert.deepEqual(topic.turns, turns);
  await privateSurfaces(f.home, topic);
  const remove = { op: 'delete', ...ref(topic), confirm: true };
  assert.ok((await f.chat({ op: 'delete', ...ref(topic) })).error);
  assert.deepEqual(await f.chat(history), only(topic));
  const empty = { topics: [], topic: null };
  assert.deepEqual(await f.chat(remove), empty);
  const listing = await f.chat(bin);
  const { revision, removed } = listing.trashed[0];
  assert.ok(revision && revision !== topic.revision);
  assert.equal(new Date(removed).toISOString(), removed);
  const deleted = { ...topic, revision };
  assert.deepEqual(listing, {
    offset: 0,
    more: false,
    trashed: [{ ...summary(deleted), removed }],
  });
  const restore = { op: 'restoreTopic', ...ref(deleted), confirm: true };
  await privateSurfaces(f.home, deleted);
  await f.restart(persisted(deleted, true), 'off');
  for (const packet of [history, bin, restore]) {
    const denied = await f.chat(packet);
    assert.match(denied.error, /AI is off/);
    assert.deepEqual(Object.keys(denied), ['error']);
  }
  await f.restart(persisted(deleted, true));
  assert.deepEqual(await f.chat(history), empty);
  assert.ok((await f.chat(restore)).error);
  await f.connect();
  for (const packet of [
    { ...history, topicId: topic.id },
    { ...restore, confirm: false },
    { ...restore, revision: topic.revision },
    remove,
  ])
    assert.ok((await f.chat(packet)).error);
  assert.deepEqual(await f.chat(bin), listing);
  const recovered = await f.chat(restore);
  const next = recovered.topic.revision;
  assert.ok(next && next !== revision && next !== topic.revision);
  const restored = { ...topic, revision: next };
  assert.deepEqual(recovered, only(restored));
  assert.deepEqual(await f.chat(bin), { offset: 0, more: false, trashed: [] });
  assert.ok((await f.chat(restore)).error);
  assert.ok((await f.chat(remove)).error);
  await f.restart(persisted(restored, false));
  assert.deepEqual(await f.chat(history), only(restored));
  await privateSurfaces(f.home, restored);
  assert.equal(f.localInference.streamChat.mock.callCount(), 1);
});

test('existing Gyro turns adopt sender and reply Gates once without changing identities', async (t) => {
  const f = await fixture(t);
  const { ids } = await f.home.navigate({ v: 1, id: 1, op: 'hello' });
  const topic = { id: randomUUID(), name, turns, revision: randomUUID() };
  const entries = turns.map((value) => ({ id: randomUUID(), value }));
  await f.restart(async (db, profile) => {
    const { authorId, homeId } = await db.execute(({ crux }) =>
      crux.findById(ids.gyro),
    );
    await db.installation((c) => {
      const g = require('./content-graph.cjs').privateGraph(c, {
        authorId,
        homeId,
      });
      g.write(ids.gyro, 'gyro-topic', topic.id, { name });
      g.replace(topic.id, 'gyro-turn', entries, {});
      c.exec(`CREATE TABLE IF NOT EXISTS home_gyro_topics(
        id TEXT PRIMARY KEY,gyro_id TEXT,profile TEXT,name TEXT,revision TEXT,turns TEXT,touched INTEGER)`);
      c.prepare("INSERT INTO home_gyro_topics VALUES(?,?,?,?,?,'',?)").run(
        topic.id,
        ids.gyro,
        profile,
        name,
        topic.revision,
        Date.now(),
      );
    });
  });
  assert.deepEqual(await f.chat(history), only(topic));
  await f.restart(async (db, profile) => {
    await persisted(topic, false)(db, profile);
    const prior = await db.all(
      "SELECT target_id AS id FROM dimensions WHERE source_id=? AND type='garden' AND deleted IS NULL ORDER BY weight",
      [topic.id],
    );
    assert.deepEqual(
      prior,
      entries.map(({ id }) => ({ id })),
    );
    const [gate] = await db.all(
      "SELECT id FROM dimensions WHERE source_id=? AND kind='reply-to' AND deleted IS NULL",
      [entries[1].id],
    );
    await db.deleteDimension(gate.id);
  });
  // After adoption, a broken graph cannot be silently reconstructed from
  // array positions, sent to an agent or exposed as valid history.
  assert.deepEqual(Object.keys(await f.chat(history)), ['error']);
  assert.equal(f.localInference.streamChat.mock.callCount(), 0);
});
