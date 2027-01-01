const { timerRequest } = require('./GyroRequests.js');
const { createHash, randomUUID } = require('node:crypto');

// Calendar commits active schedules and their bounded receipts together.
// Clients never receive owner-only clock anchors or retry tokens.
// No timer or side effects live here. A host tick only exposes items to show.
const maxItems = 256;
const maxHistory = 200;
const graceMs = 60_000;
const alertWindowMs = 15_000;
const kinds = ['task', 'event', 'reminder'];
const repeats = ['none', 'daily', 'weekly'];
const conditions = ['always', 'weekdays', 'weekends'];
const policies = ['latest', 'skip'];
const editable = ['title', 'at', 'repeat', 'condition', 'missed'];
const reference = ['id', 'occurrence', 'revision'];
const actions = {
  list: [],
  tick: [],
  dueCount: [],
  chime: ['deadlines'],
  reviewTimer: ['text'],
  timer: ['seconds', 'nonce'],
  add: ['kind', 'creationId', ...editable],
  edit: [...reference, ...editable],
  complete: reference,
  dismiss: reference,
  snooze: [...reference, 'at', 'seconds'],
  cancel: reference,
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
const duration = (seconds) =>
  Number.isInteger(seconds) && seconds >= 1 && seconds <= 86400;
const requestNonce = (value) =>
  typeof value === 'string' && /^\d{1,16}-\d{1,10}$/.test(value);
const validItem = (s) =>
  s &&
  typeof s.id === 'string' &&
  title(s.title) &&
  (s.timerSeconds === undefined ||
    (duration(s.timerSeconds) &&
      requestNonce(s.nonce) &&
      s.kind === 'reminder' &&
      s.repeat === 'none')) &&
  kinds.includes(s.kind) &&
  time(s.at) &&
  time(s.anchor) &&
  time(s.occurrence) &&
  (s.revision === undefined ||
    (Number.isSafeInteger(s.revision) && s.revision >= 0)) &&
  (s.edited === undefined || (s.edited === true && s.revision > 0)) &&
  (s.previous === undefined ||
    (time(s.previous) && s.previous < s.occurrence)) &&
  (s.deliveredThrough === undefined || time(s.deliveredThrough)) &&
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
  (h.lastDelivery === undefined ||
    (h.kind === 'reminder' && time(h.lastDelivery))) &&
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

function alignDay(s) {
  if (!matches(s, new Date(s.occurrence))) {
    check(
      s.repeat === 'daily' && !s.due && s.at === s.occurrence,
      'Choose a date that matches the day condition.',
    );
    s.at = s.occurrence = slot(s, s.at, true);
    check(time(s.at));
  }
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
  alignDay(s);
  return s;
}

// Keep an optional save receipt with the item and its bounded history.
// A retry must still identify the original request after an edit or snooze.
// Bind to normalized input only, never to a newly generated ID or due state.
function addSchedule(state, input) {
  const item = schedule(input);
  if (input.creationId !== undefined) {
    check(requestNonce(input.creationId));
    const fingerprint = createHash('sha256')
      .update(JSON.stringify([item.kind, item.title, item.anchor, item.repeat,
        item.condition, item.missed]))
      .digest('hex');
    const previous = [...state.items, ...state.history].find(
      (row) => row.creation?.id === input.creationId,
    );
    if (previous) {
      check(previous.creation.fingerprint === fingerprint,
        'This draft was already saved. Refresh Calendar before making changes.');
      return false;
    }
    item.creation = { id: input.creationId, fingerprint };
  }
  check(state.items.length < maxItems, 'Finish or cancel a schedule first.');
  state.items.push(item);
  return true;
}

function bump(s) {
  s.revision = (s.revision ?? 0) + 1;
  check(Number.isSafeInteger(s.revision));
}

function record(state, s, status, now) {
  // Snoozes and acknowledgements replace, rather than multiply, one
  // occurrence's history entry. Active delivery is independent of retention.
  const i = state.history.findIndex(
    (h) => h.id === s.id && h.occurrence === s.occurrence,
  );
  // Keep the last due instant on the same bounded receipt. A snooze may
  // have delivered at neither the original time nor the dismissal time.
  const previous = i >= 0 ? state.history.splice(i, 1)[0] : undefined;
  const lastDelivery =
    s.kind === 'reminder' && s.due ? s.at : previous?.lastDelivery;
  // Activity has one row per occurrence. When another snooze replaces
  // its delivery, retain the displaced instant for restart deduplication.
  // Bound these across the whole Home, without copying titles or IDs.
  const prior = previous?.lastDelivery;
  if (prior !== undefined && prior !== s.occurrence && prior !== lastDelivery) {
    const earlier = (state.earlierSnoozes ?? []).filter((at) => at !== prior);
    earlier.push(prior);
    state.earlierSnoozes = earlier.slice(-maxHistory);
  }
  state.history.unshift({
    id: s.id,
    kind: s.kind,
    title: s.title,
    occurrence: s.occurrence,
    at: now,
    state: status,
    ...(lastDelivery !== undefined ? { lastDelivery } : {}),
    ...(s.creation ? { creation: s.creation } : {}),
    ...(s.nonce
      ? { nonce: s.nonce, confirmedSeconds: s.confirmedSeconds ?? s.timerSeconds }
      : {}),
  });
  if (state.history.length > maxHistory) state.history.length = maxHistory;
}

const repeatAfter = (s) => Math.max(s.occurrence, s.deliveredThrough ?? 0);

// Only the owner needs the local clock anchor and snooze boundary.
// Do not include them in client snapshots or the OS handoff.
function reminderTimes(items) {
  return items
    .filter((s) => s.kind === 'reminder')
    .map(({ at, due, anchor, repeat, condition, occurrence, deliveredThrough }) => ({
      at, due, anchor, repeat, condition, occurrence, deliveredThrough,
    }));
}

function advance(s, now) {
  // A delivered snooze can span another repeat. A clock correction before
  // dismissal must not rearm it. Pending snoozes still allow early completion.
  const through = s.due ? Math.max(s.at, now) : now;
  const next = slot(s, Math.max(repeatAfter(s), through), true);
  if (next === null) return false;
  // A task can be completed ahead of time. Even when its receipt ages
  // out of Activity, an edit must never schedule that occurrence again.
  s.previous = s.occurrence;
  delete s.deliveredThrough;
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
    bump(s);
    // Coalesce missed periods into the most recent eligible occurrence.
    // A snooze wins a tie. Only a strictly later repeat can supersede
    // its unattended delivery under Show latest.
    const snoozed = s.at !== s.occurrence;
    if (!snoozed || s.missed === 'latest') {
      const latest = slot(s, now, false);
      if (latest !== null && latest > Math.max(repeatAfter(s), s.at)) {
        if (snoozed) {
          record(state, s, 'skipped', now);
          s.previous = s.occurrence;
        }
        delete s.deliveredThrough;
        s.at = s.occurrence = latest;
      }
    }
    if (s.missed === 'skip' && now - s.at > graceMs) {
      record(state, s, 'skipped', now);
      // A stale snooze can span a fresh occurrence. Advance strictly past
      // the last expired millisecond so the whole grace minute still counts.
      if (!advance(s, now - graceMs - 1)) return false;
      if (s.at > now) return true;
    }
    s.due = true;
    record(state, s, 'due', now);
    return true;
  });
  return changed;
}

function edit(state, s, input, now) {
  const fields = editable.filter((field) => Object.hasOwn(input, field));
  check(fields.length);
  const next = { ...s };
  for (const field of fields) next[field] = input[field];
  // A deliberate reschedule turns a timer into an ordinary reminder.
  if (
    next.at !== s.at ||
    next.repeat !== s.repeat ||
    next.condition !== s.condition
  )
    delete next.timerSeconds;
  check(title(next.title), 'Enter a title of up to 160 characters.');
  next.title = next.title.trim();
  check(validItem(next));
  const rescheduled = next.at !== s.at;
  if (rescheduled) {
    check(next.at > now, 'Choose a future time to reschedule.');
    next.anchor = next.occurrence = next.at;
    next.due = false;
  } else if (next.repeat !== s.repeat) {
    // A snooze changes delivery time, never the series' wall clock.
    next.anchor = s.occurrence;
  }
  if (
    next.at !== s.at ||
    next.repeat !== s.repeat ||
    next.condition !== s.condition
  )
    alignDay(next);
  if (next.occurrence !== s.occurrence) {
    // Older schedules predate the previous-occurrence marker.
    check(
      next.occurrence > (s.previous ?? -1) &&
        !state.history.some(
          (h) => h.id === s.id && h.occurrence >= next.occurrence,
        ),
      'Choose a time after the last recorded occurrence.',
    );
  }
  if (editable.every((key) => next[key] === s[key])) return false;
  if (next.timerSeconds === undefined && s.timerSeconds !== undefined) {
    // A reschedule changes how the item appears, not what was confirmed.
    s.confirmedSeconds = s.timerSeconds;
    delete s.timerSeconds;
  }
  Object.assign(s, next, { edited: true });
  if (rescheduled) delete s.deliveredThrough;
  bump(s);
  return true;
}

function change(state, input, now) {
  const s = state.items.find((row) => row.id === input.id);
  // Old clients may acknowledge unedited schedules. After an edit the
  // timestamp alone can no longer identify which title they reviewed.
  const relative = input.op === 'snooze' && Object.hasOwn(input, 'seconds');
  const strict =
    relative || input.op === 'edit' || s?.edited || input.revision !== undefined;
  check(
    s &&
      (strict
        ? input.occurrence === s.occurrence &&
          input.revision === (s.revision ?? 0)
        : input.occurrence === undefined || input.occurrence === s.occurrence),
    'The schedule changed. Refresh and try again.',
  );
  if (input.op === 'edit') return edit(state, s, input, now);
  bump(s);
  if (input.op === 'snooze') {
    // A ten-minute snooze lasts ten minutes on Home, even if the phone
    // requesting it is ahead or behind. Do not mix durations and dates.
    if (relative) check(!Object.hasOwn(input, 'at') && duration(input.seconds));
    const next = relative ? now + input.seconds * 1000 : input.at;
    check(
      s.due && time(next) && next > now,
      'Choose a future time for a due item.',
    );
    // Snoozing again replaces the delivery time. Keep the furthest
    // delivery already reached, even across a clock correction and restart.
    if (s.repeat !== 'none' && s.at > repeatAfter(s))
      s.deliveredThrough = s.at;
    s.at = next;
    s.due = false;
    record(state, s, 'snoozed', now);
    return true;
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
  return true;
}

const unreadable = 'The saved schedule could not be read.';

// The Calendar parent keeps the history even when its last item is removed.
// A populated graph always wins over a setting, including an empty schedule.
function fromGraph(snapshot) {
  check(Array.isArray(snapshot?.items) && snapshot.items.length <= maxItems, unreadable);
  return {
    ...snapshot.state,
    items: snapshot.items.map((row) => {
      check(row?.id && row.id === row.value?.id, unreadable);
      return row.value;
    }),
  };
}

function createAgenda({ db, profile, graph, parentId, now = Date.now }) {
  check(
    db &&
      typeof profile === 'string' &&
      profile.length > 0 &&
      ((graph === undefined && parentId === undefined) ||
        (graph && typeof parentId === 'string' && parentId.length > 0)) &&
      typeof now === 'function',
    'Home profile unavailable.',
  );
  const key = 'home:agenda:1:' + profile;
  // One running owner serves Qt and every local browser. Clients only
  // request playback after observing pending -> due, never on first load.
  // A save for the same instant can commit after a successful claim.
  // Remember the instant independently of item IDs and dismissal.
  const played = new Set();
  let expired = new Set();
  let pendingRepeats = new Map();
  let opened = false;
  let openingThrough = -1;
  let unsettledThrough = -1;
  async function execute(
    input,
    { allowed = () => true, onCommit, closing = false },
  ) {
    check(allowed(), 'Calendar access ended.');
    check(
      input &&
        typeof input.op === 'string' &&
        Object.hasOwn(actions, input.op) &&
        Object.keys(input).every(
          (k) => k === 'op' || actions[input.op].includes(k),
        ),
    );
    if (input.op === 'reviewTimer') {
      // Resolve wording on the paired Home. A preview must not tick the
      // agenda, store a transcript or start a countdown.
      const proposal =
        typeof input.text === 'string' && timerRequest(input.text);
      check(
        proposal && duration(proposal.seconds),
        'Ask for one timer up to 24 hours.',
      );
      return proposal;
    }
    // Keep the latest clock across interruptions. Before the first snapshot
    // the old OS plan may still alert. Once running, only the freshness of
    // existing reminders depends on a previous attempt's clock.
    function sampleClock() {
      const current = now();
      if (time(current)) {
        if (opened) unsettledThrough = Math.max(unsettledThrough, current);
        else if (!closing) openingThrough = Math.max(openingThrough, current);
      }
      return current;
    }
    const started = sampleClock();
    check(time(started), 'Invalid clock.');
    let snapshot, row, observed;
    try {
      if (graph) snapshot = await graph.read(parentId, 'agenda');
      if (snapshot === undefined) {
        if (graph) check(allowed(), 'Calendar access ended.');
        row = await db.get('SELECT value FROM settings WHERE key=?', [key]);
      }
    } finally {
      observed = sampleClock();
    }
    // Revocation runs independently while the storage owner is busy.
    // No asynchronous work between this check and submitting the write.
    check(allowed(), 'Calendar access ended.');
    const state = snapshot !== undefined
      ? fromGraph(snapshot)
      : row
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
        state.history.every(validRecord) &&
        (state.earlierSnoozes === undefined ||
          (Array.isArray(state.earlierSnoozes) &&
            state.earlierSnoozes.length <= maxHistory &&
            state.earlierSnoozes.every(time))),
      unreadable,
    );
    // Storage can stall across a deadline, even on the first edit while
    // the old OS schedule can still alert. Remember the read time before
    // another write can see a corrected clock. Advance only polls so
    // timers and relative snoozes start at the original request.
    const poll = ['list', 'tick', 'dueCount'].includes(input.op);
    check(time(observed), 'Invalid clock.');
    const readThrough = Math.max(started, observed);
    const stamp = poll ? readThrough : started;
    // Restore prior receipts oldest first, before this read can record a
    // new delivery. A dismissed item is no longer in the active OS plan.
    if (!opened) {
      for (const at of state.earlierSnoozes ?? []) played.add(at);
      for (let i = state.history.length - 1; i >= 0; i--) {
        const { occurrence, lastDelivery } = state.history[i];
        if (lastDelivery === undefined) continue;
        // A snooze always follows the original due occurrence. Neither
        // instant can become a new alert after a clock correction.
        played.add(occurrence);
        played.add(lastDelivery);
      }
    }
    // The prior OS plan can remain armed until the first snapshot is
    // returned. Remember its original deadlines before evaluate or an edit
    // mutates them. A new timer or snooze cannot be in that plan.
    const opening = opened ? null : reminderTimes(state.items);
    // A failed read, rejected write or revoked grant may have seen a later
    // clock than this retry. Catch up repeats first so a missed Friday
    // cannot hide an already expired Monday. Never advance for a chime
    // claim, or apply the old clock to a new timer, snooze or edit.
    const claiming = input.op === 'chime';
    let changed = !claiming && evaluate(state, stamp);
    const priorClock = unsettledThrough;
    const observedThrough = (id) =>
      Math.max(priorClock, pendingRepeats.get(id) ?? -1);
    if (priorClock > readThrough || pendingRepeats.size) {
      for (const { id, kind, at } of state.items)
        if (kind === 'reminder' && observedThrough(id) - at > alertWindowMs)
          expired.add(at);
      if (!claiming) unsettledThrough = readThrough;
    }
    function observeDeliveries(current) {
      const through = Math.max(readThrough, current);
      check(time(through), 'Invalid clock.');
      // A clock correction during storage or between clients must not
      // revive an expired delivery. Pending reminders can expire while
      // another receipt is being saved. Retain only active deadlines,
      // so a snooze of the same item gets its own window.
      const stale = new Set();
      const pending = new Map();
      for (const { id, kind, at, due, repeat } of state.items) {
        if (kind !== 'reminder') continue;
        if (!expired.has(at) && through - at <= alertWindowMs) continue;
        stale.add(at);
        // A save can span the weekend while the stored occurrence still
        // points at Friday. Carry that clock only until this pending
        // series catches up, before a fresh snooze or edit can replace it.
        if (!due && repeat !== 'none')
          pending.set(id, Math.max(through, observedThrough(id)));
      }
      expired = stale;
      pendingRepeats = pending;
      // Read-only claims can arrive before a retry. Keep the cutoff until
      // the first request that actually evaluates the saved occurrences.
      if (!claiming) unsettledThrough = -1;
      if (!opening) return;
      opened = true;
      for (const s of opening) {
        // A shutdown-only read does not extend the old plan into the drain.
        if (!s.due && s.at > openingThrough) continue;
        played.add(s.at);
        // After several days away, the old OS plan may already have rung
        // for the occurrence that evaluate() just brought up to date.
        if (!s.due && s.repeat !== 'none') {
          const last = slot(s, openingThrough, false);
          if (last !== null && last > Math.max(s.at, repeatAfter(s))) played.add(last);
        }
      }
    }
    if (claiming) {
      const { deadlines } = input;
      check(
        Array.isArray(deadlines) &&
          deadlines.length > 0 &&
          deadlines.length <= maxItems &&
          deadlines.every(
            (d) => d && typeof d.id === 'string' && time(d.at) &&
              Object.keys(d).length === 2,
          ),
      );
      // Only an already committed delivery still due on this owner qualifies.
      const current = sampleClock();
      observeDeliveries(current);
      const due = new Map();
      const active = new Set();
      for (const item of state.items) {
        if (item.kind !== 'reminder') continue;
        // After a clock correction, another reminder for a played instant
        // can still be pending. Keep its receipt, but only allow due claims.
        active.add(item.at);
        if (item.due) due.set(item.id, item.at);
      }
      // A later chime can precede a clock correction. Retain the most
      // recent claims in insertion order, even for dismissed OS alerts.
      // Older receipts still protect active and just-played deliveries.
      let older = played.size - maxHistory;
      for (const at of played) {
        if (older-- <= 0) break;
        if (!active.has(at) && current - at > alertWindowMs) played.delete(at);
      }
      const approvedAt = [];
      for (const { id, at } of deadlines) {
        if (
          due.get(id) === at &&
          current >= at &&
          !expired.has(at) &&
          !played.has(at)
        ) {
          played.add(at);
          approvedAt.push(at);
        }
      }
      // Another client may already own part of a batch. A delayed reply
      // must not ring for those times if our own deliveries disappear.
      const play = approvedAt.length > 0;
      return play && deadlines.length > 1 ? { play, approvedAt } : { play };
    }
    if (input.op === 'timer') {
      const { seconds, nonce } = input;
      check(
        duration(seconds) && requestNonce(nonce),
        'Choose a duration up to 24 hours.',
      );
      // The same confirmation may arrive twice after a slow response or reconnect.
      const receipt = [...state.items, ...state.history].find(
        (item) => item.nonce === nonce,
      );
      if (receipt) {
        // Older completed timers have only a nonce. Keep suppressing those
        // retries without guessing the original duration from an editable title.
        const confirmed = receipt.confirmedSeconds ?? receipt.timerSeconds;
        check(
          confirmed === undefined || confirmed === seconds,
          'This timer was already saved with a different duration. Start a new timer.',
        );
      } else {
        check(
          state.items.length < maxItems,
          'Finish or cancel a schedule first.',
        );
        const unit =
          seconds % 3600 === 0
            ? 'hour'
            : seconds % 60 === 0
              ? 'minute'
              : 'second';
        const count = seconds / { hour: 3600, minute: 60, second: 1 }[unit];
        const timer = schedule({
          kind: 'reminder',
          title: count + '-' + unit + ' timer',
          at: stamp + seconds * 1000,
        });
        state.items.push({ ...timer, timerSeconds: seconds, nonce });
        changed = true;
      }
    } else if (input.op === 'add') {
      if (addSchedule(state, input)) {
        evaluate(state, stamp);
        changed = true;
      }
    } else if (!poll) changed = change(state, input, stamp) || changed;
    let completed;
    try {
      if (graph && (changed || row || snapshot?.migrate)) {
        // Retire the old setting in the same transaction as the first
        // validated import. A failed write leaves the old copy retryable.
        const { items, ...receipts } = state;
        await graph.replace(
          parentId, 'agenda', items.map((value) => ({ id: value.id, value })),
          receipts, row ? key : undefined,
        );
      } else if (changed) {
        // Standalone scheduler fixtures do not have a Calendar parent.
        await db.putSetting(key, JSON.stringify(state));
      }
    } finally {
      completed = sampleClock();
    }
    // A first read can itself write due receipts and stall across another
    // deadline. A failed write never produced a usable opening snapshot.
    observeDeliveries(completed);
    if (changed) {
      // Wake the local console after storage commits. Polls can advance
      // occurrences too, but must never set off a chain of refreshes.
      if (!poll) onCommit?.();
    }
    check(allowed(), 'Calendar access ended.');
    if (closing) return reminderTimes(state.items);
    // A paired Files view only needs the number. Leave chimes to Home.
    if (input.op === 'dueCount')
      return { count: state.items.filter((item) => item.due).length };
    // A day rule can move a new entry across a month boundary. Identify
    // the live row even on a retry, without exposing its draft receipt.
    const savedId = input.op === 'add' && input.creationId
      ? state.items.find((row) => row.creation?.id === input.creationId)?.id
      : undefined;
    const items = state.items
      .map(({ anchor, previous, deliveredThrough, edited, nonce, confirmedSeconds, creation, ...item }) => ({
        ...item,
        revision: item.revision ?? 0,
      }))
      .sort((a, b) => a.at - b.at);
    return {
      ...(savedId ? { savedId } : {}),
      items,
      due: items.filter((s) => s.due),
      history: state.history.map(
        ({ nonce, confirmedSeconds, creation, lastDelivery, ...item }) => item,
      ),
    };
  }
  // Concurrent timer and button calls on the same owner must not race.
  let tail = Promise.resolve();
  function enqueue(input, options) {
    const result = tail.then(() => execute(input, options));
    tail = result.catch(() => {});
    return result;
  }
  function run(input, allowed, onCommit) {
    return enqueue(input, { allowed, onCommit });
  }
  // Private owner shutdown only. The last read can mark a reminder due
  // while listeners close or writes drain. Preserve that delivery unless
  // an active client already claimed it. Never replay an earlier reminder.
  async function quitDeadlines(requestedAt) {
    // Validate the handoff on receipt. A slow final read or save can age
    // the request past the window while crossing a still-fresh deadline.
    const received = now();
    const validRequest =
      time(requestedAt) &&
      requestedAt <= received &&
      received - requestedAt <= alertWindowMs;
    const items = await enqueue({ op: 'tick' }, { closing: true });
    const current = now();
    const since = validRequest && requestedAt <= current ? requestedAt : current;
    let pending = items.filter(({ at, due }) =>
      at > since && current - at <= alertWindowMs && !(due && at > current),
    );
    // Merge by UTC second before applying the platform limit. A series
    // cannot crowd out an earlier timer. Only advance private cursors,
    // never acknowledge an alert or modify the saved Calendar on quit.
    const seconds = [];
    while (pending.length && seconds.length < 32) {
      const earliest = Math.min(...pending.map((s) => Math.ceil(s.at / 1000)));
      let notify = false;
      pending = pending.filter((s) => {
        if (Math.ceil(s.at / 1000) !== earliest) return true;
        // Claims use exact instants, even for alerts in the same second.
        if (!expired.has(s.at) && !played.has(s.at)) notify = true;
        // A delivery during the final drain still needs acknowledgement.
        if (s.due) return false;
        const next = slot(s, Math.max(s.at, repeatAfter(s)), true);
        if (next === null) return false;
        s.at = next;
        return true;
      });
      if (notify) seconds.push(earliest);
    }
    return seconds;
  }
  return { run, quitDeadlines };
}
module.exports = { createAgenda };
