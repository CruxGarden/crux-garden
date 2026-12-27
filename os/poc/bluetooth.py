"""One unprivileged TV controller operation. BlueZ owns the pairing keys."""

import json
import os
import re
import sys
import time

OBJECTS = 'org.freedesktop.DBus.ObjectManager'
PROPERTIES = 'org.freedesktop.DBus.Properties'
ADAPTER = 'org.bluez.Adapter1'
DEVICE = 'org.bluez.Device1'
AGENTS = 'org.bluez.AgentManager1'
AGENT = 'org.bluez.Agent1'
AGENT_PATH = '/garden/crux/Controller'
RADIO = r'/org/bluez/hci[0-9]{1,5}'
PATH = re.compile(RADIO + r'/dev_[0-9A-F]{2}(?:_[0-9A-F]{2}){5}')
HID = {'00001124-0000-1000-8000-00805f9b34fb', '00001812-0000-1000-8000-00805f9b34fb'}
SIGNATURES = {
    (OBJECTS, 'GetManagedObjects'): '',
    (PROPERTIES, 'Set'): 'ssv',
    (ADAPTER, 'StartDiscovery'): '',
    (ADAPTER, 'StopDiscovery'): '',
    (ADAPTER, 'RemoveDevice'): 'o',
    (AGENTS, 'RegisterAgent'): 'os',
    (AGENTS, 'UnregisterAgent'): 'o',
    (DEVICE, 'Connect'): '',
    (DEVICE, 'Disconnect'): '',
    (DEVICE, 'CancelPairing'): '',
}


class Refused(Exception):
    pass


def require(condition, state='unsupported'):
    if not condition:
        raise Refused(state)


def error_state(error):
    if isinstance(error, Refused):
        return str(error)
    name = getattr(error, 'get_dbus_name', lambda: None)() or ''
    if name.endswith(('.NotAuthorized', '.AccessDenied', '.NotPermitted', '.Blocked')):
        return 'blocked'
    if name.endswith(('.UnknownObject', '.DoesNotExist')):
        return 'missing'
    if name.endswith(('.NotSupported', '.AuthenticationRejected', '.UnknownMethod')):
        return 'unsupported'
    if name.endswith(('.ServiceUnknown', '.NameHasNoOwner', '.Disconnected')):
        return 'unavailable'
    if name.endswith('.NotReady'):
        return 'off'
    return 'failed'


def pairing_agent(dbus, bus, owner, target):
    # No PIN, passkey, numeric comparison or service authorization methods.
    # BlueZ receives UnknownMethod for any such request. Never become default.
    class Agent(dbus.service.Object):
        @dbus.service.method(AGENT, in_signature='o', out_signature='', sender_keyword='sender')
        def RequestAuthorization(self, device, sender=None):
            if sender != owner or device != target:
                raise dbus.DBusException('Rejected', name='org.bluez.Error.Rejected')

        @dbus.service.method(AGENT, in_signature='', out_signature='')
        def Cancel(self):
            pass

        @dbus.service.method(AGENT, in_signature='', out_signature='')
        def Release(self):
            pass

    return Agent(bus, AGENT_PATH)


class Manager:
    def __init__(self, action):
        import dbus.service
        from dbus.mainloop.glib import DBusGMainLoop
        self.dbus = dbus
        self.deadline = time.monotonic() + {
            'pair': 60, 'connect': 60, 'scan': 16,
        }.get(action, 10)
        self.bus = dbus.SystemBus(mainloop=DBusGMainLoop())
        self.owner = self.bus.get_name_owner('org.bluez')

    def timeout(self, limit):
        remaining = self.deadline - time.monotonic()
        require(remaining > 0, 'failed')
        return min(remaining, limit)

    def call(self, path, interface, method, *args):
        return self.bus.call_blocking(self.owner, path, interface, method,
                                      SIGNATURES[interface, method], args,
                                      timeout=self.timeout(50 if method == 'Connect' else 4),
                                      byte_arrays=True)

    def pair(self, target):
        from gi.repository import GLib
        agent = pairing_agent(self.dbus, self.bus, self.owner, target)
        path = self.dbus.ObjectPath(AGENT_PATH)
        self.call('/org/bluez', AGENTS, 'RegisterAgent', path, 'NoInputNoOutput')
        try:
            # Dispatch callbacks on this same bus while Pair is pending.
            loop = GLib.MainLoop()
            result = []

            def finish(error=None):
                result.append(error)
                loop.quit()

            self.bus.call_async(self.owner, target, DEVICE, 'Pair', '', (), finish, finish,
                                timeout=self.timeout(42))
            loop.run()
            if result[0] is not None:
                error = result[0]
                if error.get_dbus_name() == 'org.freedesktop.DBus.Error.NoReply':
                    self.call(target, DEVICE, 'CancelPairing')
                raise error
        finally:
            self.call('/org/bluez', AGENTS, 'UnregisterAgent', path)
            agent.remove_from_connection()


def controller(props):
    # Bluetooth SIG Assigned Numbers, HID Appearance and Peripheral Class.
    # A generic HID UUID alone also matches keyboards and mice.
    appearance = props.get('Appearance', 0)
    kind = props.get('Class', 0) & 0x1fff
    if appearance in (0x03c3, 0x03c4) or kind in (0x0504, 0x0508):
        return True
    if not props.get('Paired') or appearance not in (0, 0x03c0) or kind not in (0, 0x0500):
        return False
    return bool(HID.intersection(props.get('UUIDs', ())) and re.search(
        r'\b(?:gamepad|joystick|game controller|wireless controller|xbox controller)\b',
        props.get('Name', ''), re.I))


def label(props):
    name = props.get('Name', '').strip()
    if (not name or not name.isprintable() or re.search('[<>&]', name)
            or re.search(r'(?i)(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}', name)):
        return 'Game controller'
    return name[:60]


def inventory(manager):
    objects = manager.call('/', OBJECTS, 'GetManagedObjects')
    require(len(objects) <= 8192, 'unavailable')
    adapters = sorted(path for path in objects
                      if re.fullmatch(RADIO, path) and ADAPTER in objects[path])
    require(adapters, 'unavailable')
    radio = next((p for p in adapters if objects[p][ADAPTER]['Powered']), adapters[0])
    if not objects[radio][ADAPTER]['Powered']:
        return radio, {'state': 'off', 'devices': []}, {}
    rows = []
    for path, interfaces in objects.items():
        props = interfaces.get(DEVICE)
        if (not props or not PATH.fullmatch(path) or not path.startswith(radio + '/')
                or props.get('Adapter') != radio or not controller(props)):
            continue
        rows.append({'id': str(path), 'name': label(props), 'paired': bool(props['Paired']),
                     'connected': bool(props['Connected'])})
    rows.sort(key=lambda row: (not row['connected'], not row['paired'], row['name'], row['id']))
    rows = rows[:32]
    return radio, {'state': 'ready', 'devices': rows}, {
        row['id']: objects[row['id']][DEVICE] for row in rows}


def run(manager, request):
    action = request['action']
    radio, result, devices = inventory(manager)
    if result['state'] == 'off' and action == 'powerOn':
        manager.call(radio, PROPERTIES, 'Set', ADAPTER, 'Powered', manager.dbus.Boolean(True))
        return inventory(manager)[1]
    if action in ('list', 'powerOn') or result['state'] == 'off':
        return result
    if action == 'scan':
        manager.call(radio, ADAPTER, 'StartDiscovery')
        try:
            time.sleep(8)
            # Snapshot before releasing our discovery session. BlueZ retains
            # temporary objects for a limited time. Always re-read on Pair.
            return inventory(manager)[1]
        finally:
            manager.call(radio, ADAPTER, 'StopDiscovery')

    target = request['id']
    require(target in devices, 'missing')
    props = devices[target]
    if action == 'pair':
        require(not props.get('Blocked'), 'blocked')
        require(not props['Paired'] and not props['Connected'])
        manager.pair(target)
        _, _, devices = inventory(manager)
        require(target in devices, 'missing')
        props = devices[target]
    require(props['Paired'], 'failed' if action == 'pair' else 'unsupported')
    if action in ('pair', 'connect'):
        require(not props.get('Blocked'), 'blocked')
        if not props['Connected']:
            manager.call(target, DEVICE, 'Connect')
    elif action == 'disconnect':
        require(props['Connected'], 'missing')
        manager.call(target, DEVICE, 'Disconnect')
    elif action == 'forget':
        require(not props['Connected'])
        manager.call(radio, ADAPTER, 'RemoveDevice', manager.dbus.ObjectPath(target))

    current, result, devices = inventory(manager)
    require(current == radio and result['state'] == 'ready', 'unavailable')
    if action == 'forget':
        require(target not in devices or not devices[target]['Paired'], 'failed')
    elif action == 'disconnect':
        require(target in devices and devices[target]['Paired'] and
                not devices[target]['Connected'], 'failed')
    else:
        require(target in devices, 'missing')
        require(devices[target]['Paired'] and devices[target]['Connected'], 'failed')
    return result


def parse(data):
    def unique(pairs):
        result = dict(pairs)
        require(len(result) == len(pairs))
        return result

    require(0 < len(data) <= 512 and b'\n' not in data.rstrip(b'\n') and data.count(b'\n') <= 1)
    value = json.loads(data.decode('utf-8'), object_pairs_hook=unique)
    require(type(value) is dict)
    action = value.get('action')
    if action in ('list', 'scan', 'powerOn'):
        require(len(value) == 1)
    else:
        require(action in ('pair', 'connect', 'disconnect', 'forget'))
        require(set(value) == {'action', 'id'} and type(value['id']) is str
                and PATH.fullmatch(value['id']))
    return value


def respond():
    import pwd
    try:
        require(os.geteuid() != 0 and pwd.getpwuid(os.geteuid()).pw_name == 'greetd', 'blocked')
        request = parse(sys.stdin.buffer.read(513))
    except (UnicodeError, ValueError, RecursionError, Refused) as error:
        return {'state': str(error) if isinstance(error, Refused) else 'unsupported', 'devices': []}
    except Exception:
        return {'state': 'unavailable', 'devices': []}
    try:
        manager = Manager(request['action'])
        return run(manager, request)
    except ImportError:
        return {'state': 'unavailable', 'devices': []}
    except Exception as error:
        return {'state': error_state(error), 'devices': []}


if __name__ == '__main__':
    import resource
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    with open(os.devnull, 'w') as null:
        os.dup2(null.fileno(), 2)
    print(json.dumps(respond()))
