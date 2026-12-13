"""Build a review packet from a Home binary inventory, Qt SDK and source comparison."""
import argparse
from collections import defaultdict, deque
import csv
import hashlib
import json
from pathlib import Path
import re


def trace(inventory, documents):
    """Follow package dependencies only. A module's full contents include unused plugins."""
    packages, owners, edges = {}, defaultdict(set), defaultdict(set)
    for module, doc in documents.items():
        files = {f["SPDXID"]: f["fileName"] for f in doc["files"]}
        for package in doc["packages"]:
            packages[module, package["SPDXID"]] = package
        for link in doc["relationships"]:
            parent = (module, link["spdxElementId"])
            target = link["relatedSpdxElement"]
            if link["relationshipType"] == "CONTAINS" and target in files:
                owners[f"{module}-6.9.3.spdx.json", files[target]].add(parent)
            elif link["relationshipType"] == "DEPENDS_ON":
                ref, sep, identifier = target.partition(":")
                edges[parent].add((ref.removeprefix("DocumentRef-"), identifier) if sep else (module, target))

    pending, unmatched, paths = deque(), [], {}
    for row in inventory:
        if row["status"] != "name match":
            unmatched.append(row["installed"])
            continue
        candidates = owners[row["SDK document"], row["SDK file"]]
        if len(candidates) != 1:
            raise ValueError(f"Expected one SDK owner for {row['installed']}")
        owner, = candidates
        package = packages[owner]
        if (package["name"], package.get("versionInfo", "")) != (row["component"], row["version"]):
            raise ValueError(f"Wrong SDK package for {row['installed']}")
        pending.append((owner, [row["installed"]]))
    if not pending:
        raise ValueError("No installed Qt binaries matched")
    while pending:
        key, path = pending.popleft()
        if key in paths:
            continue
        if key not in packages:
            raise ValueError(f"Unresolved SDK dependency {key}")
        paths[key] = path + [key[1]]
        for other in sorted(edges[key]):
            pending.append((other, paths[key]))
    return [(key[0], packages[key], path) for key, path in paths.items()], unmatched


def review(inventory, documents, reports, *, packaging=False):
    dependencies, unmatched = trace(inventory, documents)
    notices, texts, system, issues = {}, {}, [], []
    for module, package, path in dependencies:
        key = package["SPDXID"]
        if "-system-3rdparty-" in key:
            system.append(path)
        elif packaging and "-3rdparty-" not in key:
            # Pinned SDK expression. Do not accept a substring of a conjunction.
            if package.get("licenseConcluded") != (
                    "LicenseRef-Qt-Commercial OR LGPL-3.0-only OR GPL-2.0-only OR GPL-3.0-only"):
                raise ValueError(f"Review Qt license for {key}")
        comment = package.get("comment", "").replace("\\", "/")
        match = re.search(r"^\s*Id: ([^\r\n]+)", comment, re.MULTILINE)
        if not match:
            if "3rdparty" in key and "-system-" not in key:
                issues.append(f"Missing attribution identifier in {key}")
            continue
        identifier = match[1].strip()
        report = reports[module]
        candidates = [entry for entry in report["attributions"]
                      if entry["metadata"]["Id"] == identifier
                      and any(line.strip().endswith("/" + entry["record"]) for line in comment.splitlines())]
        if len(candidates) != 1:
            issues.append(f"Expected one source attribution for {key}")
            continue
        entry, = candidates
        info = entry["metadata"]
        if info.get("Version") and str(info["Version"]) != package.get("versionInfo"):
            issues.append(f"Version mismatch for {key}")
        # Check every contributing package, even when an earlier path already
        # added this notice. Never choose a generic text from disputed metadata.
        license_id = info.get("LicenseId")
        if not license_id or package.get("licenseConcluded") != license_id:
            raise ValueError(f"License mismatch for {key}")
        label = f"{module}/{identifier}"
        if label in notices:
            if notices[label]["record"] != entry["record"]:
                raise ValueError(f"Ambiguous source record for {label}")
            notices[label]["paths"].append(path)
            continue
        refs = entry["licenses"]
        if not refs and re.fullmatch(r"[a-zA-Z0-9.-]+", license_id):
            refs = [f"LICENSES/{license_id}.txt"]
        notice = notices[label] = dict(record=entry["record"], metadata=info, paths=[path],
                                       basis="explicit" if entry["licenses"] else "identifier", texts=[])
        if not refs:
            issues.append(f"No license file for {label}")
        if info.get("CopyrightFile"):
            if not entry.get("copyright_file"):
                raise ValueError(f"Regenerate the source report with copyright files for {label}")
            refs = [entry["copyright_file"], *refs]
        for ref in dict.fromkeys(refs):
            name = module + "/" + ref
            text = report["license_texts"].get(ref)
            if not text or not text.strip():
                issues.append(f"Missing or empty license text {name}")
                continue
            texts[name] = text
            notice["texts"].append(name)
    if not notices:
        raise ValueError("No Qt attribution records matched")
    return dict(packages=len(dependencies), unmatched=unmatched, system=system, issues=issues,
                source_review=[module for module, r in reports.items() if r["review_required"]],
                notices=notices, texts=texts)


def render(packet):
    yield "Crux Garden — Qt third-party review draft"
    yield "Dependency candidates only. Build tools can appear here. Review before distribution."
    for key in ("unmatched", "system", "issues", "source_review"):
        yield f"\n{key.replace('_', ' ').title()} ({len(packet[key])})"
        for value in packet[key]:
            yield " → ".join(value) if isinstance(value, list) else value
    for label, notice in sorted(packet["notices"].items()):
        info = notice["metadata"]
        yield f"\n{label} · {info['Name']}"
        for field in ("Version", "Homepage", "QtUsage", "Copyright", "License", "LicenseId", "Comment"):
            value = info.get(field)
            if value:
                yield "\n".join(value) if isinstance(value, list) else str(value)
        for path in notice["paths"]:
            yield " → ".join(path)
        yield f"License references ({notice['basis']})"
        yield "\n".join(notice["texts"])
    for name, text in sorted(packet["texts"].items()):
        yield f"\n=== {name} ===\n{text}"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("inventory", type=Path, help="Platform qt-inventory.csv")
    parser.add_argument("sbom", type=Path)
    parser.add_argument("report", type=Path, help="Same platform's compare.py --notices JSON")
    parser.add_argument("output", type=Path, help="New review directory")
    args = parser.parse_args()
    reports = json.loads(args.report.read_text(encoding="utf-8"))
    lines = Path(__file__).with_name("SHA256SUMS").read_text().splitlines()
    pins = {name: digest for digest, name in (line.split() for line in lines)}
    if set(reports) != {"qtbase", "qtdeclarative", "qtmultimedia", "qtsvg"}:
        parser.error("Expected the four Qt 6.9.3 source reports")
    documents = {}
    for module, item in reports.items():
        if (not item["archive"].startswith(module + "-") or item["archive"] not in pins
                or pins[item["archive"]] != item["sha256"]):
            parser.error(f"Unexpected source report for {module}")
        source = args.sbom / f"{module}-6.9.3.source.spdx"
        if item.get("sdk_source_sha256") != hashlib.sha256(source.read_bytes()).hexdigest():
            parser.error(f"Regenerate the {module} source report with this platform's SDK")
        documents[module] = json.loads((args.sbom / f"{module}-6.9.3.spdx.json").read_text(encoding="utf-8"))
    with args.inventory.open(encoding="utf-8-sig", newline="") as stream:
        packet = review(csv.DictReader(stream), documents, reports)
    args.output.mkdir()
    (args.output / "review.json").write_text(json.dumps(packet, indent=2, sort_keys=True), encoding="utf-8")
    (args.output / "review.txt").write_text("\n".join(render(packet)) + "\n", encoding="utf-8")
    print(f"{packet['packages']} packages, {len(packet['notices'])} attributions, "
          f"{len(packet['texts'])} text files, {len(packet['issues'])} mapping issues")
    return 3 if any(packet[k] for k in ("issues", "unmatched", "system", "source_review")) else 0


if __name__ == "__main__":
    raise SystemExit(main())
