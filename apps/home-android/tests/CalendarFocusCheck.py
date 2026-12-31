"""Run with the Android Parity SDK environment. No pairing, network or real phone."""
import importlib.util
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import time

ROOT = Path(__file__).resolve().parents[3]
spec = importlib.util.spec_from_file_location("android", ROOT / "tools/parity/android-trial.py")
android = importlib.util.module_from_spec(spec)
spec.loader.exec_module(android)
call = android.call
app = android.PACKAGE


def tree():
    return [n.attrib for n in android.hierarchy().iter("node") if n.get("package") == app]


def tap(label):
    target = next(n for n in tree() if n["enabled"] == "true"
                  and label.lower() in (n["text"].lower(), n["content-desc"].lower()))
    x, y, u, v = map(int, re.findall(r"\d+", target["bounds"]))
    call("shell", "input", "tap", str((x + u) // 2), str((y + v) // 2))
    time.sleep(.35)


def check_open(mode, attempts, expected):
    call("shell", "am", "force-stop", app)
    call("shell", "am", "start", "-W", "-n", app + "/garden.crux.home.GardenTrial", "--es", "opening", mode)
    time.sleep(2)
    labels = [n["text"] for n in tree()]
    assert any(expected in label for label in labels)
    assert ("Private timer" in labels) == (mode == "reconnect")
    if mode == "offline":
        call("shell", "input", "keyevent", "HOME")
        time.sleep(1)
        call("shell", "am", "start", "-W", "-n", app + "/garden.crux.home.GardenTrial")
        controls = tree()
        assert any(expected in n["text"] for n in controls)
        assert any(n["content-desc"] == "Refresh" and n["enabled"] == "true" for n in controls)
    log = call("logcat", "-d", "-s", "OpeningProbe:I")
    reads = [s.split("OpeningProbe: ")[-1] for s in log.splitlines() if f"OpeningProbe: {mode} " in s]
    assert reads == [f"{mode} {n} list" for n in range(1, attempts + 1)], reads
    print("Calendar opening passed", mode, flush=True)


def check_deadline(mode):
    call("shell", "am", "force-stop", app)
    call("shell", "am", "start", "-W", "-n", app + "/garden.crux.home.GardenTrial", "--es", "recovery", mode)
    # Wait for the three-second timer and the automatic read to be in flight.
    time.sleep(5)
    review = mode.startswith("review")
    if review:
        tap("Ask Gyro")
        tap("Timer request")
        call("shell", "input", "text", "Set%sa%sone%shour%stimer")
        call("shell", "input", "keyevent", "BACK")
        tap("Review")
        if mode in ("review", "review-retry"):
            assert any(n["text"].lower() == "start timer" for n in tree())
            tap("Cancel")
    else:
        tap("Refresh")
    # Wait for the interrupted read to settle. A projection that still says
    # "Checking with Home" is neither a denial nor successful delivery.
    due = mode in ("due", "review", "review-retry")
    expected = "Show due (1)" if due else "Allow Calendar" if mode.endswith("denied") else "Home unavailable"
    end = time.monotonic() + 12
    while True:
        labels = [n["text"] for n in tree()]
        if any(expected in label for label in labels) or time.monotonic() >= end:
            break
        time.sleep(.25)
    log = call("logcat", "-d", "-s", "DeadlineProbe:I")
    reads = [s.split("DeadlineProbe: ")[-1] for s in log.splitlines() if f"DeadlineProbe: {mode} " in s]
    ops = ["list", "list", "reviewTimer" if review else "list", "list"]
    if mode.startswith("review-retry"):
        ops.insert(2, "list")
    assert reads == [f"{mode} {n} {op}" for n, op in enumerate(ops, 1)], reads
    assert "start timer" not in [label.lower() for label in labels], labels
    assert ("Private timer" in labels) == due and any(expected in label for label in labels), labels
    print("Calendar interruption during a pending deadline read passed:", mode, flush=True)


def check_smart(mode):
    call("shell", "am", "force-stop", app)
    call("shell", "am", "start", "-W", "-n", app + "/garden.crux.home.GardenTrial", "--es", "smart", mode)
    assert any(n["content-desc"] == "Turn on Study" for n in tree())
    if mode == "review":
        tap("Ask Gyro")
        tap("Light request")
        call("shell", "input", "text", "Turn%son%sthe%sStudy%slight")
        tap("Review")
    else:
        tap("Refresh")
    # One 15-second permission poll, before the next routine status read.
    reason = "Devices changed" if mode == "review" else "Share devices"
    deadline = time.monotonic() + 24
    time.sleep(16)
    labels = [n["text"] for n in tree()]
    while not any(reason in label for label in labels) and time.monotonic() < deadline:
        time.sleep(.4)
        labels = [n["text"] for n in tree()]
    assert any(reason in label for label in labels), labels
    assert not any("Study" in label or "Ask Gyro" in label for label in labels), labels
    print("Smart Home delayed status passed:", mode, flush=True)


def check_temperature():
    call("shell", "am", "force-stop", app)
    call("shell", "am", "start", "-W", "-n", app + "/garden.crux.home.GardenTrial", "--es", "smart", "temperature")
    tap("Change target for Hall")
    tap("New target in °F")
    call("shell", "input", "text", "69.5")
    for suffix in ("", "001"):
        if suffix:
            call("shell", "input", "text", suffix)
        # Neither an unchanged target nor an off-step value should be sent.
        buttons = [n for n in tree() if n["text"].lower().startswith("set")]
        assert len(buttons) == 1 and buttons[0]["enabled"] == "false", buttons
    call("shell", "input", "keyevent", "DEL")
    call("shell", "input", "text", "50")
    tap("Set 69.5005°F")
    labels = [n["text"] for n in tree()]
    assert "Target 69.5005°F" in labels and "Change verified." in labels, labels
    print("Manual thermostat confirmation and verified target passed", flush=True)


def check(out):
    if "Success" not in call("install", str(out / "build/GardenTrial.apk")):
        raise RuntimeError("Could not install test APK")
    check_open("reconnect", 2, "Private timer")
    check_open("offline", 2, "Home unavailable")
    check_open("denied", 1, "Allow Calendar")
    check_open("identity", 1, "Home unavailable")
    check_temperature()
    for mode in ("refresh", "review"):
        check_smart(mode)
    for mode in ("review-retry", "review-retry-timeout", "review", "review-denied", "due", "denied", "timeout"):
        check_deadline(mode)
    for mode in ("edit", "start", "menu", "stop", "still shared"):
        call("shell", "am", "force-stop", app)
        call("shell", "am", "start", "-W", "-n", app + "/garden.crux.home.GardenTrial")
        time.sleep(1)
        if mode == "edit":
            tap("Private reminder")
            tap("Edit schedule")
            tap("Choose repeat")
            tap("Weekly")
            controls = tree()
            assert any(n["text"].lower() == "weekly" for n in controls)
            tap(next(n["text"] for n in controls if n["class"] == "android.widget.Button" and ":" in n["text"]))
            tap("OK")
            assert any(n["text"] == "Private reminder" for n in tree())
            confirm = "save"
        else:
            tap("Timer" if mode == "start" else "Private timer")
            if mode in ("stop", "still shared"):
                tap("Stop timer")
            confirm = "start timer" if mode == "start" else "stop timer"
        assert any(n["text"].lower() == confirm and n["enabled"] == "true" for n in tree())
        call("shell", "cmd", "statusbar", "expand-notifications")
        try:
            for _ in range(10):
                time.sleep(.25)
                windows = call("shell", "dumpsys", "window", "displays")
                focus = [s for s in windows.splitlines() if "mCurrentFocus" in s]
                if any("NotificationShade" in s for s in focus):
                    break
            else:
                raise AssertionError((mode, focus))
            activities = call("shell", "dumpsys", "activity", "activities")
            assert any("ResumedActivity" in s and app in s for s in activities.splitlines())
            if mode != "still shared":
                call("shell", "run-as", app, "touch", "files/denied")
        finally:
            call("shell", "cmd", "statusbar", "collapse")
        time.sleep(1.5)
        labels = [n["text"] for n in tree()]
        assert "Private reminder" not in labels or mode == "still shared", mode
        assert confirm not in [label.lower() for label in labels], mode
        if mode == "still shared":
            assert "Private timer" in labels and "Ask Gyro" in labels
        else:
            assert "Private timer" not in labels and any("Allow Calendar" in label for label in labels)
            call("shell", "run-as", app, "rm", "-f", "files/denied")
        print("Calendar interruption passed:", mode, flush=True)
    log = call("logcat", "-d", "-s", "CalendarProbe:I")
    reads = [s.split("CalendarProbe: ")[-1] for s in log.splitlines() if "CalendarProbe: " in s]
    assert reads and all(s.startswith("list ") for s in reads)


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="calendar-focus-") as temp:
        work = Path(temp)
        project = work / "apps/home-android"
        shutil.copytree(ROOT / "apps/home-android", project)
        # The production APK build also bundles the isolated visit page.
        for name in ("apps/home-web", "packages", "node_modules"):
            (work / name).symlink_to(ROOT / name, target_is_directory=True)
        for name in ("home-desktop/garden-view/sample.json", "home-scene/plasma.frag",
                     "home-scene/lighting.json", "home-scene/solar.json", "home-scene/plasma-icons.json"):
            dest = work / "apps" / name
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(ROOT / "apps" / name, dest)
        trial = project / "trial"
        (trial / "HomeLink.kt").unlink()
        shutil.copyfile(project / "tests/CalendarFocusTrial.kt", trial / "GardenTrial.kt")
        manifest = trial / "AndroidManifest.xml"
        text = "\n".join(line for line in manifest.read_text().splitlines() if "uses-permission" not in line)
        manifest.write_text(text.replace("<application ", '<application android:debuggable="true" '))
        subprocess.run([trial / "build", work / "build"], cwd=work, check=True)
        # Reuse the Parity runner's disposable emulator identity and cleanup.
        android.check = check
        android.trial(work, work)
