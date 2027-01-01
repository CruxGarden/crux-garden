// Only the local owner opens this index. Profile names are public to the
// household. PIN records, launch tickets and private paths never go over HTTP.
const fs = require("node:fs");
const { join, isAbsolute, basename, dirname } = require("node:path");
const {
  randomBytes,
  randomUUID,
  scryptSync,
  timingSafeEqual,
  createHash,
} = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const failure = { error: "Unlock this profile to continue." };
const digest = (value) => createHash("sha256").update(value).digest("hex");
const validPin = (pin) => typeof pin === "string" && /^[0-9]{6,12}$/.test(pin);
const derive = (pin, salt) =>
  scryptSync(pin, salt, 32, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 });
const exists = (path) => fs.lstatSync(path, { throwIfNoEntry: false });
function requiresUnlock(directory) {
  const path = fs.realpathSync(directory);
  if (basename(path).toLowerCase() !== "home-v1") return false;
  const base = dirname(path);
  return (
    basename(dirname(base)).toLowerCase() === "profiles-v1" ||
    !!exists(join(base, "Profiles-v1.owner")) ||
    !!exists(join(base, "Profiles-v1"))
  );
}
function privateDirectory(path) {
  if (!exists(path)) fs.mkdirSync(path, { mode: 0o700 });
  const info = fs.lstatSync(path);
  if (
    !info.isDirectory() ||
    (process.getuid && (info.uid !== process.getuid() || info.mode & 0o077))
  )
    throw Error("Private profile directory required.");
}
function openPeople(location, now = Date.now) {
  if (!isAbsolute(location) || !fs.lstatSync(location).isDirectory())
    throw Error("Invalid Home location.");
  const root = join(location, "Profiles-v1");
  const file = join(root, "people.db");
  // Home-v1 predates profiles and stays in place. Record its first owner
  // separately so a missing or replaced index cannot claim that Home anew.
  const binding = join(location, "Profiles-v1.owner");
  const saved = exists(binding);
  const fresh = !exists(root);
  if (
    saved &&
    (fresh ||
      !saved.isFile() ||
      saved.nlink !== 1 ||
      saved.size !== 36 ||
      (process.getuid &&
        (saved.uid !== process.getuid() || saved.mode & 0o077)))
  )
    throw Error("Restore the profile index.");
  privateDirectory(root);
  if (fresh) fs.closeSync(fs.openSync(file, "wx", 0o600));
  for (const suffix of ["", "-journal", "-wal", "-shm"]) {
    const s = exists(file + suffix);
    if (!s && suffix) continue;
    if (
      !s?.isFile() ||
      s.nlink !== 1 ||
      (!fresh && !suffix && !s.size) ||
      (process.getuid && (s.uid !== process.getuid() || s.mode & 0o077))
    )
      throw Error("Restore the profile index.");
  }
  const db = new DatabaseSync(file, {
    enableDoubleQuotedStringLiterals: false,
  });
  db.exec(
    "PRAGMA busy_timeout=5000; PRAGMA trusted_schema=OFF; PRAGMA synchronous=FULL",
  );
  if (fresh)
    db.exec(`BEGIN IMMEDIATE;
 CREATE TABLE person(id TEXT PRIMARY KEY,name TEXT NOT NULL,label TEXT UNIQUE NOT NULL,salt BLOB NOT NULL,proof BLOB NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,until INTEGER NOT NULL DEFAULT 0,original INTEGER NOT NULL,identity TEXT UNIQUE);
 CREATE TABLE active(singleton INTEGER PRIMARY KEY CHECK(singleton=1),id TEXT REFERENCES person,session TEXT);
 CREATE TABLE agent_location(author TEXT NOT NULL REFERENCES person,topic TEXT NOT NULL,
  scope TEXT NOT NULL,PRIMARY KEY(author,topic));
 CREATE TABLE room(id TEXT PRIMARY KEY,author TEXT NOT NULL REFERENCES person,scope TEXT NOT NULL,
  audience TEXT NOT NULL,creation TEXT NOT NULL,UNIQUE(author,scope,audience,creation));
 CREATE TABLE message(seq INTEGER PRIMARY KEY,thread TEXT NOT NULL,id TEXT UNIQUE NOT NULL,sender TEXT NOT NULL REFERENCES person,
  request TEXT NOT NULL,text TEXT NOT NULL,at INTEGER NOT NULL,UNIQUE(sender,request));
 CREATE TABLE addressed(sender TEXT NOT NULL REFERENCES person,request TEXT NOT NULL,
  signature TEXT NOT NULL,PRIMARY KEY(sender,request));
 CREATE TABLE response(message TEXT PRIMARY KEY REFERENCES message(id),agent TEXT NOT NULL,name TEXT NOT NULL);
 CREATE INDEX by_thread ON message(thread,seq);
 CREATE TABLE seen(reader TEXT NOT NULL REFERENCES person,thread TEXT NOT NULL,seq INTEGER NOT NULL,PRIMARY KEY(reader,thread));
 PRAGMA user_version=1; COMMIT;`);
  if (
    ![1, 2].includes(db.prepare("PRAGMA user_version").get().user_version) ||
    db.prepare("SELECT id FROM person WHERE original=1").get()?.id !==
      (saved ? fs.readFileSync(binding, "utf8") : undefined)
  ) {
    db.close();
    throw Error("Restore the profile index.");
  }
  db.exec(`CREATE TABLE IF NOT EXISTS attachment(
    message TEXT PRIMARY KEY REFERENCES message(id),owner TEXT NOT NULL REFERENCES person,
    upload TEXT NOT NULL,mime TEXT NOT NULL,label TEXT NOT NULL,bytes INTEGER NOT NULL,UNIQUE(owner,upload));
    CREATE TABLE IF NOT EXISTS attachment_part(
      message TEXT NOT NULL REFERENCES attachment(message),offset INTEGER NOT NULL,
      part BLOB NOT NULL,PRIMARY KEY(message,offset)) WITHOUT ROWID`);
  function transaction(action) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const out = action();
      db.exec("COMMIT");
      return out;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  const policy = require("./profile-policy.cjs").profilePolicy(db, checkPin);
  const people = () =>
    db
      .prepare("SELECT id,name FROM person ORDER BY rowid")
      .all()
      .map((p) => ({ ...p }));
  const current = () =>
    db.prepare("SELECT id,session FROM active WHERE singleton=1").get();
  const list = () => ({
    people: people(),
    admins: policy.admins(),
    last: current()?.id || "",
  });
  function directory(p) {
    if (!uuid.test(p.id)) throw Error("Invalid profile.");
    return p.original ? join(location, "Home-v1") : join(root, p.id, "Home-v1");
  }
  function checkPin(id, pin) {
    if (!validPin(pin) || typeof id !== "string" || !uuid.test(id)) return;
    const p = db.prepare("SELECT * FROM person WHERE id=?").get(id);
    if (!p || p.until > now()) return;
    if (!timingSafeEqual(p.proof, derive(pin, p.salt))) {
      const attempts = p.attempts + 1;
      const until =
        attempts < 5
          ? 0
          : now() + Math.min(3600000, 30000 * 2 ** Math.min(7, attempts - 5));
      db.prepare("UPDATE person SET attempts=?,until=? WHERE id=?").run(
        attempts,
        until,
        id,
      );
      return;
    }
    db.prepare("UPDATE person SET attempts=0,until=0 WHERE id=?").run(id);
    return p;
  }
  function create(input) {
    const all = people();
    const name =
      typeof input.name === "string" ? input.name.trim().normalize("NFC") : "";
    if (
      !name ||
      name.length > 40 ||
      /[\p{Cc}\p{Cf}]/u.test(name) ||
      !validPin(input.pin)
    )
      return { error: "Choose a name and a 6–12 digit PIN." };
    if (all.length && !policy.admin(input.authorizer, input.pinForCurrent))
      return failure;
    const settings = policy.settings(
      input,
      all.length ? (input.role ?? "member") : "admin",
    );
    if (!settings) return { error: "Choose a role." };
    const label = name.normalize("NFKC").toLowerCase();
    if (db.prepare("SELECT id FROM person WHERE label=?").get(label))
      return { error: "Choose another name." };
    const p = { id: randomUUID(), name, original: all.length ? 0 : 1 };
    if (!p.original) privateDirectory(join(root, p.id));
    const salt = randomBytes(16);
    db.prepare(
      "INSERT INTO person(id,name,label,salt,proof,original) VALUES(?,?,?,?,?,?)",
    ).run(p.id, name, label, salt, derive(input.pin, salt), p.original);
    policy.create(p.id, settings);
    if (p.original)
      fs.writeFileSync(binding, p.id, {
        flag: "wx",
        mode: 0o600,
        flush: true,
      });
    return p;
  }
  function control(input) {
    if (input?.op === "list") return list();
    return transaction(() => {
      if (["preferences", "manage", "profile"].includes(input?.op)) {
        const owner = current();
        if (
          typeof input.ticket !== "string" ||
          !owner ||
          owner.session !== digest(input.ticket)
        )
          return failure;
        return policy.command(owner.id, input);
      }
      let p;
      if (input?.op === "create") {
        p = create(input);
        if (p.error) return p;
      } else if (input?.op === "unlock") p = checkPin(input.id, input.pin);
      if (!p) return failure;
      const ticket = randomBytes(32).toString("hex");
      db.prepare("INSERT OR REPLACE INTO active VALUES(1,?,?)").run(
        p.id,
        digest(ticket),
      );
      return {
        id: p.id,
        name: p.name,
        ticket,
        profile: policy.profile(p.id),
        directory: directory(p),
      };
    });
  }
  function session(dir, ticket) {
    if (typeof ticket !== "string" || !/^[a-f0-9]{64}$/.test(ticket))
      throw Error("Locked");
    const key = digest(ticket);
    const p = db
      .prepare(
        "SELECT p.id,p.name,p.original,p.identity FROM person p JOIN active a ON a.id=p.id WHERE a.session=?",
      )
      .get(key);
    if (!p || directory(p) !== dir) throw Error("Locked");
    if (!p.original) privateDirectory(join(root, p.id));
    const me = { id: p.id, name: p.name };
    const active = () => current()?.session === key;
    // Roles are changed by another signed-in admin. That switch invalidates this ticket.
    const rights = policy.profile(p.id);
    const profile = () => (active() ? policy.profile(p.id) : undefined);
    function confirm(identity) {
      if (
        !active() ||
        typeof identity !== "string" ||
        !/^[a-f0-9]{64}$/.test(identity)
      )
        throw Error("Invalid profile.");
      const row = db
        .prepare(
          "UPDATE person SET identity=? WHERE id=? AND (identity IS NULL OR identity=?)",
        )
        .run(identity, p.id, identity);
      if (row.changes !== 1) throw Error("Different library.");
    }
    // A location is a private index into a conversation. A recipient only
    // receives its opaque room ID. Neither the title nor the Atlas ID travels.
    const media = require("./conversation-media.cjs").mediaSession(
      db,
      p.id,
      uuid,
      rights.homeChat,
    );
    const desktop = { id: "desktop", valid: active };
    const pageSize = 100;
    const validPage = (page) =>
      Number.isSafeInteger(page) &&
      page >= 0 &&
      Number.isSafeInteger(page * pageSize);
    // Limit after membership and scope checks. Use the same page for local
    // title resolution so an older room never loses its location.
    const recent = `WITH recent AS (
    SELECT m.thread,max(m.seq) AS lastSeq,
     sum(CASE WHEN m.seq>coalesce(s.seq,0) AND m.sender<>? THEN 1 ELSE 0 END) AS unread
    FROM message m LEFT JOIN seen s ON m.thread=s.thread AND s.reader=?
    LEFT JOIN room r ON m.thread='@'||r.id
    WHERE (? IS NULL OR (r.author=? AND r.scope=?)) AND
     ((?=1 AND coalesce(r.audience,m.thread)='home') OR instr('/'||coalesce(r.audience,m.thread)||'/','/'||?||'/')>0)
    GROUP BY m.thread
    ORDER BY lastSeq DESC LIMIT ? OFFSET ?)`;
    const params = (scope, page, count) => [
      p.id,
      p.id,
      scope ?? null,
      p.id,
      scope ?? null,
      Number(rights.homeChat),
      p.id,
      count,
      pageSize * page,
    ];
    function threads(local, scope, titles, page) {
      const rows = db
        .prepare(
          `${recent}
    SELECT coalesce(r.audience,recent.thread) thread,r.id room,r.author,r.scope,unread,coalesce(nullif(m.text,''),a.label) text,at,
      (SELECT substr(coalesce(nullif(first.text,''),f.label),1,72) FROM message first
        LEFT JOIN attachment f ON f.message=first.id WHERE first.thread=recent.thread ORDER BY first.seq LIMIT 1) subject
    FROM recent JOIN message m ON lastSeq=m.seq LEFT JOIN attachment a ON a.message=m.id LEFT JOIN room r ON recent.thread='@'||r.id
    ORDER BY lastSeq DESC`,
        )
        .all(...params(scope, page, pageSize + 1));
      const items = rows
        .slice(0, pageSize)
        .map(({ thread, room, author, scope: location, ...item }) => {
          if (room) {
            item.room = room;
            if (p.id === author && titles?.has(location))
              item.scopeTitle = titles.get(location);
          }
          const others = thread.split("/").filter((id) => id !== p.id);
          const name =
            thread === "home"
              ? "Home"
              : others
                  .map((id) => local.find((o) => o.id === id)?.name)
                  .join(", ");
          return {
            ...item,
            name,
            to: others.length === 1 ? others[0] : others,
          };
        });
      return { threads: items, ...(rows.length > pageSize && { more: true }) };
    }
    function locations(page = 0) {
      if (!active() || !validPage(page)) return [];
      return db
        .prepare(
          `${recent}
        SELECT scope FROM recent JOIN room ON thread='@'||room.id
        WHERE author=? AND scope<>'' GROUP BY scope ORDER BY max(lastSeq) DESC`,
        )
        .all(...params(undefined, page, pageSize), p.id)
        .map((row) => row.scope);
    }
    function chat(input, titles, reply, source = desktop) {
      if (!active() || !source.valid()) return failure;
      if (input?.op === "upload") return media.upload(input, source);
      if (input?.op === "download") return media.download(input);
      const invalid = { error: "Check the conversation and try again." };
      const { scope, room, start, page = 0 } = input || {};
      if (
        !validPage(page) ||
        (input?.page !== undefined && input.op !== "list")
      )
        return invalid;
      if (
        start !== undefined &&
        (start !== true || input.op !== "send" || room !== undefined)
      )
        return invalid;
      if (scope !== undefined && (room !== undefined || !titles?.has(scope)))
        return invalid;
      if (
        room !== undefined &&
        (typeof room !== "string" || !uuid.test(room) || input.op === "list")
      )
        return invalid;
      if (input?.op === "list") {
        const local = people();
        return {
          me,
          profile: profile(),
          people: local,
          ...threads(local, scope, titles, page),
        };
      }
      if (!["read", "send"].includes(input?.op)) return invalid;
      const { to, text, requestId, attachment } = input;
      if (
        attachment !== undefined &&
        (reply ||
          input.op !== "send" ||
          typeof attachment !== "string" ||
          !uuid.test(attachment))
      )
        return invalid;
      if (to === "home" && !rights.homeChat) return invalid;
      const recipients = Array.isArray(to) ? to : [to];
      if (!recipients.length || new Set(recipients).size !== recipients.length)
        return invalid;
      const local = people();
      if (
        to !== "home" &&
        !recipients.every(
          (id) => id !== p.id && local.some((peer) => peer.id === id),
        )
      )
        return invalid;
      const audience =
        to === "home" ? "home" : [p.id, ...recipients].sort().join("/");
      if (
        input.op === "send" &&
        (Object.keys(input).some(
          (k) =>
            ![
              "op",
              "to",
              "text",
              "requestId",
              "scope",
              "room",
              "start",
              "attachment",
            ].includes(k),
        ) ||
          typeof text !== "string" ||
          (!text.trim() && !attachment) ||
          text.length > (reply ? 32768 : 2000) ||
          typeof requestId !== "string" ||
          !uuid.test(requestId))
      )
        return invalid;
      const result = transaction(() => {
        if (!active() || !source.valid()) return failure;
        // A new conversation is a separate identity, even if its people and
        // location match. Replaying its first send must recover the same ID.
        const creation = start ? requestId : "";
        let roomId = room;
        if (roomId) {
          if (
            !db
              .prepare("SELECT 1 FROM room WHERE id=? AND audience=?")
              .get(roomId, audience)
          )
            return invalid;
        } else if (scope !== undefined || start) {
          roomId = db
            .prepare(
              "SELECT id FROM room WHERE author=? AND scope=? AND audience=? AND creation=?",
            )
            .get(p.id, scope || "", audience, creation)?.id;
          if (!roomId && input.op === "read") return { to, messages: [] };
          roomId ??= randomUUID();
        }
        const thread = roomId ? "@" + roomId : audience;
        if (input.op === "send") {
          const duplicate = db
            .prepare(
              "SELECT thread,text,a.upload FROM message m LEFT JOIN attachment a ON a.message=m.id WHERE sender=? AND request=?",
            )
            .get(p.id, requestId);
          if (
            duplicate &&
            (duplicate.thread !== thread ||
              duplicate.text !== text ||
              (duplicate.upload ?? undefined) !== attachment)
          )
            return invalid;
          if (attachment && !duplicate && !media.ready(attachment, source))
            return invalid;
          if (scope !== undefined || start)
            db.prepare("INSERT OR IGNORE INTO room VALUES(?,?,?,?,?)").run(
              roomId,
              p.id,
              scope || "",
              audience,
              creation,
            );
          if (
            !reply &&
            db
              .prepare("SELECT 1 FROM addressed WHERE sender=? AND request=?")
              .get(p.id, requestId)
          )
            return invalid;
          if (!duplicate) {
            const id = randomUUID();
            db.prepare(
              "INSERT INTO message(thread,id,sender,request,text,at) VALUES(?,?,?,?,?,?)",
            ).run(thread, id, p.id, requestId, text, now());
            if (attachment) media.save(attachment, id);
            if (reply)
              db.prepare("INSERT INTO response VALUES(?,?,?)").run(
                id,
                reply.id,
                reply.name,
              );
          }
        }
        const messages = db
          .prepare(
            `SELECT m.id,coalesce(r.agent,m.sender) AS "from",coalesce(r.name,p.name) name,m.text,m.at,r.agent,a.mime,a.bytes
     FROM message m JOIN person p ON p.id=m.sender LEFT JOIN response r ON r.message=m.id LEFT JOIN attachment a ON a.message=m.id
     WHERE thread=? ORDER BY m.seq DESC LIMIT 200`,
          )
          .all(thread)
          .reverse()
          .map(({ agent, mime, bytes, ...m }) => ({
            ...m,
            ...(agent && { agent: true }),
            ...(mime && { attachment: { mime, bytes } }),
          }));
        db.prepare(
          "INSERT OR REPLACE INTO seen SELECT ?,?,max(seq) FROM message WHERE thread=? HAVING count(*)>0",
        ).run(p.id, thread, thread);
        return { to, messages, ...(roomId ? { room: roomId } : {}) };
      });
      if (attachment && result.messages) media.discard(attachment);
      return result;
    }
    function reserve(requestId, signature) {
      return transaction(() => {
        const earlier = db
          .prepare(
            "SELECT signature FROM addressed WHERE sender=? AND request=?",
          )
          .get(p.id, requestId);
        const done = db
          .prepare("SELECT 1 FROM message WHERE sender=? AND request=?")
          .get(p.id, requestId);
        if (earlier || done)
          return earlier?.signature === signature && done ? "done" : "reject";
        db.prepare("INSERT INTO addressed VALUES(?,?,?)").run(
          p.id,
          requestId,
          signature,
        );
        return "new";
      });
    }
    // Unlike local messages, a live Visit has no server-side transcript.
    // The private owner UI sends one reviewed excerpt. No names, room,
    // agent answer or excerpt are retained here or delivered to the peer.
    async function askVisit(input, engine, valid) {
      if (!rights.ai || !rights.external) return failure;
      const invalid = { error: "Review the messages and agent again." };
      const { agent, requestId, text, confirm } = input;
      if (
        !active() ||
        !valid() ||
        confirm !== true ||
        Object.keys(input).some(
          (k) => !["op", "agent", "text", "requestId", "confirm"].includes(k),
        ) ||
        typeof text !== "string" ||
        !text.trim() ||
        text.length > 2000 ||
        typeof requestId !== "string" ||
        !uuid.test(requestId)
      )
        return invalid;
      const target = engine.agents().find((item) => item.id === agent);
      if (!target || reserve(requestId, "visit") !== "new") return invalid;
      const result = await engine.address(agent, text, valid);
      return active() && valid() && result.answer
        ? { name: target.name, answer: result.answer }
        : invalid;
    }
    async function ask(input, engine, valid) {
      if (!rights.ai) return failure;
      const invalid = { error: "Review the selected messages and agent." };
      if (
        !valid() ||
        !active() ||
        input.confirm !== true ||
        Object.keys(input).some(
          (k) =>
            ![
              "op",
              "to",
              "room",
              "agent",
              "messageIds",
              "requestId",
              "confirm",
            ].includes(k),
        )
      )
        return invalid;
      const { to, room, agent, messageIds, requestId } = input;
      if (
        typeof requestId !== "string" ||
        !uuid.test(requestId) ||
        !Array.isArray(messageIds) ||
        !messageIds.length ||
        new Set(messageIds).size !== messageIds.length
      )
        return invalid;
      const chosen = engine.agents().find((a) => a.id === agent);
      if (!chosen) return invalid;
      const read = () => chat({ op: "read", to, room });
      const current = read();
      if (!current.messages) return invalid;
      const selected = current.messages.filter((m) =>
        messageIds.includes(m.id),
      );
      if (
        selected.length !== messageIds.length ||
        selected.some((m) => !m.text.trim())
      )
        return invalid;
      const prompt = selected.map((m) => m.text).join("\n\n");
      if (prompt.length > 2000)
        return { error: "Select up to 2,000 characters." };
      // Reserve before inference. An interrupted network call might already
      // be billable. A retry cannot silently run a second generation.
      const signature = digest(JSON.stringify([to, room, agent, messageIds]));
      const claimed = reserve(requestId, signature);
      if (claimed !== "new") return claimed === "done" ? current : invalid;
      const result = await engine.address(agent, prompt, valid);
      if (!valid() || !active() || !result.answer)
        return { error: "No reply. Check the conversation." };
      return chat(
        { op: "send", to, room, requestId, text: result.answer },
        undefined,
        chosen,
      );
    }
    return {
      me,
      active,
      profile,
      settings: (input) =>
        transaction(() => {
          if (!active()) return failure;
          if (input.op !== "addProfile") return policy.command(p.id, input);
          if (rights.role !== "admin") return failure;
          // Owner web creates another person without switching the running
          // Library or issuing a second ticket to the browser.
          const person = create({ ...input, authorizer: p.id });
          return person.error
            ? person
            : { ok: true, id: person.id, name: person.name };
        }),
      approved: (contact) => active() && policy.approved(p.id, contact),
      linked: () => active() && policy.linked(),
      bindAccount: (account) =>
        transaction(() => active() && policy.bind(p.id, account)),
      chat: (input, titles, source) => chat(input, titles, undefined, source),
      ask,
      askVisit,
      locations,
      topicsAt(scope) {
        if (!active()) throw Error("Locked");
        return new Set(
          db
            .prepare(
              "SELECT topic FROM agent_location WHERE author=? AND scope=?",
            )
            .all(p.id, scope)
            .map((row) => row.topic),
        );
      },
      linkTopic(topic, scope) {
        if (!active() || !topic) throw Error("Locked");
        db.prepare("INSERT INTO agent_location VALUES(?,?,?)").run(
          p.id,
          topic,
          scope,
        );
      },
      confirm,
      expected: p.identity ?? undefined,
      original: !!p.original,
      shared: join(root, "Shared"),
    };
  }
  return { control, session, list, close: () => db.close() };
}
module.exports = { openPeople, requiresUnlock };
