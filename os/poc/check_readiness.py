"""Build-only probe of the installed tmpfiles rules in a disposable Fedora image."""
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


def require_scratch(run, home, mountinfo):
    # Refuse shared mounts, subtrees, and a previous user home before making
    # any changes. Podman may add its own metadata directly under /run.
    mounts = [line.split() for line in mountinfo.splitlines()]
    for path in (run, home):
        rows = [row for row in mounts if row[4] == str(path)]
        if len(rows) != 1 or path.resolve(strict=True) != path:
            raise ValueError('Expected an isolated mount')
        row = rows[0]
        if (row[3] != '/' or row[row.index('-') + 1] != 'tmpfs' or
                sum(m[2] == row[2] for m in mounts) != 1 or
                not {'rw', 'nosuid', 'nodev', 'noexec'} <= set(row[5].split(','))):
            raise ValueError('Expected a private tmpfs')
    if any(home.iterdir()):
        raise ValueError('Expected an empty temporary TV home')


def seed_home(home, uid, gid):
    # Earlier previews did not enforce a private home. Model an existing
    # console file without installing or opening an actual Home profile.
    home.chmod(0o755)
    os.chown(home, uid, gid)
    saved = home / 'upgrade-check'
    with saved.open('xb') as output:
        output.write(b'saved before upgrade')
    saved.chmod(0o600)
    os.chown(saved, uid, gid)
    return saved.lstat()


def verify_home(home, uid, gid, before):
    info = home.lstat()
    if (not stat.S_ISDIR(info.st_mode) or stat.S_IMODE(info.st_mode) != 0o700 or
            (info.st_uid, info.st_gid) != (uid, gid)):
        raise ValueError('Startup did not protect the TV home')
    saved = home / 'upgrade-check'
    info = saved.lstat()
    if (not os.path.samestat(before, info) or not stat.S_ISREG(info.st_mode) or
            stat.S_IMODE(info.st_mode) != 0o600 or (info.st_uid, info.st_gid) != (uid, gid) or
            saved.read_bytes() != b'saved before upgrade'):
        raise ValueError('Startup changed the saved TV file')


def check_directory(directory, home):
    account = pwd.getpwnam('greetd')
    uid, gid = account.pw_uid, account.pw_gid
    if not uid or not gid or Path(account.pw_dir) != home or directory.is_symlink() or directory.exists():
        raise ValueError('Expected a fresh runtime directory and an unprivileged TV account')
    require_scratch(directory.parent, home, Path('/proc/self/mountinfo').read_text())
    os.umask(0o077)
    before = seed_home(home, uid, gid)
    subprocess.run(['/usr/bin/systemd-tmpfiles', '--create', f'--prefix={directory}', f'--prefix={home}'],
                   check=True)
    os.setgroups([])
    os.setgid(gid)
    os.setuid(uid)
    if os.geteuid() != uid or os.getegid() != gid:
        raise ValueError('Could not switch to the TV account')
    verify_home(home, uid, gid, before)
    check_marker(directory, uid, gid)


if __name__ == '__main__':
    if sys.argv != ['-', '--check-readiness'] or os.geteuid() != 0 or os.getpid() != 1:
        sys.exit('Run through check-image in an isolated container')
    check_directory(Path('/run/crux-os'), Path('/var/lib/greetd'))
    print('home-ready-directory-v1')
    print('home-tv-upgrade-v1')
