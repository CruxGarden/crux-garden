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
            self.assertEqual(call.args[0][-3:], ['exec-out', 'screencap', '-p'])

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
