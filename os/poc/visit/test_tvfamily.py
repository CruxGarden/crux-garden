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


private_tv = json.dumps(dict(json.loads(meeting), signingKey='1'*64, peerKey='2'*64)).encode()
group_tv = json.dumps(dict(json.loads(meeting), token='d'*64, signingKey='5'*64,
                           groupKeys=['6'*64, '3'*64, '4'*64])).encode()
group_pass = json.dumps(dict(json.loads(relay), user='e'*32, credential='f'*64)).encode()


class FamilySetup(unittest.TestCase):
    def setUp(self):
        fixture = tempfile.TemporaryDirectory()
        self.addCleanup(fixture.cleanup)
        self.root = Path(fixture.name).resolve()
        self.folder = self.root / 'crux-garden'
        self.server = self.folder / 'tv-call.json'
        self.relay = self.folder / 'tv-relay.json'
        self.group = self.folder / 'tv-group.json'
        self.group_relay = self.folder / 'tv-group-relay.json'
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

    @patch('family_profile.subprocess.run')
    def test_second_group_approval_and_removal_preserve_private_files(self, crypto):
        crypto.return_value.returncode = 0
        crypto.return_value.stdout = bytes.fromhex('302a300506032b6570032100' + '3'*64)
        self.review('1', private_tv, 'PAIR')
        self.review('2', relay, 'SAVE')
        saved = [(f.read_bytes(), f.stat().st_ino) for f in (self.server, self.relay)]
        self.assertFalse(self.review('1', group_tv, 'GROUP'))
        self.assertFalse(self.review('7', group_pass, 'SAVE'))
        for wrong in (meeting, private_tv, group_pass):
            with self.assertRaises(ValueError):
                self.review('6', wrong, 'GROUP')
        with self.assertRaises(app.Cancelled):
            self.review('6', group_tv, 'SAVE')
        self.assertFalse(self.group.exists())
        self.review('6', group_tv, 'GROUP')
        self.assertFalse(self.review('6', group_tv, 'GROUP'))
        replacement = group_tv.replace(b'meet.', b'new.')
        with self.assertRaises(app.Cancelled):
            self.review('6', replacement, 'GROUP')
        self.review('6', replacement, 'REPLACE GROUP')
        self.review('7', group_pass, 'SAVE')
        new_pass = group_pass.replace(b'relay.', b'new.')
        with self.assertRaises(app.Cancelled):
            self.review('7', new_pass, 'SAVE')
        self.review('7', new_pass, 'REPLACE')
        self.assertEqual(json.loads(self.group.read_bytes()), json.loads(replacement))
        self.assertEqual(json.loads(self.group_relay.read_bytes()), json.loads(new_pass))
        self.assertFalse(self.review('9', word='LEAVE'))
        self.assertFalse(self.review('6', group_tv, 'REPLACE GROUP'))
        self.review('3')
        with self.assertRaises(app.Cancelled):
            self.review('8', word='LEAVE')
        self.review('8', word='REMOVE')
        with self.assertRaises(app.Cancelled):
            self.review('9', word='REMOVE')
        self.review('9', word='LEAVE')
        self.assertFalse(self.group.exists() or self.group_relay.exists())
        self.assertTrue(saved == [(f.read_bytes(), f.stat().st_ino) for f in (self.server, self.relay)])
        text = self.output.getvalue()
        for label in ('Three-TV group: https://new.example.org (group TV 2 of 3)',
                      'Group relay pass: turns:new.example.org:5349', 'Private calls are unchanged',
                      'paired TV', 'Use option 6'):
            self.assertIn(label, text)
        self.assertFalse(any(c*32 in text for c in '123456abcdef'))

    @patch('family_profile.subprocess.run')
    def test_independent_review_both_orders_and_separate_credentials(self, crypto):
        crypto.return_value.returncode = 0
        crypto.return_value.stdout = bytes.fromhex('302a300506032b6570032100' + '3'*64)
        other_group = group_tv.replace(b'd'*64, b'7'*64).replace(b'5'*64, b'8'*64)
        for primary_first in (False, True):
            first, second = ('1', '6') if primary_first else ('6', '1')
            self.review(first, group_tv, 'GROUP')
            self.assertFalse(self.review(second, other_group, 'GROUP'))
            self.review('5' if primary_first else '9', word='LEAVE')
            first_data, second_data = (private_tv, group_tv) if primary_first else (group_tv, private_tv)
            first_word, second_word = ('PAIR', 'GROUP') if primary_first else ('GROUP', 'PAIR')
            self.review(first, first_data, first_word)
            for field in ('token', 'signingKey'):
                wrong = json.loads(second_data)
                wrong[field] = json.loads(first_data)[field]
                self.assertFalse(self.review(second, json.dumps(wrong).encode(), second_word))
            self.review(second, second_data, second_word)
            first_pass, second_pass = ('2', '7') if primary_first else ('7', '2')
            self.review(first_pass, relay, 'SAVE')
            for field in ('user', 'credential'):
                wrong = json.loads(group_pass)
                wrong[field] = json.loads(relay)[field]
                self.assertFalse(self.review(second_pass, json.dumps(wrong).encode(), 'SAVE'))
            self.review(second_pass, group_pass, 'SAVE')
            original = (self.group.read_bytes(), self.group_relay.read_bytes())
            self.review('4', word='REMOVE')
            self.review('5', word='UNPAIR')
            self.assertTrue(original == (self.group.read_bytes(), self.group_relay.read_bytes()))
            self.review('8', word='REMOVE')
            self.review('9', word='LEAVE')

    @patch('family_profile.subprocess.run')
    def test_group_added_during_approval_cannot_create_a_second_group(self, crypto):
        crypto.return_value.returncode = 0
        crypto.return_value.stdout = bytes.fromhex('302a300506032b6570032100' + '3'*64)
        for first, second, remove in [('1', '6', '9'), ('6', '1', '5')]:
            def concurrent_change(*_):
                self.review(second, group_tv, 'GROUP')
                return 'GROUP'
            with patch.object(app, 'ask', side_effect=concurrent_change), self.assertRaises(ValueError):
                app.review(first, group_tv, -1)
            self.assertEqual(self.server.exists(), second == '1')
            self.assertEqual(self.group.exists(), second == '6')
            self.review(remove, word='LEAVE')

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

    def test_group_menu_uses_fixed_usb_filenames_and_review(self):
        with patch.object(family_usb, 'read_profile') as load, patch.object(app.subprocess, 'run') as run, \
                redirect_stdout(self.output):
            run.return_value.returncode = 0
            run.return_value.stdout = bytes.fromhex('302a300506032b6570032100' + '3'*64)
            for choice, source, data in (('6', 'meeting', group_tv), ('7', 'relay', group_pass),
                                         ('8', None, b''), ('9', None, b'')):
                load.reset_mock()
                load.return_value = data
                with patch.object(app, 'ask', return_value=choice):
                    self.assertEqual(app.menu(-1), 0)
                if source:
                    load.assert_called_once_with(source)
                else:
                    load.assert_not_called()
                self.assertEqual(run.call_args.args[0],
                                 ['/usr/bin/sudo', '-k', '--', '/usr/bin/tvfamily', '--review', choice])
                self.assertTrue(run.call_args.kwargs['input'] == data)
            run.reset_mock()
            load.return_value = private_tv
            with patch.object(app, 'ask', return_value='6'):
                self.assertEqual(app.menu(-1), 1)
            run.assert_not_called()

    def both(self, choice, data, *answers):
        with redirect_stdout(self.output), patch.object(app, 'ask', side_effect=answers) as prompt:
            result = app.review(choice, data, -1)
            self.assertEqual(prompt.call_count, len(answers))
            for caller in prompt.call_args_list:
                self.output.write(str(caller))
            return result

    @patch('family_profile.subprocess.run')
    def test_single_drive_requires_two_separate_approvals_in_the_selected_slot(self, crypto):
        crypto.return_value.returncode = 0
        crypto.return_value.stdout = bytes.fromhex('302a300506032b6570032100' + '3'*64)
        private = private_tv + b'\0' + relay
        trio = group_tv + b'\0' + group_pass
        with self.assertRaises(app.Cancelled):
            self.both('10', private, 'RELAY')
        self.assertFalse(self.folder.exists())
        self.assertEqual(self.both('10', private, 'PAIR', ''), 1)
        self.assertTrue(json.loads(self.server.read_bytes()) == json.loads(private_tv))
        self.assertFalse(self.relay.exists())
        unchanged = self.server.stat().st_ino
        self.assertEqual(self.both('10', private, 'RELAY'), 0)
        self.assertEqual(self.server.stat().st_ino, unchanged)
        self.assertEqual(self.both('11', trio, 'GROUP', 'RELAY'), 0)
        for file, expected in [(self.server, private_tv), (self.relay, relay), (self.group, group_tv),
                               (self.group_relay, group_pass)]:
            self.assertTrue(json.loads(file.read_bytes()) == json.loads(expected))
        self.assertEqual(self.both('11', trio), 0)
        self.assertEqual(self.both('10', private.replace(b'meet.', b'other.')), 1)
        self.assertEqual(self.both('11', trio.replace(b'relay.', b'new.')), 1)
        self.assertTrue(json.loads(self.group_relay.read_bytes()) == json.loads(group_pass))
        self.assertEqual(self.server.stat().st_ino, unchanged)
        text = self.output.getvalue()
        for notice in ('No pass added', 'option 2', 'Type RELAY', 'Type PAIR', 'Type GROUP',
                       'group TV 2 of 3', 'relay.example.org', 'expires', 'replace'):
            self.assertIn(notice, text)
        self.assertFalse(any(c*32 in text for c in '123456abcdef'))

    @patch('family_profile.subprocess.run')
    def test_both_preflight_rejects_wrong_kind_bad_framing_and_other_slot_credentials(self, crypto):
        crypto.return_value.returncode = 0
        crypto.return_value.stdout = bytes.fromhex('302a300506032b6570032100' + '3'*64)
        for invalid in (b'', relay, b'\0', meeting + b'\0bad', relay + b'\0' + meeting,
                        meeting + b'\0' + relay + b'\0', meeting + b'\0' + relay + b' ' * 4096,
                        group_tv + b'\0' + relay, meeting + b'\0' + meeting):
            with self.assertRaises(ValueError):
                self.both('10', invalid)
        for wrong in (meeting, private_tv):
            with self.assertRaises(ValueError):
                self.both('11', wrong + b'\0' + relay)
        with patch('family_profile.time.time', return_value=time.time()+3600), self.assertRaises(ValueError):
            self.both('10', private_tv + b'\0' + relay)
        self.assertFalse(self.folder.exists())
        self.both('10', meeting + b'\0' + relay, 'SAVE', 'RELAY')
        for other in (group_tv + b'\0' + relay, group_tv.replace(b'd'*64, b'a'*64) + b'\0' + group_pass):
            self.assertEqual(self.both('11', other), 1)
        self.assertFalse(self.group.exists() or self.group_relay.exists())

    def test_relay_cannot_follow_a_changed_owner_decision(self):
        data = private_tv + b'\0' + relay
        def change(_tty, lines, word):
            if 'Type PAIR' in word:
                return 'PAIR'
            self.assertIn('Type RELAY', word)
            with family_store.Store() as store:
                current = store.read('meeting')
                store.replace('meeting', current.replace(b'1'*64, b'7'*64), current)
            return 'RELAY'
        with redirect_stdout(self.output), patch.object(app, 'ask', side_effect=change):
            self.assertEqual(app.review('10', data, -1), 1)
        self.assertTrue(self.server.exists())
        self.assertFalse(self.relay.exists())
        self.assertIn('option 3', self.output.getvalue())

    def test_expiry_during_either_review_and_interrupted_second_prompt(self):
        now = time.time()
        data = meeting + b'\0' + relay
        with patch('family_profile.time.time', side_effect=[now, now+3600]):
            self.assertEqual(self.both('10', data, 'SAVE'), 1)
        self.assertIn('Neither file was saved', self.output.getvalue())
        self.assertFalse(self.server.exists())
        with patch('family_profile.time.time', side_effect=[now, now, now+3600]):
            self.assertEqual(self.both('10', data, 'SAVE', 'RELAY'), 1)
        self.assertTrue(self.server.exists())
        self.assertFalse(self.relay.exists())
        self.assertEqual(self.both('10', data, app.Cancelled()), 1)
        self.assertFalse(self.relay.exists())
        self.assertIn('No pass added', self.output.getvalue())

    def test_two_file_menu_transmits_only_bounded_documents_after_usb_cleanup(self):
        with patch.object(family_usb, 'read_both', return_value=(private_tv, relay)) as read, \
                patch.object(app, 'ask', return_value='10'), patch.object(app.subprocess, 'run') as run, \
                redirect_stdout(self.output):
            app.menu(-1)
            read.assert_called_once_with()
            run.assert_called_once_with(['/usr/bin/sudo', '-k', '--', '/usr/bin/tvfamily', '--review', '10'],
                                        input=private_tv + b'\0' + relay, check=False)
            run.reset_mock()
            read.return_value = (meeting, b'bad')
            self.assertEqual(app.menu(-1), 1)
            read.side_effect = ValueError()
            self.assertEqual(app.menu(-1), 1)
            run.assert_not_called()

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
            system.environ = {'SUDO_UID': '1001'}
            sys.stdin.buffer = io.BytesIO(b'x' * 9000)
            app.main(['--review', '11'])
            review.assert_called_with('11', b'x' * 8194, 12)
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

    def test_relay_approval_cannot_be_queued_with_the_first_decision(self):
        master, slave = os.openpty()
        self.addCleanup(os.close, master)
        self.addCleanup(os.close, slave)
        fcntl.ioctl(slave, app.termios.TIOCSWINSZ, struct.pack('HHHH', 24, 80, 0, 0))
        seen = bytearray()
        def respond():
            for message, reply in ((b'Enter to cancel', b'PAIR\nRELAY\n'), (b'Enter to skip', b'\n')):
                while message not in seen and app.select.select([master], [], [], 3)[0]:
                    seen.extend(os.read(master, 2048))
                os.write(master, reply)
        worker = threading.Thread(target=respond, daemon=True)
        worker.start()
        with patch.object(os, 'tcgetpgrp', return_value=os.getpgrp()), redirect_stdout(self.output):
            self.assertEqual(app.review('10', private_tv + b'\0' + relay, slave), 1)
        worker.join(5)
        self.assertFalse(worker.is_alive())
        self.assertIn(b'Enter to skip', seen)
        self.assertIn(b'turns:relay.example.org:5349', seen)
        self.assertNotIn(b'c'*64, seen)
        self.assertTrue(self.server.exists())
        self.assertFalse(self.relay.exists())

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
