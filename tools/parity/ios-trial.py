"""Run the local Garden navigation trial on its own disposable iPhone."""
import json
import os
import shutil
from pathlib import Path
import subprocess
import time
import uuid


def run(*args, **options):
    return subprocess.run(args, check=True, text=True, **options)


def main():
    output = Path(os.environ["GARDEN_IOS_OUTPUT"]).resolve()
    output.mkdir(parents=True, exist_ok=False)
    identifier = run(
        "xcrun", "simctl", "create", f"GardenTrial-{os.getpid()}",
        "com.apple.CoreSimulator.SimDeviceType.iPhone-17",
        "com.apple.CoreSimulator.SimRuntime.iOS-26-5", capture_output=True
    ).stdout.strip()
    device = str(uuid.UUID(identifier)).upper()
    try:
        run("xcrun", "simctl", "bootstatus", device, "-b", timeout=180)
        # First boot can put a setup notification over Back during the tour.
        # Let the banner expire without changing any notification preferences.
        time.sleep(30)
        with (output / "build.log").open("w") as log:
            run("xcodebuild", "test",
                "-project", "apps/home-ios/trial/GardenTrial.xcodeproj",
                "-scheme", "GardenTrial",
                "-destination", f"platform=iOS Simulator,id={device}",
                "-parallel-testing-enabled", "NO",
                "-derivedDataPath", output / "derived",
                "-resultBundlePath", output / "trial.xcresult",
                stdout=log, stderr=subprocess.STDOUT, timeout=480)
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired):
        print(f"Inspect {output}/build.log for Xcode details", flush=True)
        raise
    finally:
        subprocess.run(["xcrun", "simctl", "shutdown", device], check=False)
        run("xcrun", "simctl", "delete", device)

    run("xcrun", "xcresulttool", "export", "attachments",
        "--path", output / "trial.xcresult", "--output-path", output / "screens")
    screens = output / "screens"
    pending = {"home", "films", "film", "preview", "returned", "map", "meta", "score", "waves", "restored", "trashed", "recovered", "tagged"}
    for test in json.loads((screens / "manifest.json").read_text()):
        for attachment in test["attachments"]:
            name = attachment["suggestedHumanReadableName"].split("_")[0]
            if name in pending:
                shutil.copyfile(screens / attachment["exportedFileName"], output / f"{name}.png")
                pending.remove(name)
    if pending:
        raise RuntimeError(f"Missing navigation screenshots: {sorted(pending)}")
    print(f"Garden navigation trial passed. See {output}")


if __name__ == "__main__":
    main()
