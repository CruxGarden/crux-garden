"""Build-only probe. Run as the console account inside a fresh disposable image."""
import os
from pathlib import Path
import pwd
import stat


def prepare(home, uid):
    info = home.lstat()
    if (not stat.S_ISDIR(info.st_mode) or info.st_uid != uid or
            stat.S_IMODE(info.st_mode) != 0o700):
        raise ValueError('Home needs a private writable console directory')
    parent = home
    for name in ('.local', 'share'):
        parent /= name
        parent.mkdir(mode=0o700, exist_ok=True)
        if parent.is_symlink() or parent.stat().st_uid != uid:
            raise ValueError('Unexpected console profile parent')
    # Require a clean image. Never enter, reuse or remove a previous library.
    parent /= 'Crux Garden Home'
    parent.mkdir(mode=0o700)
    return parent


def main():
    uid = os.geteuid()
    account = pwd.getpwuid(uid)
    if uid == 0 or account.pw_name != 'greetd' or account.pw_dir != '/var/lib/greetd':
        raise SystemExit('Check the console account and its existing Home location')
    os.umask(0o077)
    directory = prepare(Path(account.pw_dir), uid)
    # QTemporaryDir creates a fresh private child here. The service probe
    # creates Home-v1 inside it and reads back the note with a second owner.
    executable = '/usr/libexec/crux-home/gyro'
    os.execve(executable, [executable, '--check-home-service'], {
        'HOME': account.pw_dir, 'TMPDIR': str(directory), 'LANG': 'C.UTF-8',
        'PATH': '/usr/bin:/bin',
    })


if __name__ == '__main__':
    main()
