"""Build-only probe for the volatile startup signal in a disposable Fedora image."""
import os
from pathlib import Path
import pwd
import stat
import subprocess
import sys


def check_marker(directory, uid, gid):
    info = directory.lstat()
    if (not stat.S_ISDIR(info.st_mode) or stat.S_IMODE(info.st_mode) != 0o755 or
            (info.st_uid, info.st_gid) != (uid, gid)):
        raise ValueError('Unexpected Home readiness directory permissions')
    marker = directory / f'ready-{os.getpid()}'
    with marker.open('xb'):
        pass
    try:
        info = marker.lstat()
        if not stat.S_ISREG(info.st_mode) or info.st_size or info.st_uid != uid:
            raise ValueError('Unexpected Home readiness marker')
    finally:
        marker.unlink()


def check_directory(directory):
    account = pwd.getpwnam('greetd')
    uid, gid = account.pw_uid, account.pw_gid
    if not uid or not gid or directory.is_symlink() or directory.exists():
        raise ValueError('Expected a fresh runtime directory and an unprivileged TV account')
    subprocess.run(['/usr/bin/systemd-tmpfiles', '--create', f'--prefix={directory}'], check=True)
    os.setgroups([])
    os.setgid(gid)
    os.setuid(uid)
    if os.geteuid() != uid or os.getegid() != gid:
        raise ValueError('Could not switch to the TV account')
    os.umask(0o077)
    check_marker(directory, uid, gid)


if __name__ == '__main__':
    if sys.argv != ['-', '--check-readiness'] or os.geteuid() != 0:
        sys.exit('Run through check-image in an isolated container')
    check_directory(Path('/run/crux-os'))
    print('home-ready-directory-v1')
