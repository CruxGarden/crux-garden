#!/usr/bin/env python3
"""Make an offline test update from alpha.1 without changing the input image."""
import gzip
import hashlib
import io
import json
from pathlib import Path
import shutil
import sys
import tarfile

BASE = "sha256:d51515c2cc5b216fe2d808eb29429e37ad7ad56ab0b492ddf7e2f6d9507039fa"
VERSION = "44.20261212.1-lab"
MARKER = "usr/share/crux-home-lab"


def digest(data):
    return "sha256:" + hashlib.sha256(data).hexdigest()


def encode(data):
    return json.dumps(data, sort_keys=True, separators=(",", ":")).encode()


def append_fixture(source, target):
    index = json.loads((source / "index.json").read_bytes())
    original, = index["manifests"]
    if original["digest"] != BASE:
        raise ValueError("Expected the x86-64 alpha.1 OCI image")
    target.mkdir()
    shutil.copyfile(source / "oci-layout", target / "oci-layout")
    blobs = target / "blobs" / "sha256"
    blobs.mkdir(parents=True)

    def read(ref):
        name = ref["digest"].split(":")[1]
        data = (source / "blobs" / "sha256" / name).read_bytes()
        if digest(data) != ref["digest"] or len(data) != ref["size"]:
            raise ValueError(f"Bad OCI blob {name}")
        return data

    def write(data, media):
        key = digest(data)
        (blobs / key.split(":")[1]).write_bytes(data)
        return {"mediaType": media, "digest": key, "size": len(data)}

    manifest = json.loads(read(original))
    config = json.loads(read(manifest["config"]))
    for layer in manifest["layers"]:
        write(read(layer), layer["mediaType"])
    content = (VERSION + "\n").encode()
    stream = io.BytesIO()
    with tarfile.open(fileobj=stream, mode="w") as layer:
        entry = tarfile.TarInfo(MARKER)
        entry.size = len(content)
        layer.addfile(entry, io.BytesIO(content))
    raw = stream.getvalue()
    manifest["layers"].append(write(gzip.compress(raw, mtime=0),
                                    "application/vnd.oci.image.layer.v1.tar+gzip"))
    config["rootfs"]["diff_ids"].append(digest(raw))
    config["history"].append({"created_by": "Crux Garden disposable update test"})
    for fields in (config["config"]["Labels"], manifest["annotations"]):
        fields["org.opencontainers.image.version"] = VERSION
    manifest["config"] = write(encode(config), manifest["config"]["mediaType"])
    updated = write(encode(manifest), original["mediaType"])
    index["manifests"] = [updated]
    (target / "index.json").write_bytes(encode(index))
    return updated["digest"]


if __name__ == "__main__":
    print(append_fixture(Path(sys.argv[1]), Path(sys.argv[2])))
