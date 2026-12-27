import plistlib
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from check_mac_target import check, minimum, version


class MacTargetTest(unittest.TestCase):
    def test_old_and_new_load_commands(self):
        old = 'cmd LC_VERSION_MIN_MACOSX\n cmdsize 16\n version 10.7\n sdk 15.5'
        new = 'platform MACOS\n minos 12.0\n sdk 15.0\n tool LD\n version 1115.7.3'
        self.assertEqual(minimum(old), '10.7')
        self.assertEqual(minimum(new), '12.0')
        self.assertEqual(version('12'), version('12.0.0'))
        self.assertLess(version('12.2'), version('12.10'))
        self.assertRaises(ValueError, minimum, 'platform IOS\n minos 12.0')
        self.assertRaises(ValueError, minimum, 'tool LD\n version 1115.7.3')

    def test_newer_plugin_fails_even_when_bundle_target_matches(self):
        with tempfile.TemporaryDirectory() as temp:
            app = Path(temp)
            contents = app / 'Contents'
            plugins = contents / 'PlugIns'
            plugins.mkdir(parents=True)
            (contents / 'Info.plist').write_bytes(plistlib.dumps({'LSMinimumSystemVersion': '12.0'}))
            binary = plugins / 'fixture.dylib'
            binary.write_bytes(bytes.fromhex('cafebabe'))
            for arch in ('arm64', 'x86_64'):
                with self.subTest(arch=arch):
                    with patch('check_mac_target.subprocess.check_output',
                               side_effect=['vtool', 'platform MACOS\n minos 13.1']) as run:
                        with self.assertRaisesRegex(ValueError, 'fixture.dylib needs macOS 13.1'):
                            check(app, arch, '12.0')
                        run.assert_called_with(['vtool', '-arch', arch, '-show-build', binary], text=True)
            self.assertRaisesRegex(ValueError, 'bundle', check, app, 'x86_64', '13.0')
