#!/usr/bin/env python3
"""Publish one complete signed preview. Advance the channel last."""
import argparse
import base64
import concurrent.futures
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

from prepare import checksums, kit_contents, package_sources
from publish import ROOT, REPO, manifest, verify

sys.path.insert(0, str(ROOT.parent / "poc/update"))
import crux_update as client

CONFIG = json.loads((ROOT / "preview.json").read_text())
KEY = ROOT.parent / "poc/preview.pem"
ARCHES = ("x86_64", "arm64")


def encoded(data):
    return base64.b64encode(data).decode()


def sign(data):
    digest = hashlib.sha256(data).digest()
    signature = subprocess.check_output([
        "aws", "kms", "sign", "--key-id", CONFIG["key"], "--message-type", "DIGEST",
        "--message", encoded(digest), "--cli-binary-format", "base64",
        "--signing-algorithm", "RSASSA_PKCS1_V1_5_SHA_256", "--query", "Signature",
        "--output", "text"])
    result = base64.b64decode(signature.strip(), validate=True)
    with tempfile.NamedTemporaryFile() as tmp:
        tmp.write(result)
        tmp.flush()
        subprocess.run(["openssl", "dgst", "-sha256", "-verify", KEY, "-signature", tmp.name],
                       check=True, input=data)
    return result


def multipart(options, path, cache, part_size=128 * 1024**2):
    """Stage large disk images without ever replacing a published object."""
    def s3(action, *args):
        return subprocess.check_output(["aws", "s3api", action, *options, *args,
                                        "--output", "json"])

    upload = json.loads(s3("create-multipart-upload", "--cache-control", cache,
                           "--checksum-algorithm", "SHA256"))["UploadId"]
    args = ["--upload-id", upload]
    parts = []
    completed = False
    try:
        with tempfile.TemporaryDirectory() as scratch, path.open("rb") as src:
            part = Path(scratch) / "part"
            while chunk := src.read(part_size):
                n = len(parts) + 1
                part.write_bytes(chunk)
                checksum = encoded(hashlib.sha256(chunk).digest())
                result = json.loads(s3("upload-part", *args, "--part-number", str(n),
                                       "--body", part, "--checksum-sha256", checksum))
                client.require(result["ChecksumSHA256"] == checksum, "Part checksum mismatch")
                parts.append({"PartNumber": n, "ETag": result["ETag"], "ChecksumSHA256": checksum})
            try:
                s3("complete-multipart-upload", *args, "--if-none-match", "*",
                   "--multipart-upload", json.dumps({"Parts": parts}))
                completed = True
            except subprocess.CalledProcessError as exc:
                # A retry may find the exact immutable object. Never rely on
                # multipart ETags or a composite checksum as a file digest.
                destination = Path(scratch) / "existing"
                try:
                    s3("get-object", destination)
                except subprocess.CalledProcessError:
                    raise exc
                with path.open("rb") as stream:
                    verify(destination, hashlib.file_digest(stream, "sha256").hexdigest())
    finally:
        # Abort our own unfinished upload only. Completed IDs are already gone.
        if not completed:
            subprocess.run(["aws", "s3api", "abort-multipart-upload", *options, *args], check=False)


def put(key, path, condition=("--if-none-match", "*"), mutable=False):
    options = ["--bucket", CONFIG["bucket"], "--key", key]
    cache = "no-cache,max-age=0" if mutable else "public,max-age=31536000,immutable"
    if path.stat().st_size > 5_000_000_000:
        client.require(not mutable and tuple(condition) == ("--if-none-match", "*")
                       and key.endswith((".iso", ".raw.zst")), "Expected immutable disk image")
        return multipart(options, path, cache)
    with path.open("rb") as stream:
        checksum = encoded(hashlib.file_digest(stream, "sha256").digest())
    response = subprocess.run(["aws", "s3api", "put-object", *options, "--body", path,
                               "--checksum-sha256", checksum, "--cache-control", cache,
                               *condition], capture_output=True)
    if response.returncode:
        if b"PreconditionFailed" not in response.stderr or mutable:
            raise RuntimeError(response.stderr.decode())
        current = subprocess.check_output(["aws", "s3api", "head-object", *options,
                                           "--checksum-mode", "ENABLED", "--query",
                                           "ChecksumSHA256", "--output", "text"])
        client.require(current.decode().strip() == checksum, f"Immutable path conflict: {key}")


def inspect_image(oci, arch):
    ref, = json.loads((oci / "index.json").read_text())["manifests"]
    blobs = {}

    def blob(item):
        digest = client.descriptor(item)
        path = oci / "blobs/sha256" / digest
        client.require(client.matches(path, item), f"Invalid OCI blob {digest}")
        blobs[digest] = path
        return path

    for layer in client.image_layers(ref, arch, blob):
        blob(layer)
    return ref, blobs


def advance(channel, sequence):
    # Compare-and-swap prevents concurrent runs from lowering the published version.
    key = "os-vpreview/channel.json"
    with tempfile.TemporaryDirectory() as directory:
        previous = Path(directory) / "previous"
        read = subprocess.run(["aws", "s3api", "get-object", "--bucket", CONFIG["bucket"],
                               "--key", key, previous], capture_output=True)
        if read.returncode == 0:
            old, _ = client.verify(previous.read_bytes(), KEY, "x86_64")
            if old == sequence and previous.read_bytes() == channel.read_bytes():
                return
            client.require(old < sequence, "Refusing a stale promotion")
            condition = ("--if-match", json.loads(read.stdout)["ETag"])
        else:
            # S3 also returns 403 for missing keys when ListBucket is withheld.
            # If it already exists, the conditional write will fail closed.
            condition = ("--if-none-match", "*")
        put(key, channel, condition, mutable=True)


def missing_clients(kit):
    import tarfile
    with tarfile.open(kit, "r:gz") as archive:
        dropbox, onedrive = archive.extractfile("os/migrate-clients.txt").read().splitlines()
    return [label for label, value in (("Dropbox", dropbox), ("OneDrive", onedrive)) if not value]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("inputs", type=Path)
    args = parser.parse_args()
    client.require(os.environ["GITHUB_REPOSITORY"] == REPO and
                   os.environ["GITHUB_REF"] == "refs/heads/main", "Only main can publish")
    commit = os.environ["GITHUB_SHA"]
    seq = int(os.environ["GITHUB_RUN_NUMBER"])
    tag = f"os-v0.2.0-alpha.{seq}"
    client.require(subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip() == commit,
                   "Checkout mismatch")
    base = f"{client.URL}/{tag}"
    inputs = args.inputs.resolve()
    out = inputs / "release"
    out.mkdir()
    kit = "Home-sources.tar.gz"
    shutil.copyfile(inputs / "installer-x86_64" / kit, out / kit)
    tree = kit_contents(out / kit)
    client.require(tree.get("os/poc/preview.pem") == hashlib.sha256(KEY.read_bytes()).hexdigest()
                   and tree.get("os/poc/sequence") == hashlib.sha256(f"{seq}\n".encode()).hexdigest(),
                   "Missing release key or sequence")
    images, pool, large = {}, {}, []
    for arch in ARCHES:
        directory = inputs / f"installer-{arch}"
        client.require(kit_contents(directory / kit) == tree, "Different source kits")
        if (directory / "result").is_dir():
            directory = directory / "result"
        for ext, prefix in (("iso", ""), ("raw.zst", "DISK-")):
            original = f"Crux-Garden-OS-{arch}.{ext}"
            source = directory
            if arch == "arm64" and ext == "raw.zst":
                source = inputs / "disk-arm64"
                if (source / "result").is_dir():
                    source = source / "result"
            expected = manifest(source / f"{prefix}SHA256SUMS-{arch}", [original])
            verify(source / original, expected[original])
            name = f"Crux-Garden-OS-{tag[4:]}-{arch}.{ext}"
            (source / original).rename(out / name)
            large.append(name)
            if ext == "iso":
                subprocess.run(["bsdtar", "-xf", out / name, "-C", directory, "crux.oci"], check=True)
                ref, blobs = inspect_image(directory / "crux.oci", arch)
                images[arch] = ref
                pool.update(blobs)
        packages = f"packages-{arch}.tsv"
        (out / packages).write_text(package_sources((directory / packages).read_text(), arch))
    licenses = ["GPL-3.0.txt", "LGPL-3.0.txt"]
    for name in licenses:
        subprocess.run(["curl", "-fsS", "--retry", "3", "-o", out / name,
                        f"{client.URL}/os-v0.1.0-alpha.1/{name}"], check=True)
        entry = next(line.split()[0] for line in (ROOT / "os-v0.1.0-alpha.1/SUPPORT-SHA256SUMS")
                     .read_text().splitlines() if line.endswith("  " + name))
        verify(out / name, entry)
    shutil.copyfile(KEY, out / KEY.name)
    sums = out / "SHA256SUMS"
    sums.write_text(checksums(out, sorted(p.name for p in out.iterdir())))
    (out / "SHA256SUMS.sig").write_bytes(sign(sums.read_bytes()))
    raw = json.dumps({"channel": "crux-os-preview-v1", "sequence": seq, "tag": tag,
                      "commit": commit, "images": images,
                      "issued": int(subprocess.check_output(["git", "show", "-s", "--format=%ct"]))},
                     sort_keys=True).encode()
    channel = out / "channel.json"
    channel.write_text(json.dumps({"data": encoded(raw), "signature": encoded(sign(raw))}))
    for arch in ARCHES:
        client.verify(channel.read_bytes(), KEY, arch)
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as workers:
        list(workers.map(lambda item: put("os-vpool/sha256/" + item[0], item[1]), pool.items()))
    for path in sorted(out.iterdir()):
        put(f"{tag}/{path.name}", path)
        with tempfile.NamedTemporaryFile(dir=inputs) as test:
            subprocess.run(["curl", "-fsS", "--retry", "3", "--output", test.name,
                            f"{base}/{path.name}"], check=True)
            verify(Path(test.name), checksums(out, [path.name]).split()[0])
    guide = f"https://github.com/{REPO}/blob/{commit}/docs/projects/os/preview.md"
    notes = [f"[Verify the signature and follow the installation guide]({guide}).",
             "Living Plasma Garden preview. Gyro lights the flowers as the weather and daylight change.",
             "Leave Home idle for 90 seconds to watch Gyro explore. Press a key to return. Press M for sound.", "",
             "Includes Atlas, local Home services, Gyro and direct TV visits. Use test data and keep a separate backup.",
             "For fresh installs use a blank drive. Physical devices and Secure Boot remain unqualified.",
             "Use ARM64 only on compatible UEFI systems with suitable firmware. Test in a VM first.", ""]
    missing = missing_clients(out / kit)
    if missing:
        notes.extend(["Cloud sign-in unavailable in this preview for " + " and ".join(missing) + ".", ""])
    notes.extend(f"- [{name}]({base}/{name})" for name in large)
    notes.extend(["", "Signed preview updates stage automatically and apply on reboot.",
                  "Keep backups. OS rollback preserves current data."])
    subprocess.run(["gh", "release", "create", tag, "--repo", REPO, "--target", commit,
                    "--prerelease", "--latest=false", "--title", f"Crux Garden OS {tag[4:]}",
                    "--notes-file", "-", *(p for p in sorted(out.iterdir()) if p.name not in large)],
                   input="\n".join(notes), text=True, check=True)
    advance(channel, seq)


if __name__ == "__main__":
    main()
