"""No real NetworkManager, wireless scans, credentials or system bus."""

from copy import deepcopy
import importlib.util
import io
import json
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('crux_wifi', Path(__file__).with_name('wifi.py'))
w = importlib.util.module_from_spec(spec)
spec.loader.exec_module(w)
PASSWORD = 'Synthetic test phrase'


def point(ssid=b'Garden', rsn=0x108):
    return {'Ssid': ssid, 'Strength': 70, 'Mode': 2, 'Flags': int(bool(rsn)),
            'RsnFlags': rsn, 'WpaFlags': 0}


class Fake(w.Manager):
    def __init__(self):
        self.owner = ':1.20'
        self.dbus = SimpleNamespace(ObjectPath=str, ByteArray=bytes, Boolean=bool,
                                    UInt32=int, UInt64=int,
                                    Dictionary=lambda d, signature: d,
                                    Array=lambda a, signature: a)
        self.device = {'Managed': True, 'DeviceType': 2, 'Interface': 'wlan0',
                       'State': 30, 'ActiveConnection': '/'}
        self.manager = {'Devices': ['/wifi', '/wired'], 'WirelessEnabled': True,
                        'WirelessHardwareEnabled': True, 'ActiveConnections': ['/other']}
        self.profiles = {}
        self.points = {'/ap': point()}
        self.last = 10
        self.activation = 2
        self.modifications = []
        self.unsaved = True
        self.version = 1234
        self.deny_save = False
        self.blocked = False

    def props(self, path, interface):
        if interface == w.NM:
            return self.manager
        if interface == w.DEVICE:
            return self.device if path == '/wifi' else {'DeviceType': 1, 'State': 100}
        if interface == w.RADIO:
            return {'LastScan': self.last, 'AccessPoints': list(self.points)}
        if interface == w.AP:
            return self.points[path]
        if interface == w.ACTIVE:
            if path == '/other':
                return {'Connection': '/wiredProfile'}
            assert path == '/active'
            status = {'State': self.activation, 'Connection': '/profile', 'Devices': ['/wifi'],
                      'Uuid': self.profiles['/profile']['connection']['uuid']}
            if self.activation == 4 and self.unsaved:
                del self.profiles['/profile']
            return status
        if interface == w.PROFILE:
            return {'Unsaved': self.unsaved, 'Flags': 5 if self.unsaved else 0,
                    'VersionId': self.version}
        raise AssertionError(interface)

    def call(self, path, interface, method, *args):
        assert (interface, method) in w.SIGNATURES
        if method == 'GetSettings':
            return deepcopy(self.profiles[path])
        if method == 'ListConnections':
            return list(self.profiles)
        self.modifications.append(method)
        if method == 'RequestScan':
            self.last += 1
        elif method in ('ActivateConnection', 'AddAndActivateConnection2'):
            assert path == w.ROOT and args[1:3] == ('/wifi', '/ap')
            if method == 'AddAndActivateConnection2':
                assert args[3] == {'persist': 'volatile'}
                assert args[0]['connection']['autoconnect'] is False
                self.unsaved = True
                self.profiles['/profile'] = deepcopy(args[0])
                sec = self.profiles['/profile'].get(w.SEC)
                self.secret = sec.pop('psk') if sec else None
            else:
                assert args[0] == '/profile'
            if self.activation == 2:
                self.device.update(State=100, ActiveConnection='/active')
                self.manager['ActiveConnections'].append('/active')
                self.blocked = False
            return ('/profile', '/active', {}) if len(args) == 4 else '/active'
        elif method == 'Update2':
            assert path == '/profile' and self.activation == 2
            assert args[1:] == (1, {'version-id': self.version})
            assert 'psk' not in args[0].get(w.SEC, {})
            if self.deny_save:
                raise PermissionError('unavailable')
            self.profiles[path] = deepcopy(args[0])
            self.unsaved = False
        elif method == 'Disconnect':
            assert path == '/wifi' and not args
            self.blocked = True
            self.device.update(State=30, ActiveConnection='/')
            self.manager['ActiveConnections'].remove('/active')
            if self.unsaved:
                del self.profiles['/profile']
        elif method == 'Delete':
            del self.profiles[path]
        else:
            raise AssertionError(method)


class WifiTest(unittest.TestCase):
    def setUp(self):
        self.m = Fake()
        timer = patch.object(w.time, 'sleep')
        self.sleep = timer.start()
        self.addCleanup(timer.stop)

    def request(self, op='refresh', **fields):
        request = w.parse(json.dumps({'op': op, **fields}).encode())
        reply = w.run(self.m, request)
        for secret in (PASSWORD, '/profile', 'wlan0', '/ap', 'greetd'):
            self.assertNotIn(secret, json.dumps(reply))
        return reply

    def row(self):
        return self.request()['networks'][0]

    def join(self):
        return self.request('connect', id=self.row()['id'], password=PASSWORD)['networks'][0]

    def test_explicit_dbus_signatures_and_nested_variants_without_a_bus(self):
        # Run the production serializer with tagged fake D-Bus types. Never
        # instantiate a SystemBus or ask an actual service for introspection.
        class Typed(dict):
            def __init__(self, values, signature):
                super().__init__(values)
                self.signature = signature

        class ByteArray(bytes):
            pass

        class UInt32(int):
            pass

        class UInt64(int):
            pass

        manager = object.__new__(w.Manager)
        manager.owner = ':1.234'
        manager.deadline = w.time.monotonic() + 20
        manager.dbus = SimpleNamespace(Dictionary=Typed, ByteArray=ByteArray, Boolean=bool,
                                       UInt32=UInt32, UInt64=UInt64, ObjectPath=str,
                                       Array=lambda values, signature: (signature, values))
        calls = []

        def send(owner, path, interface, method, signature, args, timeout, byte_arrays):
            self.assertTrue(0 < timeout <= 4 and byte_arrays)
            self.assertEqual(owner, manager.owner)
            calls.append((method, signature, args))
            if method == 'GetAll':
                return {'Interface': 'wlan0'}
            if method == 'AddAndActivateConnection2':
                return '/profile', '/active', {}

        manager.bus = SimpleNamespace(call_blocking=send)
        manager.scan('/wifi')
        manager.activate('/wifi', '/ap', None, b'Garden', 'sae', PASSWORD)
        settings, device, point_path, options = calls[-1][2]
        self.assertEqual((device, point_path), ('/wifi', '/ap'))
        self.assertEqual(options.signature, 'sv')
        self.assertEqual(settings.signature, 'sa{sv}')
        self.assertTrue(all(group.signature == 'sv' for group in settings.values()))
        self.assertIsInstance(settings[w.WIFI]['ssid'], ByteArray)
        self.assertEqual(settings['connection']['permissions'], ('s', [w.OWNER]))
        self.assertEqual(settings[w.SEC]['proto'], ('s', ['rsn']))
        self.assertEqual(settings['user']['data'].signature, 'ss')
        self.assertFalse(settings['connection']['autoconnect'])
        settings[w.SEC].pop('psk')
        manager.persist('/profile', settings, 2**40, True)
        saved, flags, options = calls[-1][2]
        self.assertTrue(saved['connection']['autoconnect'])
        self.assertIsInstance(flags, UInt32)
        self.assertIsInstance(options['version-id'], UInt64)
        self.assertEqual(options['version-id'], 2**40)
        manager.activate('/wifi', '/ap', '/profile', b'Garden', 'sae', None)
        self.assertEqual([(name, sig) for name, sig, _ in calls], [
            ('RequestScan', 'a{sv}'), ('GetAll', 's'),
            ('AddAndActivateConnection2', 'a{sa{sv}}ooa{sv}'),
            ('Update2', 'a{sa{sv}}ua{sv}'), ('ActivateConnection', 'ooo')])
        with self.assertRaises(KeyError):
            manager.call('/profile', w.PROFILE, 'GetSecrets', w.SEC)

    def test_personal_connection_reuse_and_forget(self):
        self.assertTrue(self.request('scan')['wired'])
        self.assertEqual(self.m.modifications, ['RequestScan'])
        old = self.row()['id']
        self.assertEqual(self.row()['strength'], 70)
        self.assertRegex(old, '^[a-f0-9]{64}$')
        active = self.join()
        self.assertTrue(active['active'] and active['saved'])
        self.assertNotEqual(active['id'], old)
        self.assertEqual(self.m.secret, PASSWORD)
        self.assertEqual(self.m.profiles['/profile'][w.SEC]['key-mgmt'], 'wpa-psk')
        self.assertEqual(self.m.modifications[-1], 'Update2')
        self.assertTrue(self.m.profiles['/profile']['connection']['autoconnect'])
        key = active['id']
        with self.assertRaisesRegex(w.Refused, 'before forgetting'):
            self.request('forget', id=key, confirm=True)
        self.request('disconnect', id=key, confirm=True)
        self.assertTrue(self.m.blocked)
        self.assertTrue(self.m.profiles['/profile']['connection']['autoconnect'])
        with self.assertRaises(w.Refused):
            self.request('connect', id=key, password=PASSWORD)
        self.assertTrue(self.request('connect', id=key)['networks'][0]['active'])
        self.assertEqual(self.m.modifications[-1], 'ActivateConnection')
        self.assertFalse(self.m.blocked)
        self.request('disconnect', id=key, confirm=True)
        self.m.points.clear()
        self.assertEqual(self.row()['strength'], -1)
        with self.assertRaises(w.Refused):
            self.request('connect', id=key)
        self.assertFalse(self.request('forget', id=key, confirm=True)['networks'])
        self.assertEqual(self.m.manager['ActiveConnections'], ['/other'])

    def test_changed_security_allows_only_confirmed_profile_removal(self):
        original = self.join()['id']
        self.m.points['/new'] = point(rsn=0x408)
        active = self.row()
        self.assertEqual(active['security'], 'conflict')
        self.assertTrue(active['active'] and active['saved'])
        with self.assertRaises(w.Refused):
            self.request('disconnect', id=original, confirm=True)
        with self.assertRaises(w.Refused):
            self.request('disconnect', id=active['id'])
        self.request('disconnect', id=active['id'], confirm=True)
        self.m.points['/ap'] = self.m.points.pop('/new')  # The router now uses WPA3 only.
        saved = self.row()
        self.assertEqual(saved['security'], 'conflict')
        self.assertTrue(saved['saved'] and not saved['active'])
        with self.assertRaises(w.Refused):
            self.request('connect', id=saved['id'])
        with self.assertRaises(w.Refused):
            self.request('forget', id=saved['id'])
        self.assertEqual(self.m.modifications, ['AddAndActivateConnection2', 'Update2', 'Disconnect'])
        self.request('forget', id=saved['id'], confirm=True)
        self.assertFalse(self.row()['saved'])
        with self.assertRaises(w.Refused):
            self.request('connect', id=self.row()['id'])
        self.assertTrue(self.join()['active'])
        self.assertEqual(self.m.profiles['/profile'][w.SEC]['key-mgmt'], 'sae')

    def test_conflict_requires_unique_unchanged_home_profile(self):
        self.join()
        self.m.points['/second'] = point(rsn=0)
        key = self.row()['id']
        settings = self.m.profiles['/profile']
        for change in (patch.dict(settings['connection'], permissions=[]),
                       patch.dict(self.m.profiles, {'/copy': deepcopy(settings)}),
                       patch.dict(self.m.device, State=70)):
            with change:
                row = self.row()
                self.assertEqual(row['security'], 'unsupported')
                for stale_or_new in (key, row['id']):
                    with self.assertRaises(w.Refused):
                        self.request('disconnect', id=stale_or_new, confirm=True)
        with patch.dict(settings[w.SEC], {'key-mgmt': 'sae'}):
            with self.assertRaises(w.Refused):
                self.request('disconnect', id=key, confirm=True)
        self.assertEqual(self.m.modifications, ['AddAndActivateConnection2', 'Update2'])

    def test_open_requires_confirmation_even_saved(self):
        self.m.points['/ap'] = point(rsn=0)
        for _ in range(2):
            key = self.row()['id']
            with self.assertRaises(w.Refused):
                self.request('connect', id=key)
            self.request('connect', id=key, confirm=True)
            self.assertNotIn(w.SEC, self.m.profiles['/profile'])
            self.assertFalse(self.m.profiles['/profile']['connection']['autoconnect'])
            self.request('disconnect', id=self.row()['id'], confirm=True)

    def test_no_autojoin_or_saved_password_when_persistence_fails(self):
        self.m.deny_save = True
        reply = self.request('connect', id=self.row()['id'], password=PASSWORD)
        self.assertEqual(reply['message'], w.SESSION)
        active = reply['networks'][0]
        self.assertTrue(active['active'])
        self.assertFalse(active['saved'])
        self.assertFalse(self.m.profiles['/profile']['connection']['autoconnect'])
        self.request('disconnect', id=active['id'], confirm=True)
        self.assertFalse(self.m.profiles)

    def test_reconnect_promotes_an_older_personal_profile_only_after_success(self):
        key = self.join()['id']
        self.request('disconnect', id=key, confirm=True)
        self.m.profiles['/profile']['connection']['autoconnect'] = False
        self.m.activation = 4
        with self.assertRaises(w.Refused):
            self.request('connect', id=key)
        self.assertFalse(self.m.profiles['/profile']['connection']['autoconnect'])
        self.m.activation = 2
        self.request('connect', id=key)
        self.assertTrue(self.m.profiles['/profile']['connection']['autoconnect'])

    def test_last_moment_replacement_cannot_receive_a_password_or_be_deleted(self):
        key = self.row()['id']
        original = self.m.props
        reads = iter([point(), point(b'Unexpected')])
        with patch.object(self.m, 'props', side_effect=lambda p, i:
                          next(reads) if i == w.AP else original(p, i)):
            with self.assertRaisesRegex(w.Refused, 'changed'):
                self.request('connect', id=key, password=PASSWORD)
        self.assertEqual(self.m.modifications, [])
        saved = self.join()['id']
        self.request('disconnect', id=saved, confirm=True)
        current = self.m.profiles['/profile']
        other = deepcopy(current)
        other['connection']['permissions'] = []
        reads = iter([current, other])
        call = self.m.call
        with patch.object(self.m, 'call', side_effect=lambda p, i, m, *args:
                          next(reads) if m == 'GetSettings' else call(p, i, m, *args)):
            with self.assertRaisesRegex(w.Refused, 'changed'):
                self.request('forget', id=saved, confirm=True)
        self.assertNotIn('Delete', self.m.modifications)

    def test_sae_and_failed_password(self):
        self.m.points['/ap'] = point(rsn=0x408)
        self.m.activation = 4
        with self.assertRaisesRegex(w.Refused, 'Could not connect'):
            self.join()
        self.assertEqual(self.m.modifications, ['AddAndActivateConnection2'])
        self.assertFalse(self.m.profiles)
        self.m.activation = 2
        self.request('connect', id=self.row()['id'], password='Åbc')
        self.assertEqual(self.m.profiles['/profile'][w.SEC]['key-mgmt'], 'sae')
        self.assertTrue(self.m.profiles['/profile']['connection']['autoconnect'])

    def test_unrelated_profiles_and_duplicates_cannot_be_modified(self):
        key = self.join()['id']
        settings = self.m.profiles['/profile']
        for field, bad in [('permissions', []), ('uuid', 'other'), ('interface-name', 'other'),
                           ('type', 'vpn'), ('id', 'renamed'), ('controller', 'other')]:
            with patch.dict(settings['connection'], {field: bad}):
                with self.assertRaises(w.Refused):
                    self.request('disconnect', id=key, confirm=True)
        self.m.profiles['/second'] = deepcopy(settings)
        self.assertEqual(self.row()['security'], 'unsupported')
        with self.assertRaises(w.Refused):
            self.request('forget', id=key, confirm=True)
        self.assertEqual(self.m.modifications, ['AddAndActivateConnection2', 'Update2'])

    def test_wrong_ids_passwords_and_unsafe_networks(self):
        key = self.row()['id']
        for value in ('short', 'x' * 64, 'x' * 65, 'abcdefgh\n', 'ñ' * 9):
            with self.assertRaises(w.Refused):
                self.request('connect', id=key, password=value)
        for change in ({'Mode': 3}, {'RsnFlags': 0x200}, {'RsnFlags': 0x800},
                       {'RsnFlags': 0}, {'RsnFlags': 0, 'WpaFlags': 0x108}):
            with patch.dict(self.m.points['/ap'], change):
                self.assertEqual(self.row()['security'], 'unsupported')
                with self.assertRaises(w.Refused):
                    self.join()
        self.m.points['/evil'] = point(rsn=0)
        self.assertEqual(self.row()['security'], 'unsupported')
        self.m.points.clear()
        for ssid in (b'', b'\xff', b'\x01', b'x' * 33, 'A\u202eB'.encode()):
            self.m.points['/ap'] = point(ssid)
            self.assertFalse(self.request()['networks'])
        self.m.points['/ap'] = point(b'Elsewhere')
        with self.assertRaises(w.Refused):
            self.request('connect', id=key, password=PASSWORD)
        self.assertEqual(self.m.modifications, [])

    def test_disabled_wifi_and_bounded_scan_and_activation(self):
        with patch.dict(self.m.manager, WirelessEnabled=False):
            self.assertEqual(self.request(), {'wifi': False, 'wired': True,
                                               'networks': [], 'message': w.OFF})
        with patch.object(self.m, 'scan'):
            self.assertEqual(self.request('scan')['message'], w.CACHED)
            self.assertEqual(self.sleep.call_count, 16)
        self.m.activation = 1
        with self.assertRaisesRegex(w.Refused, 'finish in time'):
            self.join()
        self.assertNotIn('Update2', self.m.modifications)
        self.assertFalse(self.m.profiles['/profile']['connection']['autoconnect'])

    def test_malformed_input_and_bounded_reply(self):
        key = self.row()['id']
        for body in [{'op': 'forget', 'id': key}, {'op': 'disconnect', 'id': key, 'confirm': 1},
                     {'op': 'scan', 'password': PASSWORD}, {'op': 'connect', 'id': '/path'},
                     {'op': 'connect', 'id': key, 'ssid': 'raw'}, {'op': 'unknown'}]:
            with self.assertRaises(w.Refused):
                w.parse(json.dumps(body).encode())
        with self.assertRaises(w.Refused):
            w.parse(b'{"op":"scan","op":"refresh"}')
        self.m.points = {str(i): point(str(i).encode()) for i in range(40)}
        self.assertEqual(len(self.request()['networks']), 32)

    def test_no_raw_system_errors_or_password_in_reply(self):
        body = json.dumps({'op': 'connect', 'id': self.row()['id'], 'password': PASSWORD}).encode()
        with patch.object(w, 'Manager', side_effect=RuntimeError(PASSWORD)), \
             patch.object(w.os, 'geteuid', return_value=1234), \
             patch('pwd.getpwuid', return_value=SimpleNamespace(pw_name='greetd')), \
             patch.object(w.sys, 'stdin', SimpleNamespace(buffer=io.BytesIO(body))):
            self.assertEqual(w.respond(), {'error': w.UNAVAILABLE})


if __name__ == '__main__':
    unittest.main()
