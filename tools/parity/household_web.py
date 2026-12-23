"""Observe the bundled owner UI. Test fixtures never contact a real phone or microphone."""
import json
from pathlib import Path
import sys
import tempfile

from probes import run


def observe(work, feature):
    kit = work / "kit"
    run("apps/home-desktop/source-kit", kit)
    # CI installs tools/home-runtime once before running Parity. Do not
    # replace dependencies while another platform is running its own trial.
    run("node", "tools/home-runtime/build.mjs", kit / "src")
    pattern = {
        "personal-files": "^Files (preview|history)",
        "calendar": "^(Month view|Home uses Qt surfaces)",
        "calendar-alerts": "^Calendar sound",
        "calendar-owner": "^Calendar and Smart Home|^Calendar timer sound",
        "household": "^Calendar permission|^Appliance access|^Calendar sound follows",
        "household-controls": "^Gyro speech|^Calendar and Smart Home|^Home uses Qt surfaces",
        "weather": "^Weather follows",
    }[feature]
    prefix = {
        "weather": "# WEATHER_UI ",
        "personal-files": "# FILES_UI ",
    }.get(feature, "# HOUSEHOLD_UI ")
    output = run("node", "--test", "--test-reporter=tap",
                 "--test-name-pattern=" + pattern,
                 "tools/home-runtime/browser.test.cjs",
                 HOME_RUNTIME=str(kit / "src/runtime"))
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
        data = observe(Path(scratch), request["feature"])
        print(json.dumps({name: data[name] for name in request["tests"]}))
