"""Wait for paired Home changes without ever repeating an input gesture."""
from importlib import import_module
import os
import unittest
from unittest.mock import patch
from xml.etree import ElementTree as ET


with patch.dict(os.environ, ANDROID_HOME='/unused', GARDEN_AVD_PORT='5582'):
    trial = import_module('android-trial')


def frame(*texts, package=trial.PACKAGE):
    root = ET.Element('hierarchy')
    for text in texts:
        ET.SubElement(root, 'node', package=package, text=text)
    return root


class AndroidScreen(unittest.TestCase):
    @patch.object(trial.time, 'sleep')
    @patch.object(trial.subprocess, 'run')
    def test_slow_frame_retries_only_the_screenshot(self, read, sleep):
        frame = b'\x89PNG\r\n\x1a\nIEND\xaeB\x60\x82'
        read.side_effect = [trial.subprocess.TimeoutExpired("screencap", 20),
                            trial.subprocess.CompletedProcess([], 0, frame)]
        self.assertEqual(trial.capture_frame(png=True), frame)
        self.assertEqual(read.call_count, 2)
        for call in read.call_args_list:
            self.assertEqual(call.args[0][-4:], ['shell', '-T', 'screencap', '-p'])

    @patch.object(trial.time, 'sleep')
    @patch.object(trial.subprocess, 'run')
    def test_raw_frame_requires_success_and_exact_length(self, read, sleep):
        frame = b''.join(v.to_bytes(4, 'little') for v in (2, 1, 1, 0)) + bytes(8)
        result = trial.subprocess.CompletedProcess
        read.side_effect = [result([], 1, frame), result([], 0, frame[:-1]),
                            result([], 0, frame, b'display diagnostic')]
        self.assertEqual(trial.capture_frame(), frame)
        self.assertEqual(read.call_count, 3)
        for call in read.call_args_list:
            self.assertEqual(call.args[0][1:], ['-s', trial.SERIAL, 'shell', '-T', 'screencap'])
            self.assertEqual(call.kwargs['stderr'], trial.subprocess.PIPE)

    @patch.object(trial.time, 'sleep')
    @patch.object(trial.subprocess, 'run')
    def test_partial_frames_fail_without_exposing_display_data(self, read, sleep):
        read.return_value = trial.subprocess.CompletedProcess([], 0, b'private', b'personal')
        with self.assertRaisesRegex(RuntimeError, '^Could not capture a complete Android display frame$'):
            trial.capture_frame()
        self.assertEqual(read.call_count, 3)

    @patch.object(trial, 'call', side_effect=AssertionError('unexpected input'))
    @patch.object(trial.time, 'sleep')
    @patch.object(trial, 'hierarchy')
    def test_waits_for_saved_view_in_one_frame(self, read, sleep, call):
        read.side_effect = [frame('Dewdrop', 'Save'), frame('forestGolden'),
                            frame('Dewdrop', 'forestGolden', package='other'),
                            frame('Dewdrop', 'forestGolden')]
        nodes = trial.wait_for_screen('edit', 'Dewdrop', 'forestGolden')
        self.assertEqual([n['text'] for n in nodes], ['Dewdrop', 'forestGolden'])
        self.assertEqual(read.call_count, 4)
        call.assert_not_called()

    @patch.object(trial.time, 'monotonic', side_effect=[0, 10, 16])
    @patch.object(trial.time, 'sleep')
    @patch.object(trial, 'hierarchy', return_value=frame('personal draft', 'Save'))
    def test_stuck_editor_still_fails_privately(self, read, sleep, clock):
        with self.assertRaises(ValueError) as error:
            trial.wait_for_screen('edit', 'Dewdrop', 'personal draft')
        self.assertEqual(str(error.exception), 'Expected screen did not settle: edit')
        self.assertEqual(read.call_count, 2)


    @patch.object(trial, 'call')
    @patch.object(trial.time, 'sleep')
    @patch.object(trial, 'hierarchy')
    def test_lighting_waits_for_live_options_then_taps_once(self, read, sleep, call):
        def library(*labels, enabled='true', clickable='true', bounds='[0,0][80,80]'):
            tree = frame(*labels, 'Home options')  # A title cannot stand in for the icon.
            ET.SubElement(tree, 'node', package=trial.PACKAGE, enabled=enabled, clickable=clickable,
                          bounds=bounds, **{'content-desc': 'Home options'})
            return tree

        def popup(context, *, enabled='true', bounds='[0,80][300,160]'):
            rows = frame('Lighting', context)
            rows[0].attrib.update(enabled='true', bounds='[0,0][300,80]')
            rows[1].attrib.update(enabled=enabled, bounds=bounds, clickable='false')
            return rows

        labels = ('Library', 'Dewdrop')
        for context in ('Calendar', 'Smart Home', 'Weather · Clear'):
            with self.subTest(context=context):
                call.reset_mock()
                read.side_effect = [frame('Library'), library('Library'), library(*labels, enabled='false'),
                                    library(*labels, clickable='false'), library(*labels, bounds='[0,0][0,0]'),
                                    library(*labels, bounds='[800,100][926,226]'),
                                    frame(context), frame('Lighting'), frame('Lighting', context),
                                    popup(context, enabled='false'), popup(context, bounds='[0,0][0,0]'),
                                    popup(context, bounds='[0,-64][300,16]'), popup(context)]
                menu = trial.home_menu(context)
                self.assertEqual([n['text'] for n in menu], ['Lighting', context])
                call.assert_called_once_with('shell', 'input', 'tap', '863', '163')

    @patch.object(trial, 'call')
    @patch.object(trial.time, 'monotonic', side_effect=[0, 16])
    @patch.object(trial.time, 'sleep')
    @patch.object(trial, 'hierarchy', return_value=frame('Library', 'Dewdrop', 'Home options'))
    def test_lighting_never_taps_an_unavailable_icon(self, read, sleep, clock, call):
        with self.assertRaisesRegex(ValueError, 'library-options'):
            trial.home_menu('Calendar')
        call.assert_not_called()

    @patch.object(trial, 'call', side_effect=AssertionError('unexpected input'))
    @patch.object(trial.time, 'sleep')
    @patch.object(trial, 'hierarchy')
    def test_lighting_reports_only_the_last_fixed_state(self, read, sleep, call):
        for state, labels in (
            ('outside-app', ()), ('menu', ('Lighting', 'Calendar')), ('library', ('Dewdrop', 'Library')),
            ('calendar-shell', ('Calendar',)), ('calendar-tabs', ('Calendar', 'Upcoming')),
            ('devices', ('Smart Home',)), ('loading', ('Calendar', 'Checking Calendar…')),
            ('denied', ('Calendar', 'Allow Calendar for this phone in Devices on Home.')),
            ('offline', ('Home unavailable. Check your connection and refresh.',)), ('other', ('Private',)),
        ):
            tree = frame(*labels)
            ET.SubElement(tree, 'node', package='unknown', text='private search')
            read.side_effect = [frame('Loading'), tree]
            with self.subTest(state=state), patch.object(trial.time, 'monotonic', side_effect=[0, 5, 36]):
                with self.assertRaises(ValueError) as error:
                    trial.wait_for_screen('empty-calendar', 'Calendar', 'No upcoming items.', timeout=35)
                self.assertEqual(str(error.exception), 'Home panel wait empty-calendar with ' + state)
        call.assert_not_called()

    @patch.object(trial, 'call', side_effect=AssertionError('unexpected input'))
    @patch.object(trial.time, 'monotonic', side_effect=[0, 16, 20])
    @patch.object(trial.time, 'sleep')
    @patch.object(trial, 'hierarchy')
    def test_calendar_waits_for_its_own_empty_state(self, read, sleep, clock, call):
        read.side_effect = [frame('No upcoming items.'), frame('Calendar', 'Loading'),
                            frame('Calendar', 'No upcoming items.')]
        trial.wait_for_screen('empty-calendar', 'Calendar', 'No upcoming items.', timeout=35)
        self.assertEqual(read.call_count, 3)
        call.assert_not_called()

    @patch.object(trial, 'call')
    @patch.object(trial.time, 'sleep')
    @patch.object(trial, 'hierarchy')
    def test_startup_waits_for_our_file_actions_and_taps_once(self, read, sleep, call):
        ready = frame('')
        ready[0].attrib.update({'content-desc': 'File actions', 'bounds': '[0,0][80,100]'})
        read.side_effect = [frame('File actions', package='other'), frame('Loading'), ready]
        trial.action('File actions')
        self.assertEqual(read.call_count, 3)
        call.assert_called_once_with('shell', 'input', 'tap', '40', '50')

    @patch.object(trial, 'call')
    @patch.object(trial, 'hierarchy')
    def test_action_on_a_checked_frame_cannot_tap_a_later_screen(self, read, call):
        with self.assertRaisesRegex(ValueError, 'Missing Save'):
            trial.action('Save', [{'text': 'Cancel', 'content-desc': ''}])
        read.assert_not_called()
        call.assert_not_called()

    @patch.object(trial, 'call')
    @patch.object(trial.time, 'monotonic', side_effect=[0, 8, 16])
    @patch.object(trial.time, 'sleep')
    @patch.object(trial, 'hierarchy', return_value=frame('private text'))
    def test_startup_fails_without_exposing_the_screen(self, read, sleep, clock, call):
        with self.assertRaises(ValueError) as error:
            trial.action('File actions')
        self.assertEqual(str(error.exception), 'Missing File actions')
        self.assertEqual(read.call_count, 2)
        call.assert_not_called()
