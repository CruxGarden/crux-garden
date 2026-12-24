"""Exercise the Fedora dependency layer without Docker, packages or a network."""
from pathlib import Path
import subprocess
import tempfile
import unittest


RECIPE = Path(__file__).with_name('Containerfile.test').read_text().replace('\\\n', ' ')
DEPENDENCIES = next(line[4:] for line in RECIPE.splitlines() if line.startswith('RUN '))

# Only shell builtins and these two functions are available in the empty directory.
DOUBLES = '''
sleep() { echo "wait $1"; }
dnf() {
    case " $* " in
        *" clean all ") echo clean; return 0 ;;
    esac
    case " $* " in
        *" --setopt=updates.skip_if_unavailable=False "*) ;;
        *) echo 'updates not required'; return 1 ;;
    esac
    case " $* " in
        *" --refresh makecache ")
            echo refresh
            if [ "$failures" -gt 0 ]; then
                failures=$((failures - 1))
                return 17
            fi ;;
        *" install "*) echo install; return "$install_status" ;;
        *) return 1 ;;
    esac
}
'''


class FedoraDependencies(unittest.TestCase):
    def build(self, failures=0, install_status=0):
        with tempfile.TemporaryDirectory() as scratch:
            result = subprocess.run(['/bin/sh', '-c', DOUBLES + DEPENDENCIES], cwd=scratch,
                                    env={'PATH': scratch, 'failures': str(failures),
                                         'install_status': str(install_status)},
                                    capture_output=True, text=True, timeout=5)
        return result.returncode, result.stdout.splitlines()

    def test_healthy_repository_needs_no_wait(self):
        self.assertEqual(self.build(), (0, ['refresh', 'install', 'clean']))

    def test_transient_metadata_failure_recovers(self):
        self.assertEqual(self.build(2), (0, ['refresh', 'wait 5', 'refresh', 'wait 15',
                                            'refresh', 'install', 'clean']))

    def test_persistent_failure_stops_before_install(self):
        self.assertEqual(self.build(4), (17, ['refresh', 'wait 5', 'refresh', 'wait 15', 'refresh']))

    def test_failed_transaction_is_never_replayed(self):
        self.assertEqual(self.build(install_status=23), (23, ['refresh', 'install']))


if __name__ == '__main__':
    unittest.main()
