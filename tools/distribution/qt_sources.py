"""Retain exact Fedora Qt source packages for the signed alpha.23 OS payload."""
import argparse
import csv
import hashlib
from pathlib import Path
import subprocess
import tempfile

HERE = Path(__file__).resolve().parent
CDN = "https://iso.crux.garden/os-v0.2.0-alpha.23"
PINS = HERE / "qt-alpha23.sha256"


def sha(file):
    with file.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def get(folder, url):
    file = folder / url.rsplit("/", 1)[1]
    subprocess.run(["curl", "-qfsSL", "--proto", "=https", "--max-time", "180", "--retry", "2",
                    "--max-filesize", str(128 * 1024**2), "-o", file, url], check=True)
    return file


def collect(destination):
    if destination.exists():
        raise ValueError("Choose an empty destination path")
    with tempfile.TemporaryDirectory(dir=destination.parent) as temp:
        root = Path(temp) / "source"
        root.mkdir()
        manifest = get(root, CDN + "/SHA256SUMS")
        sig = get(root, CDN + "/SHA256SUMS.sig")
        subprocess.run(["openssl", "dgst", "-sha256", "-verify", HERE.parents[1] / "os/poc/preview.pem",
                        "-signature", sig, manifest], check=True)
        checks = {name: value for value, name in
                  (line.split() for line in manifest.read_text().splitlines())}
        sources = {}
        for name in ("Home-sources.tar.gz", "GPL-3.0.txt", "LGPL-3.0.txt",
                     "packages-arm64.tsv", "packages-x86_64.tsv"):
            file = get(root, CDN + "/" + name)
            if sha(file) != checks[name]:
                raise ValueError("Mismatch in " + name)
            if name.endswith(".tsv"):
                with file.open() as rows:
                    for row in csv.DictReader(rows, delimiter="\t"):
                        if row["Package"].startswith("qt6-"):
                            key, url = row["Source RPM"], row["Upstream source"]
                            if sources.setdefault(key, url) != url:
                                raise ValueError("Conflicting source URLs")
        pins = {name: value for value, name in (line.split() for line in PINS.read_text().splitlines())}
        if sources.keys() != pins.keys():
            raise ValueError("Review the source set")
        for name, url in sorted(sources.items()):
            if not url.startswith("https://kojipkgs.fedoraproject.org/packages/") or not url.endswith("/" + name):
                raise ValueError("Unexpected source location")
            if sha(get(root, url)) != pins[name]:
                raise ValueError("Changed source RPM " + name)
        (root / PINS.name).write_bytes(PINS.read_bytes())
        root.rename(destination)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path)
    collect(parser.parse_args().destination)
