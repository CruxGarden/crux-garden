"""Run the local Garden navigation trial on its own disposable iPhone."""
import json
import os
import shutil
from pathlib import Path
import subprocess
import time
import uuid
import tempfile
from contextlib import contextmanager


repeated_hour = os.environ.get("GARDEN_REPEATED_HOUR_TRIAL") == "1"
calendar_only = os.environ.get("GARDEN_CALENDAR_TRIAL") == "1"
pending_access = os.environ.get("GARDEN_PENDING_ACCESS_TRIAL") == "1"
lighting_only = os.environ.get("GARDEN_LIGHTING_TRIAL") == "1"
review_only = os.environ.get("GARDEN_REVIEW_TRIAL") == "1"
apps_only = os.environ.get('GARDEN_APPS_TRIAL') == '1'
preview_only = os.environ.get("GARDEN_FILES_PREVIEW_ONLY") == "1"
access_only = os.environ.get("GARDEN_FILES_ACCESS_ONLY") == "1"
replay_only = os.environ.get("GARDEN_FILES_REPLAY_ONLY") == "1"


@contextmanager
def project(runtime):
    if not runtime and not pending_access:
        yield Path("apps/home-ios/trial/GardenTrial.xcodeproj")
        return
    from paired import paired_owner
    # Build a throwaway test target, leaving the app and source checkout intact.
    with tempfile.TemporaryDirectory(prefix="paired-test-") as work:
        ios = Path(work) / "apps/home-ios"
        shutil.copytree("apps/home-ios", ios)
        sample = ios.parent / "home-desktop/garden-view"
        (ios.parent / "home-scene").mkdir()
        for name in ("forest.mjs", "lighting.json", "solar.json", "plasma-icons.json"):
            shutil.copy(Path("apps/home-scene") / name, ios.parent / "home-scene")
        sample.mkdir(parents=True)
        shutil.copy("apps/home-desktop/garden-view/sample.json", sample)
        if pending_access:
            # Keep the real views. Replace only the copied app's entry point
            # so the foreground checks never need pairing or permissions.
            app = ios / "trial/GardenTrial.swift"
            source = app.read_text().replace("@main\nstruct GardenTrial:", "struct GardenTrial:")
            app.write_text(source + "\n" + (ios / "tests/PendingAccessTrial.swift").read_text())
            shutil.copy(ios / "tests/PendingAccessTests.swift", ios / "trial/NavigationTests.swift")
            yield ios / "trial/GardenTrial.xcodeproj"
            return
        test = Path(__file__).parent / "probes/files/PairedTests.swift"
        if repeated_hour:
            # Only the copied app's Calendar sees this clock. The owner, device,
            # TLS, creation receipts and other journeys all keep real time.
            calendar = ios / "trial/PairedCalendar.swift"
            source = calendar.read_text()
            for pattern in ("selectedDay = Date()", "now: Date()"):
                if pattern not in source:
                    raise RuntimeError("Missing Calendar clock input")
                source = source.replace(pattern, pattern.replace("Date()", "fixtureNow"))
            calendar.write_text(source + """
private var fixtureNow: Date {
  let seconds = ProcessInfo.processInfo.environment["TRIAL_NOW"]!
  return Date(timeIntervalSince1970: Double(seconds)!)
}
""")
        with paired_owner(runtime, repeated_hour=repeated_hour, calendar_only=calendar_only, review_only=review_only, lighting_only=lighting_only,
                          replay_only=replay_only, access_only=access_only, preview_only=preview_only, apps_only=apps_only) as owner:
            (ios / "trial/NavigationTests.swift").write_text(
                test.read_text().replace("FIXTURE_PORT", str(owner.port)).replace("FIXTURE_KEY", owner.key)
                .replace("FIXTURE_HOUR", str(int(repeated_hour)))
                .replace("FIXTURE_CALENDAR", str(int(calendar_only)))
                .replace("FIXTURE_LIGHTING", str(int(lighting_only)))
                .replace("FIXTURE_ACCESS", str(int(access_only)))
                .replace("FIXTURE_APPS", str(int(apps_only)))
                .replace("FIXTURE_PREVIEW", str(int(preview_only)))
                .replace("FIXTURE_REPLAY", str(int(replay_only)))
                .replace("FIXTURE_REVIEW", str(int(review_only))))
            yield ios / "trial/GardenTrial.xcodeproj"
            if replay_only:
                owner.step("replay-check")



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
        runtime = os.environ.get("GARDEN_PAIRED_RUNTIME")
        # The paired tour also drives Calendar, Smart Home and Files. Allow
        # time for a cold simulator build without extending any UI wait.
        build_timeout = 750 if runtime and not calendar_only else 480
        with project(runtime) as xcode, (output / "build.log").open("w") as log:
            run("xcodebuild", "test",
                "-project", xcode,
                "-scheme", "GardenTrial",
                f"CRUX_SOURCES={Path.cwd()}",
                "-destination", f"platform=iOS Simulator,id={device}",
                "-parallel-testing-enabled", "NO",
                "-derivedDataPath", output / "derived",
                "-resultBundlePath", output / "trial.xcresult",
                stdout=log, stderr=subprocess.STDOUT, timeout=build_timeout)
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired):
        print(f"Inspect {output}/build.log for Xcode details", flush=True)
        raise
    finally:
        subprocess.run(["xcrun", "simctl", "shutdown", device], check=False)
        run("xcrun", "simctl", "delete", device)

    if repeated_hour and runtime:
        return
    if pending_access:
        print("Held Calendar and Smart Home review and write checks passed.")
        return
    run("xcrun", "xcresulttool", "export", "attachments",
        "--path", output / "trial.xcresult", "--output-path", output / "screens")
    screens = output / "screens"
    pending = {"home", "films", "film", "preview", "returned", "map", "meta", "score", "waves", "restored", "trashed", "recovered", "tagged"}
    if runtime:
        pending = {"library", "persist", "tags", "dawn", "offline", "revoked", "file-replay",
                   "calendar-month", "calendar-counts", "weather-Rain", "weather-Storm",
                   "lighting-Dawn", "lighting-Daylight", "lighting-Twilight", "lighting-Evening",
                   "lighting-Midnight", "lighting-Local time", "lighting-Night",
                   "weather-Snow", "weather-Clear", "atlas-detail"}
    if runtime and apps_only:
        pending = {"app-player", "app-author", "note-history", "gyro-review", "gyro-chat", "gyro-note", "offline-reading"}
    elif runtime and preview_only:
        pending = {"file-preview", "file-playback", "media-resume"}
    elif runtime and access_only:
        pending = {"file-access"}
    elif runtime and replay_only:
        pending = {"file-replay"}
    elif runtime and lighting_only:
        presets = json.loads(Path("apps/home-scene/lighting.json").read_text())
        surfaces = ("lighting", "calendar-title", "calendar-agenda",
                    "smart-title", "smart-study", "smart-button")
        pending = {f"{surface}-{preset['name']}-{weather}" for preset in presets.values()
                   for weather in ("Clear", "Rain", "Storm", "Snow") for surface in surfaces}
    elif runtime and calendar_only:
        pending = {"calendar-ui", "calendar-skipped", "calendar-due", "calendar-count", "calendar-title", "calendar-agenda"}
    elif runtime and review_only:
        pending = {"review-access"}
    for test in json.loads((screens / "manifest.json").read_text()):
        for attachment in test["attachments"]:
            name = attachment["suggestedHumanReadableName"].split("_")[0]
            if name in pending:
                source = screens / attachment["exportedFileName"]
                if name == "review-access":
                    print("REVIEW_UI " + json.dumps(json.loads(source.read_text())))
                elif name == "file-playback":
                    print("FILE_PLAYBACK_UI " + json.dumps(json.loads(source.read_text())))
                elif name == "file-preview":
                    print("FILE_PREVIEW_UI " + json.dumps(json.loads(source.read_text())))
                elif name == "file-access":
                    print("FILE_ACCESS_UI " + json.dumps(json.loads(source.read_text())))
                elif name == "file-replay":
                    replay = json.loads(source.read_text())
                    if not isinstance(replay, list) or len(replay) != 3 or not all(type(v) is bool for v in replay):
                        raise RuntimeError("Invalid Files replay observation")
                    print("FILE_REPLAY_UI " + json.dumps(replay, separators=(",", ":")))
                elif name == "calendar-ui":
                    print("CALENDAR_UI " + json.dumps(json.loads(source.read_text())))
                elif name == "calendar-skipped":
                    print("CALENDAR_SKIPPED " + json.dumps(json.loads(source.read_text())))
                elif name == "calendar-due":
                    counts = json.loads(source.read_text())
                    if not isinstance(counts, list) or len(counts) != 3 or not all(type(v) is int and v >= 0 for v in counts):
                        raise RuntimeError("Invalid Calendar Due observation")
                    print("CALENDAR_DUE " + json.dumps(counts, separators=(",", ":")))
                elif name == "calendar-count":
                    count = json.loads(source.read_text())
                    if (not isinstance(count, list) or len(count) != 4 or type(count[3]) is not bool or
                            not all(type(v) is int and 0 <= v <= 256 for v in count[:3])):
                        raise RuntimeError("Invalid Calendar count observation")
                    print("CALENDAR_COUNT " + json.dumps(count, separators=(",", ":")))
                elif name == "calendar-counts":
                    print("HOUSEHOLD_MONTH " + json.dumps(json.loads(source.read_text())))
                else:
                    shutil.copyfile(source, output / f"{name}.png")
                pending.remove(name)
    if pending:
        raise RuntimeError(f"Missing navigation screenshots: {sorted(pending)}")
    if runtime and not review_only and not replay_only and not access_only and not preview_only and not apps_only:
        with tempfile.TemporaryDirectory(prefix="lighting-check-") as scratch:
            check = Path(scratch) / "lighting"
            run("xcrun", "swiftc", "-O", "apps/home-ios/tests/LightingCheck.swift", "-o", check)
            options = ["--all-weather"] if lighting_only else ["--calendar"] if calendar_only else []
            run(check, "apps/home-scene/lighting.json", output, *options)
    print(f"Garden navigation trial passed. See {output}")


if __name__ == "__main__":
    main()
