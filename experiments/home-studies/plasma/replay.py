"""Replay original benchmark tables and plots in scratch space."""
import argparse
from pathlib import Path
import shutil
import subprocess
import sys

here = Path(__file__).resolve().parent
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("evidence", type=Path, help="Plasma Native evidence directory")
parser.add_argument("--plots", action="store_true", help="Requires Pillow and macOS Arial")
args = parser.parse_args()
work = here.parent / ".work/plasma-reports"
build = work / "build"
build.mkdir(parents=True, exist_ok=True)
(work / "evidence").mkdir(exist_ok=True)
for name in ["batch", "paced", "single", "three-batch", "three-paced", "three-single", "three-memory"]:
    shutil.copyfile(args.evidence / (name + ".jsonl"), build / (name + ".jsonl"))
for name in ["perf.md", "metal-doc.md"]:
    shutil.copyfile(here / (name + ".in"), build / name)
scripts = ["summarize", "report", "metalreport", "write-metal"]
if args.plots:
    scripts.extend(["plot", "metalchart"])
for name in scripts:
    subprocess.run([sys.executable, here / (name + ".py")], cwd=work, check=True)
print(work)
