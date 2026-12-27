# /// script
# requires-python = ">=3.13,<3.14"
# dependencies = [
#   "numpy==2.5.5",
#   "scipy==1.18.1",
#   "soundfile==0.14.0",
# ]
# ///
"""Original stereo nature beds. Run uv run garden_nature.py OUTPUT_DIRECTORY.

All filters, envelopes and arrivals wrap in time. The four lengths are
coprime, so crossing a seam in one bed never resets the other sounds.
The mixer changes gains while these loops keep playing.
"""

import argparse
from pathlib import Path

import numpy as np
import soundfile as sf
from scipy import fft, signal

HZ = 24000
RMS = 10 ** (-24 / 20)


def unit(x):
    return x / np.sqrt(np.mean(x * x))


class Field:
    def __init__(self, seconds):
        self.seconds = seconds
        self.n = seconds * HZ
        self.rng = np.random.default_rng(61500 + seconds)
        self.freq = fft.rfftfreq(self.n, 1 / HZ).astype("f")
        self.mix = np.zeros((self.n, 2), "f")

    def sway(self, seconds):
        """Bounded, non-rhythmic modulation. Include the seam in the curve."""
        k = max(5, round(self.seconds / seconds))
        return np.tanh(signal.resample(self.rng.standard_normal(k, "f"), self.n))

    def band(self, low, high):
        # A gradual shoulder on either side keeps the beds free of pitched edges.
        f = self.freq
        weight = f**2 / (f**2 + low**2) / (1 + (f / high) ** 4)
        return unit(fft.irfft(fft.rfft(self.rng.standard_normal(self.n, "f")) * weight))

    def wash(self, gain, low, high, width, envelope):
        # Shared pressure in the middle, independent turbulence on either side.
        shared = self.band(low, high) * np.sqrt(1 - width)
        for side in range(2):
            texture = self.band(low, high) * np.sqrt(width)
            self.mix[:, side] += gain * envelope * (shared + texture)

    def scatter(self, gain, rate, duration, low, high, envelope, bubbles=False):
        """Distribute many small, soft grains at different bearings and depths."""
        rng = self.rng
        longest = int(duration * HZ * 1.6)
        layer = np.zeros((self.n + longest + 24, 2), "f")
        times = np.arange(longest, dtype="f") / HZ
        for pos in rng.integers(0, self.n, round(rate * self.seconds)):
            size = rng.uniform(0.65, 1.5)
            n = round(duration * HZ * size)
            x = times[:n]
            u = x / x[-1]
            profile = (1 - np.exp(-u * 27)) ** 2 * np.exp(-6 * u)
            if bubbles:
                # Smaller cavities ring higher and disappear sooner. Pressure
                # increases slightly as each air pocket contracts in the stream.
                freq = np.exp(rng.uniform(np.log(low), np.log(high))) / size
                grain = np.sin(2 * np.pi * x * freq * (1 + 0.17 * u))
            else:
                grain = rng.standard_normal(n, "f")
            grain *= profile * rng.uniform(0.3, 1.0) ** 2
            pan = rng.uniform(-0.97, 0.97)
            for side, sign in enumerate((-1, 1)):
                i = pos + round(7 * (1 - sign * pan))
                layer[i : i + n, side] += grain * np.sqrt(1 + sign * pan)
        layer[: len(layer) - self.n] += layer[self.n :]
        layer = layer[: self.n]
        f = self.freq
        weight = f**2 / (f**2 + low**2) / (1 + (f / high) ** 4)
        layer = fft.irfft(fft.rfft(layer, axis=0) * weight[:, None], axis=0)
        self.mix += gain * unit(layer) * envelope[:, None]

    def air(self):
        gust = self.sway(7.2)
        # Slow pressure under the canopy. The treetops answer a little later.
        self.wash(0.50, 68, 183, 0.14, 1 + 0.22 * gust)
        self.wash(0.82, 118, 580, 0.58, 1 + 0.24 * gust + 0.08 * self.sway(1.8))
        high = 1 + 0.34 * np.roll(gust, HZ) + 0.16 * self.sway(2.1)
        self.wash(0.38, 388, 1820, 0.83, high)
        self.wash(0.14, 1150, 4380, 0.87, high * (1 + 0.09 * self.sway(0.3)))

    def water(self):
        # A low current and turbulent shallows behind several banks of bubbles.
        eddy = 1 + 0.14 * self.sway(4.3) + 0.12 * self.sway(0.62)
        self.wash(0.59, 112, 445, 0.26, 1 + 0.09 * self.sway(6.7))
        self.wash(0.65, 285, 1290, 0.68, eddy)
        self.wash(0.26, 1020, 3640, 0.76, 1 + 0.11 * self.sway(1.2))
        self.scatter(0.29, 117, 0.082, 410, 1340, eddy, bubbles=True)
        self.scatter(0.19, 247, 0.046, 930, 2740, eddy, bubbles=True)
        self.scatter(0.15, 73, 0.09, 1220, 4800, eddy)

    def leaves(self):
        gust = 1 + 0.46 * self.sway(3.5) + 0.18 * self.sway(0.74)
        flutter = 1 + 0.19 * self.sway(0.13) + 0.08 * self.sway(0.039)
        self.wash(0.52, 185, 710, 0.39, gust)
        self.wash(0.61, 410, 1830, 0.8, gust * flutter)
        self.wash(0.21, 1040, 4210, 0.89, gust * flutter)
        self.scatter(0.39, 94, 0.21, 640, 2380, gust * flutter)
        self.scatter(0.19, 125, 0.083, 1970, 4680, np.roll(gust, HZ // 3) * flutter)

    def rain(self):
        # No ringing surfaces. Vary the grain length from a broad soft leaf
        # flexing near the listener to thousands of small drops far overhead.
        shower = 1 + 0.105 * self.sway(6.2) + 0.048 * self.sway(1.5)
        self.wash(0.43, 125, 610, 0.32, shower)
        self.wash(0.54, 390, 1680, 0.74, shower)
        self.wash(0.30, 1130, 3590, 0.89, shower)
        self.scatter(0.32, 73, 0.16, 320, 1280, shower)
        self.scatter(0.40, 187, 0.092, 615, 2460, shower)
        self.scatter(0.23, 390, 0.053, 1550, 4880, shower)

    def save(self, path):
        audio = signal.resample_poly(self.mix, 2, 1, axis=0, padtype="wrap")
        audio *= RMS / np.sqrt(np.mean(audio**2, axis=0, dtype="d"))
        peak = np.max(np.abs(audio))
        corr = np.corrcoef(audio.T)[0, 1]
        # Compare the single step at the join with other steps in the loop.
        steps = np.diff(audio, axis=0)
        seam = np.max(np.abs(audio[-1] - audio[0]) / np.std(steps, axis=0, dtype="d"))
        if not (peak < 0.8 and 0.15 < corr < 0.8 and seam < 4):
            raise ValueError(f"{path}: {peak=}, {corr=}, {seam=}")
        sf.write(path, audio, HZ * 2, subtype="PCM_24")
        print(
            f"{path.name} {self.seconds}s peak {peak:.3f} L/R {corr:.3f} join {seam:.2f}σ"
        )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    directory = parser.parse_args().directory
    directory.mkdir(parents=True, exist_ok=True)
    for render, duration in [
        (Field.air, 47),
        (Field.water, 53),
        (Field.leaves, 59),
        (Field.rain, 61),
    ]:
        field = Field(duration)
        render(field)
        field.save(directory / f"{render.__name__}.wav")
