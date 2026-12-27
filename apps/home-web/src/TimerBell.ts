import { useEffect, useRef, useState } from 'react';

type Timer = { id: string; at: number; due: boolean };
type Deadline = Pick<Timer, 'id' | 'at'>;

// Same short, soft bell as Qt Home. Produce samples only on a confirmed alert.
export function ringBell(audio: AudioContext) {
  if (audio.state !== 'running') return;
  const rate = audio.sampleRate;
  const buffer = audio.createBuffer(1, Math.floor(rate * 1.5), rate);
  const samples = buffer.getChannelData(0);
  for (let i = 0; i < samples.length; i++) {
    const t = i / rate;
    const phase = 2 * Math.PI * t;
    const fall = Math.exp(-2.9 * t);
    const tail = Math.min(1, ((samples.length - 1 - i) * 5) / rate);
    const note =
      Math.sin(523.25 * phase) +
      0.26 * Math.sin(784 * phase) +
      0.09 * fall * Math.sin(1048 * phase);
    samples[i] =
      (5100 / 32768) * (1 - Math.exp(-38 * t)) ** 2 * fall * tail * note;
  }
  const source = audio.createBufferSource();
  source.buffer = buffer;
  source.connect(audio.destination);
  source.start();
}

// A signal is never permission to ring. It just asks for a fresh read.
// Keep ordinary polling as a fallback if the browser suspends the stream.
export function watchCalendar(token: string, refresh: () => void) {
  const connection = new AbortController();
  const { signal } = connection;
  let retry: number | undefined;
  let nextRecovery = 0;
  async function listen() {
    let subscribed = false;
    try {
      const response = await fetch('/api/agenda/changes', {
        headers: { Authorization: 'Bearer ' + token },
        signal,
      });
      if (response.status === 401 || response.status === 403) return;
      if (response.ok && response.body) {
        const reader = response.body.getReader();
        while (!(await reader.read()).done) {
          if (signal.aborted) return;
          subscribed = true;
          refresh();
        }
      }
    } catch {
      // A lost connection and an intentional mute both interrupt the read.
    }
    if (signal.aborted) return;
    // A short timer can start and finish between ordinary polls. Home
    // signals a fresh read on subscription. Allow one quick reconnect
    // per poll interval when an established stream ends, even on EOF.
    const now = performance.now();
    const recover = subscribed && now >= nextRecovery;
    if (recover) nextRecovery = now + 15000;
    retry = window.setTimeout(listen, recover ? 1000 : 15000);
  }
  void listen();
  return () => {
    window.clearTimeout(retry);
    connection.abort();
  };
}

export function useTimerBell(token: string) {
  const audio = useRef<AudioContext | null>(null);
  const armed = useRef(new Map<string, number>());
  const eligible = useRef(new Map<string, Deadline>());
  const listeningSince = useRef(0);
  const deadline = useRef<number | undefined>(undefined);
  const [enabled, setEnabled] = useState(false);

  const release = useRef<(() => void) | null>(null);

  function active() {
    return release.current !== null;
  }

  function stop() {
    eligible.current.clear();
    release.current?.();
    release.current = null;
    void audio.current?.close();
    audio.current = null;
    setEnabled(false);
  }

  useEffect(() => {
    function visibility() {
      if (document.hidden && !active()) {
        armed.current = new Map();
        window.clearTimeout(deadline.current);
      }
    }
    function retire() {
      stop();
      armed.current = new Map();
      window.clearTimeout(deadline.current);
    }
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pagehide', retire);
    return () => {
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pagehide', retire);
      retire();
    };
  }, [token]);

  async function toggle() {
    if (audio.current) return stop();
    // Start during the user gesture, but never play without owning the
    // per-origin sound lock. No Calendar data goes to another tab.
    const context = new AudioContext();
    audio.current = context;
    try {
      await context.resume();
      if (audio.current !== context) return;
      await navigator.locks.request(
        'home-calendar-sound',
        { ifAvailable: true },
        async (lock) => {
          if (audio.current !== context) return;
          if (!lock) throw new Error('busy');
          const now = Date.now();
          listeningSince.current = now;
          for (const [id, at] of armed.current)
            if (at <= now) armed.current.delete(id);
          await new Promise<void>((resolve) => {
            release.current = resolve;
            setEnabled(true);
          });
        },
      );
    } catch (error) {
      if (audio.current !== context) return;
      stop();
      throw error;
    }
  }

  // A Web Lock only coordinates tabs in this browser profile. Ask the
  // running owner to arbitrate between profiles and the native Home window.
  async function claim(context: AudioContext, deadlines: Deadline[]) {
    if (context.state !== 'running') return;
    let approved: number[];
    try {
      const reply = await fetch('/api/agenda', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ op: 'chime', deadlines }),
        signal: AbortSignal.timeout(5000),
      });
      if (!reply.ok) return;
      const result = await reply.json();
      if (result.play !== true) return;
      // The desktop may have claimed some of these deadlines already.
      // Keep the owner's exact subset through any later cancellation.
      approved =
        deadlines.length > 1 ? result.approvedAt : deadlines.map((d) => d.at);
      if (!Array.isArray(approved)) return;
    } catch {
      // A lost acknowledgement may already have consumed the chime.
      return;
    }
    const now = Date.now();
    if (
      active() &&
      audio.current === context &&
      deadlines.some(
        (d) =>
          eligible.current.get(d.id) === d &&
          approved.includes(d.at) &&
          now >= d.at &&
          now - d.at <= 15000,
      )
    ) {
      try {
        ringBell(context);
      } catch {
        stop();
      }
    }
  }

  function observe(
    timers: Timer[],
    refresh: () => Promise<boolean | undefined>,
  ) {
    window.clearTimeout(deadline.current);
    if (document.hidden && !active()) return;
    const now = Date.now();
    const next = new Map<string, number>();
    const due: Deadline[] = [];
    const confirmed = new Map<string, Deadline>();
    for (const timer of timers) {
      const tracked = armed.current.get(timer.id) === timer.at;
      if (!timer.due) {
        // A pending reply may cross a short remote timer's deadline.
        // Check again only if this tab already held the sound lock then.
        const late =
          active() &&
          timer.at > listeningSince.current &&
          now - timer.at <= 15000;
        if (timer.at > now || tracked || late) next.set(timer.id, timer.at);
      } else if (now >= timer.at && now - timer.at <= 15000) {
        // Keep a delayed approval only while every newer snapshot still
        // shows this delivery. A later reappearance needs a fresh claim.
        const prior = eligible.current.get(timer.id);
        if (tracked) {
          const delivery = { id: timer.id, at: timer.at };
          confirmed.set(timer.id, delivery);
          due.push(delivery);
        } else if (prior?.at === timer.at) confirmed.set(timer.id, prior);
      }
    }
    eligible.current = confirmed;
    armed.current = next;
    // A deadline only requests a read. After one lost retry, keep checking
    // later reminders even when a pending save blocks ordinary polling.
    function schedule(after: number) {
      let at = Infinity;
      for (const time of next.values())
        if (time > after) at = Math.min(at, time);
      const delay = at - Date.now();
      if (delay >= 2_147_483_647) return; // Long reminders use the regular poll.
      deadline.current = window.setTimeout(
        async () => {
          // On wake a single read covers all deadlines already crossed.
          const through = Math.max(at, Date.now());
          if ((await refresh()) || armed.current !== next) return;
          deadline.current = window.setTimeout(async () => {
            if (!(await refresh()) && armed.current === next) schedule(through);
          }, 1000);
        },
        Math.max(250, delay),
      );
    }
    schedule(0);
    if (due.length && active() && audio.current) void claim(audio.current, due);
  }

  function retire(id: string) {
    eligible.current.delete(id);
  }

  return { enabled, active, toggle, observe, retire };
}
