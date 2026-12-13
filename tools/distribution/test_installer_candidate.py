from pathlib import Path
import tempfile
import unittest

import installer_candidate as candidate


class InstallerCandidateTests(unittest.TestCase):
    revision = "b" * 40
    version = "0.1.15"

    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.root = Path(scratch.name)
        (self.root / "installer-input").mkdir()
        (self.root / "installer-input/Home-sources.tar.gz").write_bytes(b"source")
        self.mac = self.root / candidate.MAC / "installer"
        for artifact, name in [
            (candidate.MAC, "Crux-Garden-Installer.dmg"),
            (candidate.WINDOWS, "Crux-Garden-Installer-Setup-x64.exe"),
            (candidate.FEDORA + "x86_64", "crux-garden-installer-preview-0.1.15-x86_64.rpm"),
            (candidate.FEDORA + "aarch64", "crux-garden-installer-preview-0.1.15-aarch64.rpm")
        ]:
            base = self.root / artifact
            folder = self.mac if artifact == candidate.MAC else base
            folder.mkdir(parents=True)
            (folder / name).write_bytes(name.encode())
            (folder / "VERSION").write_text(self.version)
            (folder / "SOURCE").write_text(self.revision)
            prefix = "" if artifact == candidate.WINDOWS else "./"
            (folder / "SHA256SUMS").write_text(f"{candidate.sha(folder / name)}  {prefix}{name}\n")
            for label in ["Installer", "Install", "Upgrade", "Rollback"]:
                (base / (label + ".png")).write_bytes(b"frame")

    def verify(self):
        return candidate.verify(self.root, self.revision, self.version)

    def test_complete(self):
        self.assertEqual(len(self.verify()["packages"]), 4)

    def test_mismatch(self):
        for name in ["SOURCE", "VERSION", "SHA256SUMS", "Crux-Garden-Installer.dmg", "../Installer.png"]:
            with self.subTest(name=name):
                p = self.mac / name
                saved = p.read_bytes()
                p.write_bytes(b"")
                with self.assertRaises(ValueError):
                    self.verify()
                p.write_bytes(saved)

    def test_nested_cpack_duplicate(self):
        folder = self.root / (candidate.FEDORA + "x86_64")
        rpm = next(folder.glob("*.rpm"))
        scratch = folder / "_CPack_Packages/Linux/RPM/RPMS"
        scratch.mkdir(parents=True)
        (scratch / rpm.name).write_bytes(rpm.read_bytes())
        with self.assertRaisesRegex(ValueError, "Unexpected package set"):
            self.verify()

    def test_extra_or_missing(self):
        extra = self.mac / "unexpected.exe"
        extra.write_bytes(b"wrong")
        with self.assertRaises(ValueError):
            self.verify()
        extra.unlink()
        (self.root / (candidate.FEDORA + "aarch64") / "Rollback.png").unlink()
        with self.assertRaises(ValueError):
            self.verify()
