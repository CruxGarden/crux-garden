import { useEffect, useRef, useState } from 'react';

type Timer = { id: string; at: number; due: boolean };

// Same short, soft bell as Qt Home. Produce samples only on a confirmed alert.
function ring(audio: AudioContext) {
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

export function useTimerBell(token: string) {
  const audio = useRef<AudioContext | null>(null);
  const armed = useRef(new Map<string, number>());
  const deadline = useRef<number | undefined>(undefined);
  const [enabled, setEnabled] = useState(false);

  useEffect(() => {
    setEnabled(false);
    function visibility() {
      if (document.hidden) {
        armed.current.clear();
        window.clearTimeout(deadline.current);
      }
    }
    document.addEventListener('visibilitychange', visibility);
    return () => {
      document.removeEventListener('visibilitychange', visibility);
      window.clearTimeout(deadline.current);
      armed.current.clear();
      void audio.current?.close();
      audio.current = null;
    };
  }, [token]);

  async function toggle() {
    if (audio.current) {
      void audio.current.close();
      audio.current = null;
      setEnabled(false);
      return;
    }
    const context = new AudioContext();
    audio.current = context;
    try {
      await context.resume();
      if (audio.current !== context) return;
      // Do not play a delayed response for a timer that finished while muted.
      const now = Date.now();
      for (const [id, at] of armed.current)
        if (at <= now) armed.current.delete(id);
      setEnabled(true);
    } catch (error) {
      if (audio.current !== context) return;
      audio.current = null;
      void context.close();
      throw error;
    }
  }

  function observe(timers: Timer[], refresh: () => void) {
    window.clearTimeout(deadline.current);
    if (document.hidden) return;
    const now = Date.now();
    const next = new Map<string, number>();
    let notify = false;
    for (const timer of timers) {
      const tracked = armed.current.get(timer.id) === timer.at;
      if (!timer.due) {
        if (timer.at > now || tracked) next.set(timer.id, timer.at);
      } else if (tracked && now >= timer.at && now - timer.at <= 15000) {
        notify = true;
      }
    }
    armed.current = next;
    // A local deadline requests an authoritative read. A cancelled timer
    // cannot fire simply because its former deadline passed.
    if (next.size) {
      const delay = Math.min(...next.values()) - now;
      deadline.current = window.setTimeout(refresh, Math.max(250, delay));
    }
    if (notify && audio.current) {
      try {
        ring(audio.current);
      } catch {
        // A missing output device must not make a saved timer look like a failed request.
        void audio.current.close();
        audio.current = null;
        setEnabled(false);
      }
    }
  }

  return { enabled, toggle, observe };
}
