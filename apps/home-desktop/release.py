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


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def assemble(inputs, output, revision, version, channel):
    if not re.fullmatch("[0-9a-f]{40}", revision) or not re.fullmatch(r"0\.1\.[1-9]\d*", version):
        raise ValueError("Invalid release identity")
    if channel not in ("internal", "preview"):
        raise ValueError("Invalid channel")
    output.mkdir()
    packages = {}
    for runner, (target, ext) in TARGETS.items():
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
    source = f"Crux-Garden-Home-{version}-sources.tar.gz"
    shutil.copyfile(inputs / "source-kit/Home-sources.tar.gz", output / source)
    manifest = dict(schema=1, channel=channel, tag=f"home-v{version}", commit=revision,
                    packages=packages, source=dict(name=source, sha256=digest(output / source)))
    (output / "Home.json").write_text(json.dumps(manifest, indent=2, sort_keys=True) + "\n")
    sums = [f"{digest(path)}  {path.name}\n" for path in sorted(output.iterdir())]
    (output / "SHA256SUMS").write_text("".join(sums))


if __name__ == "__main__":
    assemble(Path(sys.argv[1]), Path(sys.argv[2]), *sys.argv[3:])
