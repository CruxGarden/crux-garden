import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import bundle


class BundleTests(unittest.TestCase):
    def test_platform_and_product_source_sets(self):
        for platform, extension in (("macos", ".tar.xz"), ("windows", ".zip")):
            home = bundle.pins("Home", platform)
            installer = bundle.pins("Installer", platform)
            self.assertEqual(set(home) - set(installer), {"qtmultimedia"})
            self.assertEqual(len(installer), 3)
            for name, digest in home.values():
                self.assertTrue(name.endswith(extension))
                self.assertRegex(digest, r"^[a-f0-9]{64}$")

    def test_read_only_cache_checked_before_use(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            archive = root / "demo.zip"
            archive.write_bytes(b"original")
            pins = {"demo": (archive.name, bundle.sha256(archive))}
            bundle.collect(pins, root / "first", root)
            self.assertEqual((root / "first/demo.zip").read_bytes(), b"original")
            archive.write_bytes(b"changed")
            with self.assertRaisesRegex(ValueError, "checksum mismatch"):
                bundle.collect(pins, root / "second", root)

    def test_bad_network_download_stops_packaging(self):
        def fake(argv, check):
            Path(argv[argv.index("-o") + 1]).write_bytes(b"unexpected")
        with tempfile.TemporaryDirectory() as temp, patch.object(bundle.subprocess, "run", fake):
            with self.assertRaisesRegex(ValueError, "checksum mismatch"):
                bundle.collect({"demo": ("example.zip", "0" * 64)}, Path(temp) / "out", None)

    def test_notices_preserve_separate_copyright_and_inline_credits(self):
        packet = dict(issues=[], notices={
            "module/lib": dict(metadata=dict(Name="Lib", Copyright=["First", "Second"]),
                               texts=["COPYRIGHT", "LICENSE"])},
                      texts={"COPYRIGHT": "Author", "LICENSE": "Terms"})
        text = "\n".join(bundle.render("Home", "windows", {}, packet))
        self.assertIn("First\nSecond", text)
        self.assertIn("Author", text)
        self.assertIn("Terms", text)
        packet["issues"].append("missing")
        with self.assertRaisesRegex(ValueError, "Unresolved Qt notices"):
            list(bundle.render("Home", "windows", {}, packet))

    def test_credits_and_source_access(self):
        packet = dict(issues=[], notices={}, texts={})
        for platform in ("macos", "windows"):
            text = "\n".join(bundle.render("Installer", platform, {}, packet))
            for credit in ("Independent JPEG Group", "FreeType Project", "PRONOM",
                           "Imlib2", "public_suffix_list.dat", "The Qt Company"):
                self.assertIn(credit, text)
            self.assertEqual("Inno Setup" in text, platform == "windows")

    def test_terms_and_new_dependencies_require_review(self):
        packet = dict(notices={"qtbase/demo": dict(metadata=dict(LicenseId="MIT"))},
                      unmatched=["bin/installer.exe", "bin/libcrypto-3-x64.dll", "bin/zstd.dll"])
        with tempfile.TemporaryDirectory() as temp, patch.object(bundle, "HERE", Path(temp)):
            (Path(temp) / "reviewed.tsv").write_text(
                "Component\tLicense expression\tWindows Installer\nqtbase/demo\tMIT\tyes\n")
            bundle.check_terms("Installer", "windows", packet)
            packet["unmatched"].append("bin/DXCompiler.dll")
            with self.assertRaisesRegex(ValueError, "non-Qt"):
                bundle.check_terms("Installer", "windows", packet)
            packet["unmatched"].pop()
            packet["notices"]["qtbase/demo"]["metadata"]["LicenseId"] = "GPL-3.0-only"
            with self.assertRaisesRegex(ValueError, "third-party terms"):
                bundle.check_terms("Installer", "windows", packet)
            packet["notices"].clear()
            with self.assertRaisesRegex(ValueError, "third-party terms"):
                bundle.check_terms("Installer", "windows", packet)
