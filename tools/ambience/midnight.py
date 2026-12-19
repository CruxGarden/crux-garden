"""Four minutes at Midnight. Run with the same environment after hush.py."""

import numpy as np
import soundfile as sf
from choir import N, hz, out
from hush import export, rain, smooth
from scipy import signal


def listen():
    bed, rate = sf.read(out / "Hush-Midnight-Loop.wav", dtype="float32")
    assert rate == 2 * hz and bed.shape == (2 * N, 2)
    bed = signal.resample_poly(bed, 1, 2, axis=0, padtype="wrap")
    samples = hz * 240
    # A continuous canopy. Trade independent rain fields slowly at constant
    # power so a pattern never repeats in sync with the voices.
    wash = np.zeros((samples, 2), "f")
    overlap = hz * 24
    angle = np.pi * 0.5 * smooth(np.arange(overlap, dtype="f") / overlap)
    for i in range(0, samples, N - overlap):
        layer = rain()
        if i:
            layer[:overlap] *= np.sin(angle)[:, None]
        layer[-overlap:] *= np.cos(angle)[:, None]
        end = min(samples, i + N)
        wash[i:end] += layer[: end - i]
        if end == samples:
            break
    timeline = np.arange(samples, dtype="f") / hz
    weather = np.interp(timeline, [0, 78, 168, 240], [0.65, 0.84, 0.66, 0.73]).astype(
        "f"
    )
    wash *= weather[:, None]
    for start in range(0, samples, N):
        wash[start : start + N] += bed[: min(N, samples - start)]
    export("Midnight-Canopy", wash, False)


if __name__ == "__main__":
    listen()
