import json
from pathlib import Path
import unittest
from unittest.mock import patch

from household_pair import observe


class HouseholdPairTests(unittest.TestCase):
    def test_mobile_pair_checks_use_live_runners(self):
        root = Path(__file__).resolve().parents[2]
        manifest = json.loads((root / 'parity.json').read_text())
        feature = json.loads((root / 'parity/features/household.json').read_text())
        directions = {'ios->desktop', 'android->desktop'}
        checks = [item for item in feature['criteria'] if item['level'] == 'pair']
        self.assertEqual({item['test'] for item in checks},
                         {'grant', 'scene-retry', 'timer-review', 'gyro-review', 'light-review',
                          'calendar-month'})
        for check in checks:
            self.assertEqual(set(check['require']), directions)
            self.assertIn('expected', check)
        runners = [r for r in manifest['runners']
                   if r['feature'] == 'household' and r['level'] == 'pair']
        self.assertEqual({r['target'] for r in runners}, directions)
        for runner in runners:
            self.assertEqual(runner['command'][-1], 'tools/parity/household_pair.py')

    @patch('household_pair.run')
    def test_only_new_owner_observations_reach_parity(self, run):
        work = Path('/fresh')
        marker = 'HOUSEHOLD_PAIR {"grant":[true,false]}'
        month = 'HOUSEHOLD_MONTH [1,0,1]'
        for target in ['ios', 'android']:
            run.side_effect = ['', '', 'unrelated line\n' + marker + '\n' + month + '\n']
            self.assertEqual(observe(work, target + '->desktop'),
                             {'grant': [True, False], 'calendar-month': [1, 0, 1]})
            self.assertEqual(run.call_args.args[-1], 'tools/parity/' + target + '-trial.py')
            self.assertEqual(run.call_args.kwargs['GARDEN_PAIRED_RUNTIME'], str(work / 'kit/src/runtime'))
        for result in ['no observation', marker + '\n' + marker, marker,
                       '\n'.join((marker, month, month)), marker + '\nHOUSEHOLD_MONTH [true,0,1]']:
            run.side_effect = ['', '', result]
            with self.assertRaises(ValueError):
                observe(work, 'ios->desktop')
        run.side_effect = ['', '', RuntimeError('private build log')]
        with self.assertRaisesRegex(RuntimeError, '^android paired trial failed') as error:
            observe(work, 'android->desktop')
        self.assertNotIn('private build log', str(error.exception))

        # Report the source location at the failing step, never the input,
        # screenshot path, temporary directory or pairing credentials.
        run.side_effect = ['', '', RuntimeError(
            '  File "/ignored/android-trial.py", line 204, in connected\n'
            '  File "/ignored/android-trial.py", line 151, in action\nprivate message')]
        with self.assertRaisesRegex(RuntimeError, 'at android-trial.py line 204') as error:
            observe(work, 'android->desktop')
        self.assertNotIn('private message', str(error.exception))
        self.assertNotIn('/ignored/', str(error.exception))
