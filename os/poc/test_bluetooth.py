"""Synthetic controller fixtures only. Never open a system bus or scan a radio."""

from copy import deepcopy
import importlib.util
import io
import json
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

spec = importlib.util.spec_from_file_location('crux_bt', Path(__file__).with_name('bluetooth.py'))
bt = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bt)
RADIO = '/org/bluez/hci0'
PAD = RADIO + '/dev_00_00_00_00_00_01'
STICK = RADIO + '/dev_00_00_00_00_00_02'


class BusError(Exception):
    def get_dbus_name(self):
        return self.args[0]


def device(**values):
    return {bt.DEVICE: {'Adapter': RADIO, 'Name': 'Demo pad', 'Connected': False,
                        'Paired': False, **values}}


class Fake(bt.Manager):
    def __init__(self):
        self.objects = {RADIO: {bt.ADAPTER: {'Powered': True}},
                        PAD: device(Appearance=0x03c4), STICK: device(Class=0x2504)}
        self.operations = []
        self.dbus = SimpleNamespace(Boolean=bool, ObjectPath=str)

    def call(self, path, interface, method, *args):
        assert (interface, method) in bt.SIGNATURES
        if method == 'GetManagedObjects':
            assert path == '/'
            return deepcopy(self.objects)
        self.operations.append((path, method, args))
        if method == 'Set':
            assert path == RADIO and args == (bt.ADAPTER, 'Powered', True)
            self.objects[path][bt.ADAPTER]['Powered'] = True
        elif method in ('StartDiscovery', 'StopDiscovery'):
            assert path == RADIO and not args
        elif method == 'RemoveDevice':
            assert path == RADIO
            del self.objects[args[0]]
        elif method in ('Connect', 'Disconnect'):
            assert not args
            self.objects[path][bt.DEVICE]['Connected'] = method == 'Connect'
        else:
            raise AssertionError(method)

    def pair(self, target):
        self.operations.append((target, 'Pair', ()))
        self.objects[target][bt.DEVICE]['Paired'] = True


class BluetoothTest(unittest.TestCase):
    def setUp(self):
        self.m = Fake()
        self.pad = self.m.objects[PAD][bt.DEVICE]

    def request(self, action='list', **fields):
        data = json.dumps({'action': action, **fields}).encode() + b'\n'
        with patch.object(bt.os, 'geteuid', return_value=900), \
                patch('pwd.getpwuid', return_value=SimpleNamespace(pw_name='greetd')), \
                patch.object(bt.sys, 'stdin', SimpleNamespace(buffer=io.BytesIO(data))), \
                patch.object(bt, 'Manager', return_value=self.m):
            result = bt.respond()
        self.assertEqual(set(result), {'state', 'devices'})
        return result

    def test_off_and_absent_adapter(self):
        self.m.objects[RADIO][bt.ADAPTER]['Powered'] = False
        for action in ('list', 'scan'):
            self.assertEqual(self.request(action), {'state': 'off', 'devices': []})
        self.assertEqual(self.request('pair', id=PAD)['state'], 'off')
        self.assertEqual(self.m.operations, [])
        self.assertEqual(self.request('powerOn')['state'], 'ready')
        self.request('powerOn')
        self.assertEqual(self.m.operations, [(RADIO, 'Set', (bt.ADAPTER, 'Powered', True))])
        del self.m.objects[RADIO]
        self.assertEqual(self.request('powerOn'), {'state': 'unavailable', 'devices': []})

    def test_filter_and_sanitize(self):
        self.pad.update(Name='Demo\u202e', Alias='private', Address='private', Trusted=True)
        self.m.objects[STICK][bt.DEVICE]['Name'] = 'x' * 100
        for number, values in enumerate([
            {'Appearance': 0x03c1}, {'Class': 0x0580}, {'Appearance': 0x03c2},
            {'Class': 0x050c}, {'UUIDs': list(bt.HID), 'Name': 'Keyboard'}, {'Adapter': '/org/bluez/hci1'},
        ], 3):
            self.m.objects[PAD[:-1] + str(number)] = device(
                **{'Name': 'Wireless Controller', 'Paired': True, **values})
        self.m.objects[PAD + '/child'] = device(Appearance=0x03c4)
        rows = self.request()['devices']
        self.assertEqual(rows, [{'id': PAD, 'name': 'Game controller', 'paired': False,
                                 'connected': False},
                                {'id': STICK, 'name': 'x' * 60, 'paired': False,
                                 'connected': False}])
        for name in ('<b>Pad</b>', '00-00-00-00-00-01', 'Pad\nspoof', '  '):
            self.assertEqual(bt.label({'Name': name}), 'Game controller')

    def test_paired_hid_needs_controller_evidence(self):
        self.m.objects[PAD] = device(Name='Wireless Controller', UUIDs=list(bt.HID))
        self.assertEqual(len(self.request()['devices']), 1)
        self.m.objects[PAD][bt.DEVICE]['Paired'] = True
        self.assertEqual(self.request()['devices'][0]['id'], PAD)
        self.m.objects[PAD][bt.DEVICE]['Name'] = 'Office keyboard'
        self.assertEqual(len(self.request()['devices']), 1)

    def test_bounded_and_paired_first(self):
        for n in range(40):
            self.m.objects[PAD[:-2] + f'{n:02X}'] = device(Appearance=0x03c3)
        self.m.objects[STICK][bt.DEVICE].update(Paired=True, Connected=True, Name='Z')
        rows = self.request()['devices']
        self.assertEqual(len(rows), 32)
        self.assertEqual(rows[0]['id'], STICK)
        self.assertEqual(self.m.operations, [])

    def test_discovery_releases_own_session_even_on_failure(self):
        for failure in (None, RuntimeError('private')):
            self.m.operations.clear()
            with patch.object(bt.time, 'sleep', side_effect=failure) as sleep:
                result = self.request('scan')
                sleep.assert_called_once_with(8)
            self.assertEqual(result['state'], 'failed' if failure else 'ready')
            self.assertEqual(self.m.operations, [(RADIO, 'StartDiscovery', ()),
                                                 (RADIO, 'StopDiscovery', ())])

    def test_pair_reconnect_and_forget_only_selected_pad(self):
        for action in ('connect', 'forget'):
            self.assertEqual(self.request(action, id=PAD)['state'], 'unsupported')
        self.assertEqual(self.m.operations, [])
        for action in ('pair', 'disconnect', 'connect', 'disconnect', 'forget'):
            reply = self.request(action, id=PAD)
            self.assertEqual(reply['state'], 'ready')
            if action in ('pair', 'connect'):
                self.assertTrue(reply['devices'][0]['connected'])
                self.assertEqual(self.request('forget', id=PAD)['state'], 'unsupported')
        self.assertEqual(self.m.operations, [
            (PAD, 'Pair', ()), (PAD, 'Connect', ()), (PAD, 'Disconnect', ()),
            (PAD, 'Connect', ()), (PAD, 'Disconnect', ()), (RADIO, 'RemoveDevice', (PAD,))])
        self.assertEqual(self.request('pair', id=PAD)['state'], 'missing')
        self.assertFalse(self.m.objects[STICK][bt.DEVICE]['Paired'])

    def test_disconnect_requires_pairing_and_live_connection(self):
        self.pad.update(Connected=True)
        self.assertEqual(self.request('pair', id=PAD)['state'], 'unsupported')
        self.assertEqual(self.request('disconnect', id=PAD)['state'], 'unsupported')
        self.pad.update(Connected=False, Paired=True)
        self.assertEqual(self.request('disconnect', id=PAD)['state'], 'missing')
        self.assertEqual(self.m.operations, [])

    def test_recheck_after_pair_and_after_connect(self):
        def substitute(path):
            self.pad.update(Appearance=0x03c1, Paired=True)
        self.m.pair = substitute
        self.assertEqual(self.request('pair', id=PAD)['state'], 'missing')
        self.assertEqual(self.m.operations, [])
        self.pad.update(Appearance=0x03c4)
        call = self.m.call
        self.m.call = lambda path, iface, op: None if op == 'Connect' else call(path, iface, op)
        self.assertEqual(self.request('connect', id=PAD)['state'], 'failed')

    def test_reject_invalid_input_and_wrong_account(self):
        for data in (b'{"action":"list","action":"scan"}', b'{}', b'null', b'\xff',
                     b'{"action":"list"}\n{}', b' ' * 513, b'{"action":"pair"}'):
            with self.assertRaises((bt.Refused, ValueError)):
                bt.parse(data)
        for path in (PAD + '/child', PAD + '\n', PAD[:-1] + 'a', PAD.replace('hci0', '../hci0'),
                     'other', 123, None):
            self.assertEqual(self.request('pair', id=path)['state'], 'unsupported')
        self.assertEqual(self.request('list', id=PAD)['state'], 'unsupported')
        self.assertEqual(self.request('pair', id=PAD, pin='1234')['state'], 'unsupported')
        self.assertEqual(self.m.operations, [])
        with patch.object(bt.os, 'geteuid', return_value=0), patch.object(bt, 'Manager') as manager:
            self.assertEqual(bt.respond()['state'], 'blocked')
            manager.assert_not_called()

    def test_blocked_and_dbus_failure_suppress_diagnostics(self):
        self.pad.update(Blocked=True)
        self.assertEqual(self.request('pair', id=PAD)['state'], 'blocked')
        self.assertEqual(self.m.operations, [])
        for name, state in [('org.freedesktop.DBus.Error.AccessDenied', 'blocked'),
                            ('org.bluez.Error.NotSupported', 'unsupported'),
                            ('org.freedesktop.DBus.Error.ServiceUnknown', 'unavailable'),
                            ('org.bluez.Error.Failed', 'failed')]:
            with patch.object(self.m, 'call', side_effect=BusError(name, 'private')):
                self.assertEqual(self.request(), {'state': state, 'devices': []})

    def test_pair_dispatch_bound_to_one_bus_and_unregisters_on_timeout(self):
        for error in (None, BusError('org.freedesktop.DBus.Error.NoReply')):
            manager = object.__new__(bt.Manager)
            manager.owner = ':1.23'
            manager.bus = Mock()
            manager.dbus = self.m.dbus
            manager.deadline = bt.time.monotonic() + 60
            loop = Mock()
            gi = SimpleNamespace(GLib=SimpleNamespace(MainLoop=lambda: loop))

            def dispatch():
                args = manager.bus.call_async.call_args.args
                self.assertEqual(args[:6], (manager.owner, PAD, bt.DEVICE, 'Pair', '', ()))
                self.assertEqual(manager.bus.call_async.call_args.kwargs['timeout'], 42)
                if error:
                    args[7](error)
                else:
                    args[6]()

            loop.run.side_effect = dispatch
            with patch.dict(bt.sys.modules, {'gi.repository': gi}), \
                    patch.object(bt, 'pairing_agent') as agent:
                if error:
                    with self.assertRaises(BusError):
                        manager.pair(PAD)
                else:
                    manager.pair(PAD)
                agent.assert_called_once_with(manager.dbus, manager.bus, manager.owner, PAD)
                agent.return_value.remove_from_connection.assert_called_once_with()
            loop.quit.assert_called_once_with()
            calls = manager.bus.call_blocking.call_args_list
            expected = [('/org/bluez', bt.AGENTS, 'RegisterAgent', 'os',
                         (bt.AGENT_PATH, 'NoInputNoOutput'))]
            if error:
                expected.append((PAD, bt.DEVICE, 'CancelPairing', '', ()))
            expected.append(('/org/bluez', bt.AGENTS, 'UnregisterAgent', 'o', (bt.AGENT_PATH,)))
            self.assertEqual([c.args for c in calls], [(manager.owner, *call) for call in expected])

    def test_temporary_agent_pinned_to_daemon_and_selection(self):
        class Object:
            def __init__(self, bus, path):
                self.path = path

            def remove_from_connection(self):
                pass
        service = SimpleNamespace(Object=Object)
        service.method = lambda *a, **kw: lambda fn: fn
        dbus = SimpleNamespace(service=service, DBusException=lambda msg, name: BusError(name, msg))
        agent = bt.pairing_agent(dbus, None, ':1.2', PAD)
        agent.RequestAuthorization(PAD, sender=':1.2')
        for path, sender in ((STICK, ':1.2'), (PAD, ':1.3')):
            with self.assertRaises(BusError):
                agent.RequestAuthorization(path, sender=sender)
        for unsupported in ('RequestPinCode', 'RequestPasskey', 'RequestConfirmation',
                            'AuthorizeService'):
            self.assertFalse(hasattr(agent, unsupported))


if __name__ == '__main__':
    unittest.main()
