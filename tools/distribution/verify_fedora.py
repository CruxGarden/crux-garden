"""Fetch and verify published Fedora previews into a fresh directory. No installation."""
import argparse
import json
from pathlib import Path
import re
import subprocess
import tempfile

from fedora import REPO, digest

TAG = re.compile(r"fedora-preview-([1-9][0-9]*)")
RPM = re.compile(r"crux-garden-(home|installer)-preview-(0\.1\.[1-9][0-9]*)-(aarch64|x86_64)\.rpm")
SUPPORT = {"SOURCE", "SHA256SUMS", "home-scene-sources.tar.gz", "installer-scene-sources.tar.gz"}


def latest(tags):
    versions = [int(m[1]) for tag in tags if (m := TAG.fullmatch(tag))]
    if not versions:
        raise ValueError("No Fedora preview found")
    return f"fedora-preview-{max(versions)}"


def assets(release, tag):
    if not TAG.fullmatch(tag) or release["tag_name"] != tag or release["draft"] or not release["prerelease"]:
        raise ValueError("Expected a published Fedora preview")
    sizes, packages = {}, {}
    for asset in release["assets"]:
        name, size = asset["name"], asset["size"]
        if (asset["state"] != "uploaded" or type(size) != int or not 0 < size <= 128 * 1024**2
                or name in sizes):
            raise ValueError("Unexpected or duplicate release asset")
        sizes[name] = size
        if name not in SUPPORT:
            match = RPM.fullmatch(name)
            if not match:
                raise ValueError("Unexpected release asset name")
            product, version, arch = match.groups()
            if (product, arch) in packages:
                raise ValueError("Multiple versions for one architecture")
            packages[product, arch] = version
    for product in ("home", "installer"):
        if ((product, "x86_64") not in packages
                or packages[product, "x86_64"] != packages.get((product, "aarch64"))):
            raise ValueError("Missing or mixed architecture pair")
    if not SUPPORT <= sizes.keys():
        raise ValueError("Incomplete release metadata")
    return sizes


def check_files(folder, sizes, revision):
    if (folder / "SOURCE").read_bytes() != (revision + "\n").encode():
        raise ValueError("Source revision differs from the tag")
    expected = "".join(f"{digest(folder / name)}  {name}\n"
                       for name in sorted(sizes) if name != "SHA256SUMS")
    if (folder / "SHA256SUMS").read_bytes() != expected.encode():
        raise ValueError("Published checksums differ from downloaded files")


def verify(tag, expected, destination):
    if not TAG.fullmatch(tag):
        raise ValueError("Expected fedora-preview-N")
    release = json.loads(subprocess.check_output(["gh", "api", f"repos/{REPO}/releases/tags/{tag}"]))
    sizes = assets(release, tag)
    revision = subprocess.check_output(["gh", "api", f"repos/{REPO}/commits/{tag}", "--jq", ".sha"],
                                       text=True).strip()
    if not re.fullmatch("[0-9a-f]{40}", revision) or (expected and expected != revision):
        raise ValueError("Unexpected tag commit")
    if destination.exists() or destination.is_symlink():
        raise ValueError("Choose a new output directory")
    with tempfile.TemporaryDirectory(dir=destination.parent) as temp:
        stage = Path(temp) / "verified"
        stage.mkdir()
        for name, size in sorted(sizes.items()):
            file = stage / name
            subprocess.run(["curl", "-qfsSL", "--proto", "=https", "--retry", "3", "--max-time", "90",
                            "--max-filesize", str(size), "-o", file,
                            f"https://github.com/{REPO}/releases/download/{tag}/{name}"], check=True)
            if file.stat().st_size != size:
                raise ValueError(f"Wrong size for {name}")
            subprocess.run(["gh", "attestation", "verify", file, "--repo", REPO,
                            "--source-ref", "refs/heads/main", "--source-digest", revision,
                            "--signer-workflow", f"{REPO}/.github/workflows/fedora-preview.yml",
                            "--deny-self-hosted-runners"], check=True)
        check_files(stage, sizes, revision)
        stage.rename(destination)
    print(f"Verified {tag} at {revision} including four RPMs, two scene archives and both metadata files.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path)
    parser.add_argument("--tag")
    parser.add_argument("--expect-commit")
    args = parser.parse_args()
    tag = args.tag or latest(subprocess.check_output([
        "gh", "api", "--paginate", f"repos/{REPO}/releases?per_page=100",
        "--jq", ".[] | select(.draft == false and .prerelease) | .tag_name"], text=True).splitlines())
    verify(tag, args.expect_commit, args.destination)
