"""Read one owner-selected family profile from a temporary UDisks mount."""

from contextlib import ExitStack
import os
from pathlib import Path
import pwd
import stat

import usb


_MEDIA = Path('/run/media')
_FILES = {'meeting': 'family.json', 'relay': 'relay.json'}


def _record(point, number):
    with open('/proc/self/mountinfo', 'rb') as table:
        return usb.mount_record(table.read(1024 * 1024 + 1), point, number)


def _read(point, user, number, filename):
    folder = Path(point)
    if (not point.isprintable() or str(folder) != point or folder.name == '..'
            or folder.parent != _MEDIA / user):
        raise ValueError
    # Traverse from / without following a link in any component. Hold the
    # volume open until the file descriptor has been read and checked.
    with ExitStack() as stack:
        directory = None
        for part in folder.parts:
            directory = os.open(part, os.O_DIRECTORY | os.O_NOFOLLOW | getattr(os, 'O_PATH', os.O_RDONLY),
                                dir_fd=directory)
            stack.callback(os.close, directory)
        if os.fstat(directory).st_dev != number:
            raise ValueError
        fd = os.open(filename, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_NOCTTY,
                     dir_fd=directory)
        stack.callback(os.close, fd)
        info = os.fstat(fd)
        if (info.st_dev != number or not stat.S_ISREG(info.st_mode) or info.st_nlink != 1
                or not 1 <= info.st_size <= 4096):
            raise ValueError
        data = os.read(fd, 4097)
        current = os.stat(filename, dir_fd=directory, follow_symlinks=False)
        if (not os.path.samestat(info, current) or current.st_nlink != 1
                or len(data) != info.st_size or current.st_size != len(data)):
            raise ValueError
        return data


def _load(user, filename):
    storage = usb.Storage()
    objects = storage.objects()
    # Unpack exactly one unmounted partition. A mounted drive may belong to
    # another session and must never be opened or disconnected by this tool.
    [(identity, path, number)] = [
        (key, device, dev) for key, device, _, dev, points in usb.eligible(objects)
        if not points and usb.BUS + '.Partition' in objects[device]
    ]
    point = storage.mount(path)

    def ours():
        current = storage.objects()
        return usb.BUS + '.Partition' in current.get(path, {}) and any(
            key == identity and device == path and dev == number and points == [point]
            for key, device, _, dev, points in usb.eligible(current)
        )

    stamp = None
    try:
        if not ours():
            raise ValueError
        stamp = _record(point, number)
        if not stamp:
            raise ValueError
        return _read(point, user, number, filename)
    finally:
        # Do not unmount a replacement even if its device number was reused.
        # An invalid file or unsafe initial mount still needs normal cleanup.
        if not ours() or (stamp and _record(point, number) != stamp):
            raise ValueError
        storage.unmount(path)


def read_profile(kind: str) -> bytes:
    """Return raw bytes for validation, never a user-selected path."""
    try:
        uid = os.geteuid()
        if not uid or uid != os.getuid() or kind not in _FILES:
            raise ValueError
        user = pwd.getpwuid(uid).pw_name
        if not user or '/' in user or user in ('.', '..', 'greetd'):
            raise ValueError
        return _load(user, _FILES[kind])
    except Exception:
        # D-Bus and filesystem exceptions may expose drive names and paths.
        pass
    raise ValueError('Could not read the TV family profile from USB.')
