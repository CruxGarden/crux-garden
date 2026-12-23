from pathlib import Path
import unittest
from unittest.mock import patch

from household_web import observe


class BrowserHandoffTests(unittest.TestCase):
    @patch('household_qt.owner_runner', return_value=Path('/isolated/owner-check'))
    @patch('household_web.run')
    def test_desktop_requires_a_qt_launch_for_each_journey(self, run, owner):
        web = '# HOUSEHOLD_UI {"background-reminder":[1,1,0]}\n'
        for launches in (0, 1, 2, 4):
            run.side_effect = ['', '# QT_HANDOFF\n' * launches + web]
            with self.assertRaisesRegex(ValueError, 'must start through Qt'):
                observe(Path('/isolated'), 'household', 'desktop')
        run.side_effect = ['', '# QT_HANDOFF\n' * 3 + web]
        self.assertEqual(observe(Path('/isolated'), 'household', 'desktop'),
                         {'background-reminder': [1, 1, 0]})
        self.assertEqual(run.call_args.kwargs['GARDEN_QT_OWNER_PROBE'], str(owner.return_value))

    @patch('household_web.run')
    def test_browser_errors_retain_only_the_test_location(self, run):
        run.side_effect = ['', '', RuntimeError('private fragment browser.test.cjs:123:4 secret')]
        with self.assertRaises(RuntimeError) as error:
            observe(Path('/isolated'), 'household', 'web')
        self.assertEqual(str(error.exception), 'web browser trial failed at browser.test.cjs line 123')
        self.assertEqual(run.call_args.kwargs['GARDEN_QT_OWNER_PROBE'], '')
