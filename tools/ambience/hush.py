# /// script
# requires-python = ">=3.13,<3.14"
# dependencies = [
#   "numpy==2.5.5",
#   "scipy==1.18.1",
#   "soundfile==0.14.0",
# ]
# ///
"""Hush. Run beside choir.py and its Afterglow-Loop.wav, with the same dependencies.
Two phase-aligned hum beds for a slow local-time blend, plus a short rain audition.
All audio is synthesized. The audition compresses the day for comparison only.
"""

import subprocess

import numpy as np
import soundfile as sf
from choir import (
    N,
    cycle_noise,
    db,
    expand,
    fold,
    hz,
    level,
    loudness,
    n,
    out,
    rng,
    room,
    root,
    shape,
    soften,
    t_ctl,
    tau,
    u,
)
from scipy import signal


def smooth(x):
    x = np.clip(x, 0.0, 1.0)
    return x * x * (3.0 - 2.0 * x)


def hum(pitch, upper):
    # Each singer returns a little flat after a breath and settles into pitch.
    air = np.ones_like(t_ctl)
    onset = np.zeros_like(air)
    at = u(-8, 5)
    while at < t_ctl[-1] + 2:
        dt = t_ctl - at
        air -= 0.99 * np.exp(-0.5 * (dt / u(0.48, 0.75)) ** 2)
        onset += np.exp(-0.5 * ((dt - 0.55) / 0.39) ** 2)
        at += u(9, 16)
    air = np.clip(air, 0, 1)
    rate = u(4.55, 5.35) + 0.16 * cycle_noise(1.6)
    vibrato = np.sin(tau * np.cumsum(rate) / 100 + u(0, tau))
    cents = (
        rng.normal(0, 4)
        + 3.4 * cycle_noise(2.8)
        + 1.4 * cycle_noise(0.28)
        + 0.66 * cycle_noise(0.08)
        - u(9, 21) * onset
        + vibrato
        * (u(8, 14) if upper else u(5, 10))
        * air
        * (1 + 0.19 * cycle_noise(2.6))
    )
    freq = pitch * np.exp2(cents / 1200)
    phi = np.remainder(
        np.cumsum(expand(freq), dtype="d") * (tau / hz) + u(0, tau), tau
    ).astype("f")
    # Closed lips. A nasal resonance below 350 Hz, a hollow in the oral
    # range and much softer upper resonances. Never open into a sung vowel.
    size = u(0.94, 1.06) * (1.055 if upper else 0.98)
    motion = cycle_noise(4.5)
    pole = size * (285 + 12 * motion)
    body = np.clip(
        0.95 + 0.085 * cycle_noise(3.9) + 0.025 * cycle_noise(0.43), 0.6, 1.3
    )
    source = np.zeros(n, "f")
    for h in range(1, int(3850 / pitch) + 1):
        x = h * freq

        def bell(center, width, x=x):
            return 1 / (1 + ((x - center) / width) ** 2)

        gain = (
            0.16
            + 1.02 * bell(pole, 109)
            + 0.27 * bell(1020 * size + 21 * motion, 118)
            + 0.24 * bell(2080 * size, 170)
            + 0.105 * bell(2740 * size, 200)
        )
        gain *= (
            (1 - 0.77 * bell(635 * size, 175)) * h ** (-1.19) * db(rng.normal(0, 0.85))
        )
        phase = -0.72 * np.arctan((h * pitch - 285 * size) / 92) - 0.45 * np.arctan(
            (h * pitch - 1020 * size) / 156
        )
        source += np.sin(h * phi + np.float32(phase)) * expand(gain)
    return level(source * expand(air * body), -20)


def beds():
    original, rate = sf.read(out / "Afterglow-Loop.wav", dtype="float32")
    assert rate == 2 * hz and original.shape == (2 * N, 2)
    original = signal.resample_poly(original, 1, 2, axis=0, padtype="wrap")
    dawn = level(original, -9)
    midnight = level(original, -11)
    # A single held Ab chord. Same singers in both mixes. Change their
    # distance and balance while retaining their timing across the day.
    for ratio, count, day, night, azimuth in [
        (1, 5, -11, -8, -0.29),
        (1.5, 5, -12, -11, 0.29),
        (2, 6, -6, -6, -0.05),
        (2.506, 5, -10, -16, 0.35),
        (3, 5, -11, -20, -0.37),
        (4, 4, -18, -32, 0.10),
    ]:
        print("Humming", round(root * ratio, 1), flush=True)
        group = np.zeros((n, 2), "f")
        for i in range(count):
            mono = hum(root * ratio, ratio >= 2.5)
            pan = azimuth + u(-0.38, 0.38)
            angle = (1 + pan) * tau / 8
            group[:, 0] += np.cos(angle) * mono
            group[:, 1] += np.sin(angle) * np.roll(mono, -round(pan * 11))
        direct = soften(fold(group))
        tail = room(direct, 7.3, 0.75)
        voices = soften(level(direct, 0) + level(tail, -3.2))
        dawn += level(voices, day)
        midnight += level(voices, night)
    for mix, target in [(dawn, -26.5), (midnight, -36.5)]:
        mix = shape(
            soften(mix),
            [0, 50, 95, 220, 410, 690, 1050, 1600, 2600, 5000, 12000],
            [-60, -18, -2, 0, -1, -3, -1, -3, -4, -9, -65],
        )
        yield level(mix, target)


def rain():
    # A canopy wash and diffuse, overlapping droplets with no hard transients.
    result = np.zeros((N, 2), "f")
    for length, attack, rate, cut, gain in [
        (0.14, 0.014, 172, 1700, -8),
        (0.064, 0.006, 320, 2900, -11),
        (0.23, 0.027, 17, 1120, -19),
    ]:
        layer = np.zeros_like(result)
        x = np.arange(round(hz * length)) / hz
        envelope = ((1 - np.exp(-x / attack)) * np.exp(-6 * x / length)).astype("f")
        for pos in rng.integers(0, N - len(x), int(N / hz * rate)):
            pan = u(0, tau / 4)
            noise = rng.standard_normal(len(x), dtype="f") * envelope * u(0.08, 1) ** 2
            layer[pos : pos + len(x)] += noise[:, None] * np.array(
                [np.cos(pan), np.sin(pan)], "f"
            )
        layer = shape(
            layer, [0, 130, 400, cut, cut * 2, 10000], [-70, -23, -4, 0, -11, -42]
        )
        result += level(layer, gain)
    diffuse = shape(
        rng.standard_normal((N, 2), dtype="f"),
        [0, 57, 150, 430, 1000, 2300, 4100, 8400, 12000],
        [-80, -26, -1, 0, -4, -9, -13, -27, -60],
    )
    result += level(diffuse, 0)
    return level(result, -34.0)


def export(name, mix, loop=True):
    data = signal.resample_poly(mix, 2, 1, axis=0, padtype="wrap")
    print(
        name, 20 * np.log10(loudness(data)), "dB RMS, peak", abs(data).max(), flush=True
    )
    assert np.max(abs(data)) < 0.9
    if loop:
        sf.write(out / (name + "-Loop.wav"), data, hz * 2, subtype="PCM_24")
    x = np.arange(len(data)) / (hz * 2)
    data *= (smooth(x / 2) * smooth((x[-1] - x) / 4))[:, None]
    subprocess.run(
        [
            "ffmpeg",
            "-loglevel",
            "error",
            "-y",
            "-f",
            "f32le",
            "-ar",
            str(hz * 2),
            "-ac",
            "2",
            "-i",
            "pipe:0",
            "-c:a",
            "aac",
            "-b:a",
            "256k",
            "-metadata",
            "title=" + name,
            "-movflags",
            "+faststart",
            str(out / (name + ".m4a")),
        ],
        input=data.astype("<f4").tobytes(),
        check=True,
    )


if __name__ == "__main__":
    dawn, night = beds()
    export("Hush-Dawn", dawn)
    export("Hush-Midnight", night)
    t = np.arange(N) / hz
    blend = smooth((t - 25) / 20)[:, None]
    canopy = smooth((t - 9) / 9) * smooth((71 - t) / 10)
    export(
        "Hush-Rain",
        dawn * (1 - blend) + night * blend + rain() * canopy[:, None],
        False,
    )
