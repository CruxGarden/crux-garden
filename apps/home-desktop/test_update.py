import hashlib
import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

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

    def test_failed_mac_smoke_test_restores_previous_app(self):
        app = self.root / "Crux Garden Home.app"
        app.mkdir()
        (app / "test").write_text("original")

        def fake(*args):
            if args[0] == "ditto":
                args[2].mkdir()
                (args[2] / "test").write_text("new")
            if args[-1] == "--smoke-test":
                self.assertEqual((app / "test").read_text(), "new")
                raise subprocess.CalledProcessError(1, "smoke-test")

        with patch.object(update, "run", side_effect=fake):
            self.assertRaises(subprocess.CalledProcessError, update.install_mac, "fixture.dmg", self.root)
        self.assertEqual((app / "test").read_text(), "original")
