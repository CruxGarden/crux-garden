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
        scene.balance = Balance::Solo;
        scene.binaural = headphones;
        scene.phased = headphones;
        Stereo prev;
        // Accelerate through one turn, checking all three pairs of passes.
        // No pulse clock or speed is supplied to the synth.
        int hits = 0;
        bool high = false;
        double energy = 0, sides = 0;
        const int block = rate / 100;
        for (int i = 0; i < 12 * rate; ++i) {
            if (i % block == 0) {
                const float time = i / (12.f * rate);
                const float angle = tau * time * (.5f + .5f * time);
                scene.crossings(-1.104f - angle, -1.104f + angle, -angle);
            }
            auto v = pulse.next(dt, scene);
            require(std::abs(v.l - prev.l) < .001f && std::abs(v.r - prev.r) < .001f,
                    "continuous waveform through speed changes");
            sides += (v.l - v.r) * (v.l - v.r);
            energy += v.l * v.l;
            if ((i + 1) % block == 0) {
                float rms = std::sqrt(energy / block);
                if (!high && rms > .006f) {
                    ++hits;
                    high = true;
                }
                if (rms < .004f)
                    high = false;
                if (scene.crossing > .98f)
                    require(high, "sound rises when a ring crosses the orb");
                if (scene.crossing < .03f)
                    require(!high, "no extra beat between crossings");
                energy = 0;
            }
            prev = v;
        }
        require(hits == 6, "one swell per crossing");
        require(headphones ? sides > 0 : sides == 0, "stereo phase only in headphone mode");
        scene.balance = Balance::Garden;
        for (int i = 0; i < rate * 4; ++i)
            prev = pulse.next(dt, scene);
        require(!pulse.audible(), "disabled pulse fades out");
    }
}

static void checkChirps(int rate) {
    for (auto mode : {Chirp::Warm, Chirp::Air}) {
        Scene scene;
        scene.balance = Balance::Solo;
        scene.chirp = mode;
        scene.crossings(0, 0, 0);
        require(scene.crossing < .0001f, "no call on face-on rings");
        GyroPulse home, distant, hidden;
        int hits = 0;
        bool high = false;
        double power = 0;
        const int block = rate / 60;
        for (int frame = 0; frame < 480; ++frame) {
            const float angle = tau * frame / 480;
            scene.crossings(-1.104f - angle, -1.104f + angle, -angle, 3);
            if (scene.crossing > .9f && !high)
                ++hits;
            high = scene.crossing > .9f;
            double energy = 0;
            for (int i = 0; i < block; ++i) {
                scene.size = .68f;
                float a = home.next(1.f / rate, scene).l;
                scene.size = .34f;
                float b = distant.next(1.f / rate, scene).l;
                scene.size = 0;
                require(hidden.next(1.f / rate, scene).l == 0, "hidden Gyro is silent");
                require(std::abs(a - 2 * b) < 1.e-6f, "distance scales only the voice");
                energy += a * a;
            }
            if (high)
                require(energy > .001, "audible at the crossing");
            if (scene.crossing < .00001f)
                require(energy < .00001, "rest between chirps");
            power += energy;
        }
        require(hits == 6 && power > 0, "six calls per turn");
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
        checkBalance(rate);
        checkChirps(rate);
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
