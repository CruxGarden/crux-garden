"""Exercise an installed x86 Home update in the existing offline VM harness."""
import base64
import os
from pathlib import Path
import time


def credentials(phase, target):
    unit = f"""[Unit]
ConditionPathExists=!/etc/initrd-release
After=greetd.service
[Service]
Type=oneshot
TimeoutStartSec=25min
StandardOutput=tty
StandardError=tty
TTYPath=/dev/ttyS0
# Keep the old updater on pipes as it runs in the systemd service. An
# interactive stderr can cause bootc to write a spinner to its JSON pipe.
ExecStart=/usr/bin/bash -o pipefail -c '/usr/bin/python3 -IBu /run/credentials/@system/upgrade.py {phase} {target} 2>&1 | /usr/bin/cat'
"""
    data = {"systemd.unit-dropin.graphical.target": b"[Unit]\nWants=exercise.service\n",
            "systemd.extra-unit.exercise.service": unit.encode(),
            "upgrade.py": Path(__file__).with_name("guest.py").read_bytes()}
    args = []
    for key, value in data.items():
        args += ["-smbios", "type=11,value=io.systemd.credential.binary:" +
                 key + "=" + base64.b64encode(value).decode()]
    return args


def exercise(h):
    target = int(os.environ["CHECK_UPGRADE_SEQUENCE"])
    iso = Path(os.environ["CHECK_UPGRADE_ISO"]).resolve(strict=True)
    if h["cpu"] != "x86_64" or not iso.is_file() or "," in str(iso) or target <= 210:
        raise ValueError("Expected a newer x86-64 installer")
    h["install"]()
    for phase, expected in (("stage", b"CG staged"), ("confirm", b"CG confirmed")):
        args = credentials(phase, target)
        if phase == "stage":
            args += ["-drive", f"if=virtio,file={iso},format=raw,readonly=on"]
        with h["vm"](phase, args) as (process, _):
            log = h["evidence"] / f"{phase}.log"
            deadline = time.monotonic() + 1500
            entered = False
            while process.poll() is None and time.monotonic() < deadline:
                data = log.read_bytes() if log.exists() else b""
                if expected in data:
                    break
                if b"CG failure" in data:
                    time.sleep(2)
                    raise RuntimeError(f"Update guest failed at {phase}")
                if phase == "confirm" and not entered and b"CG profile required" in data:
                    # This disposable disk was installed before profiles existed.
                    # Drive its visible picker once, then wait for real health confirmation.
                    def expect(name, pattern, timeout):
                        h["wait_for_screen"](name, process, pattern, timeout)

                    h["enter_profile"](False, expect, h["press"])
                    entered = True
                time.sleep(3)
            else:
                h["screen"](phase + "-failed")
                raise RuntimeError(f"Missing update evidence at {phase}")
            print(phase, "OK", flush=True)
            if phase == "confirm":
                if entered:
                    # A new profile starts the setup guide. Its modal owns the
                    # remote until dismissed, even after Home reports healthy.
                    h["wait_for_screen"]("profile-welcome", process,
                                         r"\bWelcome\b[\s\S]*Explore Home", 60)
                    h["press"]("esc")
                h["press"]("f12")
                h["wait_for_screen"]("upgraded", process, r"Shut down|Show stats|F8\s+Performance", 60)
            h["monitor"]({"execute": "system_powerdown"})
            if process.wait(timeout=240) != 0:
                raise RuntimeError("Clean shutdown failed")
