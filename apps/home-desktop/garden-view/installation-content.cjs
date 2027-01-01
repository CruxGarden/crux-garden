// This graph belongs solely to the installation. Profile Libraries are never
// attached. SQL indexes authorize and page requests before loading content.
// All mutations run in the caller's synchronous installation transaction.
const { randomUUID } = require("node:crypto");
const { kind } = require("./conversation-media.cjs");

function installationContent(db, graph, digest) {
  const { root } = graph;
  function required(parent, type, id) {
    const value = graph.read(parent, type, id);
    if (!value) throw Error("Restore the profile index.");
    return value;
  }
  // Mood has its own identity. There is exactly one selected preference
  // record per profile, independent of the physical client rendering it.
  function person(id) {
    const { name, homeName, moodId, desktopGuide, webGuide } = required(root, "profile", id);
    return {
      name, homeName, mood: required(id, "mood", moodId),
      ...(desktopGuide && { desktopGuide }),
      ...(webGuide && { webGuide }),
    };
  }
  function saveProfile(id, { name, homeName, mood, desktopGuide, webGuide }) {
    const prior = graph.read(root, "profile", id);
    const moodId = prior?.moodId ?? randomUUID();
    graph.write(root, "profile", id, {
      name, homeName, moodId,
      ...(desktopGuide && { desktopGuide }),
      ...(webGuide && { webGuide }),
    });
    graph.write(id, "mood", moodId, mood);
  }
  // The installation holds only a reference to the authenticated local
  // root. The person's Library and credentials never enter this graph.
  function bindHome(id, home) {
    const entries = graph.list(id, "personal-home");
    if (entries.length) {
      if (entries.length !== 1 || entries[0].id !== home)
        throw Error("Different library.");
      return;
    }
    graph.write(id, "personal-home", home, {});
    const { moodId } = required(root, "profile", id);
    graph.link(home, moodId, "graft", "appearance");
  }
  function plan() {
    const records = graph.list(root, "subscription");
    if (records.length > 1) throw Error("Restore the profile index.");
    return records[0]?.id;
  }
  function bindPlan(account) {
    const current = plan();
    if (current) return current === account;
    graph.write(root, "subscription", account, {});
    return true;
  }

  // Index a location separately for each profile. Neither its Atlas ID nor its
  // title belongs on the room shared with other people.
  function scopeId(author, location, create = false) {
    if (!location) return "";
    const key = digest(location);
    const found = db
      .prepare("SELECT id FROM location WHERE author=? AND lookup=?")
      .get(author, key);
    if (found) {
      if (required(author, "scope", found.id).location !== location)
        throw Error("Invalid location.");
      return found.id;
    }
    if (!create) return;
    const id = randomUUID();
    graph.write(author, "scope", id, { location });
    db.prepare("INSERT INTO location VALUES(?,?,?)").run(author, key, id);
    return id;
  }
  const location = (author, scope) => required(author, "scope", scope).location;
  function linkTopic(author, topic, scope) {
    const parent = scopeId(author, scope, true);
    const id = randomUUID();
    db.prepare("INSERT INTO agent_location VALUES(?,?,?,?)").run(
      author,
      digest(topic),
      parent,
      id,
    );
    graph.write(parent, "topic", id, { topic });
  }
  function topicsAt(author, scope) {
    const parent = scopeId(author, scope);
    if (!parent) return new Set();
    return new Set(graph.list(parent, "topic").map(({ value }) => value.topic));
  }

  function writeRoom(id, audience, scope) {
    graph.write(root, "room", id, { audience });
    // Home is a dynamic policy check, never a permanent list of recipients.
    if (audience !== "home")
      for (const member of audience.split("/"))
        graph.link(member, id, "graft", "member");
    if (scope) graph.link(scope, id, "gate", "conversation");
  }
  function createRoom(id, author, audience, scope) {
    writeRoom(id, audience, scope);
    graph.link(id, author, "gate", "creator");
  }
  // Only explicitly created conversations have a recorded author. The first
  // retained sender in an implicit chat need not be the person who started it.
  function migrateCreators() {
    for (const { id, author } of db.prepare("SELECT id,author FROM room").iterate()) {
      required(root, "room", id);
      required(root, "profile", author);
      graph.link(id, author, "gate", "creator");
    }
    db.exec("PRAGMA user_version=4");
  }
  // The original to-only conversations need stable graph identities too.
  // Preserve their public addressing and idempotency on the wire.
  function roomId(thread, audience, create = false) {
    let id;
    if (thread.startsWith("@")) id = thread.slice(1);
    else {
      id = db
        .prepare("SELECT id FROM implicit_room WHERE audience=?")
        .get(thread)?.id;
      if (!id) {
        if (!create) return;
        id = randomUUID();
        db.prepare("INSERT INTO implicit_room VALUES(?,?)").run(thread, id);
        writeRoom(id, audience);
        return id;
      }
    }
    if (required(root, "room", id).audience !== audience)
      throw Error("Invalid conversation.");
    return id;
  }
  function writeMessage(
    room,
    { id, sender, text, at, agent, name, mime, bytes, seq, selected },
  ) {
    const ref = mime && randomUUID();
    // An addressed agent has a profile-local identity. Its participation is
    // provenance only. A previous reply never authorizes another prompt.
    let responder;
    if (agent) {
      responder = graph
        .list(sender, "agent")
        .find((entry) => entry.value.id === agent)?.id;
      if (!responder) {
        responder = randomUUID();
        graph.write(sender, "agent", responder, { id: agent });
      }
    }
    graph.write(
      room,
      "message",
      id,
      {
        sender,
        text,
        at,
        ...(responder && { responder, name }),
        ...(ref && { attachment: ref }),
      },
      seq,
    );
    graph.link(id, sender, "gate", "sender");
    if (responder) {
      graph.link(id, responder, "gate", "responder");
      for (const source of selected ?? []) {
        required(room, "message", source);
        graph.link(id, source, "gate", "selected-message");
      }
    }
    if (ref) {
      graph.write(id, "attachment", ref, { blob: id, mime, bytes });
      graph.link(id, ref, "gate", "attachment");
    }
  }
  function message(room, id) {
    const value = required(room, "message", id);
    if (value.responder) {
      const { id: agent } = required(value.sender, "agent", value.responder);
      value.agent = { id: agent, name: value.name };
    }
    if (value.attachment) {
      const descriptor = required(id, "attachment", value.attachment);
      if (descriptor.blob !== id) throw Error("Invalid attachment.");
      value.attachment = descriptor;
    }
    return value;
  }
  function preview(room, first, last) {
    const summary = (m) => m.text || kind[m.attachment?.mime];
    const end = message(room, last);
    const start = first === last ? end : message(room, first);
    return {
      text: summary(end),
      at: end.at,
      subject: Array.from(summary(start)).slice(0, 72).join(""),
    };
  }

  function migrate() {
    db.exec(`CREATE TABLE location(author TEXT NOT NULL REFERENCES person,
        lookup TEXT NOT NULL,id TEXT NOT NULL UNIQUE,PRIMARY KEY(author,lookup));
      CREATE TABLE implicit_room(audience TEXT PRIMARY KEY,id TEXT UNIQUE NOT NULL);
      ALTER TABLE agent_location RENAME TO old_agent_location;
      CREATE TABLE agent_location(author TEXT NOT NULL REFERENCES person,
        lookup TEXT NOT NULL,scope TEXT NOT NULL REFERENCES location(id),
        id TEXT NOT NULL UNIQUE,PRIMARY KEY(author,lookup));`);
    for (const row of db
      .prepare(
        "SELECT id,name,homeName,mood,label FROM person JOIN policy USING(id)",
      )
      .all()) {
      saveProfile(row.id, {
        name: row.name,
        homeName: row.homeName,
        mood: JSON.parse(row.mood),
      });
      db.prepare("UPDATE person SET label=? WHERE id=?").run(
        digest(row.label),
        row.id,
      );
    }
    for (const { author, topic, scope } of db
      .prepare("SELECT * FROM old_agent_location")
      .iterate())
      linkTopic(author, topic, scope);
    for (const row of db.prepare("SELECT * FROM room").all()) {
      const scope = scopeId(row.author, row.scope, true);
      db.prepare("UPDATE room SET scope=? WHERE id=?").run(scope, row.id);
      writeRoom(row.id, row.audience, scope);
    }
    // Stream text in sequence order. Existing media blocks stay in place.
    for (const row of db
      .prepare(
        `SELECT m.*,r.audience,v.agent,v.name,a.mime,a.bytes
      FROM message m LEFT JOIN room r ON m.thread='@'||r.id
      LEFT JOIN response v ON v.message=m.id LEFT JOIN attachment a ON a.message=m.id
      ORDER BY m.seq`,
      )
      .iterate()) {
      writeMessage(roomId(row.thread, row.audience ?? row.thread, true), row);
    }
    const linked = db
      .prepare("SELECT account FROM subscription WHERE singleton=1")
      .get();
    if (linked) bindPlan(linked.account);
    db.exec(`DROP TABLE subscription;
      DROP TABLE old_agent_location;
      ALTER TABLE person DROP COLUMN name;
      ALTER TABLE policy DROP COLUMN homeName;
      ALTER TABLE policy DROP COLUMN mood;
      DROP TABLE response;
      ALTER TABLE message DROP COLUMN text;
      ALTER TABLE message DROP COLUMN at;
      ALTER TABLE attachment DROP COLUMN mime;
      ALTER TABLE attachment DROP COLUMN label;
      ALTER TABLE attachment DROP COLUMN bytes;
      PRAGMA user_version=3;`);
  }
  return {
    person,
    saveProfile,
    bindHome,
    plan,
    bindPlan,
    scopeId,
    location,
    linkTopic,
    topicsAt,
    roomId,
    createRoom,
    migrateCreators,
    message,
    writeMessage,
    preview,
    migrate,
  };
}
module.exports = { installationContent };
