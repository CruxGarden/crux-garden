#pragma once
// Stereo synthesis shared by the live device and the offline film renderer.
// All time is sample time. A change of forecast never restarts a voice or tail.
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <vector>
#include <optional>

namespace garden {

enum class Balance { Garden, Gyro, Solo };
enum class Chirp { Off, Warm, Air };

struct Scene {
    Balance balance = Balance::Garden;
    float daylight = 0, rain = 0, snow = 0, lightning = 0;
    float wind[2] = {};
    float presence = 1;
    float pan = 0, crossing = 0, sweep = 0;
    bool binaural = false, phased = false;
    Chirp chirp = Chirp::Off;
    float size = .68f, pitch = 0;

    // A ring is edge-on when its normal has zero depth. Sample the
    // projection once per scene update, never run a second rotation clock.
    void crossings(float inner, float middle, float outer, float speed = 1) {
        crossing = sweep = 0;
        if (chirp != Chirp::Off) {
            // Keep a short call centered on the nearest pass even in a slow turn.
            // The larger rings have a slightly lower voice. The middle ring
            // turns the other way, so its inflection naturally answers the first.
            constexpr float notes[] = {329.63f, 293.66f, 246.94f};
            const float angles[] = {inner, middle, outer};
            const bool airy = chirp == Chirp::Air;
            const float width = (airy ? .037f : .055f) * std::clamp(speed, .5f, 1.7f);
            float nearest = 2;
            for (int i = 0; i < 3; ++i) {
                float face = std::cos(angles[i]);
                if (std::abs(face) >= nearest)
                    continue;
                nearest = std::abs(face);
                float x = face * std::copysign(1.f, std::sin(angles[i])) / width;
                float bend = std::tanh(x);
                crossing = std::exp(-.5f * x * x);
                sweep = .25f * bend * crossing;
                const float curve = (airy ? .062f : .032f) * bend - .041f * bend * bend;
                pitch = notes[i] * (airy ? 1.56f : 1.f) * (1 + curve);
            }
            return;
        }
        for (float angle : {inner, middle, outer}) {
            float side = std::sin(angle);
            float extent = side * side;
            float arc = extent * extent;
            arc *= arc;
            arc *= arc;
            crossing += arc * arc;
            sweep += 2 * side * std::cos(angle) * arc;
        }
        crossing = std::min(crossing, 1.f);
    }
};

struct Stereo {
    float l = 0, r = 0;
    Stereo operator+(Stereo b) const { return {l + b.l, r + b.r}; }
    Stereo operator*(float s) const { return {l * s, r * s}; }
    static Stereo pan(float p) { return {std::sqrt(.5f - .5f * p), std::sqrt(.5f + .5f * p)}; }
};

struct Noise {
    uint32_t state;
    float unit() {
        state ^= state << 13;
        state ^= state >> 17;
        state ^= state << 5;
        return float(state >> 8) / 16777216.f;
    }
    float white() { return 2 * unit() - 1; }
    float between(float a, float b) { return a + (b - a) * unit(); }
};

struct Pole {
    float value = 0;
    float next(float input, float speed) { return value += speed * (input - value); }
};

constexpr float tau = 6.28318530718f;
inline float wave(float cycles) {
    return std::sin(tau * cycles);
}

// Eight paths of different lengths. The reflection matrix preserves energy
// before absorption. Slightly flexing the paths diffuses the echoes.
class Canopy {
    struct Path {
        std::vector<float> buffer;
        int head = 0;
        Pole shade, dc;
        float read(float shift) {
            int i = (head + int(shift)) % int(buffer.size());
            float a = buffer[i], b = buffer[(i + 1) % buffer.size()];
            return shade.next(a + (b - a) * (shift - int(shift)), .39f);
        }
        void put(float x) {
            buffer[head] = x - .55f * dc.next(x, .008f);
            if (++head == int(buffer.size()))
                head = 0;
        }
    };
    std::array<Path, 8> paths;

public:
    explicit Canopy(int rate) {
        const int lengths[] = {1811, 2357, 2861, 3517, 3917, 4583, 5119, 6043};
        for (int i = 0; i < 8; ++i)
            paths[i].buffer.resize(lengths[i] * rate / 48000);
    }
    Stereo step(Stereo source, float motion, float reflect) {
        float s[8], sum = 0;
        for (int i = 0; i < 8; ++i) {
            s[i] = paths[i].read(9 + (i - 3.5f) * motion);
            sum += s[i];
        }
        for (int i = 0; i < 8; ++i) {
            float input = (i & 1) ? source.r : source.l;
            paths[i].put((s[i] - .25f * sum) * reflect + ((i & 2) ? -.25f : .25f) * input);
        }
        return {s[0] - s[3] + s[4] - s[6], s[2] - s[1] + s[5] - s[7]};
    }
};

// Fine rain loses its high end under the canopy. Only drops that reach
// open water have an audible pitch.
struct Drop {
    Stereo position;
    float env = 0, decay = 0, phase = 0, step = 0, rise = 0, splash = 0;
    Pole skin, attack;
    void strike(Noise &rng, float rate, float level, bool pool) {
        float size = rng.unit();
        phase = 0;
        step = pool ? rng.between(640, 2070) / rate : 0;
        rise = pool ? rng.between(1.00006f, 1.00022f) : 0;
        decay = std::exp(-(pool ? rng.between(52, 112) : 62 + 150 * size) / rate);
        env = level;
        splash = pool ? 1.7f : 2.27f;
        position = Stereo::pan(.96f * rng.white());
        attack.value = skin.value = 0;
    }
    Stereo next(float noise) {
        float tap = splash * skin.next(noise, .32f);
        if (step > 0) {
            phase += step;
            step *= rise;
            tap += wave(phase);
        }
        splash *= .998f;
        env *= decay;
        return position * (tap * env * attack.next(1, step > 0 ? .014f : .007f));
    }
};

// Several fronds share each splash. Keep the near patter low and broad:
// a little filtered spray blends into a longer, darker swish underneath.
struct Leaf {
    float pan, width, wait;
    int remaining = 0;
    Stereo position{};
    Pole surface{}, blade{}, air{};
    float gain = 0, wet = 0, bend = 0, contact = 0, release = 0, fall = 0, cutoff = 0;

    void hit(Noise &rng, float dt, float rain) {
        if (!remaining)
            remaining = 1 + int(rng.unit() * 3);
        wait = --remaining ? rng.between(.062f, .212f) : rng.between(.22f, 1.25f) / (.46f + rain);
        float load = width * rng.between(.66f, 1.36f);
        position = Stereo::pan(pan + .12f * rng.white());
        gain = rng.between(.022f, .034f) * std::min(1.f, 2 * rain);
        wet = bend = 1;
        contact = 0;
        release = std::exp(-dt * rng.between(55, 102) / load);
        fall = std::exp(-dt * rng.between(19, 35) / load);
        cutoff = 1 - std::exp(-dt * tau * 1870 / load);
    }

    Stereo next(Noise &rng, float dt, float rain, bool &strike) {
        if (rain > .002f && (wait -= dt) <= 0) {
            hit(rng, dt, rain);
            strike = true;
        }
        if (bend < .0008f)
            return {};
        float water = surface.next(rng.white(), cutoff);
        float flex = blade.next(water, cutoff * .32f);
        float brush = air.next(rng.white(), cutoff * .75f);
        contact += (1 - contact) * (dt * 345);
        wet *= release;
        bend *= fall;
        float tap = wet * (water + .22f * flex);
        float rustle = (bend - wet) * (.8f * brush + .45f * flex);
        return position * (gain * contact * (tap + rustle));
    }
};

// A small family of living calls. Each phrase has a shared throat, an
// irregular cadence and a possible answer from the opposite bank.
struct Call {
    float time = 0, span = 0, hz = 0, phase = 0, tilt = 0, speed = 0, level = 0;
    int delay = 0, head = 0;
    std::array<float, 32> ear{};
    Stereo position;
    void start(Noise &rng, float pitch, float pan, float gain, bool far) {
        position = Stereo::pan(pan);
        delay = int(28 * pan);
        time = phase = 0;
        span = rng.between(.082f, .32f) * (far ? 1.24f : 1);
        hz = pitch * rng.between(.94f, 1.06f);
        tilt = rng.between(-.29f, .14f);
        speed = rng.between(9, 23);
        level = gain * (far ? .56f : 1);
    }
    Stereo next(float dt) {
        if (time >= span)
            return {};
        float u = time / span, arc = wave(.5f * u);
        float trill = wave(time * speed);
        phase += dt * hz * (1 + tilt * u + .118f * arc + .021f * trill);
        phase -= int(phase);
        time += dt;
        float voice = wave(phase + .026f * wave(phase * 2)) + .15f * wave(phase * 2);
        float tone = level * arc * arc * (.72f + .28f * trill) * voice;
        ear[head] = tone;
        float late = ear[(head + 32 - std::abs(delay)) % 32];
        head = (head + 1) % 32;
        return {position.l * (delay > 0 ? late : tone), position.r * (delay < 0 ? late : tone)};
    }
};

// A few narrow bands of wind through hollow stems. Very low-level,
// staggered pulses supply the texture of a chorus somewhere behind us.
struct Reed {
    float a = 0, b = 0, coefficient = 0, pulse = 0;
    float next(float noise, float dt, float breeze) {
        float y = noise + coefficient * a - .982081f * b;
        b = a;
        a = y;
        pulse += dt * (12 + 9 * breeze);
        pulse -= int(pulse);
        float gate = .5f + .5f * wave(pulse);
        return y * (.000024f + .000048f * gate * gate);
    }
};

// Only one foreground gesture at a time. Long, uneven rests belong to
// the space itself. Wind and weather stay continuous.
struct Phrasing {
    enum Gesture { Foliage, Bank, Water } gesture = Foliage;
    double elapsed = 44, span = 192;
    float level = 0;
    void advance(float seconds, Noise &rng) {
        elapsed += seconds;
        if (elapsed >= span) {
            elapsed = -rng.between(120, 240);
            gesture = gesture == Foliage ? (rng.unit() < .6f ? Bank : Water) : Foliage;
            span = rng.between(140, 255);
        }
        float arc = wave(.5f * std::max(0., elapsed) / span);
        level = arc * arc;
    }
    float amount(Gesture type) const { return gesture == type ? level : 0; }
};

enum class Texture { Natural, Air, Rain, Hum };

// Opt-in granular studies. Each cloud captures a little of its own environment,
// then reads it slowly through overlapping, moving Hann windows. The interval
// between windows creates the perceived pitch. No recorded or oscillator input.
struct GrainCloud {
    struct Grain {
        float index = 0, speed = 0, age = 1, step = 0;
        Stereo pan;
    };
    std::array<Grain, 6> grains{};
    std::vector<float> source;
    Pole filter, dc;
    int filled = 0;
    float until = 0, elapsed = 0, duration = 0, frequency = 0, pan = 0;
    float amplitude = 0, sweep = 0;
    bool water = false;

    void start(Noise &rng, bool rain, float hz, float side, float seconds) {
        water = rain;
        frequency = hz;
        duration = seconds;
        pan = side;
        sweep = rng.between(-1, 1);
        elapsed = until = 0;
        filter.value = dc.value = 0;
        filled = 0;
        amplitude = 0;
        grains = {};
    }

    Stereo play(float in, float dt, Noise &rng) {
        if (filled < int(source.size())) {
            // Remove rumble and soften the upper partials before stretching.
            float x = filter.next(in, water ? .137f : .068f);
            x -= dc.next(x, water ? .062f : .015f);
            source[filled++] = x;
            amplitude += x * x;
            if (filled == int(source.size())) {
                float rms = std::sqrt(amplitude / filled);
                amplitude = (water ? .0031f : .00375f) / std::max(water ? .0038f : .0017f, rms);
            }
            return {};
        }
        if (elapsed >= duration)
            return {};
        elapsed += dt;
        float u = elapsed / duration;
        float arc = wave(.5f * u);
        until -= dt;
        if (until <= 0) {
            float change = water ? (1 + .025f * sweep * arc) : (1 + .012f * sweep * arc + .006f * wave(u));
            float spacing = 1 / (frequency * change);
            until += spacing * (1 + rng.white() * (water ? .021f : .014f));
            for (auto &g : grains) {
                if (g.age < 1)
                    continue;
                g.age = 0;
                g.step = dt / (spacing * 4);
                g.speed = (water ? .91f : .92f) + .08f * sweep * arc + .025f * rng.white();
                float pos = water ? .01f + .052f * u : .035f + .41f * u;
                g.index = (pos + (water ? .001f : .002f) * rng.white()) * source.size();
                g.pan = Stereo::pan(.66f * pan + .24f * wave(u + .1f * sweep) + .08f * rng.white());
                break;
            }
        }
        Stereo sum;
        for (auto &g : grains) {
            if (g.age >= 1)
                continue;
            int i = int(g.index);
            if (i < 0 || i + 1 >= int(source.size())) {
                g.age = 1;
                continue;
            }
            float x = source[i] + (source[i + 1] - source[i]) * (g.index - i);
            float w = wave(.5f * g.age);
            sum = sum + g.pan * (w * w * x);
            g.age += g.step;
            g.index += g.speed;
        }
        return sum * (amplitude * arc * arc);
    }
};

class Granular {
    // The optional treatment never changes the underlying weather sequence.
    Noise rng;
    GrainCloud clouds[3];
    float wait = .7f;
    int rate;
    Texture texture;

public:
    Granular(int sr, uint32_t seed, Texture mode) : rng{seed | 1u}, rate(sr), texture(mode) {
        for (auto &cloud : clouds)
            cloud.source.resize(sr / 8);
    }

    Stereo next(Stereo bed, Stereo leaves, bool strike) {
        float dt = 1.f / rate;
        bool water = texture == Texture::Rain;
        if (wait > 0)
            wait -= dt;
        Stereo sum;
        for (int i = 0; i < 3; i++) {
            auto &c = clouds[i];
            if (c.elapsed >= c.duration) {
                if (wait > 0 || (water && !strike))
                    continue;
                const float airHz[] = {110, 293.66f, 440};
                float hz = water ? rng.between(760, 1420) : airHz[i] * rng.between(.991f, 1.009f);
                c.start(rng, water, hz, water ? rng.white() : i * .8f - .8f,
                        water ? rng.between(.85f, 2.1f) : rng.between(20, 38));
                wait = water ? rng.between(1.5f, 4.8f) : rng.between(6, 11);
            }
            Stereo signal = water ? leaves : bed;
            sum = sum + c.play(signal.l + signal.r * (i % 2 ? -.45f : .75f), dt, rng);
        }
        return sum;
    }
};

// A sustained open harmony carried on the wind. The short vowel grains
// overlap across slightly detuned voices. Long independent reflections
// shift the bright edge of the sound around a stable, low centre.
class Hum {
    struct Voice {
        float phase = 0, pitch = 0, level = 0, formant = 0, breath = 0, edge = 0;
        Stereo pan;
        float next(float dt, float noise) {
            phase += pitch * dt;
            phase -= int(phase);
            float window = wave(.5f * phase);
            float vowel = window * window * wave(formant * phase);
            float air = noise * window;
            return level * (wave(phase) + edge * wave(2 * phase - .05f) + breath * vowel + .56f * air);
        }
    };
    // The delay taps share the same source but travel at different rates.
    struct Current {
        std::vector<float> memory;
        int head = 0;
        float offset = 0, speed = 0, brightness = 0;
        Stereo position;
        Pole shade;
        Stereo next(float input) {
            memory[head] = input;
            offset += speed;
            float pos = head - offset;
            if (pos < 0)
                pos += memory.size();
            // Adding the buffer length to a small negative fraction can
            // round up to the end of the buffer at the wrap point.
            if (pos >= float(memory.size()))
                pos = 0;
            int i = int(pos);
            float value = memory[i] + (pos - i) * (memory[(i + 1) % memory.size()] - memory[i]);
            if (++head == int(memory.size()))
                head = 0;
            return position * shade.next(value, brightness);
        }
    };
    std::array<Voice, 27> voices;
    std::array<Current, 4> currents;
    Canopy hall;
    float dt;
    float shine = 0;
    float arc[4] = {}, glint[4] = {}, energy[4] = {};
    uint64_t sample = 0;
    float rotation = 0;
    Pole breeze[2];
    static float open(float phase) { return .5f - .5f * wave(phase + .25f); }
    void conduct(float t) {
        const float partials[] = {587.33f, 659.26f, 880, 1174.66f};
        for (int i = 0; i < 4; i++) {
            float w = open(t * (.039f + .0063f * i) + .37f * i);
            float turn = wave(t * (.105f - .007f * i) + .36f * i);
            glint[i] = dt * partials[i] * (1 + .0036f * turn + .005f * (w - 1));
            energy[i] = .0055f * w * w / (1 + .20f * i) * open(t * .022f + .13f * i);
        }

        float wake = std::clamp((t - .6f) / 5.f, 0.f, 1.f);
        shine = wake * wake * (3 - 2 * wake);
        float rise = open(t / 51 + .05f);
        float answer = open(t / 77 + .89f);
        float warmth = open(t / 102 + .19f);
        float shimmer = open(t / 38 + .94f);
        float tide = open(t / 89 + .09f);
        rotation = wave(t / 19) + .57f * wave(t / 27 + .11f);
        // Root, open fifths and a suspended ninth. Upper partials are
        // allowed to surface at different times without changing key.
        constexpr float hz[] = {73.42f, 110, 146.83f, 220, 293.66f, 329.63f, 369.99f, 554.37f, 880};
        const float level[] = {.016f + .012f * warmth, .010f + .012f * rise,    .015f + .008f * tide,
                               .011f + .011f * warmth, .009f + .009f * shimmer, .003f + .014f * rise,
                               .001f + .012f * answer, .006f * shimmer,         .005f * rise};
        for (int n = 0; n < int(voices.size()); ++n) {
            auto &v = voices[n];
            int group = n / 3;
            float d = float(n % 3) - 1;
            float slip = wave(t * (.036f + n * .0013f) + .13f * n);
            float pulse = wave(t * (.06f + n * .0017f) + .48f * n);
            float movement = wave(t * (.024f + n * .0008f) + .221f * n);
            v.pitch = hz[group] * (1 + d * (.0018f + .0005f * slip) + .0015f * slip + .00071f * pulse);
            float lift = .42f + .25f * rise + .21f * movement + .09f * pulse;
            v.level = shine * level[group] *
                      (group < 3    ? .70f
                       : group == 3 ? .85f
                                    : 1.25f) *
                      (.29f + .085f * slip + .065f * pulse);
            v.formant = std::max(1.3f, (280 + 690 * lift) / hz[group]);
            v.breath = (.16f + .95f * lift) * (group < 2 ? .22f : .84f);
            v.edge = (.055f + .17f * lift) * (group > 3 ? .51f : 1);
            v.pan = Stereo::pan((d * .49f + .38f * movement) * (group < 2 ? .3f : 1.f));
        }
        for (int i = 0; i < 4; ++i) {
            auto &c = currents[i];
            float orbit = wave(t * (.046f + .009f * i) + .25f * i);
            float target = (.041f + i * .053f + .006f * orbit + .0015f * wave(t * .20f + i * .43f)) / dt;
            if (!sample)
                c.offset = target;
            c.speed = (target - c.offset) / 64;
            c.brightness = .080f + .063f * wave(t * .063f + i * .22f);
            c.position = Stereo::pan(.91f * orbit);
        }
    }

public:
    explicit Hum(int rate) : hall(rate), dt(1.f / rate) {
        for (int i = 0; i < int(voices.size()); ++i)
            voices[i].phase = std::fmod(i * .714f, 1.f);
        for (auto &c : currents)
            c.memory.resize(rate / 4);
    }
    Stereo next(Stereo bed) {
        if (sample % 64 == 0)
            conduct(float(sample * double(dt)));
        ++sample;
        float air[] = {breeze[0].next(bed.l * 32, .17f), breeze[1].next(bed.r * 32, .17f)};
        Stereo dry, halo;
        for (int i = 0; i < int(voices.size()); ++i) {
            auto &v = voices[i];
            dry = dry + v.pan * v.next(dt, air[i % 2]);
        }
        for (int i = 0; i < 4; i++) {
            arc[i] += glint[i];
            arc[i] -= int(arc[i]);
            dry = dry + currents[i].position * (shine * energy[i] * wave(arc[i]));
        }
        for (int i = 0; i < 4; ++i)
            halo = halo + currents[i].next(i % 2 ? dry.l : dry.r);
        Stereo cloud = dry * .58f + halo * .30f;
        return cloud + hall.step(cloud, rotation, .946f) * .76f;
    }
};

// Vary loudness at the actual crossings. Smooth the frame samples just
// enough to suppress steps. Phase steering reverses with the middle ring.
class GyroPulse {
    double carrier = 0;
    Pole gain, position, crossing, sweep, distance, pitch, breath, air;
    Noise wind{0x9827a3b};

public:
    bool audible() const { return gain.value > 1.e-7f; }
    Stereo next(float dt, const Scene &target) {
        const float level = gain.next(target.balance == Balance::Garden ? 0.f : .010f, dt * 3);
        const float pan = position.next(std::clamp(target.pan, -1.f, 1.f), dt * 12);
        const float pass = crossing.next(target.crossing, dt * 140);
        const float turn = sweep.next(target.sweep, dt * 140);
        // Normalize against Home, with a short glide through layout changes.
        const float nearGain = distance.next(std::clamp(target.size / .68f, 0.f, 1.12f), dt * 14);
        const bool singing = target.chirp != Chirp::Off;
        const float hz = singing ? pitch.next(target.pitch, dt * 80) : 185.f;
        carrier += hz * dt;
        carrier -= int(carrier);
        const float phase = float(carrier);
        const float offset = target.binaural ? .28f * turn : 0.f;
        Stereo voice = {wave(phase - offset), wave(phase + offset)};
        if (singing) {
            // A little filtered air on the upper partials. The independent
            // generator leaves rain, wind and the visual clock untouched.
            const float flutter = breath.next(wind.white(), 240 * dt);
            const float mist = air.next(wind.white(), 3100 * dt);
            const float lift = target.chirp == Chirp::Air ? 1.f : .48f;
            float color = (.16f + .95f * flutter) * wave(2 * phase + turn)
                        + .055f * wave(3 * phase - turn)
                        + .64f * mist * wave(phase);
            voice = voice + Stereo{color * lift, color * lift};
        } else if (target.phased) {
            // Sweep a second copy of the octave through the first. Leave
            // the fundamental centered so the voice keeps its weight in mono.
            float color = .18f * (wave(2 * phase) + wave(2 * phase + 1.28f * turn))
                          + .085f * wave(3 * phase - .63f * turn);
            voice = voice + Stereo{color, color};
        }
        auto balance = Stereo::pan(.72f * pan);
        const float contour = singing ? (target.chirp == Chirp::Air ? .96f : 1.10f) * pass
                                      : .36f + 1.18f * pass;
        float volume = level * contour * nearGain;
        return {volume * balance.l * voice.l, volume * balance.r * voice.r};
    }
};

class Sound {
    const int rate;
    const float dt;
    Noise rng;
    Phrasing phrase;
    Canopy canopy;
    GyroPulse pulse;
    std::optional<Hum> hum;
    std::optional<Granular> grains;
    Scene scene;
    uint64_t samples = 0;
    float swell = 0, shimmer = 0, drift = 0, tide = 0;
    std::array<Drop, 48> drops{};
    std::array<Call, 4> calls{};
    Reed reeds[2];
    int notes = 0, callIndex = 0;
    bool reply = false, flashed = false;
    float pitch = 0, side = 0, nextCall = 2.3f, nextDrop = .84f, nextTap = 0;
    std::array<Leaf, 9> leaves{{{-.78f, 1.2f, .17f},
                                {.35f, .88f, .06f},
                                {-.23f, .72f, .37f},
                                {.77f, 1.4f, .23f},
                                {.05f, .62f, .52f},
                                {-.57f, .74f, .29f},
                                {.56f, 1.16f, .46f},
                                {-.39f, .94f, .09f},
                                {.19f, 1.3f, .33f}}};
    float thunderWait = 0;
    float rollTime = 20, rollSide = 0, rollLevel = 0, rumble = 0;
    Pole distant, deep;
    struct Bank {
        Pole earth, air, leaf, mist, spray, cloud, thunder, dc, veil;
    };
    Bank banks[2];

    void weather(const Scene &target) {
        // Smooth at control rate. The last part of a roll can outlive the rain.
        const float a = 1 - std::exp(-64 * dt / .14f);
        auto follow = [a](float &v, float x) { v += a * (std::clamp(x, 0.f, 1.f) - v); };
        follow(scene.daylight, target.daylight);
        follow(scene.snow, target.snow);
        follow(scene.rain, target.rain);
        for (int i = 0; i < 2; ++i)
            follow(scene.wind[i], target.wind[i]);
        if (target.lightning < .025f)
            flashed = false;
        if (thunderWait > 0)
            thunderWait -= 64 * dt;
        if (target.lightning > .072f && !flashed && thunderWait <= 0) {
            thunderWait = rng.between(125, 250);
            flashed = true;
            rollTime = -rng.between(.96f, 1.76f);
            rollSide = .68f * rng.white();
            rollLevel = rng.between(.74f, 1.f);
        }
        if (rollTime >= 18) {
            rumble = 0;
            return;
        }
        rollTime += 64 * dt;
        float t = std::max(0.f, rollTime);
        rumble = rollLevel * (1 - std::exp(-4 * t)) * std::exp(-.55f * t) *
                 (.78f + .13f * wave(.87f * t) + .09f * wave(1.64f * t));
    }

    void airMotion(float t) {
        t *= .1f;
        swell = .5f + .5f * wave(.055f * t + .09f * wave(.038f * t));
        shimmer = .5f + .5f * wave(.082f * t + .18f);
        tide = .5f + .5f * wave(.031f * t + .4f);
        drift = wave(.118f * t) + .46f * wave(.069f * t);
    }

    void wildlife() {
        if (phrase.amount(Phrasing::Bank) > .25f && (nextCall -= dt) <= 0) {
            if (!notes) {
                notes = 1 + int(3 * rng.unit());
                pitch = rng.between(1610, 3150) * (1 - .29f * scene.daylight);
                side = .84f * rng.white();
                reply = false;
            }
            float activity = (1 - .84f * scene.rain) * (1 - .79f * scene.snow);
            calls[callIndex].start(rng, pitch, side, .0085f * activity, reply);
            callIndex = (callIndex + 1) % int(calls.size());
            if (--notes)
                nextCall = rng.between(.19f, .48f);
            else if (!reply && rng.unit() < .72f) {
                reply = true;
                notes = 1 + int(2 * rng.unit());
                pitch *= rng.between(.68f, .89f);
                side = -side;
                nextCall = rng.between(.9f, 1.9f);
            } else
                nextCall = rng.between(33, 84);
        }
        float water = phrase.amount(Phrasing::Water);
        bool pool = water > .1f && (nextDrop -= dt) <= 0;
        nextTap -= dt;
        if (!pool && (scene.rain < .002f || nextTap > 0))
            return;
        if (pool)
            nextDrop = rng.between(7, 27) / (1 + scene.rain * 1.3f);
        else
            nextTap = -std::log(.0001f + .9999f * rng.unit()) / (14 + 390 * scene.rain);
        float size = rng.unit();
        float gain = pool ? (.005f + .012f * size) * (1 - .92f * scene.snow) * water
                          : (.002f + .015f * size * size) * std::min(1.f, 4 * scene.rain);
        for (auto &drop : drops) {
            if (drop.env < .000012f) {
                drop.strike(rng, float(rate), gain, pool);
                break;
            }
        }
    }

    float forest(int i, float farThunder) {
        auto &b = banks[i];
        float n = rng.white(), patter = rng.white();
        float wind = scene.wind[i], rain = scene.rain;
        float earth = b.earth.next(n, .011f);
        float air = b.air.next(n, .052f) - earth;
        float foliage = b.leaf.next(n, .22f) - air - earth;
        float mist = b.mist.next(patter, .085f);
        float spray = b.spray.next(patter, .62f) - mist;
        float rustle =
            (.68f + phrase.level * (.16f * swell + .12f * (i ? tide : shimmer))) * (1 - .6f * scene.snow);
        float reed = reeds[i].next(rng.white(), dt, wind);
        float chorus = phrase.amount(Phrasing::Bank) * reed * (i ? shimmer * tide : (1 - shimmer) * swell);
        chorus *= (1 - .72f * scene.daylight) * (1 - .87f * scene.snow);
        float body = earth * (.144f * rustle + .23f * wind) + air * (.038f * rustle + .081f * wind) +
                     foliage * (.0065f * rustle + .024f * wind * wind);
        float shower = rain * (.88f + .15f * wind) * (.064f * mist + .014f * spray);
        float cloud = b.cloud.next(rng.white(), .025f);
        float roll = b.thunder.next(cloud, .021f);
        float thunder = (farThunder + .89f * roll) * (1 + rollSide * (i ? 1 : -1));
        return body + chorus + .84f * shower + rumble * thunder * 1.14f;
    }

    float output(int i, float x) {
        // Diffuse the brightest transients while keeping the air in the stereo field.
        x = .22f * x + .78f * banks[i].veil.next(x, .48f - .15f * scene.snow);
        x -= banks[i].dc.next(x, .0036f);
        // Soft ceiling for coincident impacts. Leave generous headroom for UI audio.
        return .86f * std::tanh(1.75f * x);
    }

public:
    static constexpr uint32_t previewSeed = 0x781cdabu;
    explicit Sound(int sampleRate = 48000, uint32_t seed = previewSeed, Texture texture = Texture::Natural)
        : rate(sampleRate), dt(1.f / rate), rng{seed ? seed : 1}, canopy(rate) {
        reeds[0].coefficient = 1.982f * std::cos(tau * 2540 * dt);
        reeds[1].coefficient = 1.982f * std::cos(tau * 3320 * dt);
        if (texture == Texture::Hum)
            hum.emplace(rate);
        else if (texture != Texture::Natural)
            grains.emplace(rate, seed, texture);
        scene.presence = 0;
    }

    void render(float *stereo, int frames, const Scene &target) {
        // Vesper remains a separate garden study. Leave the pulse room
        // in the low register, even when auditioning it in the rain.
        const bool solo = target.balance == Balance::Solo;
        const bool garden = target.balance == Balance::Garden;
        const float forestGain = solo ? 0.f : garden ? 1.f : .20f;
        for (int j = 0; j < frames; ++j, ++samples) {
            if (samples % 64 == 0) {
                weather(target);
                phrase.advance(64 * dt, rng);
                // All slow modulations share a 100,000 s period. Keep float phases small.
                airMotion(float(double(samples % (uint64_t(rate) * 100000)) / rate));
            }
            scene.presence += (target.presence - scene.presence) * dt * (target.presence == 0 ? 19 : 6);
            wildlife();
            bool strike = false;
            Stereo patter;
            for (auto &leaf : leaves) {
                patter = patter + leaf.next(rng, dt, scene.rain, strike);
            }
            Stereo voice, taps;
            for (auto &call : calls)
                voice = voice + call.next(dt) * phrase.amount(Phrasing::Bank);
            for (auto &drop : drops)
                if (drop.env >= .000012f)
                    taps = taps + drop.next(rng.white());
            float far = deep.next(distant.next(rng.white(), .019f), .014f);
            Stereo bed = {forest(0, far), forest(1, far)};
            Stereo halo = grains ? grains->next(bed, patter, strike) : Stereo{};
            Stereo space = canopy.step(halo * .95f + voice * 1.5f + taps * .31f + patter * .19f + bed * .32f,
                                       drift, .84f - .05f * scene.snow);
            Stereo mix = (bed + halo + voice * .43f + taps * .69f + patter + space) * (scene.presence * forestGain);
            if (hum && garden)
                mix = mix + hum->next(bed) * scene.presence;
            if (target.balance != Balance::Garden || pulse.audible())
                mix = mix + pulse.next(dt, target) * scene.presence;
            *stereo++ = output(0, mix.l);
            *stereo++ = output(1, mix.r);
        }
    }
};
} // namespace garden
