// No audio device, Qt or recordings required.
#include "../GardenSound.h"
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
        GyroPulse pulse;
        Scene scene;
        scene.binaural = headphones;
        Stereo prev;
        for (float hz : {1.f, 3.f, 0.f}) {
            scene.pulseRate = hz;
            int left = 0, right = 0, peaks = 0;
            float peak = 0;
            bool high = false;
            for (int i = 0; i < rate * 4; ++i) {
                auto v = pulse.next(dt, scene);
                require(std::abs(v.l - prev.l) < .001f && std::abs(v.r - prev.r) < .001f,
                        "continuous phase through speed changes");
                if (!headphones)
                    require(v.l == v.r, "shared speaker pulse at center");
                if (i >= 2 * rate) {
                    left += prev.l < 0 && v.l >= 0;
                    right += prev.r < 0 && v.r >= 0;
                }
                // Ten milliseconds span at least one carrier cycle. Establish
                // the envelope during warmup before counting rising edges.
                peak = std::max(peak, std::abs(v.l));
                if ((i + 1) % (rate / 100) == 0) {
                    if (i >= 2 * rate && !high && peak > .008f)
                        ++peaks;
                    if (peak > .008f || peak < .006f)
                        high = peak > .008f;
                    peak = 0;
                }
                prev = v;
            }
            if (hz == 0)
                require(std::abs(prev.l) + std::abs(prev.r) < .0001f, "stopped rings fade out");
            else if (headphones)
                require(right - left == 2 * hz && right + left == 740, "stable pitch, split follows rings");
            else
                require(peaks == 2 * hz, "speaker envelope follows rings");
        }
    }
}

static void checkBalance(int rate) {
    Sound rain(rate, 1, Texture::Hum), clear(rate, 2), garden(rate, 1, Texture::Hum);
    Scene scene;
    scene.pulseRate = 2;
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
