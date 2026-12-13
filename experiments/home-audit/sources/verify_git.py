"""Account for Git metadata excluded or expanded in the 6.9.3 source archives."""
import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath
import subprocess

from compare import records


# Commits peeled from each module's v6.9.3 tag. QtDeclarative exports its tree ID.
COMMITS = {
    "qtbase": "be09b211db70e1b0155d05c18668ad76e7e3df51",
    "qtdeclarative": "c1640ba76059882e1d2bc978b6904a19333be4a9",
    "qtmultimedia": "0bbd3bc533aae9079e94d9c903a509239514aea7",
    "qtsvg": "84a5bad7715ac1a05043014a0f81f636117290da",
}


def changed_licenses(tree, texts, windows):
    """Verify even license files omitted from source SPDX, without fetching blobs."""
    objects = {}
    for entry in tree.split(b"\0"):
        if entry:
            metadata, name = entry.split(b"\t", 1)
            mode, kind, oid = metadata.split()
            if kind == b"blob" and mode.startswith(b"100"):
                objects[name] = oid.decode("ascii")
    changed = []
    for name, text in texts.items():
        if windows:
            text = text.replace("\r\n", "\n")
        data = text.encode("utf-8")
        oid = hashlib.sha1(b"blob %d\0" % len(data) + data).hexdigest()
        if objects.get(name.encode("utf-8")) != oid:
            changed.append(name)
    return sorted(changed)


def check(module, repo, report, sbom, windows):
    def git(*args):
        # Apply Git's per-file attributes, including explicit LF exceptions on Windows.
        return subprocess.check_output(["git", "--no-lazy-fetch", "-C", repo, "-c",
                                        "core.autocrlf=" + ("true" if windows else "false"), *args])

    commit, tree = git("log", "-1", "--format=%H %T").decode().split()
    if commit != COMMITS[module]:
        raise ValueError(f"Expected the v6.9.3 commit for {module}")
    expected = records(sbom / f"{module}-6.9.3.source.spdx")
    paths = report["missing"] + report["changed"]
    if len(set(paths)) != len(paths) or len(expected) != report["matched"] + len(paths):
        raise ValueError(f"Inconsistent file counts in {module}")
    template = git("cat-file", "--filters", "HEAD:.tag").strip()
    kind, expanded = {b"$Format:%T$": ("tree", tree), b"$Format:%H$": ("commit", commit)}[template]
    if not git("check-attr", "--cached", "export-subst", "--", ".tag").strip().endswith(b": set"):
        raise ValueError(f"Missing export substitution in {module}")
    if report["archive_tag"] != expanded:
        raise ValueError(f"Unexpected archive {kind} in {module}")

    matched = []
    for name in paths:
        path = PurePosixPath(name)
        if path.is_absolute() or ".." in path.parts or path.name not in (".gitignore", ".gitattributes", ".tag"):
            continue
        data = git("cat-file", "--filters", "HEAD:" + name)
        if hashlib.sha1(data).hexdigest() == expected[name]:
            matched.append(name)
    texts = report.get("license_texts", {})
    changed = changed_licenses(git("ls-tree", "-r", "-z", commit), texts, windows) if texts else []
    return dict(commit=commit, archive_id_kind=kind, archive_id=expanded,
                license_matches=len(texts) - len(changed), license_mismatches=changed,
                sdk_revision_matches_commit=report["sdk_revision"] == commit,
                metadata_matches=len(matched), tag_template_matches=".tag" in matched,
                unresolved=sorted(set(paths) - set(matched)))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("report", type=Path, help="JSON from compare.py")
    parser.add_argument("sbom", type=Path)
    parser.add_argument("clones", type=Path)
    args = parser.parse_args()
    reports = json.loads(args.report.read_text(encoding="utf-8"))
    result = {}
    for module in COMMITS:
        report = reports[module]
        result[module] = check(module, args.clones / module, report, args.sbom,
                               report["archive"].endswith(".zip"))
    print(json.dumps(result, indent=2))
    return 3 if any(item["unresolved"] or item["license_mismatches"] or not item["sdk_revision_matches_commit"]
                    for item in result.values()) else 0


if __name__ == "__main__":
    raise SystemExit(main())
