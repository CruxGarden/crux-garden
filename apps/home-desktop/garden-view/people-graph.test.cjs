const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { randomBytes, randomUUID, scryptSync } = require("node:crypto");
const { openPeople } = require("./people.cjs");

// Use the actual old layout. Changing PRAGMA user_version on a graph-owned
// installation would discard the very columns the upgrade needs to read.
function legacy(t, version = 2) {
  const root = fs.mkdtempSync(join(tmpdir(), "garden-installation-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const path = join(root, "Profiles-v1");
  fs.mkdirSync(path, { mode: 0o700 });
  const file = join(path, "people.db");
  fs.closeSync(fs.openSync(file, "wx", 0o600));
  const db = new DatabaseSync(file);
  const [a, b, room, id, request, topic, upload, photo] = Array.from(
    { length: 8 },
    () => randomUUID(),
  );
  const scope = "library/private";
  const thread = [a, b].sort().join("/");
  fs.writeFileSync(join(root, "Profiles-v1.owner"), a, { mode: 0o600 });
  db.exec(`
    CREATE TABLE person(id TEXT PRIMARY KEY,name TEXT NOT NULL,label TEXT UNIQUE NOT NULL,
      salt BLOB NOT NULL,proof BLOB NOT NULL,attempts INTEGER DEFAULT 0,until INTEGER DEFAULT 0,
      original INTEGER NOT NULL,identity TEXT UNIQUE);
    CREATE TABLE active(singleton INTEGER PRIMARY KEY,id TEXT REFERENCES person,session TEXT);
    CREATE TABLE agent_location(author TEXT REFERENCES person,topic TEXT,scope TEXT,PRIMARY KEY(author,topic));
    CREATE TABLE room(id TEXT PRIMARY KEY,author TEXT REFERENCES person,scope TEXT,audience TEXT,
      creation TEXT,UNIQUE(author,scope,audience,creation));
    CREATE TABLE message(seq INTEGER PRIMARY KEY,thread TEXT,id TEXT UNIQUE,sender TEXT REFERENCES person,
      request TEXT,text TEXT,at INTEGER,UNIQUE(sender,request));
    CREATE TABLE addressed(sender TEXT REFERENCES person,request TEXT,signature TEXT,PRIMARY KEY(sender,request));
    CREATE TABLE response(message TEXT PRIMARY KEY REFERENCES message(id),agent TEXT,name TEXT);
    CREATE TABLE seen(reader TEXT REFERENCES person,thread TEXT,seq INTEGER,PRIMARY KEY(reader,thread));
    CREATE INDEX by_thread ON message(thread,seq);
    PRAGMA user_version=1;`);
  for (const [person, name] of [
    [a, "Owner"],
    [b, "Member"],
  ]) {
    const salt = randomBytes(16);
    const proof = scryptSync("312843", salt, 32, {
      N: 32768,
      r: 8,
      p: 3,
      maxmem: 64 * 1024 * 1024,
    });
    db.prepare(
      "INSERT INTO person(id,name,label,salt,proof,original) VALUES(?,?,?,?,?,?)",
    ).run(person, name, name.toLowerCase(), salt, proof, Number(person === a));
  }
  db.prepare("INSERT INTO active VALUES(1,?,?)").run(b, "test-session");
  db.prepare("INSERT INTO agent_location VALUES(?,?,?)").run(a, topic, scope);
  db.prepare("INSERT INTO room VALUES(?,?,?,?,?)").run(
    room,
    a,
    scope,
    thread,
    "",
  );
  const line = db.prepare(
    "INSERT INTO message(thread,id,sender,request,text,at) VALUES(?,?,?,?,?,?)",
  );
  line.run("home", randomUUID(), a, randomUUID(), "Everyone", 1);
  line.run(thread, randomUUID(), b, randomUUID(), "Just us", 2);
  line.run("@" + room, id, a, request, "First question", 3);
  const reply = randomUUID();
  line.run("@" + room, reply, a, randomUUID(), "Answer", 4);
  db.prepare("INSERT INTO response VALUES(?,?,?)").run(reply, "local", "Fern");
  db.prepare("INSERT INTO seen VALUES(?,?,?)").run(b, "@" + room, 3);
  if (version === 2) {
    db.exec(`CREATE TABLE policy(id TEXT PRIMARY KEY REFERENCES person,role TEXT,shared INTEGER,
        homeChat INTEGER,ai INTEGER,homeName TEXT DEFAULT 'Home',mood TEXT DEFAULT '{}');
      INSERT INTO policy(id,role,shared,homeChat,ai)
        SELECT id,CASE original WHEN 1 THEN 'admin' ELSE 'member' END,1,1,1 FROM person;
      CREATE TABLE approved_contact(person TEXT REFERENCES person,contact TEXT,PRIMARY KEY(person,contact));
      CREATE TABLE subscription(singleton INTEGER PRIMARY KEY,account TEXT NOT NULL);
      CREATE TABLE attachment(message TEXT PRIMARY KEY REFERENCES message(id), owner TEXT REFERENCES person,
        upload TEXT NOT NULL, mime TEXT NOT NULL,label TEXT NOT NULL,bytes INTEGER NOT NULL, UNIQUE(owner,upload));
      CREATE TABLE attachment_part(message TEXT REFERENCES attachment(message),offset INTEGER,part BLOB,
        PRIMARY KEY(message,offset)) WITHOUT ROWID;
      PRAGMA user_version=2;`);
    db.prepare("UPDATE policy SET homeName=?,mood=? WHERE id=?").run(
      "Orchard",
      '{"light":"night"}',
      a,
    );
    line.run("@" + room, photo, a, randomUUID(), "", 5);
    db.prepare("INSERT INTO attachment VALUES(?,?,?,?,?,?)").run(
      photo,
      a,
      upload,
      "image/jpeg",
      "Photo",
      3,
    );
    db.prepare("INSERT INTO attachment_part VALUES(?,?,?)").run(
      photo,
      0,
      Buffer.from("ffd8ff", "hex"),
    );
  }
  db.close();
  const open = () => {
    const index = openPeople(root);
    t.after(() => index.close());
    return index;
  };
  function unlock(index, person) {
    const launch = index.control({ op: "unlock", id: person, pin: "312843" });
    return index.session(launch.directory, launch.ticket);
  }
  return {
    root,
    file,
    a,
    b,
    room,
    id,
    photo,
    topic,
    request,
    scope,
    open,
    unlock,
  };
}

test("Pre-role installations assign the original owner as admin even if another person was last", (t) => {
  const { open, a, b } = legacy(t, 1);
  const index = open();
  assert.deepEqual(index.list().admins, [{ id: a, name: "Owner" }]);
  assert.equal(index.list().last, b);
  assert.equal(
    index.control({ op: "unlock", id: b, pin: "312843" }).profile.role,
    "member",
  );
  assert.equal(open().list().people.length, 2);
});

test("The private graph owns preferences, room messages, replies and attachment metadata after upgrade", (t) => {
  const { open, unlock, file, a, b, room, photo, id, topic, request, scope } =
    legacy(t);
  const index = open();
  const peer = unlock(index, b);
  const recent = peer.chat({ op: "list" }).threads;
  assert.equal(recent[0].subject, "First question");
  assert.equal(recent[0].text, "Photo");
  assert.equal(recent[0].unread, 2);
  assert.ok(!JSON.stringify(recent).includes(scope));
  assert.equal(peer.chat({ op: "read", to: a }).messages[0].text, "Just us");
  assert.equal(
    peer.chat({ op: "read", to: "home" }).messages[0].text,
    "Everyone",
  );
  const owner = unlock(index, a);
  assert.equal(owner.profile().homeName, "Orchard");
  assert.deepEqual(owner.profile().mood, { light: "night" });
  assert.deepEqual([...owner.topicsAt(scope)], [topic]);
  assert.deepEqual(owner.locations(), [scope]);
  const retry = owner.chat(
    { op: "send", to: b, scope, text: "First question", requestId: request },
    new Map([[scope, "Private"]]),
  );
  assert.equal(retry.room, room);
  assert.equal(retry.messages.length, 3);
  assert.equal(retry.messages[1].name, "Fern");
  assert.equal(retry.messages[1].agent, true);
  assert.equal(
    owner.chat({ op: "download", message: photo, offset: 0 }).data,
    "/9j/",
  );
  assert.ok(peer.chat({ op: "download", message: photo, offset: 0 }).error);

  const db = new DatabaseSync(file);
  try {
    for (const [table, fields] of [
      ["person", ["name"]],
      ["policy", ["homeName", "mood"]],
      ["message", ["text", "at"]],
      ["attachment", ["mime", "bytes", "label"]],
    ])
      assert.ok(
        db
          .prepare("PRAGMA table_info(" + table + ")")
          .all()
          .every((r) => !fields.includes(r.name)),
      );
    const graph = require("./content-graph.cjs").installationGraph(db);
    const profile = graph.read(graph.root, "profile", a);
    assert.deepEqual(profile, {
      name: "Owner",
      homeName: "Orchard",
      moodId: profile.moodId,
    });
    assert.deepEqual(graph.read(a, "mood", profile.moodId), { light: "night" });
    const first = graph.read(room, "message", id);
    assert.equal(first.text, "First question");
    const ref = graph.read(room, "message", photo).attachment;
    assert.deepEqual(graph.read(photo, "attachment", ref), {
      blob: photo,
      mime: "image/jpeg",
      bytes: 3,
    });
    const linked = (from, to, type, kind) =>
      assert.ok(
        db
          .prepare(
            "SELECT 1 FROM dimensions WHERE source_id=? AND target_id=? AND type=? AND kind=? AND deleted IS NULL",
          )
          .get(from, to, type, kind),
      );
    linked(room, a, "gate", "creator");
    linked(a, room, "graft", "member");
    linked(b, room, "graft", "member");
    linked(id, a, "gate", "sender");
    linked(photo, ref, "gate", "attachment");
    const [privateScope] = graph.list(a, "scope");
    assert.equal(privateScope.value.location, scope);
    assert.deepEqual(graph.list(b, "scope"), []);
    linked(privateScope.id, room, "gate", "conversation");
    assert.equal(graph.list(privateScope.id, "topic")[0].value.topic, topic);
    db.exec("BEGIN IMMEDIATE");
    graph.write(room, "message", id, { ...first, text: "New question" });
    graph.write(graph.root, "profile", a, {
      ...profile,
      homeName: "New orchard",
    });
    db.exec("COMMIT");
  } finally {
    db.close();
  }
  const next = unlock(open(), a);
  assert.equal(next.profile().homeName, "New orchard");
  assert.equal(next.chat({ op: "list" }).threads[0].subject, "New question");
  assert.equal(
    next.chat({ op: "read", room, to: b }).messages[0].text,
    "New question",
  );
});

test("A failed installation migration keeps the old payloads and schema for repair", (t) => {
  const { file, root, b, open } = legacy(t);
  const db = new DatabaseSync(file);
  try {
    db.prepare("UPDATE policy SET mood=? WHERE id=?").run("bad", b);
    const before = db
      .prepare("SELECT name FROM sqlite_master ORDER BY name")
      .all();
    assert.throws(() => openPeople(root));
    assert.deepEqual(
      db.prepare("SELECT name FROM sqlite_master ORDER BY name").all(),
      before,
    );
    assert.equal(db.prepare("PRAGMA user_version").get().user_version, 2);
    assert.equal(
      db.prepare("SELECT text FROM message WHERE seq=3").get().text,
      "First question",
    );
    db.prepare("UPDATE policy SET mood=? WHERE id=?").run("{}", b);
  } finally {
    db.close();
  }
  assert.equal(open().list().people.length, 2);
});

test("A failed attachment cannot leave a partial graph, room or message and can be retried", (t) => {
  const { file, a, b, open, unlock } = legacy(t);
  const owner = unlock(open(), a);
  const upload = randomUUID();
  assert.equal(
    owner.chat({
      op: "upload",
      upload,
      offset: 0,
      mime: "image/jpeg",
      bytes: 3,
      data: "/9j/",
    }).offset,
    3,
  );
  const send = {
    op: "send",
    to: b,
    start: true,
    attachment: upload,
    requestId: randomUUID(),
    text: "New",
  };
  const db = new DatabaseSync(file);
  try {
    const counts = () =>
      [
        "cruxes",
        "dimensions",
        "store",
        "room",
        "message",
        "attachment",
        "attachment_part",
      ].map((table) => db.prepare("SELECT count(*) n FROM " + table).get().n);
    const before = counts();
    db.exec(
      "CREATE TRIGGER interrupt BEFORE INSERT ON dimensions WHEN NEW.kind='attachment' BEGIN SELECT RAISE(ABORT,'fixture interruption'); END",
    );
    assert.throws(() => owner.chat(send), /fixture interruption/);
    assert.deepEqual(counts(), before);
    db.exec("DROP TRIGGER interrupt");
    const result = owner.chat(send);
    assert.equal(result.messages.length, 1);
    assert.equal(result.messages[0].text, "New");
    assert.equal(owner.chat(send).room, result.room);
    const graph = require("./content-graph.cjs").installationGraph(db);
    assert.deepEqual(creators(db, result.room), [a]);
    const m = graph.read(result.room, "message", result.messages[0].id);
    assert.equal(m.text, "New");
    assert.equal(
      graph.read(result.messages[0].id, "attachment", m.attachment).bytes,
      3,
    );
    const other = randomUUID();
    assert.deepEqual(
      owner.chat({ op: "list", scope: other }, new Map([[other, "Other"]]))
        .threads,
      [],
    );
  } finally {
    db.close();
  }
});

test("A profile points to its actual Home and Mood and uses a single installation subscription", (t) => {
  const { open, unlock, file, a, b } = legacy(t);
  const index = open();
  const owner = unlock(index, a);
  const home = randomUUID(),
    account = randomUUID();
  owner.confirm("a".repeat(64), home);
  owner.confirm("a".repeat(64), home);
  assert.throws(() => owner.confirm("a".repeat(64), randomUUID()));
  assert.equal(owner.bindAccount(account), true);
  assert.equal(owner.bindAccount(randomUUID()), false);
  const db = new DatabaseSync(file);
  try {
    const graph = require("./content-graph.cjs").installationGraph(db);
    assert.equal(graph.list(a, "personal-home")[0].id, home);
    assert.deepEqual(graph.list(b, "personal-home"), []);
    assert.deepEqual(
      graph.list(graph.root, "subscription").map((e) => e.id),
      [account],
    );
    const mood = graph.list(a, "mood")[0];
    assert.equal(mood.value.light, "night");
    assert.ok(
      db
        .prepare(
          "SELECT 1 FROM dimensions WHERE source_id=? AND target_id=? AND type='graft' AND kind='appearance'",
        )
        .get(home, mood.id),
    );
  } finally {
    db.close();
  }
});

function creators(db, room) {
  return db
    .prepare(
      "SELECT target_id FROM dimensions WHERE source_id=? AND type='gate' AND kind='creator' AND deleted IS NULL",
    )
    .all(room)
    .map((row) => row.target_id);
}

test("Room creators upgrade atomically without inventing a creator for implicit chats", (t) => {
  const { root, file, a, room, open } = legacy(t);
  openPeople(root).close();
  const db = new DatabaseSync(file);
  try {
    // Version 3 had the same tables and room index but no creator Gates.
    db.exec(`DELETE FROM dimensions WHERE kind='creator';
      PRAGMA user_version=3;
      CREATE TRIGGER stop_creator BEFORE INSERT ON dimensions WHEN NEW.kind='creator'
      BEGIN SELECT RAISE(ABORT,'creator interrupted'); END`);
    assert.throws(() => openPeople(root), /creator interrupted/);
    assert.equal(db.prepare("PRAGMA user_version").get().user_version, 3);
    assert.deepEqual(creators(db, room), []);
    db.exec("DROP TRIGGER stop_creator");
    openPeople(root).close();
    assert.equal(db.prepare("PRAGMA user_version").get().user_version, 4);
    open();
    assert.deepEqual(creators(db, room), [a]);
    assert.equal(
      db.prepare("SELECT count(*) n FROM dimensions WHERE kind='creator'").get().n,
      1,
    );
  } finally {
    db.close();
  }
});
