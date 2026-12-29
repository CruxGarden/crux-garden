"""Collect observations from the actual Qt household panel, without a live account."""
import json
import os
import platform
from pathlib import Path
import shutil
import sys
import tempfile

from probes import ROOT, run


def owner_runner(work, source, scene=None):
    # Use the same process layout as the Mac package. The disposable kit
    # includes the SQLite runtime and no user data or cloud registrations.
    if sys.platform != "darwin":
        raise RuntimeError("The Home owner probe requires macOS packaging paths")
    node = shutil.which("node")
    if not node:
        raise RuntimeError("Node required for the Home service")
    run(node, "tools/home-runtime/build.mjs", source)
    if scene is None:
        # Restrict invitations to loopback in this disposable bundle only.
        host = source / "runtime/home.cjs"
        script = host.read_text()
        flag = "loopbackPairing = false"
        if script.count(flag) != 1:
            raise RuntimeError("Cannot isolate desktop pairing")
        host.write_text(script.replace(flag, "loopbackPairing = true"))
    resources = work / "Resources"
    resources.mkdir()
    (resources / "files").symlink_to(source / "runtime", target_is_directory=True)
    (source / "runtime/node").symlink_to(node)
    probe = ROOT / "tools/parity/probes/owner"
    build = work / "build"
    run(Path(os.environ["QT_HOST"]) / "bin/qt-cmake", "-G", "Ninja", "-S", probe,
        "-B", build, f"-DKIT={source}", "-DCMAKE_BUILD_TYPE=Release",
        f"-DOWNER_HANDOFF={int(scene is None)}", f"-DCMAKE_OSX_ARCHITECTURES={platform.machine()}")
    run("cmake", "--build", build, "--parallel", "2")
    if scene is not None:
        shutil.copy(probe / "tst_owner.qml", scene)
    return build / "owner-check"


def observe(work, owner=False):
    kit = work / "kit"
    run("apps/home-desktop/source-kit", kit)
    app = kit / "src/apps/home-desktop"
    scene = work / "scene"
    scene.mkdir()
    files = [kit / "src/tv/Palettes.js", app / "ControlFrost.qml",
             app / "navigation/RouteTransition.qml", app / "navigation/RouteMotion.qml",
             app / "garden-view/RouteBar.qml", app / "garden-view/LocationUrl.qml",
             app / "garden-view/Household.qml", app / "garden-view/GyroRequests.js"]
    if owner:
        runner = owner_runner(work, kit / "src", scene)
    else:
        runner = Path(os.environ["QT_HOST"]) / "bin/qmltestrunner"
        files.extend([app / "tests/tst_household.qml", app / "tests/tst_gyrotemperature.qml"])
        files.extend(app / "garden-view" / name for name in (
            "GyroChat.qml", "HomeText.qml", "ServiceLabel.qml", "ServiceMarks.js",
            "HomeDocument.qml", "HomeMedia.qml", "LocalCode.qml",
        ))
    for path in files:
        shutil.copy(path, scene)
    output = run(runner, "-input", scene,
                 QT_QPA_PLATFORM="offscreen", QT_QUICK_BACKEND="software",
                 QT_QUICK_CONTROLS_STYLE="Basic", TZ="America/Los_Angeles")
    observations = {}
    for line in output.splitlines():
        if "HOUSEHOLD_UI " in line:
            row = json.loads(line.split("HOUSEHOLD_UI ", 1)[1])
            if observations.keys() & row.keys():
                raise ValueError("Duplicate Qt household observation")
            observations.update(row)
    if not owner and observations.pop("day-hours", None) != 23:
        raise ValueError("Calendar fixture requires a 23-hour local day")
    return observations


if __name__ == "__main__":
    request = json.load(sys.stdin)
    with tempfile.TemporaryDirectory() as scratch:
        data = observe(Path(scratch), owner=request["feature"] == "calendar-owner")
        print(json.dumps({name: data[name] for name in request["tests"]}))
