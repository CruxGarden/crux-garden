"""Check isolation and both UI assertions without accessing a physical disk."""
import contextlib
from pathlib import Path
import runpy
import tempfile
import unittest
from unittest.mock import Mock, patch


class InstalledHome(unittest.TestCase):
    def exercise(self, failure=None):
        here = Path(__file__).resolve().parent
        check = runpy.run_path(str(here / "test-installed-home"))["check"]
        stock = (here.parent / "poc/home.ks").read_bytes()
        calls = []
        with tempfile.TemporaryDirectory() as scratch, contextlib.chdir(scratch):
            Path("home.ks").write_bytes(stock if failure != "media" else b"unknown")

            @contextlib.contextmanager
            def vm(phase, args):
                calls.append((phase, args))
                proc = Mock()
                proc.poll.return_value = None
                proc.wait.return_value = 0
                yield proc, None

            def verify(phase, *_):
                if phase == failure:
                    raise RuntimeError(phase)

            keys = Mock()
            with patch.dict(check.__globals__, dict(
                vm=vm, run=Mock(), wait_for_screen=verify, screen=Mock(), monitor=Mock(),
                time=Mock(), iso="test.iso", stock=stock, press=keys
            )):
                check()
            self.assertEqual([phase for phase, _ in calls], ["interactive", "first", "second"])
            self.assertIn("file=test.iso,if=none,id=media,format=raw,readonly=on", calls[0][1])
            self.assertEqual(calls[1][1], [])
            self.assertEqual(calls[2][1], [])
            self.assertEqual(sum(call.args == ("f12",) for call in keys.call_args_list), 2)

    def test_interactive_install_then_two_disk_boots(self):
        self.exercise()

    def test_reject_wrong_media_or_missing_screen(self):
        for phase in ("media", "selection", "partition", "install", "first", "second"):
            with self.subTest(phase=phase), self.assertRaises(RuntimeError):
                self.exercise(phase)


if __name__ == "__main__":
    unittest.main()
