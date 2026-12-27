import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from release import TARGETS, assemble, digest, package_runners


class ReleaseTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        pins = patch("release.source_pins", side_effect=lambda platform: self.pins[platform])
        self.pins = {}
        pins.start()
        self.addCleanup(pins.stop)
        self.source = "a" * 40
        self.out = self.root / "assembled"
        (self.root / "source-kit").mkdir()
        (self.root / "source-kit/Home-sources.tar.gz").write_bytes(b"source")
        for runner, (target, ext) in TARGETS.items():
            if runner == "macos-15":
                runner = "macos-26"
            folder = self.root / f"Home-preview-{runner}"
            folder.mkdir()
            package = folder / f"Home-{target}.{ext}"
            package.write_bytes(target.encode())
            (folder / "SOURCE").write_text(self.source)
            (folder / "VERSION").write_text("0.1.5")
            (folder / "CHANNEL").write_text("internal")
            (folder / "SHA256SUMS").write_text(f"{digest(package)}  {package.name}\n")
            if ext in ("dmg", "exe"):
                platform = "macos" if ext == "dmg" else "windows"
                qt = folder / "qt"
                qt.mkdir()
                archive = qt / (platform + ".archive")
                archive.write_bytes(b"source")
                self.pins[platform] = {archive.name: digest(archive)}
                notice = qt / "Qt-Third-Party-Notices.txt"
                notice.write_bytes(b"notice")
                (qt / "audit.json").write_text(json.dumps(dict(
                    product="Home", platform=platform, sources=self.pins[platform],
                    notice_sha256=digest(notice))))
        self.mac = self.root / "Home-preview-macos-26"

    def build(self):
        assemble(self.root, self.out, self.source, "0.1.5", "internal")

    def test_complete(self):
        self.build()
        data = json.loads((self.out / "Home.json").read_text())
        self.assertEqual(data["tag"], "home-v0.1.5")
        self.assertEqual(len(data["packages"]), 4)
        self.assertEqual(set(data["qt"]), {"macOS-arm64", "Windows-x64"})
        for item in data["qt"].values():
            self.assertEqual(digest(self.out / item["notices"]), item["notice_sha256"])
            for name, checksum in item["sources"].items():
                self.assertEqual(digest(self.out / name), checksum)
        for line in (self.out / "SHA256SUMS").read_text().splitlines():
            expected, name = line.split("  ")
            self.assertEqual(expected, digest(self.out / name))

    def test_only_internal_builds_request_a_native_intel_runner(self):
        self.assertEqual(package_runners("preview"), list(TARGETS))
        self.assertNotIn("macos-15-intel", TARGETS)
        self.assertEqual(package_runners("internal"),
                         ["macos-26", "windows-2025", "ubuntu-24.04", "ubuntu-24.04-arm", "macos-15-intel"])
        self.assertRaises(ValueError, package_runners, "unknown")

    def test_separate_intel_test_cannot_enter_the_release(self):
        trial = self.root / "Home-test-macOS-x86_64"
        trial.mkdir()
        (trial / "Crux-Garden-Home-macOS-x86_64.dmg").write_bytes(b"test only")
        self.build()
        self.assertFalse(list(self.out.glob("*macOS-x86_64*")))
        data = json.loads((self.out / "Home.json").read_text())
        self.assertNotIn("macOS-x86_64", data["packages"])

    def test_changed_package(self):
        next(self.mac.glob("*.dmg")).write_bytes(b"changed")
        self.assertRaisesRegex(ValueError, "Checksum", self.build)

    def test_mixed_source(self):
        (self.mac / "SOURCE").write_text("b" * 40)
        self.assertRaisesRegex(ValueError, "SOURCE", self.build)

    def test_mixed_version(self):
        (self.mac / "VERSION").write_text("0.1.1")
        self.assertRaisesRegex(ValueError, "VERSION", self.build)

    def test_preview_uses_the_original_signed_build_host(self):
        self.mac.rename(self.root / "Home-preview-macos-15")
        for channel in self.root.glob("Home-preview-*/CHANNEL"):
            channel.write_text("preview")
        assemble(self.root, self.out, self.source, "0.1.5", "preview")
        manifest = json.loads((self.out / "Home.json").read_text())
        self.assertEqual(manifest["channel"], "preview")
        self.assertEqual(set(manifest["packages"]), {name for name, _ in TARGETS.values()})

    def test_internal_promotion(self):
        self.mac.rename(self.root / "Home-preview-macos-15")
        self.assertRaisesRegex(ValueError, "CHANNEL", assemble, self.root,
                               self.out, self.source, "0.1.5", "preview")

    def test_architecture(self):
        next(self.mac.glob("*.dmg")).rename(self.mac / "Home-x64.dmg")
        self.assertRaisesRegex(ValueError, "architecture", self.build)

    def test_missing(self):
        next(self.mac.glob("*.dmg")).unlink()
        self.assertRaises(ValueError, self.build)

    def test_modified_qt_archive(self):
        (self.mac / "qt/macos.archive").write_bytes(b"changed")
        self.assertRaisesRegex(ValueError, "Qt source checksum", self.build)

    def test_wrong_qt_product(self):
        report = self.mac / "qt/audit.json"
        report.write_text(report.read_text().replace("Home", "Installer"))
        self.assertRaisesRegex(ValueError, "source set", self.build)

    def test_modified_notices(self):
        (self.mac / "qt/Qt-Third-Party-Notices.txt").write_bytes(b"changed")
        self.assertRaisesRegex(ValueError, "notice checksum", self.build)
