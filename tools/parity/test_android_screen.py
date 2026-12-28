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
