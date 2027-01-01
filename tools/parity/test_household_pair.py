import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import atlas_apps
from household_pair import calendar_pair, check_calendar, failure_location, observe, review_result


class HouseholdPairTests(unittest.TestCase):
    def test_android_lighting_diagnostics_are_allowlisted(self):
        def report(message):
            error = RuntimeError('  File "/private/android-trial.py", line 1076, in connected\n'
                                 'private text\nValueError: Home panel wait ' + message + '\n')
            return failure_location('android', Path('/unused'), error)

        where = ' at android-trial.py line 1076'
        self.assertEqual(report('empty-calendar with menu'), where + ' (panel: expected empty-calendar, saw menu)')
        self.assertEqual(report('study-panel with denied'), where + ' (panel: expected study-panel, saw denied)')
        self.assertEqual(report('calendar-private with library'), where + ' (panel: expected calendar-private, saw library)')
        for value in ('empty-calendar with secret', 'private with menu', 'empty-calendar with menu + private text'):
            self.assertEqual(report(value), where)

    @patch('atlas_apps.build_kit', return_value=Path('/kit'))
    @patch('atlas_apps.run')
    def test_atlas_keeps_only_the_source_location_and_failure_category(self, run, _kit):
        with tempfile.TemporaryDirectory() as tmp:
            work = Path(tmp)
            trial = work / 'trial'
            trial.mkdir()
            (trial / 'build.log').write_text('NavigationTests.swift:201:12: error: invitation text')
            run.side_effect = RuntimeError('private note')
            with self.assertRaises(RuntimeError) as error:
                atlas_apps.observe(work, 'ios->desktop')
            self.assertEqual(str(error.exception),
                             'ios paired app check failed at PairedTests.swift line 201')
            run.side_effect = RuntimeError(
                '  File "/private/android-trial.py", line 745, in connected\nValueError: Expected private title')
            with self.assertRaises(RuntimeError) as error:
                atlas_apps.observe(work, 'android->desktop')
            self.assertEqual(str(error.exception),
                             'android paired app check failed at android-trial.py line 745 (unexpected screen)')

    @patch('household_pair.run')
    def test_previews_require_independent_owner_and_phone_observations(self, run):
        for target in ('android->desktop', 'ios->desktop'):
            def check(output):
                run.return_value = output
                return observe(Path('/fresh'), target, kit=Path('/kit'), preview=True)
            ui = 'FILE_PREVIEW_UI [true,true,true,true]\n'
            owner = 'FILE_PREVIEW_OWNER [true,true,true,true]\n'
            playback = ui.replace('PREVIEW', 'PLAYBACK') + owner.replace('PREVIEW', 'PLAYBACK')
            observed = check(ui + owner + playback)
            self.assertEqual(observed, {'preview-grant': [True] * 6, 'meta-preview': [True] * 4,
                                        'playback-grant': [True] * 8})
            self.assertFalse(check(ui + owner + playback.replace('true', 'false', 1))['playback-grant'][0])
            self.assertEqual(run.call_args.kwargs['GARDEN_FILES_PREVIEW_ONLY'], '1')
            for invalid in [ui + playback, owner + playback, ui + owner, ui + ui + owner + playback,
                            ui + owner + playback * 2, ui + owner + playback.replace('true', '1'),
                            ui + owner.replace('true', '1') + playback]:
                with self.assertRaises(ValueError):
                    check(invalid)


    @patch('household_pair.run')
    def test_android_household_leaves_time_for_cleanup_and_requires_live_evidence(self, run):
        def check():
            return observe(Path('/fresh'), 'android->desktop', household_only=True)
        month = 'HOUSEHOLD_MONTH [1,0,1]'
        owner = 'HOUSEHOLD_PAIR {"timer-review":[0,["cancelled"]]}'
        run.side_effect = ['', '', month + '\n' + owner]
        self.assertEqual(check(), {'calendar-month': [1, 0, 1], 'timer-review': [0, ['cancelled']]})
        env = run.call_args.kwargs
        self.assertEqual(env['GARDEN_HOUSEHOLD_TRIAL'], '1')
        self.assertEqual(env['GARDEN_REVIEW_TRIAL'], '0')
        self.assertLess(780, env['timeout'])
        self.assertLess(env['timeout'], 900)
        for incomplete in (month, owner):
            run.side_effect = ['', '', incomplete]
            with self.assertRaises(ValueError):
                check()

    @patch('household_pair.run')
    def test_ios_reports_a_blocked_macro_without_repeating_the_build_log(self, run):
        with tempfile.TemporaryDirectory() as work:
            log = Path(work) / 'trial/build.log'
            log.parent.mkdir()
            log.write_text("private code\nsandbox-exec: sandbox_apply: Operation not permitted\n"
                           "external macro implementation type 'SwiftUIMacros.StateMacro' could not be found")
            run.side_effect = ['', '', RuntimeError('private draft')]
            with self.assertRaises(RuntimeError) as error:
                observe(Path(work), 'ios->desktop', lighting_only=True)
            self.assertEqual(str(error.exception),
                             'ios paired trial failed while starting the SwiftUI macro sandbox. '
                             'Run the native trial locally for diagnostics.')

    @patch('household_pair.run')
    def test_lighting_uses_the_disposable_android_observation(self, run):
        def check():
            return observe(Path('/fresh'), 'android->desktop', lighting_only=True)
        run.side_effect = ['', '', 'LIGHTING_UI [4,true,true]\nPAIRED_CALENDAR_COLORS [8]\nPAIRED_SMART_COLORS [5]']
        self.assertEqual(check(), {'paired-surfaces': [4], 'paired-calendar-colors': [8], 'paired-smart-colors': [5]})
        self.assertEqual(run.call_args.kwargs['GARDEN_LIGHTING_TRIAL'], '1')
        for bad in ('[]', '[true,true,true]', '[5,0,1]', '[20,false,true]', '[20,true,false]', '[20]'):
            run.side_effect = ['', '', 'LIGHTING_UI ' + bad + '\nPAIRED_CALENDAR_COLORS [20]\nPAIRED_SMART_COLORS [20]']
            with self.assertRaises(ValueError):
                check()

    @patch('household_pair.run')
    def test_lighting_requires_one_observed_ios_count(self, run):
        def check():
            return observe(Path('/fresh'), 'ios->desktop', lighting_only=True)
        run.side_effect = ['', '', 'LIGHTING_UI [19]\nPAIRED_CALENDAR_COLORS [13]\nPAIRED_SMART_COLORS [9]']
        self.assertEqual(check(), {'paired-surfaces': [19], 'paired-calendar-colors': [13], 'paired-smart-colors': [9]})
        self.assertEqual(run.call_args.kwargs['GARDEN_LIGHTING_TRIAL'], '1')
        for bad in ('[]', '[true]', '[-1]', '[20,true,true]', '[20]\nLIGHTING_UI [20]'):
            run.side_effect = ['', '', 'LIGHTING_UI ' + bad + '\nPAIRED_CALENDAR_COLORS [20]\nPAIRED_SMART_COLORS [20]']
            with self.assertRaises(ValueError):
                check()

    @patch('household_pair.run')
    def test_lighting_requires_independent_observations(self, run):
        for name, other in [('CALENDAR', 'SMART'), ('SMART', 'CALENDAR')]:
            marker = f'PAIRED_{name}_COLORS '
            complete = f'LIGHTING_UI [20]\nPAIRED_{other}_COLORS [20]\n'
            for bad in ['', marker + '[0,1]', marker + '[-1]', marker + '[true]',
                        marker + '[20]\n' + marker + '[20]']:
                run.side_effect = ['', '', complete + bad]
                with self.assertRaises(ValueError):
                    observe(Path('/fresh'), 'ios->desktop', lighting_only=True)

    def test_calendar_pair_and_desktop_have_the_same_acceptance_value(self):
        feature = Path(__file__).resolve().parents[2] / 'parity/features/calendar.json'
        criteria = {case['id']: case for case in json.loads(feature.read_text())['criteria']}
        self.assertEqual(criteria['AC-calendar-13']['expected'], criteria['AC-calendar-12']['expected'])
        self.assertEqual(criteria['AC-calendar-3']['expected'], criteria['AC-calendar-1']['expected'])
        self.assertEqual(criteria['AC-calendar-3']['require'], ['ios->desktop', 'android->desktop'])
        self.assertEqual(criteria['AC-calendar-4']['require'], ['ios->desktop', 'android->desktop'])
        self.assertEqual(criteria['AC-calendar-4']['expected'], [3, 2, False])
        self.assertEqual(criteria['AC-calendar-5']['expected'], [True, True, True])
        self.assertEqual(criteria['AC-calendar-6']['expected'], [2, 1, 1])
        self.assertEqual(criteria['AC-calendar-6']['expected'], criteria['AC-calendar-7']['expected'])
        self.assertEqual(criteria['AC-calendar-8']['expected'], [2, 0, 1])
        self.assertEqual(criteria['AC-calendar-11']['expected'], [2, 2, 0, True])
        self.assertEqual(criteria['AC-calendar-8']['expected'], criteria['AC-calendar-9']['expected'])

    @patch('household_pair.run')
    def test_repeated_hour_requires_two_distinct_owner_observations(self, run):
        def check():
            return check_calendar(Path('/fresh'), 'ios', repeated_hour=True)
        receipts = ['2024-11-03T08:30:00.000Z', '2024-11-03T09:30:00.000Z']
        marker = 'CALENDAR_HOUR ' + json.dumps(receipts)
        run.side_effect = ['', '', marker]
        self.assertEqual(check(), {'repeated-hour': receipts})
        self.assertEqual(run.call_args.kwargs['GARDEN_REPEATED_HOUR_TRIAL'], '1')
        self.assertEqual(run.call_args.kwargs['GARDEN_CALENDAR_TRIAL'], '0')
        for result in ['', marker + '\n' + marker, 'CALENDAR_HOUR [1,2]',
                       'CALENDAR_HOUR ' + json.dumps([receipts[0]] * 2)]:
            run.side_effect = ['', '', result]
            with self.assertRaises(ValueError):
                check()

    @patch('household_pair.run')
    def test_calendar_pair_reuses_only_the_build_across_fresh_trials(self, run):
        month = ('CALENDAR_UI [2,1,0,true]\nCALENDAR_RETRY [3,2,false]\nCALENDAR_SNOOZE [true,true,true]\n'
                 'CALENDAR_SKIPPED [2,1,1]\nCALENDAR_DUE [2,0,1]\nCALENDAR_COUNT [2,2,0,true]')
        receipts = ['2024-11-03T08:30:00.000Z', '2024-11-03T09:30:00.000Z']
        for client in ('ios', 'android'):
            run.side_effect = ['', '', month, 'CALENDAR_HOUR ' + json.dumps(receipts)]
            data = calendar_pair(Path('/fresh'), client, ['paired-month', 'paired-repeated-hour'])
            self.assertEqual(data['paired-month'], [2, 1, 0, True])
            self.assertEqual(data['paired-repeated-hour'], receipts)
            first, second = [call.kwargs for call in run.call_args_list[-2:]]
            output = 'GARDEN_' + client.upper() + '_OUTPUT'
            self.assertNotEqual(first[output], second[output])
            self.assertEqual(first['GARDEN_REPEATED_HOUR_TRIAL'], '0')
            self.assertEqual(second['GARDEN_REPEATED_HOUR_TRIAL'], '1')

    @patch('household_pair.run')
    def test_calendar_ui_checks_the_same_criterion_as_desktop(self, run):
        receipts = '\nCALENDAR_RETRY [3,2,false]\nCALENDAR_SNOOZE [true,true,true]\nCALENDAR_SKIPPED [2,1,1]\nCALENDAR_DUE [2,0,1]\nCALENDAR_COUNT [2,2,0,true]'
        run.side_effect = ['', '', 'CALENDAR_UI [2,1,0,true]' + receipts]
        self.assertEqual(check_calendar(Path('/fresh'), 'ios'), {'calendar-month': [2, 1, 0, True]})
        run.side_effect = ['', '', 'CALENDAR_UI [2,1,0,false]' + receipts]
        with self.assertRaisesRegex(ValueError, 'AC-calendar-1 mismatch'):
            check_calendar(Path('/fresh'), 'android')

    @patch('household_pair.run')
    def test_calendar_ui_requires_selected_counts_and_today_from_the_fresh_trial(self, run):
        # Keep actual counts even when wrong. Only the criterion decides a match.
        marker = ('CALENDAR_UI [2,3,0,false]\nCALENDAR_RETRY [3,4,true]\n'
                  'CALENDAR_SNOOZE [false,true,false]\nCALENDAR_SKIPPED [3,0,2]\nCALENDAR_DUE [1,2,3]\nCALENDAR_COUNT [3,4,1,false]')
        for client in ('ios', 'android'):
            run.side_effect = ['', '', marker]
            self.assertEqual(observe(Path('/fresh'), client),
                             {'calendar-month': [2, 3, 0, False], 'paired-retry': [3, 4, True],
                              'paired-snooze': [False, True, False], 'paired-skipped': [3, 0, 2],
                              'paired-due': [1, 2, 3], 'paired-count': [3, 4, 1, False]})
            self.assertEqual(run.call_args.kwargs['GARDEN_CALENDAR_TRIAL'], '1')
            self.assertEqual(run.call_args.args[-1], f'tools/parity/{client}-trial.py')
        for result in ['HOUSEHOLD_MONTH [1,0,1]', marker + '\n' + marker,
                       'CALENDAR_UI [2,1,0,1]', 'CALENDAR_UI [2,true,0,true]',
                       'CALENDAR_UI [1,0,1]', 'CALENDAR_UI [2,-1,0,true]']:
            run.side_effect = ['', '', result]
            with self.assertRaises(ValueError):
                observe(Path('/fresh'), 'android')

    @patch('household_pair.run')
    def test_retry_needs_one_fresh_owner_observation(self, run):
        month = 'CALENDAR_UI [2,1,0,true]\nCALENDAR_SNOOZE [true,true,true]\nCALENDAR_SKIPPED [2,1,1]\n'
        receipt = 'CALENDAR_RETRY [3,2,false]'
        for result in ['', receipt + '\n' + receipt, 'CALENDAR_RETRY [3,2,0]',
                       'CALENDAR_RETRY [true,2,false]', 'CALENDAR_RETRY [3,-1,false]']:
            run.side_effect = ['', '', month + result]
            with self.assertRaises(ValueError):
                observe(Path('/fresh'), 'ios')

    @patch('household_pair.run')
    def test_snooze_requires_one_fresh_boolean_triplet(self, run):
        month = 'CALENDAR_UI [2,1,0,true]\nCALENDAR_RETRY [3,2,false]\nCALENDAR_SKIPPED [2,1,1]\n'
        valid = 'CALENDAR_SNOOZE [true,true,true]'
        for result in ['', valid + '\n' + valid, 'CALENDAR_SNOOZE [true,1,true]',
                       'CALENDAR_SNOOZE [true,true]', 'CALENDAR_SNOOZE [true,false,true,true]']:
            run.side_effect = ['', '', month + result]
            with self.assertRaises(ValueError):
                observe(Path('/fresh'), 'android')

    @patch('household_pair.run')
    def test_skipped_needs_three_fresh_nonnegative_ui_counts(self, run):
        prior = 'CALENDAR_UI [2,1,0,true]\nCALENDAR_RETRY [3,2,false]\nCALENDAR_SNOOZE [true,true,true]\n'
        valid = 'CALENDAR_SKIPPED [2,1,1]'
        for result in ['', valid + '\n' + valid, 'CALENDAR_SKIPPED [2,true,1]',
                       'CALENDAR_SKIPPED [2,1]', 'CALENDAR_SKIPPED [-1,1,1]']:
            run.side_effect = ['', '', prior + result]
            with self.assertRaises(ValueError):
                observe(Path('/fresh'), 'ios')

    @patch('household_pair.run')
    def test_due_needs_three_fresh_nonnegative_ui_counts(self, run):
        prior = ('CALENDAR_UI [2,1,0,true]\nCALENDAR_RETRY [3,2,false]\n'
                 'CALENDAR_SNOOZE [true,true,true]\nCALENDAR_SKIPPED [2,1,1]\n')
        valid = 'CALENDAR_DUE [2,0,1]'
        for result in ['', valid + '\n' + valid, 'CALENDAR_DUE [2,false,1]',
                       'CALENDAR_DUE [2,0]', 'CALENDAR_DUE [-1,0,1]']:
            run.side_effect = ['', '', prior + result]
            with self.assertRaises(ValueError):
                observe(Path('/fresh'), 'android')

    @patch('household_pair.run')
    def test_count_needs_fresh_badges_and_switch_state(self, run):
        prior = ('CALENDAR_UI [2,1,0,true]\nCALENDAR_RETRY [3,2,false]\n'
                 'CALENDAR_SNOOZE [true,true,true]\nCALENDAR_SKIPPED [2,1,1]\nCALENDAR_DUE [2,0,1]\n')
        valid = 'CALENDAR_COUNT [2,2,0,true]'
        for result in ['', valid + '\n' + valid, 'CALENDAR_COUNT [2,false,0,true]',
                       'CALENDAR_COUNT [2,2,0]', 'CALENDAR_COUNT [2,2,-1,true]',
                       'CALENDAR_COUNT [257,2,0,true]', 'CALENDAR_COUNT [2,2,0,1]']:
            run.side_effect = ['', '', prior + result]
            with self.assertRaises(ValueError):
                observe(Path('/fresh'), 'ios')

    def test_mobile_pair_checks_use_live_runners(self):
        root = Path(__file__).resolve().parents[2]
        manifest = json.loads((root / 'parity.json').read_text())
        directions = {'ios->desktop', 'android->desktop'}
        for name, tests in [
            ('personal-files', {'paired-history'}),
            ('files-preview', {'preview-grant', 'meta-preview', 'playback-grant'}),
            ('files-access', {'withdrawal'}),
            ('lighting', {'paired-surfaces', 'paired-calendar-colors', 'paired-smart-colors'}),
            ('calendar', {'paired-month', 'paired-retry', 'paired-snooze', 'paired-skipped', 'paired-due', 'paired-count', 'paired-repeated-hour'}),
            ('household', {'grant','scene-retry','timer-review','gyro-review','light-review','calendar-month'}),
            ('household-controls', {'review-revocation'}),
        ]:
            feature = json.loads((root / f'parity/features/{name}.json').read_text())
            checks = [item for item in feature['criteria'] if item['level'] == 'pair']
            self.assertEqual({item['test'] for item in checks}, tests)
            for check in checks:
                self.assertEqual(set(check['require']), directions)
                self.assertIn('expected', check)
            runners = [r for r in manifest['runners']
                       if r['feature'] == name and r['level'] == 'pair']
            self.assertEqual({r['target'] for r in runners}, directions)
            for runner in runners:
                self.assertEqual(runner['command'][-1], 'tools/parity/household_pair.py')

    @patch('household_pair.run')
    def test_review_withdrawal_needs_both_fresh_observations(self, run):
        # A leaked action, lost Files session or owner write must reach the comparison.
        ui = 'REVIEW_UI [0,0,1,2,false]'
        owner = 'REVIEW_OWNER [1,3]'
        for target in ('ios', 'android'):
            run.side_effect = ['', '', owner + '\n' + ui]
            self.assertEqual(observe(Path('/fresh'), target + '->desktop', review_only=True),
                             {'review-revocation': [0, 0, 1, 2, False, 1, 3]})
            self.assertEqual(run.call_args.kwargs['GARDEN_REVIEW_TRIAL'], '1')
        for record in [ui, owner, ui+'\n'+ui+'\n'+owner, owner+'\n'+ui+'\n'+owner,
                       ui+'\nREVIEW_OWNER [false,0]', ui+'\nREVIEW_OWNER [1,-1]',
                       'REVIEW_UI [0,0,0,0,1]\n'+owner, 'REVIEW_UI [0,0,true]\n'+owner]:
            with self.assertRaises(ValueError):
                review_result(record)

    @patch('household_pair.run')
    def test_files_withdrawal_needs_independent_owner_and_ui_observations(self, run):
        ui = 'FILE_ACCESS_UI [true,true,false,true]'
        owner = 'FILE_ACCESS_OWNER [true,false,true,true]'
        for target in ('ios->desktop', 'android->desktop'):
            run.side_effect = ['', '', owner + '\n' + ui]
            self.assertEqual(observe(Path('/fresh'), target, access=True),
                             {'withdrawal': [True, True, False, True, True, False, True, True]})
            self.assertEqual(run.call_args.kwargs['GARDEN_FILES_ACCESS_ONLY'], '1')
            self.assertEqual(run.call_args.kwargs['GARDEN_FILES_REPLAY_ONLY'], '0')
        for bad in (ui, owner, ui+'\n'+ui+'\n'+owner, owner+'\n'+ui+'\n'+owner,
                    ui+'\nFILE_ACCESS_OWNER [true,true,true,1]',
                    ui+'\nFILE_ACCESS_OWNER [true,true,true]',
                    owner+'\nFILE_ACCESS_UI [false,true,true,"true"]'):
            run.side_effect = ['', '', bad]
            with self.assertRaises(ValueError):
                observe(Path('/fresh'), 'android->desktop', access=True)

    @patch('household_pair.run')
    def test_files_requires_fresh_user_interface_observations(self, run):
        full = 'FILE_REPLAY_OWNER [[409,200,200,200],true]\n'
        replay = 'FILE_REPLAY_UI [true,false,true]'
        for target in ('ios->desktop', 'android->desktop'):
            run.side_effect = ['', '', full + replay]
            self.assertEqual(observe(Path('/fresh'), target, files=True),
                             {'paired-history': [True, False, True, [409, 200, 200, 200], True]})
            self.assertEqual(run.call_args.kwargs['GARDEN_FILES_REPLAY_ONLY'], '1')
        for bad in ('', full + full, 'FILE_REPLAY_OWNER [[],1]\n', 'FILE_REPLAY_OWNER [[true],true]\n'):
            run.side_effect = ['', '', bad + replay]
            with self.assertRaises(ValueError):
                observe(Path('/fresh'), 'ios->desktop', files=True)
        for bad in ('', replay + '\n' + replay, 'FILE_REPLAY_UI [1,true,true]',
                    'FILE_REPLAY_UI [true,false]', 'FILE_REPLAY_UI {}'):
            run.side_effect = ['', '', full + bad]
            with self.assertRaises(ValueError):
                observe(Path('/fresh'), 'android->desktop', files=True)

    @patch('household_pair.run')
    def test_only_new_owner_observations_reach_parity(self, run):
        work = Path('/fresh')
        marker = 'HOUSEHOLD_PAIR {"grant":[true,false]}'
        month = 'HOUSEHOLD_MONTH [1,0,1]'
        for target in ['ios', 'android']:
            run.side_effect = ['', '', 'unrelated line\n' + marker + '\n' + month + '\n']
            self.assertEqual(observe(work, target + '->desktop'),
                             {'grant': [True, False], 'calendar-month': [1, 0, 1]})
            self.assertEqual(run.call_args.kwargs['GARDEN_REVIEW_TRIAL'], '0')
            self.assertEqual(run.call_args.kwargs['GARDEN_HOUSEHOLD_TRIAL'], '0')
            self.assertEqual(run.call_args.args[-1], 'tools/parity/' + target + '-trial.py')
            self.assertGreater(run.call_args.kwargs['timeout'], 1500 if target == 'android' else 960)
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

        # A long traceback may have lost the outer connected() frame.
        # Even in that case only a source line should reach the report.
        run.side_effect = ['', '', RuntimeError(
            '  File "/ignored/android-trial.py", line 582, in editor_bounds\n'
            '  File "/ignored/android-trial.py", line 150, in wait_for_text\nprivate search')]
        with self.assertRaises(RuntimeError) as error:
            observe(work, 'android->desktop', lighting_only=True)
        self.assertEqual(str(error.exception), 'android paired trial failed at android-trial.py line 582. '
                         'Run the native trial locally for diagnostics.')

        # Report the source location at the failing step, never the input,
        # screenshot path, temporary directory or pairing credentials.
        run.side_effect = ['', '', RuntimeError(
            '  File "/ignored/android-trial.py", line 204, in connected\n'
            '  File "/ignored/android-trial.py", line 151, in action\nprivate message')]
        with self.assertRaisesRegex(RuntimeError, 'at android-trial.py line 204') as error:
            observe(work, 'android->desktop')
        self.assertNotIn('private message', str(error.exception))
        self.assertNotIn('/ignored/', str(error.exception))

        run.side_effect = ['', '', RuntimeError(
            '  File "/ignored/android-trial.py", line 353, in connected\n'
            '  File "/ignored/android-trial.py", line 349, in submit\nprivate draft')]
        with self.assertRaisesRegex(RuntimeError, 'at android-trial.py line 349') as error:
            observe(work, 'android')
        self.assertNotIn('private draft', str(error.exception))

    @patch('household_pair.run')
    def test_android_failure_types_are_useful_without_disclosing_contents(self, run):
        for failure, category in [
                ('TimeoutError: Android tour deadline reached', 'tour timed out'),
                ('ValueError: Expected title in personal draft', 'unexpected screen'),
                ('ValueError: Calendar count did not update in personal draft', 'calendar count did not settle'),
                ('RuntimeError: personal draft', '')]:
            run.side_effect = RuntimeError(
                '  File "/private/android-trial.py", line 815, in connected\n' + failure)
            with self.assertRaises(RuntimeError) as caught:
                observe(Path('/fresh'), 'android->desktop', kit=Path('/kit'))
            suffix = f' ({category})' if category else ''
            self.assertEqual(str(caught.exception),
                             'android paired trial failed at android-trial.py line 815'
                             + suffix + '. Run the native trial locally for diagnostics.')
