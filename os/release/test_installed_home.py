"""Check isolation and both UI assertions without accessing a physical disk."""
import contextlib
from pathlib import Path
import runpy
import tempfile
import unittest
from unittest.mock import Mock, patch


class InstalledHome(unittest.TestCase):
    def exercise(self, failure=None, welcome=False):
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

            def text(name):
                return "Welcome to Crux Garden\nExplore Home" if welcome and name == "first-desktop" else "Home"

            keys = Mock()
            with patch.dict(check.__globals__, dict(
                vm=vm, run=Mock(), wait_for_screen=verify, screen=Mock(), monitor=Mock(),
                time=Mock(), iso="test.iso", stock=stock, press=keys, screen_text=text
            )):
                check()
            self.assertEqual([phase for phase, _ in calls], ["interactive", "first", "second"])
            self.assertIn("file=test.iso,if=none,id=media,format=raw,readonly=on", calls[0][1])
            self.assertEqual(calls[1][1], [])
            self.assertEqual(calls[2][1], [])
            self.assertEqual(sum(call.args == ("f12",) for call in keys.call_args_list), 2)

            disk_keys = [event.args[0] for event in keys.call_args_list if event.args[0] in ("esc", "f12")]
            self.assertEqual(disk_keys, (["esc"] if welcome else []) + ["f12", "esc"] * 2)

    def test_inactive_display_reports_only_serial_milestones(self):
        wait = runpy.run_path(str(Path(__file__).with_name("test-installed-home")))["wait_for_screen"]
        with tempfile.TemporaryDirectory() as scratch:
            Path(scratch, "interactive.log").write_bytes(b"UEFI boot\\nprivate fixture\\nEFI stub")
            proc = Mock()
            proc.poll.return_value = None
            clock = Mock()
            clock.monotonic.side_effect = [0, 1, 10]
            with patch.dict(wait.__globals__, dict(
                    evidence=Path(scratch), time=clock, screen=Mock(),
                    screen_text=Mock(return_value="Display output is not active."))), \
                    patch("builtins.print") as output:
                with self.assertRaisesRegex(RuntimeError, "Could not verify installer"):
                    wait("installer", proc, "Installation Destination", 5)
                self.assertEqual(output.call_args.args[1], ["UEFI", "EFI stub"])
                self.assertNotIn("private fixture", str(output.call_args_list))

    def test_arm_software_emulation_only(self):
        cpu = runpy.run_path(str(Path(__file__).with_name("test-installed-home")))["virtual_cpu"]
        for arch in ("x86_64", "aarch64"):
            self.assertEqual(cpu(arch, True), "host")
        self.assertEqual(cpu("x86_64", False), "max")
        self.assertEqual(cpu("aarch64", False), "cortex-a72")

    def test_first_run_guide_requires_dismissal_before_system_menu(self):
        self.exercise(welcome=True)
        with self.assertRaises(RuntimeError):
            self.exercise("first", welcome=True)

    def test_interactive_install_then_two_disk_boots(self):
        self.exercise()

    def test_reject_wrong_media_or_missing_screen(self):
        for phase in ("media", "selection", "partition", "install", "first", "second"):
            with self.subTest(phase=phase), self.assertRaises(RuntimeError):
                self.exercise(phase)


if __name__ == "__main__":
    unittest.main()
