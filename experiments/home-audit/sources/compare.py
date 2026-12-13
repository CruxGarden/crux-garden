"""Compare pinned Qt source archives with source records from a matching SDK."""
import argparse
import hashlib
import json
from pathlib import Path
import posixpath
import tarfile
import zipfile


def records(document):
    files = {}
    name = None
    for line in document.read_text(encoding="utf-8").splitlines():
        if line.startswith("FileName: "):
            if name:
                raise ValueError(f"Missing checksum for {name}")
            name = line.removeprefix("FileName: ").replace("\\", "/").removeprefix("./")
        elif line.startswith("FileChecksum: SHA1: "):
            if not name or name in files:
                raise ValueError(f"Invalid or repeated file in {document.name}: {name}")
            files[name] = line.split()[-1]
            name = None
    if name or not files:
        raise ValueError(f"Incomplete SDK file list in {document.name}")
    return files


def members(path):
    # Read only. No source files are extracted or executed.
    if path.suffix == ".zip":
        with zipfile.ZipFile(path) as archive:
            for info in archive.infolist():
                if not info.is_dir():
                    with archive.open(info) as entry:
                        yield info.filename, entry
    else:
        with tarfile.open(path, "r|xz") as archive:
            for info in archive:
                if info.isfile():
                    with archive.extractfile(info) as entry:
                        yield info.name, entry


def attributions(name, data):
    # Qt ships a few multiline strings containing literal CR/LF characters.
    items = json.loads(data, strict=False)
    for item in items if isinstance(items, list) else [items]:
        files = item.get("LicenseFiles") or []
        if item.get("LicenseFile"):
            files = [*files, item["LicenseFile"]]
        copyright_file = item.get("CopyrightFile")
        if copyright_file:
            copyright_file = posixpath.normpath(posixpath.join(posixpath.dirname(name), copyright_file))
        yield dict(record=name, metadata=item, copyright_file=copyright_file, licenses=[
            posixpath.normpath(posixpath.join(posixpath.dirname(name), f)) for f in files
        ])


def compare(path, digest, document, include_notices=False):
    with path.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != digest:
            raise ValueError(f"Archive checksum mismatch: {path.name}")
    expected = records(document)
    prefix = path.name.removesuffix(".tar.xz").removesuffix(".zip") + "/"
    entries = []
    tag = None
    seen, extra, changed = set(), [], []
    for full, stream in members(path):
        name = full.removeprefix(prefix)
        if not full.startswith(prefix) or name in seen:
            raise ValueError(f"Unexpected or repeated archive member: {full}")
        seen.add(name)
        if name == ".tag" or (include_notices and name.startswith(("src/", "util/", "cmake/"))
                              and name.endswith("/qt_attribution.json")):
            data = stream.read()
            if name == ".tag":
                tag = data.decode().strip()
            else:
                entries.extend(attributions(name, data))
            checksum = hashlib.sha1(data).hexdigest()
        elif name in expected:
            checksum = hashlib.file_digest(stream, "sha1").hexdigest()
        if name not in expected:
            extra.append(name)
        elif checksum != expected[name]:
            changed.append(name)
    missing = sorted(expected.keys() - seen)
    result = dict(archive=path.name, sha256=digest, archive_tag=tag,
                  sdk_source_sha256=hashlib.sha256(document.read_bytes()).hexdigest(),
                  matched=len(expected) - len(changed) - len(missing),
                  missing=missing, changed=sorted(changed), extra=sorted(extra))
    if include_notices:
        referenced = {p for entry in entries for p in entry["licenses"]}
        referenced.update(entry["copyright_file"] for entry in entries if entry["copyright_file"])
        texts = {}
        for full, stream in members(path):
            name = full.removeprefix(prefix)
            if name in referenced or (name.startswith("LICENSES/") and name.endswith(".txt")):
                texts[name] = stream.read().decode("utf-8")
        result.update(attributions=entries, license_texts=texts,
                      unresolved_references=sorted(referenced - texts.keys()))
    return result


def sdk_revision(document, module):
    data = json.loads(document.read_text(encoding="utf-8"))
    package, = [item for item in data["packages"] if item["name"] == module]
    return package.get("downloadLocation", "").partition("@")[2] or None


def needs_review(report):
    return bool(report["changed"] or report["missing"] or report.get("unresolved_references")
                or not report.get("sdk_revision") or report["sdk_revision"] != report["archive_tag"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("platform", choices=["macos", "windows"])
    parser.add_argument("sbom", type=Path)
    parser.add_argument("archives", type=Path)
    parser.add_argument("--notices", action="store_true",
                        help="Include source attribution records and referenced texts for review")
    args = parser.parse_args()
    suffix = ".zip" if args.platform == "windows" else ".tar.xz"
    result = {}
    for line in Path(__file__).with_name("SHA256SUMS").read_text().splitlines():
        digest, filename = line.split()
        if filename.endswith(suffix):
            module = filename.split("-")[0]
            document = args.sbom / f"{module}-6.9.3.source.spdx"
            if module in result:
                parser.error(f"Repeated module {module}")
            report = compare(args.archives / filename, digest, document, args.notices)
            report["sdk_revision"] = sdk_revision(args.sbom / f"{module}-6.9.3.spdx.json", module)
            report["review_required"] = needs_review(report)
            result[module] = report
    if set(result) != {"qtbase", "qtdeclarative", "qtmultimedia", "qtsvg"}:
        parser.error("Expected four source archives")
    print(json.dumps(result, indent=2))
    # Distinguish a complete report with open items from input or parsing errors.
    return 3 if any(r["review_required"] for r in result.values()) else 0


if __name__ == "__main__":
    raise SystemExit(main())
