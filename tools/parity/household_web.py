"""Observe the bundled owner UI. Test fixtures never contact a real phone or microphone."""
import json
import re
import subprocess
from pathlib import Path
import sys
import tempfile

from probes import run


def observe(work, feature, target="web"):
    kit = work / "kit"
    run("apps/home-desktop/source-kit", kit)
    # CI installs tools/home-runtime once before running Parity. Do not
    # replace dependencies while another platform is running its own trial.
    bridge = ""
    if target == "desktop" and feature == "household":
        from household_qt import owner_runner
        bridge = str(owner_runner(work, kit / "src"))
    else:
        run("node", "tools/home-runtime/build.mjs", kit / "src")
    pattern = {
        "messages": ".",
        "home-account": "^Home vault browser",
        "personal-files": "^Files (preview|history|saves a verified note|and Atlas follow the right parent)",
        "calendar": "^(Month view|Home uses Qt surfaces)",
        "calendar-alerts": "^Calendar sound",
        "calendar-owner": "^Calendar and Smart Home|^Calendar timer sound",
        # This bridge accepts one reminder add. Timers use calendar-alerts.
        "household": "^Calendar permission|^Appliance access|^Calendar sound follows an opted-in tab",
        "household-controls": "^Gyro speech|^Calendar and Smart Home|^Home uses Qt surfaces",
        "weather": "^Weather follows",
    }[feature]
    prefix = {
        "messages": "# PROFILE_UI ",
        "home-account": "# ACCOUNT_UI ",
        "weather": "# WEATHER_UI ",
        "personal-files": "# FILES_UI ",
    }.get(feature, "# HOUSEHOLD_UI ")
    try:
        output = run("node", "--test", "--test-reporter=tap",
                     "--test-name-pattern=" + pattern,
                     ("tools/home-runtime/profile-web.test.cjs" if feature=="messages" else
                      "tools/home-runtime/browser.test.cjs"),
                     HOME_RUNTIME=str(kit / "src/runtime"), GARDEN_QT_OWNER_PROBE=bridge)
    except (RuntimeError, subprocess.TimeoutExpired) as error:
        # Browser errors can echo a launch fragment or invitation.
        # TAP gives the test declaration first. Prefer the failing action
        # in its stack, and keep the same location-only privacy boundary.
        suite = "profile-web" if feature == "messages" else "browser"
        location = re.escape(suite) + r'[.]test[.]cjs:([0-9]{1,6}):'
        detail = str(error)
        stack = detail.partition('  stack: |')[2]
        match = re.search(location, stack) or re.search(location, detail)
        where = f" at {suite}.test.cjs line {match[1]}" if match else ""
        raise RuntimeError(f"{target} browser trial failed{where}") from None
    if bridge and output.splitlines().count("# QT_HANDOFF") != 3:
        raise ValueError("Each desktop journey must start through Qt")
    observed = {}
    for line in output.splitlines():
        if line.startswith(prefix):
            row = json.loads(line.removeprefix(prefix))
            if observed.keys() & row.keys():
                raise ValueError("Duplicate browser observation")
            observed.update(row)
    return observed


if __name__ == "__main__":
    request = json.load(sys.stdin)
    with tempfile.TemporaryDirectory() as scratch:
        data = observe(Path(scratch), request["feature"], request["target"])
        print(json.dumps({name: data[name] for name in request["tests"]}))
