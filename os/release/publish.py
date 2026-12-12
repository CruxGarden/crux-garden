#!/usr/bin/env python3
"""Check the complete public downloads, then publish the reviewed immutable tag."""
import argparse
import hashlib
from pathlib import Path
import re
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parent
REPO = "CruxGarden/crux-garden"
VERSION = re.compile(r"os-v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)-(alpha|beta|rc)\.([1-9][0-9]*)")


def filenames(tag):
    if not VERSION.fullmatch(tag):
        raise ValueError("Expected os-vX.Y.Z-alpha.N, -beta.N or -rc.N")
    return [f"Crux-Garden-OS-{tag[4:]}-{arch}.iso" for arch in ("x86_64", "arm64")]


def manifest(path, names):
    lines = path.read_text().splitlines()
    entries = {}
    for line in lines:
        digest, name = line.split("  ")
        if name not in names or name in entries or not re.fullmatch("[0-9a-f]{64}", digest):
            raise ValueError(f"Invalid entry in {path}")
        entries[name] = digest
    if set(entries) != set(names):
        raise ValueError(f"Incomplete manifest in {path}")
    return entries


def files(tag):
    names = filenames(tag)
    folder = ROOT / tag
    images = manifest(folder / "SHA256SUMS", names)
    support = manifest(folder / "SUPPORT-SHA256SUMS", [
        "Home-sources.tar.gz", "packages-arm64.tsv", "packages-x86_64.tsv",
        "GPL-3.0.txt", "LGPL-3.0.txt",
    ])
    return images | support | {"SHA256SUMS": hashlib.sha256((folder / "SHA256SUMS").read_bytes()).hexdigest()}


def verify(path, expected):
    with path.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != expected:
            raise ValueError(f"SHA-256 mismatch for {path.name}")
    print(f"Verified {path.name} ({path.stat().st_size:,} bytes)", flush=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("tag")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--stage", metavar="DIRECTORY", type=Path)
    mode.add_argument("--publish", action="store_true")
    args = parser.parse_args()
    tag = args.tag
    expected = files(tag)
    if args.stage:
        for name, digest in expected.items():
            verify(args.stage / name, digest)
        bucket = subprocess.check_output([
            "aws", "cloudformation", "describe-stacks", "--region", "us-east-1",
            "--stack-name", "crux-garden-iso", "--output", "text", "--query",
            "Stacks[0].Outputs[?OutputKey=='Bucket'].OutputValue | [0]",
        ], text=True).strip()
        if not re.fullmatch("crux-garden-iso-images-[a-z0-9]+", bucket):
            raise ValueError("Unexpected release bucket")
        for name in expected:
            subprocess.run(["aws", "s3", "cp", str(args.stage / name), f"s3://{bucket}/{tag}/{name}",
                            "--no-overwrite", "--checksum-algorithm", "SHA256",
                            "--cache-control", "public,max-age=31536000,immutable",
                            "--content-disposition", f"attachment; filename={name}"], check=True)
        return

    base = f"https://iso.crux.garden/{tag}"
    with tempfile.TemporaryDirectory() as tmp:
        directory = Path(tmp)
        for name, digest in expected.items():
            dest = directory / name
            subprocess.run(["curl", "--fail", "--silent", "--show-error", "--retry", "3",
                            "--proto", "=https", "--output", str(dest), f"{base}/{name}"], check=True)
            verify(dest, digest)
            if name.endswith(".iso"):
                dest.unlink()
        iso_x, iso_a = filenames(tag)
        notes = (ROOT / tag / "notes.md").read_text().format(
            base=base, x86=iso_x, arm=iso_a, tag=tag,
            sha_x86=expected[iso_x], sha_arm=expected[iso_a])
        print(notes)
        if args.publish:
            head = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
            commit = subprocess.check_output(["git", "rev-parse", tag + "^{commit}"], text=True).strip()
            if commit != head:
                raise ValueError("Check out the release tag before publishing")
            subprocess.run(["gh", "release", "create", tag, "--repo", REPO,
                            "--verify-tag", "--prerelease", "--latest=false",
                            "--title", f"Crux Garden OS {tag[4:]} · Home preview",
                            "--notes-file", "-", *(str(p) for p in sorted(directory.iterdir())),
                            str(ROOT / tag / "SUPPORT-SHA256SUMS")],
                           input=notes, text=True, check=True)


if __name__ == "__main__":
    main()
