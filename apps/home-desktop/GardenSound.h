#pragma once
// Stereo synthesis shared by the live device and the offline film renderer.
// All time is sample time. A change of forecast never restarts a voice or tail.
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <vector>

namespace garden {

struct Scene {
    float daylight = 0, bloom = 0, rain = 0, snow = 0, lightning = 0;
    float wind[2] = {};
    float presence = 1;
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
// before absorption. Slightly flexing the paths diffuses sustained notes.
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

// Damped membranes excited by drops. Tiny noisy impacts outnumber the
// occasional hollow, rising bubble. Each strike has its own position.
struct Drop {
    Stereo position;
    float env = 0, decay = 0, phase = 0, step = 0, rise = 0, splash = 0;
    Pole skin, attack;
    float tone = 1;
    void strike(Noise &rng, float rate, float level, bool pool) {
        float size = rng.unit();
        float hz = pool ? rng.between(640, 2070) : 360 + 4800 * size * size;
        phase = 0;
        step = hz / rate;
        rise = pool ? rng.between(1.00006f, 1.00022f) : .99997f;
        decay = std::exp(-(pool ? rng.between(52, 112) : 105 + 280 * size) / rate);
        env = level;
        tone = pool ? 1.f : .78f;
        splash = pool ? 1.7f : 2.6f;
        position = Stereo::pan(.96f * rng.white());
        attack.value = skin.value = 0;
    }
    Stereo next(float noise) {
        if (env < .000012f)
            return {};
        phase += step;
        step *= rise;
        float tap = tone * wave(phase) + splash * skin.next(noise, .41f);
        splash *= .9978f;
        env *= decay;
        // Round the leading edge as if heard through a second layer of leaves.
        return position * (tap * env * attack.next(1, .019f));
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

// Overlapping swells. A quiet breath of filtered air roughens the
// harmonic edges, with two drifting lobes arriving from different sides.
struct Current {
    float phase = 0, second = 0, pitch = 0, u = 1, speed = 0, amplitude = 0, pan = 0;
    Pole breath;
    Stereo next(Noise &rng, float dt) {
        if (u >= 1) {
            const float partials[] = {164.81f, 220, 293.66f, 329.63f, 440, 493.88f, 659.25f};
            pitch = partials[int(rng.unit() * 7)];
            speed = rng.between(.0042f, .0078f);
            amplitude = rng.between(.005f, .009f) * std::sqrt(260 / pitch);
            pan = .9f * rng.white();
            u = 0;
        }
        u += dt * speed;
        float swell = wave(u * .5f);
        float air = breath.next(rng.white(), .018f);
        float hz = pitch * (.988f + .012f * std::min(1.f, u * 4) + .0018f * wave(2 * u) + .006f * air);
        phase += dt * hz;
        second += dt * (hz + .37f + .55f * pan);
        phase -= int(phase);
        second -= int(second);
        float tone = wave(phase) + .25f * wave(phase * 2 + .1f * wave(second));
        float a = amplitude * swell * swell;
        float place = pan * wave(u * .5f + .21f);
        return {a * ((.67f - place * .33f) * tone + (.32f + .2f * place) * wave(second) + air),
                a * ((.67f + place * .33f) * wave(second) + (.32f - .2f * place) * tone + air)};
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
// the space itself. Wind, weather and the lowest resonance stay continuous.
struct Phrasing {
    enum Gesture { Bloom, Bank, Water } gesture = Bloom;
    double elapsed = 44, span = 192;
    float level = 0;
    void advance(float seconds, Noise &rng) {
        elapsed += seconds;
        if (elapsed >= span) {
            elapsed = -rng.between(120, 240);
            gesture = gesture == Bloom ? (rng.unit() < .6f ? Bank : Water) : Bloom;
            span = rng.between(140, 255);
        }
        float arc = wave(.5f * std::max(0., elapsed) / span);
        level = arc * arc;
    }
    float amount(Gesture type) const { return gesture == type ? level : 0; }
};

class Sound {
    const int rate;
    const float dt;
    Noise rng;
    Phrasing phrase;
    Canopy canopy;
    Scene scene;
    uint64_t samples = 0;
    float swell = 0, shimmer = 0, drift = 0, tide = 0;
    float haloPhase = 0, haloPitch = 0, depth = 0;
    std::array<float, 9> phase{}, amp{}, increment{};
    std::array<Stereo, 9> spread{};
    std::array<Drop, 48> drops{};
    std::array<Call, 4> calls{};
    Current currents[3];
    Reed reeds[2];
    int notes = 0, callIndex = 0;
    bool reply = false, flashed = false;
    float pitch = 0, side = 0, nextCall = 2.3f, nextDrop = .84f, nextTap = 0;
    // A few nearby leaves retain their pitch and place. Runoff lands on
    // the same leaf in small, irregular groups above the diffuse rain.
    struct Leaf {
        float pan, hz, wait;
        int remaining = 0;
    };
    Leaf leaves[5] = {
        {-.78f, 720, .17f}, {.35f, 1090, .06f}, {-.23f, 1610, .37f}, {.77f, 520, .23f}, {.05f, 2130, .52f}};

    void patter() {
        if (scene.rain < .002f)
            return;
        for (auto &leaf : leaves) {
            if ((leaf.wait -= dt) > 0)
                continue;
            if (!leaf.remaining)
                leaf.remaining = 1 + int(rng.unit() * 3);
            leaf.wait =
                --leaf.remaining ? rng.between(.062f, .212f) : rng.between(.22f, 1.25f) / (.46f + scene.rain);
            for (auto &drop : drops) {
                if (drop.env >= .000012f)
                    continue;
                float weight = rng.between(.019f, .053f) * std::min(1.f, 2 * scene.rain);
                drop.strike(rng, float(rate), weight, false);
                drop.position = Stereo::pan(leaf.pan + .085f * rng.white());
                drop.step = leaf.hz * rng.between(.88f, 1.12f) * dt;
                drop.decay = std::exp(-dt * rng.between(85, 174));
                drop.splash = 3.05f;
                drop.tone = .52f;
                break;
            }
        }
    }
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
        // Only the most distant overtones track an individual flower.
        scene.bloom += (target.bloom - scene.bloom) * (64 * dt / 8);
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

    void resonance(float t) {
        // Slowly moving, imperfect partials of a single deep resonance.
        // The upper reflections open as the luminous flowers breathe.
        t *= .1f;
        swell = .5f + .5f * wave(.055f * t + .09f * wave(.038f * t));
        shimmer = .5f + .5f * wave(.082f * t + .18f);
        tide = .5f + .5f * wave(.031f * t + .4f);
        drift = wave(.118f * t) + .46f * wave(.069f * t);
        // The deep resonance falls away between irregular swells.
        depth = .34f + .53f * tide + .11f * swell;
        haloPitch = dt * (874 + 6 * scene.bloom + 1.4f * drift);
        const float hz[] = {73.416f, 110.01f, 146.69f, 147.03f, 220.07f, 329.8f, 440.33f, 552.2f, 660.32f};
        float bloom = phrase.amount(Phrasing::Bloom);
        float light = .16f + .48f * scene.bloom + .28f * shimmer + .15f * scene.daylight;
        const float gains[] = {.023f + .011f * swell, .012f + .009f * tide, .010f,         .010f,
                               .009f + .005f * swell, .013f * light,        .008f * light, .0034f * light,
                               .0038f * light};
        for (int i = 0; i < 9; ++i) {
            float mod = wave(t * (.019f + i * .0043f) + i * .37f);
            increment[i] = dt * hz[i] * (1 + .00085f * mod + .00032f * drift);
            amp[i] =
                gains[i] * (.78f + .22f * wave(t * (.037f + i * .006f) + i * .24f)) * (i < 4 ? depth : .74f);
            // Keep a dim, steady fundamental in the spaces between phrases.
            const float quiet[] = {.009f, .004f, .0025f, 0, .0015f, 0, 0, 0, 0};
            amp[i] = quiet[i] + bloom * (amp[i] - quiet[i]);
            float pan = i < 2 ? .08f * mod : ((i % 2 ? .61f : -.61f) + .24f * mod);
            spread[i] = Stereo::pan(pan);
        }
    }

    Stereo plasma() {
        Stereo glow;
        for (int i = 0; i < 9; ++i) {
            phase[i] += increment[i];
            if (phase[i] >= 1)
                phase[i] -= 1;
            float bend = i < 4 ? 0 : (.06f + .045f * swell) * wave(phase[0]);
            glow = glow + spread[i] * (amp[i] * wave(phase[i] + bend));
        }
        haloPhase += haloPitch;
        haloPhase -= int(haloPhase);
        float open = .0024f * phrase.amount(Phrasing::Bloom) * scene.bloom * scene.bloom;
        float light = wave(haloPhase + .12f * wave(phase[5]));
        return glow * (1 - .28f * scene.rain) + Stereo{light, wave(haloPhase - .1f * wave(phase[4]))} * open;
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
                          : (.001f + .023f * size * size * size) * std::min(1.f, 4 * scene.rain);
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
        float leaves = b.leaf.next(n, .22f) - air - earth;
        float mist = b.mist.next(patter, .085f);
        float spray = b.spray.next(patter, .62f) - mist;
        float rustle =
            (.68f + phrase.level * (.16f * swell + .12f * (i ? tide : shimmer))) * (1 - .6f * scene.snow);
        float reed = reeds[i].next(rng.white(), dt, wind);
        float chorus = phrase.amount(Phrasing::Bank) * reed * (i ? shimmer * tide : (1 - shimmer) * swell);
        chorus *= (1 - .72f * scene.daylight) * (1 - .87f * scene.snow);
        float body = earth * (.144f * rustle + .23f * wind) + air * (.038f * rustle + .081f * wind) +
                     leaves * (.0065f * rustle + .024f * wind * wind);
        float shower = rain * (.88f + .15f * wind) * (.060f * mist + .013f * spray);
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
    explicit Sound(int sampleRate = 48000, uint32_t seed = 0x781cdabu)
        : rate(sampleRate), dt(1.f / rate), rng{seed ? seed : 1}, canopy(rate) {
        reeds[0].coefficient = 1.982f * std::cos(tau * 2540 * dt);
        reeds[1].coefficient = 1.982f * std::cos(tau * 3320 * dt);
        scene.presence = 0;
        for (int i = 0; i < 3; ++i) {
            currents[i].next(rng, dt);
            currents[i].u = i * .28f;
        }
    }

    void render(float *stereo, int frames, const Scene &target) {
        for (int j = 0; j < frames; ++j, ++samples) {
            if (samples % 64 == 0) {
                weather(target);
                phrase.advance(64 * dt, rng);
                // All slow modulations share a 100,000 s period. Keep float phases small.
                resonance(float(double(samples % (uint64_t(rate) * 100000)) / rate));
            }
            scene.presence += (target.presence - scene.presence) * dt * (target.presence == 0 ? 19 : 6);
            wildlife();
            patter();
            Stereo voice, taps;
            for (auto &call : calls)
                voice = voice + call.next(dt) * phrase.amount(Phrasing::Bank);
            for (auto &drop : drops)
                if (drop.env >= .000012f)
                    taps = taps + drop.next(rng.white());
            float far = deep.next(distant.next(rng.white(), .019f), .014f);
            Stereo bed = {forest(0, far), forest(1, far)};
            Stereo hum = plasma();
            Stereo choir;
            for (auto &current : currents)
                choir = choir + current.next(rng, dt);
            choir = choir * phrase.amount(Phrasing::Bloom) * (.68f + .12f * scene.bloom + .15f * scene.snow);
            hum = hum + choir;
            Stereo space = canopy.step(voice * 1.5f + taps * .63f + hum * .94f + bed * .40f, drift,
                                       .926f - .05f * scene.snow);
            Stereo mix = (bed + hum * .83f + voice * .43f + taps * .66f + space) * scene.presence;
            *stereo++ = output(0, mix.l);
            *stereo++ = output(1, mix.r);
        }
    }
};
} // namespace garden
