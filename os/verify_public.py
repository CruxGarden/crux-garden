#!/usr/bin/env python3
"""Read-only check of the public 0.2 OS preview, without release credentials."""
import argparse
import base64
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE / "poc/update"))
import crux_update as updater
from release.publish import REPO, manifest

KEY = HERE / "poc/preview.pem"
GITHUB = f"https://github.com/{REPO}"
API = f"https://api.github.com/repos/{REPO}"
ARCHES = ("x86_64", "arm64")
SUPPORT = {"GPL-3.0.txt", "LGPL-3.0.txt", "Home-sources.tar.gz", "preview.pem",
           "packages-arm64.tsv", "packages-x86_64.tsv"}


def fetch(url, *, sample=False):
    # Use public URLs even in authenticated CI. Never fall back to a release token.
    args = ["curl", "-q", "-fsSL", "--proto", "=https", "--max-time", "30",
            "--max-filesize", "64" if sample else str(updater.LIMIT), "-w", "%{http_code}"]
    if sample:
        args.extend(["--range", "0-63"])
    result = subprocess.check_output([*args, url])
    body, status = result[:-3], result[-3:]
    if sample:
        updater.require(status == b"206" and len(body) == 64, f"Range unavailable: {url}")
    else:
        updater.require(status == b"200" and body, f"Unavailable: {url}")
    return body


def check(expected=None, run=None):
    feed = fetch(f"{updater.URL}/os-vpreview/channel.json")
    for arch in ARCHES:
        updater.verify(feed, KEY, arch)
    signed = json.loads(base64.b64decode(json.loads(feed)["data"], validate=True))
    tag, commit = signed["tag"], signed["commit"]
    updater.require(re.fullmatch("[0-9a-f]{40}", commit), "Invalid signed commit")
    if expected is not None:
        updater.require(commit == expected, f"Live {tag} is {commit}, expected {expected}")

    if run is not None:
        updater.require(signed["sequence"] == run, f"Live {tag} differs from run {run}")
    ref = json.loads(fetch(f"{API}/git/ref/tags/{tag}"))["object"]
    updater.require(ref["type"] == "commit" and ref["sha"] == commit, "Git tag differs from feed")
    release = json.loads(fetch(f"{API}/releases/tags/{tag}"))
    updater.require(release["tag_name"] == tag and not release["draft"], "Missing public release")
    assets = {asset["name"] for asset in release["assets"] if asset["state"] == "uploaded"}
    updater.require(SUPPORT | {"SHA256SUMS", "SHA256SUMS.sig", "channel.json"} <= assets,
                    "Missing GitHub release assets")

    images = [f"Crux-Garden-OS-{tag[4:]}-{arch}.{ext}"
              for arch in ARCHES for ext in ("iso", "raw.zst")]
    cdn = f"{updater.URL}/{tag}"
    github = f"{GITHUB}/releases/download/{tag}"
    with tempfile.TemporaryDirectory() as folder:
        sums = Path(folder) / "SHA256SUMS"
        sig = Path(folder) / "SHA256SUMS.sig"
        for output in (sums, sig):
            body = fetch(f"{cdn}/{output.name}")
            updater.require(body == fetch(f"{github}/{output.name}"),
                            f"GitHub and CDN disagree on {output.name}")
            output.write_bytes(body)
        subprocess.run(["openssl", "dgst", "-sha256", "-verify", KEY, "-signature", sig, sums],
                       check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
        manifest(sums, SUPPORT | set(images))
    updater.require(fetch(f"{github}/channel.json") == feed, "Release and updater feeds differ")
    for image in images:
        url = f"{cdn}/{image}"
        updater.require(f"]({url})" in release["body"], f"Missing release link: {image}")
        fetch(url, sample=True)
    return tag, commit


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--expect-commit", help="Require the full SHA of the main build")
    parser.add_argument("--expect-run", type=int, help="OS workflow run number (not run ID)")
    args = parser.parse_args()
    try:
        tag, commit = check(args.expect_commit, args.expect_run)
    except (OSError, KeyError, TypeError, ValueError, subprocess.CalledProcessError) as error:
        sys.exit(f"Public preview check failed: {error}")
    print(f"Live OS preview: {tag} at {commit}")
    print(f"{GITHUB}/releases/tag/{tag}")
    print("Signed feed, tag and signed checksums agree. Four image links passed range checks.")
    print("This checks availability only. Verify each full image before use.")
