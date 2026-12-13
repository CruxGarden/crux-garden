"""Verify one workflow's four installed helper packages before naming a test set."""
import hashlib
import json
from pathlib import Path
import re
import sys

MAC = "Installer-test-macOS-arm64"
WINDOWS = "Installer-test-windows-x64"
FEDORA = "Installer-preview-fedora-44-"


def sha(path):
    if path.is_symlink() or not path.is_file() or not path.stat().st_size:
        raise ValueError(f"Missing or invalid file {path.name}")
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def verify(inputs, revision, version):
    if not re.fullmatch("[0-9a-f]{40}", revision) or not re.fullmatch(r"0\.1\.[1-9][0-9]*", version):
        raise ValueError("Invalid candidate identity")
    names = {MAC: "Crux-Garden-Installer.dmg", WINDOWS: "Crux-Garden-Installer-Setup-x64.exe"}
    for arch in ("x86_64", "aarch64"):
        names[FEDORA + arch] = f"crux-garden-installer-preview-{version}-{arch}.rpm"
    packages = {}
    for artifact, name in names.items():
        base = inputs / artifact
        # The Mac upload retains its installer/ subdirectory alongside the screenshot.
        folder = base / "installer" if artifact == MAC else base
        binaries = [p for p in base.rglob("*") if p.suffix.lower() in (".dmg", ".exe", ".rpm")]
        package = folder / name
        if binaries != [package]:
            raise ValueError(f"Unexpected package set for {artifact}")
        for field, expected in (("SOURCE", revision), ("VERSION", version)):
            if (folder / field).read_text().strip() != expected:
                raise ValueError(f"Wrong {field} for {artifact}")
        digest = sha(package)
        entries = (folder / "SHA256SUMS").read_text().split()
        if entries not in ([digest, name], [digest, "./" + name]):
            raise ValueError(f"Checksum mismatch for {artifact}")
        frames = ["Install", "Upgrade", "Rollback"] if artifact.startswith(FEDORA) else ["Installer"]
        images = {f: sha(base / (f + ".png")) for f in frames}
        packages[artifact] = dict(file=package.relative_to(base).as_posix(), bytes=package.stat().st_size,
                                  sha256=digest, screenshots=images)
    kit = inputs / "installer-input/Home-sources.tar.gz"
    return dict(schema=1, channel="internal", commit=revision, version=version,
                kit_sha256=sha(kit), packages=packages)


if __name__ == "__main__":
    report = verify(Path(sys.argv[1]), sys.argv[2], sys.argv[3])
    Path("Installer.json").write_text(json.dumps(report, indent=2, sort_keys=True) + "\n")
    print("### Installer", report["version"], "· evaluation only")
    print("Tested against commit", report["commit"])
    print("\n| Actions artifact | File | SHA-256 |\n|---|---|---|")
    for key, row in report["packages"].items():
        print(f'| {key} | {row["file"]} | `{row["sha256"]}` |')
