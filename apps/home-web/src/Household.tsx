import { headerLocation } from './homeLocations';
import { GyroButton } from './GyroButton';
import { ToolIcon } from './ToolIcon';
import { useTimerBell, watchCalendar } from './TimerBell';
import { CalendarMonth, sameDay } from './CalendarMonth';
import { GyroRequest } from './GyroRequest';
import { expiredMessage } from './useHomeRead';
import { useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';

type Entry = {
  id: string;
  kind: string;
  title: string;
  at: number;
  repeat: string;
  occurrence: number;
  revision: number;
  condition: string;
  missed: string;
  timerSeconds?: number;
  due: boolean;
  state?: string;
};
type Agenda = { items: Entry[]; due: Entry[]; history: Entry[] };
export type Lamp = { id: string; name: string; state: string; failed: boolean };
export type Thermostat = Lamp & {
  current: number | null;
  target: number | null;
  min: number | null;
  max: number | null;
  step: number | null;
  unit: '°C' | '°F' | '';
  adjustable: boolean;
};
type Lights = {
  locations?: Record<string, string>;
  revision: number;
  connected: boolean;
  lights: Lamp[];
  thermostats: Thermostat[];
  failedIds: string[];
  applied: number;
};
type Receipt = { id?: string; text: string };

function temperature(value: number | null, unit: string) {
  return value === null ? 'Unavailable' : value + unit;
}

function uniqueDevice<T extends Lamp>(rows: T[] | undefined, id: string) {
  const matches = rows?.filter((device) => device.id === id);
  return matches?.length === 1 ? matches[0] : undefined;
}

function available(light: Lamp) {
  return light.state === 'on' || light.state === 'off';
}

function validSnapshot(result: Lights) {
  if (
    typeof result?.connected !== 'boolean' ||
    !Number.isSafeInteger(result.revision) ||
    !Array.isArray(result.lights) ||
    !Array.isArray(result.thermostats) ||
    !Array.isArray(result.failedIds) ||
    !result.failedIds.every((id) => typeof id === 'string')
  )
    return false;
  const rows = [...result.lights, ...result.thermostats];
  return (
    rows.every(
      (row) =>
        typeof row?.id === 'string' &&
        row.id.length > 0 &&
        typeof row.name === 'string' &&
        typeof row.state === 'string' &&
        typeof row.failed === 'boolean',
    ) && new Set(rows.map((row) => row.id)).size === rows.length
  );
}

function sceneIds(ids: unknown): ids is string[] {
  return (
    Array.isArray(ids) &&
    ids.length > 0 &&
    ids.length <= 16 &&
    ids.every((id) => typeof id === 'string') &&
    new Set(ids).size === ids.length
  );
}

// The owner retries the whole Evening failure set. A failed manual switch
// can mark a row too, but must never be included in this preview.
function retryLights(snapshot: Lights): Lamp[] | undefined {
  if (!sceneIds(snapshot.failedIds)) return;
  const lamps: Lamp[] = [];
  for (const id of snapshot.failedIds) {
    const lamp = uniqueDevice(snapshot.lights, id);
    if (lamp?.failed !== true || !available(lamp)) return;
    lamps.push(lamp);
  }
  return lamps;
}

// A successful HTTP response can still report partial or unverified changes.
function receipt(
  data: Record<string, unknown>,
  result: Lights,
  reviewed: Lights | undefined,
): Receipt | undefined {
  const uncertain = 'Change unconfirmed. Refresh to check the device.';
  if (data.op === 'setLight' || data.op === 'temperature') {
    const id = String(data.id);
    // Even an unconfirmed manual switch retires this lamp's Evening intent.
    if (data.op === 'setLight' && result.failedIds.includes(id)) return;
    const lamp = uniqueDevice(result.lights, id);
    const thermostat = uniqueDevice(result.thermostats, id);
    if (
      data.op === 'setLight' &&
      result.applied === 1 &&
      lamp &&
      lamp.failed === false &&
      lamp.state === (data.on ? 'on' : 'off')
    )
      return { id, text: 'Light verified ' + lamp.state + '.' };
    if (
      data.op === 'temperature' &&
      result.applied === 1 &&
      thermostat &&
      thermostat.failed === false &&
      (thermostat.unit === '°F' || thermostat.unit === '°C') &&
      thermostat.unit === uniqueDevice(reviewed?.thermostats, id)?.unit &&
      typeof data.target === 'number' &&
      typeof thermostat.target === 'number' &&
      Math.abs(thermostat.target - data.target) < 1e-7
    )
      return {
        id,
        text:
          'Target verified at ' +
          temperature(thermostat.target, thermostat.unit) +
          '.',
      };
    return {
      id: lamp || thermostat ? id : undefined,
      text: uncertain,
    };
  }
  if (data.op === 'refresh') return { text: 'Device states refreshed.' };
  if (data.op === 'evening' || data.op === 'retry') {
    const ids = data.op === 'retry' ? reviewed?.failedIds : data.ids;
    const failed = new Set(result.failedIds);
    if (
      !sceneIds(ids) ||
      failed.size !== result.failedIds.length ||
      result.failedIds.some((id) => !ids.includes(id)) ||
      result.applied !== ids.length - failed.size ||
      !ids.every((id) => {
        const lamp = uniqueDevice(result.lights, id);
        return failed.has(id)
          ? lamp?.failed === true
          : lamp?.failed === false && lamp.state === 'on';
      })
    )
      return;
    return {
      text:
        result.applied +
        ' verified.' +
        (result.failedIds.length
          ? ' ' + result.failedIds.length + ' unconfirmed.'
          : ''),
    };
  }
}

function ThermostatControl({
  device,
  name,
  set,
  notice,
}: {
  device: Thermostat;
  name: string;
  set: (target: number) => void;
  notice?: string;
}) {
  const { current, target, unit, min, max, step, adjustable, state } = device;
  const editable =
    adjustable &&
    !!unit &&
    min !== null &&
    max !== null &&
    min < max &&
    step !== null &&
    step > 0 &&
    target !== null &&
    state !== 'unavailable';
  return (
    <section aria-label={name}>
      <strong>{name}</strong>
      <p>
        Mode {state.replaceAll('_', ' ')} · Current {temperature(current, unit)}{' '}
        · Target {temperature(target, unit)}
      </p>
      {editable ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const input = e.currentTarget.elements.namedItem(
              'target',
            ) as HTMLInputElement;
            if (input.reportValidity() && Number.isFinite(input.valueAsNumber))
              set(input.valueAsNumber);
          }}
        >
          <label>
            New target for {name} ({min}–{max}
            {unit})
            <input
              type="number"
              name="target"
              inputMode="decimal"
              required
              min={min}
              max={max}
              step={step}
              defaultValue={target}
            />
          </label>
          <button className="primary" type="submit">
            Set
          </button>
        </form>
      ) : (
        <p>Read only. Home can adjust one target in heating or cooling mode.</p>
      )}
      {notice ? (
        <p role="status">{notice}</p>
      ) : (
        device.failed && <p>Target unconfirmed. Refresh to check.</p>
      )}
    </section>
  );
}
function localValue(at: number) {
  return new Date(at - new Date(at).getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
}
function suggestedTime(date: Date) {
  const now = new Date();
  if (!sameDay(date, now))
    return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 9).getTime();
  const later = Math.floor(now.getTime() / 60000) * 60000 + 3600000;
  if (sameDay(date, new Date(later))) return later;
  const midnight = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1);
  return midnight.getTime() - 60000;
}
function Countdown({ at }: { at: number }) {
  const [now, update] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => update(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [at]);
  const seconds = Math.max(0, Math.ceil((at - now) / 1000));
  const digits = (n: number) => String(n).padStart(2, '0');
  return (
    <span role="timer">
      {seconds
        ? [
            Math.floor(seconds / 3600),
            Math.floor(seconds / 60) % 60,
            seconds % 60,
          ]
            .map(digits)
            .join(':')
        : 'Time’s up'}
    </span>
  );
}
// A reschedule leaves the old due or snoozed row in Activity. Link the
// current schedule without calling it that delivery.
function historyLabel(event: Entry, item: Entry) {
  if (!Number.isFinite(item.occurrence) || !Number.isFinite(event.occurrence))
    return;
  switch (event.state) {
    case 'completed':
    case 'dismissed':
    case 'skipped':
      return item.occurrence > event.occurrence ? 'Next' : undefined;
    case 'due':
    case 'snoozed':
      if (item.occurrence === event.occurrence) return 'Delivery';
      if (item.occurrence > event.occurrence) return 'Current schedule';
  }
}
function ActivityDate({
  event,
  delivery,
  jump,
}: {
  event: Entry;
  delivery?: Entry;
  jump: (at: number) => void;
}) {
  const label = delivery && historyLabel(event, delivery);
  const destination =
    delivery && delivery.title + ' · ' + new Date(delivery.at).toLocaleString();
  return (
    <>
      <p>Scheduled for {new Date(event.occurrence).toLocaleString()}</p>
      {label && delivery && (
        <>
          {(delivery.occurrence !== event.occurrence ||
            delivery.at !== event.occurrence ||
            delivery.title !== event.title) && (
            <p>
              {label} · {destination}
            </p>
          )}
          <button
            aria-description={destination}
            onClick={() => jump(delivery.at)}
          >
            View in Month
          </button>
        </>
      )}
    </>
  );
}

type Area = 'agenda' | 'lights';
type TimerStart = {
  request: { op: 'timer'; seconds: number; nonce: string };
  label: string;
};

export function Household({ token, launcher }: {
  token: string;
  launcher?: React.Ref<(target: Area, ask?: boolean) => void>;
}) {
  const panel = useRef<HTMLDialogElement>(null);
  const [visible, setVisible] = useState(false);
  const [area, show] = useState<Area>('agenda');
  const [place, locate] = useState<{area:Area; id?:string | null}>();
  const [agenda, setAgenda] = useState<Agenda>();
  const [editing, edit] = useState<Entry>();
  const [view, setView] = useState<
    'agenda' | 'due' | 'month' | 'history' | 'skipped'
  >('agenda');
  const focusMonth = useRef(false);
  const [day, setDay] = useState(() => new Date());
  const whenInput = useRef<HTMLInputElement>(null);
  const lastAdd = useRef('');
  // Keep the exact reviewed packet only for this foreground Calendar visit.
  // A lost acknowledgement can arrive after the person leaves or loses access.
  const timerStart = useRef<TimerStart | undefined>(undefined);
  const [timerRetry, setTimerRetry] = useState<{
    start: TimerStart;
    ready: boolean;
  }>();
  function clearTimerRetry() {
    timerStart.current = undefined;
    setTimerRetry(undefined);
  }
  useEffect(() => {
    clearTimerRetry();
    const hide = () => {
      if (document.hidden) clearTimerRetry();
    };
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('pagehide', clearTimerRetry);
    return () => {
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('pagehide', clearTimerRetry);
    };
  }, [token]);
  const dueOnly = view === 'due';
  const dueFilter = useRef<HTMLButtonElement>(null);
  const agendaTab = useRef<HTMLButtonElement>(null);
  const skippedOnly = view === 'skipped';
  const history = view === 'history' || skippedOnly;
  const month = view === 'month';
  // Keep the actual minute across polls. During a clock change, parsing the
  // suggested wall time alone can select the earlier of two identical hours.
  const suggestedAt = useMemo(
    () => (month && !editing ? suggestedTime(day) : undefined),
    [month, editing, day],
  );
  // null requires a fresh read before exposing any more controls.
  const [lights, setLights] = useState<Lights | null>();
  const [ids, select] = useState<string[]>([]);
  const [notice, notify] = useState<Receipt>();
  const [pending, wait] = useState(false);
  const [error, report] = useState('');
  const [refused, setRefused] = useState<Partial<Record<Area, string>>>({});
  const bell = useTimerBell(token);
  const soundAvailable =
    typeof AudioContext !== 'undefined' && !!navigator.locks;
  const [count, badge] = useState(0);
  // Deadline reads may supersede a stalled Calendar list. Never supersede
  // a save or replay it when the page loses focus.
  const pendingRequest = useRef<Area | 'agenda-list' | null>(null);
  const serial = useRef({ agenda: 0, lights: 0 });
  // Several title-free ticks can share one pending save. Their replies
  // may arrive out of order, including before the save's older snapshot.
  const snapshots = useRef({ sent: 0, observed: 0 });
  const refreshAfterSave = useRef(false);
  const writingItem = useRef<unknown>(undefined);
  async function run(
    target: Area,
    data: Record<string, unknown>,
    quiet: boolean | 'deadline' = false,
  ) {
    // A deadline or remote change may request a title-free tick alongside
    // a save. Keep the save's reply, controls and errors independent.
    const alongsideSave =
      quiet === 'deadline' && pendingRequest.current === 'agenda';
    if (
      pendingRequest.current &&
      !alongsideSave &&
      (!quiet || pendingRequest.current === target)
    )
      return;
    const stamp = alongsideSave
      ? serial.current[target]
      : ++serial.current[target];
    const snapshot = target === 'agenda' ? ++snapshots.current.sent : 0;
    const deviceChange =
      target === 'lights' &&
      ['setLight', 'temperature', 'evening', 'retry'].includes(String(data.op));
    const current = () =>
      stamp === serial.current[target] &&
      (!alongsideSave || pendingRequest.current === 'agenda');
    if (alongsideSave) refreshAfterSave.current = true;
    if (!quiet) {
      if (target === 'agenda' && !['timer', 'list', 'tick'].includes(String(data.op)))
        clearTimerRetry();
      writingItem.current = data.id;
      if (target === 'agenda' && typeof data.id === 'string')
        bell.retire(data.id);
      pendingRequest.current =
        target === 'agenda' && data.op === 'list' ? 'agenda-list' : target;
      wait(true);
      report('');
      notify(undefined);
    }
    try {
      const res = await fetch('/api/' + target, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(
          target === 'lights'
            ? {
                ...data,
                revision: lights?.revision,
                address: typeof data.id === 'string' ? lights?.locations?.[data.id] : undefined,
              }
            : data,
        ),
        // Leave room for one retry within the 15-second chime window.
        signal: AbortSignal.timeout(quiet ? 5000 : 20000),
      });
      // Owner refusals can have an empty body. Retire only this panel's
      // current snapshot, including any draft and late replies for it.
      if (res.status === 401 || res.status === 403) {
        if (!current() || (snapshot && snapshot < snapshots.current.observed))
          return;
        serial.current[target]++;
        const message =
          res.status === 401
            ? expiredMessage
            : 'Access ended. Reopen this panel to check again.';
        setRefused((old) => ({ ...old, [target]: message }));
        if (target === 'agenda') {
          refreshAfterSave.current = false;
          clearTimerRetry();
          lastAdd.current = '';
          edit(undefined);
          setAgenda(undefined);
          setView('agenda');
          badge(0);
          bell.observe([], checkDeadline);
        } else {
          setLights(undefined);
          select([]);
          notify(undefined);
        }
        return;
      }
      if (quiet && !res.ok) return;
      // A timeout or server failure cannot say whether the countdown
      // started. A rejected request is final, even with an empty body.
      if (data.op === 'timer' && !res.ok) {
        if (!current()) return;
        if (res.status >= 500 || res.status === 408) return false;
        const rejected = await res.json().catch(() => null);
        if (current()) report(rejected?.error || 'Home declined the timer.');
        return;
      }
      const result = await res.json();
      if (!current()) return;
      if (!res.ok) {
        if (!quiet) report(result.error || 'Check your entry and try again.');
        return;
      }
      if (data.op !== 'tick' && !quiet) locate({area:target,id:headerLocation(res)});
      if (data.op !== 'tick')
        setRefused((old) =>
          old[target] ? { ...old, [target]: undefined } : old,
        );
      if (target === 'agenda') {
        if (snapshot > snapshots.current.observed) {
          snapshots.current.observed = snapshot;
          bell.observe(
            data.op === 'tick'
              ? [...(result.timers ?? []), ...(result.reminders ?? [])].filter(
                  (item) => !alongsideSave || item.id !== writingItem.current,
                )
              : result.items.filter((item: Entry) => item.kind === 'reminder'),
            checkDeadline,
          );
          badge(data.op === 'tick' ? result.count : result.due.length);
        }
        if (data.op !== 'tick') {
          setAgenda(result);
          // Home applies day rules on save. Only snoozes retain the
          // original occurrence when the date changes.
          const movedId = data.op === 'add' ? result.savedId
            : data.op === 'snooze' || data.op === 'edit' ? data.id : undefined;
          if (month && movedId) {
            const saved = result.items.find(
              (item: Entry) =>
                item.id === movedId &&
                (data.op !== 'snooze' || item.occurrence === data.occurrence),
            );
            if (saved) {
              focusMonth.current = true;
              setDay(new Date(saved.at));
            }
          }
        }
      } else {
        // Check before publishing the snapshot. In particular, a failed
        // row alone cannot authorize retrying an unselected light.
        if (!validSnapshot(result)) throw new Error('Invalid device list');
        const confirmation = receipt(data, result, lights ?? undefined);
        // The owner advances the revision on every completed write.
        // A cached observation cannot confirm a new command.
        if (
          deviceChange &&
          (!lights || !result.connected || result.revision <= lights.revision || !confirmation)
        )
          throw new Error('Invalid device result');
        setLights(result);
        notify(confirmation);
        // The same entity IDs may now refer to different appliances.
        // Like the phones, retire unsent choices with the reviewed inventory.
        // Evening retries are a separate list supplied by Home.
        select([]);
      }
      return true;
    } catch (error) {
      if (
        target === 'lights' &&
        current() &&
        (deviceChange || lights?.connected)
      ) {
        setLights(null);
        select([]);
        notify(undefined);
        report(
          deviceChange
            ? 'Change unconfirmed. Refresh to check the device.'
            : 'Device states unavailable. Refresh to check again.',
        );
        return;
      }
      // A failed transport can be retried for discovery. A refusal or a
      // superseded response must not trigger a new request.
      if (
        quiet &&
        target === 'agenda' &&
        stamp === serial.current.agenda &&
        snapshot > snapshots.current.observed &&
        (error instanceof TypeError ||
          (error instanceof DOMException && error.name === 'TimeoutError'))
      )
        return false;
      if (!quiet && stamp === serial.current[target] && data.op === 'timer')
        return false;
      if (!quiet && stamp === serial.current[target])
        report(
          'Reconnect to Home and check the latest state before trying again.',
        );
    } finally {
      if (!quiet) {
        pendingRequest.current = null;
        writingItem.current = undefined;
        wait(false);
        if (refreshAfterSave.current && stamp === serial.current[target]) {
          refreshAfterSave.current = false;
          void poll();
        }
      }
    }
  }
  async function startTimer(start: TimerStart) {
    if (document.hidden || !panel.current?.open || pendingRequest.current) return;
    timerStart.current = start;
    setTimerRetry(undefined);
    const saved = await run('agenda', start.request);
    if (timerStart.current !== start) return;
    if (saved === false) setTimerRetry({ start, ready: false });
    else clearTimerRetry();
  }
  async function refreshTimer(start: TimerStart) {
    if (document.hidden || timerStart.current !== start) return;
    const fresh = await run('agenda', { op: 'list' });
    if (fresh && timerStart.current === start)
      setTimerRetry({ start, ready: true });
  }
  async function checkDeadline() {
    if (pendingRequest.current === 'agenda' && bell.active())
      return run('agenda', { op: 'tick', alerts: true }, 'deadline');
    return poll();
  }
  async function poll() {
    if (document.hidden && !bell.active()) return;
    const list =
      !document.hidden &&
      panel.current?.open &&
      panel.current.dataset.area === 'agenda';
    return run(
      'agenda',
      list
        ? { op: 'list' }
        : { op: 'tick', ...(bell.active() ? { alerts: true } : {}) },
      true,
    );
  }
  useEffect(() => {
    const timer = setInterval(poll, 15000);
    document.addEventListener('visibilitychange', poll);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', poll);
      serial.current.agenda++;
      serial.current.lights++;
    };
  }, [token]);
  useEffect(() => {
    if (!bell.enabled) {
      void poll();
      return;
    }
    let retired = false;
    let retry: number | undefined;
    const stop = watchCalendar(token, async () => {
      // This signal carries no deadline. Losing the discovery read could
      // otherwise leave a short timer unarmed until the 15-second poll.
      window.clearTimeout(retry);
      const read = checkDeadline();
      const sent = snapshots.current.sent;
      const current = () =>
        !retired && bell.active() && snapshots.current.sent === sent;
      if ((await read) !== false || !current()) return;
      retry = window.setTimeout(() => {
        if (current()) void checkDeadline();
      }, 1000);
    });
    return () => {
      retired = true;
      window.clearTimeout(retry);
      stop();
    };
  }, [token, bell.enabled]);
  // Tasks and events have no bell. Refresh the foreground list when one
  // comes due before the next regular poll, without changing any alert state.
  useEffect(() => {
    if (!visible || area !== 'agenda' || !agenda) return;
    const now = Date.now();
    let next = now + 15000;
    for (const item of agenda.items) {
      if (!item.due && item.kind !== 'reminder' && item.at > now)
        next = Math.min(next, item.at);
    }
    if (next === now + 15000) return;
    const timeout = window.setTimeout(
      () => {
        if (!document.hidden && !pendingRequest.current) void poll();
      },
      next - now + 30,
    );
    return () => window.clearTimeout(timeout);
  }, [token, visible, area, agenda]);
  const askOnOpen = useRef(false);
  function open(target: Area, ask = false) {
    askOnOpen.current = ask;
    setVisible(true);
    locate(undefined);
    show(target);
    focusMonth.current = false;
    setView('agenda');
    setDay(new Date());
    if (!panel.current?.open) panel.current?.showModal();
    void run(target, { op: target === 'agenda' ? 'list' : 'status' });
  }
  useImperativeHandle(launcher, () => (target, ask) => {
    if (!pending) open(target, ask);
  });
  function act(op: string, item: Entry) {
    void run('agenda', {
      op,
      id: item.id,
      occurrence: item.occurrence,
      revision: item.revision,
      ...(op === 'snooze' ? { seconds: 600 } : {}),
    });
  }
  const dueItems = agenda?.items.filter((item) => item.due);
  // A save temporarily disables the fieldset, so wait for the enabled
  // render before returning keyboard focus from the disappearing last row.
  useEffect(() => {
    if (visible && !pending && dueOnly && dueItems?.length === 0)
      dueFilter.current?.focus();
  }, [visible, pending, dueOnly, dueItems?.length]);
  const skipped = history
    ? agenda?.history.filter((event) => event.state === 'skipped')
    : undefined;
  const upcoming = new Map(agenda?.items.map((item) => [item.id, item]));
  const rows = history
    ? skippedOnly
      ? skipped
      : agenda?.history
    : month
      ? agenda?.items.filter((item) => sameDay(new Date(item.at), day))
      : dueOnly
        ? dueItems
        : agenda?.items;
  function selectDay(date: Date) {
    setDay(date);
    // Keep a draft's clock time when picking another date.
    const input = whenInput.current;
    if (input)
      input.value = input.value
        ? localValue(date.getTime()).slice(0, 10) + input.value.slice(10)
        : localValue(suggestedTime(date));
  }
  const thermostats = lights?.thermostats ?? [];
  const retry = lights && retryLights(lights);
  const names = new Map<string, number>();
  const devices = [...(lights?.lights ?? []), ...thermostats];
  const identifiers = new Set(devices.map((device) => device.id));
  for (const device of devices)
    names.set(
      device.name.toLowerCase(),
      (names.get(device.name.toLowerCase()) ?? 0) + 1,
    );
  const label = (device: Lamp) => {
    const key = device.name.toLowerCase();
    return (names.get(key) ?? 0) > 1 ||
      (identifiers.has(key) && key !== device.id)
      ? device.name + ' (' + device.id + ')'
      : device.name;
  };
  return (
    <>
      <button
        className="devices"
        disabled={pending}
        onClick={() => open('agenda')}
      >
        <ToolIcon name="calendar" label="Calendar" />
        <span className="tool-state" aria-live="polite">{count ? ' · ' + count + ' due' : ''}</span>
      </button>
      <button
        className="devices"
        disabled={pending}
        onClick={() => open('lights')}
      >
        <ToolIcon name="smart" label="Smart Home" />
      </button>
      <dialog
        className="connections household"
        data-area={area}
        ref={panel}
        aria-labelledby="household-title"
        onClose={() => {
          setVisible(false);
          clearTimerRetry();
          edit(undefined);
          panel.current?.querySelectorAll('form').forEach((form) => {
            delete form.dataset.creationId;
            lastAdd.current = '';
            form.reset();
          });
          report('');
          notify(undefined);
        }}
      >
        <div className="atlas-title">
          <h2 id="household-title">
            {area === 'agenda' ? 'Calendar' : 'Smart Home'}
          </h2>
          {visible && place?.area === area && !refused[area] &&
            <GyroButton title={area === 'agenda' ? 'Calendar' : 'Smart Home'} area={area} location={place.id} />}
          <button onClick={() => panel.current?.close()}>Back</button>
        </div>
        {(refused[area] || error) && <p role="alert">{refused[area] || error}</p>}
        {pending && <p role="status">Checking…</p>}
        <fieldset disabled={pending}>
          {area === 'agenda' ? (
            <>
              {!editing && (
                <div className="actions calendar-tabs">
                  <button
                    ref={agendaTab}
                    aria-pressed={view === 'agenda' || dueOnly}
                    onClick={() => setView('agenda')}
                  >
                    Agenda
                  </button>
                  <button
                    aria-pressed={month}
                    onClick={() => {
                      focusMonth.current = false;
                      setView('month');
                    }}
                  >
                    Month
                  </button>
                  <button
                    aria-pressed={history}
                    onClick={() => setView('history')}
                  >
                    Activity
                  </button>
                  {soundAvailable && (
                    <button
                      aria-pressed={bell.enabled}
                      aria-describedby="alert-help"
                      onClick={() => {
                        report('');
                        void bell
                          .toggle()
                          .catch((error) =>
                            report(
                              error?.message === 'busy'
                                ? 'Alert sound is already on in another tab.'
                                : 'Sound unavailable. Alerts will stay visual.',
                            ),
                          );
                      }}
                    >
                      Alert sound
                    </button>
                  )}
                </div>
              )}
              {!editing && soundAvailable && (
                <p id="alert-help">
                  Timers and reminders can chime while this tab is open, even in
                  the background.
                </p>
              )}
              {!editing &&
                (dueOnly || (view === 'agenda' && !!dueItems?.length)) && (
                  <button
                    ref={dueFilter}
                    onClick={() => {
                      if (!dueItems?.length) agendaTab.current?.focus();
                      setView(dueOnly ? 'agenda' : 'due');
                    }}
                  >
                    {dueOnly
                      ? 'Show all'
                      : 'Show due (' + dueItems?.length + ')'}
                  </button>
                )}
              {history && !editing && (skippedOnly || !!skipped?.length) && (
                <div>
                  <button
                    onClick={() => setView(skippedOnly ? 'history' : 'skipped')}
                  >
                    {skippedOnly
                      ? 'Show all activity'
                      : 'Show skipped (' + skipped?.length + ')'}
                  </button>
                  {skippedOnly && (
                    <p>
                      Home skipped these occurrences because they were more than
                      a minute late. Only recent activity is kept.
                    </p>
                  )}
                </div>
              )}
              {month && !editing && (
                <CalendarMonth
                  focusDay={focusMonth}
                  date={day}
                  select={selectDay}
                  items={agenda?.items ?? []}
                />
              )}
              {visible && agenda && view === 'agenda' && !editing && timerRetry && (
                <section aria-label="Unconfirmed timer">
                  <p role="status">
                    Timer start unconfirmed · {timerRetry.start.label}.{' '}
                    {timerRetry.ready
                      ? 'Check the timers below. If yours is there, clear the retry. Otherwise retry to start it now.'
                      : 'Refresh Calendar before trying again.'}
                  </p>
                  <div className="actions">
                    {timerRetry.ready ? (
                      <button
                        onClick={() => {
                          if (timerStart.current === timerRetry.start)
                            void startTimer(timerRetry.start);
                        }}
                      >
                        Retry timer
                      </button>
                    ) : (
                      <button onClick={() => void refreshTimer(timerRetry.start)}>
                        Refresh Calendar
                      </button>
                    )}
                    <button onClick={clearTimerRetry}>Clear retry</button>
                  </div>
                </section>
              )}
              {visible && !pending && agenda && view === 'agenda' && !editing && !timerRetry && (
                <GyroRequest
                  askOnOpen={askOnOpen}
                  startTimer={(seconds, label) =>
                    void startTimer({
                      label,
                      request: {
                        op: 'timer',
                        seconds,
                        nonce:
                          Date.now() +
                          '-' +
                          crypto.getRandomValues(new Uint32Array(1))[0],
                      },
                    })
                  }
                />
              )}
              {!history && agenda && (
                <details
                  key={editing?.id ?? 'new'}
                  open={editing ? true : undefined}
                  onToggle={(e) => {
                    if (editing && !e.currentTarget.open) edit(undefined);
                  }}
                >
                  <summary>
                    {editing
                      ? 'Edit ' + editing.kind
                      : 'New reminder, task or event'}
                  </summary>
                  {editing && (
                    <p>
                      This changes the current item and any future repeats.
                      Earlier activity stays in Calendar.
                    </p>
                  )}
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      const form = e.currentTarget;
                      const data = new FormData(form);
                      const when = String(data.get('at'));
                      const at =
                        suggestedAt !== undefined && localValue(suggestedAt) === when
                          ? suggestedAt
                          : new Date(when).getTime();
                      if (!Number.isFinite(at) || localValue(at) !== when) {
                        report('Choose a valid local time.');
                        return;
                      }
                      // Unchanged edits preserve the owner's exact instant,
                      // including seconds, snoozes and the repeated DST hour.
                      const unchanged = editing && localValue(editing.at) === when;
                      data.delete('at');
                      // One save receipt per draft, even if the owner committed
                      // the first request but its response never arrived.
                      if (!editing) {
                        form.dataset.creationId ??=
                          Date.now() +
                          '-' +
                          crypto.getRandomValues(new Uint32Array(1))[0];
                      }
                      const change = editing
                        ? {
                            op: 'edit',
                            id: editing.id,
                            occurrence: editing.occurrence,
                            revision: editing.revision,
                            ...(unchanged ? {} : { at }),
                          }
                        : {
                            op: 'add',
                            at,
                            creationId: form.dataset.creationId,
                          };
                      const draft = { ...Object.fromEntries(data), ...change };
                      const add = editing ? '' : JSON.stringify(draft);
                      // A receipt can arrive after the minute has passed.
                      // Only an exact retry can reuse that creation ID then.
                      if ((month || editing) && !unchanged && at <= Date.now() &&
                          (!add || add !== lastAdd.current)) {
                        report('Choose a future time.');
                        return;
                      }
                      lastAdd.current = add;
                      if (await run('agenda', draft)) {
                        if (dueOnly) setView('agenda');
                        edit(undefined);
                        delete form.dataset.creationId;
                        lastAdd.current = '';
                        form.reset();
                        form.closest('details')?.removeAttribute('open');
                      }
                    }}
                  >
                    <label>
                      Title
                      <input
                        required
                        name="title"
                        maxLength={160}
                        autoFocus={!!editing}
                        defaultValue={editing?.title}
                      />
                    </label>
                    <label>
                      Type
                      <select
                        name="kind"
                        disabled={!!editing}
                        defaultValue={editing?.kind}
                      >
                        <option value="reminder">Reminder</option>
                        <option value="task">Task</option>
                        <option value="event">Event</option>
                      </select>
                    </label>
                    <label>
                      When
                      <input
                        ref={whenInput}
                        type="datetime-local"
                        required
                        name="at"
                        defaultValue={
                          editing
                            ? localValue(editing.at)
                            : suggestedAt !== undefined
                              ? localValue(suggestedAt)
                              : ''
                        }
                      />
                    </label>
                    <label>
                      Repeat
                      <select name="repeat" defaultValue={editing?.repeat}>
                        <option value="none">Once</option>
                        <option value="daily">Daily</option>
                        <option value="weekly">Weekly</option>
                      </select>
                    </label>
                    <label>
                      Days
                      <select
                        name="condition"
                        defaultValue={editing?.condition}
                      >
                        <option value="always">All days</option>
                        <option value="weekdays">Weekdays</option>
                        <option value="weekends">Weekends</option>
                      </select>
                    </label>
                    <label>
                      If Home was off
                      <select name="missed" defaultValue={editing?.missed}>
                        <option value="latest">Show the latest reminder</option>
                        <option value="skip">Skip after one minute</option>
                      </select>
                    </label>
                    <p>
                      Home shows a reminder in the app. Times follow this
                      computer’s clock.
                    </p>
                    <button>{editing ? 'Save changes' : 'Save'}</button>
                    {editing && (
                      <button
                        type="button"
                        onClick={() => {
                          edit(undefined);
                          report('');
                          void run('agenda', { op: 'list' });
                        }}
                      >
                        Discard changes
                      </button>
                    )}
                  </form>
                </details>
              )}
              {!editing && rows?.length === 0 && (
                <p>
                  {history
                    ? skippedOnly
                      ? 'No recent skipped items.'
                      : 'No activity yet.'
                    : month
                      ? 'No items on this day.'
                      : dueOnly
                        ? 'Nothing due right now.'
                        : 'No upcoming items.'}
                </p>
              )}
              {!editing &&
                rows?.map((item) => (
                  <section key={item.id + '-' + item.occurrence}>
                    <strong>{item.title}</strong>{' '}
                    {item.timerSeconds && <Countdown at={item.at} />}
                    <p>
                      {item.kind} · {new Date(item.at).toLocaleString()} ·{' '}
                      {history
                        ? item.state
                        : item.due
                          ? 'Due'
                          : item.repeat === 'none'
                            ? 'Once'
                            : item.repeat}
                    </p>
                    {!history && item.at !== item.occurrence && (
                      <p>
                        Originally scheduled for{' '}
                        {new Date(item.occurrence).toLocaleString()}
                      </p>
                    )}
                    {history && (
                      <ActivityDate
                        event={item}
                        delivery={upcoming.get(item.id)}
                        jump={(at) => {
                          focusMonth.current = true;
                          setDay(new Date(at));
                          setView('month');
                        }}
                      />
                    )}
                    {!history && (
                      <div className="actions">
                        {!item.timerSeconds && (
                          <button
                            aria-label={'Edit ' + item.title}
                            onClick={() => {
                              report('');
                              if (dueOnly) setView('agenda');
                              edit(item);
                            }}
                          >
                            Edit
                          </button>
                        )}
                        {(item.due || item.kind === 'task') && (
                          <button
                            onClick={() =>
                              act(
                                item.kind === 'task' ? 'complete' : 'dismiss',
                                item,
                              )
                            }
                          >
                            {item.kind === 'task' ? 'Complete' : 'Dismiss'}
                          </button>
                        )}
                        {item.due && (
                          <button onClick={() => act('snooze', item)}>
                            Snooze 10 min
                          </button>
                        )}
                        <button onClick={() => act('cancel', item)}>
                          {item.repeat === 'none' ? 'Cancel' : 'Cancel series'}
                        </button>
                      </div>
                    )}
                  </section>
                ))}
            </>
          ) : refused.lights ? null : lights === null ? (
            <button onClick={() => void run('lights', { op: 'refresh' })}>
              Refresh
            </button>
          ) : lights?.connected ? (
            <>
              <div className="actions">
                <button onClick={() => void run('lights', { op: 'refresh' })}>
                  Refresh
                </button>
                <button
                  onClick={() => void run('lights', { op: 'disconnect' })}
                >
                  Disconnect
                </button>
              </div>
              {notice && !notice.id && <p role="status">{notice.text}</p>}
              {lights.failedIds.length > 0 && !retry && (
                <p>
                  Refresh Smart Home to check unavailable lights before retrying.
                </p>
              )}
              {visible &&
                !pending &&
                (thermostats.length > 0 || lights.lights.length > 0) && (
                  <GyroRequest
                    askOnOpen={askOnOpen}
                    devices={thermostats}
                    lamps={lights.lights}
                    label={label}
                    switchLamp={(id, on) =>
                      void run('lights', { op: 'setLight', id, on })
                    }
                    set={(id, target) =>
                      void run('lights', { op: 'temperature', id, target })
                    }
                  />
                )}
              {thermostats.length > 0 && (
                <>
                  <h3>Thermostats</h3>
                  {thermostats.map((device) => (
                    <ThermostatControl
                      key={lights.revision + ':' + device.id}
                      device={device}
                      name={label(device)}
                      notice={
                        notice?.id === device.id ? notice.text : undefined
                      }
                      set={(target) =>
                        void run('lights', {
                          op: 'temperature',
                          id: device.id,
                          target,
                        })
                      }
                    />
                  ))}
                </>
              )}
              {lights.lights.length > 0 ? (
                <>
                  <h3>Lights</h3>
                  <p>
                    Evening turns on selected lights. Compatible lamps use 35%
                    brightness and warm white.
                  </p>
                  {retry && (
                    <>
                      <p id="evening-retry">
                        Retry applies Evening to{' '}
                        {new Intl.ListFormat('en').format(retry.map(label))}.
                      </p>
                      <button
                        aria-describedby="evening-retry"
                        onClick={() => void run('lights', { op: 'retry' })}
                      >
                        Retry failed lights
                      </button>
                    </>
                  )}
                  {lights.lights.map((light) => {
                    const name = label(light);
                    const selected = ids.includes(light.id);
                    const on = light.state === 'on';
                    return (
                      <section key={light.id} aria-label={name}>
                        <strong>{name}</strong>
                        <div className="actions">
                          <span>{light.state}</span>
                          <button
                            role="switch"
                            aria-label={name}
                            aria-checked={on}
                            disabled={!on && light.state !== 'off'}
                            className="primary"
                            onClick={() =>
                              void run('lights', {
                                op: 'setLight',
                                id: light.id,
                                on: !on,
                              })
                            }
                          >
                            {on ? 'Turn off' : 'Turn on'}
                          </button>
                        </div>
                        {notice?.id === light.id ? (
                          <p role="status">{notice.text}</p>
                        ) : (
                          light.failed && <p>Unconfirmed. Refresh to check.</p>
                        )}
                        <label>
                          <input
                            type="checkbox"
                            aria-label={'Include ' + name + ' in Evening'}
                            checked={selected}
                            disabled={
                              !available(light) ||
                              (!selected && ids.length >= 16)
                            }
                            onChange={(e) =>
                              select(
                                e.target.checked
                                  ? [...ids, light.id]
                                  : ids.filter((id) => id !== light.id),
                              )
                            }
                          />
                          Include in Evening
                        </label>
                      </section>
                    );
                  })}
                  <button
                    className="primary"
                    disabled={!ids.length}
                    onClick={() => void run('lights', { op: 'evening', ids })}
                  >
                    Run Evening ({ids.length})
                  </button>
                </>
              ) : (
                !thermostats.length && <p>No lights or thermostats found.</p>
              )}
            </>
          ) : (
            <form
              autoComplete="off"
              onSubmit={(e) => {
                e.preventDefault();
                const form = e.currentTarget;
                const data = new FormData(form);
                form.reset();
                void run('lights', {
                  op: 'inspect',
                  endpoint: data.get('endpoint'),
                  token: data.get('token'),
                });
              }}
            >
              <p>
                Connect Home Assistant for this Home session. Use a trusted
                network. HTTP sends the token unencrypted.
              </p>
              <label>
                Local address
                <input
                  name="endpoint"
                  type="url"
                  placeholder="https://192.168.1.10:8123"
                  required
                />
              </label>
              <label>
                Access token
                <input
                  name="token"
                  type="password"
                  autoComplete="off"
                  required
                  maxLength={4096}
                />
              </label>
              <button>Check lights and thermostats</button>
            </form>
          )}
        </fieldset>
      </dialog>
    </>
  );
}
