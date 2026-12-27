// Plasma listening instrument. All audio is made on the device, without assets.
// Keep the balance independent from user trims and the sound generators.
const layers = Object.keys(mixes.dawn);
const solar = [
  [0, "midnight"],
  [3, "night"],
  [4, "evening"],
  [5.75, "dawn"],
  [8.5, "daylight"],
  [16.5, "daylight"],
  [19.25, "twilight"],
  [20.75, "evening"],
  [22, "night"],
  [24, "midnight"],
];
const blend = (a, b, t) =>
  Object.fromEntries(layers.map((k) => [k, a[k] + (b[k] - a[k]) * t]));
function sky(hour) {
  const h = ((hour % 24) + 24) % 24;
  const i = solar.findIndex(([t]) => t > h);
  const [start, a] = solar[i - 1],
    [end, b] = solar[i];
  const t = (h - start) / (end - start);
  return {
    name: t < 0.5 ? a : b,
    gains: blend(mixes[a], mixes[b], t * t * (3 - 2 * t)),
  };
}
function wet(g, r) {
  return {
    ...g,
    rain: g.rain * r,
    water: g.water * (1 - 0.58 * r),
    wildlife: g.wildlife * (1 - 0.85 * r),
    leaves: g.leaves * (1 - 0.3 * r),
  };
}
const defaults = () =>
  Object.fromEntries(
    layers.map((k, i) => [
      k,
      {
        level: 100,
        mute: false,
        space: [15, 25, 13, 18, 55, 42, 52, 15][i],
        chorus: 0,
        warmth: 12,
      },
    ]),
  );
function instrument(c, initial, random = Math.random) {
  const rate = c.sampleRate,
    root = 103.826;
  const track = {},
    now = c.currentTime;
  function amp(a = 1) {
    const g = c.createGain();
    g.gain.value = a;
    return g;
  }
  function filter(type, hz, q = 0.6) {
    const f = c.createBiquadFilter();
    f.type = type;
    f.frequency.value = hz;
    f.Q.value = q;
    return f;
  }
  function pan(p) {
    const n = c.createStereoPanner();
    n.pan.value = p;
    return n;
  }
  function osc(freq, type = "sine", start = now) {
    const o = c.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    o.start(start);
    return o;
  }
  function lfo(param, f, amount, offset = now) {
    const o = osc(f, "sine", offset);
    o.connect(amp(amount)).connect(param);
    return o;
  }
  function smooth(param, value, t = 0.036) {
    param.setTargetAtTime(value, c.currentTime, t);
  }
  const master = amp(0),
    mix = amp(),
    safety = c.createDynamicsCompressor();
  safety.threshold.value = -8;
  safety.knee.value = 6;
  safety.ratio.value = 12;
  safety.attack.value = 0.004;
  safety.release.value = 0.32;
  // Keep a solid center even when the listener sits closer to one speaker.
  // Width operates only on the difference field. Both sides sum to the same
  // mono signal at every setting and the lowest partials stay close together.
  const split = c.createChannelSplitter(2),
    stereo = c.createChannelMerger(2);
  const middle = amp(0.5),
    side = amp(0.5),
    width = amp(1);
  const low = filter("lowshelf", 145);
  low.gain.value = -6;
  mix.connect(filter("highpass", 41)).connect(split);
  split.connect(middle, 0);
  split.connect(middle, 1);
  split.connect(side, 0);
  split.connect(amp(-1), 1).connect(side);
  middle.connect(stereo, 0, 0);
  middle.connect(stereo, 0, 1);
  side.connect(low).connect(width);
  width.connect(stereo, 0, 0);
  width.connect(amp(-1)).connect(stereo, 0, 1);
  stereo.connect(master).connect(safety).connect(c.destination);
  // Synthetic, dark, diffuse tail with a short pre-delay. No recorded impulse.
  const hall = c.createConvolver(),
    ir = c.createBuffer(2, Math.floor(rate * 4.4), rate);
  for (let side = 0; side < 2; side++) {
    const d = ir.getChannelData(side);
    for (let i = Math.floor(rate * 0.032); i < d.length; i++) {
      const t = i / rate - 0.032;
      d[i] = (random() * 2 - 1) * Math.min(1, t / 0.048) * Math.exp(-1.63 * t);
    }
  }
  hall.buffer = ir;
  hall
    .connect(filter("highpass", 135))
    .connect(filter("lowpass", 4300))
    .connect(amp(1.55))
    .connect(mix);
  // Shared stereo modulated delay, individual effect sends.
  const chorus = c.createDelay(0.1);
  chorus.delayTime.value = 0.021;
  lfo(chorus.delayTime, 0.124, 0.0027);
  chorus.connect(filter("lowpass", 4500)).connect(amp(0.55)).connect(mix);
  for (const k of layers) {
    const input = amp(),
      tone = filter("lowpass", 16000),
      fader = amp(initial[k]),
      trim = amp(0),
      space = amp(0),
      mod = amp(0);
    input.connect(tone).connect(fader).connect(trim).connect(mix);
    trim.connect(space).connect(hall);
    trim.connect(mod).connect(chorus);
    track[k] = { input, tone, fader, trim, space, mod };
  }
  // Noncommensurate white noise generators. Excite moving filters, never loop a scene.
  function noise(duration, scatter = false) {
    const n = c.createBufferSource(),
      buf = c.createBuffer(1, Math.round(rate * duration), rate),
      d = buf.getChannelData(0);
    if (scatter) {
      for (let i = 0; i < d.length; ) {
        i += Math.max(1, Math.floor((-Math.log(1 - random()) * rate) / 52));
        const a = 0.12 + 0.85 * random() ** 3,
          len = Math.floor(rate * (0.021 + 0.051 * random()));
        for (let j = 0; j < len; j++)
          d[(i + j) % d.length] +=
            (random() * 2 - 1) *
            a *
            Math.sin((Math.PI * j) / len) ** 2 *
            Math.exp((-2.7 * j) / len);
      }
    } else for (let i = 0; i < d.length; i++) d[i] = random() * 2 - 1;
    n.buffer = buf;
    n.loop = true;
    n.start();
    return n;
  }
  // A broad middle for small speakers with independently moving trees to either side.
  function field(k, lo, hi, level, breathe, speed) {
    for (const side of [0, -1, 1]) {
      const source = noise(4.29 + random() * 6.6);
      const top = filter("lowpass", hi),
        wind = amp(1);
      lfo(top.frequency, speed * (0.6 + random()), hi * 0.15);
      lfo(wind.gain, speed * (0.8 + random()), breathe * 0.63);
      lfo(wind.gain, speed * 2.75 * (0.88 + random()), breathe * 0.35);
      source
        .connect(filter("highpass", lo))
        .connect(top)
        .connect(wind)
        .connect(amp(level * (side ? 0.81 : 0.81)))
        .connect(pan(side * 0.9))
        .connect(track[k].input);
    }
  }
  field("air", 105, 870, 0.39, 0.24, 0.026);
  field("leaves", 820, 4200, 0.18, 0.72, 0.091);
  field("water", 360, 2350, 0.235, 0.25, 0.062);
  field("rain", 400, 5500, 0.14, 0.12, 0.035);
  for (const side of [-1, 1]) {
    // Filtered spray and droplets on leaves, with rounded rather than ticking attacks.
    noise(12 + random() * 3, true)
      .connect(filter("highpass", 420))
      .connect(filter("lowpass", 3900))
      .connect(amp(0.74))
      .connect(pan(side * 0.69))
      .connect(track.rain.input);
    for (let i = 0; i < 3; i++) {
      const hz = 530 + i * 370 + random() * 80,
        bubble = filter("bandpass", hz, 4.5);
      lfo(bubble.frequency, 0.15 + 0.42 * random(), hz * 0.15);
      noise(5 + random() * 3, true)
        .connect(bubble)
        .connect(amp(1.28))
        .connect(pan(side * (0.35 + i * 0.22)))
        .connect(track.water.input);
    }
  }
  // Free-running analog-style oscillators, soft formants and slow FM sidebands.
  // Center voices hold pitch. Paired singers breathe independently on the sides.
  function choir(k, parts, amount, open) {
    const bus = amp(amount);
    bus.connect(filter("lowpass", open ? 1950 : 1080)).connect(track[k].input);
    for (const [ratio, gain] of parts) {
      for (const side of [0, -1, 1]) {
        const f = root * ratio * (1 + side * (0.0011 + random() * 0.0018));
        const v = osc(f, side ? "triangle" : "sine", now + random() * 0.018);
        const breath = amp(gain * (side ? 0.58 : 1));
        const m = lfo(
          v.frequency,
          f * (open ? 1.998 : 2),
          f * (open ? 0.115 : 0.045),
        );
        lfo(m.frequency, 0.018 + random() * 0.023, 0.07);
        lfo(v.detune, 0.03 + random() * 0.047, side ? 3.5 : 1);
        lfo(breath.gain, 0.019 + random() * 0.036, gain * (side ? 0.2 : 0.085));
        const position = pan(side * 0.66);
        v.connect(breath).connect(position).connect(bus);
        // Parallel vocal resonance with a very gradual change of vowel.
        const mouth = filter("bandpass", open ? 730 : 320, 1.55);
        lfo(mouth.frequency, 0.015 + random() * 0.013, open ? 115 : 23);
        position.connect(mouth).connect(amp(0.41)).connect(bus);
      }
    }
  }
  choir(
    "hum",
    [
      [1, 0.77],
      [1.5, 0.63],
      [2, 0.88],
      [2.5, 0.29],
    ],
    0.06,
    false,
  );
  choir(
    "shimmer",
    [
      [2.506, 0.54],
      [3, 0.72],
      [4, 0.5],
      [4.5, 0.18],
    ],
    0.087,
    true,
  );
  for (const s of [-1, 1]) {
    const glow = osc(root * 1.5 + s / 3);
    lfo(glow.frequency, root * 3, 4.3);
    glow
      .connect(amp(0.072))
      .connect(pan(s * 0.78))
      .connect(track.gyro.input);
  }
  osc(root * 1.5)
    .connect(amp(0.045))
    .connect(track.gyro.input);
  // Only schedule a call when due. No melody or regular event grid.
  function visitor(name, at = c.currentTime) {
    const kind = {
      dawn: [900, 1.2, 1.45],
      daylight: [620, 1.08, 0.94],
      twilight: [1260, 0.97, 3.8],
      evening: [470, 1.035, 1.95],
      night: [750, 0.89, 2.7],
    }[name];
    if (!kind) return;
    const [hz, ratio, len] = kind,
      f = hz * (0.9 + random() * 0.2);
    const v = osc(f, "sine", at),
      mod = lfo(v.frequency, f * 1.43, f * 0.135, at),
      env = amp(0);
    v.frequency.setValueAtTime(f, at);
    v.frequency.exponentialRampToValueAtTime(f * ratio, at + len * 0.6);
    v.frequency.exponentialRampToValueAtTime(f * ratio * 0.96, at + len);
    env.gain.setValueAtTime(0, at);
    env.gain.linearRampToValueAtTime(0.066, at + len * 0.25);
    env.gain.exponentialRampToValueAtTime(0.00001, at + len);
    v.connect(env)
      .connect(filter("lowpass", 1700))
      .connect(pan(random() * 1.52 - 0.76))
      .connect(track.wildlife.input);
    v.stop(at + len);
    mod.stop(at + len);
  }
  let from = initial,
    to = initial,
    at = 0,
    duration = 0;
  function balance(time = c.currentTime) {
    const x = duration ? Math.max(0, Math.min(1, (time - at) / duration)) : 1;
    return blend(from, to, x * x * (3 - 2 * x));
  }
  function shift(next, seconds) {
    const t = c.currentTime;
    from = balance(t);
    to = next;
    at = t;
    duration = seconds;
    for (const k of layers) {
      const p = track[k].fader.gain;
      p.cancelScheduledValues(t);
      p.setValueAtTime(from[k], t);
      for (let i = 1; i <= 32; i++) {
        const x = i / 32;
        p.linearRampToValueAtTime(
          from[k] + (to[k] - from[k]) * x * x * (3 - 2 * x),
          t + seconds * x,
        );
      }
    }
  }
  function adjust(settings, solo, volume, spread = 1) {
    smooth(width.gain, spread, 0.07);
    const weather = wet(
      Object.fromEntries(layers.map((k) => [k, 1])),
      settings.rain.mute ? 0 : settings.rain.level / 100,
    );
    for (const k of layers) {
      const n = track[k],
        s = settings[k];
      smooth(
        n.trim.gain,
        s.mute || (solo && solo !== k)
          ? 0
          : weather[k] * (k === "rain" ? 1 : s.level / 100),
        k === "rain" && !s.mute && !solo ? 0.33 : 0.045,
      );
      smooth(n.space.gain, s.space / 100);
      smooth(n.mod.gain, s.chorus / 100);
      smooth(n.tone.frequency, 17000 * Math.pow(0.035, s.warmth / 100));
    }
    smooth(master.gain, volume * 2.65, 0.095);
  }
  return { shift, balance, adjust, visitor, track, master: safety };
}
