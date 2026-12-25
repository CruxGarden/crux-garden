"""Simulate the administrator, USB and private console without invoking sudo."""
from contextlib import redirect_stdout
from importlib.machinery import SourceFileLoader
import importlib.util
import fcntl
import io
import struct
import threading
import json
import os
from pathlib import Path
import sys
import tempfile
import time
import unittest
from unittest.mock import patch
from types import SimpleNamespace

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
import family_store
import family_usb

loader = SourceFileLoader('tvfamily', str(HERE / 'tvfamily'))
app = importlib.util.module_from_spec(importlib.util.spec_from_loader(loader.name, loader))
loader.exec_module(app)
meeting = json.dumps({'origin': 'https://meet.example.org', 'token': 'a' * 64}).encode()
relay = json.dumps({'format': 'crux-family-relay-1', 'address': 'turns:relay.example.org:5349',
                    'user': 'b' * 32, 'credential': 'c' * 64, 'expires': int(time.time()) + 1800}).encode()


class FamilySetup(unittest.TestCase):
    def setUp(self):
        fixture = tempfile.TemporaryDirectory()
        self.addCleanup(fixture.cleanup)
        self.root = Path(fixture.name).resolve()
        self.folder = self.root / 'crux-garden'
        self.server = self.folder / 'tv-call.json'
        self.relay = self.folder / 'tv-relay.json'
        self.output = io.StringIO()
        for change in (patch.object(family_store, '_ETC', str(self.root)),
                       patch.object(family_store, '_OWNER', os.geteuid()),
                       patch.object(family_store, '_group', return_value=os.getegid())):
            change.start()
            self.addCleanup(change.stop)

    def review(self, choice, data=b'', word=''):
        with redirect_stdout(self.output), patch.object(app, 'ask', return_value=word) as prompt:
            app.review(choice, data, -1)
            if prompt.called:
                self.output.write(str(prompt.call_args))
        return prompt.called

    def test_confirm_status_rotate_and_forget(self):
        self.assertFalse(self.review('2', relay, 'SAVE'))
        self.assertFalse(self.folder.exists())
        self.assertTrue(self.review('1', meeting, 'SAVE'))
        self.assertEqual(json.loads(self.server.read_bytes()), json.loads(meeting))
        self.assertTrue(self.review('2', relay, 'SAVE'))
        self.assertFalse(self.review('3'))
        self.assertFalse(self.review('1', meeting, 'SAVE'))
        self.assertFalse(self.review('5', word='REMOVE'))
        changed = meeting.replace(b'meet.', b'new.')
        self.assertFalse(self.review('1', changed, 'SAVE'))
        self.assertEqual(json.loads(self.server.read_bytes()), json.loads(meeting))
        self.assertTrue(self.review('4', word='REMOVE'))
        self.assertFalse(self.relay.exists())
        self.assertTrue(self.review('1', changed, 'SAVE'))
        self.assertTrue(self.review('5', word='REMOVE'))
        self.assertFalse(self.server.exists())
        text = self.output.getvalue()
        for name in ('meet.example.org', 'new.example.org', 'relay.example.org:5349'):
            self.assertIn(name, text)
        for private in ('a'*64, 'b'*32, 'c'*64):
            self.assertNotIn(private, text)

    def test_review_pairing_replacement_and_explicit_removal(self):
        first = json.dumps(dict(json.loads(meeting), signingKey='1'*64, peerKey='2'*64)).encode()
        changed = json.dumps(dict(json.loads(meeting), signingKey='3'*64, peerKey='4'*64)).encode()
        self.review('1', meeting, 'SAVE')
        with self.assertRaises(app.Cancelled):
            self.review('1', first, 'SAVE')
        self.review('1', first, 'PAIR')
        before = self.server.read_bytes()
        self.review('3')
        self.assertFalse(self.review('1', meeting, 'SAVE'))
        self.assertTrue(self.server.read_bytes() == before)
        for word in ('SAVE', 'PAIR'):
            with self.assertRaises(app.Cancelled):
                self.review('1', changed, word)
        self.review('1', changed, 'REPLACE')
        self.assertTrue(json.loads(self.server.read_bytes()) == json.loads(changed))
        with self.assertRaises(app.Cancelled):
            self.review('5', word='REMOVE')
        self.review('5', word='UNPAIR')
        self.assertFalse(self.server.exists())
        self.review('1', meeting, 'SAVE')
        text = self.output.getvalue()
        for expected in ('paired TV', 'instead of comparing digits', 'replaces the current pairing',
                         'no longer trust', 'Compare the digits', 'Rotate the server token'):
            self.assertIn(expected, text)
        self.assertFalse(any(c*64 in text for c in '1234a'))

    @patch('family_profile.subprocess.run')
    def test_group_is_explicit_numbered_and_separate_from_private_visits(self, crypto):
        crypto.return_value.returncode = 0
        crypto.return_value.stdout = bytes.fromhex('302a300506032b6570032100' + '3'*64)
        profile = dict(json.loads(meeting), signingKey='1'*64, groupKeys=['2'*64, '3'*64, '4'*64])
        group = json.dumps(profile).encode()
        changed = json.dumps(dict(profile, groupKeys=['3'*64, '4'*64, '5'*64])).encode()
        private = json.dumps(dict(json.loads(meeting), signingKey='1'*64, peerKey='2'*64)).encode()
        for word in ('SAVE', 'PAIR', 'REPLACE', ''):
            with self.assertRaises(app.Cancelled):
                self.review('1', group, word)
        self.assertFalse(self.server.exists())
        self.review('1', group, 'GROUP')
        self.review('3')
        with self.assertRaises(app.Cancelled):
            self.review('2', relay, 'GROUP')
        self.assertFalse(self.review('1', private, 'PAIR'))
        self.assertFalse(self.review('1', meeting, 'SAVE'))
        self.assertFalse(self.relay.exists())
        with self.assertRaises(app.Cancelled):
            self.review('1', changed, 'GROUP')
        self.assertTrue(json.loads(self.server.read_bytes()) == profile)
        self.review('1', changed, 'REPLACE GROUP')
        self.assertTrue(json.loads(self.server.read_bytes()) == json.loads(changed))
        with self.assertRaises(app.Cancelled):
            self.review('5', word='UNPAIR')
        self.review('5', word='LEAVE')
        self.assertFalse(self.server.exists())
        self.review('1', private, 'PAIR')
        self.assertFalse(self.review('1', group, 'GROUP'))
        text = self.output.getvalue()
        for expected in ('group TV 2 of 3', 'group TV 1 of 3', 'All three can see and hear',
                         'Direct is the default', 'leave the three-TV group', 'previous members'):
            self.assertIn(expected, text)
        self.assertFalse(any(c*64 in text for c in '12345a'))

    @patch('family_profile.subprocess.run')
    def test_group_lookup_and_separate_relay_require_explicit_review(self, crypto):
        crypto.return_value.returncode = 0
        crypto.return_value.stdout = bytes.fromhex('302a300506032b6570032100' + '3'*64)
        profile = dict(json.loads(meeting), signingKey='1'*64, groupKeys=['2'*64, '3'*64, '4'*64],
                       discovery='stun:meet.example.org:3478')
        group = json.dumps(profile).encode()
        self.review('1', group, 'GROUP')
        original = self.server.read_bytes()
        self.assertFalse(self.relay.exists())
        with self.assertRaises(app.Cancelled):
            self.review('2', relay, '')
        self.assertFalse(self.relay.exists())
        self.assertTrue(self.review('2', relay, 'SAVE'))
        self.assertTrue(json.loads(self.relay.read_bytes()) == json.loads(relay))
        self.assertTrue(self.server.read_bytes() == original)
        self.assertFalse(self.review('5', word='LEAVE'))
        with patch('family_profile.time.time', return_value=time.time()+7200):
            self.review('3')
            self.assertIn('unusable or expired', self.output.getvalue())
            self.review('4', word='REMOVE')
        self.assertTrue(self.server.read_bytes() == original)
        self.assertFalse(self.relay.exists())
        text = self.output.getvalue()
        for public in ('stun:meet.example.org:3478', 'turns:relay.example.org:5349',
                       'Choosing Address lookup', 'separate pass for each TV', 'Direct stays the default',
                       'The relay carries calls only when chosen', 'group TV 2 of 3'):
            self.assertIn(public, text)
        self.assertFalse(any(c*32 in text for c in '1234abc'))

    def test_cancel_corruption_expiry_and_retry(self):
        for response in ('', 'save', 'SAVE ', 'REMOVE'):
            with self.assertRaises(app.Cancelled):
                self.review('1', meeting, response)
        for choice, data in [('1', b''), ('2', meeting), ('1', relay), ('3', b'SAVE'), ('4', b'bad')]:
            with self.assertRaises(ValueError):
                self.review(choice, data, 'SAVE')
        self.assertFalse(self.folder.exists())
        self.review('1', meeting, 'SAVE')
        with patch('family_profile.time.time', side_effect=[time.time(), time.time()+7200]):
            with self.assertRaises(ValueError):
                self.review('2', relay, 'SAVE')
        self.assertFalse(self.relay.exists())
        self.review('2', relay, 'SAVE')
        with patch('family_profile.time.time', return_value=time.time()+7200):
            self.review('3')
            self.assertIn('unusable or expired', self.output.getvalue())
            self.review('4', word='REMOVE')
        self.assertFalse(self.relay.exists())
        self.assertTrue(self.server.exists())

    def test_only_fixed_action_and_pipe_go_to_owner(self):
        with patch.object(family_usb, 'read_profile', return_value=meeting) as load, \
                patch.object(app.subprocess, 'run') as run, redirect_stdout(self.output):
            with patch.object(app, 'ask', return_value='1'):
                app.menu(-1)
                load.assert_called_once_with('meeting')
                run.assert_called_once_with(['/usr/bin/sudo', '-k', '--', '/usr/bin/tvfamily', '--review', '1'],
                                            input=meeting, check=False)
            run.reset_mock()
            load.return_value = b'invalid'
            with patch.object(app, 'ask', return_value='2'):
                self.assertEqual(app.menu(-1), 1)
            with patch.object(app, 'ask', return_value='1 --anything'):
                with self.assertRaises(app.Cancelled):
                    app.menu(-1)
            run.assert_not_called()
            load.reset_mock()
            with patch.object(app, 'ask', return_value='3'):
                app.menu(-1)
                load.assert_not_called()
                self.assertEqual(run.call_args.kwargs['input'], b'')

    def test_owner_boundary_and_bounded_pipe(self):
        # Substitute every system boundary. No live tty, user lookup or sudo.
        with patch.object(app, 'os') as system, patch.object(app, 'pwd') as users, \
                patch.object(app, 'review') as review, patch.object(app, 'menu') as menu, \
                patch.object(sys, 'stdin', SimpleNamespace(buffer=io.BytesIO(b'x' * 5000))):
            users.getpwnam.return_value.pw_uid = 23
            system.environ = {'SUDO_UID': '1001'}
            system.open.return_value = 12
            system.geteuid.return_value = 23
            with self.assertRaises(ValueError):
                app.main([])
            system.geteuid.return_value = 1001
            system.path.samefile.return_value = False
            with self.assertRaises(ValueError):
                app.main([])
            system.path.samefile.return_value = True
            with self.assertRaises(ValueError):
                app.main(['--review', '1'])
            menu.assert_not_called()
            app.main([])
            menu.assert_called_once_with(12)
            system.geteuid.return_value = 0
            system.environ = {'SUDO_UID': '23'}
            system.isatty.side_effect = lambda fd: fd != 0
            with self.assertRaises(ValueError):
                app.main(['--review', '1'])
            system.environ = {'SUDO_UID': '1001'}
            for args in ([], ['--review', 'bad'], ['--review', '1', 'extra']):
                with self.assertRaises(ValueError):
                    app.main(args)
            review.assert_not_called()
            app.main(['--review', '1'])
            review.assert_called_once_with('1', b'x' * 4097, 12)
            system.close.assert_called_with(12)

    def test_fresh_terminal_input_required_after_destination_is_shown(self):
        master, slave = os.openpty()
        self.addCleanup(os.close, master)
        self.addCleanup(os.close, slave)
        fcntl.ioctl(slave, app.termios.TIOCSWINSZ, struct.pack('HHHH', 24, 80, 0, 0))
        os.write(master, b'SAVE\n')
        seen = bytearray()

        def decline():
            while b'Enter to cancel' not in seen and app.select.select([master], [], [], 3)[0]:
                seen.extend(os.read(master, 1024))
            os.write(master, b'\n')

        responder = threading.Thread(target=decline, daemon=True)
        responder.start()
        with patch.object(os, 'tcgetpgrp', return_value=os.getpgrp()), self.assertRaises(app.Cancelled):
            app.review('1', meeting, slave)
        responder.join(5)
        self.assertIn(b'meet.example.org', seen)
        self.assertNotIn(b'a'*64, seen)
        self.assertFalse(self.folder.exists())

    def test_reject_background_clipped_timed_out_or_resized_approval(self):
        large = os.terminal_size((80, 24))
        small = os.terminal_size((35, 3))
        for fg, sizes, ready in [(False, [large], True), (True, [small], True),
                                 (True, [large], False), (True, [large, small], True)]:
            with patch.object(os, 'tcgetpgrp', return_value=os.getpgrp() if fg else -1), \
                    patch.object(os, 'get_terminal_size', side_effect=sizes), \
                    patch.object(app.termios, 'tcflush'), patch.object(os, 'write'), \
                    patch.object(app.select, 'select', return_value=([1] if ready else [], [], [])), \
                    patch.object(os, 'read') as read:
                with self.assertRaises(app.Cancelled):
                    app.ask(-1, ['Review'], 'Save?')
                read.assert_not_called()


if __name__ == '__main__':
    unittest.main()
