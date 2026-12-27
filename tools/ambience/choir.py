# /// script
# requires-python = ">=3.13,<3.14"
# dependencies = [
#   "numpy==2.5.5",
#   "scipy==1.18.1",
#   "soundfile==0.14.0",
# ]
# ///
"""Afterglow | Original wordless choir for Crux Garden.

Run "uv run choir.py" with ffmpeg on PATH or run with Python 3.13, numpy, scipy, and soundfile.
No input audio is used.
This writes a 24-bit continuous loop and a listening copy with a gentle fade.
"""

from pathlib import Path

import numpy as np
import soundfile as sf
from scipy import fft, signal

out = Path(__file__).resolve().parent
hz = 24000
duration = 78
N = hz * duration
pad = hz * 8
n = N + pad
rng = np.random.default_rng(731991)
t = np.arange(n, dtype=np.float32) / hz - 4.0
t_ctl = np.arange(0, n + 240, 240) / hz - 4.0
root = 103.826  # Ab2
tau = 2 * np.pi
db = lambda x: 10.0 ** (x / 20.0)
u = rng.uniform


def cycle_noise(period):
    # Inner drift smooths across breath groups and avoids a fixed tremolo rate.
    a = rng.standard_normal(len(t_ctl))
    k = signal.windows.hann(max(4, round(100 * period)))
    b = signal.fftconvolve(a, k, mode="same")
    return b / b.std()


def crest(x, c, w):
    return np.exp(-0.5 * (((x - c + duration / 2) % duration - duration / 2) / w) ** 2)


def expand(values):
    # 100 Hz control curves with linear interpolation.
    from scipy.ndimage import zoom

    return zoom(
        np.asarray(values, np.float32), (n + 1) / len(values), order=1, prefilter=False
    )[:-1]


def fold(a):
    w = (0.5 - 0.5 * np.cos(tau * 0.5 * np.arange(pad, dtype=np.float64) / pad)).astype(
        "f"
    )[:, None]
    a[:pad] = a[:pad] * np.sqrt(w) + a[N:] * np.sqrt(1 - w)
    return np.roll(a[:N], -pad // 2, axis=0)


def shape(a, freqs, levels):
    f = np.fft.rfftfreq(len(a), 1.0 / hz)
    gain = db(np.interp(f, freqs, levels)).astype("f")
    return fft.irfft(fft.rfft(a, axis=0) * gain[:, None], axis=0)


def loudness(a):
    return np.sqrt(np.mean(np.square(a), dtype="d"))


def level(a, decibels):
    return a * (db(decibels) / loudness(a)).astype("f")


def voice(f, detune, soprano):
    slow = cycle_noise(4.8)
    cents = detune + 3.1 * slow + 1.7 * cycle_noise(0.39) + 0.66 * cycle_noise(0.09)
    flutter = 4.9 + u(-0.65, 0.65) + 0.24 * cycle_noise(1.7)
    vibrato = (6.2 if soprano else 2.7) * (1 + 0.25 * cycle_noise(2.4))
    cents += vibrato * np.sin(tau * np.cumsum(flutter) / 100 + u(0, tau))
    freq = f * np.exp2(cents / 1200.0)
    phase = np.cumsum(expand(freq), dtype=np.float64)
    phase *= tau / hz
    phase += u(0, tau)
    # Reduce the unwrapped phase in double precision before float oscillators.
    phi = np.remainder(phase, tau).astype("f")
    power = 1.0 + 0.14 * cycle_noise(5.4) + 0.044 * cycle_noise(0.9)
    # Staggered vowel entries in long phrases. No synchronized gaps.
    breath = np.ones_like(t_ctl)
    at = u(-6, 6)
    while at < duration + 7:
        breath -= 0.87 * np.exp(-0.5 * ((t_ctl - at) / u(0.33, 0.68)) ** 2)
        at += u(7.0, 14.0)
    amp = expand(power * breath)
    return phi, amp


def section(f, count, gains, bloom, soprano=False):
    bus = np.zeros((n, 2), np.float32)
    for singer in range(count):
        phi, amp = voice(f, rng.normal(0, 6 if soprano else 5.1), soprano)
        pan = (singer + 0.5) / count + u(-0.14, 0.14)
        pan = (0.06 + 0.88 * np.clip(pan, 0, 1)) * np.pi / 2
        # Two formant colours from each individual glottal phase.
        dark, light = [np.zeros(n, np.float32) for _ in range(2)]
        for h, (closed, opened) in enumerate(gains, 1):
            phase_shift = -0.35 * np.arctan((f * h - 460.0) / 135) - 0.35 * np.arctan(
                (f * h - 1000.0) / 220
            )
            partial = np.sin(phi * h + np.float32(phase_shift))
            tilt = rng.normal(0, 1.1)
            dark += partial * np.float32(db(closed + tilt))
            light += partial * np.float32(db(opened + tilt))
        vowel = np.clip(0.1 + 0.72 * bloom + 0.13 * cycle_noise(6.0), 0.0, 1.0)
        wave = (dark + (light - dark) * expand(vowel)) * amp
        bus[:, 0] += np.cos(pan).astype("f") * wave
        # A real interaural time difference for each chorister.
        delay = round(12 * np.sin(2 * pan - np.pi / 2))
        bus[:, 1] += np.sin(pan).astype("f") * np.roll(wave, -delay)
    return fold(bus)


def soften(a):
    # Level gently across phrases, preserving the inside of each breath.
    rms = np.mean(a.reshape(-1, hz // 20, 2) ** 2, axis=(1, 2))
    win = signal.windows.hann(47)
    smooth = np.convolve(np.pad(rms, 23, mode="wrap"), win / win.sum(), mode="valid")
    gain = np.clip((rms.mean() / smooth) ** 0.33, 0.77, 1.4)
    ix = np.arange(len(a), dtype="d") * (20 / hz) - 0.5
    return (
        a
        * np.interp(ix, np.arange(len(gain)), gain, period=len(gain)).astype("f")[
            :, None
        ]
    )


def room(src, seconds, width):
    # Independent early and late paths in each ear. Circular convolution keeps
    # the entire tail through the start of a repeat.
    bus = np.zeros_like(src)
    axis = np.arange(N) / hz
    field = np.exp(-6.91 * axis / seconds) * np.minimum(
        1.0, np.maximum(0.0, axis - 0.036) * 12
    )
    for speaker in range(2):
        x = fft.rfft(src[:, speaker])
        for ear in range(2):
            ir = rng.standard_normal(N, dtype="f") * field.astype("f")
            for _ in range(23):
                ir[round(hz * u(0.029, 0.138))] += rng.normal(0, 4)
            bus[:, ear] += fft.irfft(x * fft.rfft(ir)) * (
                1 if speaker == ear else width
            )
    return shape(
        bus, [0, 57, 182, 380, 1000, 3000, 7000, 10000], [-50, -2, -1, 0, 1, 0, -5, -24]
    )


def cloud(f, partials, width):
    # Thousands of fine spectral grains carry breath into a diffuse pitch.
    for h, g in enumerate(partials, 1):
        center = f * h
        if center > 9400:
            break
        sigma = width * center + 0.15
        k = round(center * duration)
        r = round(4.5 * sigma * duration)
        bell = np.exp(
            -0.25
            * ((np.arange(-r, r + 1) + k - center * duration) / (sigma * duration)) ** 2
        )
        if h == 1:
            spectrum = np.zeros((N // 2 + 1, 2), np.complex64)
        grain = rng.standard_normal((len(bell), 2)) + 1j * rng.standard_normal(
            (len(bell), 2)
        )
        spectrum[k - r : k + r + 1] += grain * bell[:, None] * db(g) / np.sqrt(sigma)
    return fft.irfft(spectrum, axis=0)


def compose():
    # A single suspended Ab chord. Fifth and major third sit just inside
    # equal temperament. Dynamics move between parts instead of changing key.
    a = (
        crest(t_ctl, 16, 4.6)
        + 0.73 * crest(t_ctl, 48, 7)
        + 0.22 * crest(t_ctl, 69, 3.6)
    )
    b = 0.68 * crest(t_ctl, 28, 5.7) + crest(t_ctl, 62, 5.5)
    c = (
        0.65 * crest(t_ctl, 4, 7.6)
        + 0.9 * crest(t_ctl, 38, 5.1)
        + 0.32 * crest(t_ctl, 68, 6)
    )
    low = [
        (0, 0),
        (-20, -14),
        (-23, -17),
        (-26, -21),
        (-31, -20),
        (-40, -26),
        (-38, -28),
        (-38, -27),
    ]
    tenor = [
        (0, 0),
        (-15, -10),
        (-27, -15),
        (-24, -10),
        (-28, -19),
        (-31, -22),
        (-39, -24),
        (-29, -18),
        (-38, -23),
        (-41, -26),
        (-43, -27),
        (-35, -19),
        (-38, -29),
        (-43, -33),
        (-36, -25),
        (-39, -28),
    ]
    high = [
        (0, 0),
        (-10, -4),
        (-25, -18),
        (-21, -13),
        (-28, -20),
        (-24, -12),
        (-31, -22),
        (-25, -15),
        (-38, -31),
        (-42, -29),
        (-48, -34),
        (-32, -21),
        (-47, -35),
        (-49, -37),
        (-44, -33),
        (-39, -25),
    ]
    parts = np.zeros((N, 2), np.float32)
    ambience = np.zeros_like(parts)
    for ratio, db_gain, curve, intensity, nvoices, vowels in [
        (0.627, -18.0, c, 0.18, 4, low),
        (1.0, -7.0, b, 0.14, 8, low),
        (1.125, -13.0, c, 0.32, 6, low),
        (1.254, -6.0, 0.61 * c + 0.5 * a, 0.12, 8, low),
        (1.5, -10.0, b, 0.24, 6, low),
        (2.0, -6.0, a, 0.18, 9, tenor),
        (2.506, -17.0, b, 0.28, 5, tenor),
        (3.0, -16.0, c, 0.34, 5, tenor),
        (4.0, -16.0, a, 0.53, 8, high),
        (5.01, -19.0, b, 0.44, 5, high),
        (6.0, -26.0, c, 0.55, 4, high),
        (8.0, -25.0, a, 0.68, 5, high),
    ]:
        print("Voices %.2f Hz" % (root * ratio), flush=True)
        group = section(root * ratio, nvoices, vowels, curve, ratio >= 3)
        breath = expand(1.0 - intensity + intensity * curve)[pad // 2 : N + pad // 2]
        body = level(soften(group), db_gain) * breath[:, None]
        space = room(body, 10.3 if ratio < 3 else 14.0, 0.86)
        parts += level(body, db_gain - 5.0)
        ambience += level(soften(space), db_gain - 2.0)
    choir = soften(parts + ambience)
    mist = np.zeros_like(choir)
    for ratio, gain, curve in [
        (2, -27, a),
        (3, -28, c),
        (4, -23, a),
        (5, -25, b),
        (6, -31, c),
    ]:
        shroud = cloud(
            root * ratio,
            [
                0,
                -3,
                -13,
                -9,
                -20,
                -15,
                -25,
                -16,
                -29,
                -29,
                -31,
                -24,
                -34,
                -31,
                -36,
                -31,
            ],
            0.013,
        )
        mist += (
            level(shroud, gain)
            * expand(0.48 + 0.52 * curve)[pad // 2 : N + pad // 2, None]
        )
    air = shape(
        rng.standard_normal((N, 2), dtype="f"),
        [0, 350, 880, 1500, 2450, 3150, 4800, 7500, 10500],
        [-60, -34, -16, -7, 0, -1, -12, -18, -50],
    )
    air *= expand(0.74 + 0.2 * a + 0.12 * b)[pad // 2 : N + pad // 2, None]
    mix = choir + mist + level(air, -36.0)
    return mix


def finish(mix):
    # Tonal balance and gentle room asymmetry compensation. No peak limiting.
    freq = [
        0,
        38,
        60,
        105,
        118,
        132,
        155,
        205,
        239,
        410,
        555,
        825,
        1050,
        1280,
        1650,
        2200,
        2800,
        3350,
        4500,
        6400,
        9700,
        12000,
    ]
    gain = [
        -80,
        -25,
        1.0,
        -0.5,
        -0.8,
        0.45,
        -0.8,
        0.7,
        0.1,
        0.0,
        -0.5,
        -0.4,
        -2.9,
        -2.8,
        -2.3,
        -1.0,
        -1.5,
        -1.4,
        -3.0,
        -5.5,
        -8.0,
        -42,
    ]
    diff = np.array(
        [
            0,
            0.5,
            0.55,
            0.62,
            0.0,
            -0.55,
            -1.45,
            -1.15,
            0,
            0,
            0,
            0,
            0,
            0,
            0,
            0,
            0,
            0,
            0,
            0,
            0,
            0,
        ]
    )
    mix[:, 0:1] = shape(mix[:, 0:1], freq, gain + diff)
    mix[:, 1:2] = shape(mix[:, 1:2], freq, gain - diff)
    side = shape(
        (mix[:, 0:1] - mix[:, 1:2]) * 0.5,
        [0, 70, 110, 350, 15000],
        [-4, -2, 0.45, 0.9, 0.9],
    )
    mid = mix.mean(axis=1, keepdims=True)
    mix = np.column_stack((mid + side, mid - side))
    seconds = np.arange(N, dtype=np.float32) / hz
    glow = (
        0.78 * crest(seconds, 16.0, 5.0)
        - 0.68 * crest(seconds, 30.0, 5.7)
        + 0.70 * crest(seconds, 48.0, 7.4)
        - 0.45 * crest(seconds, 67.0, 4.6)
    )
    mix *= db(glow)[:, None]
    # Pad by wrapping to preserve filter continuity at the loop point.
    mix = signal.resample_poly(mix, 2, 1, axis=0, padtype="wrap")
    mix = level(mix, -21.5)
    assert np.max(abs(mix)) < 0.89
    sf.write(out / "Afterglow-Loop.wav", mix, hz * 2, subtype="PCM_24")
    mix[: hz * 4] *= np.sin(np.linspace(0.0, np.pi / 2, hz * 4))[:, None] ** 2
    mix[-hz * 9 :] *= np.sin(np.linspace(np.pi / 2, 0.0, hz * 9))[:, None] ** 2
    import subprocess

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
            "title=Afterglow",
            "-metadata",
            "album=Crux Garden",
            "-movflags",
            "+faststart",
            str(out / "Afterglow.m4a"),
        ],
        input=mix.astype("<f4").tobytes(),
        check=True,
    )


if __name__ == "__main__":
    finish(compose())
