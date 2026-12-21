"""Check the VM harness without starting a VM or touching any disk devices."""
import contextlib
from pathlib import Path
import runpy
import subprocess
import tempfile
import unittest
from unittest.mock import Mock, patch


class InstalledHome(unittest.TestCase):
    def exercise(self, *, repeated=False, missing=False, wrong_cpu=False):
        here = Path(__file__).resolve().parent
        check = runpy.run_path(str(here / "test-installed-home"))["check"]
        stock = (here.parent / "poc/home.ks").read_bytes()
        calls = []
        with tempfile.TemporaryDirectory() as scratch, contextlib.chdir(scratch):
            Path("home.ks").write_bytes(stock)

            @contextlib.contextmanager
            def vm(phase, args):
                calls.append((phase, args))
                log = Path(phase + ".log")
                if phase in ("first", "second"):
                    token = "a" if repeated or phase == "first" else "b"
                    arch = "aarch64" if wrong_cpu else "x86_64"
                    log.write_text("VM_BOOT x86_64 " + token * 36 + "\n" +
                                   ("VM_HOME_FAILED" if missing else f"VM_HOME_READY {arch} 321"))
                proc = Mock()
                proc.poll.return_value = 0 if phase == "install" else None
                proc.wait.return_value = 0
                yield proc, log

            with patch.dict(check.__globals__, dict(
                vm=vm, run=Mock(), wait_for_screen=Mock(), screen=Mock(), monitor=Mock(),
                time=Mock(), iso="test.iso", port="ttyS0", label="TEST", cpu="x86_64", stock=stock
            )):
                check()
            self.assertEqual([phase for phase, _ in calls], ["interactive", "install", "first", "second"])
            self.assertNotIn("answers.iso", " ".join(calls[0][1]))
            self.assertIn("file=test.iso,if=none,id=media,format=raw,readonly=on", calls[1][1])
            self.assertIn("file=answers.iso,if=none,id=answers,format=raw,readonly=on", calls[1][1])
            self.assertEqual(calls[2][1], [])
            self.assertEqual(calls[3][1], [])
            answers = Path("ks.cfg").read_text()
            self.assertIn("ignoredisk --only-use=vda", answers)
            self.assertIn("rootpw --lock", answers)
            self.assertNotIn("@PORT@", answers)
            script = answers.split("<<'CHECK'\n")[1].split("\nCHECK\n")[0]
            subprocess.run(["bash", "-n"], input=script, text=True, check=True)

    def test_uses_separate_readonly_answers_then_detaches_media(self):
        self.exercise()

    def test_requires_two_independent_boot_ids(self):
        with self.assertRaisesRegex(RuntimeError, "second"):
            self.exercise(repeated=True)

    def test_no_ready_marker_or_wrong_architecture(self):
        for opts in (dict(missing=True), dict(wrong_cpu=True)):
            with self.assertRaisesRegex(RuntimeError, "first"):
                self.exercise(**opts)


if __name__ == "__main__":
    unittest.main()
