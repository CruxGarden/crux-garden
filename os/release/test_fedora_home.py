"""Exercise the native runner contract without Podman, downloads or OS media."""
import json
import os
from pathlib import Path
import runpy
import shutil
import subprocess
import tarfile
import tempfile
import unittest

HERE = Path(__file__).resolve().parent
POC = HERE.parent / 'poc'
REPORT = runpy.run_path(str(POC / 'test_clients.py'))['MEDIA_REPORT']


class FedoraPackage(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        kit = self.root / 'kit'
        (kit / 'os/poc').mkdir(parents=True)
        (kit / 'os/migrate-clients.txt').write_text('\n\n')
        for name in ('Containerfile.deps', 'session', 'check-image', 'video-sample',
                     'check_readiness.py', 'check_profile.py', 'bluetooth.py', 'approve-client'):
            shutil.copy(POC / name, kit / 'os/poc')
        (kit / 'os/poc/tests/bluetooth').mkdir(parents=True)
        shutil.copy(POC / 'tests/bluetooth/check', kit / 'os/poc/tests/bluetooth')
        (kit / 'os/poc/tests/tv-install').mkdir()
        for name in ('check', 'confirm.cpp'):
            shutil.copy(POC / 'tests/tv-install' / name, kit / 'os/poc/tests/tv-install')
        view = Path('apps/home-desktop/garden-view')
        (kit / view).mkdir(parents=True)
        for name in ('TvApproval.h', 'TvClients.h', 'HeroicLibrary.h', 'SteamLibrary.h'):
            shutil.copy(POC.parents[1] / view / name, kit / view)
        for arch in ('x64', 'arm64'):
            addon = kit / f'runtime/node_modules/better-sqlite3/prebuilds/linux-{arch}.node'
            addon.parent.mkdir(parents=True, exist_ok=True)
            addon.write_bytes(b'fixture')
        script = kit / 'apps/home-desktop/tests/local-chat.py'
        script.parent.mkdir(parents=True)
        script.touch()
        with tarfile.open(self.root / 'kit.tar.gz', 'w:gz') as archive:
            archive.add(kit, arcname='.')
        self.stub('uname', 'echo "Linux $CPU"')
        self.stub('timeout', 'shift; exec "$@"')
        self.stub('podman', r"""
echo "$*" >> "$LOG"
case "$1" in
  info) echo true ;;
  build)
    file="${!#}/Containerfile"
    ! grep -q '^FROM .*bootc' "$file" || exit 90
    if [[ "$*" == *':home '* ]]; then
      [[ "$*" == *'--network=none --pull=never'* ]]
      grep -q 'systemd-tmpfiles' "$file"
    fi ;;
  image) echo "$ARCH" ;;
  rmi) ;;
  run)
    [[ "$*" == *'--network=none'* ]]
    case "$*" in
      *'os/poc/compile /work'*) mkdir payload ;;
      *'bash -s -- webm'*) cat >/dev/null; echo frames ;;
      *'--check-video-reader'*)
        [[ $(cat) == frames ]]
        echo "$REPORT" ;;
      *'--check-startup'*) echo home-startup-recovery-v3 ;;
      *'--check-wifi'*) echo device-controls-v2 ;;
      *'--check-local-setup --ai-off'*) echo local-setup-disabled-v1 ;;
      *'--check-local-setup --ai-local-only'*) echo local-setup-ready-v1 ;;
      *'--check-readiness'*) echo home-ready-directory-v1; echo home-tv-upgrade-v1 ;;
      *'--lmstudio'*)
        echo gyro-project-controls-v1; echo gyro-offline-copies-v1
        echo gyro-offline-pdf-v1; echo gyro-offline-topic-v1 ;;
      *'bash -s -- tv-install'*)
        [[ "$*" == *'--network=none --read-only '* && "$*" == *'--tmpfs /root:'* ]]
        [[ "$*" == *'--tmpfs /var/lib/flatpak:'* && "$*" != *'-v '* ]]
        grep -q tv-approved-install-v2
        echo tv-approved-install-v2 ;;
      *'/opt/bluetooth.py'*)
        [[ "$*" == *'--cap-drop=ALL --user greetd'* && "$*" != *'-v '* ]]
        grep -q bluetooth-private-bus-v1
        echo bluetooth-private-bus-v1 ;;
      *'python3 '*) echo "$PROFILE" ;;
      *'--check-scene'|*'--check-demo'|*'--check-device') ;;
      *) exit 91 ;;
    esac ;;
  *) exit 92 ;;
esac
""")

    def stub(self, name, script):
        path = self.root / name
        path.write_text('#!/bin/bash\nset -eu\n' + script + '\n')
        path.chmod(0o700)

    def check(self, arch, cpu, profile='home-tv-profile-v2'):
        return subprocess.run(
            ['bash', HERE / 'check-fedora-home', arch, self.root / 'kit.tar.gz'],
            cwd=self.root, capture_output=True, text=True, timeout=20,
            env=dict(PATH=str(self.root) + os.pathsep + os.defpath,
                     LOG=str(self.root / 'log'), TMPDIR=str(self.root),
                     ARCH=arch, CPU=cpu, PROFILE=profile, REPORT=json.dumps(REPORT)))

    def test_both_native_runners_require_the_installed_checks(self):
        for arch, cpu in [('amd64', 'x86_64'), ('arm64', 'aarch64')]:
            result = self.check(arch, cpu)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn('passed on ' + arch, result.stdout)
            failed = self.check(arch, cpu, 'stale')
            self.assertNotEqual(failed.returncode, 0)
            self.assertIn('service restarts', failed.stderr)
            self.assertNotIn('passed on ', failed.stdout)
        self.assertFalse(list(self.root.glob('tmp.*')))

    def test_wrong_runner_stops_before_package_fetch(self):
        self.assertNotEqual(self.check('arm64', 'x86_64').returncode, 0)
        self.assertFalse((self.root / 'log').exists())


if __name__ == '__main__':
    unittest.main()
