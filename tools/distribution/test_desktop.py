from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import desktop


class Updates(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.app = desktop.Launcher("home", self.root, 33)
        self.app.state.update(enabled=True, checked=desktop.time.time())

    def stage(self):
        def extract(folder, *args):
            exe = folder / "usr/bin/crux-home"
            exe.parent.mkdir(parents=True)
            exe.write_bytes(b"test")
            exe.chmod(0o700)
            return desktop.inventory(folder)

        with patch.object(desktop, "candidate", return_value=("fedora-preview-3", "file", 4, 35)), \
             patch.object(desktop, "unpack", side_effect=extract):
            self.app.check()

    def test_later_and_recovery(self):
        self.stage()
        with patch.object(desktop, "dialog", side_effect=[False, True, True]), \
             patch.object(self.app, "run", side_effect=[True, False, True]) as run:
            self.app.launch()
            self.assertEqual(self.app.state["pending"], 35)
            self.app.launch()
            self.assertEqual([c.args[0] for c in run.call_args_list], [33, 35, 33])
        self.assertEqual(self.app.state["active"], 33)
        self.assertNotIn("pending", self.app.state)
        with patch.object(desktop, "candidate", return_value=("fedora-preview-2", "file", 4, 34)), \
             patch.object(desktop, "unpack") as extract:
            self.app.check()
            extract.assert_not_called()

    def test_interrupted_first_run(self):
        self.stage()
        with patch.object(desktop, "dialog", return_value=True), \
             patch.object(self.app, "run", side_effect=KeyboardInterrupt):
            with self.assertRaises(KeyboardInterrupt):
                self.app.launch()
        app = desktop.Launcher("home", self.root, 33)
        with patch.object(desktop, "dialog"), patch.object(app, "run", return_value=True) as run:
            app.launch()
            run.assert_called_once_with(33)
        self.assertNotIn("trial", app.state)

    def test_explicit_system_package_wins(self):
        self.stage()
        app = desktop.Launcher("home", self.root, 37)
        self.assertEqual(app.state["active"], 37)
        self.assertNotIn("pending", app.state)

    def test_no_trust_no_extraction(self):
        with patch.object(desktop, "fetch", side_effect=[b'{"sha":"' + b"a"*40 + b'"}', b"rpm",
                                                        b'{"attestations":[]}']), \
             patch.object(desktop.subprocess, "check_output") as command:
            with self.assertRaises(ValueError):
                desktop.unpack(self.root, "home", "fedora-preview-3", "bad.rpm", 3, 35)
            command.assert_not_called()

    def test_offline_manual_and_daily_check(self):
        self.app.state["checked"] = 0
        with patch.object(desktop, "candidate", side_effect=OSError("offline")) as fetch, \
             patch.object(self.app, "run", return_value=True):
            self.app.state["enabled"] = False
            self.app.launch()
            fetch.assert_not_called()
            self.app.state["enabled"] = True
            self.app.launch()
            fetch.assert_called_once()
            self.assertEqual(self.app.state["active"], 33)


if __name__ == "__main__":
    unittest.main()
