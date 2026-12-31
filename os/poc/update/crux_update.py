#!/usr/bin/python3 -I
"""Verify the preview channel, stage bootc deployments and evaluate first boot."""
import argparse
import base64
import fcntl
import hashlib
import json
import os
from pathlib import Path
import platform
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import time

ROOT = Path("/usr/share/crux-os")
STATE = Path("/var/lib/crux-os")
SOURCE = Path("/run/install/repo/crux.oci")
URL = "https://iso.crux.garden"
ARCH = {"x86_64": "x86_64", "aarch64": "arm64"}.get(platform.machine())
LIMIT = 1024 * 1024
BOOT_ID = Path("/proc/sys/kernel/random/boot_id")
READY_DIR = Path("/run/crux-os")
# Unlike READY_DIR, this path lives directly in the root-owned /run.
# A restart clears it. It is a UI hint only and never an update input.
STAGED_NOTICE = Path("/run/crux-preview-staged")


def require(condition, message):
    if not condition:
        raise ValueError(message)


def atomic(path, data):
    tmp = path.with_suffix(".part")
    with tmp.open("wb") as stream:
        stream.write(data)
        stream.flush()
        os.fsync(stream.fileno())
    tmp.replace(path)
    fd = os.open(path.parent, os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def verify(envelope, key, arch):
    require(len(envelope) <= LIMIT, "Oversized feed")
    wrapper = json.loads(envelope)
    raw = base64.b64decode(wrapper["data"], validate=True)
    sig = base64.b64decode(wrapper["signature"], validate=True)
    with tempfile.NamedTemporaryFile() as signature:
        signature.write(sig)
        signature.flush()
        subprocess.run(["openssl", "dgst", "-sha256", "-verify", key,
                        "-signature", signature.name], input=raw, check=True,
                       stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    release = json.loads(raw)
    require(release["channel"] == "crux-os-preview-v1", "Wrong channel")
    seq = release["sequence"]
    require(type(seq) is int and 0 < seq < 2**63, "Bad sequence")
    require(release["tag"] == f"os-v0.2.0-alpha.{seq}", "Bad tag")
    require(type(release["issued"]) is int and release["issued"] <= time.time() + 3600,
            "Invalid signing time")
    require(arch in ("x86_64", "arm64"), "Unsupported architecture")
    ref = release["images"][arch]
    descriptor(ref, LIMIT)
    return seq, ref


def descriptor(ref, maximum=4 * 1024**3):
    require(re.fullmatch(r"sha256:[0-9a-f]{64}", ref["digest"]), "Invalid digest")
    require(type(ref["size"]) is int and 0 < ref["size"] <= maximum, "Invalid size")
    return ref["digest"][7:]


def download(url, path, size):
    subprocess.run(["curl", "-q", "--fail", "--silent", "--show-error", "--proto", "=https",
                    "--retry", "2", "--connect-timeout", "15", "--max-time", "1200",
                    "--max-filesize", str(size), "--output", path, url], check=True)


def matches(path, ref):
    if not path.is_file() or path.stat().st_size != ref["size"]:
        return False
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest() == descriptor(ref)


def image_layers(manifest, arch, verified_blob):
    # Publication and installation must accept exactly the same layout.
    # Bound each JSON file before loading it and reject all bad descriptors
    # before requesting the first layer.
    descriptor(manifest, LIMIT)
    image = json.loads(verified_blob(manifest).read_bytes())
    descriptor(image["config"], LIMIT * 8)
    config = json.loads(verified_blob(image["config"]).read_bytes())
    require(config["os"] == "linux" and config["architecture"] ==
            {"x86_64": "amd64", "arm64": "arm64"}[arch], "Wrong image architecture")
    layers = image["layers"]
    require(isinstance(layers, list) and 0 < len(layers) <= 512, "Unexpected layer count")
    for layer in layers:
        descriptor(layer)
    require(sum(layer["size"] for layer in layers) < 8 * 1024**3, "Image too large")
    return layers


def discard_partial_layers(root):
    # The updater holds its lock. A power cut can still leave an unfinished
    # layer large enough to prevent the next attempt passing the space check.
    blobs = root / "blobs/sha256"
    for directory in (root.parent, root, blobs.parent, blobs):
        try:
            info = directory.lstat()
        except FileNotFoundError:
            return
        require(stat.S_ISDIR(info.st_mode) and info.st_uid == os.geteuid() and
                not info.st_mode & 0o022, "Unexpected update cache directory")
    for path in blobs.iterdir():
        if re.fullmatch(r"[0-9a-f]{64}\.part", path.name):
            info = path.lstat()
            if stat.S_ISREG(info.st_mode) and info.st_uid == os.geteuid() and info.st_nlink == 1:
                path.unlink()


def materialize(root, manifest, arch):
    blobs = root / "blobs/sha256"
    blobs.mkdir(parents=True, exist_ok=True)
    wanted = set()

    def fetch(ref):
        digest = descriptor(ref)
        wanted.add(digest)
        dest = blobs / digest
        if not matches(dest, ref):
            tmp = dest.with_suffix(".part")
            tmp.touch(mode=0o600, exist_ok=False)
            try:
                download(f"{URL}/os-vpool/sha256/{digest}", tmp, ref["size"])
                require(matches(tmp, ref), "Downloaded layer failed verification")
                tmp.replace(dest)
            finally:
                tmp.unlink(missing_ok=True)
        return dest

    for layer in image_layers(manifest, arch, fetch):
        fetch(layer)
    atomic(root / "oci-layout", b'{"imageLayoutVersion":"1.0.0"}')
    atomic(root / "index.json", json.dumps({"schemaVersion": 2, "manifests": [manifest]}).encode())
    for path in blobs.iterdir():
        if re.fullmatch("[a-f0-9]{64}", path.name) and path.name not in wanted:
            path.unlink()


def status():
    # A terminal on stderr enables bootc progress even when stdout is a
    # JSON pipe. Keep both off the terminal during manual checks.
    try:
        raw = subprocess.check_output(["bootc", "status", "--json"], stderr=subprocess.PIPE)
    except subprocess.CalledProcessError as error:
        if error.stderr:
            print(error.stderr.decode(errors="replace").strip(), file=sys.stderr)
        raise
    return json.loads(raw)["status"]


def digest(st, slot):
    return ((st.get(slot) or {}).get("image") or {}).get("imageDigest")


def decide(st, history, floor, seq, target):
    require(digest(st, "booted"), "No bootc deployment")
    if st.get("staged") or st.get("rollbackQueued") or history.get("pending"):
        return "A deployment is already pending"
    if seq <= max(floor, history.get("sequence", 0)):
        return "No newer signed release"
    if digest(st, "booted") == target:
        return "Already running this image"
    return None


def stage(history, check):
    # First boot may be offline. Don't hold the lock through network retries
    # when only the health service can advance this deployment.
    if history.get("pending"):
        print("A deployment is already pending")
        return
    with tempfile.TemporaryDirectory(dir=STATE) as tmp:
        feed = Path(tmp) / "channel.json"
        download(URL + "/os-vpreview/channel.json", feed, LIMIT)
        seq, ref = verify(feed.read_bytes(), ROOT / "preview.pem", ARCH)
    st = status()
    reason = decide(st, history, int((ROOT / "sequence").read_text()), seq, ref["digest"])
    if reason or check:
        print(reason or f"Verified preview {seq} is available")
        return
    require(not SOURCE.exists() and not SOURCE.is_symlink(), "Installer source already mounted")
    cache = STATE / "oci"
    discard_partial_layers(cache)
    require(shutil.disk_usage(STATE).free >= 6 * 1024**3, "Need at least 6 GiB free")
    materialize(cache, ref, ARCH)
    # The download can take hours. Another bootc client may have queued a
    # different deployment while we fetched the layers.
    latest = status()
    require(digest(latest, "booted") == digest(st, "booted") and
            not latest.get("staged") and not latest.get("rollbackQueued"),
            "Deployment changed during download")
    SOURCE.parent.mkdir(parents=True, exist_ok=True)
    SOURCE.symlink_to(cache, target_is_directory=True)
    try:
        # Record intent first. A power cut cannot silently bypass the health check.
        pending = {"before": digest(st, "booted"), "target": ref["digest"],
                   "boot": BOOT_ID.read_text().strip()}
        atomic(STATE / "state.json", json.dumps({**history, "sequence": seq, "pending": pending}).encode())
        try:
            subprocess.run(["bootc", "upgrade"], check=True)
            require(digest(status(), "staged") == ref["digest"], "Unexpected staged deployment")
        except Exception:
            if not status().get("staged"):
                atomic(STATE / "state.json", json.dumps(history).encode())
            raise
    finally:
        SOURCE.unlink()
    print(f"Staged preview {seq} for the next reboot")
    return seq


def console_signals():
    # Never open files from the console as root. Match an empty, regular
    # marker to a live Home process, ignoring other sessions and symlinks.
    # A late or unusable tmpfiles directory must not abort the health loop.
    try:
        directory = READY_DIR.lstat()
    except OSError:
        return set(), set()
    if not stat.S_ISDIR(directory.st_mode) or directory.st_mode & 0o022:
        return set(), set()
    result = subprocess.run(["pgrep", "-x", "-u", "greetd", "gyro"],
                            stdout=subprocess.PIPE, text=True)
    if result.returncode != 0:
        return set(), set()
    ready, locked = set(), set()
    for pid in result.stdout.splitlines():
        if not re.fullmatch(r"[1-9][0-9]*", pid):
            continue
        for name, found in (("ready", ready), ("locked", locked)):
            try:
                marker = (READY_DIR / f"{name}-{pid}").lstat()
            except OSError:
                continue
            if (stat.S_ISREG(marker.st_mode) and marker.st_size == 0 and
                    marker.st_nlink == 1 and marker.st_uid == directory.st_uid):
                found.add(pid)
    return ready - locked, locked


def rollback_target(st, history):
    target = digest(st, "rollback")
    require(target and not st.get("staged") and not st.get("rollbackQueued"),
            "No available rollback or an operation is pending")
    require(target != history.get("failed"), "Refusing a known failed deployment")
    require(target not in (history.get("unconfirmed"), (history.get("pending") or {}).get("target")),
            "Refusing an unconfirmed deployment")
    return target


def confirm(history):
    pending = history.get("pending")
    if not pending or pending["boot"] == BOOT_ID.read_text().strip():
        return
    st = status()
    current = digest(st, "booted")
    require(current in (pending["before"], pending["target"]), "Unrecognized deployment")
    if current == pending["target"]:
        previous, waiting = set(), set()
        for _ in range(90):
            ready, locked = console_signals()
            if waiting & locked:
                # A working PIN screen is not an unlocked Library. Release
                # the lock and allow a fresh startup deadline after unlock.
                return "locked"
            waiting = locked
            if previous & ready:
                break
            previous = ready
            time.sleep(2)
        else:
            # The updater lock does not cover an owner running bootc directly.
            st = status()
            require(digest(st, "booted") == current, "Booted deployment changed")
            require(rollback_target(st, history) == pending["before"], "Previous deployment unavailable")
            subprocess.run(["bootc", "rollback"], check=True)
            atomic(STATE / "state.json", json.dumps({"sequence": history["sequence"],
                                                      "failed": current}).encode())
            subprocess.run(["systemctl", "reboot"], check=True)
            return
    else:
        if digest(st, "staged") == pending["target"] or (
                st.get("rollbackQueued") and digest(st, "rollback") == pending["target"]):
            print("Previous OS still running. The next deployment still needs its health check.")
            return
        # Finalization may have left the previous rollback slot intact.
        # Keep its guard even if another candidate never reached that slot.
        retained = {k: v for k, v in history.items() if k != "pending"}
        if not retained.get("unconfirmed") or retained["unconfirmed"] != digest(st, "rollback"):
            retained["unconfirmed"] = pending["target"]
        atomic(STATE / "state.json", json.dumps(retained).encode())
        print("Previous OS still running. Inspect the prior boot's ostree-finalize-staged log.")
        return
    # Keep the high water mark after a successful first boot.
    atomic(STATE / "state.json", json.dumps({"sequence": history["sequence"]}).encode())


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=["check", "stage", "confirm", "rollback", "status"])
    action = parser.parse_args().action
    os.umask(0o077)
    STATE.mkdir(exist_ok=True, mode=0o700)
    while run_locked(action) == "locked":
        while console_signals()[1]:
            time.sleep(10)


def run_locked(action):
    with (STATE / "lock").open("w") as lock:
        # Allow a short status command to finish before checking Home.
        retries = 30 if action == "confirm" else 0
        for attempt in range(retries + 1):
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except BlockingIOError:
                if attempt == retries:
                    raise
                time.sleep(1)
        path = STATE / "state.json"
        history = json.loads(path.read_text()) if path.exists() else {}
        if action == "status":
            print(json.dumps(history, indent=2), flush=True)
            subprocess.run(["bootc", "status"], check=True)
        elif action == "confirm":
            return confirm(history)
        elif action == "rollback":
            rollback_target(status(), history)
            subprocess.run(["bootc", "rollback"], check=True)
            print("Restart to use the previous OS. Your files stay on disk. "
                  "An older Home may be unable to open them. Keep a separate backup "
                  "of the entire profile with Home closed.")
        else:
            staged = stage(history, action == "check")
            if staged is not None:
                # Publish just the verified sequence, never private state.
                try:
                    atomic(STAGED_NOTICE, str(staged).encode("ascii"))
                    STAGED_NOTICE.chmod(0o644)
                except OSError:
                    print("Could not show the restart notice on TV.", file=sys.stderr)


if __name__ == "__main__":
    try:
        main()
    except (ValueError, KeyError, TypeError, OSError, subprocess.CalledProcessError) as error:
        sys.exit(f"OS update stopped: {error}")
