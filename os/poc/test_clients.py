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
                self.assertIn('-DHOME_DROPBOX_APP_KEY=' + dropbox, args)
                self.assertIn('-DHOME_ONEDRIVE_CLIENT_ID=' + microsoft, args)

    def test_release_cannot_silently_hide_a_connector(self):
        for args in [('', ''), (DROPBOX, ''), ('', MICROSOFT)]:
            result = self.pack(*args, required=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertEqual(result.stdout, b'')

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
