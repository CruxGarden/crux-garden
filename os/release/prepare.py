#!/usr/bin/env python3
"""Turn two *tested*, extracted candidate artifacts into an upload directory."""
import argparse
import hashlib
from pathlib import Path
import shutil
import tarfile

from publish import ROOT, filenames, manifest, verify


def kit_contents(path):
    result = {}
    with tarfile.open(path, "r:gz") as kit:
        for member in kit:
            if member.isdir():
                continue
            if (not member.isfile() or member.name in result or member.name.startswith("/")
                    or ".." in Path(member.name).parts):
                raise ValueError(f"Unexpected source entry {member.name}")
            result[member.name] = hashlib.file_digest(kit.extractfile(member), "sha256").hexdigest()
    if not {"tv/Home.qml", "os/poc/home.ks", "plasma-src/LICENSE"} <= result.keys():
        raise ValueError("Incomplete source kit")
    return result


def package_sources(raw, arch):
    native = {"x86_64": "x86_64", "arm64": "aarch64"}.get(arch)
    if not native:
        raise ValueError(f"Unsupported release architecture: {arch}")
    # A multilib or noarch package alone cannot identify the installed image.
    allowed = {native, "noarch"}
    if arch == "x86_64":
        allowed.add("i686")
    found_native = False
    rows = ["Package\tSource RPM\tLicense expression\tUpstream source"]
    for line in raw.splitlines():
        package, source, license_id = line.split("\t")
        if package.startswith("gpg-pubkey-") and source == "(none)":
            continue
        label, _, rpm_arch = package.rpartition(".")
        if not label or rpm_arch not in allowed:
            raise ValueError(f"Unexpected RPM architecture for {arch}: {package}")
        if rpm_arch == native:
            found_native = True
        if not source.endswith(".src.rpm"):
            raise ValueError(f"Missing source for {package}")
        name, version, release = source.removesuffix(".src.rpm").rsplit("-", 2)
        # Also catch subpackages and candidates built with older image recipes.
        if name == "openh264":
            raise ValueError(f"Bundled OpenH264 requires separate redistribution review: {package}")
        url = f"https://kojipkgs.fedoraproject.org/packages/{name}/{version}/{release}/src/{source}"
        rows.append(line + "\t" + url)
    if not found_native:
        raise ValueError(f"No native {native} packages in RPM inventory")
    return "\n".join(rows) + "\n"


def checksums(directory, names):
    lines = []
    for name in names:
        with (directory / name).open("rb") as stream:
            lines.append(f"{hashlib.file_digest(stream, 'sha256').hexdigest()}  {name}\n")
    return "".join(lines)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("tag")
    parser.add_argument("candidates", type=Path, help="Parent of installer-x86_64 and installer-arm64")
    parser.add_argument("output", type=Path, help="New folder outside the repository")
    args = parser.parse_args()
    names = filenames(args.tag)
    inputs = args.candidates
    out = args.output
    record = ROOT / args.tag
    if record.exists() or out.exists():
        raise ValueError("Use a new release version and staging directory")
    kit = "Home-sources.tar.gz"
    x86 = inputs / "installer-x86_64" / kit
    arm = inputs / "installer-arm64" / kit
    if kit_contents(x86) != kit_contents(arm):
        raise ValueError("Source kits differ between architectures")
    out.mkdir(parents=True)
    shutil.copyfile(x86, out / kit)
    support = [kit]
    for arch, target in zip(("x86_64", "arm64"), names):
        src = inputs / f"installer-{arch}"
        image = f"Crux-Garden-OS-{arch}.iso"
        expected = manifest(src / f"SHA256SUMS-{arch}", [image])
        verify(src / image, expected[image])
        shutil.copyfile(src / image, out / target)
        packages = f"packages-{arch}.tsv"
        (out / packages).write_text(package_sources((src / packages).read_text(), arch))
        support.append(packages)
    for name in ("GPL-3.0.txt", "LGPL-3.0.txt"):
        shutil.copyfile(inputs / name, out / name)
        support.append(name)
    record.mkdir()
    (out / "SHA256SUMS").write_text(checksums(out, names))
    shutil.copyfile(out / "SHA256SUMS", record / "SHA256SUMS")
    (record / "SUPPORT-SHA256SUMS").write_text(checksums(out, support))
    print(f"Review manifests and write {record}/notes.md before tagging")


if __name__ == "__main__":
    main()
