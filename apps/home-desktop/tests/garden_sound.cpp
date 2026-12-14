// No audio device, Qt or recordings required.
#include "../GardenSound.h"
#include <complex>
#include <cstdio>
#include <cstdlib>

using namespace garden;

static void require(bool ok, const char *message) {
    if (!ok) {
        std::fprintf(stderr, "Garden sound check failed: %s\n", message);
        std::exit(1);
    }
}

struct Meter {
    double power = 0, air = 0, sides = 0;
    float previous = 0;
    void measure(const std::vector<float> &audio) {
        for (size_t i = 0; i < audio.size(); i += 2) {
            float l = audio[i], r = audio[i + 1];
            require(std::abs(l) <= .86f && std::abs(r) <= .86f, "finite with headroom");
            power += l * l + r * r;
            air += (l - previous) * (l - previous);
            sides += (l - r) * (l - r);
            previous = l;
        }
    }
};

static Meter check(Scene scene, int rate) {
    Sound synth(rate);
    std::vector<float> buffer(rate * 2);
    synth.render(buffer.data(), rate, scene);
    Meter levels;
    for (int i = 0; i < 4; ++i) {
        synth.render(buffer.data(), rate, scene);
        levels.measure(buffer);
    }
    require(levels.power > 1 && levels.sides > .02 * levels.power, "audible stereo");
    scene.presence = 0;
    synth.render(buffer.data(), rate, scene);
    require(std::abs(buffer.back()) < .00001f, "fade to silence");
    return levels;
}

static void checkPulse(int rate) {
    const float dt = 1.f / rate;
    for (bool headphones : {false, true}) {
        for (bool low : {false, true}) {
            GyroPulse pulse, distant, hidden;
            Scene scene;
            scene.balance = Balance::Solo;
            scene.binaural = headphones;
            scene.low = low;
            scene.phased = low;
            Stereo prev;
            double left = 0, right = 0, sides = 0;
            int hits = 0, leftCycles = 0, rightCycles = 0;
            bool aligned = false;
            // Two full revolutions, including the wrap through the logo.
            for (int frame = 0; frame < 1440; ++frame) {
                const float a = tau * (frame % 720) / 720;
                scene.crossings(-1.104f - a, -1.104f + a, -a);
                const float relative = 2 * scene.earPhase;
                const bool inPhase = std::abs(relative - std::round(relative)) < .01f;
                if (headphones && inPhase && !aligned) {
                    require(scene.crossing > .99f, "beat aligned with visible crossing");
                    ++hits;
                }
                aligned = inPhase;
                for (int j = 0; j < rate / 60; ++j) {
                    scene.size = .68f;
                    auto v = pulse.next(dt, scene);
                    scene.size = .34f;
                    auto far = distant.next(dt, scene);
                    scene.size = 0;
                    require(hidden.next(dt, scene).l == 0, "hidden Gyro is silent");
                    require(std::abs(v.l - 2 * far.l) < 1.e-6f, "gain follows distance");
                    require(std::abs(v.l - prev.l) < .001f && std::abs(v.r - prev.r) < .001f,
                            "continuous phase across visual seam");
                    sides += (v.l - v.r) * (v.l - v.r);
                    left += v.l * v.l;
                    right += v.r * v.r;
                    leftCycles += prev.l < 0 && v.l >= 0;
                    rightCycles += prev.r < 0 && v.r >= 0;
                    prev = v;
                }
                // Neither ear should drop away between passes after startup.
                if (frame % 6 == 5) {
                    if (frame > 90) {
                        for (double power : {left, right}) {
                            const double rms = std::sqrt(power * 10 / rate);
                            require(rms > .0032 && rms < .0052, "sustained drone in both ears");
                        }
                    }
                    left = right = 0;
                }
            }
            require(headphones ? sides > 0 && hits == 12 : sides == 0, "six stereo beats per turn");
            require(std::abs((rightCycles - leftCycles) - (headphones ? 12 : 0)) <= 1,
                    "carrier separation follows rotation");
            require(std::abs((leftCycles + rightCycles) / 48. - (low ? 146.83 : 185.)) < .1,
                    "stable center pitch");
            scene.balance = Balance::Garden;
            for (int i = 0; i < rate * 4; ++i)
                pulse.next(dt, scene);
            require(!pulse.audible(), "disabled voice fades out");
        }
    }
}

// Measure the leading pair in isolation. Counting zero crossings of a
// chord would also count the quieter Warp Core partials.
static void checkResonance(int rate) {
    using Complex = std::complex<double>;
    for (bool low : {false, true}) {
        Scene scene;
        scene.balance = Balance::Solo;
        scene.resonant = scene.binaural = scene.phased = true;
        scene.low = low;
        GyroPulse pulse;
        const double hz = low ? 123.471 : 184.997;
        const double foundation = low ? 184.997 : 123.471;
        for (float offset : {0.f, .25f}) {
            scene.earPhase = offset;
            for (int i = 0; i < rate; ++i)
                pulse.next(1.f / rate, scene);
            Complex l, r, base, color;
            for (int i = 0; i < rate; ++i) {
                auto v = pulse.next(1.f / rate, scene);
                const double t = double(tau) * i / rate;
                const double window = (1 - std::cos(t)) / rate;
                auto basis = std::polar(window, -hz * t);
                l += double(v.l) * basis;
                r += double(v.r) * basis;
                base += double(v.l) * std::polar(window, -foundation * t);
                color += double(v.r) * std::polar(window, -233.082 * t);
            }
            require(std::abs(l) > .002 && std::abs(r) > .002, "steady leading pair");
            require(std::abs(offset == 0 ? l - r : l + r) < .00002, "carrier follows ring phase");
            require(std::abs(base) > .001 && std::abs(color) > .0003, "quieter resonances present");
            require(std::abs(base) < .6 * std::abs(l) && std::abs(color) < .25 * std::abs(r),
                    "resonances leave space for crossing beat");
        }
    }
}

static void checkBalance(int rate) {
    Sound rain(rate, 1, Texture::Hum), clear(rate, 2), garden(rate, 1, Texture::Hum), forest(rate, 1);
    Scene scene;
    scene.crossings(0, 0, tau / 4);
    scene.balance = Balance::Solo;
    std::vector<float> solo(rate * 2), dry(rate * 2), mix(rate * 2);
    for (int i = 0; i < 3; ++i) {
        clear.render(dry.data(), rate, scene);
        Scene wet = scene;
        wet.rain = .52f;
        rain.render(solo.data(), rate, wet);
        require(solo == dry, "solo excludes weather and hum");
        wet.balance = Balance::Gyro;
        garden.render(mix.data(), rate, wet);
        forest.render(dry.data(), rate, wet);
        require(mix == dry, "Vesper stays out of the Gyro mix");
    }
    double pulse = 0, background = 0;
    for (size_t i = 0; i < solo.size(); ++i) {
        pulse += solo[i] * solo[i];
        background += (mix[i] - solo[i]) * (mix[i] - solo[i]);
    }
    require(background > 0 && pulse > background, "Gyro leads the audible garden");
}

static void checkHum(int rate) {
    Sound a(rate, 1, Texture::Hum), b(rate, 1, Texture::Hum), dry(rate, 1);
    Scene scene;
    std::vector<float> ref(rate * 2), whole(rate * 2), split(rate * 2);
    Meter m;
    for (int i = 0; i < 7; ++i) {
        if (i == 3)
            scene.rain = .52f;
        if (i == 6)
            scene.presence = 0;
        a.render(whole.data(), rate, scene);
        for (int j = 0; j < rate; j += 253)
            b.render(split.data() + 2 * j, std::min(253, rate - j), scene);
        dry.render(ref.data(), rate, scene);
        require(whole == split, "hum is independent of block size");
        if (i == 0)
            require(std::equal(whole.begin(), whole.begin() + rate, ref.begin()), "gentle entrance");
        if (i == 2 || i == 5)
            require(whole != ref, "hum in clear and wet weather");
        m.measure(whole);
    }
    require(std::abs(whole.back()) < .00001f, "hum respects mute");
}

static void checkTextures(int rate) {
    Sound dry(rate), air(rate, Sound::previewSeed, Texture::Air),
        rain(rate, Sound::previewSeed, Texture::Rain);
    Scene scene;
    std::vector<float> ref(rate * 2), a(rate * 2), b(rate * 2);
    Meter wet, sky;
    for (int i = 0; i < 12; ++i) {
        if (i == 5)
            scene.rain = .52f;
        dry.render(ref.data(), rate, scene);
        air.render(a.data(), rate, scene);
        rain.render(b.data(), rate, scene);
        sky.measure(a);
        wet.measure(b);
        if (i < 5)
            require(b == ref, "no grains without raindrops");
        if (i == 0)
            require(std::equal(ref.begin(), ref.begin() + rate, a.begin()), "unmodified initial air");
        if (i == 4)
            require(a != ref, "air grains audible in clear weather");
        if (i == 6)
            require(b != ref, "rain grains follow leaf impacts");
    }
    require(wet.sides > 0 && sky.sides > 0, "stereo texture");
}

int main() {
    Phrasing phrase;
    Noise rng{123};
    for (int i = 0; i < 10; ++i) {
        require(phrase.span >= 120, "phrases last minutes");
        phrase.advance(float(phrase.span - phrase.elapsed) + .1f, rng);
        require(phrase.elapsed <= -120 && phrase.level == 0, "uninterrupted quiet between phrases");
    }
    Scene rain, snow, storm;
    rain.rain = .52f;
    snow.snow = 1;
    storm.rain = storm.lightning = storm.wind[0] = storm.wind[1] = 1;
    for (int rate : {44100, 48000}) {
        checkTextures(rate);
        checkHum(rate);
        checkPulse(rate);
        checkResonance(rate);
        checkBalance(rate);
        auto clear = check({}, rate);
        auto wet = check(rain, rate);
        auto cold = check(snow, rate);
        auto loud = check(storm, rate);
        require(wet.air > clear.air && loud.air > wet.air && cold.air < clear.air, "weather texture");
    }
    Sound a, b;
    std::vector<float> whole(96000), split(96000);
    a.render(whole.data(), 48000, rain);
    for (int i = 0; i < 48000; i += 353)
        b.render(split.data() + 2 * i, std::min(353, 48000 - i), rain);
    require(whole == split, "callback sizes must not change the mix");
    a.render(whole.data(), 48000, rain); // compare two settled intervals
    for (int i = 0; i < 24; ++i)
        a.render(split.data(), 48000, rain);
    require(whole != split, "no 24 second reset");
    std::puts("Garden sound checks passed");
}
