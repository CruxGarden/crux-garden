import ctypes
import hashlib
import json
import struct
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

import home_update as update


class UpdateTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.item = dict(name="Crux-Garden-Home-0.1.9-macOS-arm64.dmg", bytes=4,
                         sha256=hashlib.sha256(b"test").hexdigest())
        self.meta = dict(schema=1, channel="preview", tag="home-v0.1.9", commit="a" * 40,
                         packages={"macOS-arm64": self.item})

    def test_selection(self):
        tags = ["home-v0.1.9", "home-v0.1.10", "os-v0.2.0", "home-v0.1.099", "home-v0.1.12rc"]
        self.assertEqual(update.select(tags, 8, False), 10)
        self.assertIsNone(update.select(tags, 10, False))
        self.assertEqual(update.select(tags, 10, True), 9)
        self.assertRaises(ValueError, update.select, tags, 9, True)

    def check(self):
        (self.root / "Home.json").write_text(json.dumps(self.meta))
        (self.root / "Crux-Garden-Home-0.1.9-macOS-arm64.dmg").write_bytes(b"test")
        with patch.object(update, "run", return_value="a" * 40) as command:
            package = update.verified(self.root, 9, "macOS-arm64", "dmg")
            verified = [args.args for args in command.call_args_list if args.args[1] == "attestation"]
            self.assertEqual([a[3].name for a in verified], ["Home.json", package.name])
            for args in verified:
                self.assertIn(update.WORKFLOW, args)
                self.assertIn("refs/heads/main", args)
                self.assertIn("a" * 40, args)
            return package

    def test_verify_both_files(self):
        self.assertEqual(self.check().name, self.item["name"])

    def test_attestation_failure_stops_download(self):
        with patch.object(update, "run", side_effect=["a" * 40, "", subprocess.CalledProcessError(1, "gh")]) as command:
            self.assertRaises(subprocess.CalledProcessError, update.verified, self.root, 9, "macOS-arm64", "dmg")
            self.assertEqual(command.call_count, 3)

    def test_reject_mixed_identity(self):
        for key, wrong in (("channel", "internal"), ("tag", "home-v0.1.7"), ("commit", "b" * 40)):
            with patch.dict(self.meta, {key: wrong}):
                self.assertRaisesRegex(ValueError, "release", self.check)

    def test_reject_payload(self):
        for key, wrong in (("name", "../other.dmg"), ("bytes", 5), ("sha256", "f" * 64)):
            with patch.dict(self.item, {key: wrong}):
                self.assertRaises(ValueError, self.check)

    def test_rpm_identity_before_dnf(self):
        path = self.root / "Home.rpm"
        with patch.object(update.platform, "machine", return_value="aarch64"), \
                patch.object(update, "run") as query, patch.object(subprocess, "run") as invoke:
            for identity in ("other 0.1.9 aarch64", "crux-garden-home-preview 0.1.8 aarch64",
                             "crux-garden-home-preview 0.1.9 x86_64"):
                query.return_value = identity
                self.assertRaisesRegex(ValueError, "RPM", update.install, path, False, "0.1.8", "0.1.9")
            invoke.assert_not_called()
            query.return_value = "crux-garden-home-preview 0.1.9 aarch64"
            update.install(path, True, "0.1.10", "0.1.9")
            invoke.assert_called_once_with(["sudo", "dnf", "downgrade", "-y", path], check=True)

    def test_windows_fixed_file_version_without_powershell(self):
        path = self.root / "Home setup Ω.exe"
        signature, size = 0xFEEF04BD, 52

        # VS_FIXEDFILEINFO with the file and product versions deliberately different.
        def read_root(buffer, key, value, length):
            self.assertEqual(key, "\\")
            struct.pack_into("<6I", buffer, 4, signature, 0x10000, 1, 43210 << 16, 1, 9 << 16)
            ctypes.cast(value, ctypes.POINTER(ctypes.c_void_p))[0] = ctypes.addressof(buffer) + 4
            ctypes.cast(length, ctypes.POINTER(ctypes.c_uint))[0] = size
            return True

        with patch.object(ctypes, "WinDLL", create=True) as dll, \
                patch.object(subprocess, "check_output", side_effect=subprocess.TimeoutExpired("powershell.exe", 30)):
            api = dll.return_value
            api.GetFileVersionInfoSizeW.return_value = 56
            api.GetFileVersionInfoW.return_value = True
            api.VerQueryValueW.side_effect = read_root
            update.check_windows_version(path, "0.1.43210")
            api.GetFileVersionInfoSizeW.assert_called_once_with(str(path), None)
            self.assertRaisesRegex(ValueError, "does not match", update.check_windows_version, path, "0.1.9")
            for signature, size in ((0, 52), (0xFEEF04BD, 32)):
                self.assertRaisesRegex(ValueError, "Invalid", update.check_windows_version, path, "0.1.43210")
            api.VerQueryValueW.side_effect = None
            api.VerQueryValueW.return_value = False
            self.assertRaises(ValueError, update.check_windows_version, path, "0.1.0")

    def test_windows_installed_version_matches_registry(self):
        registry = MagicMock()
        values = {"DisplayVersion": "0.1.0", "InstallLocation": str(self.root)}
        registry.QueryValueEx.side_effect = lambda key, name: (values[name], 1)
        with patch.dict(sys.modules, winreg=registry), \
                patch.object(update, "windows_file_version", return_value="0.1.0.0") as query:
            self.assertEqual(update.installed("exe"), "0.1.0")
            query.assert_called_once_with(self.root / "bin" / "crux-home.exe")
            query.return_value = "0.1.9.0"
            self.assertRaisesRegex(ValueError, "does not match", update.installed, "exe")

    def test_windows_version_before_setup(self):
        path = self.root / "Home.exe"
        with patch.object(update, "windows_file_version", return_value="0.1.8.0") as query, \
                patch.object(subprocess, "run") as invoke:
            self.assertRaisesRegex(ValueError, "Windows", update.install, path, False, "0.1.8", "0.1.9")
            invoke.assert_not_called()
            query.return_value = "0.1.9.1"
            self.assertRaisesRegex(ValueError, "Windows", update.install, path, False, "0.1.8", "0.1.9")
            invoke.assert_not_called()
            query.return_value = "0.1.9.0"
            update.install(path, False, "0.1.8", "0.1.9")
            self.assertIn("Get-AuthenticodeSignature", invoke.call_args_list[0].args[0][-1])
            self.assertEqual(invoke.call_args.args[0][0], path)

    def test_windows_signature_failure_stops_setup(self):
        with patch.object(update, "windows_file_version", return_value="0.1.9.0"), \
                patch.object(subprocess, "run", side_effect=subprocess.CalledProcessError(1, "powershell")) as invoke:
            self.assertRaises(subprocess.CalledProcessError, update.install,
                              self.root / "Home.exe", True, "0.1.10", "0.1.9")
            self.assertEqual(invoke.call_count, 1)
