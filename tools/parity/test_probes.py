import json
from pathlib import Path
import unittest
from unittest.mock import patch

from probes import observation, observe, solar
from visit_contacts import qt_environment

ROOT = Path(__file__).resolve().parents[2]


class VisitEnvironmentTests(unittest.TestCase):
    @patch('visit_contacts.sys.platform', 'darwin')
    def test_meeting_child_can_restore_the_linked_openssl_after_bash(self):
        for prefix in (None, '/opt/local/test-ssl'):
            env = {'QT_HOST': '/test/qt'}
            if prefix:
                env['OPENSSL_ROOT_DIR'] = prefix
            with patch.dict('os.environ', env, clear=True):
                flags, child = qt_environment()
            root = prefix or '/opt/homebrew/opt/openssl@3'
            self.assertEqual(child['OPENSSL_ROOT_DIR'], root)
            self.assertEqual(child['DYLD_LIBRARY_PATH'], root + '/lib')
            self.assertIn(Path(root, 'lib'), flags)


class LightingTests(unittest.TestCase):
    def test_required_targets(self):
        project = json.loads((ROOT / 'parity.json').read_text())
        runners = [r for r in project['runners'] if (r['feature'], r['level']) == ('lighting', 'logic')]
        self.assertCountEqual([r['target'] for r in runners], ['desktop', 'web', 'ios', 'android'])
        self.assertEqual(project['owners']['react']['targets'], ['web'])
        self.assertEqual(project['owners']['qt']['targets'], ['desktop'])

    def test_desktop_ui_checks_are_required(self):
        runners = json.loads((ROOT / 'parity.json').read_text())['runners']
        for name, test in [('lighting', 'picker'), ('weather', 'manual')]:
            feature = json.loads((ROOT / f'parity/features/{name}.json').read_text())
            criterion, = [c for c in feature['criteria'] if c['level'] == 'ui' and c['test'] == test]
            self.assertTrue(criterion['require'] == 'all' or 'desktop' in criterion['require'])
            self.assertTrue(criterion['expected'])
            self.assertTrue(any((r['feature'], r['level'], r['target']) == (name, 'ui', 'desktop')
                                for r in runners))

    def test_product_requirements(self):
        feature = json.loads((ROOT / 'parity/features/lighting.json').read_text())
        logic = [c for c in feature['criteria'] if c['level'] == 'logic']
        self.assertEqual([c['require'] for c in logic], ['all'] * 4)
        rows = [[minute, label, minute / 60 if hour is None else hour]
                for minute in [195, 1215] for label, hour in
                [('Local time', None), ('Dawn', 5.75), ('Daylight', 12.5),
                 ('Twilight', 19.25), ('Evening', 20.5), ('Night', 22), ('Midnight', 0)]]
        samples = [
            ['midnight', 'night', .5], ['night', 'evening', .5], ['evening', 'dawn', .5], ['dawn', 'day', .15625],
            ['dawn', 'day', .5], ['day', 'day', 1], ['day', 'twilight', .84375],
            ['twilight', 'evening', .5], ['evening', 'night', .5], ['night', 'midnight', .5],
        ]
        actual = observe(observation('HOME_LIGHTING ' + json.dumps(rows)),
                         solar('HOME_SOLAR ' + json.dumps(samples)))
        self.assertEqual(actual, {c['test']: c['expected'] for c in logic})

    def test_invalid_observations(self):
        for out in ['', 'HOME_LIGHTING []', 'HOME_LIGHTING []\nHOME_LIGHTING []',
                    'HOME_LIGHTING ' + json.dumps([[195, 'Night', True]] * 14)]:
            with self.assertRaises(ValueError):
                observation(out)


class GardenTests(unittest.TestCase):
    def test_mobile_navigation_requires_logic_without_claiming_ui(self):
        spec = json.loads((ROOT / 'parity/features/garden-view.json').read_text())
        manifest = json.loads((ROOT / 'parity.json').read_text())
        for target in ('ios', 'android'):
            criteria = {c['test'] for c in spec['criteria'] if target in c['require']}
            self.assertEqual(criteria, {'links', 'path', 'back', 'move', 'search', 'preview'})
            levels = [r['level'] for r in manifest['runners']
                      if r['feature'] == 'garden-view' and r['target'] == target]
            self.assertEqual(levels, ['logic'])
