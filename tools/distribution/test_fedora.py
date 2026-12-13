from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import json
import fedora

SHA = 'c' * 40


def metadata(product):
    return dict(head_repository=dict(full_name=fedora.REPO), head_sha=SHA, head_branch='main',
                path='.github/workflows/' + fedora.WORKFLOWS[product], event='push',
                status='completed', conclusion='success', run_number=37)


class FedoraTests(unittest.TestCase):
    def test_wrong_run(self):
        for key, value in [('head_branch', 'codex/other'), ('head_sha', 'b' * 40),
                           ('event', 'pull_request'), ('conclusion', 'failure'),
                           ('status', 'pending'), ('path', 'another.yml'), ('run_number', 0),
                           ('head_repository', {'full_name': 'fork/example'})]:
            with self.subTest(key=key), self.assertRaises(ValueError):
                fedora.validate_run({**metadata('home'), key: value}, 'home', SHA)

    def test_checked_packages(self):
        def download(cmd, check):
            folder = cmd[-1]
            folder.mkdir(parents=True)
            if folder.name == 'src':
                (folder / 'Home-sources.tar.gz').write_bytes(b'kit')
                return
            rpm = folder / f'crux-garden-{folder.parent.name}-preview-0.1.37-{folder.name}.rpm'
            rpm.write_bytes(b'example rpm')
            (folder / 'SOURCE').write_text(SHA)
            (folder / 'SHA256SUMS').write_text(f'{fedora.digest(rpm)}  ./{rpm.name}\n')

        with tempfile.TemporaryDirectory() as tmp, patch.object(
                fedora.subprocess, 'check_output', side_effect=[
                    json.dumps(metadata(p)) for p in ('home', 'installer')]), patch.object(
                    fedora.subprocess, 'run', side_effect=download):
            root = Path(tmp)
            fedora.assemble(root, SHA, ['1', '2'])
            self.assertEqual(len(list((root / 'release').glob('*.rpm'))), 4)
            self.assertEqual(len((root / 'release/SHA256SUMS').read_text().splitlines()), 7)
            folder = root / 'home/x86_64'
            for version, arch in [('0.1.36', 'x86_64'), ('0.1.37', 'aarch64')]:
                with self.assertRaises(ValueError):
                    fedora.stage(folder, 'home', version, arch, SHA, root)
            next(folder.glob('*.rpm')).write_bytes(b'changed')
            with self.assertRaisesRegex(ValueError, 'checksum'):
                fedora.stage(folder, 'home', '0.1.37', 'x86_64', SHA, root)


if __name__ == '__main__':
    unittest.main()
