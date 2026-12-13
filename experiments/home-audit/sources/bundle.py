"""Build the Qt notice file and collect pinned upstream sources before signing."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys

import compare
import notices

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import qt_inventory

BASE = "https://download.qt.io/archive/qt/6.9/6.9.3/submodules/"
MODULES = {"qtbase", "qtdeclarative", "qtsvg"}
NOTICE = "Qt-Third-Party-Notices.txt"


def pins(product, platform):
    required = MODULES | ({"qtmultimedia"} if product == "Home" else set())
    extension = ".zip" if platform == "windows" else ".tar.xz"
    files = {}
    for line in (HERE / "SHA256SUMS").read_text().splitlines():
        digest, name = line.split()
        module = name.split("-")[0]
        if module in required and name.endswith(extension):
            if module in files or name != f"{module}-everywhere-src-6.9.3{extension}":
                raise ValueError(f"Unexpected Qt source pin {name}")
            files[module] = (name, digest)
    if files.keys() != required:
        raise ValueError("Incomplete Qt source pins")
    return files


def sha256(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def collect(files, dest, cache):
    dest.mkdir(parents=True)
    for name, digest in files.values():
        output = dest / name
        if cache:
            shutil.copyfile(Path(cache) / name, output)
        else:
            # No credentials or per-user curl configuration. Verify before parsing.
            subprocess.run(["curl", "-qfsSL", "--proto", "=https", "--retry", "3",
                            "--max-time", "240", "--max-filesize", "134217728",
                            "-o", output, BASE + name], check=True)
        if sha256(output) != digest:
            raise ValueError(f"Qt source checksum mismatch for {name}")


def inventory(paths, sbom):
    rows = []
    for path, status, doc, entry, component, version, _ in qt_inventory.cross_reference(
            paths, qt_inventory.index_sdk(sbom)):
        if status == "ambiguous" or (status == "name match" and version != "6.9.3"):
            raise ValueError(f"Unrecognized Qt component {path}")
        rows.append({"installed": path, "status": status, "SDK document": doc,
                     "SDK file": entry, "component": component, "version": version})
    return rows


def render(product, platform, files, packet):
    if packet["issues"]:
        raise ValueError(f'Unresolved Qt notices: {packet["issues"]}')
    yield f"Crux Garden {product} · Qt 6.9.3 · {platform}"
    yield "Third-party notices"
    yield "\nQt uses third-party components. This list also covers build dependencies."
    yield "See the adjacent Qt, application and font license files."
    yield "\nUpstream source archives and SHA-256 checksums"
    for name, digest in sorted(files.values()):
        yield f"{BASE}{name}\n{digest}"
    for key, item in sorted(packet["notices"].items()):
        info = item["metadata"]
        yield f"\n{info['Name']} ({key})"
        for field in ("Version", "Homepage", "Copyright", "License", "LicenseId", "Comment"):
            value = info.get(field)
            if value:
                yield "\n".join(value) if isinstance(value, list) else str(value)
        yield "See " + ", ".join(item["texts"])
    for name, text in sorted(packet["texts"].items()):
        yield f"\n=== {name} ===\n{text}"


def prepare(product, platform, tree, sbom, dest):
    files = pins(product, platform)
    paths = sorted(p.relative_to(tree).as_posix() for p in tree.rglob("*")
                   if not p.is_symlink() and p.is_file())
    rows = inventory(paths, sbom)
    deployed = {r["SDK document"] for r in rows if r["status"] == "name match"}
    if deployed != {f"{module}-6.9.3.spdx.json" for module in files}:
        raise ValueError(f"Check the deployed Qt modules: {sorted(deployed)}")
    licenses = tree / ("Contents/Resources/licenses" if platform == "macos" else "licenses")
    for name in ("NOTICE.txt", "LGPL-3.0.txt", "GPL-3.0.txt"):
        if not (licenses / name).stat().st_size:
            raise ValueError(f"Missing bundled notice {name}")
    collect(files, dest, os.environ.get("CRUX_QT_ARCHIVES"))
    docs, reports = {}, {}
    for module, (name, digest) in files.items():
        sdk = sbom / f"{module}-6.9.3.spdx.json"
        docs[module] = json.loads(sdk.read_bytes())
        report = compare.compare(dest / name, digest, sbom / f"{module}-6.9.3.source.spdx", True)
        report["sdk_revision"] = compare.sdk_revision(sdk, module)
        report["review_required"] = compare.needs_review(report)
        reports[module] = report
    packet = notices.review(rows, docs, reports)
    body = "\n".join(render(product, platform, files, packet)) + "\n"
    (dest / NOTICE).write_bytes(body.encode("utf-8"))
    shutil.copyfile(dest / NOTICE, licenses / NOTICE)
    audit = dict(product=product, platform=platform, notice_sha256=sha256(dest / NOTICE),
                 sources={name: digest for name, digest in files.values()},
                 inventory=rows, system=packet["system"], unmatched=packet["unmatched"],
                 source_review=packet["source_review"], attributions=sorted(packet["notices"]),
                 texts=sorted(packet["texts"]))
    (dest / "audit.json").write_text(json.dumps(audit, sort_keys=True, indent=2), encoding="utf-8")
    print(f'{product} {platform}: {len(packet["notices"])} notices, {len(packet["texts"])} texts')
    print("Source review remains open:", packet["source_review"])
    print("Non-Qt files for separate review:", packet["unmatched"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("product", choices=["Home", "Installer"])
    parser.add_argument("platform", choices=["macos", "windows"])
    parser.add_argument("tree", type=Path)
    parser.add_argument("sbom", type=Path)
    parser.add_argument("dest", type=Path)
    args = parser.parse_args()
    prepare(args.product, args.platform, args.tree, args.sbom, args.dest)
