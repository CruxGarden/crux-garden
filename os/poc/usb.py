"""Unprivileged, one-request UDisks2 client for the local TV session."""

from hashlib import sha256
import json
import os
from pathlib import Path
import re
import sys

BUS = 'org.freedesktop.UDisks2'
ROOT = '/org/freedesktop/UDisks2'
FS = BUS + '.Filesystem'
OPTIONS = {'auth.no_user_interaction': True}
FLAGS = ('ro', 'nosuid', 'nodev', 'noexec')
TYPES = {'vfat': 'FAT', 'exfat': 'exFAT'}
UNAVAILABLE = 'Check that the USB drive is connected and allowed, then refresh.'
CHANGED = 'The drive changed. Refresh and choose it again.'


class Storage:
    def __init__(self):
        import dbus
        self.bus = dbus.SystemBus()
        self.options = lambda values: dbus.Dictionary(values, signature="sv")

    def call(self, path, interface, method, *args):
        obj = self.bus.get_object(BUS, path, introspect=False)
        return obj.get_dbus_method(method, interface)(*args, timeout=8, byte_arrays=True)

    def objects(self):
        return self.call(ROOT, 'org.freedesktop.DBus.ObjectManager', 'GetManagedObjects')

    def mount(self, path):
        return self.call(path, FS, 'Mount', self.options({**OPTIONS, 'options': ','.join(FLAGS)}))

    def unmount(self, path):
        self.call(path, FS, 'Unmount', self.options(OPTIONS))


def digest(*values):
    return sha256(json.dumps(values, ensure_ascii=True).encode()).hexdigest()


def eligible(objects):
    for path, interfaces in objects.items():
        if FS not in interfaces or not path.startswith(ROOT + '/block_devices/'):
            continue
        b = interfaces.get(BUS + '.Block', {})
        drive = objects.get(b.get('Drive'), {}).get(BUS + '.Drive', {})
        if (b.get('HintSystem', True) or b.get('HintIgnore', True)
                or b.get('Configuration') != [] or b.get('IdUsage') != 'filesystem'
                or b.get('IdType') not in TYPES or not b.get('IdUUID')
                or not b.get('DeviceNumber') or not b.get('Size')
                or drive.get('ConnectionBus') != 'usb' or not drive.get('Removable')
                or not drive.get('MediaAvailable') or not drive.get('TimeDetected')):
            continue
        device = bytes(b['Device']).removesuffix(b'\0')
        if not re.fullmatch(rb'/dev/sd[a-z]+[0-9]*', device):
            continue
        # Include insertion time. A new disk can reuse both the bus path and device number.
        identity = digest(path, b['Drive'], drive['TimeDetected'], drive.get('TimeMediaDetected'),
                          b['DeviceNumber'], b['IdType'], b['IdUUID'], b['Size'], b.get('IdLabel'))
        label = ''.join(c for c in b.get('IdLabel', '') if c.isprintable()).strip()[:36] or 'USB'
        name = f"{label} · {TYPES[b['IdType']]} · {b['Size'] / 1e9:.1f} GB · {device[5:].decode()}"
        points = [os.fsdecode(bytes(p).removesuffix(b'\0')) for p in interfaces[FS]['MountPoints']]
        yield identity, path, name, b['DeviceNumber'], points


def top_mount(point, number):
    folder = Path(point)
    if (folder.parent != Path('/run/media/greetd') or not point.isprintable()
            or str(folder.resolve(strict=True)) != point or not folder.is_dir()
            or not os.access(folder, os.R_OK | os.X_OK) or folder.stat().st_dev != number):
        return None
    with open('/proc/self/mountinfo', 'rb') as handle:
        table = handle.read(1024 * 1024 + 1)
    return mount_record(table, point, number)


def mount_record(table, point, number):
    if len(table) > 1024 * 1024 or not table.endswith(b'\n'):
        return None
    escaped = os.fsencode(point).replace(b'\\', b'\\134').replace(b' ', b'\\040')
    found = None
    for line in table.splitlines():
        fields = line.split(b' ')
        if len(fields) < 10 or fields[4].startswith(escaped + b'/'):
            return None
        if fields[4] != escaped:
            continue
        flags = fields[5].decode('ascii').split(',')
        if (found or fields[3] != b'/' or not set(FLAGS).issubset(flags)
                or fields[2] != f'{os.major(number)}:{os.minor(number)}'.encode()):
            return None
        found = digest(line.hex())
    return found


class Picker:
    def __init__(self, storage, runtime, record=top_mount):
        self.storage = storage
        self.runtime = runtime
        self.record = record

    def choices(self):
        for identity, path, name, number, points in eligible(self.storage.objects()):
            receipt = self.runtime / identity
            stamp = None
            if points:
                # A mounted drive belongs to this Home only with the same
                # boot-local receipt AND the exact kernel mount record.
                try:
                    if len(points) != 1 or not receipt.is_file():
                        continue
                    stamp = self.record(points[0], number)
                    if not stamp or receipt.read_text(encoding='ascii') != stamp:
                        continue
                except (OSError, UnicodeError):
                    # A volume can disappear after UDisks lists it. Skip
                    # unverifiable mounts and keep checking the others.
                    continue
            entry = {'key': digest(identity, stamp), 'name': name, 'opened': bool(stamp)}
            yield entry, identity, path, receipt

    def change(self, key):
        for entry, identity, path, receipt in self.choices():
            if entry['key'] != key:
                continue
            if entry['opened']:
                self.storage.unmount(path)
                receipt.unlink(missing_ok=True)
                return 'Volume closed. Close any other volumes on this drive before unplugging it.'
            point = self.storage.mount(path)
            for current, _, _, number, points in eligible(self.storage.objects()):
                if identity != current or points != [point]:
                    continue
                stamp = self.record(point, number)
                if stamp:
                    receipt.write_text(stamp)
                    return 'Opened read-only.'
            return 'Could not verify the mount. Leave the drive connected and check storage before continuing.'
        return CHANGED

    def run(self, key):
        message = self.change(key) if key else ''
        entries = [row[0] for row in self.choices()][:16]
        if not message and not entries:
            message = 'No available FAT or exFAT USB volumes. Connect a drive and refresh.'
        return {'drives': entries, 'message': message}


def main():
    # The OS starts Home as greetd. Never mount as a privileged helper.
    import pwd
    if os.geteuid() == 0 or pwd.getpwuid(os.geteuid()).pw_name != 'greetd':
        raise PermissionError()
    key = sys.stdin.buffer.read(65)
    if key and not re.fullmatch(rb'[0-9a-f]{64}', key):
        raise ValueError()
    runtime = Path('/run/crux-os/usb')
    runtime.mkdir(mode=0o700, exist_ok=True)
    if runtime.resolve(strict=True) != runtime or runtime.stat().st_uid != os.geteuid():
        raise PermissionError()
    return Picker(Storage(), runtime).run(key.decode())


def respond():
    try:
        return main()
    except Exception as error:
        # D-Bus errors can contain private paths, drive labels and serials.
        # Only translate known error names. Never send their text to Qt.
        code = getattr(error, 'get_dbus_name', lambda: '')() or ''
        message = UNAVAILABLE
        if code == BUS + '.Error.DeviceBusy':
            message = 'This volume is in use. Finish copying or close open files, then refresh and retry.'
        elif code.startswith(BUS + '.Error.NotAuthorized'):
            message = 'The TV session cannot open or disconnect this drive. Check access or use a local folder.'
        return {'drives': [], 'message': message}


if __name__ == '__main__':
    print(json.dumps(respond()))
