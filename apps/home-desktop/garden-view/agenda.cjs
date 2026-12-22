const { randomUUID } = require('node:crypto');

// Run through Home's storage owner. A single bounded setting commits an
// occurrence transition and its receipt together, including across restart.
// No timer or side effects live here. A host tick only exposes items to show.
const maxItems = 256;
const maxHistory = 200;
const graceMs = 60_000;
const kinds = ['task', 'event', 'reminder'];
const repeats = ['none', 'daily', 'weekly'];
const conditions = ['always', 'weekdays', 'weekends'];
const policies = ['latest', 'skip'];
const actions = {
  list: [],
  tick: [],
  add: ['kind', 'title', 'at', 'repeat', 'condition', 'missed'],
  complete: ['id', 'occurrence'],
  dismiss: ['id', 'occurrence'],
  snooze: ['id', 'occurrence', 'at'],
  cancel: ['id', 'occurrence'],
};

function check(value, message = 'Invalid schedule.') {
  if (!value) throw Object.assign(Error(message), { safeMessage: message });
}
const time = (value) =>
  Number.isSafeInteger(value) && value >= 0 && value <= 253402300799999;
const title = (value) =>
  typeof value === 'string' &&
  value.length <= 160 &&
  value.trim().length &&
  !/[\p{Cc}\u2028\u2029]/u.test(value);
const validItem = (s) =>
  s &&
  typeof s.id === 'string' &&
  title(s.title) &&
  kinds.includes(s.kind) &&
  time(s.at) &&
  time(s.anchor) &&
  time(s.occurrence) &&
  repeats.includes(s.repeat) &&
  conditions.includes(s.condition) &&
  policies.includes(s.missed) &&
  typeof s.due === 'boolean';
const validRecord = (h) =>
  h &&
  typeof h.id === 'string' &&
  title(h.title) &&
  kinds.includes(h.kind) &&
  time(h.occurrence) &&
  time(h.at) &&
  ['due', 'skipped', 'snoozed', 'completed', 'dismissed', 'cancelled'].includes(
    h.state,
  );
function matches(s, date) {
  if (s.condition === 'always') return true;
  const weekend = date.getDay() === 0 || date.getDay() === 6;
  return s.condition === 'weekends' ? weekend : !weekend;
}
const day = (date) =>
  Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000;

// Anchor to local calendar dates rather than elapsed 24-hour periods.
// Start near the target even if Home has been closed for years. Recreate
// from the original wall clock on every step so a DST gap cannot drift.
function slot(s, target, future) {
  if (s.repeat === 'none') return future ? null : s.occurrence;
  const anchor = new Date(s.anchor);
  const step = s.repeat === 'weekly' ? 7 : 1;
  const offset =
    Math.floor((day(new Date(target)) - day(anchor)) / step) * step;
  for (let n = 0; n <= 8; n++) {
    const date = new Date(anchor);
    const at = date.setDate(
      anchor.getDate() + offset + (future ? n : -n) * step,
    );
    if (!time(at) || at < s.anchor || (future ? at <= target : at > target))
      continue;
    if (matches(s, date)) return at;
  }
  return null;
}

function schedule(input) {
  check(title(input.title), 'Enter a title of up to 160 characters.');
  const s = {
    id: randomUUID(),
    kind: input.kind,
    title: input.title.trim(),
    at: input.at,
    anchor: input.at,
    occurrence: input.at,
    due: false,
    repeat: input.repeat ?? 'none',
    condition: input.condition ?? 'always',
    missed: input.missed ?? 'latest',
  };
  check(validItem(s));
  if (!matches(s, new Date(s.at))) {
    check(
      s.repeat === 'daily',
      'Choose a date that matches the day condition.',
    );
    s.at = s.occurrence = slot(s, s.at, true);
    check(time(s.at));
  }
  return s;
}

function record(state, s, status, now) {
  // Snoozes and acknowledgements replace, rather than multiply, one
  // occurrence's history entry. Active delivery is independent of retention.
  const i = state.history.findIndex(
    (h) => h.id === s.id && h.occurrence === s.occurrence,
  );
  if (i >= 0) state.history.splice(i, 1);
  state.history.unshift({
    id: s.id,
    kind: s.kind,
    title: s.title,
    occurrence: s.occurrence,
    at: now,
    state: status,
  });
  if (state.history.length > maxHistory) state.history.length = maxHistory;
}

function advance(s, now) {
  const next = slot(s, Math.max(s.occurrence, now), true);
  if (next === null) return false;
  s.at = s.occurrence = next;
  s.due = false;
  return true;
}

function evaluate(state, now) {
  let changed = false;
  state.items = state.items.filter((s) => {
    // A delivered reminder stays pending until acknowledged, even if
    // another period elapses, the clock moves back or Home restarts.
    if (s.due || s.at > now) return true;
    changed = true;
    // Coalesce missed periods into the most recent eligible occurrence.
    // A snooze belongs to the original occurrence and keeps its own time.
    if (s.at === s.occurrence) {
      const latest = slot(s, now, false);
      if (latest !== null && latest > s.occurrence)
        s.at = s.occurrence = latest;
    }
    if (s.missed === 'skip' && now - s.at > graceMs) {
      record(state, s, 'skipped', now);
      return advance(s, now);
    }
    s.due = true;
    record(state, s, 'due', now);
    return true;
  });
  return changed;
}

function change(state, input, now) {
  const s = state.items.find((row) => row.id === input.id);
  check(
    s && (input.occurrence === undefined || input.occurrence === s.occurrence),
    'The schedule changed. Refresh and try again.',
  );
  if (input.op === 'snooze') {
    check(
      s.due && time(input.at) && input.at > now,
      'Choose a future time for a due item.',
    );
    s.at = input.at;
    s.due = false;
    record(state, s, 'snoozed', now);
    return;
  }
  const status = {
    complete: 'completed',
    dismiss: 'dismissed',
    cancel: 'cancelled',
  }[input.op];
  check(status);
  record(state, s, status, now);
  if (input.op === 'cancel' || !advance(s, now))
    state.items.splice(state.items.indexOf(s), 1);
}

function createAgenda({ db, profile, now = Date.now }) {
  check(
    db &&
      typeof profile === 'string' &&
      profile.length > 0 &&
      typeof now === 'function',
    'Home profile unavailable.',
  );
  const key = 'home:agenda:1:' + profile;
  async function execute(input, allowed) {
    check(allowed(), 'Calendar access ended.');
    check(
      input &&
        typeof input.op === 'string' &&
        Object.hasOwn(actions, input.op) &&
        Object.keys(input).every(
          (k) => k === 'op' || actions[input.op].includes(k),
        ),
    );
    const stamp = now();
    check(time(stamp), 'Invalid clock.');
    const row = await db.get('SELECT value FROM settings WHERE key=?', [key]);
    // Revocation runs independently while the storage owner is busy.
    // No asynchronous work between this check and submitting the write.
    check(allowed(), 'Calendar access ended.');
    const state = row
      ? JSON.parse(row.value)
      : { profile, items: [], history: [] };
    check(
      state?.profile === profile &&
        Array.isArray(state.items) &&
        state.items.length <= maxItems &&
        state.items.every(validItem) &&
        new Set(state.items.map((i) => i.id)).size === state.items.length &&
        Array.isArray(state.history) &&
        state.history.length <= maxHistory &&
        state.history.every(validRecord),
      'The saved schedule could not be read.',
    );
    const poll = input.op === 'list' || input.op === 'tick';
    const changed = evaluate(state, stamp);
    if (input.op === 'add') {
      check(
        state.items.length < maxItems,
        'Finish or cancel a schedule first.',
      );
      state.items.push(schedule(input));
      evaluate(state, stamp);
    } else if (!poll) change(state, input, stamp);
    if (changed || !poll) await db.putSetting(key, JSON.stringify(state));
    const items = state.items
      .map(({ anchor, ...item }) => item)
      .sort((a, b) => a.at - b.at);
    return { items, due: items.filter((s) => s.due), history: state.history };
  }
  // Concurrent timer and button calls on the same owner must not race.
  let tail = Promise.resolve();
  return {
    run(input, allowed = () => true) {
      const result = tail.then(() => execute(input, allowed));
      tail = result.catch(() => {});
      return result;
    },
  };
}
module.exports = { createAgenda };
