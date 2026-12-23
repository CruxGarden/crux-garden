"""Operator tool for published Home previews. Requires Python 3.11+ and GitHub CLI."""
import argparse
from contextlib import contextmanager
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
from tempfile import TemporaryDirectory, mkdtemp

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


MAC_APP = "Crux Garden Home.app"
PENDING = ".crux-home-pending"


def mac_version(app):
    if app.is_symlink() or not app.is_dir():
        raise ValueError("Expected a local Home app bundle")
    data = plistlib.loads((app / "Contents/Info.plist").read_bytes())
    if data["CFBundleIdentifier"] != "garden.crux.Home":
        raise ValueError("Wrong application")
    return data["CFBundleShortVersionString"]


def verify_mac(app, version):
    if mac_version(app) != version:
        raise ValueError(f"Expected Home {version}")
    run("codesign", "--verify", "--strict", "--deep", "-R",
        '=identifier "garden.crux.Home" and anchor apple generic', app)
    run("spctl", "--assess", "--type", "execute", app)


@contextmanager
def mac_lock(destination):
    # An advisory lock disappears on process exit, unlike a lock file.
    import fcntl
    fd = os.open(destination, os.O_RDONLY | os.O_DIRECTORY)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield
    finally:
        os.close(fd)


def exchange_mac(first, second):
    # Darwin's RENAME_SWAP exchanges both names in one operation. Do not
    # fall back to moving the working app out of the way on failure.
    import ctypes
    swap = ctypes.CDLL(None, use_errno=True).renamex_np
    swap.argtypes = [ctypes.c_char_p, ctypes.c_char_p, ctypes.c_uint]
    swap.restype = ctypes.c_int
    if swap(os.fsencode(first), os.fsencode(second), 0x00000002) != 0:
        code = ctypes.get_errno()
        raise OSError(code, os.strerror(code))


def mac_identity(path):
    if path.is_symlink() or not path.is_dir():
        raise ValueError(f"Unexpected bundle at {path}")
    info = path.stat()
    if info.st_dev != path.parent.stat().st_dev:
        raise ValueError("Unexpected mounted bundle")
    # Device numbers can change on reboot. Both names stay on one volume.
    return info.st_ino


def restore_mac(destination, state):
    # The old app may still occupy its original name if the update was
    # interrupted just before the atomic exchange. Never guess from version order.
    current = destination / MAC_APP
    pending = destination / PENDING
    if pending.is_symlink() or pending.stat().st_dev != destination.stat().st_dev:
        raise ValueError("Unexpected recovery directory")
    other = pending / MAC_APP
    pair = [mac_identity(current), mac_identity(other)]
    expected = [state["original"], state["candidate"]]
    if pair == expected:
        return
    if pair != expected[::-1]:
        raise ValueError("Home bundles changed since interruption. Preserve both for review.")
    exchange_mac(current, other)


def recover_mac(destination):
    pending = destination / PENDING
    with mac_lock(destination):
        if not pending.is_dir() or pending.is_symlink():
            raise ValueError("No interrupted Home exchange to recover")
        state = json.loads((pending / "state.json").read_bytes())
        current = destination / MAC_APP
        original = current if mac_identity(current) == state["original"] else pending / MAC_APP
        verify_mac(original, state["previous"])
        restore_mac(destination, state)
        # An operator recovery preserves the interrupted candidate for inspection.
        retained = Path(mkdtemp(prefix=".crux-home-inspect-", dir=destination))
        pending.rename(retained / "interrupted")
        print(f"Restored Home {state['previous']}. Interrupted files retained in {retained}")


def install_mac(image, destination, previous, expected):
    current = destination / MAC_APP
    pending = destination / PENDING
    with mac_lock(destination), TemporaryDirectory(dir=destination) as tmp:
        if pending.exists() or pending.is_symlink():
            raise ValueError("Interrupted Home exchange. Close Home and run recover.")
        legacy = destination / ".crux-home-previous.app"
        if legacy.exists() or legacy.is_symlink():
            raise ValueError(f"Resolve previous interrupted installation at {legacy}")
        mount = Path(tmp) / "mounted"
        mount.mkdir()
        slot = Path(tmp) / "slot"
        slot.mkdir()
        replacement = slot / MAC_APP
        run("hdiutil", "attach", "-readonly", "-nobrowse", "-mountpoint", mount, image)
        try:
            run("ditto", mount / MAC_APP, replacement)
        finally:
            run("hdiutil", "detach", mount)
        state = dict(original=mac_identity(current), candidate=mac_identity(replacement),
                     previous=previous)
        verify_mac(replacement, expected)
        verify_mac(current, previous)
        if mac_identity(current) != state["original"] or mac_identity(replacement) != state["candidate"]:
            raise ValueError("Home changed during verification")
        (slot / "state.json").write_text(json.dumps(state))
        # Move the recovery slot outside automatic scratch cleanup before the
        # swap. Both apps survive a hard stop or a failed reverse exchange.
        slot.rename(pending)
        try:
            exchange_mac(current, pending / MAC_APP)
            run(current / "Contents/MacOS/Crux Garden Home", "--smoke-test")
            if (mac_version(current) != expected or mac_identity(current) != state["candidate"]
                    or mac_identity(pending / MAC_APP) != state["original"]):
                raise ValueError("Installed Home changed during launch check")
        except BaseException:
            restore_mac(destination, state)
            pending.rename(slot)
            raise
        pending.rename(slot)


def windows_file_version(path):
    # Read the fixed numeric resource without running the file or starting a
    # nested PowerShell process. The setup suite bounds the entire Python check.
    import ctypes
    from ctypes import wintypes
    import struct

    api = ctypes.WinDLL("version.dll", winmode=0x800)  # LOAD_LIBRARY_SEARCH_SYSTEM32
    api.GetFileVersionInfoSizeW.argtypes = [wintypes.LPCWSTR, wintypes.LPDWORD]
    api.GetFileVersionInfoSizeW.restype = wintypes.DWORD
    api.GetFileVersionInfoW.argtypes = [wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD, ctypes.c_void_p]
    api.VerQueryValueW.argtypes = [ctypes.c_void_p, wintypes.LPCWSTR,
                                   ctypes.POINTER(ctypes.c_void_p), ctypes.POINTER(ctypes.c_uint)]
    filename = os.path.abspath(path)
    size = api.GetFileVersionInfoSizeW(filename, None)
    if not size:
        raise ValueError("Missing Windows file version")
    data = ctypes.create_string_buffer(size)
    if not api.GetFileVersionInfoW(filename, 0, size, data):
        raise ValueError("Cannot read Windows file version")
    root = ctypes.c_void_p()
    length = ctypes.c_uint()
    if not api.VerQueryValueW(data, "\\", ctypes.byref(root), ctypes.byref(length)) or not root.value:
        raise ValueError("Missing fixed Windows file version")

    # VS_FIXEDFILEINFO contains 13 DWORDs. Use dwFileVersionMS/LS, never
    # the product version or a localized FileVersion string.
    offset = root.value - ctypes.addressof(data)
    if length.value != 13 * 4 or not 0 <= offset <= size - length.value:
        raise ValueError("Invalid Windows file version size")
    signature, _, high, low = struct.unpack_from("<4I", data, offset)
    if signature != 0xFEEF04BD:
        raise ValueError("Invalid Windows file version signature")
    return f"{high >> 16}.{high & 0xffff}.{low >> 16}.{low & 0xffff}"


def check_windows_version(path, expected):
    version = windows_file_version(path)
    if version != expected + ".0":
        raise ValueError(f"Windows file version {version} does not match Home {expected}")


def check_rpm(path, expected):
    identity = run("rpm", "-qp", "--qf", "%{NAME} %{VERSION} %{ARCH}", path)
    if identity != f"crux-garden-home-preview {expected} {platform.machine()}":
        raise ValueError("Unexpected Home RPM name, version or architecture")


def installed(suffix):
    if suffix == "dmg":
        return mac_version(Path.home() / "Applications" / MAC_APP)
    if suffix == "exe":
        import winreg
        key = r"Software\Microsoft\Windows\CurrentVersion\Uninstall\garden.crux.Home_is1"
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, key) as item:
            version = winreg.QueryValueEx(item, "DisplayVersion")[0]
            location = Path(winreg.QueryValueEx(item, "InstallLocation")[0])
        check_windows_version(location / "bin" / "crux-home.exe", version)
        return version
    return run("rpm", "-q", "--qf", "%{VERSION}", "crux-garden-home-preview")


def install(path, rollback, previous, expected):
    if path.suffix == ".dmg":
        install_mac(path, Path.home() / "Applications", previous, expected)
    elif path.suffix == ".exe":
        check_windows_version(path, expected)
        subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command",
                        "if ((Get-AuthenticodeSignature -LiteralPath $env:HOME_SETUP).Status -ne 'Valid') {exit 1}"],
                       env=dict(os.environ, HOME_SETUP=str(path)), check=True)
        subprocess.run([path, "/VERYSILENT", "/NORESTART", "/NOCLOSEAPPLICATIONS"], check=True)
    elif path.suffix == ".rpm":
        check_rpm(path, expected)
        subprocess.run(["sudo", "dnf", "downgrade" if rollback else "install", "-y", path],
                       check=True)
    else:
        raise ValueError("Unsupported installer")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["check", "download", "update", "rollback", "recover"])
    args = parser.parse_args()
    target, suffix = TARGETS[platform.system(), platform.machine().lower()]
    if args.action == "recover":
        if suffix != "dmg":
            parser.error("Interrupted exchange recovery applies only to macOS")
        recover_mac(Path.home() / "Applications")
        return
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
            install(path, rollback, current, f"0.1.{version}")
            if installed(suffix) != f"0.1.{version}":
                raise ValueError("Installed version does not match the selected preview")
            print(f"Installed Home 0.1.{version}")


if __name__ == "__main__":
    try:
        main()
    except (OSError, KeyError, ValueError, plistlib.InvalidFileException, subprocess.SubprocessError) as failure:
        sys.exit(f"Home update stopped. {failure}")
