"""Advance the public unsigned download index from explicitly approved, verified uploads.

Use after the platform checks, offline OS boots, upload and public byte comparison.
Never use a CI artifact list or an S3 listing as a list of approved releases.
"""
import argparse
import hashlib
import json
from pathlib import Path
import re
from urllib.request import urlopen

BUCKET = "crux-garden-iso-images-ws31emiccfso"
KEY = "testing/latest.json"
BASE = "https://iso.crux.garden/testing/"
GROUPS = ("home", "installer", "x86_64", "arm64")


def required(group, version):
    if group == "home":
        return {f"Crux-Garden-Home-0.1.{version}-{tail}" for tail in (
            "macOS-arm64.dmg", "macOS-x86_64.dmg", "Windows-x64.exe",
            "Fedora44-x86_64.rpm", "Fedora44-aarch64.rpm")}
    if group == "installer":
        return {"Crux-Garden-Installer.dmg", "Crux-Garden-Installer-Setup-x64.exe",
                *(f"crux-garden-installer-preview-0.1.{version}-{arch}.rpm"
                  for arch in ("x86_64", "aarch64"))}
    return {f"Crux-Garden-OS-{group}.iso"}


def positive(number):
    return type(number) is int and 0 < number < 2**53


def validate(value):
    if not isinstance(value, dict) or value.get("schema") != 1 or set(value) - {"schema", *GROUPS}:
        raise ValueError("Unsupported index")
    for group in GROUPS:
        if group not in value:
            continue
        slot = value[group]
        if group in ("home", "installer"):
            if not positive(slot):
                raise ValueError("Invalid package version")
        elif (not isinstance(slot, dict) or set(slot) != {"run", "bytes"}
              or not positive(slot["run"]) or not positive(slot["bytes"])):
            raise ValueError("Invalid OS slot")


def public_text(url):
    with urlopen(url, timeout=30) as response:
        if response.url != url:
            raise ValueError("Unexpected redirect")
        return response.read(1024 * 1024).decode("utf8")


def promote(index, group, number, receipt, read=public_text):
    """The receipt is the local list of CDN files verified against the tested bytes."""
    validate(index)
    if group not in GROUPS or not positive(number):
        raise ValueError("Unknown build")
    old = index.get(group, 0)
    if number < (old["run"] if isinstance(old, dict) else old):
        raise ValueError("Refusing a downgrade")
    is_os = group in ("x86_64", "arm64")
    base = BASE + (f"os/{number}/{group}/" if is_os else f"{group}/0.1.{number}/")
    files = {}
    for entry in receipt:
        url = entry["url"]
        name = url.removeprefix(base)
        if (not url.startswith(base) or not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9._-]*", name)
                or name in files or not positive(entry["bytes"])
                or not re.fullmatch("[a-f0-9]{64}", entry["sha256"])):
            raise ValueError("Untrusted or duplicate file")
        files[name] = entry
    needed = required(group, number)
    if not needed.union({"TESTING.txt", "SHA256SUMS"}).issubset(files):
        raise ValueError("Incomplete upload")
    texts = {}
    for name in ("TESTING.txt", "SHA256SUMS"):
        texts[name] = read(base + name)
        if hashlib.sha256(texts[name].encode()).hexdigest() != files[name]["sha256"]:
            raise ValueError("Published evidence mismatch")
    if "unsigned" not in texts["TESTING.txt"].lower():
        raise ValueError("Missing test disclosure")
    checks = texts["SHA256SUMS"].splitlines()
    if (len(checks) != len(files) - 2 or
            any(f"{row['sha256']}  {name}" not in checks for name, row in files.items()
                if name not in texts)):
        raise ValueError("Checksum list mismatch")
    slot = {"run": number, "bytes": files[next(iter(needed))]["bytes"]} if is_os else number
    if isinstance(old, dict) and old["run"] == number and old != slot:
        raise ValueError("Immutable size changed")
    return {**index, group: slot}


def from_staged(path, group, number):
    """Compare every CDN byte with the local approved set before promotion."""
    import subprocess
    base = BASE + (f"os/{number}/{group}/" if group in ("x86_64", "arm64")
                   else f"{group}/0.1.{number}/")
    for local in sorted(path.iterdir()):
        if (not local.is_file() or local.is_symlink()
                or not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9._-]*", local.name)):
            raise ValueError("Unexpected file")
        with local.open("rb") as stream:
            digest = hashlib.file_digest(stream, "sha256").hexdigest()
        url = base + local.name
        with subprocess.Popen(["curl", "-qfsS", "--proto", "=https", "--connect-timeout",
                               "15", "--speed-limit", "1024", "--speed-time", "90", url],
                              stdout=subprocess.PIPE) as process:
            actual = hashlib.file_digest(process.stdout, "sha256").hexdigest()
        if process.returncode or actual != digest:
            raise ValueError(f"Public download did not match {local.name}")
        yield {"url": url, "bytes": local.stat().st_size, "sha256": digest}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("group", choices=GROUPS)
    parser.add_argument("number", type=int, help="OS run ID or final component of 0.1.N")
    parser.add_argument("evidence", type=Path, help="Staged directory or local CDN verification receipt")
    parser.add_argument("--publish-approved", action="store_true")
    args = parser.parse_args()
    import boto3
    client = boto3.client("s3", region_name="us-east-1")
    try:
        result = client.get_object(Bucket=BUCKET, Key=KEY)
        current = json.load(result["Body"])
        condition = {"IfMatch": result["ETag"]}
    except client.exceptions.NoSuchKey:
        current = {"schema": 1}
        condition = {"IfNoneMatch": "*"}
    evidence = (from_staged(args.evidence, args.group, args.number) if args.evidence.is_dir()
                else json.loads(args.evidence.read_text()))
    updated = promote(current, args.group, args.number, evidence)
    body = json.dumps(updated, sort_keys=True) + "\n"
    print(body.strip())
    if args.publish_approved and updated != current:
        client.put_object(Bucket=BUCKET, Key=KEY, Body=body.encode(),
                          CacheControl="no-cache,max-age=0,must-revalidate",
                          ContentType="application/json", **condition)


if __name__ == "__main__":
    main()
