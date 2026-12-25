"""TV owner setup, using temporary files and synthetic credentials only."""

import importlib.util
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import patch


HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('family_profile', HERE / 'family_profile.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
parse_profile = module.parse_profile

MEETING = {'origin': 'https://meet.example:8443', 'token': 'a' * 43}
NOW = 1704067200
RELAY = {'format': 'crux-family-relay-1', 'address': 'turns:relay.example:5349',
         'user': 'a' * 32, 'credential': 'b' * 64, 'expires': NOW + 60}


def encode(value):
    return json.dumps(value).encode()


class FamilyProfile(unittest.TestCase):
    def reject(self, kind, data):
        with self.assertRaises(ValueError) as failure:
            parse_profile(kind, data)
        self.assertEqual(str(failure.exception), 'Invalid TV family profile.')
        self.assertIsNone(failure.exception.__context__)

    def test_meeting(self):
        for origin in ('https://meet.example', 'https://192.0.2.3:1', 'https://server:65535'):
            data = dict(MEETING, origin=origin, token='A0-_' * 32)
            self.assertEqual(parse_profile('meeting', encode(data))[1], origin)
        data = dict(MEETING, discovery='stun:meet.example:3478')
        canonical, label = parse_profile('meeting', encode(data))
        self.assertEqual(label, 'https://meet.example:8443 stun:meet.example:3478')
        self.assertEqual(json.loads(canonical), data)
        self.assertEqual(parse_profile('meeting', canonical), (canonical, label))
        self.assertEqual(parse_profile('meeting', encode(data).ljust(4096)), (canonical, label))

    def test_pair_requires_both_private_and_peer_fields_and_redacts_them(self):
        paired = dict(MEETING, signingKey='1' * 64, peerKey='2' * 64)
        raw, label = parse_profile('meeting', encode(paired))
        self.assertTrue(json.loads(raw) == paired)
        self.assertEqual(module.meeting_mode(raw), 'pair')
        self.assertEqual(module.meeting_mode(encode(MEETING)), 'manual')
        self.assertEqual(label, MEETING['origin'])
        for field in ('signingKey', 'peerKey'):
            missing = paired.copy()
            del missing[field]
            self.reject('meeting', encode(missing))
            for bad in ('0' * 64, 'a' * 63, 'A' * 64, 'b' * 65, 0, None, [], {}):
                self.reject('meeting', encode(dict(paired, **{field: bad})))
            self.reject('meeting', encode(dict(paired, token=paired[field])))
        self.reject('meeting', encode(dict(paired, peerKey=paired['signingKey'])))
        self.reject('meeting', encode(dict(paired, unknown='not accepted')))

    def test_group_rejects_wrong_shapes_unknown_members_and_missing_crypto(self):
        roster = ['2'*64, '3'*64, '4'*64]
        group = dict(MEETING, signingKey='1'*64, groupKeys=roster)
        for bad in (None, 'abc', {}, [None]*3, [], roster[:2], roster + ['5'*64],
                    ['1'*64, *roster[1:]], ['0'*64, *roster[1:]], [roster[1], *roster[1:]],
                    ['B'*64, *roster[1:]], ['b'*65, *roster[1:]]):
            self.reject('meeting', encode(dict(group, groupKeys=bad)))
        for bad in (dict(group, peerKey='5'*64), dict(group, discovery='stun:other.example:3478'),
                    dict(group, relay='turns:relay.example:5349'),
                    dict(group, token=roster[1]), dict(MEETING, groupKeys=roster)):
            self.reject('meeting', encode(bad))
        with patch.object(module, '_OPENSSL', '/nonexistent/openssl'):
            self.reject('meeting', encode(group))
        # A valid public key for a different TV cannot select a default seat.
        with patch.object(module.subprocess, 'run') as binary:
            binary.return_value.returncode = 0
            binary.return_value.stdout = bytes.fromhex('302a300506032b6570032100' + '5'*64)
            self.reject('meeting', encode(group))
            self.assertFalse(any('1'*64 in arg for arg in binary.call_args.args[0]))
            self.assertTrue(binary.call_args.kwargs['input'].endswith(bytes.fromhex('1'*64)))
            self.assertEqual(binary.call_args.kwargs['stderr'], subprocess.DEVNULL)

    def test_reject_ambiguous_or_unexpected_input(self):
        encoded = encode(MEETING)
        for data in (b'', None, encoded.decode(), b'\xff', b'[]', b'null', b'7',
                     b'[' * 1800 + b']' * 1800, b'{"private":NaN}', encoded.ljust(4097),
                     b'{"token":"secret",' + encoded[1:], b'{"\\u0074oken":"secret",' + encoded[1:],
                     encoded + encoded, encoded + b'\x00', encode(dict(MEETING, extra=True))):
            self.reject('meeting', data)
        self.reject('unknown', encoded)
        self.reject('relay', encoded)
        self.reject('meeting', encode(RELAY))

    def test_no_implicit_origin_changes_or_unsafe_summary(self):
        for origin in ('http://meet.example', 'https://User@example', 'https://Example.org',
                       'https://meet.example/', 'https://meet.example:443', 'https://host:0',
                       'https://host:0080', 'https://host:65536', 'https://a.b#fragment',
                       'https://host?query', 'https://h%6fst', 'https://ecł.example', 'https://-x.org',
                       'https://a..b', 'https://x-.org', 'https://host.', 'https://' + 'a' * 64,
                       'https://' + 'a.' * 127 + 'b', 'https://meet.example\r\n', 'https://\x1b[2J',
                       'https://' + MEETING['token'] + '.example', None, [], 0):
            self.reject('meeting', encode(dict(MEETING, origin=origin)))
        for ip in ('127.1', '127.0.0.01', '127.0.0.256', '2130706433', '017700000001',
                   '0x7f000001', '0x7f.0.0.1', '1.2.3.4.5', '[::1]'):
            self.reject('meeting', encode(dict(MEETING, origin='https://' + ip)))
        for token in ('a' * 42, 'a' * 129, 'a' * 43 + '=', 'a' * 43 + '\n', 42, None):
            self.reject('meeting', encode(dict(MEETING, token=token)))
        for discovery in ('stun:other.example:3478', 'stun:meet.example:0', 'stun:meet.example:1\n',
                          'stun:meet.example:65536', 'stun:meet.example:01', 'turns:meet.example:3478',
                          'stun:meet.example', '', [], None):
            self.reject('meeting', encode(dict(MEETING, discovery=discovery)))

    @patch('time.time', return_value=NOW)
    def test_relay(self, _):
        canonical, label = parse_profile('relay', encode(RELAY))
        self.assertEqual(label, 'turns:relay.example:5349 expires 2024-01-01T00:01:00Z')
        self.assertEqual(json.loads(canonical), RELAY)
        self.assertEqual(parse_profile('relay', canonical), (canonical, label))
        for expires in (NOW + 1, NOW + 90 * 86400):
            parse_profile('relay', encode(dict(RELAY, expires=expires)))

    @patch('time.time', return_value=NOW)
    def test_refuse_stale_pass_and_unsupported_relay(self, _):
        for field, invalid in {
            'expires': [NOW, NOW - 1, NOW + 90 * 86400 + 1, str(NOW + 1), NOW + 1.2, True],
            'credential': [None, 'b' * 63, 'c' * 65, 'A' * 64, 'd' * 64 + '\n'],
            'user': [0, 'a' * 31, 'a' * 33, 'g' * 32],
            'format': ['other'],
            'extra': [True],
            'address': ['turn:127.0.0.1:3478?transport=tcp', 'turns:relay:5349', 'turns:127.0.0.1:5349',
                        'turns:relay.example:0', 'turns:relay.example:65536', 'turns:relay.example:03478',
                        'turns:relay.example:3478\n', 'turns:user@relay.example:3478',
                        'turns:' + RELAY['user'] + '.example:3478', None],
        }.items():
            for value in invalid:
                self.reject('relay', encode(dict(RELAY, **{field: value})))
        self.reject('relay', b'{"credential":"secret",' + encode(RELAY)[1:])

    @unittest.skipUnless(shutil.which('node'), 'requires the Node operator tools')
    def test_generated_owner_files(self):
        tools = HERE.parents[2] / 'tools' / 'home-runtime'
        if not (tools / 'visit-meeting.cjs').is_file():
            self.skipTest('The device-only source kit excludes operator tools')
        with tempfile.TemporaryDirectory() as scratch:
            path = Path(scratch).resolve()
            meeting = path / 'meeting.json'
            relay = path / 'relay.json'
            for args in (
                [tools / 'visit-meeting.cjs', '--create', meeting, MEETING['origin']],
                [tools / 'family-pass.cjs', 'issue-family', path / 'grants', RELAY['address'], relay],
            ):
                subprocess.run(['node', *args], cwd=path, check=True, timeout=10, capture_output=True)
            for kind, file in [('meeting', meeting), ('relay', relay)]:
                data = file.read_bytes()
                canonical, label = parse_profile(kind, data)
                self.assertTrue(json.loads(canonical) == json.loads(data))
                self.assertTrue(label.isascii() and label.isprintable())
                if kind == 'meeting':
                    self.assertEqual(label, MEETING['origin'])
                else:
                    self.assertRegex(label, r'^turns:relay\.example:5349 expires [0-9T:-]+Z$')
            self.reject('relay', next((path / 'grants').glob('*.json')).read_bytes())
            pair = path / 'pair'
            subprocess.run(['node', tools / 'visit-meeting.cjs', '--pair-tvs', meeting, pair],
                           cwd=path, check=True, timeout=10, capture_output=True)
            for side in ('first', 'second'):
                data = (pair / side / 'family.json').read_bytes()
                canonical, label = parse_profile('meeting', data)
                self.assertEqual(module.meeting_mode(canonical), 'pair')
                self.assertEqual(label, MEETING['origin'])
                self.assertTrue(json.loads(canonical) == json.loads(data))

    @unittest.skipUnless(shutil.which('openssl') and shutil.which('node'), 'requires OpenSSL and Node')
    def test_generated_group_membership_and_seat(self):
        cli = HERE.parents[2] / 'tools/home-runtime/visit-meeting.cjs'
        if not cli.is_file():
            self.skipTest('The device-only source kit excludes operator tools')
        with tempfile.TemporaryDirectory() as scratch, patch.object(module, '_OPENSSL', shutil.which('openssl')):
            path = Path(scratch).resolve()
            meeting, group = path / 'meeting.json', path / 'group'
            meeting.write_bytes(encode(MEETING))
            meeting.chmod(0o600)
            subprocess.run(['node', cli, '--group-tvs', meeting, group],
                           cwd=path, check=True, timeout=10, capture_output=True)
            for seat, side in enumerate(('first', 'second', 'third'), 1):
                data = (group / side / 'family.json').read_bytes()
                canonical, label = parse_profile('meeting', data)
                self.assertEqual(module.meeting_mode(canonical), 'group')
                self.assertEqual(label, MEETING['origin'] + f' (group TV {seat} of 3)')
                self.assertTrue(json.loads(canonical) == json.loads(data))
                profile = json.loads(data)
                profile['discovery'] = 'stun:meet.example:3478'
                discovered, new_label = parse_profile('meeting', encode(profile))
                self.assertEqual(module.meeting_mode(discovered), 'group')
                self.assertEqual(new_label, MEETING['origin'] + f' stun:meet.example:3478 (group TV {seat} of 3)')
                profile['groupKeys'][seat-1] = '7'*64
                self.reject('meeting', encode(profile))


if __name__ == '__main__':
    unittest.main()
