"""Disposable bundle fixtures. Use the actual atomic exchange on macOS."""
from pathlib import Path
import plistlib
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

import home_update as update


def fixture(app, version):
    (app / "Contents").mkdir(parents=True)
    (app / "Contents/Info.plist").write_bytes(plistlib.dumps({
        "CFBundleIdentifier": "garden.crux.Home", "CFBundleShortVersionString": version,
    }))


class MacRecoveryTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name) / "Applications"
        self.root.mkdir()
        self.app = self.root / update.MAC_APP
        self.slot = self.root / update.PENDING / update.MAC_APP
        fixture(self.app, "0.1.8")
        self.original = update.mac_identity(self.app)
        self.payload = "0.1.9"
        self.fail = None
        self.launch = None
        self.commands = []
        self.enterContext(patch.object(update, "run", side_effect=self.command))
        if sys.platform != "darwin":
            # Exercise the state machine on Linux too. Production never uses
            # this emulation. The macOS job must exercise renamex_np directly.
            self.enterContext(patch.object(update, "exchange_mac", self.simulate))

    def simulate(self, first, second):
        temp = self.root / "mock"
        first.rename(temp)
        second.rename(first)
        temp.rename(second)

    def command(self, *args):
        self.commands.append(args)
        if args[0] == "ditto":
            fixture(args[2], self.payload)
        if args[-1] == "--smoke-test":
            self.assertEqual(update.mac_identity(self.slot), self.original)
            self.assertEqual(update.mac_version(self.app), self.payload)
            if self.launch:
                self.launch()
        if self.fail and self.fail in args:
            raise subprocess.CalledProcessError(1, args)

    def install(self, expected="0.1.9"):
        update.install_mac("fixture.dmg", self.root, "0.1.8", expected)

    def unchanged(self):
        self.assertEqual(update.mac_identity(self.app), self.original)
        self.assertEqual(update.mac_version(self.app), "0.1.8")
        self.assertFalse(self.slot.parent.exists())

    def test_update_and_explicit_rollback(self):
        self.install()
        self.assertEqual(update.mac_version(self.app), "0.1.9")
        self.assertFalse(self.slot.parent.exists())
        self.original = update.mac_identity(self.app)
        self.payload = "0.1.8"
        update.install_mac("fixture.dmg", self.root, "0.1.9", "0.1.8")
        self.assertEqual(update.mac_version(self.app), "0.1.8")

    def test_mislabeled_installer_never_replaces_current(self):
        self.payload = "0.1.11"
        with self.assertRaisesRegex(ValueError, "Expected Home"):
            self.install()
        self.assertFalse(any(c[-1] == "--smoke-test" for c in self.commands))
        self.unchanged()

    def test_failed_trust_check_stops_before_swap(self):
        for self.fail in ["codesign", "spctl"]:
            with self.assertRaises(subprocess.CalledProcessError):
                self.install()
            self.unchanged()

    def test_failed_smoke_test_restores_previous_app(self):
        self.fail = "--smoke-test"
        with self.assertRaises(subprocess.CalledProcessError):
            self.install()
        self.unchanged()

    def test_post_launch_wrong_version_restores_previous_app(self):
        def change():
            plist = self.app / "Contents/Info.plist"
            data = plistlib.loads(plist.read_bytes())
            data["CFBundleShortVersionString"] = "0.1.11"
            plist.write_bytes(plistlib.dumps(data))
        self.launch = change
        with self.assertRaisesRegex(ValueError, "changed during launch"):
            self.install()
        self.unchanged()

    def test_unsupported_swap_leaves_original_in_place(self):
        with patch.object(update, "exchange_mac", side_effect=OSError("unsupported")):
            with self.assertRaises(OSError):
                self.install()
        self.unchanged()

    def interrupted(self, before=False):
        swap = update.exchange_mac
        def once(first, second):
            if not before and update.mac_identity(first) == self.original:
                return swap(first, second)
            raise OSError("simulated interruption")
        self.fail = "--smoke-test"
        with patch.object(update, "exchange_mac", once):
            if before:
                with patch.object(update, "restore_mac", side_effect=OSError("stop")):
                    with self.assertRaises(OSError):
                        self.install()
            else:
                with self.assertRaisesRegex(OSError, "simulated interruption"):
                    self.install()
        self.fail = None
        self.assertTrue(self.slot.is_dir())

    def test_interrupted_before_exchange_does_not_install_candidate(self):
        self.interrupted(before=True)
        with patch("builtins.print"):
            update.recover_mac(self.root)
        self.unchanged()

    def test_failed_reverse_swap_keeps_both_and_allows_recovery(self):
        self.interrupted()
        self.assertEqual(update.mac_identity(self.slot), self.original)
        with self.assertRaisesRegex(ValueError, "Interrupted"):
            self.install()
        self.fail = "spctl"
        with self.assertRaises(subprocess.CalledProcessError):
            update.recover_mac(self.root)
        self.assertEqual(update.mac_identity(self.slot), self.original)
        self.fail = None
        with patch("builtins.print"):
            update.recover_mac(self.root)
        self.unchanged()
        saved, = self.root.glob(".crux-home-inspect-*/interrupted/*.app")
        self.assertEqual(update.mac_version(saved), "0.1.9")

    def test_changed_installation_preserves_both(self):
        self.interrupted()
        self.app.rename(self.root / "moved")
        fixture(self.app, "0.1.12")
        with self.assertRaisesRegex(ValueError, "changed since interruption"):
            update.recover_mac(self.root)
        self.assertEqual(update.mac_version(self.app), "0.1.12")
        self.assertEqual(update.mac_identity(self.slot), self.original)

    def test_explicit_recovery_needs_no_download(self):
        self.interrupted()
        self.commands.clear()
        with (patch.object(update.platform, "system", return_value="Darwin"),
              patch.object(update.platform, "machine", return_value="arm64"),
              patch.object(update.Path, "home", return_value=self.root.parent),
              patch.object(sys, "argv", ["home_update.py", "recover"]),
              patch("builtins.print")):
            update.main()
        self.assertEqual([c[0] for c in self.commands], ["codesign", "spctl"])
        self.unchanged()

    def test_symlink_destination_keeps_the_other_app_untouched(self):
        real = self.root / "real"
        self.app.rename(real)
        self.app.symlink_to(real, target_is_directory=True)
        with self.assertRaises(ValueError):
            self.install()
        self.assertEqual(update.mac_identity(real), self.original)

    def test_serializes_updates(self):
        with update.mac_lock(self.root):
            with self.assertRaises(BlockingIOError):
                self.install()
        self.unchanged()

    @unittest.skipUnless(sys.platform == "darwin", "Darwin swap and process interruption")
    def test_kill_after_exchange_and_recover(self):
        # This child uses an isolated directory. Simulate termination without
        # running Python cleanup or invoking any real installer or app.
        child = """
import os, sys
from pathlib import Path
from unittest.mock import patch
import home_update as update
from test_mac_recovery import fixture
def run(*args):
    if args[0] == "ditto":
        fixture(args[2], "0.1.9")
    if args[-1] == "--smoke-test":
        os._exit(87)
with patch.object(update, "run", side_effect=run):
    update.install_mac("fixture.dmg", Path(sys.argv[1]), "0.1.8", "0.1.9")
"""
        result = subprocess.run([sys.executable, "-B", "-c", child, self.root],
                                cwd=Path(__file__).parent, timeout=30)
        self.assertEqual(result.returncode, 87)
        self.assertEqual(update.mac_identity(self.slot), self.original)
        with patch("builtins.print"):
            update.recover_mac(self.root)
        self.unchanged()
