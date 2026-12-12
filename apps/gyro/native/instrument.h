#pragma once
#include <QString>
#include <QVector>
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <vector>

// 48 kHz stereo. The same instrument renders the device and the film.
// Drift is produced by paired partials in real time, never a looped recording.
class Instrument {
  static constexpr double sr = 48000, tau = 6.283185307179586;
  struct Score {
    double tonic, beat, space, air;
    std::array<int, 8> scale;
    std::array<int, 12> phrase;
    std::array<double, 4> partials, levels;
    double attack, tail;
  };
  // Pitches are scale degrees. Rests leave room for the previous sound to
  // bloom.
  static constexpr Score scores[] = {
      {146.832,
       1.38,
       .83,
       .12,
       {0, 2, 4, 7, 9, 12, 14, 19},
       {5, -1, 6, 3, -1, -1, 4, -1, 2, -1, 1, -1},
       {1, 2.003, 3.012, 5.07},
       {1, .34, .12, .049},
       .036,
       2.05},
      {110,
       1.83,
       .88,
       1.,
       {0, 2, 3, 7, 10, 12, 14, 17},
       {3, -1, -1, 2, 1, -1, 5, -1, -1, 4, -1, -1},
       {1, 1.999, 3, 4.001},
       {1, .51, .24, .06},
       .38,
       2.55},
      {82.407,
       2.25,
       .91,
       .34,
       {0, 2, 3, 7, 8, 12, 14, 19},
       {0, -1, 3, -1, -1, 5, -1, 4, -1, 1, -1, -1},
       {1, 2.014, 2.995, 4.19},
       {1, .50, .34, .085},
       .065,
       3.16},
      {174.614,
       1.12,
       .76,
       .08,
       {0, 2, 4, 7, 9, 11, 12, 16},
       {6, 4, -1, 2, -1, 1, 3, -1, 5, 4, -1, -1},
       {1, 2.001, 3.004, 4.012},
       {1, .40, .14, .055},
       .012,
       1.28},
      {130.813,
       .93,
       .75,
       .58,
       {0, 2, 5, 7, 9, 12, 14, 17},
       {3, -1, 5, -1, 6, 4, -1, -1, 2, -1, 0, -1},
       {1, 2.002, 3.94, 6.01},
       {1, .27, .15, .044},
       .009,
       .84},
      {123.471,
       1.57,
       .853,
       .47,
       {0, 2, 5, 7, 9, 12, 14, 19},
       {3, -1, 6, -1, -1, 5, 4, -1, -1, 1, -1, -1},
       {1., 2.001, 3.01, 5.004},
       {1., .43, .19, .065},
       .17,
       2.48},
      {123.471,
       1.,
       .865,
       .34,
       {0, 2, 3, 7, 10, 12, 14, 19},
       {},
       {1., 2.002, 3.014, 4.11},
       {1., .39, .13, .04},
       .028,
       1.36}};
  // Canopy: a conducting stem, two cavities in a leaf, and stereo air.
  // The pulse modulates both oscillator pitch and the resonances of the
  // filtered air. Slow modulation uses incommensurate periods.
  struct Canopy {
    struct Leaf {
      double band = 0, low = 0;
      double filter(double n, double frequency, double damping) {
        const double f = tau * frequency / sr;
        low += f * band;
        band += f * (n - low - damping * band);
        return band;
      }
    } leaves[4];
    double phase = 0, amount = 0, charge = 0, drift = 0;
    double envelope = 0, carrier = 0, modulator = 0, pitch = 0, pan = 0;
    uint32_t rng = 8371;
    double noise() {
      rng ^= rng << 13;
      rng ^= rng >> 17;
      rng ^= rng << 5;
      return double(rng) / 2147483648. - 1.;
    }
    void drop(double frequency, double position) {
      pitch = frequency;
      pan = position;
      envelope = 1;
    }
    void step(double t, double tonic, double energy, bool active, double &l,
              double &r) {
      amount += .000025 * ((active ? 1. : 0.) - amount);
      const double slow = sin(t * .231 + .46 * sin(.41 * t));
      const double breath = .5 + .5 * sin(t * .79 + .53 * slow);
      charge +=
          .00014 * ((.38 + .26 * slow + .21 * breath + .12 * energy) - charge);
      drift += .00017 * (noise() - drift);
      phase += tau * tonic * .5 / sr * (1. + .0016 * slow + .029 * drift);
      // A softly saturated fundamental, with corona in the upper harmonics.
      double stem = .028 * (.42 + charge) *
                    tanh(1.34 * sin(phase + .21 * charge * sin(3 * phase)) +
                         .47 * sin(2 * phase + .42 * slow));
      double vein =
          .009 * charge * sin(phase * 4 + .41 * sin(phase * 6 + slow));
      l += amount * (stem + vein);
      r += amount * (stem + .007 * charge * sin(phase * 4 - .4 * slow));
      for (int side = 0; side < 2; side++) {
        double n = noise();
        double air =
            leaves[side].filter(n, tonic * (3.2 + .9 * slow + .54 * side), .48);
        double fizz = leaves[side + 2].filter(
            n, tonic * (11 + 4 * breath + 2.7 * side), .13);
        double signal = (.013 + .019 * breath) * air +
                        (.001 + .005 * charge * charge) * fizz;
        (side ? r : l) += signal * amount;
      }
      // FM bubble with a rising tip, a bright transient and a rounded release.
      if (envelope > .00001) {
        carrier +=
            tau * pitch * (1. - .24 * envelope + .012 * sin(t * 19)) / sr;
        modulator += tau * pitch * 2.007 / sr;
        double droplet =
            .053 * envelope * (1. - envelope) *
            sin(carrier + 1.65 * envelope * envelope * sin(modulator));
        l += droplet * (1. - pan);
        r += droplet * (1. + pan);
        envelope *= .999876;
      }
    }
  } canopy;
  struct Partial {
    double x = 0, y = 1, c, s, gain, attack, decay, panL, panR;
    int delay;
    double envelope = 0;
    void step(double &left, double &right) {
      if (delay > 0) {
        --delay;
        return;
      }
      double nx = x * c + y * s;
      y = y * c - x * s;
      x = nx;
      envelope += (gain - envelope) * attack;
      gain *= decay;
      left += x * envelope * panL;
      right += x * envelope * panR;
    }
  };
  // Orthogonal feedback with mutually prime lengths and high frequency loss.
  struct Delay {
    std::vector<double> samples;
    unsigned head = 0;
    double damp = 0;
    double read() {
      damp += .36 * (samples[head] - damp);
      return damp;
    }
    void write(double s) {
      samples[head] = s;
      if (++head == samples.size())
        head = 0;
    }
  };
  std::array<Delay, 8> room;
  std::vector<Partial> voices;
  int index = 0, step = 0, until = 0, signature = 0;
  bool pad = true;
  double air = 0, low = 0, high = 0, sub = 0, spatial = .5, reg = 1,
         elapsed = 0, energy = 0, brightness = 1;
  uint32_t random = 142857;
  const Score &score() const { return scores[index]; }
  double hz(int degree) const {
    return reg * score().tonic * std::exp2(score().scale[degree] / 12.);
  }
  void partial(double freq, double peak, double rise, double tail, double pan,
               double delay) {
    if (voices.size() >= 320 || freq >= 19000)
      return;
    const double a = tau * freq / sr;
    voices.push_back({0, 1, cos(a), sin(a), peak, 1 - exp(-1 / (sr * rise)),
                      exp(-1 / (sr * tail)), sqrt(.5 - .5 * pan),
                      sqrt(.5 + .5 * pan), int(delay * sr)});
  }
  void note(int degree, double volume, double pan, double wait = 0,
            double octave = 1) {
    auto &p = score();
    const double f = hz(degree) * octave;
    for (int i = 0; i < 4; i++) {
      partial(f * p.partials[i], volume * p.levels[i] * (i ? brightness : 1),
              p.attack / (1 + i * .45), p.tail / (1 + i * .84), pan, wait);
    }
    partial(f + .29, volume * .22, p.attack * 1.8, p.tail * 1.2, -pan,
            wait + .024);
  }
  // Six eighths per bar. The low pulse is in two, the plucks sometimes
  // answer in three, and the brushed air carries a late subdivision.
  // Sixteen bars take one idle revolution. The arrangement spans three.
  struct Rhythm {
    double kick = 0, drum = 0, snap = 0, snapL = 0, snapR = 0, sub = 0;
    std::array<float, 36000> delay{};
    int cursor = 0;
    double wash = 0, mix = 0;
    void beat(double level) { kick = level; }
    void brush(double level, double pan) {
      snap = level;
      snapL = .5 - pan;
      snapR = .5 + pan;
    }
    void play(double noise, double t, double &left, double &right,
              bool active) {
      mix += .00012 * ((active ? 1. : 0.) - mix);
      if (kick > .00001) {
        drum += tau * (55. + 88. * kick * kick * kick * kick) / sr;
        sub += tau * (110. + 8. * kick) / sr;
        const double hit = kick * (.094 * sin(drum) + .034 * sin(sub)) * mix;
        left += hit;
        right += hit;
        kick *= .999855;
      }
      if (snap > .00001) {
        wash += .34 * (noise - wash);
        double tick = snap * (noise - wash) * mix;
        left += tick * snapL;
        right += tick * snapR;
        snap *= .99931;
      }
      // Dotted answers cross the stereo image. Low-pass the repeat
      // before feeding it back so that each reflection moves further away.
      float a = delay[(cursor + 12000) % 36000],
            b = delay[(cursor + 4000) % 36000];
      delay[cursor] = float((left + right) * .38 * mix + .14 * a + .15 * b);
      cursor = (cursor + 1) % 36000;
      left += mix * (.28 * a - .055 * b);
      right += mix * (.26 * b - .04 * a);
    }
  } rhythm;
  void understory() {
    const int bar = (step / 12) % 48, beat = step % 12;
    const int section = bar / 8;
    const double lift[] = {.55, .78, 1., .42, .92, .67};
    const double dynamic = lift[section];
    // B minor ninth, G major ninth, D over F sharp, suspended A,
    // E minor ninth, G with added sixth, B minor, A with added ninth.
    static constexpr int changes[8][5] = {
        {0, 7, 14, 15, 22},  {-4, 3, 10, 12, 19}, {-5, 3, 7, 14, 19},
        {-2, 5, 10, 14, 17}, {5, 12, 19, 20, 27}, {-4, 3, 5, 12, 19},
        {0, 7, 14, 15, 22},  {-2, 5, 12, 14, 17}};
    constexpr int progression[3][8] = {{0, 1, 2, 3, 4, 5, 6, 7},
                                       {4, 1, 6, 3, 2, 5, 4, 7},
                                       {0, 2, 5, 4, 6, 1, 3, 7}};
    const int id = progression[section / 2][(bar / 2) % 8];
    auto &chord = changes[id];
    auto hzAt = [&](int semi) {
      return reg * 123.470825 * std::exp2(semi / 12.);
    };
    const bool breakBar = bar == 15 || bar == 23 || bar == 31 || bar == 47;
    const bool suspended = section == 3 || (breakBar && beat > 5);
    if (beat == 0 && !(bar % 2)) {
      for (int j = 1; j <= 4; ++j) {
        double f = hzAt(chord[j]);
        double level = (.022 + .013 * dynamic) / (1 + .32 * j);
        for (int side : {-1, 1}) {
          const double tune = side * (.083 + f * .00069);
          partial(f + tune, level, .48 + .17 * j, 2.12 + .12 * j, side * .77,
                  .074 * j);
          partial(f * 2 + tune * 2, level * .29 * brightness, 1.04, .98,
                  side * -.58, .04 * j);
          partial(f * 3 + tune * 3, level * .108, 1.21, .94, side * .84,
                  .059 * j);
        }
      }
    }
    if (beat == 0 || (!suspended && (beat == 7 || (beat == 10 && bar % 2)))) {
      // The pickup anticipates the next chord.
      int root = chord[0];
      if (beat == 10)
        root = changes[progression[section / 2][(bar / 2 + 1) % 8]][0];
      double f = hzAt(root) * .5;
      double strength = beat == 0 ? .104 : beat == 7 ? .066 : .054;
      double duration = beat == 0 ? .63 : .28;
      partial(f, strength, .032, duration, 0, 0);
      partial(2 * f, strength * .55, .036, duration * .84, -.04, .01);
      partial(3 * f, strength * .24, .024, duration * .59, .12, .014);
    }
    if (!suspended) {
      if (beat == 0 || beat == 6 || (section >= 1 && beat == 9 && bar % 2))
        rhythm.beat((beat == 0 ? .97 : beat == 6 ? .74 : .49) * dynamic);
      if (beat % 2 == 0 || (section > 0 && (beat == 5 || beat == 11)))
        rhythm.brush((beat == 6  ? .041
                      : beat % 2 ? .012
                                 : .019) *
                         dynamic,
                     .34 * sin(beat * 4. + bar));
      if (beat == 6 || (beat == 3 && (bar % 4 == 2 || section == 2))) {
        double f = hzAt(chord[1]);
        for (double ratio : {1., 1.52, 2.77, 4.09})
          partial(f * ratio, .043 * dynamic / ratio, .0019, .106 / ratio, .36,
                  .003);
      }
    }
    // Interlocking, varied plucked ostinati. Leave breathing space in
    // every second bar and a complete break before the last return.
    constexpr int pattern[4][12] = {
        {1, -1, -1, 3, -1, -1, -1, 2, -1, -1, 4, -1},
        {-1, -1, 2, -1, 4, -1, 3, -1, -1, 1, -1, -1},
        {1, -1, -1, 2, -1, 3, -1, 4, -1, 3, -1, 2},
        {2, -1, -1, -1, 3, -1, -1, -1, 1, -1, -1, -1}};
    const int degree = pattern[(bar + section) % 4][beat];
    if (degree > 0 && !suspended) {
      const double f = hzAt(chord[degree]) * (degree < 3 ? 2 : 1);
      const double pan = .53 * sin(.67 * step + .39);
      double amp = (.047 + .029 * dynamic) * (beat % 3 ? .74 : 1.);
      partial(f, amp, .006, .38, pan, .008);
      partial(f * 2.002, amp * .43 * brightness, .003, .19, pan, .008);
      partial(f * 3.012, amp * .20, .003, .14, pan, .008);
      partial(f * 4.83, amp * .076, .0015, .061, pan, .008);
      partial(f + .53, amp * .44, .017, .57, -pan, .026);
      if (beat == 3 || beat == 7)
        canopy.drop(f * 2, -pan);
    }
    // A longer voice floats above the rhythm and carries across the breaks.
    if ((bar % 2 && beat == 2) || (bar % 4 == 0 && beat == 8) ||
        (suspended && beat == 0)) {
      const double f = hzAt(chord[bar % 3 == 0 ? 4 : 3]) *
                       (section == 2 || section == 4 ? 2 : 1);
      for (int side : {-1, 1}) {
        partial(f + .39 * side, .036, .24, .93, side * .57, .041);
        partial(f * 2 + .92 * side, .009, .32, .78, side * .67, .096);
      }
    }
    until = 8000 + (beat % 2 ? -740 : 740);
    ++step;
  }
  void bloom() {
    if (index == 6) {
      understory();
      return;
    }
    auto &p = score();
    const int bar = step / 12;
    const int beat = step % 12;
    if (beat % 4 == 0) {
      // A slow pedal with changing suspended upper voices.
      const int chord[4][3] = {{0, 3, 6}, {2, 4, 5}, {1, 3, 5}, {0, 3, 4}};
      const auto &notes = chord[(bar + beat / 4 + signature) % 4];
      for (int i = 0; i < 3; i++) {
        const double base = hz(notes[i]) * (i == 0 ? .5 : 1);
        double gain = (i == 0 ? .046 : .028) * (index == 2 ? .81 : 1.);
        for (int side : {-1, 1}) {
          partial(base + side * (.065 + i * .043), gain, 1.35 + i * .21,
                  3.6 + i * .37, .54 * side, i * .18);
          partial(2 * base + side * .29, gain * .28 * brightness, 1.6, 3.1,
                  -.35 * side, i * .15);
        }
      }
    }
    int degree = p.phrase[beat];
    if (degree >= 0) {
      const double pan = .54 * sin(.61 * step + .2 * signature);
      if (beat == 0 || (bar + signature) % 3 != 1 || beat % 2)
        note(degree, .067, pan, .09, bar % 3 == 2 ? 1 : 2);
      if ((bar + beat + signature) % 5 == 0)
        note(3, .023, -pan, p.beat * .57, 2);
    }
    // Secondary sounds answer the melody across the space. They move on
    // a different clock, so the same phrase rarely arrives in the same light.
    if (index == 5 && step % 3 != 1) {
      const int degree = (step * 7 + bar + signature) % 8;
      const double side = .66 * cos(step * 2.13);
      const double f = hz(degree) * 2;
      canopy.drop(f * 2, side);
      // Each charge propagates down two branches with different lengths.
      for (int i = 0; i < 5; i++) {
        double d = .13 + i * (.097 + .024 * sin(step)) + .016 * i * i;
        partial(f * (i % 2 ? 1.5 : 2), .018 / (1 + .62 * i), .008,
                .23 + .052 * i, side * (1 - .49 * i), d);
        partial(f * 3.006, .006 / (i + 1), .004, .12, -side, d + .034);
      }
    } else if (index == 1 && step % 5 == 2) {
      for (int i = 0; i < 4; i++) {
        double f = hz((step + i) % 5) * 4;
        partial(f, .019 / (1 + i), .011, .41, .69 * cos(step + i), i * .27);
        partial(f * 2.07, .006, .004, .12, .5 * sin(step + i), i * .27);
      }
    } else if (index == 2 && step % 7 == 0) {
      for (double ratio : {1., 1.504, 2.012, 3.007, 4.18, 5.62})
        partial(hz(0) * ratio, .038 / ratio, .19, 5. / sqrt(ratio),
                .43 * sin(ratio * 5), .12);
    } else if (index == 4 && step % 5 == 1) {
      for (int i = 0; i < 3; i++) {
        double f = hz(i + 3) * 3;
        partial(f, .014, .007, .21, .61, i * .16);
        partial(f * 1.005, .008, .012, .18, -.48, i * .16 + .018);
      }
    } else if (index == 0 && step % 7 == 3) {
      partial(hz(6) * 2, .023, .71, 2.1, -.48, .37);
      partial(hz(6) * 3, .009, .97, 1.84, .52, .31);
    } else if (index == 3 && step % 5 == 2) {
      note(0, .052, -.39, .13, .5);
      note(3, .029, .32, .52, 1);
    }
    until = int(sr * p.beat * (1 + .052 * sin(step * 1.83)));
    ++step;
  }

public:
  double discharge() const { return canopy.envelope; }
  Instrument() {
    const unsigned lengths[] = {1553, 1867, 2311, 2797, 3301, 3761, 4463, 5261};
    for (int i = 0; i < 8; i++)
      room[i].samples.resize(lengths[i]);
    voices.reserve(320);
  }
  void silence() {
    voices.clear();
    canopy = {};
    rhythm = {};
    for (auto &d : room) {
      std::fill(d.samples.begin(), d.samples.end(), 0.);
      d.damp = 0;
    }
    until = step = 0;
    elapsed = air = low = high = sub = energy = 0;
    random = 142857;
  }
  void configure(int timbre, bool bed, int seed, double resonance,
                 const QString &style) {
    int next = std::clamp(timbre - 1, 0, 6);
    double nextRegister = style == "deep" ? .75 : style == "airy" ? 1.5 : 1.;
    brightness = style == "analog" ? 1.45 : style == "deep" ? .65 : 1.;
    if (next != index || pad != bed || seed != signature ||
        reg != nextRegister) {
      for (auto &v : voices) {
        v.delay = 0;
        v.gain = 0;
        v.attack = .000075;
      }
      index = next;
      signature = seed;
      until = step = 0;
      pad = bed;
      reg = nextRegister;
    }
    spatial = std::clamp(resonance, 0., 1.);
  }
  void cue(const QString &state) {
    const double wait = index == 4 ? .21 : .31;
    if (index >= 5)
      canopy.drop(hz(state == "listening" ? 6 : 3) * 4, -.41);
    if (state == "listening") {
      note(3, .086, -.18);
      note(6, .064, .26, wait);
    } else if (state == "thinking") {
      note(2, .063, .4);
      note(4, .055, -.37, wait);
      note(3, .048, 0, wait * 2.4);
    } else if (state == "speaking") {
      note(0, .065, -.25, 0, 2);
      note(3, .055, .3, wait, 2);
    } else if (state == "delighted") {
      for (int i = 0; i < 4; i++)
        note(i + 3, .066 - i * .006, (i - 1.5) * .29, i * .19, 2);
    } else if (state == "error") {
      note(0, .105, 0);
      note(0, .06, .19, .46, .75);
    } else if (state == "uncertain") {
      note(4, .077, -.25);
      note(1, .055, .32, .49);
    } else
      note(5, .059, 0);
  }
  void pluck(int ring) {
    note(2 + std::clamp(ring, 0, 2), .083, (ring - 1) * .36, 0, 2);
  }
  void orbit(double a, double b, double c) {
    energy = (cos(a - b) + cos(b - c) + cos(a - c)) / 3.;
  }
  QVector<qint16> render(int frames) {
    QVector<qint16> out(frames * 2);
    for (int k = 0; k < frames; k++) {
      if (pad && until-- <= 0)
        bloom();
      double l = 0, r = 0;
      for (auto &v : voices)
        v.step(l, r);
      // Two filtered bands of air breathe on different time scales.
      random = 1664525 * random + 1013904223;
      double n = double(random) / 2147483648. - 1;
      low += .019 * (n - low);
      high += .064 * (n - high);
      sub += .006 * (low - sub);
      air += .000043 * ((pad ? score().air : 0.) - air);
      double wind =
          air * (.047 + .026 * sin(elapsed * .54) + .014 * cos(elapsed * .29));
      l += wind * (low - sub + .24 * (high - low));
      r += wind * (low - sub - .24 * (high - low));
      if (index == 6 || rhythm.mix > .00001)
        rhythm.play(n, elapsed, l, r, pad && index == 6);
      if (index >= 5 || canopy.amount > .00001)
        canopy.step(elapsed, reg * scores[5].tonic, energy, pad && index >= 5,
                    l, r);
      elapsed += 1. / sr;
      double sum = 0, left = 0, right = 0;
      for (int i = 0; i < 8; i++) {
        const double x = room[i].read();
        sum += x;
        left += (i & 2) ? x : -x;
        right += (i & 4) ? x : -x;
      }
      for (int i = 0; i < 8; i++) {
        double feed = (i & 1 ? l : r) * (i & 2 ? .29 : -.29);
        room[i].write(feed + score().space * (.25 * sum - room[i].damp));
      }
      const double wet = .095 + .24 * spatial;
      const double gain = 1.64 + .12 * energy;
      out[2 * k] = qint16(30720 * tanh(gain * (l + wet * left)));
      out[2 * k + 1] = qint16(30720 * tanh(gain * (r + wet * right)));
    }
    voices.erase(std::remove_if(voices.begin(), voices.end(),
                                [](auto &v) {
                                  return v.delay == 0 &&
                                         v.gain + v.envelope < .000006;
                                }),
                 voices.end());
    return out;
  }
};
