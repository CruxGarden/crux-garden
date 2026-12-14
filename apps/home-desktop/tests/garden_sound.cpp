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
