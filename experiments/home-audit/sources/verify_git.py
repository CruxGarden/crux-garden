"""Account for Git metadata excluded or expanded in the 6.9.3 source archives."""
import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath
import subprocess

from compare import records, sdk_revision


# Commits peeled from each module's v6.9.3 tag. QtDeclarative exports its tree ID.
COMMITS = {
    "qtbase": "be09b211db70e1b0155d05c18668ad76e7e3df51",
    "qtdeclarative": "c1640ba76059882e1d2bc978b6904a19333be4a9",
    "qtmultimedia": "0bbd3bc533aae9079e94d9c903a509239514aea7",
    "qtsvg": "84a5bad7715ac1a05043014a0f81f636117290da",
}


# Earlier committer times that reproduce the SDK identifiers. These are
# hypotheses about build inputs, not additional trusted release commits.
EARLIER_TIMES = {"qtdeclarative": 1758742464, "qtmultimedia": 1758771390}


def reconstruct(data, expected_commit, timestamp):
    """Change just the committer second. Never check out or write a Git object."""
    def oid(raw):
        return hashlib.sha1(b"commit %d\0" % len(raw) + raw).hexdigest()

    if oid(data) != expected_commit:
        raise ValueError("Unexpected release commit bytes")
    header, separator, message = data.partition(b"\n\n")
    fields = header.split(b"\n")
    author, = [line for line in fields if line.startswith(b"author ")]
    committer, = [line for line in fields if line.startswith(b"committer ")]
    identity, seconds, zone = committer.rsplit(b" ", 2)
    if not separator or not int(author.rsplit(b" ", 2)[1]) <= timestamp < int(seconds):
        raise ValueError("Expected a timestamp between authorship and release")
    fields[fields.index(committer)] = b" ".join((identity, str(timestamp).encode("ascii"), zone))
    return oid(b"\n".join(fields) + separator + message)


def expansion_matches(candidate, expected, windows):
    data = candidate.encode("ascii") + (b"\r\n" if windows else b"\n")
    return hashlib.sha1(data).hexdigest() == expected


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


def check_inputs(module, report, sbom):
    document = sbom / f"{module}-6.9.3.source.spdx"
    revision = sdk_revision(sbom / f"{module}-6.9.3.spdx.json", module)
    if (report.get("sdk_source_sha256") != hashlib.sha256(document.read_bytes()).hexdigest()
            or revision != report["sdk_revision"]):
        raise ValueError(f"Regenerate the source report with the matching SDK for {module}")
    return document, revision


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
        repo = args.clones / module
        windows = report["archive"].endswith(".zip")
        document, revision = check_inputs(module, report, args.sbom)
        item = check(module, repo, report, args.sbom, windows)
        item["accounted_source_hashes"] = report["matched"] + item["metadata_matches"]
        if module in EARLIER_TIMES:
            second = EARLIER_TIMES[module]
            raw = subprocess.check_output(["git", "--no-lazy-fetch", "-C", repo,
                                           "cat-file", "commit", COMMITS[module]])
            candidate = reconstruct(raw, COMMITS[module], second)
            tag_match = None
            if item["archive_id_kind"] == "commit" and ".tag" in item["unresolved"]:
                tag_match = expansion_matches(candidate, records(document)[".tag"], windows)
            item["timestamp_evidence"] = dict(
                committer_second=second, candidate=candidate,
                matches_sdk_revision=revision == candidate if revision else None,
                matches_expanded_tag=tag_match,
            )
            # Preserve the original discrepancies and nonzero review status.
            if tag_match:
                item["accounted_source_hashes"] += 1
        result[module] = item
    print(json.dumps(result, indent=2))
    return 3 if any(item["unresolved"] or item["license_mismatches"] or not item["sdk_revision_matches_commit"]
                    for item in result.values()) else 0


if __name__ == "__main__":
    raise SystemExit(main())
