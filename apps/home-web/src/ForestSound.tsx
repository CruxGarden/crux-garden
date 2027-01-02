import { useEffect, useRef, useState } from 'react';
import balances from '../../home-scene/lighting.json';
import type { lightingAt } from './Plasma';
import type { Weather } from './Weather';

export const channels = ['air', 'water', 'leaves', 'rain', 'wildlife'] as const;
type Channel = typeof channels[number];
type Sky = ReturnType<typeof lightingAt>;
export type Trims = Partial<Record<Channel, number>> & { rareCalls?: boolean };

export function levels(sky: Sky, weather: Weather, trims: Trims) {
  const from = balances[sky.first].forest;
  const to = balances[sky.last].forest;
  const wet = weather === 'Rain' || weather === 'Storm';
  const gain = [weather === 'Storm' ? 1.28 : 1, wet ? .44 : 1, wet ? .58 : 1,
    wet ? 1 : 0, wet ? 0 : 1];
  return channels.map((key, i) => sky.blend(from[i]!, to[i]!) * gain[i]! *
    (weather === 'Snow' ? .36 : 1) * (trims[key] ?? 100) / 100);
}

// Playback belongs to this tab. A profile edit on another device must never
// start audio. Only the mix is shared with the owner's other displays.
export function useForestSound({ sky, weather, trims, paused, busy, save }: {
  sky: Sky; weather: Weather; trims: Trims; paused: boolean; busy: boolean;
  save: (change: Trims) => void;
}) {
  const live = useRef<AudioContext | null>(null);
  const [playing, play] = useState(false);
  const [error, warn] = useState(false);
  const [calling, call] = useState(true);
  const [gains, connect] = useState<GainNode[]>([]);
  const stop = () => {
    const old = live.current;
    live.current = null;
    if (old) void old.close();
    play(false);
    connect([]);
  };
  useEffect(() => () => { void live.current?.close(); live.current = null; }, []);
  useEffect(() => {
    if (!playing) return;
    const interrupt = () => { if (document.hidden) stop(); };
    document.addEventListener('visibilitychange', interrupt);
    window.addEventListener('pagehide', stop);
    document.addEventListener('play', stop, true);
    if (paused || document.hidden) stop();
    return () => {
      document.removeEventListener('visibilitychange', interrupt);
      window.removeEventListener('pagehide', stop);
      document.removeEventListener('play', stop, true);
    };
  }, [playing, paused]);
  useEffect(() => {
    if (!gains.length) { call(true); return; }
    const delay = calling ? 6500 : (45000 + Math.random() * 110000) * (trims.rareCalls ? 3 : 1);
    const timer = window.setTimeout(() => call(!calling), delay);
    return () => clearTimeout(timer);
  }, [calling, gains, trims.rareCalls]);
  useEffect(() => {
    const targets = levels(sky, weather, trims);
    if (!calling) targets[channels.indexOf('wildlife')] = 0;
    gains.forEach(({ gain }, i) => gain.setTargetAtTime(.8 * targets[i]!,
      live.current?.currentTime ?? 0, .32));
  }, [sky, weather, trims, gains, calling]);
  async function start() {
    if (live.current || paused) return;
    warn(false);
    let context: AudioContext | undefined;
    try {
      const engine = context = live.current = new AudioContext();
      play(true);
      await engine.resume();
      const buffers = await Promise.all(channels.map(async name => {
        const response = await fetch('/forest/' + name + '.wav');
        if (!response.ok) throw Error();
        return engine.decodeAudioData(await response.arrayBuffer());
      }));
      if (live.current !== engine) return;
      const at = engine.currentTime + .05;
      connect(buffers.map(buffer => {
        const source = engine.createBufferSource();
        source.buffer = buffer;
        source.loop = true;
        const volume = engine.createGain();
        volume.gain.value = 0;
        source.connect(volume).connect(engine.destination);
        source.start(at);
        return volume;
      }));
    } catch {
      if (context && context !== live.current) return;
      stop();
      warn(true);
    }
  }
  return <section aria-label="Forest">
    <button type="button" disabled={paused} aria-pressed={playing}
      onClick={playing ? stop : () => void start()}>Ambient sound</button>
    {error && <span role="alert">Sound unavailable</span>}
    {playing && channels.map(key => <label key={key}>
      {key[0]!.toUpperCase() + key.slice(1)}
      <select disabled={busy} value={trims[key] ?? 100}
        onChange={e => save({ [key]: Number(e.currentTarget.value) })}>
        {[0, 25, 50, 75, 100].map(value => <option key={value} value={value}>{value}%</option>)}
      </select>
    </label>)}
  </section>;
}
