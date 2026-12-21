"""Exercise the image's profile checks without a real console or account."""
import importlib.util
import os
from pathlib import Path
import subprocess
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('crux_check_profile', HERE / 'check_profile.py')
probe = importlib.util.module_from_spec(spec)
spec.loader.exec_module(probe)


class ProfileTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.home = self.root / 'greetd'
        self.home.mkdir(mode=0o700)

    def test_service_uses_new_private_directory_and_preserves_existing_data(self):
        path = probe.prepare(self.home, os.getuid())
        self.assertEqual(path, self.home / '.local/share/Crux Garden Home')
        self.assertEqual(path.stat().st_mode & 0o777, 0o700)
        previous = path / 'Home-v1'
        previous.mkdir()
        (previous / 'original').write_bytes(b'existing')
        with self.assertRaises(FileExistsError):
            probe.prepare(self.home, os.getuid())
        self.assertEqual((previous / 'original').read_bytes(), b'existing')

    def test_reject_shared_root_wrong_owner_and_redirects(self):
        with self.assertRaises(ValueError):
            probe.prepare(self.home, os.getuid()+1)
        self.home.chmod(0o755)
        with self.assertRaises(ValueError):
            probe.prepare(self.home, os.getuid())
        self.home.chmod(0o700)
        other = self.root / 'other'
        other.mkdir()
        (self.home / '.local').symlink_to(other, target_is_directory=True)
        with self.assertRaises(ValueError):
            probe.prepare(self.home, os.getuid())
        self.assertFalse(list(other.iterdir()))

    def test_probe_cannot_inherit_a_different_profile(self):
        account = SimpleNamespace(pw_name='greetd', pw_dir='/var/lib/greetd')
        with patch.object(probe.pwd, 'getpwuid', return_value=account), \
             patch.object(os, 'geteuid', return_value=42), patch.object(os, 'umask') as umask, \
             patch.object(probe, 'prepare', return_value=self.home) as prepare, \
             patch.object(os, 'execve') as launch:
            probe.main()
            umask.assert_called_once_with(0o077)
            prepare.assert_called_once_with(Path(account.pw_dir), 42)
            binary, args, env = launch.call_args.args
            self.assertEqual(binary, '/usr/libexec/crux-home/gyro')
            self.assertEqual(args, [binary, '--check-home-service'])
            self.assertEqual(env['HOME'], account.pw_dir)
            self.assertEqual(env['TMPDIR'], str(self.home))
            self.assertNotIn('XDG_DATA_HOME', env)
            for uid, name, home in [(0, 'greetd', account.pw_dir), (42, 'owner', account.pw_dir),
                                    (42, 'greetd', '/tmp')]:
                account.pw_name, account.pw_dir = name, home
                with patch.object(os, 'geteuid', return_value=uid), self.assertRaises(SystemExit):
                    probe.main()
            launch.assert_called_once()

    def test_image_provisions_and_launches_private_storage(self):
        rules = (HERE / 'update/crux-os.conf').read_text().splitlines()
        self.assertIn('d /var/lib/greetd 0700 greetd greetd -', rules)
        self.assertIn('d /run/crux-os 0755 greetd greetd -', rules)
        # Run just the app branch with a generated executable and an open mask.
        source = (HERE / 'session').read_text()
        self.assertIn('cd /usr/libexec/crux-home', source)
        script = source.replace('cd /usr/libexec/crux-home', 'cd .')
        app = self.root / 'gyro'
        app.write_text('#!/bin/bash\nmkdir Home-v1\ntouch Home-v1/files.db\n')
        app.chmod(0o700)
        subprocess.run(['bash', '-c', 'umask 000\n' + script, 'session', 'app'], check=True,
                       cwd=self.root, env={'PATH': os.defpath})
        directory = self.root / 'Home-v1'
        self.assertEqual(directory.stat().st_mode & 0o777, 0o700)
        self.assertEqual((directory / 'files.db').stat().st_mode & 0o777, 0o600)


if __name__ == '__main__':
    unittest.main()
