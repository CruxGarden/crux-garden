# /// script
# requires-python = ">=3.13,<3.14"
# dependencies = [
#   "numpy==2.5.5",
#   "scipy==1.18.1",
#   "soundfile==0.14.0",
# ]
# ///
"""Render three independent, seamless 48 kHz stereo stems for the Garden mixer.

Run uv run tools/ambience/garden_hum.py OUTPUT_DIRECTORY. Uses the original
Hush singers and Afterglow voices directly. No pre-rendered input required.
"""

import argparse
from pathlib import Path

import choir as c
import numpy as np
import soundfile as sf
from hush import hum
from scipy import signal


def undercurrent(airy):
    # Two banks of gently drifting oscillators under the breathing voices.
    # Integer turns, including those of the vibrato, keep each path periodic.
    field = np.zeros((c.N, 2), "f")
    turn = c.tau * np.arange(c.N) / c.N
    notes = (3, 4, 5) if airy else (1, 1.5, 2)
    for i, ratio in enumerate(notes):
        pitch = c.root * ratio
        cycle = round(pitch * c.duration)
        for side in (-1, 1):
            drift = (1.9 + i * 0.88) * np.sin((i + 3) * turn + 2.6 * side)
            drift += 0.29 * np.sin((i + 13) * turn + 1.8 * side)
            phase = cycle * turn + drift + 0.54 * side
            light = 0.5 + 0.5 * np.sin((i + 1) * turn + 0.75 * side)
            if airy:
                # A 3:1 FM modulator produces second and fourth
                # harmonics. The sidebands grow as the vowel slowly opens.
                index = 0.08 + 0.26 * light
                oscillator = np.sin(phase + index * np.sin(3 * phase))
            else:
                # Rounded triangle through a slowly opening two-pole filter
                # and a soft saturator. Keep the fundamental firmly centered.
                cutoff = 340 + 210 * light
                oscillator = np.zeros_like(turn)
                for h in (1, 3, 5, 7, 9):
                    gain = 1 / np.sqrt(1 + (pitch * h / cutoff) ** 4)
                    oscillator += (-1) ** (h // 2) * gain * np.sin(h * phase) / h**2
                oscillator = np.tanh(0.76 * oscillator)
            angle = (1 + side * (0.32 if airy else 0.14)) * c.tau / 8
            tone = oscillator * (0.67 + 0.33 * light) * c.db(-i * 2)
            field[:, 0] += tone * np.cos(angle)
            field[:, 1] += tone * np.sin(angle)
    return field


def warmth():
    # The low pair carries the room even with the airy voices faded right out.
    # Stagger the breaths and let the outer singers scatter into the side field.
    chorus = np.zeros((c.N, 2), "f")
    for ratio, count, gain, center in [
        (1, 6, -3, -0.09),
        (1.5, 6, -5, 0.14),
        (2, 8, 0, -0.06),
        (2.5, 5, -12, 0.15),
        (3, 4, -17, -0.14),
    ]:
        group = np.zeros((c.n, 2), "f")
        for offset in np.linspace(-0.58, 0.58, count):
            singer = hum(c.root * ratio, ratio >= 2.5)
            azimuth = center + offset + c.u(-0.06, 0.06)
            angle = (1 + azimuth) * c.tau / 8
            group[:, 0] += np.cos(angle) * singer
            group[:, 1] += np.sin(angle) * np.roll(singer, -round(azimuth * 11))
        dry = c.soften(c.fold(group))
        haze = c.room(dry, 8.1, 0.78)
        voices = c.level(dry, 0) + c.level(c.soften(haze), -2.4)
        chorus += c.level(c.soften(voices), gain)
    chorus += c.level(undercurrent(False), -10)
    return c.shape(
        c.soften(chorus),
        [0, 48, 100, 210, 300, 650, 1000, 1900, 3400, 8000, 12000],
        [-80, -24, -1, 0, -1, -4, -2, -4, -7, -24, -72],
    )


def shimmer():
    # A second ensemble. A soft open vowel passes between registers, with
    # mist around its upper harmonics. Each crest takes many seconds to form.
    upper = np.zeros((c.N, 2), "f")
    vowels = [
        (0, 0),
        (-14, -7),
        (-27, -19),
        (-22, -13),
        (-29, -22),
        (-27, -16),
        (-32, -25),
        (-30, -22),
        (-37, -31),
        (-40, -32),
        (-46, -37),
        (-39, -27),
    ]
    for ratio, gain, first, second in [
        (2.5, -2, 4, 47),
        (3, 0, 22, 60),
        (4, -3, 39, 6),
        (5, -10, 59, 16),
        (6, -16, 70, 35),
    ]:
        bloom = c.crest(c.t_ctl, first, 8.8) + 0.61 * c.crest(c.t_ctl, second, 6.6)
        breath = c.expand(bloom)[c.pad // 2 : c.N + c.pad // 2, None]
        pitch = c.root * ratio
        dry = c.soften(c.section(pitch, 6, vowels, bloom, ratio >= 4))
        halo = c.soften(c.room(dry, 13.2, 0.89))
        mist = c.cloud(pitch, [0, -10, -22, -15, -26, -21, -30, -25], 0.011)
        layer = c.level(dry, -3) + c.level(halo, 0) + c.level(mist, -8)
        upper += c.level(c.soften(layer), gain) * (0.45 + 0.55 * breath)
    upper += c.level(undercurrent(True), -11)
    return c.shape(
        upper,
        [0, 100, 250, 390, 640, 980, 1440, 2300, 3300, 5500, 12000],
        [-80, -25, 0, 0, -1, -2, -4, -4, -6, -12, -72],
    )


def gyro():
    # A shared fifth keeps the note present through every beat in mono.
    # Both ears hear the same small phase drift, preserving an exact
    # difference of 40 cycles per minute. All periods wrap on the last frame.
    turn = c.tau * np.arange(c.N) / c.N
    beats = 40 * c.duration // 60
    assert 60 * beats == 40 * c.duration and beats % 2 == 0
    crossing = turn * beats
    phase = turn * round(c.root * 1.5 * c.duration)
    phase += 0.56 * np.sin(turn * 3) + 0.34 * np.sin(turn * 5 + 0.83)
    pulse = 0.91 + 0.09 * np.cos(crossing)
    anchor = np.sin(phase) * pulse
    pair = np.empty((c.N, 2), "f")
    for ear, side in enumerate((-1, 1)):
        # Keep movement at the edge of the timbre, well behind the tone.
        shifted = phase * 2 + side * crossing / 2
        glint = phase * 3 + 0.44 * np.sin(2 * turn + side * 0.7)
        pair[:, ear] = (
            anchor
            + 0.62 * np.sin(shifted)
            + 0.083 * pulse * np.sin(glint)
            + 0.026 * np.sin(2 * shifted + 0.4)
        )
    return pair


def export(path, stem):
    # Rein in wide low frequencies and excess side energy for a living room.
    mid = stem.mean(axis=1, keepdims=True)
    side = c.shape(
        (stem[:, :1] - stem[:, 1:]) * 0.5,
        [0, 80, 130, 220, 440, 12000],
        [-24, -10, -5, -1, 0, 0],
    )
    stereo = np.column_stack((mid + side, mid - side))
    stereo = signal.resample_poly(stereo, 2, 1, axis=0, padtype="wrap")
    rms = np.sqrt(np.mean(stereo**2, axis=0, dtype="d"))
    stereo *= c.db(-24) / rms
    assert stereo.shape == (2 * c.N, 2) and np.max(np.abs(stereo)) < 0.8
    sf.write(path, stereo, 2 * c.hz, subtype="PCM_24")
    # Test the actual encoded loop. Compare the join with typical adjacent
    # samples, including the slope on either side, and check the mono sum.
    data, rate = sf.read(path, dtype="float32")
    assert rate == 48000 and data.shape == stereo.shape
    mono_db = 20 * np.log10(c.loudness(data.mean(axis=1)))
    assert -27.1 < mono_db < -24.05
    for order in (1, 2):
        edges = np.concatenate((data[-order:], data[:order]))
        join = np.max(np.abs(np.diff(edges, n=order, axis=0)), axis=0)
        typical = np.sqrt(np.mean(np.diff(data, n=order, axis=0) ** 2, axis=0))
        assert np.all(join < 6 * typical)
    print(
        f"{path.name} • mono {mono_db:.1f} dBFS • "
        f"peak {20 * np.log10(np.max(abs(data))):.1f} dBFS • "
        f"L/R correlation {np.corrcoef(data.T)[0, 1]:.2f}",
        flush=True,
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path)
    out = parser.parse_args().destination
    out.mkdir(exist_ok=True, parents=True)
    export(out / "gyro.wav", gyro())
    export(out / "shimmer.wav", shimmer())
    export(out / "hum.wav", warmth())
