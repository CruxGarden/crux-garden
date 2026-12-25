"""Read owner-selected family profiles from a temporary UDisks mount."""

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


def _stamp(info, number):
    if (info.st_dev != number or not stat.S_ISREG(info.st_mode) or info.st_nlink != 1
            or not 1 <= info.st_size <= 4096):
        raise ValueError
    return info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns


def _read(point, user, number, filenames):
    folder = Path(point)
    if (not point.isprintable() or str(folder) != point or folder.name == '..'
            or folder.parent != _MEDIA / user):
        raise ValueError
    # Traverse from / without following a link in any component. Hold the
    # volume and every selected file open until the full set is checked.
    with ExitStack() as stack:
        directory = None
        for part in folder.parts:
            directory = os.open(part, os.O_DIRECTORY | os.O_NOFOLLOW | getattr(os, 'O_PATH', os.O_RDONLY),
                                dir_fd=directory)
            stack.callback(os.close, directory)
        volume = os.fstat(directory)
        if volume.st_dev != number:
            raise ValueError
        opened = []
        for name in filenames:
            stamp = _stamp(os.stat(name, dir_fd=directory, follow_symlinks=False), number)
            fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_NOCTTY,
                         dir_fd=directory)
            stack.callback(os.close, fd)
            if _stamp(os.fstat(fd), number) != stamp:
                raise ValueError
            opened.append((name, fd, stamp))
        data = tuple(os.read(fd, 4097) for _, fd, _ in opened)
        for contents, (name, fd, stamp) in zip(data, opened):
            current = os.stat(name, dir_fd=directory, follow_symlinks=False)
            if (len(contents) != stamp[1] or _stamp(current, number) != stamp
                    or _stamp(os.fstat(fd), number) != stamp):
                raise ValueError
        if not os.path.samestat(volume, os.stat(point, follow_symlinks=False)):
            raise ValueError
        return data


def _load(user, filenames):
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
        return _read(point, user, number, filenames)
    finally:
        # Do not unmount a replacement even if its device number was reused.
        # An invalid file or unsafe initial mount still needs normal cleanup.
        if not ours() or (stamp and _record(point, number) != stamp):
            raise ValueError
        storage.unmount(path)


def _profiles(*kinds):
    """Return raw bytes for validation, never a user-selected path."""
    try:
        uid = os.geteuid()
        if not uid or uid != os.getuid():
            raise ValueError
        user = pwd.getpwuid(uid).pw_name
        if not user or '/' in user or user in ('.', '..', 'greetd'):
            raise ValueError
        return _load(user, tuple(_FILES[kind] for kind in kinds))
    except Exception:
        # D-Bus and filesystem exceptions may expose drive names and paths.
        pass
    raise ValueError('Could not read the TV family profile from USB.')


def read_profile(kind: str) -> bytes:
    return _profiles(kind)[0]


def read_both() -> tuple[bytes, bytes]:
    return _profiles('meeting', 'relay')
