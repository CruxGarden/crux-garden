const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { randomUUID } = require("node:crypto");
const { openPeople } = require("./people.cjs");
function fixture(t) {
  const root = fs.mkdtempSync(join(tmpdir(), "home-people-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  let now = 1;
  const open = () => openPeople(root, () => now);
  const p = open();
  t.after(() => p.close());
  const sign = (name, pin = "312843") =>
    p.control({
      op: "create",
      name,
      pin,
      authorizer: p.list().admins[0]?.id,
      pinForCurrent: "312843",
    });
  return { root, open, p, sign, advance: (ms) => (now += ms) };
}
test("first profile keeps the existing Home. Every unlock requires its own PIN", (t) => {
  const { root, p, sign, open } = fixture(t);
  fs.mkdirSync(join(root, "Home-v1"));
  fs.writeFileSync(join(root, "Home-v1", "untouched"), "hello");
  assert.deepEqual(p.list().people, []);
  const a = sign("Anna"),
    b = sign("Ben", "478312");
  assert.equal(a.directory, join(root, "Home-v1"));
  assert.notEqual(b.directory, a.directory);
  assert.equal(
    fs.readFileSync(join(root, "Home-v1", "untouched"), "utf8"),
    "hello",
  );
  const next = open();
  try {
    assert.equal(next.list().last, b.id);
    assert.deepEqual(next.list().people, [
      { id: a.id, name: "Anna" },
      { id: b.id, name: "Ben" },
    ]);
    assert.ok(next.control({ op: "unlock", id: b.id, pin: "312843" }).error);
    assert.ok(
      next.control({ op: "create", name: "Spoof", pin: "123456" }).error,
    );
    assert.equal(
      next.control({ op: "unlock", id: a.id, pin: "312843" }).id,
      a.id,
    );
    assert.equal(p.list().last, a.id);
  } finally {
    next.close();
  }
});
test("a missing profile directory cannot make a protected library look unclaimed", (t) => {
  const root = fs.mkdtempSync(join(tmpdir(), "home-profile-recovery-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = join(root, "Home-v1");
  fs.mkdirSync(home);
  fs.writeFileSync(join(home, "untouched"), "original");
  const index = openPeople(root);
  const owner = index.control({ op: "create", name: "Anna", pin: "312843" });
  index.close();
  const folder = join(root, "Profiles-v1");
  fs.renameSync(folder, folder + ".offline");
  assert.throws(() => openPeople(root), /Restore the profile index/);
  assert.equal(fs.existsSync(folder), false);
  const other = join(root, "unrelated");
  fs.mkdirSync(other);
  const replacement = openPeople(other);
  replacement.control({ op: "create", name: "Anna", pin: "999999" });
  replacement.close();
  fs.renameSync(join(other, "Profiles-v1"), folder);
  assert.throws(() => openPeople(root), /Restore the profile index/);
  fs.renameSync(folder, join(other, "Profiles-v1"));
  fs.renameSync(folder + ".offline", folder);
  const recovered = openPeople(root);
  assert.equal(recovered.list().last, owner.id);
  recovered.close();
  assert.equal(fs.readFileSync(join(home, "untouched"), "utf8"), "original");
});
test("PIN retries survive restart, names are unique, no path from the caller", (t) => {
  const { p, sign, advance, open } = fixture(t);
  assert.ok(sign("Anna", "123").error);
  const a = sign("Anna");
  assert.ok(sign("  ANNA ").error);
  const bad = { op: "unlock", id: a.id, pin: "000000" };
  for (let i = 0; i < 5; i++) assert.ok(p.control(bad).error);
  const next = open();
  try {
    const good = { ...bad, pin: "312843" };
    assert.ok(next.control(good).error);
    advance(60000);
    assert.equal(next.control(good).id, a.id);
    assert.ok(next.control({ ...good, id: "../Home-v1" }).error);
  } finally {
    next.close();
  }
});
test("owner session is tied to an unlocked profile and pinned library fingerprint", (t) => {
  const { p, sign } = fixture(t);
  const a = sign("Anna");
  assert.throws(() => p.session(a.directory, "wrong"));
  const active = p.session(a.directory, a.ticket);
  assert.deepEqual(active.me, { name: "Anna", id: a.id });
  active.confirm("a".repeat(64));
  assert.throws(() => active.confirm("b".repeat(64)));
  const b = sign("Ben");
  assert.throws(() => p.session(a.directory, a.ticket));
  assert.throws(() => p.session(a.directory, b.ticket));
  assert.ok(p.session(b.directory, b.ticket));
});
test("local audience, separate histories, group delivery, duplicate sends, no sender spoofing", (t) => {
  const { p, sign } = fixture(t);
  const [a, b, c, d] = ["A", "B", "C", "D"].map((n) => sign(n));
  function user(u) {
    const auth = p.control({ op: "unlock", id: u.id, pin: "312843" });
    return p.session(auth.directory, auth.ticket).chat;
  }
  const req = {
    op: "send",
    text: "private",
    to: b.id,
    requestId: randomUUID(),
  };
  const chat = user(a);
  assert.ok(chat({ ...req, from: c.id }).error);
  assert.ok(chat({ ...req, to: "foreign" }).error);
  assert.equal(chat(req).messages.length, 1);
  assert.equal(chat(req).messages.length, 1);
  assert.ok(chat({ ...req, text: "changed" }).error);
  assert.ok(chat({ ...req, to: "home" }).error);
  assert.equal(
    chat({ ...req, to: "home", requestId: randomUUID(), text: "all" }).messages
      .length,
    1,
  );
  assert.equal(
    chat({ ...req, to: [c.id, b.id], requestId: randomUUID(), text: "team" })
      .messages.length,
    1,
  );
  const read = (fn, to) => fn({ op: "read", to }).messages;
  const second = user(b);
  assert.ok(chat(req).error);
  assert.equal(second({ op: "list" }).threads.length, 3);
  assert.equal(
    second({ op: "list" }).threads.find((x) => x.to === a.id).unread,
    1,
  );
  assert.equal(read(second, a.id)[0].from, a.id);
  assert.equal(
    second({ op: "list" }).threads.find((x) => x.to === a.id).unread,
    0,
  );
  assert.equal(read(second, [c.id, a.id])[0].text, "team");
  const fourth = user(d);
  assert.deepEqual(
    fourth({ op: "list" }).threads.map((item) => item.name),
    ["Home"],
  );
  assert.equal(read(fourth, a.id).length, 0);
  assert.equal(read(fourth, [a.id, b.id, c.id]).length, 0);
  assert.equal(read(fourth, "home")[0].text, "all");
  assert.ok(fourth({ op: "read", to: [d.id, a.id] }).error);
});

test("locations partition the same recipients and never grant access to a private title", (t) => {
  const { p, sign } = fixture(t);
  const [a, b, c] = ["River", "Willow", "Oak"].map((n) => sign(n));
  function unlock(id) {
    const u = p.control({ op: "unlock", id, pin: "312843" });
    return p.session(u.directory, u.ticket);
  }
  const first = unlock(a.id);
  const scope = randomUUID();
  const other = randomUUID();
  const titles = new Map([
    [scope, "Private"],
    [other, "Private"],
  ]);
  const request = {
    op: "send",
    to: b.id,
    scope,
    text: "First",
    requestId: randomUUID(),
  };
  assert.ok(first.chat(request).error);
  const { room } = first.chat(request, titles);
  assert.ok(room);
  assert.equal(first.chat(request, titles).messages.length, 1);
  assert.ok(first.chat({ ...request, scope: other }, titles).error);
  assert.equal(
    first.chat({ op: "list", scope: other }, titles).threads.length,
    0,
  );
  assert.equal(first.chat({ op: "read", to: b.id }).messages.length, 0);
  titles.set(scope, "Renamed");
  assert.equal(
    first.chat({ op: "list" }, titles).threads[0].scopeTitle,
    "Renamed",
  );
  assert.deepEqual(first.locations(), [scope]);
  const second = unlock(b.id);
  const inbox = second.chat({ op: "list" }, titles);
  assert.equal(inbox.threads[0].room, room);
  assert.equal(inbox.threads[0].scopeTitle, undefined);
  assert.ok(!JSON.stringify(inbox).includes(scope));
  assert.equal(second.chat({ op: "list", scope }, titles).threads.length, 0);
  assert.ok(second.chat({ op: "read", to: a.id, scope, room }, titles).error);
  assert.equal(
    second.chat({
      op: "send",
      to: a.id,
      room,
      text: "Reply",
      requestId: randomUUID(),
    }).messages.length,
    2,
  );
  const third = unlock(c.id);
  assert.ok(third.chat({ op: "read", to: a.id, room }).error);
  assert.equal(third.chat({ op: "list" }).threads.length, 0);
  assert.equal(
    unlock(a.id).chat({ op: "read", to: b.id, scope }, titles).messages[1].text,
    "Reply",
  );
});

test("New makes independent threads with identical membership, with stable retries", (t) => {
  const { p, sign } = fixture(t);
  const other = sign("Willow");
  const a = sign("River");
  const person = p.session(a.directory, a.ticket);
  const scope = randomUUID(),
    titles = new Map([[scope, "Library"]]);
  for (const to of [other.id, "home"]) {
    for (const at of [{}, { scope }]) {
      const send = {
        op: "send",
        start: true,
        to,
        ...at,
        text: "First",
        requestId: randomUUID(),
      };
      const first = person.chat(send, titles);
      assert.ok(first.room);
      assert.equal(person.chat(send, titles).room, first.room);
      const second = person.chat(
        { ...send, text: "Next", requestId: randomUUID() },
        titles,
      );
      assert.ok(second.room);
      assert.notEqual(first.room, second.room);
      assert.equal(
        person.chat({ op: "read", room: first.room, to }).messages.length,
        1,
      );
      assert.equal(
        person.chat({ op: "read", room: second.room, to }).messages[0].text,
        "Next",
      );
      assert.ok(person.chat({ ...send, room: second.room }, titles).error);
    }
  }
  assert.equal(person.chat({ op: "list" }, titles).threads.length, 8);
  assert.equal(person.chat({ op: "list", scope }, titles).threads.length, 4);
  assert.equal(
    person.chat({ op: "list", scope }, titles).threads[0].subject,
    "Next",
  );
});
test("scoped Gyro only receives typed text and filters private history", async (t) => {
  const { p, sign } = fixture(t);
  const a = sign("River");
  const person = p.session(a.directory, a.ticket);
  const scope = randomUUID(),
    other = randomUUID(),
    topic = { id: randomUUID(), revision: "1" };
  const received = [];
  const { withLocations } = require("./gyro-companion.cjs");
  let active = true;
  const request = withLocations(
    async (body) => {
      received.push(body);
      return body.op === "list"
        ? { topics: [topic, { id: randomUUID() }] }
        : { topic };
    },
    {
      person,
      owner: {
        conversationTitles: (ids) => new Map(ids.map((id) => [id, "Private"])),
      },
      run: (fn) => fn(),
      chat: { companion: () => active },
    },
  );
  const call = (body) => request(body, null, () => true);
  const send = {
    op: "send",
    scope,
    text: "Question",
    topicId: "",
    revision: "",
    session: "a",
    share: false,
  };
  assert.equal((await call(send)).topic.id, topic.id);
  assert.ok(!("scope" in received[0]));
  assert.deepEqual((await call({ op: "list", scope })).topics, [topic]);
  assert.deepEqual((await call({ op: "list", scope: other })).topics, []);
  assert.ok(
    (await call({ ...send, scope: other, topicId: topic.id, revision: "1" }))
      .error,
  );
  active = false;
  assert.ok((await call(send)).error);
  assert.equal(received.length, 3);
});

test("two addressed models see only reviewed text, once each, and never save private history", async (t) => {
  const { p, sign } = fixture(t);
  const other = sign("Sam"),
    account = sign("River");
  const person = p.session(account.directory, account.ticket);
  const { chatSession } = require("./gyro-chat.cjs");
  let enabled = true;
  const requests = [];
  const engine = chatSession(
    {
      history: async () => ({ topics: [] }),
      save: () => assert.fail("private history"),
    },
    () => enabled,
    (fn) => fn(),
    {
      discoverModels: async () => ["small", "large"],
      streamChat: async ({ model, messages }) => {
        requests.push({ model, messages });
        return "Reply " + model;
      },
    },
  );
  t.after(() => engine.close());
  const provider = "ollama";
  await engine.handle({ op: "models", provider });
  await engine.handle({ op: "connect", provider, model: "small" });
  const agents = engine.agents();
  assert.equal(agents.length, 2);
  const to = other.id;
  const first = person.chat({
    op: "send",
    start: true,
    to,
    text: "First",
    requestId: randomUUID(),
  });
  const { room } = first;
  const send = (text) =>
    person.chat({ op: "send", to, room, text, requestId: randomUUID() });
  const privateLine = send("Unselected private message").messages[1];
  const last = send("Third").messages[2];
  const ask = {
    op: "ask",
    to,
    room,
    requestId: randomUUID(),
    agent: agents[0].id,
    confirm: true,
    messageIds: [last.id, first.messages[0].id],
  };
  const submit = (body) => person.ask(body, engine, () => true);
  assert.ok((await submit({ ...ask, confirm: false })).error);
  assert.ok((await submit({ ...ask, messageIds: [randomUUID()] })).error);
  assert.ok((await submit({ ...ask, agent: "stale" })).error);
  assert.ok((await submit({ ...ask, room: randomUUID() })).error);
  assert.equal(requests.length, 0);
  const reply = await submit(ask);
  assert.equal(
    reply.messages?.at(-1).text,
    "Reply small",
    JSON.stringify(reply),
  );
  assert.equal(reply.messages.at(-1).agent, true);
  assert.deepEqual(await submit(ask), reply);
  assert.ok((await submit({ ...ask, messageIds: [privateLine.id] })).error);
  const next = { ...ask, requestId: randomUUID(), agent: agents[1].id };
  const second = await submit(next);
  assert.equal(second.messages.at(-1).text, "Reply large");
  assert.equal(requests.length, 2);
  for (const { messages } of requests) {
    assert.deepEqual(
      messages.filter((m) => m.role !== "system"),
      [{ role: "user", content: "First\n\nThird" }],
    );
    assert.ok(!JSON.stringify(messages).includes(privateLine.text));
  }
  enabled = false;
  assert.deepEqual(engine.agents(), []);
  assert.ok((await submit({ ...ask, requestId: randomUUID() })).error);
  assert.equal(requests.length, 2);
  const signed = p.control({ op: "unlock", id: other.id, pin: "312843" });
  const reader = p.session(signed.directory, signed.ticket);
  assert.equal(
    reader.chat({ op: "read", room, to: account.id }).messages.at(-1).name,
    "ollama · large",
  );
});

test("a connected Visit only invokes an explicitly addressed agent for this excerpt", async (t) => {
  const { p, sign } = fixture(t);
  const launch = sign("River");
  const user = p.session(launch.directory, launch.ticket);
  const seen = [];
  const engine = {
    agents: () => [{ id: "one", name: "Test" }],
    address: async (id, text) => {
      seen.push({ id, text });
      return { answer: "Local review" };
    },
  };
  const input = {
    op: "askVisit",
    agent: "one",
    text: "Only this",
    confirm: true,
    requestId: randomUUID(),
  };
  const send = (body) => user.askVisit(body, engine, () => true);
  assert.ok((await send({ ...input, confirm: false })).error);
  assert.ok((await send({ ...input, history: [] })).error);
  assert.ok((await send({ ...input, agent: "unknown" })).error);
  assert.deepEqual(await send(input), { name: "Test", answer: "Local review" });
  assert.ok((await send(input)).error);
  assert.deepEqual(seen, [{ id: "one", text: "Only this" }]);
  assert.deepEqual(user.chat({ op: "list" }).threads, []);
});

test("Inbox can page back across many rooms without losing private scope or membership", (t) => {
  const { p, sign } = fixture(t);
  const a = sign("River");
  const b = sign("Willow");
  const stranger = sign("Brook");
  const logged = p.control({ op: "unlock", id: a.id, pin: "312843" });
  const user = p.session(logged.directory, logged.ticket);
  const here = randomUUID(),
    there = randomUUID();
  const titles = new Map([
    [here, "Now"],
    [there, "Earlier"],
  ]);
  for (let i = 0; i < 106; i++) {
    assert.ok(
      user.chat(
        {
          op: "send",
          to: b.id,
          text: "Thread " + i,
          start: true,
          scope: i === 0 ? there : here,
          requestId: randomUUID(),
        },
        titles,
      ).room,
    );
  }
  const first = user.chat({ op: "list" }, titles);
  assert.equal(first.more, true);
  assert.equal(first.threads.length, 100);
  assert.deepEqual(user.locations(1).sort(), [here, there].sort());
  const older = user.chat({ op: "list", page: 1 }, titles);
  assert.ok(!older.more);
  assert.equal(older.threads.length, 6);
  assert.equal(older.threads.at(-1).scopeTitle, "Earlier");
  assert.equal(
    user.chat({ op: "list", page: 1, scope: here }, titles).threads.length,
    5,
  );
  for (const page of [-1, 1.1, null, "1", Number.MAX_SAFE_INTEGER])
    assert.ok(user.chat({ op: "list", page }, titles).error);
  const outsider = p.control({ op: "unlock", id: stranger.id, pin: "312843" });
  assert.deepEqual(
    p.session(outsider.directory, outsider.ticket).chat({ op: "list", page: 1 })
      .threads,
    [],
  );
});

test("Private room clips stay with the audience, send once, and expose only a chosen caption to agents", async (t) => {
  const { p, sign } = fixture(t),
    b = sign("Maple"),
    c = sign("Ash"),
    a = sign("River");
  const auth = (id) => {
    const u = p.control({ op: "unlock", id, pin: "312843" });
    return p.session(u.directory, u.ticket);
  };
  const user = p.session(a.directory, a.ticket),
    size = 48 * 1024;
  const data = Buffer.alloc(size + 4, 75);
  data.write("ftyp", 4);
  const upload = randomUUID();
  const put = (offset) => ({
    op: "upload",
    upload,
    mime: "video/mp4",
    bytes: data.length,
    offset,
    data: data.subarray(offset, offset + size).toString("base64"),
  });
  const send = {
    op: "send",
    to: b.id,
    start: true,
    attachment: upload,
    requestId: randomUUID(),
    text: "",
  };
  assert.ok(user.chat(put(size)).error);
  assert.ok(user.chat({ ...put(0), path: "secret" }).error);
  assert.ok(user.chat({ ...put(0), mime: "image/png" }).error);
  assert.ok(user.chat({ ...put(0), bytes: 16 * 1024 * 1024 + 1 }).error);
  assert.ok(user.chat({ ...put(0), data: "AA==" }).error);
  assert.deepEqual(user.chat(put(0)), { offset: size });
  assert.deepEqual(user.chat(put(0)), { offset: size });
  assert.ok(user.chat(send).error);
  assert.deepEqual(user.chat(put(size)), { offset: data.length });
  const result = user.chat(send);
  const line = result.messages[0];
  assert.deepEqual(line.attachment, { mime: "video/mp4", bytes: data.length });
  assert.equal(line.text, "");
  assert.equal(user.chat({ op: "list" }).threads[0].subject, "Video");
  assert.deepEqual(user.chat(send), result);
  assert.ok(user.chat({ ...send, attachment: randomUUID() }).error);
  assert.ok(user.chat({ ...send, requestId: randomUUID(), to: c.id }).error);
  assert.ok(user.chat(put(0)).error);
  assert.ok(!JSON.stringify(result).includes(upload));
  const engine = {
    agents: () => [{ id: "test", name: "Test" }],
    address: async (id, text) => {
      assert.equal(text, "Chosen");
      return { answer: "OK" };
    },
  };
  const ask = {
    op: "ask",
    agent: "test",
    messageIds: [line.id],
    requestId: randomUUID(),
    confirm: true,
    to: b.id,
    room: result.room,
  };
  assert.ok((await user.ask(ask, engine, () => true)).error);
  const photo = randomUUID(),
    jpg = Buffer.from([255, 216, 255, 217]);
  assert.equal(
    user.chat({
      op: "upload",
      upload: photo,
      mime: "image/jpeg",
      bytes: 4,
      offset: 0,
      data: jpg.toString("base64"),
    }).offset,
    4,
  );
  const caption = user.chat({
    op: "send",
    attachment: photo,
    text: "Chosen",
    to: b.id,
    room: result.room,
    requestId: randomUUID(),
  });
  assert.equal(
    (
      await user.ask(
        { ...ask, messageIds: [caption.messages[1].id] },
        engine,
        () => true,
      )
    ).messages.at(-1).text,
    "OK",
  );
  const read = { op: "download", message: line.id, offset: 0 };
  assert.ok(user.chat({ ...read, offset: 1 }).error);
  assert.ok(user.chat({ ...read, to: "home" }).error);
  const outsider = auth(c.id);
  assert.ok(user.chat(read).error);
  assert.ok(outsider.chat(read).error);
  const recipient = auth(b.id);
  assert.equal(recipient.chat(read).data, put(0).data);
  assert.deepEqual(recipient.chat({ ...read, offset: size }), {
    offset: data.length,
    data: put(size).data,
  });
});
test("An unfinished photo cannot cross a profile, browser or replaced phone grant", (t) => {
  const { p, sign } = fixture(t),
    a = sign("River");
  const user = p.session(a.directory, a.ticket);
  let granted = true;
  const device = { id: Symbol(), valid: () => granted };
  const upload = randomUUID(),
    data = Buffer.from([255, 216, 255, 217]).toString("base64");
  const put = {
    op: "upload",
    mime: "image/jpeg",
    offset: 0,
    bytes: 4,
    upload,
    data,
  };
  assert.equal(user.chat(put, undefined, device).offset, 4);
  const send = {
    op: "send",
    attachment: upload,
    requestId: randomUUID(),
    text: "",
    to: "home",
  };
  assert.ok(user.chat(send).error);
  assert.ok(
    user.chat(send, undefined, { id: Symbol(), valid: () => true }).error,
  );
  granted = false;
  assert.ok(user.chat(send, undefined, device).error);
  assert.ok(
    user.chat(send, undefined, { id: device.id, valid: () => true }).error,
  );
  assert.deepEqual(user.chat({ op: "list" }).threads, []);
});

test("companion drops history if access or the selected model changes during a read", async () => {
  const { companion } = require("./gyro-companion.cjs");
  for (const op of ["list", "topic", "send"]) {
    for (const reason of ["off", "replaced", "revoked"]) {
      let status = { session: "first" };
      let valid = true;
      const change = () => {
        if (reason === "revoked") valid = false;
        else status = reason === "off" ? undefined : { session: "second" };
        return { text: "private" };
      };
      const request = companion({
        chat: {
          companion: () => status,
          handle: async () => ({ topic: change() }),
        },
        owner: { conversations: { titles: change, read: change } },
        run: (fn) => fn(),
      });
      const input = { op };
      if (op !== "list") Object.assign(input, { topicId: "a", revision: "1" });
      if (op === "send")
        Object.assign(input, { session: "first", text: "Hi", share: false });
      const result = await request(input, null, () => valid);
      assert.equal(result.unavailable, true, op + " " + reason);
      assert.ok(result.error);
      assert.doesNotMatch(JSON.stringify(result), /private/);
    }
  }
});

test("Only admins add profiles or change another role. Private names and Moods survive switches", (t) => {
  const { p, sign } = fixture(t);
  const admin = sign("Anna"),
    member = sign("Ben", "452381");
  const prefs = (u, values) =>
    p.control({ op: "preferences", ticket: u.ticket, ...values });
  assert.equal(admin.profile.role, "admin");
  assert.equal(member.profile.role, "member");
  assert.ok(prefs(admin, { homeName: "stale" }).error);
  assert.ok(
    p.control({
      op: "create",
      name: "Other",
      authorizer: member.id,
      pinForCurrent: "452381",
      pin: "123456",
      role: "admin",
    }).error,
  );
  const mine = p.session(member.directory, member.ticket);
  assert.ok(
    mine.settings({
      op: "manage",
      pin: "452381",
      target: admin.id,
      role: "member",
    }).error,
  );
  assert.equal(
    prefs(member, {
      homeName: "Will's House",
      role: "admin",
      mood: { light: "night" },
    }).profile.role,
    "member",
  );
  assert.equal(prefs(member, { desktopGuide: "find" }).profile.desktopGuide, "find");
  assert.equal(prefs(member, { webGuide: "talk" }).profile.webGuide, "talk");
  assert.deepEqual(prefs(member, { mood: { weather: "snow" } }).profile.mood, {
    light: "night",
    weather: "snow",
  });
  for (const change of [
    { homeName: "  " },
    { homeName: "\u202eSpoof" },
    { mood: { ai: true } },
    { mood: { light: "fake" } },
    { mood: { ambient: "true" } },
    { mood: { slowGyro: 1 } },
    { mood: { rareCalls: [] } },
    { mood: { pearl: "false" } },
    { mood: { air: -25 } },
    { mood: { rain: 125 } },
    { mood: { water: "25" } },
    { desktopGuide: "123456" },
    { desktopGuide: { pin: "123456" } },
    { webGuide: "network" },
    { webGuide: null },
  ])
    assert.ok(prefs(member, change).error);
  const mix = { light: "evening", slowGyro: true, pearl: true, rareCalls: true, ambient: false, air: 25, rain: 0, wildlife: 50, water: 100, leaves: 75 };
  assert.deepEqual(prefs(member, { mood: mix }).profile.mood, { ...mix, weather: "snow" });
  const a = p.control({ op: "unlock", id: admin.id, pin: "312843" });
  assert.equal(a.profile.desktopGuide, "welcome");
  assert.equal(a.profile.webGuide, undefined);
  assert.equal(a.profile.homeName, "Home");
  assert.deepEqual(a.profile.mood, {});
  assert.equal(
    prefs(a, { homeName: "The Family Stepp", mood: { theme: "copper" } })
      .profile.homeName,
    "The Family Stepp",
  );
  const manage = (target, role, pin = "312843") =>
    p.control({ op: "manage", ticket: a.ticket, pin, target, role });
  assert.ok(manage(member.id, "admin", "111111").error);
  assert.ok(manage(a.id, "child").error);
  assert.ok(manage(member.id, "unknown").error);
  assert.equal(manage(member.id, "child").profiles[1].role, "child");
  assert.ok(!JSON.stringify(manage()).includes("Will's House"));
  const b = p.control({ op: "unlock", id: member.id, pin: "452381" });
  assert.equal(b.profile.desktopGuide, "find");
  assert.equal(b.profile.webGuide, "talk");
  assert.equal(b.profile.homeName, "Will's House");
  assert.deepEqual(b.profile.mood, { ...mix, weather: "snow" });
  assert.equal(b.profile.ai, false);
  assert.equal(b.profile.external, false);
  assert.equal(b.profile.shared, false);
  assert.equal(b.profile.homeChat, false);
  assert.equal(mine.active(), false);
});

test("Home history, room titles and media respect child permission after revocation", (t) => {
  const { p, sign } = fixture(t);
  const a = sign("Admin"),
    b = sign("Kid");
  const unlock = (u) => {
    const x = p.control({ op: "unlock", id: u.id, pin: "312843" });
    return p.session(x.directory, x.ticket);
  };
  const parent = unlock(a);
  const upload = randomUUID();
  const data = Buffer.from([
    137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82,
  ]);
  const photo = parent.chat({
    op: "upload",
    upload,
    mime: "image/png",
    bytes: data.length,
    offset: 0,
    data: data.toString("base64"),
  });
  assert.ok(!photo.error, JSON.stringify(photo));
  const post = parent.chat(
    {
      op: "send",
      to: "home",
      text: "Private history",
      attachment: upload,
      requestId: randomUUID(),
      scope: "s",
    },
    new Map([["s", "Title"]]),
  );
  const message = post.messages[0].id;
  const change = (actor, enabled) =>
    actor.settings({
      op: "manage",
      pin: "312843",
      target: b.id,
      role: "child",
      homeChat: enabled,
    });
  assert.ok(change(parent, false).profiles);
  const child = unlock(b);
  assert.deepEqual(child.chat({ op: "list" }).threads, []);
  assert.ok(child.chat({ op: "read", room: post.room, to: "home" }).error);
  assert.ok(child.chat({ op: "download", message, offset: 0 }).error);
  assert.ok(
    child.chat({
      op: "send",
      to: "home",
      requestId: randomUUID(),
      text: "Hello",
    }).error,
  );
  assert.equal(
    child.chat({ op: "send", to: a.id, requestId: randomUUID(), text: "Hi" })
      .messages.length,
    1,
  );
  assert.ok(change(unlock(a), true).profiles);
  assert.equal(
    unlock(b).chat({ op: "download", message, offset: 0 }).data,
    data.toString("base64"),
  );
});
