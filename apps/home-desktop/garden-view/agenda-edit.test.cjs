const assert = require('node:assert/strict');
const test = require('node:test');
const { createAgenda } = require('./agenda.cjs');

const minute = 60000;
const friday = new Date(2026, 0, 2, 9).getTime();
const list = { op: 'list' };
const reminder = {
  op: 'add',
  kind: 'reminder',
  title: 'Water herbs',
  at: friday,
};
const ref = ({ id, occurrence, revision }) => ({ id, occurrence, revision });
const edit = (item, fields) => ({ op: 'edit', ...ref(item), ...fields });

function fixture() {
  let now = friday - minute,
    writes = 0;
  const rows = new Map();
  const db = {
    async get(_, [key]) {
      return rows.has(key) ? { value: rows.get(key) } : undefined;
    },
    async putSetting(key, value) {
      writes++;
      rows.set(key, value);
    },
  };
  const open = (profile = 'home') =>
    createAgenda({ db, profile, now: () => now }).run;
  return {
    open,
    run: open(),
    rows,
    db,
    at: (time) => (now = time),
    writes: () => writes,
  };
}

test('title edits serialize, keep identity and reject stale decisions even when the time is unchanged', async () => {
  for (const kind of ['task', 'event', 'reminder']) {
    const { run, open, writes } = fixture();
    const [item] = (await run({ ...reminder, kind })).items;
    assert.equal(item.revision, 0);
    const packet = edit(item, { title: '  Tend seedlings  ' });
    const [first, second] = await Promise.allSettled([
      run(packet),
      run(packet),
    ]);
    assert.equal(first.status, 'fulfilled');
    assert.equal(second.status, 'rejected');
    assert.match(second.reason.safeMessage, /changed/);
    const updated = { ...item, title: 'Tend seedlings', revision: 1 };
    assert.deepEqual(first.value, { items: [updated], due: [], history: [] });
    const reopened = open();
    assert.deepEqual(await reopened(list), first.value);
    for (const op of ['cancel', 'complete', 'dismiss', 'snooze']) {
      await assert.rejects(reopened({ op, ...ref(item) }), /changed/);
      await assert.rejects(
        reopened({ op, id: item.id, occurrence: item.occurrence }),
        /changed/,
      );
    }
    await assert.rejects(
      open('other')(edit(updated, { title: 'Other owner' })),
      /changed/,
    );
    assert.deepEqual(
      await reopened(edit(updated, { title: updated.title })),
      first.value,
    );
    assert.equal(writes(), 2);
    const cancelled = await reopened({ op: 'cancel', ...ref(updated) });
    assert.equal(cancelled.history[0].title, updated.title);
    await assert.rejects(
      reopened(edit(updated, { title: 'Restore' })),
      /changed/,
    );
  }
});

test('rescheduling changes future cadence and missed policy without rewriting an earlier delivery', async () => {
  const { run, at, open } = fixture();
  at(friday);
  const delivered = await run({ ...reminder, repeat: 'daily' });
  const current = delivered.due[0];
  const saturday = new Date(2026, 0, 3, 10).getTime();
  const changed = await run(
    edit(current, {
      title: 'Weekend',
      at: saturday,
      condition: 'weekends',
      repeat: 'weekly',
      missed: 'skip',
    }),
  );
  assert.deepEqual(changed.history, delivered.history);
  assert.deepEqual(changed.due, []);
  const [next] = changed.items;
  assert.equal(next.id, current.id);
  assert.equal(next.occurrence, saturday);
  await assert.rejects(
    run(edit(next, { occurrence: friday, title: 'Wrong day' })),
    /changed/,
  );
  at(saturday + 2 * minute);
  const missed = await open()(list);
  assert.deepEqual(
    missed.history.map((h) => [h.state, h.title]),
    [
      ['skipped', 'Weekend'],
      ['due', 'Water herbs'],
    ],
  );
  assert.equal(missed.items[0].at, new Date(2026, 0, 10, 10).getTime());
  assert.deepEqual(await run(list), missed);
});

test('renaming a snooze preserves its receipt, deferred time and original wall clock', async () => {
  const { run, at } = fixture();
  at(friday);
  const [current] = (await run({ ...reminder, repeat: 'daily' })).items;
  const snoozed = await run({
    op: 'snooze',
    ...ref(current),
    at: friday + 10 * minute,
  });
  await assert.rejects(run(edit(current, { title: 'Too late' })), /changed/);
  const [deferred] = snoozed.items;
  const renamed = await run(
    edit(deferred, { at: deferred.at, title: 'Water basil', repeat: 'weekly' }),
  );
  assert.deepEqual(renamed.history, snoozed.history);
  assert.equal(renamed.items[0].at, friday + 10 * minute);
  assert.equal(renamed.items[0].occurrence, friday);
  at(deferred.at);
  const again = await run(list);
  assert.equal(again.history.length, 1);
  assert.equal(again.due[0].title, 'Water basil');
  await assert.rejects(
    run(edit(renamed.items[0], { title: 'Old snapshot' })),
    /changed/,
  );
  const result = await run({ op: 'dismiss', ...ref(again.due[0]) });
  assert.equal(result.history.length, 1);
  assert.equal(result.items[0].at, new Date(2026, 0, 9, 9).getTime());
});

test('a completed future task cannot be reissued by moving the series back onto it', async () => {
  const { run, open, rows } = fixture();
  const [item] = (await run({ ...reminder, kind: 'task', repeat: 'daily' }))
    .items;
  const finished = await run({ op: 'complete', ...ref(item) });
  const [next] = finished.items;
  const key = 'home:agenda:1:home';
  const state = JSON.parse(rows.get(key));
  state.history = []; // the old occurrence has aged out of Activity
  rows.set(key, JSON.stringify(state));
  await assert.rejects(open()(edit(next, { at: item.at })), /last recorded/);
  const moved = await run(edit(next, { at: friday + minute }));
  assert.equal(moved.items[0].at, friday + minute);
  await assert.rejects(run(edit(next, { at: friday + minute })), /changed/);
});

test('invalid edits and revoked requests never modify the saved schedule', async () => {
  const { run, db, writes, rows } = fixture();
  const saved = await run(reminder);
  const [item] = saved.items;
  const key = 'home:agenda:1:home';
  // A pre-edit settings row has no version fields. Reads must not migrate it.
  const state = JSON.parse(rows.get(key));
  delete state.items[0].revision;
  rows.set(key, JSON.stringify(state));
  assert.deepEqual(await run(list), saved);
  for (const fields of [
    {},
    { occurrence: undefined },
    { revision: undefined },
    { revision: '0' },
    { kind: 'task' },
    { title: '   ' },
    { title: 'x'.repeat(161) },
    { title: 'Line\nbreak' },
    { at: 'tomorrow' },
    { at: friday - minute },
    { missed: 'later' },
    { condition: 'weekends' },
    { repeat: null },
    { repeat: 'monthly' },
    { due: true },
    { id: 'unknown' },
    { script: 'no' },
    { anchor: friday },
  ]) {
    await assert.rejects(run(edit(item, fields)), (e) => !!e.safeMessage);
  }
  const request = edit(item, { title: 'Revoked' });
  await assert.rejects(
    run(request, () => false),
    /access ended/,
  );
  const read = db.get;
  let granted = true;
  db.get = async (...args) => {
    const row = await read(...args);
    granted = false;
    return row;
  };
  await assert.rejects(
    run(request, () => granted),
    /access ended/,
  );
  assert.deepEqual(await run(list), saved);
  assert.equal(writes(), 1);
});
