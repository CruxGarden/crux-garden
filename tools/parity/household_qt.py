"""Collect observations from the actual Qt household panel, without a live account."""
import json
import os
from pathlib import Path
import shutil
import sys
import tempfile

from probes import ROOT, run


def observe(work):
    kit = work / "kit"
    run("apps/home-desktop/source-kit", kit)
    app = ROOT / "apps/home-desktop"
    scene = work / "scene"
    scene.mkdir()
    files = [kit / "src/tv/Palettes.js", app / "ControlFrost.qml",
             app / "navigation/RouteTransition.qml", app / "navigation/RouteMotion.qml",
             app / "tests/tst_household.qml", app / "tests/tst_gyrotemperature.qml"]
    files.extend(app / "garden-view" / name for name in (
        "Household.qml", "GyroRequests.js", "GyroChat.qml", "HomeText.qml",
        "ServiceLabel.qml", "ServiceMarks.js", "HomeDocument.qml",
        "HomeMedia.qml", "LocalCode.qml",
    ))
    for path in files:
        shutil.copy(path, scene)
    output = run(Path(os.environ["QT_HOST"]) / "bin/qmltestrunner", "-input", scene,
                 QT_QPA_PLATFORM="offscreen", QT_QUICK_BACKEND="software",
                 QT_QUICK_CONTROLS_STYLE="Basic", TZ="America/Los_Angeles")
    observations = {}
    for line in output.splitlines():
        if "HOUSEHOLD_UI " in line:
            row = json.loads(line.split("HOUSEHOLD_UI ", 1)[1])
            if observations.keys() & row.keys():
                raise ValueError("Duplicate Qt household observation")
            observations.update(row)
    if observations.pop("day-hours", None) != 23:
        raise ValueError("Calendar fixture requires a 23-hour local day")
    return observations


if __name__ == "__main__":
    request = json.load(sys.stdin)
    with tempfile.TemporaryDirectory() as scratch:
        data = observe(Path(scratch))
        print(json.dumps({name: data[name] for name in request["tests"]}))
