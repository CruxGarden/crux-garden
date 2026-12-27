"""Assemble one desktop release from four tested packages from this run."""
import hashlib
import json
import re
import shutil
import sys
from pathlib import Path

TARGETS = {
    "macos-15": ("macOS-arm64", "dmg"),
    "windows-2025": ("Windows-x64", "exe"),
    "ubuntu-24.04": ("Fedora44-x86_64", "rpm"),
    "ubuntu-24.04-arm": ("Fedora44-aarch64", "rpm"),
}


def package_targets(channel):
    # Exercise the newer Apple silicon runner without changing the signing host.
    if channel == "preview":
        return TARGETS
    if channel == "internal":
        return {("macos-26" if host == "macos-15" else host): package
                for host, package in TARGETS.items()}
    raise ValueError("Invalid channel")


def package_runners(channel):
    # The Intel DMG gets its own runner, never an entry in the update manifest.
    hosts = list(package_targets(channel))
    if channel == "internal":
        hosts.append("macos-15-intel")
    return hosts


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def source_pins(platform):
    suffix = ".zip" if platform == "windows" else ".tar.xz"
    root = Path(__file__).resolve().parents[2]
    lines = (root / "experiments/home-audit/sources/SHA256SUMS").read_text().splitlines()
    files = {name: digest for digest, name in (line.split() for line in lines) if name.endswith(suffix)}
    if len(files) != 4:
        raise ValueError("Expected four Qt modules")
    return files


def include_qt(folder, output, platform, version):
    expected = source_pins(platform)
    report = json.loads((folder / "audit.json").read_bytes())
    if (report["product"], report["platform"], report["sources"]) != ("Home", platform, expected):
        raise ValueError("Qt source set mismatch")
    for name, checksum in expected.items():
        archive = folder / name
        if archive.is_symlink() or digest(archive) != checksum:
            raise ValueError(f"Qt source checksum mismatch for {name}")
        shutil.copyfile(archive, output / name)
    notice = folder / "Qt-Third-Party-Notices.txt"
    if notice.is_symlink() or not notice.stat().st_size or digest(notice) != report["notice_sha256"]:
        raise ValueError("Qt notice checksum mismatch")
    name = f"Crux-Garden-Home-{version}-{platform}-Qt-Notices.txt"
    shutil.copyfile(notice, output / name)
    return dict(sources=expected, notices=name, notice_sha256=report["notice_sha256"])


def assemble(inputs, output, revision, version, channel):
    if not re.fullmatch("[0-9a-f]{40}", revision) or not re.fullmatch(r"0\.1\.[1-9]\d*", version):
        raise ValueError("Invalid release identity")
    targets = package_targets(channel)
    output.mkdir()
    packages, qt = {}, {}
    for runner, (target, ext) in targets.items():
        folder = inputs / f"Home-preview-{runner}"
        package, = folder.glob(f"*.{ext}")
        if package.is_symlink() or not package.stat().st_size:
            raise ValueError("Invalid package")
        for key, value in (("SOURCE", revision), ("VERSION", version), ("CHANNEL", channel)):
            if (folder / key).read_text().strip() != value:
                raise ValueError(f"Wrong {key} for {target}")
        if ext == "rpm" and not package.name.endswith(f"-{target.split('-')[-1]}.rpm"):
            raise ValueError("Wrong RPM architecture")
        if ext == "dmg" and not package.name.endswith("-arm64.dmg"):
            raise ValueError("Wrong Mac architecture")
        if ext == "exe" and not package.name.endswith("-x64.exe"):
            raise ValueError("Wrong Windows architecture")
        checksum = digest(package)
        if (folder / "SHA256SUMS").read_text() != f"{checksum}  {package.name}\n":
            raise ValueError(f"Checksum mismatch for {target}")
        name = f"Crux-Garden-Home-{version}-{target}.{ext}"
        shutil.copyfile(package, output / name)
        packages[target] = dict(name=name, bytes=package.stat().st_size, sha256=checksum)
        if ext in ("dmg", "exe"):
            platform = "macos" if ext == "dmg" else "windows"
            qt[target] = include_qt(folder / "qt", output, platform, version)
    source = f"Crux-Garden-Home-{version}-sources.tar.gz"
    shutil.copyfile(inputs / "source-kit/Home-sources.tar.gz", output / source)
    manifest = dict(schema=1, channel=channel, tag=f"home-v{version}", commit=revision,
                    packages=packages, qt=qt, source=dict(name=source, sha256=digest(output / source)))
    (output / "Home.json").write_text(json.dumps(manifest, indent=2, sort_keys=True) + "\n")
    sums = [f"{digest(path)}  {path.name}\n" for path in sorted(output.iterdir())]
    (output / "SHA256SUMS").write_text("".join(sums))


if __name__ == "__main__":
    assemble(Path(sys.argv[1]), Path(sys.argv[2]), *sys.argv[3:])
