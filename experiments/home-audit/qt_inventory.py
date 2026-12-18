"""Cross-reference an installed Home payload with the build SDK's SPDX files."""
import argparse
import csv
import json
import sys
from collections import defaultdict
from pathlib import Path, PurePosixPath


def index_sdk(folder):
    index = defaultdict(list)
    documents = sorted(folder.glob("*.spdx.json"))
    if not documents:
        raise ValueError("Expected Qt SDK sbom/*.spdx.json")
    for document in documents:
        data = json.loads(document.read_text(encoding="utf-8"))
        packages = {p["SPDXID"]: p for p in data["packages"]}
        files = {f["SPDXID"]: f["fileName"] for f in data.get("files", [])}
        for link in data.get("relationships", []):
            if link["relationshipType"] != "CONTAINS":
                continue
            item = files.get(link["relatedSpdxElement"])
            owner = packages.get(link["spdxElementId"])
            if item and owner:
                index[PurePosixPath(item).name.casefold()].append(
                    (document.name, item, owner["name"], owner.get("versionInfo", ""),
                     owner.get("licenseDeclared", "NOASSERTION"))
                )
    return index


def cross_reference(lines, index):
    for line in lines:
        path = PurePosixPath(line.strip().replace("\\", "/"))
        name = path.name.casefold()
        if not (name.endswith((".dylib", ".dll", ".exe", ".node"))
                or name == "node"
                or path.parts[:2] == ("Contents", "MacOS")
                or any(p == path.name + ".framework" for p in path.parts)):
            continue
        matches = sorted(set(index.get(name, [])))
        if len(matches) == 1:
            yield (str(path), "name match", *matches[0])
        else:
            yield (str(path), "ambiguous" if matches else "unmatched", "", "", "", "", "")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("payload", type=Path)
    parser.add_argument("sbom", type=Path)
    parser.add_argument("--report", action="store_true",
                        help="Summarize exceptions on stderr and fail if there are no matches")
    args = parser.parse_args()
    rows = list(cross_reference(args.payload.read_text(encoding="utf-8-sig").splitlines(),
                                index_sdk(args.sbom)))
    if not rows:
        parser.error("No Mac or Windows binaries found")
    writer = csv.writer(sys.stdout, lineterminator="\n")
    writer.writerow(["installed", "status", "SDK document", "SDK file", "component",
                     "version", "declared license in SDK"])
    writer.writerows(rows)
    if args.report:
        other = [row for row in rows if row[1] != "name match"]
        print(f"Matched {len(rows)-len(other)} of {len(rows)} binary names to Qt components",
              file=sys.stderr)
        for row in other:
            print(row[1], row[0], file=sys.stderr)
        if len(other) == len(rows):
            parser.error("No matches in this Qt SDK")


if __name__ == "__main__":
    main()
