"""Build the Qt notice file and collect pinned upstream sources before signing."""
import argparse
import csv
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


def check_terms(product, platform, packet):
    column = ("Mac " if platform == "macos" else "Windows ") + product
    with (HERE / "reviewed.tsv").open(encoding="utf-8", newline="") as stream:
        reviewed = {r["Component"]: r["License expression"] for r in csv.DictReader(stream, delimiter="\t")
                    if r[column] == "yes"}
    current = {key: item["metadata"]["LicenseId"] for key, item in packet["notices"].items()}
    if current != reviewed:
        changed = sorted(k for k in current.keys() | reviewed.keys() if current.get(k) != reviewed.get(k))
        raise ValueError(f"Review third-party terms for {column}: {changed}")

    if platform == "windows":
        allowed = {"bin/" + name + ".dll" for name in (
            "msvcp140", "msvcp140_1", "msvcp140_2", "vcruntime140", "vcruntime140_1")}
        allowed |= ({"bin/crux-home.exe", "plasma/crux/plasma/plasmanative.dll",
                     "files/node.exe", "files/node_modules/better-sqlite3/prebuilds/win32-x64.node"} if product == "Home"
                    else {"bin/installer.exe", "bin/libcrypto-3-x64.dll", "bin/zstd.dll"})
    elif product == "Home":
        allowed = {"contents/macos/crux garden home", "contents/resources/plasma/crux/plasma/libplasmanative.dylib",
                   "contents/resources/files/node",
                   "contents/resources/files/node_modules/better-sqlite3/prebuilds/darwin-arm64.node",
                   "contents/resources/files/node_modules/better-sqlite3/prebuilds/darwin-x64.node"}
    else:
        # The local macOS recipe links libcrypto statically. CI deploys the dylib.
        allowed = {"contents/macos/crux garden installer", "contents/frameworks/libcrypto.3.dylib"}
    unexpected = {name.lower() for name in packet["unmatched"]} - allowed
    if unexpected:
        raise ValueError(f"Review non-Qt binaries for {column}: {sorted(unexpected)}")


def render(product, platform, files, packet):
    if packet["issues"]:
        raise ValueError(f'Unresolved Qt notices: {packet["issues"]}')
    yield f"Crux Garden {product} · Qt 6.9.3 · {platform}"
    yield "Third-party notices"
    yield "Qt is used under LGPLv3. Copyright (C) The Qt Company Ltd. and other contributors."
    yield "See LGPL-3.0.txt and GPL-3.0.txt for terms and shared-library replacement rights."
    yield "\nThis software is based in part on the work of the Independent JPEG Group."
    yield "Portions of this software are based on the work of the FreeType Project"
    yield "(https://freetype.org/) under the FreeType License. All rights reserved."
    yield "Qt image scaling includes work from Imlib2."
    yield "\nApache Tika · Copyright 2021 The Apache Software Foundation"
    yield "This product includes software developed at The Apache Software Foundation (http://www.apache.org/)."
    yield "Qt adapts Apache Tika MIME definitions. These include definitions adapted from"
    yield "The National Archives’ PRONOM Technical Registry (https://www.nationalarchives.gov.uk/PRONOM/)."
    yield "Contains public sector information licensed under the Open Government Licence v3.0."
    yield "https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/"
    yield "\nPublic Suffix List · MPL-2.0. The editable list used for Qt network data is available at"
    yield "https://raw.githubusercontent.com/publicsuffix/list/2141aa8a1f634c2b839175c559ceaac6a849592c/public_suffix_list.dat"
    yield "See src/3rdparty/libpsl in the qtbase source archive for the generator and license."
    if platform == "windows":
        yield "\nSetup and uninstaller created with Inno Setup (https://jrsoftware.org/)."
        yield "Microsoft Visual C++ runtime files are separate Microsoft components."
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
    required = ["LICENSE", "NOTICE.txt", "LGPL-3.0.txt", "GPL-3.0.txt",
                "Outfit-OFL.txt", "CormorantGaramond-OFL.txt"]
    if product == "Home":
        required.extend(["Plasma-Native-LICENSE", "Plasma-UI-LICENSE"])
    else:
        required.extend(["OpenSSL.txt", "Zstandard.txt"])
    for name in required:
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
    packet = notices.review(rows, docs, reports, packaging=True)
    check_terms(product, platform, packet)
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
