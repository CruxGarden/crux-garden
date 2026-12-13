import hashlib
import io
import json
from pathlib import Path
import tarfile
import tempfile
import unittest
import zipfile

from compare import compare, needs_review, records, sdk_revision


class SourceCheck(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.root = Path(scratch.name)
        self.doc = self.root / "records.spdx"
        self.doc.write_text("FileName: ./src\\example\nFileChecksum: SHA1: "
                            + hashlib.sha1(b"hello").hexdigest() + "\n")
        self.archive = self.root / "module.zip"
        with zipfile.ZipFile(self.archive, "w") as archive:
            archive.writestr("module/.tag", "revision\n")
            archive.writestr("module/src/example", b"hello")
            archive.writestr("module/src/demo/qt_attribution.json",
                             json.dumps([{"LicenseFile": "../text", "CopyrightFile": "COPYRIGHT"}, {"LicenseFiles": ["unknown"]}]))
            archive.writestr("module/src/text", "Notice")
            archive.writestr("module/src/demo/COPYRIGHT", "Author")
            for folder in ("cmake", "util", "examples"):
                archive.writestr(f"module/{folder}/qt_attribution.json",
                                 json.dumps({"Id": folder, "LicenseFile": "COPYING"}))
                archive.writestr(f"module/{folder}/COPYING", folder)
        self.digest = hashlib.sha256(self.archive.read_bytes()).hexdigest()

    def test_windows_files_and_notices(self):
        report = compare(self.archive, self.digest, self.doc, True)
        self.assertEqual(report["matched"], 1)
        self.assertEqual(report["archive_tag"], "revision")
        self.assertEqual(report["license_texts"], {"src/text": "Notice", "util/COPYING": "util",
                                                   "src/demo/COPYRIGHT": "Author",
                                                   "cmake/COPYING": "cmake"})
        self.assertEqual(report["unresolved_references"], ["src/demo/unknown"])
        report["sdk_revision"] = "revision"
        self.assertTrue(needs_review(report))
        report["unresolved_references"].clear()
        self.assertFalse(needs_review(report))
        report["sdk_revision"] = "different"
        self.assertTrue(needs_review(report))

    def test_changed_or_missing_source(self):
        archive = self.root / "module.tar.xz"
        with tarfile.open(archive, "w:xz") as out:
            item = tarfile.TarInfo("module/src/example")
            item.size = 3
            out.addfile(item, io.BytesIO(b"bye"))
        self.doc.write_text(self.doc.read_text() + "FileName: ./.tag\nFileChecksum: SHA1: "
                            + hashlib.sha1(b"test").hexdigest() + "\n")
        report = compare(archive, hashlib.sha256(archive.read_bytes()).hexdigest(), self.doc)
        self.assertEqual(report["missing"], [".tag"])
        self.assertEqual(report["changed"], ["src/example"])
        self.assertTrue(needs_review(report))

    def test_bad_archive_and_records(self):
        with self.assertRaisesRegex(ValueError, "checksum mismatch"):
            compare(self.archive, "0" * 64, self.doc)
        self.doc.write_text(self.doc.read_text() * 2)
        with self.assertRaisesRegex(ValueError, "repeated"):
            records(self.doc)

    def test_unpinned_module(self):
        self.doc.write_text(json.dumps({"packages": [{"name": "demo", "downloadLocation": "git://demo"}]}))
        self.assertIsNone(sdk_revision(self.doc, "demo"))
