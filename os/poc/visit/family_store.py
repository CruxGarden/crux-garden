"""Owner-only storage for the fixed TV grants consumed by TvProvision.h."""

from contextlib import contextmanager
import fcntl
import grp
import os
import pwd
import secrets
import stat


_ETC = '/etc'
_OWNER = 0
_DIR = 'crux-garden'
_UNSET = object()
_DIRECTORY = os.O_DIRECTORY | os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC
_FILES = {'meeting': 'tv-call.json', 'relay': 'tv-relay.json',
          'group': 'tv-group.json', 'group_relay': 'tv-group-relay.json'}
SIBLING = {'meeting': 'relay', 'relay': 'meeting', 'group': 'group_relay', 'group_relay': 'group'}
PARALLEL = {'meeting': 'group', 'group': 'meeting', 'relay': 'group_relay', 'group_relay': 'relay'}


def _require(condition):
    if not condition:
        raise ValueError('Unsafe or changed TV configuration')


def _group():
    try:
        account = pwd.getpwnam('greetd')
        gid = grp.getgrnam('greetd').gr_gid
    except KeyError:
        raise ValueError('TV account unavailable') from None
    _require(account.pw_uid > 0 and gid > 0 and account.pw_gid == gid)
    return gid


def _name(kind):
    _require(type(kind) is str and kind in _FILES)
    return _FILES[kind]


def _valid(data):
    return type(data) is bytes and 1 <= len(data) <= 4096


def _same(fd, name, parent=None):
    # Compare against the directory entry, never a link's destination.
    info = os.fstat(fd)
    _require(os.path.samestat(info, os.stat(name, dir_fd=parent, follow_symlinks=False)))
    return info


class Store:
    """Hold directory identities across review. Lock only during local I/O."""

    def __init__(self):
        self._etc = self._dir = None

    def __enter__(self):
        _require(self._etc is None and os.geteuid() == _OWNER)
        self._gid = _group()
        self._etc = os.open(_ETC, _DIRECTORY)
        try:
            self._check_path()
        except BaseException:
            os.close(self._etc)
            self._etc = None
            raise
        return self

    def __exit__(self, *_):
        try:
            if self._dir is not None:
                os.close(self._dir)
        finally:
            os.close(self._etc)
            self._etc = self._dir = None

    def _check_path(self):
        _require(self._etc is not None)
        info = _same(self._etc, _ETC)
        _require(info.st_uid == _OWNER and not info.st_mode & 0o022)
        if self._dir is not None:
            info = _same(self._dir, _DIR, self._etc)
            _require(info.st_uid == _OWNER and info.st_gid == self._gid
                     and stat.S_IMODE(info.st_mode) == 0o750)

    @contextmanager
    def _locked(self, write=False, create=False):
        self._check_path()
        if self._dir is None:
            try:
                self._dir = os.open(_DIR, _DIRECTORY, dir_fd=self._etc)
            except FileNotFoundError:
                if not create:
                    yield None
                    return
                os.mkdir(_DIR, 0o700, dir_fd=self._etc)
                self._dir = os.open(_DIR, _DIRECTORY, dir_fd=self._etc)
                info = _same(self._dir, _DIR, self._etc)
                _require(info.st_uid == _OWNER and stat.S_IMODE(info.st_mode) == 0o700)
                os.fchown(self._dir, _OWNER, self._gid)
                os.fchmod(self._dir, 0o750)
                os.fsync(self._dir)
                os.fsync(self._etc)
        lock = fcntl.LOCK_EX if write else fcntl.LOCK_SH
        fcntl.flock(self._dir, lock | fcntl.LOCK_NB)
        try:
            self._check_path()
            yield self._dir
        finally:
            fcntl.flock(self._dir, fcntl.LOCK_UN)

    def _stamp(self, info):
        _require(stat.S_ISREG(info.st_mode) and info.st_uid == _OWNER and info.st_gid == self._gid
                 and stat.S_IMODE(info.st_mode) == 0o640 and info.st_nlink == 1
                 and 1 <= info.st_size <= 4096)
        return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns

    def _read(self, name):
        try:
            info = os.stat(name, dir_fd=self._dir, follow_symlinks=False)
        except FileNotFoundError:
            return None
        stamp = self._stamp(info)
        flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC | os.O_NONBLOCK
        fd = os.open(name, flags, dir_fd=self._dir)
        try:
            _require(self._stamp(os.fstat(fd)) == stamp)
            data = os.read(fd, 4097)
            _require(len(data) == info.st_size and self._stamp(_same(fd, name, self._dir)) == stamp)
            return data
        finally:
            os.close(fd)

    def read(self, kind):
        name = _name(kind)
        with self._locked() as directory:
            return None if directory is None else self._read(name)

    def _review(self, kind, expected, other, parallel=_UNSET):
        # Pin the approved meeting/pass pair and the other slot's file of
        # the same type. A concurrent setup cannot duplicate a group or
        # credential between owner review and the atomic rename.
        _require(self._dir is not None)
        for key, prior in ((kind, expected), (SIBLING[kind], other), (PARALLEL[kind], parallel)):
            if prior is not _UNSET:
                _require((prior is None or _valid(prior)) and self._read(_FILES[key]) == prior)

    def replace(self, kind, canonical_bytes, expected, *, other=_UNSET, parallel=_UNSET):
        name = _name(kind)
        _require(_valid(canonical_bytes) and (expected is None or _valid(expected)))
        create = expected is None and all(x is _UNSET or x is None for x in (other, parallel))
        with self._locked(write=True, create=create) as directory:
            self._review(kind, expected, other, parallel)
            temp = '.grant-' + secrets.token_hex(16)
            flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC
            fd = os.open(temp, flags, 0o600, dir_fd=directory)
            committed = False
            try:
                _require(os.write(fd, canonical_bytes) == len(canonical_bytes))
                os.fchown(fd, _OWNER, self._gid)
                os.fchmod(fd, 0o640)
                os.fsync(fd)
                self._check_path()
                self._review(kind, expected, other, parallel)
                self._stamp(_same(fd, temp, directory))
                os.replace(temp, name, src_dir_fd=directory, dst_dir_fd=directory)
                committed = True
                os.fsync(directory)
            finally:
                try:
                    if not committed:
                        _same(fd, temp, directory)
                        os.unlink(temp, dir_fd=directory)
                finally:
                    os.close(fd)

    def remove(self, kind, expected, *, other=_UNSET):
        name = _name(kind)
        _require(_valid(expected))
        with self._locked(write=True) as directory:
            self._review(kind, expected, other)
            self._check_path()
            os.unlink(name, dir_fd=directory)
            os.fsync(directory)
