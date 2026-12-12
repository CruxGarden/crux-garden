"""Check the archive without Qt, a display, downloaded media or live services."""
from pathlib import Path
import ast
import json
import subprocess
import sys
from study import HERE, STUDIES, sources


def compare(folder, command):
    result = subprocess.check_output(command, cwd=folder, text=True)
    if result != (folder / "summary.txt").read_text():
        raise RuntimeError(f"Measurement summary changed in {folder}")


for name in STUDIES:
    files = {f.name for f in sources(name)}
    if not {"main.cpp", "gyro.frag", "Main.qml", "CMakeLists.txt"} <= files:
        raise RuntimeError(f"Incomplete study {name}")
for dirname in ["measurements", "plasma", "recipes", "mockups"]:
    for script in (HERE / dirname).rglob("*.py"):
        if "node_modules" not in script.parts:
            ast.parse(script.read_text(), filename=str(script))
meter = HERE / "measurements"
compare(meter / "gyrometer", [sys.executable, "stats.py"])
compare(meter / "encounter-meter", ["zsh", "summarize.sh"])
print(len(STUDIES), "studies, two matching measurement summaries")
if "--frames" in sys.argv:
    mockups = HERE / "mockups"
    data = json.loads((mockups / "meta.json").read_text())
    ids = {view["id"] for view in data}
    if len(data) != 125 or len(ids) != 125 or "contents" not in ids:
        raise RuntimeError("Expected 124 distinct views plus contents")
    for view in data:
        if not (mockups / "frames" / (view["id"] + ".jpg")).stat().st_size:
            raise RuntimeError(view["id"])
        for link in view["links"]:
            if link[0] not in ids:
                raise RuntimeError(link)
    print(len(ids), "frames with valid navigation targets")
