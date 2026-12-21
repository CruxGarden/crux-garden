"""Exercise the common TV build inputs without invoking a compiler or provider."""
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest


HERE = Path(__file__).resolve().parent
DROPBOX = 'synthetic-public-key'
MICROSOFT = 'abcd1234-5678-90AB-cdef-1234567890ab'


class Clients(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.kit = Path(tmp.name)
        self.data = self.kit / 'os/migrate-clients.txt'
        self.scripts = self.kit / 'os/poc'
        self.scripts.mkdir(parents=True)
        for script in ('compile', 'migrate-clients'):
            shutil.copy(HERE / script, self.scripts)
        # Stop after capturing the first, configuration-only invocation.
        cmake = self.kit / 'cmake'
        cmake.write_text('#!/bin/bash\nprintf "%s\\n" "$@" > arguments\nexit 19\n')
        cmake.chmod(0o700)
        self.env = {'PATH': str(self.kit) + os.pathsep + os.defpath}

    def pack(self, dropbox='', microsoft='', required=False):
        return subprocess.run(['bash', '-euo', 'pipefail', '-c',
                               'source os/poc/migrate-clients; write_migrate_clients'],
                              cwd=self.kit, capture_output=True, env={
                                  **self.env, 'HOME_DROPBOX_APP_KEY': dropbox,
                                  'HOME_ONEDRIVE_CLIENT_ID': microsoft,
                                  'REQUIRE_MIGRATE_CLIENTS': str(required).lower(),
                                  'DROPBOX_APP_SECRET': 'private', 'OPENAI_API_KEY': 'private'})

    def configure(self, **env):
        return subprocess.run(['bash', 'os/poc/compile', str(self.kit)], cwd=self.kit,
                              env={**self.env, **env}, capture_output=True)

    def test_clean_guest_receives_exact_public_pair(self):
        for dropbox in ('', DROPBOX):
            for microsoft in ('', MICROSOFT):
                result = self.pack(dropbox, microsoft, bool(dropbox and microsoft))
                self.assertEqual(result.returncode, 0)
                self.assertEqual(result.stdout, f'{dropbox}\n{microsoft}\n'.encode())
                self.data.write_bytes(result.stdout)
                self.assertEqual(self.configure().returncode, 19)
                args = (self.kit / 'arguments').read_text().splitlines()
                self.assertIn('-DHOME_SERVICE=ON', args)
                self.assertIn('-DHOME_DROPBOX_APP_KEY=' + dropbox, args)
                self.assertIn('-DHOME_ONEDRIVE_CLIENT_ID=' + microsoft, args)

    def test_release_cannot_silently_hide_a_connector(self):
        for args in [('', ''), (DROPBOX, ''), ('', MICROSOFT)]:
            result = self.pack(*args, required=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertEqual(result.stdout, b'')

    def test_device_import_failure_stops_packaging(self):
        # Exercise the shared ARM and x86 builder without creating an image.
        (self.kit / 'cmake').write_text('#!/bin/bash\nexit 0\n')
        (self.kit / 'out').mkdir()
        (self.kit / 'runtime').mkdir()
        (self.kit / 'runtime/home.cjs').write_text('fixture')
        gyro = self.kit / 'payload/usr/libexec/crux-home/gyro'
        gyro.parent.mkdir(parents=True)
        gyro.write_text('''#!/bin/bash
echo "$@" >> probes
if [[ " $* " == *" --check-transfer-resume "* ]]; then exit 238; fi
''')
        gyro.chmod(0o700)
        result = self.configure()
        self.assertEqual(result.returncode, 238, result.stderr)
        probes = (self.kit / 'probes').read_text().splitlines()
        self.assertEqual(probes[0], '--check-home-service')
        self.assertEqual(set(probes[1].split()), {
            '--check-home-navigation', '--check-transfer-resume', '--check-document-reader',
            '--ai-off', '--silent'})

    def test_final_image_requires_home_service_as_console_user(self):
        # Stub the host deadline. Never launch a container from a recipe test.
        timeout = self.kit / 'timeout'
        timeout.write_text('''#!/bin/bash
echo "$@" >> probes
if [[ "${!#}" == - ]]; then cat > profile.py; exit 43; fi
''')
        timeout.chmod(0o700)
        for arch in ('amd64', 'arm64'):
            result = subprocess.run(['bash', HERE / 'check-image', arch, 'fixture'],
                                    cwd=self.kit, env=self.env, capture_output=True)
            self.assertEqual(result.returncode, 43, result.stderr)
            startup, probe = (self.kit / 'probes').read_text().splitlines()[-2:]
            self.assertIn(f'--arch {arch} --network=none --user greetd ', startup)
            self.assertTrue(startup.endswith('/gyro fixture --check-startup --check-home-navigation --ai-off --silent'))
            self.assertIn(f'--arch {arch} ', probe)
            self.assertIn('--network=none ', probe)
            self.assertIn('--user greetd ', probe)
            self.assertNotIn('HOME=/tmp', probe)
            self.assertTrue(probe.endswith('-i --entrypoint /usr/bin/python3 fixture -IB -'))
            self.assertEqual((self.kit / 'profile.py').read_bytes(), (HERE / 'check_profile.py').read_bytes())

    def test_reject_malformed_inputs_without_echoing_them(self):
        for args in [('never print', MICROSOFT), ('x' * 257, MICROSOFT),
                     ('bad\nvalue', MICROSOFT), (DROPBOX, MICROSOFT.replace('a', 'x')),
                     (DROPBOX, MICROSOFT + ';more')]:
            result = self.pack(*args)
            self.assertNotEqual(result.returncode, 0)
            self.assertEqual(result.stdout, b'')
            for value in args:
                self.assertNotIn(value.encode(), result.stderr)

    def test_damaged_manifest_stops_before_cmake(self):
        good = self.pack(DROPBOX, MICROSOFT).stdout
        for data in (good[:-1], good + b'extra\n', b'\0' + good, b'$(touch executed)\n\n'):
            self.data.write_bytes(data)
            self.assertNotIn(self.configure().returncode, (0, 19))
            self.assertFalse((self.kit / 'executed').exists())
            self.assertFalse((self.kit / 'arguments').exists())

    def test_direct_build_without_manifest(self):
        self.assertEqual(self.configure(HOME_DROPBOX_APP_KEY=DROPBOX).returncode, 19)
        self.assertIn('-DHOME_DROPBOX_APP_KEY=' + DROPBOX, (self.kit / 'arguments').read_text())


if __name__ == '__main__':
    unittest.main()
