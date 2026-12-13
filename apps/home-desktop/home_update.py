"""Operator tool for published Home previews. Requires Python 3.11+ and GitHub CLI."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import platform
import plistlib
import shutil
import re
import subprocess
import sys
from tempfile import TemporaryDirectory

REPO = "CruxGarden/crux-garden"
WORKFLOW = REPO + "/.github/workflows/home-desktop.yml"
TAG = re.compile(r"home-v0\.1\.([1-9][0-9]*)")
TARGETS = {
    ("Darwin", "arm64"): ("macOS-arm64", "dmg"),
    ("Windows", "amd64"): ("Windows-x64", "exe"),
    ("Linux", "x86_64"): ("Fedora44-x86_64", "rpm"),
    ("Linux", "aarch64"): ("Fedora44-aarch64", "rpm"),
}


def run(*args):
    return subprocess.check_output(args, text=True, timeout=600).strip()


def select(tags, current, rollback):
    candidates = {int(m[1]) for tag in tags if (m := TAG.fullmatch(tag))}
    if rollback:
        candidates = {v for v in candidates if v < current}
        if not candidates:
            raise ValueError("No earlier published preview available")
    else:
        candidates = {v for v in candidates if v > current}
    return max(candidates, default=None)


def fetch(folder, tag, asset, revision):
    path = folder / asset
    run("gh", "release", "download", tag, "--repo", REPO, "--pattern", asset, "--dir", folder)
    run("gh", "attestation", "verify", path, "--repo", REPO, "--source-ref", "refs/heads/main",
        "--source-digest", revision, "--signer-workflow", WORKFLOW, "--deny-self-hosted-runners")
    return path


def verified(folder, version, target, suffix):
    tag = f"home-v0.1.{version}"
    revision = run("gh", "api", f"repos/{REPO}/commits/{tag}", "--jq", ".sha")
    if not re.fullmatch("[0-9a-f]{40}", revision):
        raise ValueError("Invalid tag revision")
    manifest = json.loads(fetch(folder, tag, "Home.json", revision).read_bytes())
    if (manifest["schema"], manifest["channel"], manifest["tag"], manifest["commit"]) != (
            1, "preview", tag, revision):
        raise ValueError("Unexpected Home release")
    item = manifest["packages"][target]
    name = f"Crux-Garden-Home-0.1.{version}-{target}.{suffix}"
    if item["name"] != name or not 0 < item["bytes"] <= 1024**3:
        raise ValueError("Unexpected Home package")
    path = fetch(folder, tag, name, revision)
    with path.open("rb") as stream:
        if (path.stat().st_size != item["bytes"] or
                hashlib.file_digest(stream, "sha256").hexdigest() != item["sha256"]):
            raise ValueError("Package integrity failure")
    return path


def install_mac(image, destination):
    name = "Crux Garden Home.app"
    destination.mkdir(exist_ok=True)
    current = destination / name
    if current.is_symlink():
        raise ValueError("Refusing to replace a symlink")
    with TemporaryDirectory(dir=destination) as tmp:
        mount = Path(tmp) / "mounted"
        mount.mkdir()
        replacement = Path(tmp) / name
        run("hdiutil", "attach", "-readonly", "-nobrowse", "-mountpoint", mount, image)
        try:
            run("ditto", mount / name, replacement)
        finally:
            run("hdiutil", "detach", mount)
        for app in (replacement, current):
            if app.exists():
                run("codesign", "--verify", "--strict", "--deep", "-R",
                    '=identifier "garden.crux.Home" and anchor apple generic', app)
                run("spctl", "--assess", "--type", "execute", app)
        # Keep the installed app available if the swap or launch check fails.
        backup = destination / ".crux-home-previous.app"
        if backup.exists() or backup.is_symlink():
            raise ValueError(f"Resolve previous interrupted installation at {backup}")
        if current.exists():
            current.rename(backup)
        try:
            replacement.rename(current)
            run(current / "Contents/MacOS/Crux Garden Home", "--smoke-test")
        except BaseException:
            if current.exists():
                current.rename(replacement)
            if backup.exists():
                backup.rename(current)
            raise
        if backup.exists():
            backup.rename(Path(tmp) / "previous.app")


def installed(suffix):
    if suffix == "dmg":
        path = Path.home() / "Applications/Crux Garden Home.app/Contents/Info.plist"
        data = plistlib.loads(path.read_bytes())
        if data["CFBundleIdentifier"] != "garden.crux.Home":
            raise ValueError("Wrong application")
        return data["CFBundleShortVersionString"]
    if suffix == "exe":
        import winreg
        key = r"Software\Microsoft\Windows\CurrentVersion\Uninstall\garden.crux.Home_is1"
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, key) as item:
            return winreg.QueryValueEx(item, "DisplayVersion")[0]
    return run("rpm", "-q", "--qf", "%{VERSION}", "crux-garden-home-preview")


def install(path, rollback):
    if path.suffix == ".dmg":
        install_mac(path, Path.home() / "Applications")
    elif path.suffix == ".exe":
        subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command",
                        "if ((Get-AuthenticodeSignature -LiteralPath $env:HOME_SETUP).Status -ne 'Valid') {exit 1}"],
                       env=dict(os.environ, HOME_SETUP=str(path)), check=True)
        subprocess.run([path, "/VERYSILENT", "/NORESTART", "/NOCLOSEAPPLICATIONS"], check=True)
    elif path.suffix == ".rpm":
        subprocess.run(["sudo", "dnf", "downgrade" if rollback else "install", "-y", path],
                       check=True)
    else:
        raise ValueError("Unsupported installer")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["check", "download", "update", "rollback"])
    args = parser.parse_args()
    target, suffix = TARGETS[platform.system(), platform.machine().lower()]
    if suffix == "rpm":
        os_info = platform.freedesktop_os_release()
        if (os_info["ID"], os_info["VERSION_ID"]) != ("fedora", "44"):
            parser.error("RPM support requires Fedora 44")
    current = "0.1.0" if args.action == "download" else installed(suffix)
    match = re.fullmatch(r"0\.1\.(0|[1-9][0-9]*)", current)
    if not match:
        parser.error("Expected an installed 0.1.N Home preview")
    tags = run("gh", "api", f"repos/{REPO}/releases?per_page=100", "--paginate",
               "--jq", ".[] | select(.draft == false) | .tag_name").splitlines()
    rollback = args.action == "rollback"
    version = select(tags, int(match[1]), rollback)
    if version is None:
        print("No newer Home preview published")
        return
    print(f"Selected Home 0.1.{version} for {target}")
    if args.action == "check":
        return
    with TemporaryDirectory() as folder:
        path = verified(Path(folder), version, target, suffix)
        if args.action == "download":
            with path.open("rb") as source, (Path.cwd() / path.name).open("xb") as output:
                shutil.copyfileobj(source, output)
            print("Verified", path.name)
        else:
            if installed(suffix) != current:
                raise ValueError("Installed version changed during download")
            install(path, rollback)
            if installed(suffix) != f"0.1.{version}":
                raise ValueError("Installed version does not match the selected preview")
            print(f"Installed Home 0.1.{version}")


if __name__ == "__main__":
    try:
        main()
    except (OSError, KeyError, ValueError, subprocess.SubprocessError) as failure:
        sys.exit(f"Home update stopped. {failure}")
