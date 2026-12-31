"""Executed only in a networkless QEMU test guest, never in the OS source kit."""
import base64
import json
from pathlib import Path
import runpy
import shutil
import subprocess
import sys
import time

profile = Path("/var/lib/greetd/.local/share/Crux Garden Home/Home-v1")
marker = profile / ".upgrade-fixture"
state = Path("/var/lib/crux-os/state.json")
root = Path("/usr/share/crux-os")
seq = int((root / "sequence").read_text())
client = runpy.run_path("/usr/bin/crux-update", run_name="upgrade_fixture")
status, digest = client["status"], client["digest"]


def require(ok, reason):
    if not ok:
        raise RuntimeError(reason)


def wait_ready():
    # The fixed baseline and replay ISOs predate the PIN screen.
    signals = client.get("console_signals")
    requested = False
    for _ in range(150):
        if signals is None:
            ready = client["ready_processes"]()
        else:
            ready, locked = signals()
            if locked and not requested:
                print("CG profile required", flush=True)
                requested = True
        if ready and profile.is_dir():
            return
        time.sleep(2)
    raise RuntimeError("No running Home with a persistent profile")


def stage(target):
    require(seq == 210 and target > seq, "Unexpected baseline")
    wait_ready()
    old = digest(status(), "booted")
    require(old and not state.exists(), "Expected clean baseline")
    marker.write_text(old)
    shutil.chown(marker, user="greetd")
    print("CG baseline ready", flush=True)
    repo = Path("/run/fixture")
    repo.mkdir()
    subprocess.run(["mount", "-t", "iso9660", "-o", "ro,nosuid,nodev,noexec", "/dev/vdb", repo], check=True)
    image, = json.loads((repo / "crux.oci/index.json").read_text())["manifests"]
    payload = json.dumps({"sequence": target, "tag": f"os-v0.2.0-alpha.{target}",
                          "images": {"x86_64": image}, "channel": "crux-os-preview-v1",
                          "issued": int(time.time())}).encode()
    # Only the disposable process sees this one-use test key and local transport.
    # Image verification, deployment, reboot and first-boot health remain real.
    tmp = Path("/run/fixture-key")
    tmp.mkdir(mode=0o700)
    private = tmp / "key"
    subprocess.run(["openssl", "genrsa", "-out", private, "2048"], check=True)
    subprocess.run(["openssl", "pkey", "-in", private, "-pubout", "-out", tmp / "preview.pem"], check=True)
    shutil.copyfile(root / "sequence", tmp / "sequence")
    sig = subprocess.check_output(["openssl", "dgst", "-sha256", "-sign", private], input=payload)
    private.unlink()
    feed = json.dumps({"data": base64.b64encode(payload).decode(),
                       "signature": base64.b64encode(sig).decode()}).encode()

    def local(url, path, limit):
        if url == client["URL"] + "/os-vpreview/channel.json":
            path.write_bytes(feed)
        else:
            name = url.rsplit("/", 1)[-1]
            require(len(name) == 64 and all(c in "0123456789abcdef" for c in name), "Invalid blob")
            shutil.copyfile(repo / "crux.oci/blobs/sha256" / name, path)
        require(path.stat().st_size <= limit, "Oversized input")

    client["stage"].__globals__.update(ROOT=tmp, download=local)
    # The real command owns the state directory, lock and umask. A freshly
    # installed image has no update state before its first scheduled check.
    sys.argv = ["crux-update", "stage"]
    client["main"]()
    require(digest(status(), "staged") == image["digest"], "Candidate not staged")
    print("CG staged", flush=True)


def confirm(target):
    require(seq == target, "Booted unexpected OS")
    wait_ready()
    for _ in range(110):
        if json.loads(state.read_text()) == {"sequence": target}:
            break
        time.sleep(2)
    else:
        raise RuntimeError("Installed health service did not confirm")
    st = status()
    require(digest(st, "rollback") == marker.read_text(), "Profile or rollback changed")
    require(digest(st, "booted") != marker.read_text() and not st.get("staged"), "Still on old image")
    print("CG confirmed", flush=True)


if __name__ == "__main__":
    try:
        {"stage": stage, "confirm": confirm}[sys.argv[1]](int(sys.argv[2]))
    except Exception:
        print("CG failure", flush=True)
        raise
