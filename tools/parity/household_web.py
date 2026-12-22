"""Observe the bundled owner UI. Test fixtures never contact a real phone or microphone."""
import json
from pathlib import Path
import sys
import tempfile

from probes import run


def observe(work):
    kit = work / "kit"
    run("apps/home-desktop/source-kit", kit)
    # CI installs tools/home-runtime once before running Parity. Do not
    # replace dependencies while another platform is running its own trial.
    run("node", "tools/home-runtime/build.mjs", kit / "src")
    output = run("node", "--test", "--test-reporter=tap",
                 "--test-name-pattern=^Gyro speech|^Calendar|^Appliance access",
                 "tools/home-runtime/browser.test.cjs",
                 HOME_RUNTIME=str(kit / "src/runtime"))
    observed = {}
    for line in output.splitlines():
        if line.startswith("# HOUSEHOLD_UI "):
            row = json.loads(line.removeprefix("# HOUSEHOLD_UI "))
            if observed.keys() & row.keys():
                raise ValueError("Duplicate household observation")
            observed.update(row)
    return observed


if __name__ == "__main__":
    request = json.load(sys.stdin)
    with tempfile.TemporaryDirectory() as scratch:
        data = observe(Path(scratch))
        print(json.dumps({name: data[name] for name in request["tests"]}))
