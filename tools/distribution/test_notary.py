"""Exercise the operator's recovery path without an Apple account or upload."""
import contextlib
import io
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import notary


class NotaryTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.image = Path(tmp.name) / 'Crux Garden.dmg'
        self.image.write_bytes(b'signed')
        self.folder = Path(str(self.image) + '.notary')
        self.result = self.folder / self.image.name
        self.submission = '10000000-0000-4000-8000-000000000001'
        self.accepted = dict(id=self.submission, status='Accepted')
        self.calls = []
        self.failure = None

        def run(argv, check, **options):
            self.assertTrue(check)
            self.calls.append(argv)
            if self.failure in argv:
                raise subprocess.CalledProcessError(1, argv)
            if 'staple' in argv:
                argv[-1].write_bytes(b'stapled')
            timestamp = '' if self.failure == 'timestamp' else 'Timestamp=fixture'
            return subprocess.CompletedProcess(argv, 0, stderr=timestamp)

        runner = patch.object(notary.subprocess, 'run', side_effect=run)
        runner.start()
        self.addCleanup(runner.stop)
        client = patch.object(notary.subprocess, 'check_output')
        self.request = client.start()
        self.addCleanup(client.stop)
        self.submitted = json.dumps(dict(id=self.submission))
        self.request.side_effect = [self.submitted, json.dumps(self.accepted)]

    def process(self, product='Home', team='TESTTEAM00'):
        with contextlib.redirect_stdout(io.StringIO()):
            return notary.notarize(self.image, product, team, 'test-profile', 'requirement')

    def test_submit_then_validate_copy_and_no_overwrite(self):
        self.assertEqual(self.process(), self.result)
        self.assertEqual(self.image.read_bytes(), b'signed')
        self.assertEqual(self.result.read_bytes(), b'stapled')
        self.assertEqual([cmd[2] for cmd in self.calls[:2]], ['staple', 'validate'])
        self.assertEqual([cmd[0] for cmd in self.calls[2:]], ['codesign', 'codesign', 'spctl'])
        self.assertNotIn('test-profile', (self.folder / 'submission.json').read_text())
        with self.assertRaisesRegex(ValueError, 'already exists'):
            self.process()
        self.assertEqual(self.request.call_count, 2)

    def timeout(self):
        self.request.side_effect = [self.submitted, subprocess.TimeoutExpired('wait', 20),
                                    json.dumps(self.accepted)]
        with self.assertRaises(subprocess.TimeoutExpired):
            self.process()
        self.assertFalse(self.result.exists())
        self.assertEqual(self.calls, [])

    def test_timeout_then_resume(self):
        self.timeout()
        self.process()
        cmds = [c.args[0] for c in self.request.call_args_list]
        self.assertEqual([cmd[2] for cmd in cmds], ['submit', 'wait', 'wait'])
        self.assertIn('--no-wait', cmds[0])
        self.assertEqual(cmds[1], cmds[2])
        self.assertEqual(cmds[2][3], self.submission)

    def test_changed_candidate_stops_before_network(self):
        self.timeout()
        with self.assertRaisesRegex(ValueError, 'differs'):
            self.process(product='Installer')
        with self.assertRaisesRegex(ValueError, 'differs'):
            self.process(team='TESTTEAM01')
        self.image.write_bytes(b'replaced')
        with self.assertRaisesRegex(ValueError, 'differs'):
            self.process()
        self.assertEqual(self.request.call_count, 2)

    def test_lost_submit_reply_blocks_resubmission(self):
        self.request.side_effect = subprocess.CalledProcessError(1, 'submit')
        with self.assertRaises(subprocess.CalledProcessError):
            self.process()
        with self.assertRaisesRegex(ValueError, 'unknown'):
            self.process()
        self.assertEqual(self.request.call_count, 1)

    def test_wrong_id_or_rejection_blocks_stapling(self):
        self.timeout()
        for change in [dict(status='Invalid'), dict(id='20000000-0000-4000-8000-000000000002')]:
            self.request.side_effect = [json.dumps({**self.accepted, **change})]
            with self.assertRaisesRegex(ValueError, 'No acceptance'):
                self.process()
        self.assertEqual(self.calls, [])

    def test_midflight_change_blocks_stapling(self):
        def reply(argv):
            if 'wait' in argv:
                self.image.write_bytes(b'changed')
            return json.dumps(self.accepted)
        self.request.side_effect = reply
        with self.assertRaisesRegex(ValueError, 'changed'):
            self.process()
        self.assertEqual(self.calls, [])

    def test_each_failed_check_preserves_original_and_allows_resume(self):
        self.request.side_effect = None
        self.request.return_value = json.dumps(self.accepted)
        for self.failure in ['staple', 'validate', 'codesign', 'spctl']:
            with self.assertRaises(subprocess.CalledProcessError):
                self.process()
            self.assertEqual(self.image.read_bytes(), b'signed')
            self.assertFalse(self.result.exists())
        self.failure = 'timestamp'
        with self.assertRaisesRegex(ValueError, 'Missing timestamp'):
            self.process()
        self.assertFalse(self.result.exists())
        self.failure = None
        self.process()
        self.assertEqual(self.result.read_bytes(), b'stapled')
        self.assertEqual(sum('submit' in c.args[0] for c in self.request.call_args_list), 1)


if __name__ == '__main__':
    unittest.main()
