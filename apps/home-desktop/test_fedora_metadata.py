"""Exercise the Fedora packaging preflight with only shell functions."""
from pathlib import Path
import subprocess
import tempfile
import unittest


class FedoraMetadata(unittest.TestCase):
    def run_stage(self, failures, transaction):
        script = Path(__file__).with_name("check-fedora").read_text().split("package() {")[0]
        doubles = """
sleep() { echo "wait $1"; }
dnf() {
    [[ " $* " == *" --setopt=updates.skip_if_unavailable=False "* ]] || return 99
    case " $* " in
        *" --refresh makecache ")
            echo metadata
            if (( failures > 0 )); then failures=$((failures-1)); return 19; fi ;;
        *" install "*) echo install; return "$transaction" ;;
        *) return 98 ;;
    esac
}
"""
        with tempfile.TemporaryDirectory() as scratch:
            result = subprocess.run(
                ["/bin/bash", "-c", doubles + script],
                cwd=scratch, capture_output=True, text=True, timeout=5,
                env={"PATH": scratch, "failures": str(failures), "transaction": str(transaction)}
            )
        return result.returncode, result.stdout.splitlines()

    def test_refresh(self):
        self.assertEqual(self.run_stage(0, 0), (0, ["metadata", "install"]))
        self.assertEqual(self.run_stage(2, 0), (0, [
            "metadata", "wait 10", "metadata", "wait 30", "metadata", "install"
        ]))

    def test_fail_closed(self):
        self.assertEqual(self.run_stage(3, 0), (19, [
            "metadata", "wait 10", "metadata", "wait 30", "metadata"
        ]))
        self.assertEqual(self.run_stage(0, 23), (23, ["metadata", "install"]))
