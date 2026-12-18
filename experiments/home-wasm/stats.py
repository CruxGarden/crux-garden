"""Summarize contiguous 48 s windows of Qt swap intervals and/or browser callbacks."""
import json
import math
import sys
from pathlib import Path

for name in sys.argv[1:]:
    raw = Path(name).read_text()
    if name.endswith(".json"):
        times = json.loads(raw)
        intervals = [b - a for a, b in zip(times, times[1:])]
    else:
        intervals = [int(value) / 1000 for line in raw.splitlines() if "swap_us " in line
                     for value in line.split("swap_us ")[1].split()]
    elapsed = 0
    group = []
    run = 1
    for interval in intervals:
        group.append(interval)
        elapsed += interval
        if elapsed >= 48000 * run:
            count = len(group)
            print(f"{name} {run}: {1000 * count / sum(group):.2f} Hz, "
                  f"p95 {sorted(group)[math.ceil(.95 * count) - 1]:.2f} ms, "
                  f">33.3 ms {100 * sum(v > 33.3 for v in group) / count:.2f}%, "
                  f"max {max(group):.2f} ms at {sum(group[:group.index(max(group))]) / 1000:.2f} s")
            run += 1
            group = []
    if run == 1:
        raise SystemExit(f"{name} has less than 48 s of samples")
