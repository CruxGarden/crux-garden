const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { createAgenda } = require('./agenda.cjs');

const friday = new Date(2026, 0, 2, 9).getTime();
const minute = 60_000;
const reminder = {
  op: 'add',
  kind: 'reminder',
  title: 'Water the ferns',
  at: friday,
};
const list = { op: 'list' },
  tick = { op: 'tick' };

function dailyFrom(start) {
  return Array.from({ length: 32 }, (_, offset) => {
    const date = new Date(start);
    return date.setDate(date.getDate() + offset) / 1000;
  });
}

function fixture(afterRead, afterWrite) {
  const rows = new Map();
  let stamp = friday - minute,
    writes = 0,
    fail = false;
  const db = {
    async get(sql, [key]) {
      await new Promise((resolve) => setImmediate(resolve));
      afterRead?.();
      return rows.has(key) ? { value: rows.get(key) } : undefined;
    },
    async putSetting(key, value) {
      if (fail) throw Error('Disk full');
      writes++;
      rows.set(key, value);
      afterWrite?.();
    },
  };
  const owner = (profile = 'home') =>
    createAgenda({ db, profile, now: () => stamp });
  const open = (profile) => owner(profile).run;
  return {
    open,
    reopen: () => owner(),
    ...owner(),
    db,
    rows,
    writes: () => writes,
    at: (time) => (stamp = time),
    fail: (value) => (fail = value),
  };
}

test('Calendar migrates active items and receipts atomically, without replay after the last removal', async (t) => {
  const now = () => friday - minute;
  const reopen = storedAgenda(t);
  const { db, run, graph, parentId } = await reopen(now);
  const legacy = createAgenda({ db, profile: 'owner', now }).run;
  const key = 'home:agenda:1:owner';
  const setting = () => db.get('SELECT value FROM settings WHERE key=?', [key]);
  const draft = { ...reminder, kind: 'task', creationId: '1234-1' };
  const timer = { op: 'timer', seconds: 120, nonce: '1234-2' };
  const task = await legacy(draft);
  await legacy({ op: 'complete', id: task.savedId });
  await legacy({ ...reminder, kind: 'event' });
  await legacy(reminder);
  const before = await legacy(timer);
  const original = await setting();

  // Interrupt the *last* step of migration. Neither a partial graph nor a
  // retired setting can survive a failed transaction.
  await db.run(`CREATE TEMP TRIGGER fail_calendar BEFORE DELETE ON settings
    WHEN OLD.key='home:agenda:1:owner' BEGIN SELECT RAISE(ABORT,'Interrupted'); END`);
  await assert.rejects(run(list), /Interrupted/);
  assert.deepEqual(await setting(), original);
  assert.equal(await graph.read(parentId, 'agenda'), undefined);
  await db.run('DROP TRIGGER fail_calendar');
  assert.deepEqual(await run(list), before);
  assert.equal(await setting(), undefined);
  const stored = await graph.read(parentId, 'agenda');
  assert.deepEqual(stored.items.map(({ id }) => id), before.items.map(({ id }) => id));
  assert.equal(stored.state.items, undefined);
  assert.equal(stored.state.history[0].creation.id, draft.creationId);
  assert.deepEqual(await run(draft), before);
  assert.deepEqual(await run(timer), before);
  for (const { id } of before.items) await run({ op: 'cancel', id });
  const finished = await graph.read(parentId, 'agenda');
  assert.deepEqual(finished.items, []);
  assert.equal(finished.state.history.length, 4);
  await db.putSetting(key, original.value);
  const next = await reopen(now);
  assert.deepEqual((await next.run(list)).items, []);
  assert.deepEqual((await next.run(timer)).items, []);
});

test('Calendar rejects an invalid placement, another profile and a lost grant before importing', async () => {
  const { db, rows, run } = fixture();
  await run(reminder);
  const [legacy] = rows.values();
  const value = JSON.parse(legacy).items[0];
  const state = { profile: 'home', history: [] };
  let writes = 0, allowed = true;
  const open = (read) => createAgenda({
    db, profile: 'home', now: () => friday,
    graph: { read, replace() { writes++; } },
    parentId: require('node:crypto').randomUUID(),
  }).run;
  for (const snapshot of [
    null,
    { state, items: [{ id: 'other', value }] },
    { state: { ...state, profile: 'other' }, items: [] },
  ]) await assert.rejects(open(async () => snapshot)(tick), /could not be read/);
  const revoked = open(async () => { allowed = false; });
  await assert.rejects(revoked(tick, () => allowed), /access ended/);
  assert.equal(writes, 0);
  assert.equal([...rows.values()][0], legacy);
});

function storedAgenda(t) {
  const { LocalGraphRuntime } = require(
    resolve(process.env.FILES_API || '../api/build/local-runtime'),
  );
  const dir = fs.mkdtempSync(join(tmpdir(), 'agenda-'));
  let db;
  t.after(async () => {
    await db?.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return async (now) => {
    await db?.close();
    db = db
      ? await LocalGraphRuntime.open(join(dir, 'files.db'))
      : await LocalGraphRuntime.create(join(dir, 'files.db'));
    const home = (await db.enterLocalGarden()).id;
    const settings = Object.fromEntries((await db.listSettings()).map(({ key, value }) => [key, value]));
    const scope = {
      authorId: settings['cruxgarden:local:authorId'],
      homeId: settings['cruxgarden:local:homeId'],
    };
    const { ids } = await require('./home-graph.cjs').installHome(db, scope, home, settings);
    const graph = require('./agenda-content.cjs').agendaContent(db, scope);
    const raw = db.privateContent(scope);
    const parentId = ids.calendar;
    const owner = createAgenda({ db, profile: 'owner', now, graph, parentId });
    return { ...owner, db, graph, raw, parentId };
  };
}

test('Calendar activity adopts inline receipts, updating one record per occurrence even after removal', async t => {
  const reopen = storedAgenda(t);
  let stamp = friday - minute;
  const now = () => stamp;
  const { run, raw, db, parentId } = await reopen(now);
  const added = await run(reminder);
  const item = added.items[0];
  const saved = await raw.read(parentId, 'agenda');
  const receipt = { id: item.id, title: item.title, kind: item.kind, occurrence: friday, at: friday, state: 'due' };
  await raw.replace(parentId, 'agenda', saved.items, { ...saved.state, history: [receipt] });
  await db.run(`CREATE TEMP TRIGGER interrupt_activity BEFORE INSERT ON dimensions
    WHEN NEW.kind='schedule' BEGIN SELECT RAISE(ABORT,'Interrupted'); END`);
  await assert.rejects(run(list), /Interrupted/);
  assert.deepEqual((await raw.read(parentId, 'agenda')).state.history, [receipt]);
  assert.deepEqual((await raw.read(parentId, 'agenda-activity')).items, []);
  await db.run('DROP TRIGGER interrupt_activity');
  assert.deepEqual((await run(list)).history, [receipt]);
  assert.equal((await raw.read(parentId, 'agenda')).state.history, undefined);
  const rows = (store) => store.read(parentId, 'agenda-activity').then(r => r.items);
  const [first] = await rows(raw);
  assert.ok(first.id && first.id !== item.id);
  assert.equal(first.value.id, undefined);
  stamp = friday;
  await run(list);
  await run({ op:'dismiss', id:item.id });
  const next = await reopen(now);
  const last = (await next.run(list)).history[0];
  assert.equal(last.id, item.id);
  assert.equal(last.state, 'dismissed');
  assert.deepEqual((await rows(next.raw)).map(r => r.id), [first.id]);
  const edge = await next.db.get(`SELECT target_id FROM dimensions WHERE source_id=?
    AND type='graft' AND kind='schedule' AND deleted IS NULL`, [first.id]);
  assert.equal(edge.target_id, item.id);
});

test('real local API persists the schedule and a single due receipt across restarts', async (t) => {
  const reopen = storedAgenda(t);
  const open = async (time) => (await reopen(() => time)).run;
  const initial = await open(friday - minute);
  const {
    items: [item],
  } = await initial(reminder);
  assert.equal(item.due, false);
  const due = await (await open(friday))(tick);
  assert.equal(due.due[0].id, item.id);
  assert.equal(due.history.length, 1);
  const reopened = await open(friday + minute);
  assert.deepEqual(await reopened(list), due);
  const response = await reopened({ op: 'dismiss', id: item.id });
  assert.deepEqual(response.due, []);
  assert.equal(response.history.length, 1);
  assert.equal(response.history[0].state, 'dismissed');
  assert.deepEqual(await (await open(friday + 2 * minute))(tick), response);
});

test('polls avoid writes, concurrent actions serialize and data is isolated per Home', async () => {
  const { run, open, writes, at } = fixture();
  assert.deepEqual(await run(tick), { items: [], due: [], history: [] });
  assert.equal(writes(), 0);
  await Promise.all(
    ['task', 'reminder', 'event'].map((kind, index) =>
      run({ ...reminder, kind, at: friday + index * minute }),
    ),
  );
  const { items } = await run(list);
  assert.deepEqual(
    items.map((i) => i.kind),
    ['task', 'reminder', 'event'],
  );
  assert.equal(writes(), 3);
  at(friday + 3 * minute);
  const results = await Promise.all([run(tick), run(list), run(tick)]);
  for (const result of results) {
    assert.equal(result.history.length, 3);
    assert.equal(result.due.length, 3);
  }
  assert.equal(writes(), 4);
  const other = open('second');
  assert.deepEqual(await other(list), { items: [], due: [], history: [] });
  await assert.rejects(other({ op: 'cancel', id: items[0].id }), /changed/);
  assert.equal(writes(), 4);
  results[0].items[0].title = 'Not saved';
  at(friday - 10 * minute);
  assert.deepEqual(await run(list), results[1]);
  assert.equal(writes(), 4);
});

test('slow reads preserve timer and snooze start times and cover both clock edges', async () => {
  let finish = friday - 30000;
  const { run, at } = fixture(() => at(finish));
  const timer = await run({ op: 'timer', seconds: 60, nonce: '1234-1' });
  assert.equal(timer.items[0].at, friday);

  // The deadline had already passed before the clock moved back.
  at(friday);
  finish = friday - 1000;
  const { due: [{ id, occurrence, revision }] } = await run(list);
  at(friday + 100);
  finish = friday + 5000;
  const snoozed = await run({ op: 'snooze', id, occurrence, revision, seconds: 600 });
  const deadline = friday + 100 + 600000;
  assert.equal(snoozed.items[0].at, deadline);

  // A count read crossing the snooze must reflect its delivery immediately.
  at(deadline - 100);
  finish = deadline;
  assert.deepEqual(await run({ op: 'dueCount' }), { count: 1 });
  assert.deepEqual((await run(list)).history.map((row) => row.state), ['due']);
});

test('snooze survives restart, keeps the original occurrence and cannot advance the next one twice', async () => {
  const { run, open, at } = fixture();
  const {
    items: [{ id, occurrence }],
  } = await run({
    ...reminder,
    kind: 'task',
    repeat: 'daily',
    condition: 'weekdays',
  });
  const snooze = { op: 'snooze', id, occurrence, at: friday + 5 * minute };
  await assert.rejects(run(snooze), /due item/);
  at(friday);
  await run(tick);
  await assert.rejects(run({ ...snooze, at: friday }), /future time/);
  const waiting = await run(snooze);
  assert.equal(waiting.due.length, 0);
  assert.equal(waiting.history[0].state, 'snoozed');
  assert.equal(waiting.items[0].at, snooze.at);
  const resume = open();
  at(friday + 4 * minute);
  assert.deepEqual(await resume(list), waiting);
  at(snooze.at);
  const {
    due: [item],
    history,
  } = await resume(tick);
  assert.equal(item.occurrence, friday);
  assert.equal(history.length, 1);
  assert.equal(history[0].state, 'due');
  const complete = { op: 'complete', id, occurrence };
  const next = await resume(complete);
  assert.equal(next.history[0].state, 'completed');
  assert.equal(next.items[0].at, new Date(2026, 0, 5, 9).getTime());
  await assert.rejects(resume(complete), /changed/);
  assert.deepEqual(await resume(tick), next);
  const cancelled = await resume({ op: 'cancel', id });
  assert.equal(cancelled.items.length, 0);
  assert.deepEqual(
    cancelled.history.map((row) => row.state),
    ['cancelled', 'completed'],
  );
});

test('catch up only the latest eligible day, skip late occurrences, keep already delivered items', async () => {
  const { run, at } = fixture();
  const missed = { ...reminder, repeat: 'daily', condition: 'weekends' };
  const {
    items: [weekend],
  } = await run(missed);
  assert.equal(weekend.at, new Date(2026, 0, 3, 9).getTime());
  await run({ ...reminder, kind: 'event', repeat: 'weekly', missed: 'skip' });
  await run({ ...reminder, kind: 'task', missed: 'skip' });
  at(new Date(2036, 0, 9, 12).getTime());
  const batch = await run(tick);
  assert.equal(batch.due.length, 1);
  assert.equal(batch.due[0].at, new Date(2036, 0, 6, 9).getTime());
  assert.equal(batch.items[1].at, new Date(2036, 0, 11, 9).getTime());
  assert.equal(batch.history.filter((r) => r.state === 'skipped').length, 2);
  at(new Date(2036, 0, 11, 9, 1).getTime());
  const again = await run(tick);
  assert.equal(again.due.length, 2);
  assert.equal(again.due[0].at, batch.due[0].at);
  assert.equal(again.history.length, 4);
});

test('a stale Friday snooze cannot skip a fresh Monday reminder after sleep', async () => {
  const monday = new Date(2026, 0, 5, 9).getTime();
  const tuesday = new Date(2026, 0, 6, 9).getTime();
  for (const delay of [5000, minute, minute + 1]) {
    const { run, at, quitDeadlines } = fixture();
    at(friday);
    const {
      due: [item],
    } = await run({
      ...reminder,
      repeat: 'daily',
      condition: 'weekdays',
      missed: 'skip',
    });
    await run({ op: 'snooze', id: item.id, at: friday + 10 * minute });
    at(monday + delay);
    // Only the five-second case crosses shutdown inside the alert window.
    if (delay === 5000)
      assert.deepEqual(await quitDeadlines(monday - 1), [monday / 1000]);
    const state = await run(tick);
    assert.equal(state.items[0].at, delay <= minute ? monday : tuesday);
    assert.equal(state.due.length, delay <= minute ? 1 : 0);
    assert.equal(
      state.history.find((row) => row.occurrence === friday).state,
      'skipped',
    );
    assert.deepEqual(await run(tick), state);
    if (state.due.length) {
      const next = await run({ op: 'dismiss', id: item.id, occurrence: monday });
      assert.equal(next.items[0].at, tuesday);
    }
  }
});

test('Show latest hands off a newer weekday reminder after an unattended snooze', async () => {
  const monday = new Date(2026, 0, 5, 9).getTime();
  const { run, at, quitDeadlines, reopen } = fixture();
  at(friday);
  const { due: [{ id, occurrence, revision }] } = await run({
    ...reminder, repeat: 'daily', condition: 'weekdays', missed: 'latest',
  });
  await run({ op: 'snooze', id, occurrence, revision, seconds: 600 });
  // No polls until the owner drains during shutdown on Monday.
  at(monday + 5000);
  assert.deepEqual(await quitDeadlines(monday - 1), [monday / 1000]);
  const next = reopen();
  const state = await next.run(tick);
  assert.deepEqual(state.due.map((item) => item.occurrence), [monday]);
  assert.deepEqual(state.history.map(({ occurrence, state }) => [occurrence, state]), [
    [monday, 'due'], [friday, 'skipped'],
  ]);
  assert.deepEqual(await next.run({ op: 'chime', deadlines: [{ id, at: monday }] }), { play: false });
});

test('a delivered snooze cannot rearm a crossed repeat after the clock moves back', async () => {
  const saturday = new Date(2026, 0, 3, 9).getTime();
  const sunday = new Date(2026, 0, 4, 9).getTime();
  const { run, at, reopen } = fixture();
  await run({ ...reminder, repeat: 'daily' });
  at(friday);
  const { due: [{ id, occurrence, revision }] } = await run(tick);
  // Friday's reminder is still waiting on Saturday morning. Its ten-minute
  // snooze lands exactly on the regular 9 o'clock repeat.
  at(saturday - 10 * minute);
  await run({ op: 'snooze', id, occurrence, revision, seconds: 600 });
  at(saturday);
  const { due: [delivered] } = await run(tick);
  assert.equal(delivered.occurrence, friday);
  assert.equal(delivered.at, saturday);
  const { play } = await run({ op: 'chime', deadlines: [{ id, at: saturday }] });
  assert.equal(play, true);

  at(saturday - minute);
  await run({ op: 'dismiss', id, occurrence, revision: delivered.revision });
  // A restart loses the running owner's playback claims. The persisted
  // schedule itself must point past the snooze, including on a clean quit.
  const next = reopen();
  assert.deepEqual(await next.quitDeadlines(saturday - minute), dailyFrom(sunday));
  at(saturday);
  assert.equal((await next.run(tick)).due.length, 0);
  at(sunday);
  assert.equal((await next.run(tick)).due[0].occurrence, sunday);
});

for (const late of [false, true]) {
  test(`a second snooze cannot reissue a delivered repeat after ${late ? 'a late wake' : 'restart'}`, async () => {
    const saturday = new Date(2026, 0, 3, 9).getTime();
    const sunday = new Date(2026, 0, 4, 9).getTime();
    const { run, at, reopen } = fixture();
    at(friday);
    const { due: [first] } = await run({ ...reminder, repeat: 'daily' });
    const { id, occurrence } = first;
    const snooze = ({ revision }) =>
      run({ op: 'snooze', id, occurrence, revision, seconds: 600 });
    at(saturday - 10 * minute);
    await snooze(first);
    at(saturday);
    const { due: [delivered] } = await run(tick);
    const chime = { op: 'chime', deadlines: [{ id, at: saturday }] };
    assert.deepEqual(await run(chime), { play: true });

    // A clock correction moves the second ten-minute snooze before the
    // repeat that already played. Restart before this snooze expires.
    at(saturday - 30 * minute);
    await snooze(delivered);
    const next = reopen();
    const { items: [pending] } = await next.run(list);
    assert.equal(pending.at, saturday - 20 * minute);
    assert.equal(Object.hasOwn(pending, 'deliveredThrough'), false);
    at(late ? saturday : pending.at);
    const { due: [again] } = await next.run(tick);
    assert.equal(again.at, pending.at);
    assert.equal(again.occurrence, friday);
    await next.run({ op: 'dismiss', id, occurrence, revision: again.revision });
    assert.deepEqual(await next.quitDeadlines(pending.at), dailyFrom(sunday));
    at(saturday);
    assert.deepEqual((await next.run(tick)).due, []);
    assert.deepEqual(await next.run(chime), { play: false });
  });
}

test('completing a snoozed task early keeps a repeat that has not arrived', async () => {
  const saturday = new Date(2026, 0, 3, 9).getTime();
  const { run, at } = fixture();
  at(friday);
  const { due: [{ id }] } = await run({ ...reminder, kind: 'task', repeat: 'daily' });
  await run({ op: 'snooze', id, at: saturday });
  const { items: [next] } = await run({ op: 'complete', id });
  assert.equal(next.occurrence, saturday);
});

test('local recurrences recover the intended wall clock after daylight saving transitions', async (t) => {
  const zone = process.env.TZ;
  t.after(() => {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  });
  process.env.TZ = 'America/New_York';
  const { at, run } = fixture();
  at(new Date(2026, 2, 7, 2, 30).getTime());
  const {
    due: [{ id }],
  } = await run({
    ...reminder,
    at: new Date(2026, 2, 7, 2, 30).getTime(),
    repeat: 'daily',
  });
  const gap = await run({ op: 'dismiss', id });
  assert.equal(gap.items[0].at, new Date(2026, 2, 8, 3, 30).getTime());
  at(gap.items[0].at);
  const next = await run({ op: 'dismiss', id });
  assert.equal(next.items[0].at, new Date(2026, 2, 9, 2, 30).getTime());
});

test('declines unsupported actions, invalid times and unusable conditions without changing state', async () => {
  const { run, writes } = fixture();
  for (const extra of [
    { op: 'open' },
    { op: 'constructor' },
    { op: '__proto__' },
    { script: 'run' },
    { url: 'https://example.com' },
    { at: -1 },
    { at: 'today' },
    { at: 1.5 },
    { at: NaN },
    { title: '  ' },
    { title: 'a'.repeat(161) },
    { title: 'x\ny' },
    { kind: 'command' },
    { condition: 'rain' },
    { missed: 'all' },
    { repeat: 'hourly' },
    { condition: 'weekends' },
    { repeat: 'weekly', condition: 'weekends' },
  ])
    await assert.rejects(
      run({ ...reminder, ...extra }),
      (e) => e.safeMessage === e.message,
    );
  assert.equal(writes(), 0);
});

test('a failed write never acknowledges a reminder and corrupt settings are not replaced', async () => {
  const { run, at, fail, rows, writes } = fixture();
  const {
    items: [{ id }],
  } = await run(reminder);
  at(friday);
  fail(true);
  await assert.rejects(run({ op: 'complete', id }), /Disk full/);
  fail(false);
  const live = await run(list);
  assert.equal(live.due[0].id, id);
  assert.equal(live.history[0].state, 'due');
  const [key] = rows.keys();
  const saved = JSON.parse(rows.get(key));
  for (const earlierSnoozes of [null, [-1], Array(201).fill(friday)]) {
    rows.set(key, JSON.stringify({ ...saved, earlierSnoozes }));
    await assert.rejects(run(reminder), /could not be read/);
  }
  rows.set(key, JSON.stringify({ profile: 'other', items: [], history: [] }));
  await assert.rejects(run(reminder), /could not be read/);
  assert.equal(writes(), 2);
});

test('bounded history does not remove older pending reminders', async () => {
  const { run, at } = fixture();
  at(friday);
  for (let i = 0; i < 256; i++) await run(reminder);
  await assert.rejects(run(reminder), /Finish or cancel/);
  const state = await run(tick);
  assert.equal(state.history.length, 200);
  assert.equal(state.due.length, 256);
  const first = state.items[0].id;
  const updated = await run({ op: 'dismiss', id: first });
  assert.equal(updated.history[0].id, first);
  assert.equal(updated.history.length, 200);
  assert.equal(updated.items.length, 255);
});

test('an uncertain save can be retried across edits, delivery and restart without making another schedule', async () => {
  const { run, open, writes, at, fail } = fixture();
  const draft = { ...reminder, creationId: '1234567890123-42' };
  fail(true);
  await assert.rejects(run(draft), /Disk full/);
  fail(false);
  const [saved, retry] = await Promise.all([run(draft), run(draft)]);
  assert.deepEqual(saved, retry);
  assert.equal(writes(), 1);
  const [original] = saved.items;
  assert.equal(saved.savedId, original.id);
  const ref = ({ id, occurrence, revision }) => ({ id, occurrence, revision });
  const renamed = await run({ op: 'edit', ...ref(original), title: 'Water roses' });
  assert.deepEqual(await open()(draft), { ...renamed, savedId: original.id });
  await assert.rejects(run({ ...draft, title: 'Another reminder' }), /already saved/);
  at(friday);
  const due = await open()(draft);
  assert.equal(due.due.length, 1);
  assert.equal(due.due[0].title, 'Water roses');
  const done = await run({ op: 'dismiss', ...ref(due.due[0]) });
  assert.deepEqual(await open()(draft), done);
  assert.equal(done.items.length, 0);
  assert.equal(done.history.length, 1);
  for (const response of [saved, due, done])
    assert.doesNotMatch(JSON.stringify(response), /creationId|1234567890123-42|fingerprint/);
  // Same content, deliberately submitted as a separate draft or in another profile.
  assert.equal((await run({ ...draft, creationId: '1234567890123-43' })).items.length, 1);
  assert.equal((await open('other')(draft)).items.length, 1);
});

test('a reused timer confirmation cannot silently accept a different duration', async () => {
  const { run, open, at, writes, quitDeadlines } = fixture();
  const original = { op: 'timer', seconds: 60, nonce: '1234567890123-45' };
  const conflict = { ...original, seconds: 3600 };
  let wakes = 0;
  const submit = (command) => run(command, undefined, () => wakes++);
  const saved = submit(original);
  await assert.rejects(submit(conflict), /different duration/);
  const pending = await saved;
  assert.equal(writes(), 1);
  assert.equal(wakes, 1);
  assert.deepEqual(await open()(original), pending);
  assert.deepEqual(await quitDeadlines(friday - minute), [friday / 1000]);

  // A reschedule removes timerSeconds from the reminder. The original
  // confirmation must remain unambiguous even after dismissal and restart.
  const [timer] = pending.items;
  const moved = await run({
    op: 'edit', id: timer.id, occurrence: timer.occurrence,
    revision: timer.revision, at: friday + minute,
  });
  assert.equal(moved.items[0].timerSeconds, undefined);
  await assert.rejects(open()(conflict), /different duration/);
  assert.deepEqual(await open()(original), moved);
  at(friday + minute);
  const { due: [delivery] } = await run(tick);
  const done = await run({
    op: 'dismiss', id: delivery.id, occurrence: delivery.occurrence,
    revision: delivery.revision,
  });
  await assert.rejects(open()(conflict), /different duration/);
  assert.deepEqual(await open()(original), done);
  assert.deepEqual(await quitDeadlines(friday + minute), []);
  assert.equal(done.items.length, 0);
  for (const response of [pending, moved, delivery, done])
    assert.doesNotMatch(JSON.stringify(response), /confirmedSeconds|1234567890123-45/);
  await assert.rejects(open()(conflict, () => false), /access ended/);
  assert.equal((await open('other')(conflict)).items[0].timerSeconds, 3600);
});

test('cancelling a timer keeps its original confirmation private across restart', async () => {
  const { run, open } = fixture();
  const command = { op: 'timer', seconds: 90, nonce: '1324-8' };
  const { items: [timer] } = await run(command);
  const cancelled = await run({ op: 'cancel', id: timer.id });
  assert.doesNotMatch(JSON.stringify(cancelled), /confirmedSeconds|1324-8/);
  const reopened = open();
  await assert.rejects(reopened({ ...command, seconds: 91 }), /different duration/);
  assert.deepEqual(await reopened(command), cancelled);
});

test('creation receipts are private, bounded, and checked only with Calendar access', async () => {
  const { run, writes } = fixture();
  for (const creationId of [null, '', 1, {}, 'bad', '1-12345678901'])
    await assert.rejects(run({ ...reminder, creationId }), /Invalid schedule/);
  assert.equal(writes(), 0);
  for (const [i, kind] of ['event', 'task', 'reminder'].entries()) {
    const draft = { ...reminder, kind, creationId: '1234-' + i };
    const expected = await run(draft);
    await assert.rejects(run(draft, () => false), /access ended/);
    assert.deepEqual(await run({ ...draft, repeat: 'none' }), expected);
    await assert.rejects(run({ ...draft, at: friday + minute }), /already saved/);
  }
  assert.equal(writes(), 3);
});

test('quit follows a snooze across a repeat, then returns to the original local hour', async () => {
  const { run, at, quitDeadlines } = fixture();
  const start = new Date(2026, 2, 6, 9).getTime();
  at(start);
  const { due: [item] } = await run({ ...reminder, at: start, repeat: 'daily' });
  const late = new Date(2026, 2, 7, 10).getTime();
  await run({ op: 'snooze', id: item.id, at: late });
  const expected = dailyFrom(new Date(2026, 2, 8, 9).getTime());
  expected.pop();
  assert.deepEqual(await quitDeadlines(start), [late / 1000, ...expected]);
  at(late);
  await run(tick);
  assert.deepEqual(await quitDeadlines(late), []);
});

test('reopening on a later scheduled alert cannot ring a second time', async () => {
  const { run, reopen, at, quitDeadlines } = fixture();
  await run({ ...reminder, repeat: 'weekly' });
  const plan = await quitDeadlines(friday - minute);
  const next = reopen();
  const second = new Date(2026, 0, 9, 9).getTime();
  assert.equal(plan[1], second / 1000);
  at(second);
  const { due: [{ id }] } = await next.run(list);
  const claim = { op: 'chime', deadlines: [{ id, at: second }] };
  assert.deepEqual(await next.run(claim), { play: false });
});

test('quit deadlines respect final cancellations, time bounds and the 32 slot limit', async () => {
  const { run, at, quitDeadlines } = fixture();
  const second = friday / 1000;
  const {
    items: [cancelled],
  } = await run(reminder);
  await run({ ...reminder, at: friday + 10 });
  await run({ ...reminder, at: friday + 400 });
  for (let i = 35; i >= 1; i--) {
    await run({ ...reminder, at: friday + i * 1000 + 400 });
  }
  at(friday + 950);
  const cancel = run({ op: 'cancel', id: cancelled.id });
  const times = await quitDeadlines(friday - 500);
  await cancel;
  assert.deepEqual(
    times,
    Array.from({ length: 32 }, (_, i) => second + i + 1),
  );
  // A bad, stale or future shutdown bound may not recover old alerts.
  for (const bound of [
    undefined,
    null,
    false,
    'yesterday',
    friday - 15000,
    friday + 1000,
  ]) {
    const future = await quitDeadlines(bound);
    assert.deepEqual(
      future,
      Array.from({ length: 32 }, (_, i) => second + i + 2),
    );
  }
  await assert.rejects(run({ op: 'quitDeadlines' }), /Invalid schedule/);
});

test('a slow final read or save preserves only fresh deadlines crossed during shutdown', async () => {
  for (const phase of ['read', 'save']) {
    let draining = false;
    const pause = () => {
      if (draining) at(friday + 2000);
    };
    const { run, at, quitDeadlines } = fixture(
      phase === 'read' ? pause : undefined,
      phase === 'save' ? pause : undefined,
    );
    const requested = friday - 14000;
    await run({ ...reminder, at: requested });
    await run({ ...reminder, at: requested + 500 });
    await run(reminder);
    await run({ ...reminder, at: friday + 5000 });
    // The shutdown request is still valid when received. The last DB
    // operation pushes it past 15s while crossing a new deadline.
    at(friday - 1000);
    draining = true;
    assert.deepEqual(
      await quitDeadlines(requested),
      [friday / 1000, friday / 1000 + 5],
      phase,
    );
  }
});

test('a future shutdown bound cannot become valid during the final read', async () => {
  let draining = false;
  const { run, at, quitDeadlines } = fixture(() => {
    if (draining) at(friday + 1000);
  });
  await run(reminder);
  await run({ ...reminder, at: friday + 5000 });
  at(friday - 1000);
  draining = true;
  assert.deepEqual(await quitDeadlines(friday - 500), [friday / 1000 + 5]);
});

test('a late save cannot repeat a chime after the original reminder is dismissed', async () => {
  const { run, at, quitDeadlines } = fixture();
  const claim = ({ id, at }) => run({ op: 'chime', deadlines: [{ id, at }] });
  await run(reminder);
  at(friday);
  const { due: [first] } = await run(tick);
  assert.deepEqual(await claim(first), { play: true });
  await run({ op: 'dismiss', id: first.id });
  at(friday + 1);
  const { due: [late] } = await run({ ...reminder, title: 'Saved later' });
  assert.deepEqual(await claim(late), { play: false });
  const { due: [, next] } = await run({ ...reminder, at: friday + 1 });
  assert.deepEqual(await quitDeadlines(friday - 1), [friday / 1000 + 1]);
  assert.deepEqual(await claim(next), { play: true });
  assert.deepEqual(await quitDeadlines(friday - 1), []);
});

test('after wake, a claim excludes instants already granted to another client', async () => {
  const { run, at } = fixture();
  for (const offset of [0, 1, 1, 2]) await run({ ...reminder, at: friday + offset });
  at(friday + 2);
  const { due } = await run(tick);
  const deadlines = due.map(({ id, at }) => ({ id, at }));
  const claim = (rows) => run({ op: 'chime', deadlines: rows });
  assert.deepEqual(await claim([deadlines[0]]), { play: true });
  assert.deepEqual(await claim(deadlines), {
    play: true,
    approvedAt: [friday + 1, friday + 2],
  });
  assert.deepEqual(await claim(deadlines), { play: false });
});

test('a due reminder keeps its chime claim when the clock moves back', async () => {
  const { run, at, quitDeadlines } = fixture();
  await run(reminder);
  at(friday);
  const { due: [{ id }] } = await run(tick);
  const claim = { op: 'chime', deadlines: [{ id, at: friday }] };
  assert.deepEqual(await run(claim), { play: true });
  // Trigger cleanup outside the playback window before revisiting it.
  at(friday + minute);
  assert.deepEqual(await run(claim), { play: false });
  at(friday + 500);
  assert.deepEqual(await run(claim), { play: false });
  assert.deepEqual(await quitDeadlines(friday - 1), []);
});

test('an expired alert cannot become fresh again when the clock is corrected', async () => {
  // A muted window or a paired phone may be the first to see the stale
  // reminder. Neither needs to request playback.
  for (const op of ['tick', 'dueCount', 'chime']) {
    let correct = false;
    const { run, at, quitDeadlines } = fixture(() => {
      if (correct) at(friday + 500);
    });
    const { items: [item] } = await run(reminder);
    const claim = { op: 'chime', deadlines: [{ id: item.id, at: friday }] };
    at(friday);
    await run(tick);
    at(friday + 15001);
    correct = true;
    const response = await run(op === 'chime' ? claim : { op });
    correct = false;
    if (op === 'chime') assert.deepEqual(response, { play: false });
    // A quit requested before delivery cannot hand a stale alert to the OS.
    assert.deepEqual(await quitDeadlines(friday - 1), [], op);
    assert.deepEqual(await run(claim), { play: false }, op);
    const { due: [due] } = await run(list);
    assert.equal(due.id, item.id);
    // A real snooze of the same reminder is a fresh delivery.
    await run({
      op: 'snooze', id: due.id, occurrence: due.occurrence,
      revision: due.revision, seconds: 1,
    });
    at(friday + 1500);
    await run(tick);
    const fresh = { op: 'chime', deadlines: [{ id: item.id, at: friday + 1500 }] };
    assert.deepEqual(await run(fresh), { play: true }, op);
    assert.deepEqual(await run(fresh), { play: false }, op);
  }
});

for (const [interruption, message] of [
  ['read failure', 'Read interrupted'],
  ['write failure', 'Disk full'],
  ['revocation', 'Calendar access ended.'],
]) {
  test(`an interrupted poll cannot revive stale reminders after ${interruption}`, async () => {
    let pause = false;
    let allowed = true;
    const { run, at, fail, quitDeadlines } = fixture(() => {
      if (!pause) return;
      // A phone or the background poller wakes after the first window.
      at(friday + 15001);
      if (interruption === 'read failure') throw Error('Read interrupted');
      if (interruption === 'revocation') allowed = false;
    });
    await run(reminder);
    await run({ ...reminder, at: friday + 1 });
    at(friday - 3000);
    pause = true;
    fail(interruption === 'write failure');
    await assert.rejects(run(tick, () => allowed), { message });
    pause = false;
    fail(false);
    // The owner's next command sees the corrected clock. Preserve the
    // exact 15-second boundary and a new timer started after correction.
    at(friday - 3000);
    await run({ op: 'timer', seconds: 1, nonce: '1234-1' });
    assert.deepEqual(await quitDeadlines(friday - 3000), [
      friday / 1000 - 2,
      friday / 1000 + 1,
    ]);
    at(friday + 1);
    const { due: [timer, old, fresh] } = await run(tick);
    const claim = ({ id, at }) => run({ op: 'chime', deadlines: [{ id, at }] });
    assert.deepEqual(await claim(old), { play: false });
    assert.deepEqual(await claim(timer), { play: true });
    assert.deepEqual(await claim(fresh), { play: true });
    assert.deepEqual(await claim(fresh), { play: false });
  });
}

for (const closing of [true, false]) {
  test(`a failed wake poll cannot hand a stale weekday repeat to ${closing ? 'the OS' : 'another client'}`, async () => {
    const monday = new Date(2026, 0, 5, 9).getTime();
    const { run, at, fail, quitDeadlines, writes } = fixture();
    for (const offset of [0, 1]) {
      await run({
        ...reminder,
        at: friday + offset,
        repeat: 'daily',
        condition: 'weekdays',
        missed: offset ? 'skip' : 'latest',
      });
    }
    const { items } = await run(list);
    // Home slept since Friday. A paired phone is first to see Monday's
    // deadlines, but the write of the due receipts fails.
    at(monday + 15001);
    fail(true);
    await assert.rejects(run({ op: 'dueCount' }), /Disk full/);
    fail(false);

    // The clock corrects before the retry. Only the second reminder was
    // still within 15 seconds at the failed read.
    at(monday + 1000);
    if (closing) {
      assert.deepEqual(await quitDeadlines(monday - 1), [monday / 1000 + 1]);
      return;
    }

    // A stale browser request arrives first. It must neither advance
    // the schedule nor lose the previous clock before the next poll.
    const claim = (rows) => run({
      op: 'chime', deadlines: rows.map(({ id, at }) => ({ id, at })),
    });
    assert.deepEqual(await claim(items), { play: false });
    assert.equal(writes(), 2);
    const { due, history } = await run(list);
    assert.deepEqual(due.map((s) => s.at), [monday, monday + 1]);
    assert.equal(history.length, 2);
    assert.deepEqual(await claim(due), { play: true, approvedAt: [monday + 1] });
    assert.deepEqual(await claim(due), { play: false });
  });
}

test('a weekend pause during a successful save cannot revive expired weekday repeats', async () => {
  // This weekend also crosses the spring clock change in North America.
  const start = new Date(2026, 2, 6, 9).getTime();
  const monday = new Date(2026, 2, 9, 9).getTime();
  let pause = false;
  const { run, at, quitDeadlines } = fixture(undefined, () => {
    if (pause) at(monday + 15001);
  });
  at(start - minute);
  await run({ ...reminder, kind: 'task', at: start - 500 });
  for (const offset of [0, 1])
    await run({
      ...reminder,
      repeat: 'daily',
      missed: 'skip',
      condition: 'weekdays',
      at: start + offset,
    });
  at(start - 500);
  pause = true;
  await run(tick);
  pause = false;
  // The clock corrects just before Monday's reminders. An intervening
  // background count still sees Friday as the latest eligible day.
  at(monday - 1000);
  assert.deepEqual(await run({ op: 'dueCount' }), { count: 1 });
  at(monday + 1);
  assert.deepEqual(await quitDeadlines(monday - 1), [monday / 1000 + 1]);
  const { due } = await run(tick);
  const deadlines = due
    .filter((s) => s.kind === 'reminder')
    .map(({ id, at }) => ({ id, at }));
  assert.deepEqual(deadlines.map((d) => d.at), [monday, monday + 1]);
  assert.deepEqual(await run({ op: 'chime', deadlines }), {
    play: true,
    approvedAt: [monday + 1],
  });
  assert.deepEqual(await run({ op: 'chime', deadlines }), { play: false });

  // A further correction puts the new snooze inside the previously
  // expired interval. It is an independent delivery.
  const id = deadlines[0].id;
  at(monday - 2000);
  await run({ op: 'snooze', id, at: monday - 500 });
  at(monday - 500);
  await run(tick);
  const claim = { op: 'chime', deadlines: [{ id, at: monday - 500 }] };
  assert.deepEqual(await run(claim), { play: true });
  assert.deepEqual(await run(claim), { play: false });
});

test('reminders can expire while an earlier due receipt is being saved', async () => {
  let pause = false;
  const { run, at, quitDeadlines } = fixture(undefined, () => {
    if (pause) at(friday + 15001);
  });
  await run({ ...reminder, kind: 'task', at: friday - 500 });
  await run(reminder);
  await run({ ...reminder, at: friday + 1 });
  at(friday - 500);
  pause = true;
  const snapshot = await run(tick);
  pause = false;
  assert.equal(snapshot.due.length, 1);

  // The clock corrects before the next poll. Only the second reminder
  // stayed inside the inclusive 15-second window throughout the pause.
  at(friday - 100);
  assert.deepEqual(await quitDeadlines(friday - 100), [friday / 1000 + 1]);
  at(friday + 1);
  const { due: [, old, fresh] } = await run(tick);
  const claim = ({ id, at }) => run({ op: 'chime', deadlines: [{ id, at }] });
  assert.deepEqual(await claim(old), { play: false });
  assert.deepEqual(await claim(fresh), { play: true });
  assert.deepEqual(await claim(fresh), { play: false });
});

test('quit omits a pending save for an instant already played before a clock rollback', async () => {
  const { run, at, quitDeadlines } = fixture();
  await run(reminder);
  at(friday);
  const { due: [{ id }] } = await run(tick);
  const claim = { op: 'chime', deadlines: [{ id, at: friday }] };
  assert.deepEqual(await run(claim), { play: true });

  // The first reminder is still due, but a new save at the same instant
  // now looks pending. A different instant still needs its own OS alert.
  at(friday - minute);
  await run({ ...reminder, title: 'Saved after clock change' });
  await run({ ...reminder, at: friday + 1 });
  assert.deepEqual(await quitDeadlines(friday - minute), [friday / 1000 + 1]);
});

test('a reminder saved after restart cannot replay the instant of a closed-app alert', async () => {
  const { run, at, quitDeadlines, reopen } = fixture();
  await run(reminder);
  await run({ ...reminder, kind: 'task', at: friday + 1 });
  assert.deepEqual(await quitDeadlines(friday - minute), [friday / 1000]);

  // The OS can alert without marking the item due in Calendar. A clock
  // correction after the first read makes the same instant look upcoming.
  at(friday + 1000);
  const next = reopen();
  const { due } = await next.run(tick);
  assert.equal(due.length, 2);
  at(friday - minute);
  await next.run({ ...reminder, title: 'Same instant' });
  const { items } = await next.run({ ...reminder, at: friday + 1 });
  const [same, later] = items.filter((item) => !item.due);
  const claim = ({ id, at }) =>
    next.run({ op: 'chime', deadlines: [{ id, at }] });

  // Neither the second shutdown nor an active client may repeat it.
  // A visual task a millisecond later must not silence a new reminder.
  assert.deepEqual(await next.quitDeadlines(friday - minute), [friday / 1000 + 1]);
  at(friday + 1);
  assert.equal((await next.run(tick)).due.length, 4);
  assert.deepEqual(await claim(same), { play: false });
  assert.deepEqual(await claim(later), { play: true });
  assert.deepEqual(await claim(later), { play: false });
});

test('a dismissed OS snooze stays retired through another owner restart', async (t) => {
  const reopen = storedAgenda(t);
  let now = friday - minute;
  const start = () => reopen(() => now);
  const first = await start();
  await first.run(reminder);
  now = friday;
  const { due: [item] } = await first.run(tick);
  const original = { op: 'chime', deadlines: [{ id: item.id, at: friday }] };
  assert.deepEqual(await first.run(original), { play: true });
  const delivery = friday + 10 * minute;
  await first.run({ op: 'snooze', id: item.id, at: delivery });
  assert.deepEqual(await first.quitDeadlines(now), [delivery / 1000]);

  // The OS may notify while Home is closed. The snooze, original time
  // and acknowledgment are three distinct instants.
  now = delivery + 2000;
  const second = await start();
  const { due: [due] } = await second.run(tick);
  assert.equal(due.at, delivery);
  await second.run({ op: 'dismiss', id: item.id });

  // A clock correction makes both instants look upcoming. An early
  // cancellation one millisecond later never delivered and must not mute it.
  now = friday - minute;
  const adjacent = { ...reminder, at: delivery + 1 };
  const { items: [pending] } = await second.run(adjacent);
  await second.run({ op: 'cancel', id: pending.id });
  await second.run(reminder);
  await second.run({ ...reminder, at: delivery });
  await second.run(adjacent);
  const slots = [delivery / 1000 + 1];
  assert.deepEqual(await second.quitDeadlines(now), slots);

  const third = await start();
  const saved = await third.run(list);
  assert.deepEqual(await third.quitDeadlines(now), slots);
  assert.doesNotMatch(JSON.stringify(saved.history), /lastDelivery/);
  now = delivery + 1;
  const { due: reminders } = await third.run(tick);
  const deadlines = reminders.map(({ id, at }) => ({ id, at }));
  const packet = { op: 'chime', deadlines };
  assert.deepEqual(await third.run(packet), { play: true, approvedAt: [delivery + 1] });
  assert.deepEqual(await third.run(packet), { play: false });
});

test('a second snooze cannot rearm an earlier OS delivery after restart', async (t) => {
  const reopen = storedAgenda(t);
  let now = friday - minute;
  const start = () => reopen(() => now);
  const first = await start();
  const { items: [{ id }] } = await first.run(reminder);
  const snooze = ({ occurrence, revision }) => ({
    op: 'snooze', id, occurrence, revision, seconds: 600,
  });
  now = friday;
  const { due: [original] } = await first.run(tick);
  await first.run(snooze(original));
  const earlier = friday + 10 * minute;
  assert.deepEqual(await first.quitDeadlines(now), [earlier / 1000]);

  // Home was closed for the first snooze, then open for the second.
  now = earlier;
  const second = await start();
  const { due: [once] } = await second.run(tick);
  await second.run(snooze(once));
  now += 10 * minute;
  const { due: [twice] } = await second.run(tick);
  assert.equal(twice.at, now);
  assert.deepEqual(
    await second.run({ op: 'chime', deadlines: [{ id, at: now }] }),
    { play: true },
  );

  // The clock corrects while the reminder is visible. Another ten
  // minutes lands on the first OS delivery. Only its neighbour is new.
  now = friday;
  await second.run(snooze(twice));
  await second.run({ ...reminder, at: earlier + 1 });
  const expected = [earlier / 1000 + 1];
  assert.deepEqual(await second.quitDeadlines(now), expected);
  const third = await start();
  const plan = await third.quitDeadlines(now);
  now = earlier + 1;
  const { due, history } = await third.run(tick);
  assert.equal(due.length, 2);
  assert.equal(history.length, 2);
  const claim = { op: 'chime', deadlines: due.map(({ id, at }) => ({ id, at })) };
  assert.deepEqual(
    { plan, result: await third.run(claim) },
    { plan: expected, result: { play: true, approvedAt: [earlier + 1] } },
  );
  assert.deepEqual(await third.run(claim), { play: false });
});

test('earlier snoozes stay private, bounded and atomic with the due receipt', async () => {
  const { run, at, rows, fail, open } = fixture();
  const key = 'home:agenda:1:home';
  const { items: [{ id }] } = await run(reminder);
  at(friday);
  await run(tick);
  for (let i = 1; i <= 202; i++) {
    const deadline = friday + i * minute;
    await run({ op: 'snooze', id, at: deadline });
    at(deadline);
    if (i === 202) {
      const pending = rows.get(key);
      fail(true);
      await assert.rejects(run(tick), /Disk full/);
      assert.equal(rows.get(key), pending);
      fail(false);
    }
    await run(tick);
  }
  const recent = JSON.parse(rows.get(key)).earlierSnoozes;
  assert.equal(recent.length, 200);
  assert.equal(recent[0], friday + 2 * minute);
  assert.equal(recent.at(-1), friday + 201 * minute);
  const snapshot = await open()(list);
  assert.equal(snapshot.history.length, 1);
  assert.doesNotMatch(JSON.stringify(snapshot), /earlierSnoozes|lastDelivery/);
});

test('cancelling a pending snooze retires only the reminder already delivered', async () => {
  const { run, at, reopen, writes } = fixture();
  const next = friday + 10 * minute;
  await run(reminder);
  at(friday);
  const { due: [{ id }] } = await run(tick);
  const packet = { op: 'chime', deadlines: [{ id, at: friday }] };
  assert.deepEqual(await run(packet), { play: true });
  await run({ op: 'snooze', id, at: next });
  await run({ op: 'cancel', id });
  assert.equal(writes(), 4);

  at(friday - minute);
  await run(reminder);
  await run({ ...reminder, at: next });
  // Even a first read during shutdown must respect the old delivery.
  assert.deepEqual(await reopen().quitDeadlines(friday - minute), [next / 1000]);
  assert.equal(writes(), 6);
});

test('a later chime cannot rearm a dismissed OS alert after a clock correction', async () => {
  const { run, at, quitDeadlines, reopen } = fixture();
  await run(reminder);
  assert.deepEqual(await quitDeadlines(friday - minute), [friday / 1000]);

  // Home opens after the OS deadline. Dismiss the item and let a second
  // timer ring outside the first delivery's 15-second playback window.
  at(friday + 1000);
  const next = reopen();
  const claim = ({ id, at }) => next.run({ op: 'chime', deadlines: [{ id, at }] });
  const { due: [first] } = await next.run(tick);
  await next.run({ op: 'dismiss', id: first.id });
  await next.run({ op: 'timer', seconds: 15, nonce: '12345-1' });
  at(friday + 16000);
  const { due: [timer] } = await next.run(tick);
  assert.deepEqual(await claim(timer), { play: true });

  // The original instant now looks upcoming again. A different delivery
  // just one millisecond later must still qualify for both paths.
  at(friday - minute);
  await next.run({ ...reminder, title: 'Same instant' });
  const { items: [same, later] } = await next.run({ ...reminder, at: friday + 1 });
  const plan = await next.quitDeadlines(friday - minute);
  at(friday + 1);
  await next.run(tick);
  assert.deepEqual(
    { plan, same: await claim(same), later: await claim(later) },
    { plan: [friday / 1000 + 1], same: { play: false }, later: { play: true } },
  );
});

test('a failed opening read retains the old OS cutoff without consuming the next deadline', async () => {
  for (const quit of [false, true]) {
    let interrupted = false;
    const { run, at, quitDeadlines, reopen } = fixture(() => {
      if (!interrupted) return;
      at(friday);
      throw Error('Read interrupted');
    });
    await run(reminder);
    await run({ ...reminder, at: friday + 1 });
    const slots = [friday / 1000, friday / 1000 + 1];
    assert.deepEqual(await quitDeadlines(friday - minute), slots);

    const next = reopen();
    interrupted = true;
    await assert.rejects(next.run(tick), /Read interrupted/);
    interrupted = false;
    at(friday - 3000);
    if (quit) {
      assert.deepEqual(await next.quitDeadlines(friday - 3000), [slots[1]]);
      continue;
    }

    // The first successful edit starts a timer after the correction.
    // Even though its time precedes the old cutoff, it was never in that plan.
    await next.run({ op: 'timer', seconds: 1, nonce: '1234-1' });
    assert.deepEqual(await next.quitDeadlines(friday - 3000), [slots[0] - 2, slots[1]]);
    at(friday + 1);
    const { due: [timer, old, fresh] } = await next.run(tick);
    const claim = ({ id, at }) => next.run({ op: 'chime', deadlines: [{ id, at }] });
    assert.deepEqual(await claim(old), { play: false });
    assert.deepEqual(await claim(timer), { play: true });
    assert.deepEqual(await claim(fresh), { play: true });
  }
});

test('an interrupted reopen keeps the next weekday reminder due during shutdown', async (t) => {
  const reopen = storedAgenda(t);
  const monday = new Date(2026, 0, 5, 9).getTime();
  const first = await reopen(() => friday - minute);
  const { items: [{ id }] } = await first.run({
    ...reminder, repeat: 'daily', condition: 'weekdays',
  });
  const plan = await first.quitDeadlines(friday - minute);
  assert.equal(plan.length, 32);
  assert.deepEqual(plan.slice(0, 2), [friday / 1000, monday / 1000]);

  // A paired read loses permission during startup. The shutdown tick is
  // the first successful read. Monday only crosses during the final drain.
  const closing = monday - 1000;
  let now = closing;
  const next = await reopen(() => now);
  let checks = 0;
  await assert.rejects(
    next.run(list, () => ++checks === 1),
    /Calendar access ended/,
  );
  now = monday + 1000;
  assert.deepEqual(await next.quitDeadlines(closing), [monday / 1000]);

  const again = await reopen(() => now);
  const { due, history } = await again.run(tick);
  assert.deepEqual(due.map((s) => [s.id, s.at]), [[id, monday]]);
  assert.deepEqual(history.map((s) => s.occurrence), [monday]);
  assert.deepEqual(
    await again.run({ op: 'chime', deadlines: [{ id, at: monday }] }),
    { play: false },
  );
});

test('the old OS plan covers deadlines crossed while committing the first snapshot', async () => {
  for (const operation of ['chime', 'quit']) {
    let pause = false;
    const { run, at, quitDeadlines, reopen } = fixture(undefined, () => {
      if (pause) at(friday + 1000);
    });
    const later = friday + 1001;
    await run({ ...reminder, kind: 'task', at: friday - 1000 });
    await run(reminder);
    await run({ ...reminder, at: later });
    assert.deepEqual(await quitDeadlines(friday - minute), [
      friday / 1000,
      friday / 1000 + 2,
    ]);

    // Marking the task due stalls the first write. Home has not received
    // a snapshot to retire the OS plan when the first reminder fires.
    at(friday - 100);
    const next = reopen();
    pause = true;
    await next.run(tick);
    pause = false;
    if (operation === 'quit') {
      at(friday - 500);
      assert.deepEqual(await next.quitDeadlines(friday - 500), [friday / 1000 + 2]);
    } else {
      at(later);
      const { due } = await next.run(tick);
      assert.equal(due.length, 3);
      const claim = ({ id, at }) =>
        next.run({ op: 'chime', deadlines: [{ id, at }] });
      assert.deepEqual(await claim(due[1]), { play: false });
      assert.deepEqual(await claim(due[2]), { play: true });
      assert.deepEqual(await claim(due[2]), { play: false });
    }
  }
});

test('a deadline reached during the first edit stays with the OS after clock correction', async () => {
  let pause = false;
  const { run, at, quitDeadlines, reopen } = fixture(
    () => {
      if (pause) at(friday);
    },
    () => {
      if (pause) at(friday - 500);
    },
  );
  await run(reminder);
  await run({ ...reminder, at: friday + 1 });
  assert.deepEqual(await quitDeadlines(friday - minute), [
    friday / 1000,
    friday / 1000 + 1,
  ]);

  // The previous OS plan is still armed when the read finishes. The
  // subsequent save sees a corrected clock before Home gets its snapshot.
  at(friday - 1000);
  const next = reopen();
  pause = true;
  const { items } = await next.run({ op: 'timer', seconds: 5, nonce: '1234-1' });
  pause = false;
  assert.equal(items[2].at, friday + 4000);
  assert.deepEqual(await next.quitDeadlines(friday - 500), [
    friday / 1000 + 1,
    friday / 1000 + 4,
  ]);
  at(friday + 1);
  const { due: [old, fresh] } = await next.run(tick);
  const claim = ({ id, at }) =>
    next.run({ op: 'chime', deadlines: [{ id, at }] });
  assert.deepEqual(await claim(old), { play: false });
  assert.deepEqual(await claim(fresh), { play: true });
});

test('a new timer started on reopen does not belong to the old OS plan', async () => {
  let pause = false;
  const { run, at, quitDeadlines, reopen } = fixture(undefined, () => {
    if (pause) at(friday + 1000);
  });
  await run(reminder);
  assert.deepEqual(await quitDeadlines(friday - minute), [friday / 1000]);
  at(friday - 1000);
  const next = reopen();
  pause = true;
  await next.run({ op: 'timer', seconds: 2, nonce: '1234-1' });
  pause = false;
  const { due: [old, timer] } = await next.run(tick);
  const claim = ({ id, at }) =>
    next.run({ op: 'chime', deadlines: [{ id, at }] });
  assert.equal(timer.at, friday + 1000);
  assert.deepEqual(await claim(old), { play: false });
  assert.deepEqual(await claim(timer), { play: true });
  assert.deepEqual(await claim(timer), { play: false });
});

test('an intervening timer cannot erase a dismissed chime after a clock correction', async () => {
  const { run, at, quitDeadlines } = fixture();
  const claim = ({ id, at }) => run({ op: 'chime', deadlines: [{ id, at }] });
  await run(reminder);
  at(friday);
  const { due: [first] } = await run(tick);
  assert.deepEqual(await claim(first), { play: true });
  await run({ op: 'dismiss', id: first.id });

  at(friday - minute);
  await run({ ...reminder, title: 'Later save' });
  const { items: [pending, next] } = await run({ ...reminder, at: friday + 1 });
  await run({ op: 'timer', seconds: 10, nonce: '1234567890123-1' });
  const timerAt = friday - minute + 10000;
  at(timerAt);
  const { due: [timer] } = await run(tick);
  assert.deepEqual(await claim(timer), { play: true });

  // Neither the quit plan nor an active client may replay the first instant.
  assert.deepEqual(await quitDeadlines(timerAt), [friday / 1000 + 1]);
  at(friday);
  await run(tick);
  assert.deepEqual(await claim(pending), { play: false });
  at(friday + 1);
  assert.deepEqual(await claim(next), { play: false });
  await run(tick);
  assert.deepEqual(await claim(next), { play: true });
});

test('an intervening chime before a later save cannot reopen a dismissed instant', async () => {
  const { run, at, quitDeadlines } = fixture();
  const claim = ({ id, at }) => run({ op: 'chime', deadlines: [{ id, at }] });
  await run(reminder);
  at(friday);
  const { due: [first] } = await run(tick);
  assert.deepEqual(await claim(first), { play: true });
  await run({ op: 'dismiss', id: first.id });

  // A small clock correction and a short timer leave no active reminder
  // at Friday's original instant when the timer requests playback.
  at(friday - 5000);
  await run({ op: 'timer', seconds: 1, nonce: '12345-1' });
  at(friday - 4000);
  const { due: [timer] } = await run(tick);
  assert.deepEqual(await claim(timer), { play: true });
  await run({ ...reminder, title: 'Saved after timer' });
  await run({ ...reminder, at: friday + 1 });
  const plan = await quitDeadlines(friday - 4000);
  at(friday + 1);
  const { due: [, same, later] } = await run(tick);
  assert.deepEqual(
    { plan, same: await claim(same), later: await claim(later) },
    { plan: [friday / 1000 + 1], same: { play: false }, later: { play: true } },
  );
});

test('quit does not replay a delivery at the cutoff or after a clock reversal', async () => {
  const { run, at, quitDeadlines } = fixture();
  await run(reminder);
  await run({ ...reminder, at: friday + 30000 });
  const pending = [friday / 1000 + 30];
  at(friday + 1);
  assert.deepEqual(await quitDeadlines(friday), pending);
  at(friday - 1000);
  assert.deepEqual(await quitDeadlines(friday - 1500), pending);
});

test('relative snooze starts on Home and only the reviewed delivery can move', async () => {
  const { run, at, open, writes } = fixture();
  await run({ ...reminder, repeat: 'daily' });
  const homeTime = friday + 11 * minute + 735;
  at(homeTime);
  const {
    due: [due],
  } = await run(list);
  const { id, occurrence, revision } = due;
  const packet = { op: 'snooze', id, occurrence, revision, seconds: 600 };
  const previous = writes();
  const {
    items: [waiting],
    history,
  } = await run(packet);
  assert.equal(waiting.at, homeTime + 10 * minute);
  assert.equal(waiting.occurrence, friday);
  assert.equal(waiting.due, false);
  assert.equal(history.length, 1);
  assert.equal(history[0].at, homeTime);
  assert.equal(history[0].state, 'snoozed');
  assert.deepEqual((await open()(list)).items, [waiting]);
  await assert.rejects(run(packet), /schedule changed/);
  assert.equal(writes(), previous + 1);
  at(waiting.at);
  const {
    due: [resumed],
  } = await run(tick);
  const valid = { ...packet, revision: resumed.revision };
  const before = writes();
  for (const wrong of [
    { seconds: 0 },
    { seconds: -10 },
    { seconds: '600' },
    { seconds: 1.5 },
    { seconds: 86401 },
    { seconds: null },
    { at: waiting.at + minute },
    { revision: undefined },
    { occurrence: undefined },
  ])
    await assert.rejects(run({ ...valid, ...wrong }));
  await assert.rejects(run(packet), /schedule changed/);
  assert.equal(writes(), before);
  assert.equal((await run(valid)).items[0].at, waiting.at + 10 * minute);
});
