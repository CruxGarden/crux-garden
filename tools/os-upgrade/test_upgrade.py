"""The baseline predates profiles. A locked upgrade must not report success."""
import contextlib
from io import StringIO
from pathlib import Path
import runpy
import tempfile
import unittest
from unittest.mock import Mock, call, patch

import host


def exercise_guest(client):
    load = runpy.run_path
    with patch.object(Path, "read_text", return_value="500"), patch.object(
            runpy, "run_path", return_value={"status": Mock(), "digest": Mock(), **client}):
        wait = load(str(Path(__file__).with_name("guest.py")))["wait_ready"]
    output = StringIO()
    with contextlib.redirect_stdout(output), patch.object(Path, "is_dir", return_value=True), \
            patch("time.sleep"):
        wait()
    return output.getvalue()


class Upgrade(unittest.TestCase):
    def test_original_disk(self):
        ready = Mock(side_effect=[set(), {"1"}])
        self.assertEqual(exercise_guest({"ready_processes": ready}), "")
        self.assertEqual(ready.call_count, 2)

    def test_picker_needs_an_unlocked_frame(self):
        signals = Mock(side_effect=[(set(), set()), (set(), {"1"}), (set(), {"1"}), ({"2"}, set())])
        self.assertEqual(exercise_guest({"console_signals": signals}), "CG profile required\n")
        self.assertEqual(signals.call_count, 4)

    def test_installed_updater_signals(self):
        script = Path(__file__).resolve().parents[2] / "os/poc/update/crux_update.py"
        client = runpy.run_path(str(script))
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            locked = root / "locked-7"
            locked.touch()
            (root / "ready-7").touch()
            def processes(*args, **kwargs):
                if calls.call_count == 2:
                    locked.unlink()
                return Mock(returncode=0, stdout="7\n")

            with patch.dict(client["console_signals"].__globals__, READY_DIR=root), \
                    patch("subprocess.run", side_effect=processes) as calls:
                self.assertEqual(exercise_guest(client), "CG profile required\n")
                self.assertEqual(calls.call_count, 2)

    def test_lock_alone_never_passes(self):
        with self.assertRaisesRegex(RuntimeError, "No running Home"):
            exercise_guest({"console_signals": lambda: (set(), {"1"})})

    def test_remote_only_once_on_confirm(self):
        self.check_remote(new_profile=True)

    def test_upgrade_without_profiles_opens_menu_directly(self):
        self.check_remote(new_profile=False)

    def check_remote(self, new_profile):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            image = root / "upgrade.iso"
            image.touch()
            process = Mock()
            process.poll.side_effect = [None] * 5 + [1]
            process.wait.return_value = 0

            @contextlib.contextmanager
            def vm(phase, args):
                log = root / (phase + ".log")
                confirm = b"CG profile required" if new_profile else b"CG confirmed"
                log.write_bytes(b"CG staged" if phase == "stage" else confirm)
                yield process, None

            log = root / "confirm.log"
            def advance(_):
                if sleep.call_count == 2:
                    log.write_bytes(b"CG profile required\nCG confirmed")

            enter, press, screen = Mock(), Mock(), Mock()
            with patch.dict(host.os.environ, CHECK_UPGRADE_SEQUENCE="500", CHECK_UPGRADE_ISO=str(image)), \
                    patch.object(host.time, "sleep", side_effect=advance) as sleep:
                host.exercise(dict(cpu="x86_64", evidence=root, install=Mock(), vm=vm, monitor=Mock(),
                                   press=press, enter_profile=enter, wait_for_screen=screen))
            if not new_profile:
                enter.assert_not_called()
                press.assert_called_once_with("f12")
                self.assertEqual(screen.call_args.args[0], "upgraded")
                return
            enter.assert_called_once()
            saved, expect, remote = enter.call_args.args
            self.assertFalse(saved)
            self.assertIs(remote, press)
            expect("profile-create", "PIN", timeout=180)
            screen.assert_called_with("profile-create", process, "PIN", 180)
            self.assertEqual(press.call_args_list, [call("esc"), call("f12")])
            welcome, menu = screen.call_args_list[:2]
            self.assertEqual(welcome.args[0], "profile-welcome")
            self.assertRegex("Welcome\nExplore Home", welcome.args[2])
            self.assertEqual(menu.args[0], "upgraded")
            self.assertRegex("F8 Performance", menu.args[2])
            self.assertNotRegex("Welcome\nExplore Home", menu.args[2])
