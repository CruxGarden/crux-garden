#!/usr/bin/python3
"""Per-user Fedora launcher. Never install packages or alter the OS as root."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import fcntl
import json
import os
from pathlib import Path
import platform
import re
import shutil
import subprocess
import sys
import tempfile
import time

from verify_fedora import REPO, RPM, assets, digest, latest

API = f"https://api.github.com/repos/{REPO}"
ARCH = platform.machine()
DAY = 86400


def fetch(url, limit=4 * 1024**2):
    return subprocess.check_output(["curl", "-qfsSL", "--proto", "=https", "--max-time", "60",
                                    "--max-filesize", str(limit), url], timeout=65)


def candidate(product):
    releases = json.loads(fetch(API + "/releases?per_page=50", 12 * 1024**2))
    public = {r["tag_name"]: r for r in releases if r["prerelease"] and not r["draft"]}
    tag = latest(public)
    release = public[tag]
    sizes = assets(release, tag)
    for name in sizes:
        match = RPM.fullmatch(name)
        if match and match[1] == product and match[3] == ARCH:
            return tag, name, sizes[name], int(match[2].split(".")[-1])
    raise ValueError("Missing target")


def unpack(folder, product, tag, name, size, version):
    revision = json.loads(fetch(API + "/commits/" + tag))["sha"]
    if not re.fullmatch("[0-9a-f]{40}", revision):
        raise ValueError("Invalid commit")
    rpm = folder / name
    rpm.write_bytes(fetch(f"https://github.com/{REPO}/releases/download/{tag}/{name}", size))
    if rpm.stat().st_size != size:
        raise ValueError("Download incomplete")
    # Anonymous public bundles. gh checks the actual bytes and signing identity.
    records = json.loads(fetch(API + "/attestations/sha256:" + digest(rpm)))["attestations"]
    if not records:
        raise ValueError("Missing provenance")
    bundles = folder / "bundles.jsonl"
    bundles.write_text("".join(json.dumps(item["bundle"]) + "\n" for item in records))
    subprocess.run(["gh", "attestation", "verify", rpm, "--bundle", bundles, "--repo", REPO,
                    "--source-ref", "refs/heads/main", "--source-digest", revision,
                    "--signer-workflow", f"{REPO}/.github/workflows/fedora-preview.yml",
                    "--deny-self-hosted-runners"], check=True, timeout=90)
    identity = subprocess.check_output(["rpm", "-qp", "--qf", "%{NAME}-%{VERSION}-%{ARCH}.rpm", rpm],
                                       text=True)
    if identity != name or name != f"crux-garden-{product}-preview-0.1.{version}-{ARCH}.rpm":
        raise ValueError("Incorrect package")
    data = subprocess.check_output(["rpm2cpio", rpm], timeout=30)
    subprocess.run(["cpio", "-id", "--quiet", "--no-absolute-filenames"], cwd=folder,
                   input=data, check=True, timeout=30)
    rpm.unlink()
    bundles.unlink()
    return inventory(folder)


def inventory(slot):
    return {str(path.relative_to(slot)): digest(path) for path in sorted(slot.rglob("*"))
            if path.is_file()}


def dialog(title, message, yes=None, no="Later", automatic=False):
    args = ["zenity", "--title", title, "--text", message, "--width", "390", "--no-markup"]
    if yes:
        args += ["--question", "--ok-label", yes, "--cancel-label", no]
    else:
        args += ["--info"]
    if automatic:
        args += ["--timeout", "12"]
    status = subprocess.run(args).returncode
    return status == 0 or (automatic and status == 5)


class Launcher:
    def __init__(self, product, root, base):
        self.product = product
        self.title = "Crux Garden " + product.title()
        self.root = root
        self.base = base
        self.path = root / "state.json"
        self.state = json.loads(self.path.read_text()) if self.path.exists() else {}
        if self.state.get("base") != base:
            # An explicit DNF change takes precedence, including a downgrade.
            self.state = dict(base=base, active=base, high=base, files={},
                              enabled=self.state.get("enabled"))
        self.save()

    def save(self):
        tmp = self.root / "state.tmp"
        tmp.write_text(json.dumps(self.state))
        tmp.replace(self.path)

    def slot(self, version):
        return self.root / str(int(version))

    def exe(self, version):
        root = Path("/") if version == self.base else self.slot(version)
        return root / "usr/bin" / ("crux-" + self.product)

    def prune(self):
        keep = {str(self.state.get(k)) for k in ("active", "previous", "pending")}
        for path in self.root.iterdir():
            if path.is_dir() and (path.name.startswith("stage-") or
                                  (path.name.isdecimal() and path.name not in keep)):
                shutil.rmtree(path)
        self.state["files"] = {k: v for k, v in self.state["files"].items() if k in keep}

    def check(self):
        state = self.state
        if state.get("pending"):
            return
        self.prune()
        tag, name, size, version = candidate(self.product)
        if version > state["high"]:
            with tempfile.TemporaryDirectory(dir=self.root, prefix="stage-") as tmp:
                folder = Path(tmp)
                files = unpack(folder, self.product, tag, name, size, version)
                if not os.access(folder / "usr/bin" / ("crux-" + self.product), os.X_OK):
                    raise ValueError("Missing executable")
                folder.rename(self.slot(version))
            state["files"][str(version)] = files
            state["pending"] = version
            state["high"] = version
        state["checked"] = time.time()
        self.save()

    def background(self):
        try:
            self.check()
        except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError) as error:
            print(f"Update check failed: {error}", file=sys.stderr)

    def restore(self):
        s = self.state
        s["active"] = s.pop("previous", self.base)
        s.pop("pending", None)
        s.pop("trial", None)
        self.save()

    def run(self, version):
        try:
            if version != self.base and inventory(self.slot(version)) != self.state["files"].get(str(version)):
                return False
            return subprocess.run([self.exe(version)]).returncode == 0
        except OSError:
            return False

    def launch(self, manual=False):
        s = self.state
        if s.get("trial"):
            self.restore()
            dialog(self.title, "The last update was interrupted. Restored the previous version.")
        if not manual and s.get("enabled") is None:
            s["enabled"] = dialog(self.title, "Check daily when you open this app? Verified updates "
                                  "download for your account and apply on a later launch. "
                                  "Change this in Updates and recovery.", "Enable updates", "Keep manual")
            self.save()
        if (manual or s.get("enabled")) and s.get("pending"):
            version = s["pending"]
            if dialog(self.title, f"Version 0.1.{version} is ready. Your previous copy stays available."
                      + ("" if manual else " Opening automatically in 12 seconds."),
                      "Open update", automatic=not manual):
                s.update(previous=s["active"], active=s.pop("pending"), trial=True)
                self.save()
        due = (s.get("enabled") and not s.get("pending") and not s.get("trial")
               and not 0 <= time.time() - s.get("checked", 0) < DAY)
        with ThreadPoolExecutor(max_workers=1) as worker:
            if due:
                worker.submit(self.background)
            ok = self.run(s["active"])
        if ok:
            if s.pop("trial", None):
                self.save()
            return
        if s["active"] == self.base:
            raise RuntimeError("The system application could not start")
        self.restore()
        dialog(self.title, "The update failed. Opening the previous version.")
        if not self.run(s["active"]):
            self.restore()
            if not self.run(self.base):
                raise RuntimeError("Recovery failed")

    def manage(self):
        s = self.state
        choices = ["Pause automatic updates" if s.get("enabled") else "Enable automatic updates",
                   "Check now", "Use system copy"]
        if s.get("previous") is not None:
            choices.append("Restore previous version")
        action = subprocess.run(["zenity", "--list", "--title", self.title,
                                 "--column", f"Updates and recovery · 0.1.{s['active']}",
                                 "--width", "410", "--height", "320", *choices],
                                capture_output=True, text=True).stdout.strip()
        if action == choices[0]:
            s["enabled"] = not s.get("enabled")
        elif action == choices[1]:
            self.check()
            if s.get("pending"):
                self.launch(manual=True)
            else:
                dialog(self.title, "No newer preview is available.")
        elif action in choices[2:]:
            if action == choices[2]:
                s.pop("previous", None)
                s["enabled"] = False
            self.restore()
            dialog(self.title, f"Restored version 0.1.{s['active']}.")
        self.save()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("product", choices=["home", "installer"])
    parser.add_argument("action", choices=["open", "manage", "check"], default="open", nargs="?")
    args = parser.parse_args()
    system = platform.freedesktop_os_release()
    if (os.geteuid() == 0 or ARCH not in ("x86_64", "aarch64")
            or system.get("ID") != "fedora" or system.get("VERSION_ID") != "44"):
        sys.exit("Use a Fedora 44 desktop user account.")
    os.umask(0o077)
    root = Path.home() / ".local/share/crux-garden/updates" / args.product
    root.mkdir(parents=True, exist_ok=True)
    with (root / "lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            dialog("Crux Garden", "Close the running app and let any update finish first.")
            return
        value = subprocess.check_output(["rpm", "-q", "--qf", "%{VERSION} %{ARCH}",
                                         f"crux-garden-{args.product}-preview"], text=True)
        match = re.fullmatch(r"0\.1\.([0-9]+) " + ARCH, value)
        if not match:
            raise ValueError("Unsupported installation")
        app = Launcher(args.product, root, int(match[1]))
        if args.action == "manage":
            app.manage()
        elif args.action == "open":
            app.launch()
        else:
            app.check()
            print(f"Active: {app.state['active']}, ready: {app.state.get('pending', 'none')}")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError, TypeError, RuntimeError, subprocess.SubprocessError) as error:
        print(error, file=sys.stderr)
        if "check" not in sys.argv:
            dialog("Crux Garden", "Could not complete this action. Open the system copy "
                   "from the application menu or try again later.")
        sys.exit(1)
