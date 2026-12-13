import hashlib
from pathlib import Path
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
