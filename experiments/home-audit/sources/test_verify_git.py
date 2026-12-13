import hashlib
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import verify_git


class MetadataTest(unittest.TestCase):
    def check(self, template, archive_id, revision, tag_bytes):
        commit = verify_git.COMMITS["qtdeclarative"]
        report = dict(archive_tag=archive_id, sdk_revision=revision, missing=[".gitignore"],
                      changed=[".tag", "src/main.cpp"], matched=0)
        data = {".tag": tag_bytes, ".gitignore": b"build/\r\n", "src/main.cpp": b"unresolved"}
        hashes = {name: hashlib.sha1(blob).hexdigest() for name, blob in data.items()}
        responses = [f"{commit} tree".encode(), template, b".tag: export-subst: set\n",
                     data[".gitignore"], template]
        with patch.object(verify_git, "records", return_value=hashes), \
                patch.object(verify_git.subprocess, "check_output", side_effect=responses):
            return verify_git.check("qtdeclarative", Path("repo"), report, Path("sdk"), True)

    def test_tree_is_distinct_from_commit(self):
        template = b"$Format:%T$\r\n"
        result = self.check(template, "tree", "different", template)
        self.assertEqual(result["archive_id_kind"], "tree")
        self.assertFalse(result["sdk_revision_matches_commit"])
        self.assertEqual(result["metadata_matches"], 2)
        self.assertEqual(result["unresolved"], ["src/main.cpp"])

    def test_unresolved_tag_does_not_disappear(self):
        commit = verify_git.COMMITS["qtdeclarative"]
        result = self.check(b"$Format:%H$\n", commit, commit, b"other")
        self.assertTrue(result["sdk_revision_matches_commit"])
        self.assertFalse(result["tag_template_matches"])
        self.assertEqual(result["unresolved"], [".tag", "src/main.cpp"])

    def test_license_blobs_compare_contents_and_names(self):
        # Git blob ID for hello followed by one LF.
        tree = b"100644 blob ce013625030ba8dba906f756967f9e9ca394464a\tLICENSES/one.txt\0"
        texts = {"LICENSES/one.txt": "hello\r\n", "extra.txt": "hello\n"}
        self.assertEqual(verify_git.changed_licenses(tree, texts, True), ["extra.txt"])
        self.assertEqual(verify_git.changed_licenses(tree, texts, False), sorted(texts))
        texts["LICENSES/one.txt"] = "other\r\n"
        self.assertEqual(verify_git.changed_licenses(tree, texts, True), sorted(texts))

    def test_wrong_archive_id(self):
        with self.assertRaisesRegex(ValueError, "Unexpected archive tree"):
            self.check(b"$Format:%T$", "wrong", None, b"")


class TimestampEvidenceTest(unittest.TestCase):
    def setUp(self):
        self.data = (b"tree " + b"1" * 40 + b"\nparent " + b"2" * 40 +
                     b"\nauthor Test <test@example.com> 100 +0000\n"
                     b"committer Test <test@example.com> 120 +0000\n\n"
                     b"Keep this text 120 +0000\n")
        self.release = self.oid(self.data)
        self.earlier = self.oid(self.data.replace(b"120 +0000", b"105 +0000", 1))

    @staticmethod
    def oid(data):
        return subprocess.check_output(["git", "hash-object", "-t", "commit", "--stdin"],
                                       input=data).decode().strip()

    def test_preserves_tree_parent_and_message(self):
        actual = verify_git.reconstruct(self.data, self.release, 105)
        self.assertEqual(actual, self.earlier)

    def test_rejects_changed_commit_and_wrong_timestamp(self):
        for raw, timestamp in ((self.data + b"extra", 105), (self.data, 120), (self.data, 99)):
            with self.assertRaises(ValueError):
                verify_git.reconstruct(raw, self.release, timestamp)

    def test_expanded_hash_is_platform_specific(self):
        for windows, ending in ((False, b"\n"), (True, b"\r\n")):
            digest = hashlib.sha1(self.earlier.encode("ascii") + ending).hexdigest()
            self.assertTrue(verify_git.expansion_matches(self.earlier, digest, windows))
            self.assertFalse(verify_git.expansion_matches(self.earlier, digest, not windows))
            self.assertFalse(verify_git.expansion_matches(self.release, digest, windows))

    def test_binds_report_to_both_sdk_documents(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "demo-6.9.3.spdx.json").write_text(
                '{"packages":[{"name":"demo","downloadLocation":"git://repo@revision"}]}')
            source = root / "demo-6.9.3.source.spdx"
            source.write_bytes(b"manifest")
            report = dict(sdk_source_sha256=hashlib.sha256(b"manifest").hexdigest(),
                          sdk_revision="revision")
            self.assertEqual(verify_git.check_inputs("demo", report, root), (source, "revision"))
            for field in report:
                with self.assertRaisesRegex(ValueError, "matching SDK"):
                    verify_git.check_inputs("demo", {**report, field: "different"}, root)
