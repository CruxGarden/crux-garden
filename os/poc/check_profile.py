"""Build-only probe. Run as the console account inside a fresh disposable image."""
import json
import os
from pathlib import Path
import pwd
import re
import socket
import stat
import subprocess
import sys
import tempfile


def check_console(usr, owner):
    # The offscreen checks deliberately disable the installed-session
    # bridges. Check their real paths as the TV user without running them.
    for tool in ('bash', 'stat', 'cage', 'systemctl', 'pdfinfo', 'pdftoppm', 'kiwix-serve', 'python3', 'llama-server'):
        path = usr / 'bin' / tool
        if not path.is_file() or not os.access(path, os.X_OK):
            raise ValueError(f'Missing executable {tool}')
    # The TV never invokes the administrator shortcut. Verify the owner tools
    # in the installed image without sourcing a login or running sudo.
    for path in (usr.parent / 'etc/profile.d/crux-tv.sh', usr / 'bin/crux-approve-client',
                 usr / 'bin/tvfamily'):
        info = path.lstat()
        if (not stat.S_ISREG(info.st_mode) or info.st_uid != owner or
                info.st_mode & 0o6022 or not info.st_size or not os.access(path, os.R_OK)):
            raise ValueError(f'Unexpected owner setup file {path.name}')
        if path.name in ('crux-approve-client', 'tvfamily'):
            if not os.access(path, os.X_OK):
                raise ValueError('Cannot launch the administrator helper')
            compile(path.read_bytes(), str(path), 'exec')
    for name in ('session', 'gyro', 'wifi.py', 'bluetooth.py', 'usb.py',
                 'family_store.py', 'family_profile.py', 'family_usb.py'):
        path = usr / 'libexec/crux-home' / name
        info = path.lstat()
        if not stat.S_ISREG(info.st_mode) or info.st_uid != owner or info.st_mode & 0o022:
            raise ValueError(f'Unexpected ownership or permissions for {name}')
        if name.endswith('.py'):
            compile(path.read_bytes(), str(path), 'exec')
        elif not os.access(path, os.R_OK | os.X_OK):
            raise ValueError(f'Cannot launch {name}')


def check_libraries(usr, arch):
    # Podman can emulate a second architecture. Check the files themselves.
    root = usr / 'libexec/crux-home'
    addon, machine = {'arm64': ('arm64', 183), 'amd64': ('x64', 62)}[arch]
    addons = root / 'files/node_modules/better-sqlite3/prebuilds'
    sqlite = addons / f'linux-{addon}.node'
    if list(addons.glob('*.node')) != [sqlite]:
        raise ValueError('Missing or unexpected SQLite module')
    # The offscreen UI bypasses the compositor that starts Home on the TV.
    for binary in (root / 'gyro', root / 'plasma/Crux/Plasma/libplasmanative.so',
                   sqlite, usr / 'bin/cage'):
        with binary.open('rb') as source:
            header = source.read(20)
        if (header[:6] != b'\x7fELF\x02\x01' or len(header) != 20 or
                int.from_bytes(header[18:20], 'little') != machine):
            raise ValueError(f'Unexpected architecture for {binary.name}')
        deps = subprocess.run(['ldd', str(binary)], capture_output=True, check=True,
                              timeout=15, text=True, env={'PATH': '/usr/bin:/bin', 'LC_ALL': 'C'})
        if not deps.stdout.strip() or 'not found' in deps.stdout + deps.stderr:
            raise ValueError(f'Missing runtime libraries for {binary.name}')


def check_model_help(usage):
    # Keep these in sync with the private socket launcher in gyro-engine.cjs.
    for flag in ('--api-key-file', '--host', '--model', '--alias', '--no-webui',
                 '--no-slots', '--log-disable', '--no-context-shift', '--parallel',
                 '--threads', '--threads-http', '--ctx-size', '--n-predict'):
        if flag not in usage.replace(',', ' ').split():
            raise ValueError(f'Local model launcher needs {flag}')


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


def check_gate(directory, usr):
    # Use the installed private pipe with a new, disposable index. Nothing
    # from the control channel, including temporary tickets, goes to logs.
    node = usr / 'bin/node-22'
    if not node.exists():
        node = usr / 'bin/node'
    with tempfile.TemporaryDirectory(dir=directory) as scratch:
        command = [str(node), '--jitless', str(usr / 'libexec/crux-home/files/home.cjs'), '--profiles', scratch]

        def control(**value):
            result = subprocess.run(command, input=json.dumps(value), text=True, capture_output=True,
                                    env={'HOME': scratch, 'PATH': '/usr/bin:/bin'}, check=True, timeout=20)
            return json.loads(result.stdout)

        def valid_ticket(ticket):
            return isinstance(ticket, str) and re.fullmatch('[a-f0-9]{64}', ticket)

        if control(op='list') != {'people': [], 'admins': [], 'last': ''}:
            raise ValueError('Expected an empty test profile picker')
        profile = control(op='create', name='TV', pin='314052')
        key = profile.get('id')
        settings = profile.get('profile')
        if (not isinstance(key, str) or not re.fullmatch('[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}', key) or
                profile.get('name') != 'TV' or profile.get('directory') != str(Path(scratch) / 'Home-v1') or
                not isinstance(settings, dict) or settings.get('role') != 'admin' or
                settings.get('id') != key or settings.get('name') != 'TV' or
                not valid_ticket(profile.get('ticket'))):
            raise ValueError('Cannot create a console profile')
        # The first person is the only admin. Neither picker list can expose
        # private settings or the ticket returned by the control channel.
        person = {'id': key, 'name': 'TV'}
        if control(op='list') != {'people': [person], 'admins': [person], 'last': key}:
            raise ValueError('Unexpected console profile picker')
        fresh = control(op='unlock', id=key, pin='314052')
        ticket = fresh.get('ticket')
        if (not valid_ticket(ticket) or ticket == profile['ticket'] or
                fresh != {**profile, 'ticket': ticket}):
            raise ValueError('Cannot reopen the console profile')


def check_model_storage(directory):
    # The recovered download is reopened read-only. Check the same flush
    # and rename operations as gyro-weights before trusting this filesystem.
    with tempfile.TemporaryDirectory(dir=directory) as scratch:
        root = Path(scratch) / 'gyro-models'
        root.mkdir(mode=0o700)
        part = root / 'probe.part'
        installed = root / 'probe'
        part.write_bytes(b'probe')
        with part.open('rb') as saved:
            os.fsync(saved.fileno())
            part.rename(installed)
            for folder in (root, root.parent):
                fd = os.open(folder, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
                try:
                    os.fsync(fd)
                finally:
                    os.close(fd)
            if not os.path.samestat(os.fstat(saved.fileno()), installed.stat()):
                raise ValueError('Model file changed during installation')


def check_model_worker():
    # The server opens inherited descriptors through procfs. The session
    # also needs a private Unix socket. Never listen or launch a model.
    fd = os.memfd_create('gyro-check', 0)
    try:
        os.write(fd, b'probe')
        os.lseek(fd, 0, os.SEEK_SET)
        if Path(f'/proc/self/fd/{fd}').read_bytes() != b'probe':
            raise ValueError('Cannot reopen the local worker descriptor')
    finally:
        os.close(fd)
    with tempfile.TemporaryDirectory(prefix='gyro-', dir='/tmp') as root:
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as channel:
            channel.bind(str(Path(root) / 'gyro.sock'))


def main(arch):
    uid = os.geteuid()
    account = pwd.getpwuid(uid)
    if uid == 0 or account.pw_name != 'greetd' or account.pw_dir != '/var/lib/greetd':
        raise SystemExit('Check the console account and its existing Home location')
    check_console(Path('/usr'), 0)
    # Both helpers need the system bindings. Importing does not open a bus.
    import dbus
    if not callable(dbus.SystemBus):
        raise SystemExit('Missing system bus support for Wi-Fi and USB')
    check_libraries(Path('/usr'), arch)
    # No weights, server startup or provider contact. The image has no network.
    help_text = subprocess.run(['/usr/bin/llama-server', '--help'], text=True, capture_output=True,
                               timeout=30, check=True)
    check_model_help(help_text.stdout + '\n' + help_text.stderr)
    os.umask(0o077)
    directory = prepare(Path(account.pw_dir), uid)
    check_gate(directory, Path('/usr'))
    check_model_storage(directory)
    check_model_worker()
    # The installed launcher checks the same environment as the TV. Qt must
    # resolve the same directory before testing two owners in a fresh child.
    executable = '/usr/libexec/crux-home/session'
    os.execve(executable, [executable, '--check-tv-profile'], {
        'HOME': account.pw_dir, 'TMPDIR': str(directory), 'LANG': 'C.UTF-8',
        'PATH': '/usr/bin:/bin',
    })


if __name__ == '__main__':
    main(sys.argv[1])
