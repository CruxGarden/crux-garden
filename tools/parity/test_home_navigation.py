from pathlib import Path
import unittest
from unittest.mock import call, patch

from home_navigation import check_navigation, observe


class InstalledNavigationTests(unittest.TestCase):
    @patch('home_navigation.run')
    def test_teardown_errors_after_a_valid_report_fail_without_echoing_data(self, run):
        for location, kind in [('Builder.qml:538', 'TypeError'),
                               ('AtlasWorkspace.qml:106:9', 'ReferenceError')]:
            with self.subTest(location=location):
                run.return_value = '{}\nqrc:/' + location + ': ' + kind + ': private text'
                with self.assertRaises(RuntimeError) as error:
                    check_navigation('home', Path('qt'))
                self.assertEqual(str(error.exception), f'{location}: {kind}')

    @patch('home_navigation.run')
    def test_preserves_successful_output_and_forces_qt_logging(self, run):
        run.return_value = 'Local template count 6\n{}\n'
        self.assertEqual(check_navigation('home', Path('qt'), '--check-classic'), run.return_value)
        self.assertEqual(run.call_args.kwargs['QT_FORCE_STDERR_LOGGING'], '1')
        self.assertIn('--check-classic', run.call_args.args)

    @patch.dict('os.environ', QT_HOST='/qt')
    def test_navigation_builds_fresh_runtime_without_repeating_package_suite(self):
        work = Path('workspace')
        with patch('household_pair.run') as prepare, patch(
            'home_navigation.run', side_effect=RuntimeError('stop before compile')
        ) as build:
            with self.assertRaisesRegex(RuntimeError, 'stop before compile'):
                observe(work)
            self.assertEqual(prepare.call_args_list, [
                call('apps/home-desktop/source-kit', work / 'kit'),
                call('node', 'tools/home-runtime/build.mjs', work / 'kit/src'),
            ])
            self.assertEqual(build.call_args.args[0], Path('/qt/bin/qt-cmake'))
