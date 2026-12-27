# /// script
# requires-python = ">=3.13,<3.14"
# dependencies = [
#   "numpy==2.5.5",
#   "scipy==1.18.1",
#   "soundfile==0.14.0",
# ]
# ///
"""Stereo listening masters from garden_hum.py and garden_nature.py synthesis.

uv run tools/ambience/garden_listen.py STEM_DIRECTORY OUTPUT_DIRECTORY [--rain] [--room]
Needs FFmpeg. All prints share one master gain. No normalization between hours.
"""

import argparse
import json
import subprocess
from pathlib import Path

import numpy as np
import soundfile as sf
from scipy import signal

RATE = 48000
ROOT = 103.826
ORDER = ("dawn", "daylight", "twilight", "evening", "night", "midnight")
CHANNELS = ("air", "water", "leaves", "rain", "hum", "shimmer", "gyro", "wildlife")
GAIN = 10 ** (4.5 / 20)


def ease(x):
    x = np.clip(x, 0, 1)
    return x * x * (3 - 2 * x)


def call(kind, pan, seed):
    """An air-driven FM call or a bead of water, with a diffuse stereo tail."""
    rng = np.random.default_rng(seed)
    # Length, time to open, centre ratio, inharmonic sideband ratio, FM index,
    # and a continuous pitch contour in ratios to the centre.
    length, attack, ratio, partial, depth, bends = {
        "bead": (0.35, 0.012, 8, 1.63, 0.22, [0.78, 0.99, 1.08, 1.11, 1.10]),
        "bird": (1.32, 0.21, 12, 1.47, 0.12, [0.92, 1.06, 1.01, 1.02, 0.96]),
        "insect": (2.12, 0.53, 20, 0.51, 0.21, [0.99, 1, 1.007, 1.003, 0.99]),
        "reply": (1.75, 0.46, 6, 2.04, 0.16, [1.08, 1.01, 0.98, 0.99, 0.96]),
    }[kind]
    t = np.arange(round(length * RATE)) / RATE
    curve = np.interp(t, np.linspace(0, length, len(bends)), bends)
    breath = signal.resample(rng.normal(size=round(15 * length)), len(t))
    phase = 2 * np.pi * ROOT * ratio / RATE * np.cumsum(curve * (1 + 0.002 * breath))
    env = ease(t / attack) * ease((length - t) / (length - attack))
    if kind == "bead":
        env *= np.exp(-t / 0.065)
    if kind == "insect":
        env *= 0.89 + 0.11 * np.sin(2 * np.pi * (19 - 2 * t) * t)
    carrier = np.sin(phase + depth * env * np.sin(partial * phase))
    wind = signal.sosfilt(
        signal.butter(2, [430, 3600], fs=RATE, btype="bandpass", output="sos"),
        rng.normal(size=len(t)),
    )
    dry = env * (carrier * (1 + 0.04 * breath) + 0.17 * wind)
    space = np.arange(round(1.6 * RATE)) / RATE
    stereo = []
    for side in (-1, 1):
        reflections = rng.normal(size=len(space)) * ease((space - 0.02) / 0.08)
        reflections *= np.exp(-space / 0.24) * ease((1.6 - space) / 0.3)
        wet = signal.fftconvolve(dry, reflections)
        wet *= (
            (0.33 if kind == "bead" else 0.83)
            * np.linalg.norm(dry)
            / np.linalg.norm(wet)
        )
        wet[: len(dry)] += dry * np.sqrt(1 + side * pan)
        stereo.append(wet)
    # Quiet even at the centre of a call. Keep an occasional detail below the bed.
    field = np.column_stack(stereo)
    return (field * (0.075 / np.max(np.abs(field)))).astype("f")


def wildlife(scene):
    # Only the accelerated tour compresses the gaps between distant creatures.
    events = [
        (8, "bead", -0.44),
        (17, "bird", 0.37),
        (71, "insect", -0.31),
        (133, "reply", 0.52),
    ]
    if scene == "room":
        events = [
            (47, "bead", -0.43), (132, "bird", 0.35),
            (326, "bead", 0.19), (465, "insect", -0.32),
            (651, "bead", -0.28), (787, "reply", 0.42),
        ]
    if scene == "dawn":
        events = [(31, "bead", -0.44), (107, "bird", 0.37), (221, "reply", -0.28)]
    if scene == "midnight":
        events = []
    return [(start * RATE, call(kind, pan, start)) for start, kind, pan in events]


def controls(mixes, scene, seconds):
    # One set of phase-continuous voices. Move only their gains between lights.
    t = np.arange(100 * seconds + 1) / 100
    if scene in ORDER:
        gains = np.tile(mixes[ORDER.index(scene)], (len(t), 1))
    else:
        span, fade = (180, 90) if scene == "room" else (30, 10)
        i = (t // span).astype(int) % len(ORDER)
        frac = ease((t % span - (span - fade)) / fade)[:, None]
        gains = (1 - frac) * mixes[i] + frac * mixes[(i + 1) % len(ORDER)]
    rain = ease((t - 15) / 42) * ease((164 - t) / 45) if scene == "rain" else 0
    for name, scale in [
        ("rain", rain),
        ("water", 1 - 0.58 * rain),
        ("leaves", 1 - 0.3 * rain),
        ("wildlife", 1 - 0.85 * rain),
    ]:
        gains[:, CHANNELS.index(name)] *= scale
    return gains * (GAIN * ease(t / 3) * ease((seconds - t) / 3))[:, None]


def render(stems, mixes, scene, path):
    seconds = 240 if scene in ORDER else 180
    if scene == "room":
        seconds = 180 * len(ORDER)
    gains = controls(mixes, scene, seconds)
    events = wildlife(scene)
    x = np.arange(RATE) / (RATE / 100)
    ticks = np.arange(101)
    title = {"cycle": "Six lights", "rain": "Six lights in rain"}.get(
        scene, scene.title()
    )
    args = [
        "ffmpeg",
        "-loglevel",
        "error",
        "-y",
        "-f",
        "f32le",
        "-ar",
        str(RATE),
        "-ac",
        "2",
        "-i",
        "pipe:0",
        "-c:a",
        "aac",
        "-b:a",
        "320k",
        "-movflags",
        "+faststart",
        "-metadata",
        "title=" + title,
        "-metadata",
        "album=Crux Garden",
        str(path),
    ]
    peak = 0
    covariance = np.zeros((2, 2))
    with subprocess.Popen(args, stdin=subprocess.PIPE) as encoder:
        for second in range(seconds):
            start = second * RATE
            block = np.zeros((RATE, 2), "f")
            for i, name in enumerate(CHANNELS):
                levels = gains[second * 100 : second * 100 + 101, i]
                if not np.any(levels):
                    continue
                if name == "wildlife":
                    layer = np.zeros_like(block)
                    for offset, event in events:
                        if offset <= start < offset + len(event):
                            tail = event[start - offset : start - offset + RATE]
                            layer[: len(tail)] += tail
                else:
                    stem = stems[name]
                    pos = start % len(stem)
                    layer = stem[pos : pos + RATE]
                    if len(layer) < RATE:
                        layer = np.concatenate([layer, stem[: RATE - len(layer)]])
                block += layer * np.interp(x, ticks, levels).astype("f")[:, None]
            peak = max(peak, np.abs(block).max())
            if not np.isfinite(block).all() or peak >= 0.89:
                raise ValueError("Check synthesis headroom")
            covariance += block.T @ block
            encoder.stdin.write(block.astype("<f4", copy=False).tobytes())
    if encoder.returncode:
        raise subprocess.CalledProcessError(encoder.returncode, args)
    corr = covariance[0, 1] / np.sqrt(np.prod(covariance.diagonal()))
    fold = 10 * np.log10((1 + corr) * 0.5)
    print(
        f"{path.name} peak {20 * np.log10(peak):.1f} dBFS, L/R {corr:.2f}, mono {fold:.1f} dB",
        flush=True,
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stems", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument(
        "--rain", action="store_true", help="Also print a rain comparison"
    )
    parser.add_argument(
        "--room", action="store_true", help="Only render the 18 minute speaker mix"
    )
    args = parser.parse_args()
    config = json.loads(Path(__file__).with_name("garden_mixes.json").read_text())
    mixes = np.array([[config[light][name] for name in CHANNELS] for light in ORDER])
    stems = {}
    for name in CHANNELS[:-1]:
        stem, rate = sf.read(
            args.stems / (name + ".wav"), dtype="float32", always_2d=True
        )
        if rate != RATE or stem.shape[1] != 2 or len(stem) < RATE:
            raise ValueError(
                f"{name} needs at least 1s of stereo synthesis at {RATE} Hz"
            )
        stems[name] = stem
    args.output.mkdir(parents=True, exist_ok=True)
    scenes = ["cycle", "midnight", "dawn"]
    if args.rain:
        scenes.append("rain")
    if args.room:
        scenes = ["room"]
    for scene in scenes:
        render(stems, mixes, scene, args.output / f"Garden-{scene.title()}.m4a")


if __name__ == "__main__":
    main()
