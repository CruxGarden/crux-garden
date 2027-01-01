'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');
const { createHash, randomBytes, generateKeyPairSync } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { backup, restore, driveStore } = require('./home-backup.cjs');

const passphrase = 'synthetic recovery phrase 🍀';
const runtime = process.env.HOME_RUNTIME ?? process.env.FILES_API;
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
function scratch(t) {
  const root = fs.mkdtempSync(join(tmpdir(), 'backup-test-'));
  t.after(() => fs.rmSync(root, { force: true, recursive: true }));
  function mkdir(name) {
    const dir = join(root, name);
    fs.mkdirSync(dir);
    return dir;
  }
  return { root, mkdir, directory: mkdir('Home-v1'), drive: mkdir('external') };
}

test('recover a Calendar before and after migration to private placements', { skip: !runtime }, async (t) => {
  const { startHome } = require('./home.cjs');
  const { createAgenda } = require('./agenda.cjs');
  const { LocalGraphRuntime } = require(runtime);
  const { directory, drive, root } = scratch(t);
  const initial = await startHome(runtime, directory);
  const { profile } = initial;
  await initial.close();

  // Seed a prior release's setting without starting a second owner.
  const db = await LocalGraphRuntime.open(join(directory, 'files.db'));
  const timer = { op: 'timer', seconds: 3600, nonce: '1234-3' };
  let expected;
  try {
    const { run } = createAgenda({ db, profile });
    const [task] = (await run({
      op: 'add', title: 'Synthetic task', kind: 'task', at: Date.now() + 60000,
    })).items;
    await run({ op: 'complete', id: task.id });
    expected = await run(timer);
  } finally {
    await db.close();
  }

  const store = await driveStore(drive);
  let source = directory;
  for (const stage of ['setting', 'graph']) {
    const job = { directory: source, passphrase, store };
    const { id } = await backup(job);
    source = join(root, stage);
    await restore({ ...job, id, directory: source });
    const restored = await startHome(runtime, source);
    try {
      const result = await restored.navigate({
        v: 1, op: 'household', id: 'household-1', area: 'agenda', value: { op: 'list' },
      });
      assert.deepEqual(result.result, expected);
    } finally {
      await restored.close();
    }

    const snapshot = new DatabaseSync(join(source, 'files.db'), { readOnly: true });
    try {
      const setting = snapshot.prepare('SELECT value FROM settings WHERE key=?');
      assert.equal(setting.get('home:agenda:1:' + profile), undefined);
      const { ids } = JSON.parse(setting.get('home:destinations:1').value);
      const placements = snapshot.prepare(
        `SELECT c.id FROM cruxes c JOIN dimensions d ON c.id=d.target_id
          WHERE d.source_id=? AND d.type='garden' AND d.kind='private-content'
          AND c.kind='agenda' AND c.visibility='private' AND c.discoverable=0
          AND c.deleted IS NULL AND d.deleted IS NULL`,
      ).all(ids.calendar);
      assert.deepEqual(placements.map((row) => row.id), [expected.items[0].id]);
    } finally {
      snapshot.close();
    }
  }
});

test(
  'recover a populated Home without its original import, devices, grants or visit identities',
  { skip: !runtime || !fs.existsSync(join(runtime, 'home.cjs')) },
  async (t) => {
    const { startHome } = require(join(runtime, 'home.cjs'));
    const { visitContacts } = require('./visit-contacts.cjs');
    const { root, directory, drive, mkdir } = scratch(t);
    // Optional disposable mounted volume supplied by check-removable.
    const mount = process.env.HOME_TEST_REMOVABLE;
    const volume = mount ? fs.mkdtempSync(join(mount, 'cg-drive-')) : drive;
    const src = mkdir('originals');
    const input = [
      ['short.txt', Buffer.from('A packed backup original')],
      ['long.bin', randomBytes(8 * 1024 * 1024 + 11)],
    ];
    for (const [name, bytes] of input) fs.writeFileSync(join(src, name), bytes);
    const provider = 'lmstudio',
      model = 'fixture';
    const home = await startHome(runtime, directory, {
      access: () => 'drafts',
      localInference: {
        discoverModels: async () => [model],
        streamChat: async ({ onText }) => {
          onText('A synthetic reply');
          return 'A synthetic reply';
        },
      },
    });
    const agenda = (owner, value) =>
      owner
        .navigate({
          v: 1,
          id: 'household-1',
          op: 'household',
          area: 'agenda',
          value,
        })
        .then((reply) => reply.result);
    const proofRequest = (id) => ({
      op: 'prove',
      id,
      local: Array(32).fill('AA').join(':'),
      remote: Array(32).fill('BB').join(':'),
    });
    const meetingToken = randomBytes(32).toString('base64url');
    let cruxId, snapshotId, contact;
    try {
      // The restored profile keeps the same ID. A copied contact would
      // therefore let a second computer impersonate the original Home.
      const contacts = visitContacts(directory, home.profile);
      const name = 'Private fixture visitor';
      const [status, offer] = contacts({ op: 'offer', name });
      assert.equal(status, 200);
      const { publicKey } = generateKeyPairSync('ed25519');
      const card = publicKey.export({ format: 'jwk' }).x;
      assert.equal(contacts({ op: 'save', id: offer.id, card })[0], 200);
      assert.equal(contacts(proofRequest(offer.id))[0], 200);
      assert.equal(
        contacts({
          op: 'attachMeeting',
          id: offer.id,
          origin: 'https://meeting.invalid',
          token: meetingToken,
        })[0],
        200,
      );
      contact = JSON.parse(
        fs.readFileSync(join(directory, 'visit-contacts', offer.id), 'utf8'),
      );
      assert.ok(contact.own.d);

      await home.chat({ op: 'models', provider });
      assert.ok(
        (await home.chat({ op: 'connect', provider, model })).connected,
      );
      const answer = await home.chat({
        op: 'send',
        provider,
        model,
        name: 'Fixture topic',
        prompt: 'Synthetic prompt',
      });
      assert.ifError(answer.error);
      const added = await agenda(home, {
        op: 'add',
        kind: 'event',
        title: 'Fixture event',
        at: Date.now() + 3600000,
      });
      assert.equal(added.items[0].title, 'Fixture event');
      const initial = await home.request({ op: 'read' });
      const id = initial.rows[0].id;
      const note = await home.request({
        op: 'create',
        id,
        revision: initial.revision,
        value: {
          title: 'Fixture version',
          description: 'Recorded before recovery',
        },
      });
      cruxId = note.focus;
      const marked = await home.navigate({
        v: 1,
        id: 1,
        op: 'mark',
        cruxId,
        title: 'First',
        revision: note.revision,
      });
      snapshotId = marked.result.snapshotId;
      assert.ok(snapshotId);
      const revision = (await home.request({ op: 'read' })).revision;
      const review = await home.request({
        op: 'inspect',
        id,
        revision,
        value: { folder: true, urls: [pathToFileURL(src).href] },
      });
      assert.ifError(review.error);
      const migrated = await home.request({
        op: 'migrate',
        id,
        revision: review.revision,
      });
      assert.ifError(migrated.error);
      assert.equal(migrated.migration, null);
    } finally {
      await home.close();
    }
    const store = await driveStore(volume);
    const job = { directory, passphrase, store };
    const result = await backup(job);
    assert.ok(result.bytes > input[1][1].length);
    const repeat = await backup(job);
    assert.equal(repeat.uploadedBytes, 0);
    assert.ok(repeat.reusedBytes >= input[1][1].length);
    assert.notEqual(repeat.id, result.id);
    const original = join(directory, 'visit-contacts', contact.id);
    assert.ok(fs.readFileSync(original).includes(contact.own.d));
    assert.ok(fs.readFileSync(original + '.meeting').includes(meetingToken));
    for (const folder of [src, directory])
      fs.rmSync(folder, { recursive: true });
    const dest = join(mount ? volume : root, 'restored');
    await restore({ ...job, id: result.id, directory: dest });
    assert.ok(!fs.existsSync(join(dest, 'visit-contacts')));
    for (const file of fs.readdirSync(dest, {
      recursive: true,
      withFileTypes: true,
    })) {
      if (!file.isFile()) continue;
      const bytes = fs.readFileSync(join(file.parentPath, file.name));
      for (const value of [
        contact.id,
        contact.name,
        contact.own.d,
        contact.own.x,
        contact.peer,
        meetingToken,
      ])
        assert.ok(
          !bytes.includes(value),
          'Restored data contains a private visit record',
        );
    }
    const recovered = await startHome(runtime, dest, {
      access: () => 'drafts',
    });
    try {
      assert.equal(recovered.profile, home.profile);
      const contacts = visitContacts(dest, recovered.profile);
      assert.deepEqual(contacts({ op: 'list' }), [200, { items: [] }]);
      assert.equal(contacts(proofRequest(contact.id))[0], 404);
      const history = await recovered.chat({ op: 'history' });
      assert.equal(history.topic.name, 'Fixture topic');
      assert.deepEqual(history.topic.turns, [
        'Synthetic prompt',
        'A synthetic reply',
      ]);
      assert.equal(
        (await agenda(recovered, { op: 'list' })).items[0].title,
        'Fixture event',
      );
      const state = await recovered.request({ op: 'read' });
      const version = await recovered.navigate({
        v: 1,
        id: 1,
        op: 'version',
        cruxId,
        snapshotId,
        revision: state.revision,
      });
      assert.equal(version.result.text, 'Recorded before recovery');
      for (const [name, bytes] of input) {
        const files = await recovered.request({ op: 'read' });
        const row = files.rows.find((r) => r.title === name);
        const copy = await recovered.request({
          op: 'export',
          id: row.id,
          revision: files.revision,
          value: pathToFileURL(join(root, name)).href,
        });
        assert.ifError(copy.error);
        assert.deepEqual(fs.readFileSync(join(root, name)), bytes);
      }
    } finally {
      await recovered.close();
    }
  },
);

function fixture(t, size = 80000) {
  const result = scratch(t),
    { directory } = result;
  const loose = join(directory, 'objects');
  fs.mkdirSync(loose);
  fs.writeFileSync(join(directory, 'files.version'), '2');
  const secret = 'EXCLUDED_DEVICE_TEST_TOKEN';
  for (const name of [
    'paired-devices.json',
    'credentials.json',
    'owner-private.pem',
  ])
    fs.writeFileSync(join(directory, name), secret);
  const raw = Buffer.alloc(size, 71);
  const filename = join(loose, digest(raw));
  fs.writeFileSync(filename, raw);
  const leaf = Buffer.from(
    JSON.stringify({
      type: 'leaf',
      version: 1,
      entries: [{ fingerprint: digest(raw), size: raw.length }],
    }),
  );
  const graph = join(directory, 'files.db'),
    pack = join(directory, 'objects.db');
  const db = new DatabaseSync(graph);
  const blobs = new DatabaseSync(pack);
  try {
    blobs.exec(
      'CREATE TABLE objects(hash BLOB PRIMARY KEY,data BLOB NOT NULL) WITHOUT ROWID',
    );
    blobs
      .prepare('INSERT INTO objects VALUES(?,?)')
      .run(Buffer.from(digest(leaf), 'hex'), leaf);
    db.exec(
      'CREATE TABLE schema_version(version); INSERT INTO schema_version VALUES(7);' +
        'CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT);CREATE TABLE authors(meta);' +
        'CREATE TABLE cruxes(id);CREATE TABLE dimensions(id);CREATE TABLE artifacts(fingerprint);' +
        'CREATE TABLE working_copies(base_state);CREATE TABLE task_merges(data);CREATE TABLE store(value);' +
        'CREATE TABLE file_content_heads(root,format_version);CREATE TABLE edit_history(checkpoints);' +
        'CREATE TABLE home_openai_clients(subject);CREATE TABLE home_openai_hosts(host)',
    );
    db.prepare('INSERT INTO home_openai_clients VALUES(?)').run(secret);
    db.prepare('INSERT INTO file_content_heads VALUES(?,1)').run(digest(leaf));
    const plan = {
      ready: true,
      ids: { library: 'library', home: 'root', apps: 'apps' },
      filesRoot: 'library',
    };
    const write = db.prepare('INSERT INTO settings VALUES(?,?)');
    for (const [key, value] of Object.entries({
      'cruxgarden:local:homeId': 'home',
      'cruxgarden:local:authorId': 'author',
      'cruxgarden:local:rootGardenId': 'root',
      'files:seed:1': '["library"]',
      'home:destinations:1': JSON.stringify(plan),
      'files:gyro:1': 'drafts',
      'files:watch:1:home:author': secret,
      'files:onedrive-suggestions:1:owner': secret,
      'files:migrate:1': secret,
      'files:library:music:1': secret,
      'auth:token': secret,
      'files:layout': '{"safe":true}',
    }))
      write.run(key, value);
  } finally {
    db.close();
    blobs.close();
  }
  return { ...result, graph, pack, loose, filename, secret, raw };
}
function remote() {
  const objects = new Map(),
    snapshots = [];
  return {
    remote: true,
    objects,
    snapshots,
    async missing(ids) {
      assert.ok(ids.length <= 256);
      return ids.filter((id) => !objects.has(id));
    },
    async put(id, content) {
      assert.match(id, /^[a-f0-9]{64}$/);
      assert.ok(Buffer.isBuffer(content) && content.length <= 5 * 1024 * 1024);
      if (!objects.has(id)) objects.set(id, Buffer.from(content));
    },
    async get(id) {
      assert.ok(objects.has(id), 'Missing object');
      return Buffer.from(objects.get(id));
    },
    async list() {
      return { snapshots };
    },
    async commit(id) {
      const receipt = { id, createdAt: new Date().toISOString() };
      snapshots.unshift(receipt);
      return receipt;
    },
  };
}

test('drive snapshots strip access, preserve source and refuse an existing destination', async (t) => {
  const { directory, drive, root, secret, graph, raw, filename } = fixture(t);
  const original = fs.readFileSync(graph);
  const store = await driveStore(drive),
    options = { directory, store, passphrase };
  const first = await backup(options);
  assert.deepEqual(fs.readFileSync(graph), original);
  assert.equal(first.files, 4);
  assert.equal((await store.list()).snapshots[0].id, first.id);
  const dest = join(root, 'recovered');
  await assert.rejects(
    restore({
      ...options,
      id: first.id,
      directory: dest,
      passphrase: 'incorrect test phrase',
    }),
    /passphrase/,
  );
  assert.ok(!fs.existsSync(dest));
  await assert.rejects(
    backup({ ...options, passphrase: 'another wrong phrase' }),
    /passphrase/,
  );
  await assert.rejects(restore({ ...options, id: first.id }), /Existing/);
  assert.deepEqual(fs.readFileSync(graph), original);
  const result = await restore({ ...options, id: first.id, directory: dest });
  assert.equal(result.bytes, first.bytes);
  for (const name of [
    'paired-devices.json',
    'credentials.json',
    'owner-private.pem',
  ])
    assert.ok(!fs.existsSync(join(dest, name)));
  assert.ok(!fs.readFileSync(join(dest, 'files.db')).includes(secret));
  assert.deepEqual(
    fs.readFileSync(join(dest, 'objects', digest(raw))),
    fs.readFileSync(filename),
  );
  const db = new DatabaseSync(join(dest, 'files.db'), { readOnly: true });
  try {
    const settings = Object.fromEntries(
      db
        .prepare('SELECT * FROM settings')
        .all()
        .map((row) => [row.key, row.value]),
    );
    assert.equal(settings['files:gyro:1'], 'off');
    assert.equal(settings['files:layout'], '{"safe":true}');
    assert.equal(settings['files:migrate:1'], undefined);
    assert.equal(settings['files:library:music:1'], undefined);
    assert.equal(
      db
        .prepare("SELECT 1 FROM sqlite_schema WHERE name LIKE 'home_openai_%'")
        .get(),
      undefined,
    );
  } finally {
    db.close();
  }
  // A bad object cannot displace a previous commit.
  const base = join(drive, 'Crux Garden Backups', 'objects');
  const largest = fs
    .readdirSync(base)
    .flatMap((name) =>
      fs.readdirSync(join(base, name)).map((key) => join(base, name, key)),
    )
    .sort((a, b) => fs.statSync(b).size - fs.statSync(a).size)[0];
  const encrypted = fs.readFileSync(largest);
  assert.ok(!encrypted.includes(raw.subarray(0, 64)));
  encrypted[16] ^= 1;
  fs.writeFileSync(largest, encrypted);
  await assert.rejects(backup(options), /damaged/);
  await assert.rejects(
    restore({ ...options, id: first.id, directory: join(root, 'bad') }),
    /damaged/,
  );
  assert.ok(!fs.existsSync(join(root, 'bad')));
  assert.equal((await store.list()).snapshots.length, 1);
});

test('remote interruption resumes verified chunks and failed restore never replaces data', async (t) => {
  const { directory, root, raw, secret } = fixture(t);
  const store = remote(),
    job = { directory, store, passphrase };
  const progress = [];
  const first = await backup({ ...job, progress: (x) => progress.push(x) });
  assert.deepEqual(progress.at(-1), { bytes: first.bytes, files: first.files });
  const count = store.objects.size;
  for (const object of store.objects.values()) {
    assert.ok(
      !object.includes(secret) &&
        !object.includes('files.db') &&
        !object.includes('SQLite format'),
    );
  }
  const other = remote();
  await backup({ ...job, store: other });
  assert.equal(
    [...store.objects.keys()].filter((id) => other.objects.has(id)).length,
    1,
    'only public header address repeats',
  );
  const staged = join(root, 'stage');
  fs.mkdirSync(staged);
  for (const name of ['files.db', 'files.version', 'objects.db'])
    fs.copyFileSync(join(directory, name), join(staged, name));
  const db = new DatabaseSync(join(staged, 'files.db'));
  db.exec("UPDATE settings SET value='{}' WHERE key='files:layout'");
  db.close();
  const next = {
    ...job,
    directory: staged,
    objectsDirectory: join(directory, 'objects'),
  };
  await assert.rejects(
    backup({
      ...next,
      progress: () => {
        throw Error('interrupted');
      },
    }),
    /interrupted/,
  );
  assert.equal(store.snapshots.length, 1);
  assert.ok(store.objects.size > count);
  const second = await backup(next);
  assert.equal(second.uploadedBytes, 0);
  assert.ok(second.reusedBytes >= raw.length);
  assert.notEqual(second.id, first.id);
  const dest = join(root, 'old');
  await restore({ ...job, id: first.id, directory: dest });
  assert.deepEqual(fs.readFileSync(join(dest, 'objects', digest(raw))), raw);
  const part = [...store.objects].find(
    ([, bytes]) => bytes.length === raw.length + 28,
  )[0];
  const bad = join(root, 'damaged');
  store.objects.delete(part);
  await assert.rejects(
    restore({ ...job, id: second.id, directory: bad }),
    /Missing/,
  );
  assert.ok(!fs.existsSync(bad));
  assert.ok(fs.existsSync(join(dest, 'files.version')));
  await assert.rejects(restore({ ...job, id: '../old', directory: bad }));
  assert.ok(!fs.existsSync(bad));
});

test('reject bad source, path aliases, open writers and partial snapshots before publication', async (t) => {
  const { directory, root, graph, pack, filename, drive } = fixture(t);
  const store = remote(),
    job = { store, directory, passphrase };
  for (const name of ['owner.lock', 'files.db-wal', 'objects.db-journal']) {
    const file = join(directory, name);
    fs.writeFileSync(file, 'active');
    await assert.rejects(backup(job), /Close Home/);
    fs.unlinkSync(file);
  }
  await assert.rejects(
    backup({ ...job, store: await driveStore(directory) }),
    /separate/,
  );
  await assert.rejects(
    backup({ ...job, directory: directory + '/../Home-v1' }),
    /folder/,
  );
  fs.renameSync(pack, pack + '.absent');
  await assert.rejects(backup(job));
  fs.renameSync(pack + '.absent', pack);
  fs.linkSync(graph, join(root, 'alias'));
  await assert.rejects(backup(job));
  fs.unlinkSync(join(root, 'alias'));
  if (process.platform !== 'win32') {
    fs.symlinkSync(directory, join(root, 'alias'));
    await assert.rejects(backup({ ...job, directory: join(root, 'alias') }));
    await assert.rejects(driveStore(join(root, 'alias')));
    await assert.rejects(
      restore({
        ...job,
        id: '1'.repeat(64),
        directory: join(root, 'alias', 'new'),
      }),
    );
    fs.symlinkSync(root, join(drive, 'Crux Garden Backups'));
    await assert.rejects(backup({ ...job, store: await driveStore(drive) }));
    fs.renameSync(filename, filename + '.absent');
    fs.symlinkSync(filename + '.absent', filename);
    await assert.rejects(backup(job));
    fs.unlinkSync(filename);
    fs.renameSync(filename + '.absent', filename);
  }
  assert.equal(store.objects.size, 0);
  fs.writeFileSync(filename, Buffer.alloc(80000, 1));
  await assert.rejects(backup(job));
  assert.equal(store.snapshots.length, 0);
  fs.unlinkSync(filename);
  await assert.rejects(backup(job));
  assert.equal(store.snapshots.length, 0);
});

test('a damaged new remote upload cannot be committed', async (t) => {
  const { directory } = fixture(t);
  const store = remote();
  const put = store.put;
  store.put = async (id, bytes) => {
    await put(id, bytes);
    if (bytes.length > 1000) store.objects.get(id)[20] ^= 1;
  };
  await assert.rejects(backup({ store, directory, passphrase }), /damaged/);
  assert.equal(store.snapshots.length, 0);
});

test('multi-page inventory restores every retained object and skips unrelated loose bytes', async (t) => {
  const { directory, graph, loose, root } = fixture(t);
  const db = new DatabaseSync(graph);
  try {
    db.exec('BEGIN');
    const add = db.prepare('INSERT INTO artifacts(fingerprint) VALUES(?)');
    for (let i = 0; i < 1025; i++) {
      const bytes = Buffer.from('object ' + i);
      add.run(digest(bytes));
      fs.writeFileSync(join(loose, digest(bytes)), bytes);
    }
    db.exec('COMMIT');
  } finally {
    db.close();
  }
  // A new live import can publish after the private graph snapshot.
  const extra = Buffer.from('not in snapshot');
  fs.writeFileSync(join(loose, digest(extra)), extra);
  const store = remote(),
    dest = join(root, 'recovered');
  const { id, files } = await backup({ directory, store, passphrase });
  assert.equal(files, 1029);
  await restore({ directory: dest, store, passphrase, id });
  assert.equal(fs.readdirSync(join(dest, 'objects')).length, 1026);
  assert.ok(!fs.existsSync(join(dest, 'objects', digest(extra))));
  const last = Buffer.from('object 1024');
  assert.deepEqual(fs.readFileSync(join(dest, 'objects', digest(last))), last);
});

test('incoming owner lock and a changed destination fail closed', async (t) => {
  const { directory, root, pack } = fixture(t);
  const store = remote(),
    job = { store, directory, passphrase },
    lock = join(directory, 'owner.lock');
  await assert.rejects(
    backup({ ...job, progress: () => fs.writeFileSync(lock, 'busy') }),
    /Close Home/,
  );
  assert.equal(store.snapshots.length, 0);
  fs.unlinkSync(lock);
  const { id } = await backup(job);
  const dest = join(root, 'moved'),
    detached = join(root, 'detached');
  await assert.rejects(
    restore({
      ...job,
      id,
      directory: dest,
      progress: () => {
        if (fs.existsSync(detached)) return;
        fs.renameSync(dest, detached);
        fs.mkdirSync(dest);
        fs.writeFileSync(join(dest, 'keep'), 'unrelated');
      },
    }),
  );
  assert.deepEqual(fs.readdirSync(dest), ['keep']);
  assert.equal(fs.readFileSync(join(dest, 'keep'), 'utf8'), 'unrelated');
  assert.ok(!fs.existsSync(join(detached, 'files.version')));
  const db = new DatabaseSync(pack);
  db.exec('UPDATE objects SET data=zeroblob(8)');
  db.close();
  await assert.rejects(backup(job), /incomplete/);
  assert.equal(store.snapshots.length, 1);
});

test('cancelled recovery preserves a verified file rewritten in place', async (t) => {
  const { directory, drive, root, raw } = fixture(t);
  const store = await driveStore(drive);
  const { id, files } = await backup({ store, directory, passphrase });
  const dest = join(root, 'recovered');
  const file = join(dest, 'objects', digest(raw));
  const replacement = Buffer.alloc(raw.length, 42);
  await assert.rejects(
    restore({
      directory: dest,
      store,
      passphrase,
      id,
      progress: (done) => {
        if (done.files !== files) return;
        // Another writer reuses the same inode and length during recovery.
        fs.writeFileSync(file, replacement);
        fs.utimesSync(file, 1234, 1234);
        throw Error('cancelled');
      },
    }),
    /cancelled/,
  );
  assert.deepEqual(fs.readFileSync(file), replacement);
  assert.deepEqual(fs.readdirSync(dest), ['objects']);
});

test('recovery stops before appending the next chunk to a changed file', async (t) => {
  const { directory, drive, root, raw } = fixture(t, 4 * 1024 * 1024 + 17);
  const store = await driveStore(drive);
  const { id } = await backup({ store, directory, passphrase });
  const dest = join(root, 'recovered');
  const file = join(dest, 'objects', digest(raw));
  const replacement = 'Keep this instead';
  let changed = false;
  await assert.rejects(
    restore({
      directory: dest,
      store,
      passphrase,
      id,
      progress: () => {
        if (changed || !fs.existsSync(file)) return;
        changed = true;
        fs.writeFileSync(file, replacement);
      },
    }),
    /Existing files cannot be replaced/,
  );
  assert.ok(changed);
  assert.equal(fs.readFileSync(file, 'utf8'), replacement);
  assert.ok(!fs.existsSync(join(dest, 'files.version')));
  const retry = join(root, 'retry');
  await restore({ directory: retry, store, passphrase, id });
  assert.deepEqual(fs.readFileSync(join(retry, 'objects', digest(raw))), raw);
});

test('failed backup publication preserves a replacement at its temporary path', async (t) => {
  const { drive } = scratch(t);
  const store = await driveStore(drive);
  const id = digest('fixture');
  let replacement;
  t.mock.method(fs, 'linkSync', (temp) => {
    fs.renameSync(temp, temp + '.moved');
    replacement = temp;
    fs.writeFileSync(temp, 'another file');
    throw Object.assign(Error('Disk full'), { code: 'ENOSPC' });
  });
  await assert.rejects(store.put(id, Buffer.from('fixture')), {
    code: 'ENOSPC',
  });
  assert.equal(fs.readFileSync(replacement, 'utf8'), 'another file');
  assert.deepEqual(await store.missing([id]), [id]);
});

test('a locked staging name cannot block every future backup of the same object', async (t) => {
  const { directory, drive, root, raw } = fixture(t);
  const store = await driveStore(drive);
  const link = fs.linkSync;
  const unlink = fs.unlinkSync;
  let locked;
  t.mock.method(fs, 'linkSync', (temp, file) => {
    link(temp, file);
    if (!locked && fs.statSync(temp).size === raw.length + 28) locked = temp;
  });
  t.mock.method(fs, 'unlinkSync', (file) => {
    if (file === locked)
      throw Object.assign(Error('Staging name busy'), { code: 'EBUSY' });
    unlink(file);
  });
  await assert.rejects(backup({ directory, store, passphrase }), {
    code: 'EBUSY',
  });
  assert.deepEqual(await store.list(), { snapshots: [] });
  // Keep the temporary name locked through a fresh connection and retry.
  const reconnected = await driveStore(drive);
  const { id } = await backup({ directory, store: reconnected, passphrase });
  assert.equal(fs.statSync(locked).nlink, 1);
  const dest = join(root, 'recovered');
  await restore({ directory: dest, store: reconnected, id, passphrase });
  assert.deepEqual(fs.readFileSync(join(dest, 'objects', digest(raw))), raw);
});

test('failed staging cleanup cannot undo a replacement at the published name', async (t) => {
  const { drive } = scratch(t);
  const store = await driveStore(drive);
  const id = digest('fixture');
  const link = fs.linkSync;
  const unlink = fs.unlinkSync;
  let staged, published;
  t.mock.method(fs, 'linkSync', (temp, file) => {
    link(temp, file);
    staged = temp;
    published = file;
  });
  t.mock.method(fs, 'unlinkSync', (file) => {
    if (file !== staged) return unlink(file);
    fs.renameSync(published, published + '.moved');
    fs.writeFileSync(published, 'another file');
    throw Object.assign(Error('Staging name busy'), { code: 'EBUSY' });
  });
  await assert.rejects(store.put(id, Buffer.from('fixture')), {
    code: 'EBUSY',
  });
  assert.equal(fs.readFileSync(published, 'utf8'), 'another file');
});

test('disk full during backup releases the unfinished drive object before retry', async (t) => {
  const { directory, drive, root, raw } = fixture(t);
  const store = await driveStore(drive);
  const job = { store, directory, passphrase };
  const write = fs.writeFileSync;
  const failure = t.mock.method(fs, 'writeFileSync', (file, bytes, ...args) => {
    // Stop partway through the encrypted loose object.
    if (Buffer.isBuffer(bytes) && bytes.length === raw.length + 28) {
      write(file, bytes.subarray(0, 100), ...args);
      throw Object.assign(Error('Disk full'), { code: 'ENOSPC' });
    }
    return write(file, bytes, ...args);
  });
  await assert.rejects(backup(job), { code: 'ENOSPC' });
  failure.mock.restore();
  assert.deepEqual((await store.list()).snapshots, []);
  const files = fs.readdirSync(drive, { recursive: true });
  assert.deepEqual(files.filter((name) => name.includes('.pending-')), []);

  // Continue even on removable filesystems without hard links.
  t.mock.method(fs, 'linkSync', () => {
    throw Object.assign(Error('No hard links'), { code: 'ENOTSUP' });
  });
  const { id, reusedBytes } = await backup(job);
  assert.ok(reusedBytes > 0);
  const dest = join(root, 'recovered');
  await restore({ directory: dest, store, passphrase, id });
  assert.deepEqual(fs.readFileSync(join(dest, 'objects', digest(raw))), raw);
});

test('a failed final flush on a drive without hard links leaves no saved date and permits retry', async (t) => {
  const { directory, drive, root, raw } = fixture(t);
  const store = await driveStore(drive);
  const receipts = join(drive, 'Crux Garden Backups', 'snapshots');
  t.mock.method(fs, 'linkSync', () => {
    throw Object.assign(Error('No hard links'), { code: 'ENOTSUP' });
  });
  const flush = fs.fsyncSync;
  const failure = t.mock.method(fs, 'fsyncSync', (fd) => {
    // The pending file succeeded. The drive reports an error only while
    // flushing the newly created date under its permanent name.
    if (fs.existsSync(receipts) && fs.fstatSync(fd).isFile()) {
      const names = fs.readdirSync(receipts);
      if (names.some((name) => /^[a-f0-9]{64}$/.test(name)))
        throw Object.assign(Error('Flush failed'), { code: 'EIO' });
    }
    flush(fd);
  });
  await assert.rejects(backup({ directory, store, passphrase }), {
    code: 'EIO',
  });
  failure.mock.restore();
  const reconnected = await driveStore(drive);
  assert.deepEqual(await reconnected.list(), { snapshots: [] });
  const { id, reusedBytes } = await backup({
    directory,
    store: reconnected,
    passphrase,
  });
  assert.ok(reusedBytes > 0);
  const dest = join(root, 'recovered');
  await restore({ directory: dest, store: reconnected, passphrase, id });
  assert.deepEqual(fs.readFileSync(join(dest, 'objects', digest(raw))), raw);
});

test('a failed flush on a drive without hard links preserves a replacement', async (t) => {
  const { drive } = scratch(t);
  const store = await driveStore(drive);
  const id = digest('object');
  const dir = join(drive, 'Crux Garden Backups', 'objects', id.slice(0, 2));
  const file = join(dir, id);
  t.mock.method(fs, 'linkSync', () => {
    throw Object.assign(Error('No hard links'), { code: 'ENOTSUP' });
  });
  const flush = fs.fsyncSync;
  t.mock.method(fs, 'fsyncSync', (fd) => {
    if (fs.existsSync(file)) {
      fs.renameSync(file, file + '.moved');
      fs.writeFileSync(file, 'keep me');
      throw Object.assign(Error('Flush failed'), { code: 'EIO' });
    }
    flush(fd);
  });
  await assert.rejects(store.put(id, Buffer.from('object')), { code: 'EIO' });
  assert.equal(fs.readFileSync(file, 'utf8'), 'keep me');
});

test('a drive without hard links cannot be swapped before the final write', async (t) => {
  const { drive } = scratch(t);
  const store = await driveStore(drive);
  const id = digest('object');
  const dir = join(drive, 'Crux Garden Backups', 'objects', id.slice(0, 2));
  t.mock.method(fs, 'linkSync', () => {
    fs.renameSync(drive, drive + '.original');
    fs.mkdirSync(dir, { recursive: true });
    throw Object.assign(Error('No hard links'), { code: 'ENOTSUP' });
  });
  await assert.rejects(
    store.put(id, Buffer.from('object')),
    /Reconnect the original backup drive/,
  );
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('disk full after a partial recovery write removes the unfinished copy', async (t) => {
  const { directory, drive, root, raw } = fixture(t);
  const store = await driveStore(drive);
  const { id } = await backup({ store, directory, passphrase });
  const dest = join(root, 'recovered');
  const write = fs.writeFileSync;
  t.mock.method(fs, 'writeFileSync', (fd, bytes, ...args) => {
    if (
      typeof fd === 'number' &&
      Buffer.isBuffer(bytes) &&
      raw.equals(bytes)
    ) {
      write(fd, bytes.subarray(0, 100));
      throw Object.assign(Error('Disk full'), { code: 'ENOSPC' });
    }
    return write(fd, bytes, ...args);
  });
  await assert.rejects(restore({ directory: dest, store, passphrase, id }), {
    code: 'ENOSPC',
  });
  assert.ok(!fs.existsSync(dest));
});

for (const stage of ['write', 'close']) {
  test(`restore keeps the disk-full error from ${stage} and cleans up after a failed close`, async (t) => {
    const { directory, drive, root, raw } = fixture(t);
    const store = await driveStore(drive);
    const { id } = await backup({ store, directory, passphrase });
    const dest = join(root, 'recovered');
    const job = { directory: dest, store, passphrase, id };
    const write = fs.writeFileSync;
    const close = fs.closeSync;
    let output;
    let attempts = 0;
    const writes = t.mock.method(fs, 'writeFileSync', (fd, bytes, ...args) => {
      if (Buffer.isBuffer(bytes) && bytes.equals(raw)) {
        output = fd;
        if (stage === 'write') {
          write(fd, bytes.subarray(0, 100));
          throw Object.assign(Error('Disk full'), { code: 'ENOSPC' });
        }
      }
      return write(fd, bytes, ...args);
    });
    const closes = t.mock.method(fs, 'closeSync', (fd) => {
      if (fd !== output) return close(fd);
      attempts++;
      // The OS has released the descriptor even though close reports a
      // delayed write error. A retry could close an unrelated file.
      close(fd);
      throw Object.assign(Error('Close failed'), {
        code: stage === 'write' ? 'EIO' : 'ENOSPC',
      });
    });
    const code = await restore(job).catch((error) => error.code);
    writes.mock.restore();
    closes.mock.restore();
    assert.deepEqual(
      { code, attempts, leftover: fs.existsSync(dest) },
      { code: 'ENOSPC', attempts: 1, leftover: false },
    );
    await restore(job);
    assert.deepEqual(fs.readFileSync(join(dest, 'objects', digest(raw))), raw);
  });
}

for (const locked of ['objects.db', 'files.version']) {
  test(`failed recovery never leaves a partial Home marked complete when ${locked} is busy`, async (t) => {
    const { directory, drive, root, raw } = fixture(t);
    const store = await driveStore(drive);
    const { id } = await backup({ store, directory, passphrase });
    const dest = join(fs.realpathSync.native(root), 'recovered');
    const marker = join(dest, 'files.version');
    const sync = fs.fsyncSync;
    const unlink = fs.unlinkSync;
    t.mock.method(fs, 'fsyncSync', (fd) => {
      if (fs.existsSync(marker) && fs.fstatSync(fd).isFile())
        throw Object.assign(Error('Final flush failed'), { code: 'EIO' });
      sync(fd);
    });
    t.mock.method(fs, 'unlinkSync', (file) => {
      if (file === join(dest, locked))
        throw Object.assign(Error('File in use'), { code: 'EBUSY' });
      unlink(file);
    });
    await assert.rejects(restore({ store, directory: dest, passphrase, id }), {
      code: 'EIO',
    });
    if (locked === 'objects.db') {
      // An unrelated lock must not keep other plaintext or a completion flag.
      assert.deepEqual(fs.readdirSync(dest), [locked]);
    } else {
      // If the marker cannot be withdrawn, keep everything it describes.
      assert.deepEqual(fs.readdirSync(dest).sort(), [
        'files.db', 'files.version', 'objects', 'objects.db',
      ]);
      assert.deepEqual(fs.readFileSync(join(dest, 'objects', digest(raw))), raw);
    }
  });
}

test('a silently damaged completion marker cannot finish a drive restore', async (t) => {
  const { directory, drive, root, raw } = fixture(t);
  const store = await driveStore(drive);
  const { id } = await backup({ store, directory, passphrase });
  const dest = join(root, 'recovered');
  const job = { directory: dest, store, passphrase, id };
  const write = fs.writeFileSync;
  const fault = t.mock.method(fs, 'writeFileSync', (fd, bytes, ...args) => {
    // The device accepts the write but returns another valid version byte.
    if (typeof fd === 'number' && bytes === '2') return write(fd, '1');
    return write(fd, bytes, ...args);
  });
  await assert.rejects(restore(job), /damaged/);
  assert.ok(!fs.existsSync(dest));
  fault.mock.restore();
  await restore(job);
  assert.equal(fs.readFileSync(join(dest, 'files.version'), 'utf8'), '2');
  assert.deepEqual(fs.readFileSync(join(dest, 'objects', digest(raw))), raw);
});

test('a remote restore cannot finish on a replacement drive after closing the marker', async (t) => {
  const { directory, root, mkdir } = fixture(t);
  const store = remote();
  const { id } = await backup({ store, directory, passphrase });
  const selected = mkdir('selected');
  const dest = join(selected, 'Home-v1');
  const marker = join(dest, 'files.version');
  const detached = join(root, 'disconnected');
  const close = fs.closeSync;
  let swapped = false;
  t.mock.method(fs, 'closeSync', (fd) => {
    close(fd);
    if (swapped || !fs.existsSync(marker)) return;
    swapped = true;
    fs.renameSync(selected, detached);
    fs.mkdirSync(dest, { recursive: true });
    // Even the expected marker byte is insufficient to identify the drive.
    fs.writeFileSync(marker, '2');
  });
  await assert.rejects(
    restore({ directory: dest, store, passphrase, id }),
    /original restore folder/,
  );
  assert.ok(swapped);
  assert.deepEqual(fs.readdirSync(dest), ['files.version']);
  assert.equal(fs.readFileSync(marker, 'utf8'), '2');
  assert.ok(fs.existsSync(join(detached, 'Home-v1', 'files.db')));
});

test('recovery pins the selected parent before fetching the snapshot', async (t) => {
  const { directory, root, mkdir, raw } = fixture(t);
  const store = remote();
  const { id } = await backup({ store, directory, passphrase });
  const selected = mkdir('selected');
  const offline = join(root, 'disconnected');
  const destination = join(selected, 'Home-v1');
  const job = { store, id, directory: destination, passphrase };
  const get = store.get;
  store.get = async (key) => {
    const bytes = await get(key);
    if (key === id) {
      // The owner chose a drive that went away during the remote read.
      // Another folder now occupies the same path on the same filesystem.
      fs.renameSync(selected, offline);
      fs.mkdirSync(selected);
      fs.writeFileSync(join(selected, 'keep'), 'unrelated');
    }
    return bytes;
  };
  await assert.rejects(restore(job), /original restore folder/);
  assert.deepEqual(fs.readdirSync(selected), ['keep']);
  assert.deepEqual(fs.readdirSync(offline), []);

  // Reconnect the original folder and retry without changing the snapshot.
  store.get = get;
  fs.renameSync(selected, join(root, 'replacement'));
  fs.renameSync(offline, selected);
  await restore(job);
  assert.deepEqual(
    fs.readFileSync(join(destination, 'objects', digest(raw))),
    raw,
  );
});

test('recovery stops if an intact partial Home moves to a replacement parent', async (t) => {
  const { directory, root, mkdir } = fixture(t);
  const store = remote();
  const { id } = await backup({ store, directory, passphrase });
  const selected = mkdir('selected');
  const destination = join(selected, 'Home-v1');
  const detached = join(root, 'disconnected');
  await assert.rejects(
    restore({
      store,
      id,
      directory: destination,
      passphrase,
      progress: () => {
        if (fs.existsSync(detached)) return;
        // Keep the same Home-v1 and objects inodes but swap their parent.
        fs.renameSync(selected, detached);
        fs.mkdirSync(selected);
        fs.renameSync(join(detached, 'Home-v1'), destination);
      },
    }),
    /original restore folder/,
  );
  // Do not continue or clean up through the changed parent.
  assert.deepEqual(fs.readdirSync(destination).sort(), ['files.db', 'objects']);
  assert.deepEqual(fs.readdirSync(join(destination, 'objects')), []);
});

test('Stop during final drive recovery checks leaves no completed Home and allows retry', async (t) => {
  const { directory, drive, root, raw } = fixture(t);
  const store = await driveStore(drive);
  const { id } = await backup({ store, directory, passphrase });
  const dest = join(fs.realpathSync.native(root), 'recovered');
  const job = { store, id, directory: dest, passphrase };
  const list = fs.readdirSync;
  let queued = false;
  let cancelled = false;
  const scan = t.mock.method(fs, 'readdirSync', (dir, ...args) => {
    // Queue the worker's cancel event during the final inventory check.
    if (!queued && dir === join(dest, 'objects')) {
      queued = true;
      setImmediate(() => {
        cancelled = true;
      });
    }
    return list(dir, ...args);
  });
  await assert.rejects(
    restore({
      ...job,
      progress() {
        if (cancelled) throw Error('Cancelled');
      },
    }),
    /Cancelled/,
  );
  assert.ok(!fs.existsSync(dest));
  scan.mock.restore();
  await restore(job);
  assert.deepEqual(fs.readFileSync(join(dest, 'objects', digest(raw))), raw);
});

test('worker honors Stop queued with the final restore block before publishing a Home', async (t) => {
  const { Worker } = require('node:worker_threads');
  const { on } = require('node:events');
  const { directory, drive, raw } = fixture(t);
  const store = remote();
  const { id } = await backup({ store, directory, passphrase });
  const { dev, ino } = fs.lstatSync(drive, { bigint: true });
  const worker = new Worker(join(__dirname, 'home-vault-worker.cjs'), {
    workerData: {
      op: 'restore',
      directory,
      output: drive,
      outputIdentity: { target: drive, dev, ino },
      passphrase,
      id,
    },
  });
  try {
    let stopped = false;
    for await (const [msg] of on(worker, 'message', { close: ['exit'] })) {
      if (msg.progress) continue;
      if (msg.done) {
        assert.ok(stopped);
        assert.equal(msg.failed, true);
        assert.deepEqual(fs.readdirSync(drive), []);
        return;
      }
      assert.equal(msg.method, 'get');
      assert.equal(stopped, false);
      const value = await store.get(...msg.args);
      worker.postMessage({ seq: msg.seq, value });
      // The only loose file is last. Queue Stop behind its encrypted bytes
      // so the worker has no further downloads to wait for.
      if (value.length === raw.length + 28) {
        stopped = true;
        worker.postMessage({ cancel: true });
      }
    }
    assert.fail('Recovery exited without a result');
  } finally {
    await worker.terminate();
  }
});

test('worker refuses a replacement drive even when the recovery folder survives', async (t) => {
  const { Worker } = require('node:worker_threads');
  const { on } = require('node:events');
  const { directory, drive, root } = fixture(t);
  const store = remote();
  const { id } = await backup({ store, directory, passphrase });
  const { dev, ino } = fs.lstatSync(drive, { bigint: true });
  const worker = new Worker(join(__dirname, 'home-vault-worker.cjs'), {
    workerData: {
      op: 'restore',
      directory,
      output: drive,
      outputIdentity: { target: drive, dev, ino },
      passphrase,
      id,
    },
  });
  try {
    let partial;
    for await (const [msg] of on(worker, 'message', { close: ['exit'] })) {
      if (msg.progress) continue;
      if (msg.done) {
        assert.ok(partial);
        assert.deepEqual(fs.readdirSync(partial), ['objects']);
        assert.deepEqual(fs.readdirSync(join(partial, 'objects')), []);
        assert.equal(msg.failed, true);
        return;
      }
      assert.equal(msg.method, 'get');
      const [name] = fs.readdirSync(drive);
      assert.match(name, /^Recovered-/);
      const wrapper = join(drive, name);
      const home = join(wrapper, 'Home-v1');
      if (!partial && fs.existsSync(home)) {
        // Swap only the owner's destination during the inventory download.
        // Leave the partial recovery intact so neither writes nor cleanup
        // can rely on the identities of the generated folders alone.
        partial = home;
        const detached = join(root, 'disconnected');
        fs.renameSync(drive, detached);
        fs.mkdirSync(drive);
        fs.renameSync(join(detached, name), wrapper);
      }
      worker.postMessage({ seq: msg.seq, value: await store.get(...msg.args) });
    }
    assert.fail('Recovery exited without a result');
  } finally {
    await worker.terminate();
  }
});

test('worker cleanup removes only its own empty recovery folder', async (t) => {
  const { Worker } = require('node:worker_threads');
  const { once } = require('node:events');
  const { directory, drive, root } = scratch(t);
  const { dev, ino } = fs.lstatSync(drive, { bigint: true });
  for (const replace of [false, true]) {
    const worker = new Worker(join(__dirname, 'home-vault-worker.cjs'), {
      workerData: {
        op: 'restore',
        directory,
        output: drive,
        outputIdentity: { target: drive, dev, ino },
        passphrase,
        id: '1'.repeat(64),
      },
    });
    try {
      const [request] = await once(worker, 'message');
      assert.equal(request.method, 'get');
      const [name] = fs.readdirSync(drive);
      assert.match(name, /^Recovered-/);
      const wrapper = join(drive, name);
      if (replace) {
        fs.renameSync(wrapper, join(root, 'original'));
        fs.mkdirSync(wrapper);
      }
      // Fail the first simulated cloud read while the folder is empty.
      worker.postMessage({ seq: request.seq, failed: true });
      const [result] = await once(worker, 'message');
      assert.ok(result.done && result.failed);
      assert.deepEqual(fs.readdirSync(drive), replace ? [name] : []);
    } finally {
      await worker.terminate();
    }
  }
});

test('a damaged snapshot record cannot hide the remaining recoverable drive copies', async (t) => {
  const { directory, drive, root, raw } = fixture(t);
  const store = await driveStore(drive);
  const options = { directory, store, passphrase };
  const original = await backup(options);
  const later = await backup(options);
  const receipts = join(drive, 'Crux Garden Backups', 'snapshots');
  const torn = join(receipts, later.id);
  fs.writeFileSync(torn, '2026-12-');
  // Neither a broken timestamp nor a link into another location is a receipt.
  const other = join(root, 'other');
  fs.writeFileSync(other, original.createdAt);
  fs.linkSync(other, join(receipts, digest('alias')));
  fs.writeFileSync(
    join(receipts, digest('invalid date')),
    '2026-33-01T12:00:00.000Z',
  );
  fs.writeFileSync(join(receipts, '.pending-interrupted'), '');
  const reconnected = await driveStore(drive);
  const listed = await reconnected.list();
  assert.deepEqual(listed, {
    snapshots: [{ id: original.id, createdAt: original.createdAt }],
    unreadableSnapshots: 3,
  });
  const dest = join(root, 'recovered');
  fs.rmSync(directory, { recursive: true });
  await restore({
    directory: dest,
    store: reconnected,
    passphrase,
    id: listed.snapshots[0].id,
  });
  assert.deepEqual(fs.readFileSync(join(dest, 'objects', digest(raw))), raw);
  assert.equal(fs.readFileSync(torn, 'utf8'), '2026-12-');
  assert.equal(fs.readFileSync(other, 'utf8'), original.createdAt);
});

test('a reconnected drive skips missing or truncated snapshot manifests without hiding an older copy', async (t) => {
  const { directory, drive, root, raw } = fixture(t);
  const store = await driveStore(drive);
  const options = { directory, store, passphrase };
  const intact = await backup(options);
  const missing = await backup(options);
  const torn = await backup(options);
  const archive = join(drive, 'Crux Garden Backups');
  const manifest = ({ id }) => join(archive, 'objects', id.slice(0, 2), id);
  // The dates survived the interruption, but both newer roots are unusable.
  fs.unlinkSync(manifest(missing));
  fs.truncateSync(manifest(torn), 12);
  const reconnected = await driveStore(drive);
  assert.deepEqual(await reconnected.list(), {
    snapshots: [{ id: intact.id, createdAt: intact.createdAt }],
    unreadableSnapshots: 2,
  });
  assert.equal(fs.statSync(manifest(torn)).size, 12);
  assert.ok(!fs.existsSync(manifest(missing)));
  const dest = join(root, 'recovered');
  await restore({
    directory: dest,
    store: reconnected,
    passphrase,
    id: intact.id,
  });
  assert.deepEqual(fs.readFileSync(join(dest, 'objects', digest(raw))), raw);
});

function driveHeader(drive) {
  const id = digest('Crux Garden Home backup v1 salt');
  return join(drive, 'Crux Garden Backups', 'objects', id.slice(0, 2), id);
}

test('a drive cannot publish a snapshot after the recovery header changes', async (t) => {
  const { directory, drive } = fixture(t);
  const store = await driveStore(drive);
  const original = await backup({ directory, store, passphrase });
  const header = driveHeader(drive);
  const before = fs.readFileSync(header);
  const changed = Buffer.from(before);
  changed[5] ^= 1;
  let replaced = false;
  await assert.rejects(
    backup({
      directory,
      store,
      passphrase,
      progress() {
        if (replaced) return;
        replaced = true;
        fs.writeFileSync(header, changed);
      },
    }),
    /passphrase|damaged/,
  );
  assert.ok(replaced);
  assert.deepEqual(fs.readFileSync(header), changed);
  assert.deepEqual(
    fs.readdirSync(join(drive, 'Crux Garden Backups', 'snapshots')),
    [original.id],
  );
});

test('a missing or damaged recovery header makes all drive dates unreadable until it returns', async (t) => {
  const { directory, drive, root, raw } = fixture(t);
  const store = await driveStore(drive);
  const original = await backup({ directory, store, passphrase });
  await backup({ directory, store, passphrase });
  const header = driveHeader(drive);
  const saved = fs.readFileSync(header);
  const unreadable = { snapshots: [], unreadableSnapshots: 2 };
  fs.writeFileSync(header, Buffer.alloc(saved.length));
  const reconnected = await driveStore(drive);
  assert.deepEqual(await reconnected.list(), unreadable);
  fs.writeFileSync(header, saved.subarray(0, 12));
  assert.deepEqual(await reconnected.list(), unreadable);
  fs.unlinkSync(header);
  assert.deepEqual(await reconnected.list(), unreadable);
  await assert.rejects(
    backup({ directory, store: reconnected, passphrase }),
    /passphrase/,
  );
  assert.ok(!fs.existsSync(header));
  fs.writeFileSync(header, saved);
  assert.equal((await reconnected.list()).snapshots.length, 2);
  const dest = join(root, 'recovered');
  await restore({
    directory: dest,
    store: reconnected,
    passphrase,
    id: original.id,
  });
  assert.deepEqual(fs.readFileSync(join(dest, 'objects', digest(raw))), raw);
});

for (const damage of ['a missing inventory page', 'a corrupted root of the same size']) {
  test(`drive publication rejects ${damage} after initial readback`, async (t) => {
    const { directory, drive, root, graph, raw } = fixture(t);
    const store = await driveStore(drive);
    const job = { directory, store, passphrase };
    const original = await backup(job);
    // Give this backup its own inventory without changing the older copy.
    const db = new DatabaseSync(graph);
    try {
      db.exec("UPDATE settings SET value='{}' WHERE key='files:layout'");
    } finally {
      db.close();
    }
    const objects = join(drive, 'Crux Garden Backups', 'objects');
    const written = [];
    const put = store.put;
    t.mock.method(store, 'put', async (id, bytes) => {
      await put(id, bytes);
      written.push(join(objects, id.slice(0, 2), id));
    });
    let finished = false, damaged = false;
    await assert.rejects(
      backup({
        ...job,
        progress({ files }) {
          if (damaged || files !== original.files) return;
          if (!finished) {
            finished = true;
            return;
          }
          // Damage once after initial readback. Later cancellation checks
          // also report the final file count and must not undo the flip.
          damaged = true;
          assert.ok(written.length >= 2);
          if (damage === 'a missing inventory page') fs.unlinkSync(written.at(-2));
          else {
            const manifest = written.at(-1);
            const bytes = fs.readFileSync(manifest);
            bytes[16] ^= 1;
            fs.writeFileSync(manifest, bytes);
          }
        },
      }),
      /damaged/,
    );
    assert.ok(damaged);
    assert.deepEqual(await store.list(), {
      snapshots: [{ id: original.id, createdAt: original.createdAt }],
    });
    const dest = join(root, 'recovered');
    await restore({ store, directory: dest, passphrase, id: original.id });
    assert.deepEqual(fs.readFileSync(join(dest, 'objects', digest(raw))), raw);
  });
}

for (const damage of ['removed', 'truncated', 'replaced at the same size']) {
  test(`drive publication stops if a verified data chunk is ${damage}`, async (t) => {
    const { directory, drive, root, graph, loose, raw } = fixture(t);
    const store = await driveStore(drive);
    const job = { directory, store, passphrase };
    const original = await backup(job);
    // Two identical full chunks share one encrypted object. Only this new
    // snapshot needs it, so the previous recovery date must still work.
    const chunk = 4 * 1024 * 1024;
    const media = Buffer.alloc(2 * chunk + 17, 42);
    const key = digest(media);
    fs.writeFileSync(join(loose, key), media);
    const db = new DatabaseSync(graph);
    try {
      db.prepare('INSERT INTO artifacts(fingerprint) VALUES(?)').run(key);
    } finally {
      db.close();
    }
    const put = store.put;
    let file, changed = false;
    t.mock.method(store, 'put', async (id, bytes) => {
      await put(id, bytes);
      if (bytes.length === chunk + 28)
        file = join(drive, 'Crux Garden Backups', 'objects', id.slice(0, 2), id);
    });
    await assert.rejects(
      backup({
        ...job,
        progress({ files }) {
          if (changed || files !== original.files + 1) return;
          assert.ok(file);
          changed = true;
          if (damage === 'removed') fs.unlinkSync(file);
          else if (damage === 'truncated') fs.truncateSync(file, 100);
          else {
            fs.renameSync(file, join(root, 'detached'));
            fs.writeFileSync(file, Buffer.alloc(chunk + 28));
          }
        },
      }),
      /damaged/,
    );
    assert.ok(changed);
    const reconnected = await driveStore(drive);
    assert.deepEqual((await reconnected.list()).snapshots.map(s => s.id), [original.id]);
    const dest = join(root, 'recovered');
    await restore({ store: reconnected, directory: dest, passphrase, id: original.id });
    assert.deepEqual(fs.readFileSync(join(dest, 'objects', digest(raw))), raw);
    if (damage === 'removed') {
      const retry = await backup({ ...job, store: reconnected });
      assert.ok(retry.reusedBytes > 0);
      const fresh = join(root, 'latest');
      await restore({ store: reconnected, directory: fresh, passphrase, id: retry.id });
      assert.ok(fs.readFileSync(join(fresh, 'objects', key)).equals(media));
    }
  });
}

test('Stop during the last drive data checks prevents publication and permits retry', async (t) => {
  const { directory, drive, root, raw } = fixture(t);
  const store = await driveStore(drive);
  const job = { directory, store, passphrase };
  const checkChunk = store.checkChunk;
  let queued = false, stopped = false;
  t.mock.method(store, 'checkChunk', (id, versions) => {
    checkChunk(id, versions);
    if (!queued) {
      queued = true;
      // A Stop message cannot reach the worker during synchronous disk I/O.
      setImmediate(() => { stopped = true; });
    }
  });
  await assert.rejects(
    backup({
      ...job,
      progress() {
        if (stopped) throw Error('Cancelled');
      },
    }),
    /Cancelled/,
  );
  assert.ok(stopped);
  assert.deepEqual(await store.list(), { snapshots: [] });
  const retry = await backup(job);
  assert.ok(retry.reusedBytes > 0);
  const dest = join(root, 'recovered');
  await restore({ store, directory: dest, passphrase, id: retry.id });
  assert.deepEqual(fs.readFileSync(join(dest, 'objects', digest(raw))), raw);
});

test('a drive cannot publish a snapshot after its manifest is truncated', async (t) => {
  const { drive } = scratch(t);
  const store = await driveStore(drive);
  const id = digest('short manifest');
  await store.put(id, Buffer.alloc(12));
  await assert.rejects(store.commit(id), /damaged/);
  assert.deepEqual(await store.list(), { snapshots: [] });
});

test('a drive with only unreadable records must not initialize a fresh archive over them', async (t) => {
  const { directory, drive } = fixture(t);
  const archive = join(drive, 'Crux Garden Backups');
  const receipts = join(archive, 'snapshots');
  fs.mkdirSync(receipts, { recursive: true });
  fs.writeFileSync(join(receipts, digest('orphan')), '');
  const store = await driveStore(drive);
  assert.deepEqual(await store.list(), {
    snapshots: [],
    unreadableSnapshots: 1,
  });
  await assert.rejects(backup({ directory, store, passphrase }), /passphrase/);
  assert.deepEqual(fs.readdirSync(archive), ['snapshots']);
});

test('listing fails if the snapshot folder is replaced during discovery', async (t) => {
  const { drive } = scratch(t);
  const snapshots = join(
    fs.realpathSync.native(drive),
    'Crux Garden Backups',
    'snapshots',
  );
  fs.mkdirSync(snapshots, { recursive: true });
  const name = digest('unreadable');
  fs.writeFileSync(join(snapshots, name), '');
  const store = await driveStore(drive);
  const list = fs.readdirSync;
  t.mock.method(fs, 'readdirSync', (dir, ...args) => {
    const names = list(dir, ...args);
    if (dir === snapshots) {
      fs.renameSync(dir, dir + '.original');
      fs.mkdirSync(dir);
      fs.writeFileSync(join(dir, name), new Date().toISOString());
    }
    return names;
  });
  await assert.rejects(store.list(), /Reconnect the original backup drive/);
});
