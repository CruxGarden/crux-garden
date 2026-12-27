"""One local TV request. NetworkManager owns Wi-Fi profiles and their secrets."""

from hashlib import sha256
import json
import os
import re
import sys
import time
import uuid

NM = 'org.freedesktop.NetworkManager'
ROOT = '/org/freedesktop/NetworkManager'
DEVICE = NM + '.Device'
RADIO = DEVICE + '.Wireless'
AP = NM + '.AccessPoint'
ACTIVE = NM + '.Connection.Active'
PROFILE = NM + '.Settings.Connection'
PROPERTIES = 'org.freedesktop.DBus.Properties'
# Explicit input signatures. No proxy introspection or inferred variant types
# for the SSID, object paths, flags, nested settings and revision guard.
SIGNATURES = {
    (PROPERTIES, 'GetAll'): 's',
    (NM + '.Settings', 'ListConnections'): '',
    (RADIO, 'RequestScan'): 'a{sv}',
    (PROFILE, 'GetSettings'): '',
    (PROFILE, 'Delete'): '',
    (PROFILE, 'Update2'): 'a{sa{sv}}ua{sv}',
    (NM, 'AddAndActivateConnection2'): 'a{sa{sv}}ooa{sv}',
    (NM, 'ActivateConnection'): 'ooo',
    (DEVICE, 'Disconnect'): '',
}
WIFI = '802-11-wireless'
SEC = WIFI + '-security'
OWNER = 'user:greetd:'
MARKER = 'org.cruxgarden.home.wifi'
INVALID = 'Invalid Wi-Fi request.'
UNAVAILABLE = 'Wi-Fi access is unavailable. Check the device and try again.'
CHANGED = 'The network changed. Refresh and choose it again.'
UNSUPPORTED = 'This network needs setup outside Home.'
PASSWORD = 'Check the Wi-Fi password and try again.'
FAILED = 'Could not connect. Check the password or forget the saved network and try again.'
FIRST = 'Disconnect this network before forgetting it.'
SWITCH = 'Disconnect the current Wi-Fi network before switching.'
TIMEOUT = 'Wi-Fi did not finish in time. Refresh to check its status.'
OFF = 'Wi-Fi is off or unavailable.'
CACHED = 'Scan unavailable. Showing known networks.'
SESSION = 'Connected for this session. Could not save the network.'
CONNECTED = 'Connected to Wi-Fi.'
DISCONNECTED = 'Wi-Fi disconnected.'
FORGOTTEN = 'Saved network forgotten.'


class Refused(Exception):
    pass


def require(condition, reason=INVALID):
    if not condition:
        raise Refused(reason)


class Manager:
    def __init__(self):
        import dbus
        self.dbus = dbus
        self.deadline = time.monotonic() + 28
        self.bus = dbus.SystemBus()
        # A daemon restart invalidates the object paths and all picker IDs.
        self.owner = self.bus.get_name_owner(NM)

    def call(self, path, interface, method, *args):
        remaining = self.deadline - time.monotonic()
        require(remaining > 0, TIMEOUT)
        return self.bus.call_blocking(self.owner, path, interface, method,
                                      SIGNATURES[interface, method], args,
                                      timeout=min(remaining, 4), byte_arrays=True)

    def props(self, path, interface):
        return self.call(path, PROPERTIES, 'GetAll', interface)

    def scan(self, device):
        self.call(device, RADIO, 'RequestScan', self.dbus.Dictionary({}, signature='sv'))

    def settings(self, values):
        d = self.dbus
        return d.Dictionary({k: d.Dictionary(v, signature='sv') for k, v in values.items()},
                            signature='sa{sv}')

    def persist(self, path, settings, version, personal):
        d = self.dbus
        # GetSettings never supplies the password. NetworkManager preserves
        # its existing secrets when Update2 has none. Commit autojoin and
        # persistence together, only for the version we just checked.
        settings['connection']['autoconnect'] = d.Boolean(personal)
        self.call(path, PROFILE, 'Update2', self.settings(settings), d.UInt32(1),
                  d.Dictionary({'version-id': d.UInt64(version)}, signature='sv'))

    def activate(self, device, point, profile, ssid, method, password):
        d = self.dbus
        target = (d.ObjectPath(device), d.ObjectPath(point))
        if profile:
            active = self.call(ROOT, NM, 'ActivateConnection', d.ObjectPath(profile), *target)
            return profile, active, None
        uid = str(uuid.uuid4())
        settings = {
            'connection': {'id': 'Home Wi-Fi ' + uid, 'uuid': uid, 'type': WIFI,
                           'interface-name': self.props(device, DEVICE)['Interface'],
                           'permissions': d.Array([OWNER], signature='s'),
                           'autoconnect': d.Boolean(False)},
            WIFI: {'ssid': d.ByteArray(ssid), 'mode': 'infrastructure'},
            'user': {'data': d.Dictionary({MARKER: '1'}, signature='ss')},
        }
        if method != 'open':
            settings[SEC] = {'key-mgmt': method, 'psk': password,
                             'proto': d.Array(['rsn'], signature='s')}
        # NetworkManager deletes a volatile attempt on disconnect, including
        # failed passwords and attempts interrupted by the TV shutting down.
        profile, active, _ = self.call(
            ROOT, NM, 'AddAndActivateConnection2', self.settings(settings),
            *target, d.Dictionary({'persist': 'volatile'}, signature='sv'))
        return profile, active, uid


def name_of(ssid):
    if not isinstance(ssid, bytes) or not 1 <= len(ssid) <= 32:
        return
    try:
        name = ssid.decode('utf-8')
    except UnicodeDecodeError:
        return
    if name == name.strip() and name.isprintable():
        return name


def auth(point):
    if point['Mode'] != 2:  # infrastructure only
        return 'unsupported'
    rsn = int(point['RsnFlags'])
    if not rsn and not point['WpaFlags'] and not point['Flags'] & 1:
        return 'open'
    # Accept only RSN PSK or SAE, never legacy WPA alone, WEP, OWE or EAP.
    if rsn & ~0x5ff:
        return 'unsupported'
    if rsn & 0x400:
        return 'sae'
    return 'wpa-psk' if rsn & 0x100 else 'unsupported'


def owned(settings, interface):
    c = settings['connection']
    w = settings[WIFI]
    uid = c.get('uuid', '')
    if (not re.fullmatch('[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}', uid)
            or c.get('id') != 'Home Wi-Fi ' + uid or c.get('type') != WIFI
            or c.get('permissions') != [OWNER] or c.get('interface-name') != interface
            or c.get('controller') or c.get('secondaries')
            or settings.get('user', {}).get('data', {}).get(MARKER) != '1'
            or w.get('mode', 'infrastructure') != 'infrastructure' or w.get('hidden')
            or w.get('bssid') or '802-1x' in settings):
        return
    if SEC not in settings:
        return 'open' if not c.get('autoconnect', True) else None
    security = settings[SEC]
    if security.get('key-mgmt') in ('sae', 'wpa-psk') and security.get('proto') == ['rsn']:
        return security['key-mgmt']


def devices(manager):
    wired = False
    choices = []
    state = manager.props(ROOT, NM)
    for path in state['Devices']:
        info = manager.props(path, DEVICE)
        if info['DeviceType'] == 1 and info['State'] == 100:
            wired = True
        if (info['DeviceType'] == 2 and info['Managed'] and info['State'] >= 30
                and state['WirelessEnabled'] and state['WirelessHardwareEnabled']):
            choices.append((info['ActiveConnection'] == '/', path, info))
    return wired, min(choices, default=(None, None, None))[1:]


def scan(manager, device):
    try:
        previous = manager.props(device, RADIO)['LastScan']
        manager.scan(device)
        for _ in range(16):
            time.sleep(.25)
            if manager.props(device, RADIO)['LastScan'] > previous:
                return
    except Exception:
        pass
    return CACHED


def inventory(manager, rescan=False):
    wired, (device, info) = devices(manager)
    result = {'wifi': bool(device), 'wired': wired, 'networks': []}
    if not device:
        return {**result, 'message': OFF}, {}
    if rescan and scan(manager, device):
        result['message'] = CACHED
    radio = manager.props(device, RADIO)
    active = info['ActiveConnection']
    current = manager.props(active, ACTIVE)['Connection'] if active != '/' else None
    profiles = manager.call(ROOT + '/Settings', NM + '.Settings', 'ListConnections')
    require(len(profiles) <= 256 and len(radio['AccessPoints']) <= 512, UNAVAILABLE)
    known = {}
    for path in profiles:
        settings = manager.call(path, PROFILE, 'GetSettings')  # never GetSecrets
        if settings['connection']['type'] != WIFI:
            continue
        ssid = settings.get(WIFI, {}).get('ssid')
        if name_of(ssid):
            known.setdefault(ssid, []).append((path, settings))
    # Group access points by true SSID. Refuse conflicting security rather
    # than interpreting a second open transmitter as a saved network.
    seen = {}
    for path in radio['AccessPoints']:
        point = manager.props(path, AP)
        ssid = point['Ssid']
        if name_of(ssid) and 0 <= point['Strength'] <= 100:
            seen.setdefault(ssid, []).append((path, auth(point), int(point['Strength'])))
    actions = {}
    for ssid in seen.keys() | known.keys():
        points, matches = seen.get(ssid, []), known.get(ssid, [])
        profile, settings = matches[0] if len(matches) == 1 else (None, None)
        method = owned(settings, info['Interface']) if settings else None
        if not points and not method:
            continue  # do not list other users' remembered networks
        point, offered, strength = max(points, key=lambda p: p[2], default=(None, method, -1))
        is_active = bool(current and any(p == current for p, _ in matches))
        volatile = bool(method and manager.props(profile, PROFILE)['Flags'] & 0x04)
        if volatile and not is_active:
            continue
        if (matches and not method) or (is_active and (profile != current or info['State'] != 100)):
            offered = 'unsupported'
        elif any(p[1] != (method or offered) for p in points):
            # A changed router or mixed access points block joining. Keep
            # control of a unique Home profile using its own security mode.
            offered = 'conflict' if method else 'unsupported'
        uid = settings['connection']['uuid'] if method else None
        identity = [manager.owner, device, info['Interface'], radio.get('PermHwAddress'),
                    ssid.hex(), offered, method, uid, volatile]
        key = sha256(json.dumps(identity).encode()).hexdigest()
        kind = 'personal' if offered in ('sae', 'wpa-psk') else offered
        row = dict(id=key, name=name_of(ssid), strength=strength,
                   active=is_active, saved=bool(method) and not volatile, security=kind)
        actions[key] = (row, device, info, point, profile, ssid, method or offered, uid)
    rows = sorted((a[0] for a in actions.values()),
                  key=lambda r: (not r['active'], r['strength'] < 0, not r['saved'],
                                 -r['strength'], r['name']))
    result['networks'] = rows[:32]
    return result, {r['id']: actions[r['id']] for r in rows[:32]}


def verify_profile(manager, path, interface, uid, ssid, method):
    settings = manager.call(path, PROFILE, 'GetSettings')
    require(settings['connection']['uuid'] == uid and settings[WIFI]['ssid'] == ssid
            and owned(settings, interface) == method, CHANGED)
    return settings


def connect(manager, action, password):
    row, device, info, point, profile, ssid, method, saved = action
    require(point and not row['active'], CHANGED)
    # Do not displace another profile, including one activated outside Home.
    require(info['ActiveConnection'] == '/' and info['State'] == 30, SWITCH)
    live = manager.props(point, AP)
    require(live['Ssid'] == ssid and auth(live) == method and 0 <= live['Strength'] <= 100, CHANGED)
    if method == 'open' or saved:
        require(password is None)
    else:
        require(isinstance(password, str) and password.isprintable(), PASSWORD)
        if method == 'sae':
            require(1 <= len(password.encode()) <= 128, PASSWORD)
        else:
            require(re.fullmatch(r'[ -~]{8,63}|[0-9a-fA-F]{64}', password), PASSWORD)
    try:
        path, active, created = manager.activate(device, point, profile, ssid, method, password)
    except Exception:
        raise Refused(FAILED) from None
    try:
        for _ in range(60):
            status = manager.props(active, ACTIVE)
            require(status['Connection'] == path and status['Uuid'] == (saved or created), CHANGED)
            if status['State'] == 2:
                require(status['Devices'] == [device], CHANGED)
                props = manager.props(path, PROFILE)
                settings = verify_profile(manager, path, info['Interface'], saved or created,
                                          ssid, method)
                require(manager.props(device, DEVICE)['ActiveConnection'] == active, CHANGED)
                personal = method != 'open'
                if created or (personal and not settings['connection'].get('autoconnect', True)):
                    # An unrelated editor may have modified this profile
                    # while activation was pending. Do not persist its edits.
                    if created:
                        require(props['Flags'] & 0x04 and props['Unsaved']
                                and not settings['connection'].get('autoconnect', True), CHANGED)
                    else:
                        require(not props['Unsaved'], CHANGED)
                    if not props.get('VersionId'):
                        return SESSION
                    try:
                        manager.persist(path, settings, props['VersionId'], personal)
                    except Exception:
                        return SESSION
                return CONNECTED
            require(status['State'] == 1, FAILED)
            time.sleep(.3)
        raise Refused(TIMEOUT)
    except Refused:
        raise
    except Exception:
        raise Refused(FAILED) from None


def run(manager, request):
    op = request['op']
    require(op in ('scan', 'refresh', 'connect', 'disconnect', 'forget'))
    if op in ('disconnect', 'forget'):
        require(request.get('confirm') is True)
    result, actions = inventory(manager, op == 'scan')
    if op in ('scan', 'refresh'):
        return result
    action = actions.get(request['id'])
    require(action, CHANGED)
    row, device, info, point, profile, ssid, method, uid = action
    require(row['security'] != 'unsupported', UNSUPPORTED)
    if row['security'] == 'conflict':
        require(uid and op in ('disconnect', 'forget'), UNSUPPORTED)
    live = manager.props(device, DEVICE)
    require(live['Interface'] == info['Interface'] and live['Managed']
            and live['ActiveConnection'] == info['ActiveConnection'], CHANGED)
    if uid:
        verify_profile(manager, profile, info['Interface'], uid, ssid, method)
    if op == 'connect':
        require((method == 'open') == (request.get('confirm') is True))
        message = connect(manager, action, request.get('password'))
    elif op == 'disconnect':
        require(uid and row['active'], CHANGED)
        active = info['ActiveConnection']
        connection = manager.props(active, ACTIVE)
        require(connection['Connection'] == profile and connection['Uuid'] == uid
                and connection['State'] == 2 and connection['Devices'] == [device], CHANGED)
        live = manager.props(device, DEVICE)
        require(live['DeviceType'] == 2 and live['Managed'] and live['State'] == 100
                and live['ActiveConnection'] == active, CHANGED)
        # Device.Disconnect holds off autoactivation until manual activation.
        # It leaves all saved profiles and the Ethernet interface untouched.
        manager.call(device, DEVICE, 'Disconnect')
        for _ in range(20):
            if manager.props(device, DEVICE)['ActiveConnection'] == '/':
                break
            time.sleep(.2)
        else:
            raise Refused(TIMEOUT)
        message = DISCONNECTED
    else:
        require(uid and row['saved'], CHANGED)
        require(not row['active'], FIRST)
        for active in manager.props(ROOT, NM)['ActiveConnections']:
            require(manager.props(active, ACTIVE)['Connection'] != profile, FIRST)
        manager.call(profile, PROFILE, 'Delete')
        message = FORGOTTEN
    return {**inventory(manager)[0], 'message': message}


def parse(data):
    require(0 < len(data) <= 2048)
    def unique(pairs):
        result = dict(pairs)
        require(len(result) == len(pairs))
        return result
    value = json.loads(data.decode('utf-8'), object_pairs_hook=unique)
    require(type(value) is dict)
    op = value.get('op')
    if op in ('refresh', 'scan'):
        require(len(value) == 1)
    else:
        require(op in ('connect', 'disconnect', 'forget'))
        require(type(value.get('id')) is str and re.fullmatch('[a-f0-9]{64}', value['id']))
        if op == 'connect':
            require(set(value) <= {'op', 'id', 'confirm', 'password'})
            require('password' not in value or type(value['password']) is str)
        else:
            require(set(value) == {'op', 'id', 'confirm'})
        require('confirm' not in value or value['confirm'] is True)
    return value


def respond():
    try:
        import pwd
        require(os.geteuid() != 0 and pwd.getpwuid(os.geteuid()).pw_name == 'greetd', UNAVAILABLE)
        request = parse(sys.stdin.buffer.read(2049))
        return run(Manager(), request)
    except Refused as error:
        return {'error': str(error)}
    except Exception:
        # Neither D-Bus diagnostics nor malformed requests can reach the UI.
        return {'error': UNAVAILABLE}


if __name__ == '__main__':
    # A failed D-Bus conversion can include argument values in stderr.
    import resource
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    with open(os.devnull, 'w') as null:
        os.dup2(null.fileno(), 2)
    print(json.dumps(respond()))
