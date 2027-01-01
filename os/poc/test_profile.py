"""Exercise the image's profile checks without a real console or account."""
import importlib.util
import json
import os
from pathlib import Path
import socket
import subprocess
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('crux_check_profile', HERE / 'check_profile.py')
probe = importlib.util.module_from_spec(spec)
spec.loader.exec_module(probe)


class ProfileTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.home = self.root / 'greetd'
        self.home.mkdir(mode=0o700)

    def test_service_uses_new_private_directory_and_preserves_existing_data(self):
        path = probe.prepare(self.home, os.getuid())
        self.assertEqual(path, self.home / '.local/share/Crux Garden Home')
        self.assertEqual(path.stat().st_mode & 0o777, 0o700)
        previous = path / 'Home-v1'
        previous.mkdir()
        (previous / 'original').write_bytes(b'existing')
        with self.assertRaises(FileExistsError):
            probe.prepare(self.home, os.getuid())
        self.assertEqual((previous / 'original').read_bytes(), b'existing')

    def test_reject_shared_root_wrong_owner_and_redirects(self):
        with self.assertRaises(ValueError):
            probe.prepare(self.home, os.getuid()+1)
        self.home.chmod(0o755)
        with self.assertRaises(ValueError):
            probe.prepare(self.home, os.getuid())
        self.home.chmod(0o700)
        other = self.root / 'other'
        other.mkdir()
        (self.home / '.local').symlink_to(other, target_is_directory=True)
        with self.assertRaises(ValueError):
            probe.prepare(self.home, os.getuid())
        self.assertFalse(list(other.iterdir()))

    def test_probe_cannot_inherit_a_different_profile(self):
        account = SimpleNamespace(pw_name='greetd', pw_dir='/var/lib/greetd')
        with patch.object(probe.pwd, 'getpwuid', return_value=account), \
             patch.object(probe, 'check_console') as console, \
             patch.dict('sys.modules', dbus=SimpleNamespace(SystemBus=lambda: self.fail('Opened system bus'))), \
             patch.object(probe, 'check_libraries') as libraries, patch.object(probe, 'check_model_help'), \
             patch.object(probe.subprocess, 'run', return_value=SimpleNamespace(stdout='', stderr='')) as help_cmd, \
             patch.object(os, 'geteuid', return_value=42), patch.object(os, 'umask') as umask, \
             patch.object(probe, 'prepare', return_value=self.home) as prepare, \
             patch.object(probe, 'check_gate') as gate, \
             patch.object(probe, 'check_model_storage') as storage, \
             patch.object(probe, 'check_model_worker') as worker, \
             patch.object(os, 'execve') as launch:
            probe.main('arm64')
            console.assert_called_once_with(Path('/usr'), 0)
            libraries.assert_called_once_with(Path('/usr'), 'arm64')
            self.assertEqual(help_cmd.call_args.args[0], ['/usr/bin/llama-server', '--help'])
            umask.assert_called_once_with(0o077)
            prepare.assert_called_once_with(Path(account.pw_dir), 42)
            gate.assert_called_once_with(self.home, Path('/usr'))
            storage.assert_called_once_with(self.home)
            worker.assert_called_once_with()
            binary, args, env = launch.call_args.args
            self.assertEqual(binary, '/usr/libexec/crux-home/session')
            self.assertEqual(args, [binary, '--check-tv-profile'])
            self.assertEqual(env['HOME'], account.pw_dir)
            self.assertEqual(env['TMPDIR'], str(self.home))
            self.assertNotIn('XDG_DATA_HOME', env)
            for uid, name, home in [(0, 'greetd', account.pw_dir), (42, 'owner', account.pw_dir),
                                    (42, 'greetd', '/tmp')]:
                account.pw_name, account.pw_dir = name, home
                with patch.object(os, 'geteuid', return_value=uid), self.assertRaises(SystemExit):
                    probe.main('arm64')
            launch.assert_called_once()

    def test_disposable_profile_probe_uses_stdin_and_a_new_ticket(self):
        person = {'id': '2278b98e-7aaa-46a9-935b-bdafa8874111', 'name': 'TV'}
        picker = {'people': [person], 'admins': [person], 'last': person['id']}

        def reply(cmd, *, input, env, capture_output, **kwargs):
            self.assertTrue(capture_output)
            self.assertEqual(cmd[:4], [str(self.root/'bin/node'), '--jitless',
                                      str(self.root/'libexec/crux-home/files/home.cjs'), '--profiles'])
            self.assertEqual(env, {'HOME': cmd[4], 'PATH': '/usr/bin:/bin'})
            self.assertEqual(Path(cmd[4]).parent, self.home)
            value = json.loads(input)
            op = value['op']
            if op == 'list':
                answer = picker if calls else {'people': [], 'admins': [], 'last': ''}
            else:
                self.assertNotIn(value['pin'], ' '.join(cmd))
                self.assertEqual(value['name'] if op == 'create' else value['id'],
                                 person['name'] if op == 'create' else person['id'])
                answer = {**person, 'directory': str(Path(cmd[4])/'Home-v1'),
                          'profile': {**person, 'role': 'admin'},
                          'ticket': ('a' if op == 'create' else 'b') * 64}
            if len(calls) == step:
                answer = {**answer, **mutation}
            calls.append(op)
            return SimpleNamespace(stdout=json.dumps(answer))

        with patch.object(probe.subprocess, 'run', side_effect=reply):
            calls, step, mutation = [], None, {}
            probe.check_gate(self.home, self.root)
            self.assertEqual(calls, ['list', 'create', 'list', 'unlock'])
            for step, mutation, error in (
                (0, {'admins': [person]}, 'empty'),
                (0, {'last': person['id']}, 'empty'),
                (0, {'extra': True}, 'empty'),
                (1, {'profile': {**person, 'role': 'member'}}, 'create'),
                (1, {'ticket': ''}, 'create'),
                (2, {'admins': []}, 'picker'),
                (2, {'people': [{**person, 'ticket': 'a' * 64}]}, 'picker'),
                (3, {'ticket': 'a' * 64}, 'reopen'),
                (3, {'ticket': 'z' * 64}, 'reopen'),
                (3, {'directory': '/wrong'}, 'reopen'),
            ):
                calls = []
                with self.subTest(step=step, error=error), self.assertRaisesRegex(ValueError, error):
                    probe.check_gate(self.home, self.root)
        self.assertFalse(list(self.home.iterdir()))

    def test_model_storage_handles_read_only_recovery_and_rejects_failed_directory_flush(self):
        probe.check_model_storage(self.home)
        self.assertEqual(list(self.home.iterdir()), [])
        with patch.object(os, 'fsync', side_effect=[None, None, OSError('directory flush')]), \
             self.assertRaisesRegex(OSError, 'directory flush'):
            probe.check_model_storage(self.home)
        self.assertEqual(list(self.home.iterdir()), [])

    def test_worker_checks_anonymous_file_and_unix_socket_without_a_model(self):
        if hasattr(os, 'memfd_create') and Path('/proc/self/fd').is_dir():
            probe.check_model_worker()
        else:
            # Mac development hosts have Unix sockets but no Linux memfd.
            with tempfile.TemporaryFile() as sample, \
                 patch.object(os, 'memfd_create', create=True, return_value=os.dup(sample.fileno())), \
                 patch.object(Path, 'read_bytes', return_value=b'probe'):
                probe.check_model_worker()

    def test_loader_checks_both_architectures_and_rejects_missing_or_mixed_libraries(self):
        for arch, suffix, code in [('arm64', 'arm64', 183), ('amd64', 'x64', 62)]:
            usr = self.root / arch
            root = usr / 'libexec/crux-home'
            cage = usr / 'bin/cage'
            plugin = root / 'plasma/Crux/Plasma/libplasmanative.so'
            addon = root / 'files/node_modules/better-sqlite3/prebuilds' / f'linux-{suffix}.node'
            for file in [root / 'gyro', plugin, addon, cage]:
                file.parent.mkdir(parents=True, exist_ok=True)
                file.write_bytes(b'\x7fELF\x02\x01' + bytes(12) + code.to_bytes(2, 'little'))
            linked = SimpleNamespace(stdout='libc.so.6 => /lib64/libc.so.6', stderr='')
            with patch.object(probe.subprocess, 'run', return_value=linked) as run:
                probe.check_libraries(usr, arch)
                self.assertEqual([c.args[0] for c in run.call_args_list],
                                 [['ldd', str(file)] for file in (root / 'gyro', plugin, addon, cage)])
                self.assertTrue(all(c.kwargs['check'] for c in run.call_args_list))
            for bad in [SimpleNamespace(stdout='', stderr=''),
                        SimpleNamespace(stdout='libX => not found', stderr='')]:
                for index in (2, 3):
                    with patch.object(probe.subprocess, 'run', side_effect=[linked] * index + [bad]), \
                         self.assertRaisesRegex(ValueError, 'Missing runtime'):
                        probe.check_libraries(usr, arch)
            with patch.object(probe.subprocess, 'run', side_effect=subprocess.CalledProcessError(1, 'ldd')), \
                 self.assertRaises(subprocess.CalledProcessError):
                probe.check_libraries(usr, arch)
            for binary in (cage, plugin):
                original = binary.read_bytes()
                binary.write_bytes(b'\x7fELF\x02\x01' + bytes(14))
                with patch.object(probe.subprocess, 'run', return_value=linked), \
                     self.assertRaisesRegex(ValueError, 'architecture'):
                    probe.check_libraries(usr, arch)
                binary.write_bytes(original)
            (addon.parent / 'extra.node').touch()
            with self.assertRaisesRegex(ValueError, 'SQLite'):
                probe.check_libraries(usr, arch)

    def test_console_programs_and_helpers_are_present_and_private_to_the_image(self):
        owner = os.getuid()
        usr = self.root / 'usr'
        shortcut = self.root / 'etc/profile.d/crux-tv.sh'
        shortcut.parent.mkdir(parents=True)
        shortcut.write_bytes((HERE / 'tv-setup.sh').read_bytes())
        shortcut.chmod(0o644)
        app = usr / 'libexec/crux-home'
        app.mkdir(parents=True)
        for name in ('session', 'gyro'):
            path = app / name
            path.write_text('#!/bin/bash\nexit 1\n')
            path.chmod(0o755)
        for name in ('usb.py', 'wifi.py', 'bluetooth.py'):
            path = app / name
            path.write_bytes((HERE / name).read_bytes())
            path.chmod(0o644)
        tools = usr / 'bin'
        tools.mkdir()
        approval = tools / 'crux-approve-client'
        approval.write_bytes((HERE / 'approve-client').read_bytes())
        approval.chmod(0o755)
        family = tools / 'tvfamily'
        family.write_bytes((HERE / 'visit/tvfamily').read_bytes())
        family.chmod(0o755)
        for name in ('family_store.py', 'family_profile.py', 'family_usb.py'):
            path = app / name
            path.write_bytes((HERE / 'visit' / name).read_bytes())
            path.chmod(0o644)
        for name in ('bash', 'stat', 'cage', 'systemctl', 'pdfinfo', 'pdftoppm', 'kiwix-serve', 'python3', 'llama-server'):
            path = tools / name
            path.write_text('fixture')
            path.chmod(0o755)
        probe.check_console(usr, owner)
        with self.assertRaises(ValueError):
            probe.check_console(usr, owner + 1)
        for target, mode in ((family, 0o4755), (family, 0o644), (app / 'family_usb.py', 0o666),
                             (approval, 0o775), (approval, 0o644), (shortcut, 0o666), (tools / 'cage', 0o644), (app / 'session', 0o644),
                             (app / 'bluetooth.py', 0o664), (app / 'wifi.py', 0o664), (app / 'usb.py', 0o666)):
            old = target.stat().st_mode
            target.chmod(mode)
            with self.assertRaises(ValueError):
                probe.check_console(usr, owner)
            target.chmod(old)
        wifi = app / 'wifi.py'
        wifi.write_text('def broken(')
        with self.assertRaises(SyntaxError):
            probe.check_console(usr, owner)
        wifi.unlink()
        with self.assertRaises(FileNotFoundError):
            probe.check_console(usr, owner)
        wifi.symlink_to(app / 'usb.py')
        with self.assertRaises(ValueError):
            probe.check_console(usr, owner)

    def test_launcher_needs_private_authentication_and_exact_options(self):
        usage = ('--model FILE --host HOST --alias NAME --api-key-file FILE --no-webui --no-slots '
                 '--log-disable --no-context-shift --threads N --threads-http N --parallel N '
                 '--ctx-size N --predict, --n-predict N')
        probe.check_model_help(usage)
        for missing in ('--api-key-file', '--no-slots', '--threads ', '--n-predict'):
            with self.assertRaisesRegex(ValueError, 'launcher needs'):
                probe.check_model_help(usage.replace(missing, ''))

    def test_tv_clients_use_cage_displays_and_the_existing_user_bus(self):
        # A synthetic socket and executable stubs exercise both session branches.
        # No login, compositor, service manager, app install or host bus is involved.
        runtime = self.root / 'run'
        runtime.mkdir(mode=0o700)
        bus = socket.socket(socket.AF_UNIX)
        self.addCleanup(bus.close)
        bus.bind(str(runtime / 'bus'))
        source = (HERE / 'session').read_text()
        script = source.replace('cd /usr/libexec/crux-home', 'cd .').replace('/var/lib/greetd', str(self.home))
        script = script.replace('/run/user/$UID', str(runtime))
        if os.uname().sysname == 'Darwin':
            script = script.replace('/usr/bin/stat -c %a', '/usr/bin/stat -f %Lp')
        tools = {
            'cage': r"""
[[ "$*" == "-s -m last -- $PWD/session app" ]] || exit 31
export WAYLAND_DISPLAY=wayland-7 DISPLAY=:9
exec "$5" "$6"
""",
            'timeout': r"""
[[ "$1 $2 $3" == "-k 1 2" ]] || exit 32
shift 3
exec "$@"
""",
            'dbus-update-activation-environment': 'echo "portal $*"; exit "${STATUS:-0}"',
            'systemctl': 'echo "audio $*"; exit "${STATUS:-0}"',
            'gyro': r"""
[[ "$1" == --fullscreen && "$CRUX_OS_SESSION" == 1 && "$QT_QPA_PLATFORM" == wayland ]] || exit 33
echo "home $XDG_CURRENT_DESKTOP $XDG_SESSION_TYPE $WAYLAND_DISPLAY $DISPLAY ${DBUS_SESSION_BUS_ADDRESS:-none}"
""",
        }
        for name in tools:
            script = script.replace('/usr/bin/' + name, './' + name)
        tools['session'] = script
        for name, body in tools.items():
            path = self.root / name
            path.write_text('#!/bin/bash\n' + body)
            path.chmod(0o700)

        def launch(status=0):
            env = dict(PATH=os.defpath, HOME=str(self.home), XDG_RUNTIME_DIR=str(runtime),
                       DBUS_SESSION_BUS_ADDRESS='unix:path=/unrelated', STATUS=str(status))
            return subprocess.run(['./session'], cwd=self.root, env=env, capture_output=True,
                                  text=True, check=True, timeout=5).stdout.splitlines()

        home = 'home CruxGarden wayland wayland-7 :9 '
        for status in (0, 124):
            self.assertEqual(launch(status), [
                'portal --systemd XDG_CURRENT_DESKTOP XDG_SESSION_TYPE WAYLAND_DISPLAY DISPLAY=:9',
                'audio --user --no-block start pipewire.socket pipewire-pulse.socket wireplumber.service',
                home + 'unix:path=' + str(runtime / 'bus'),
            ])
        (runtime / 'bus').rename(runtime / 'other')
        self.assertEqual(launch(), [home + 'none'])
        (runtime / 'bus').symlink_to(runtime / 'other')
        self.assertEqual(launch(), [home + 'none'])

    def test_x86_call_browser_runtime(self):
        recipe = (HERE / 'Containerfile.deps').read_text()
        # Exercise the shipped package selection without installing the SDK
        # or the extra browser debugging resources.
        select = recipe.split('RUN set -eu;', 1)[1].split('log=$(mktemp)', 1)[0]
        for arch in ('x86_64', 'aarch64'):
            command = 'rpm() { echo ' + arch + '; }\n' + select + 'printf "%s" "$extra"'
            packages = subprocess.check_output(['/bin/sh', '-ec', command], text=True).split()
            self.assertEqual('mesa-vulkan-drivers' in packages, arch == 'x86_64')
            self.assertNotIn('qt6-qtwebengine-devtools', packages)
            self.assertNotIn('qt6-qtwebengine-devel', packages)
        checks = recipe.split('if [ -n "$extra" ]; then', 1)[1].split('test -s /usr/lib64/dri/', 1)[0]
        checks = checks.replace('/usr/', './usr/') + 'true'
        engine = self.root / 'usr/lib64/qt6/libexec/QtWebEngineProcess'
        engine.parent.mkdir(parents=True)
        engine.touch(mode=0o700)
        resources = self.root / 'usr/share/qt6/resources'
        resources.mkdir(parents=True)
        assets = [resources / name for name in ('qtwebengine_resources.pak', 'qtwebengine_resources_100p.pak',
                                                'qtwebengine_resources_200p.pak', 'v8_context_snapshot.bin')]
        for asset in assets:
            asset.write_bytes(b'ok')

        def passes():
            return subprocess.run(['/bin/sh', '-ec', checks], cwd=self.root, capture_output=True).returncode == 0

        self.assertTrue(passes())
        engine.chmod(0o600)
        self.assertFalse(passes())
        engine.chmod(0o700)
        for asset in assets:
            asset.write_bytes(b'')
            self.assertFalse(passes(), asset.name)
            asset.write_bytes(b'ok')
        self.assertNotIn('QTWEBENGINE_REMOTE_DEBUGGING', recipe)

    def test_call_window_uses_the_control_runtime(self):
        recipe = (HERE / 'Containerfile.deps').read_text()
        layer = recipe.split('RUN set -eu;', 1)[1].split('    python3 -IB', 1)[0]
        version = 'glibc-2.43-10.fc44.x86_64'
        script = """
set -eu
rpm() {
    case "$1" in
        --eval) echo "$arch" ;;
        -q) test "$2" = glibc.x86_64 && echo "$installed" ;;
        *) return 1 ;;
    esac
}
dnf() { printf '%s\\n' "$@" > requested; }
""" + layer + 'echo finished'
        for arch, requested, installed, ok in (
                ('x86_64', version, version, True),
                ('x86_64', version, 'glibc-2.43-9.fc44.x86_64', False),
                ('x86_64', '', '', True),
                ('aarch64', '', '', True)):
            with self.subTest(arch=arch, installed=installed):
                result = subprocess.run(['/bin/sh', '-c', script], cwd=self.root,
                    env=dict(PATH=os.defpath, TMPDIR=str(self.root), TV_GLIBC=requested,
                             arch=arch, installed=installed), capture_output=True, text=True)
                packages = (self.root / 'requested').read_text().splitlines()
                self.assertEqual(version in packages, bool(requested))
                self.assertEqual(result.returncode == 0, ok, result.stderr)

    def test_dependency_layer_retries_mirror_lookup_only(self):
        recipe = (HERE / 'Containerfile.deps').read_text()
        # Run the actual build loop with no network, package manager or waits.
        loop = recipe.split('    log=$(mktemp)', 1)[1].split('    python3 -IB', 1)[0]
        commands = """
set -eu
extra=mesa-vulkan-drivers
sleep() { echo "wait $1"; }
dnf() {
    echo "$*" >> attempts
    if [ "$(wc -l < attempts)" -le "$failures" ]; then
        echo "$problem" >&2
        return 1
    fi
    echo installed
}
log=$(mktemp)""" + loop + 'echo finished'
        mirror = 'Failed to download metadata (metalink: "https://example.invalid")'
        for reason, failures, attempts, ok in (
            (mirror, 0, 1, True), (mirror, 2, 3, True), (mirror, 3, 3, False),
            ('Signature verification failed', 1, 1, False),
            ('Package conflict', 1, 1, False),
        ):
            with self.subTest(reason=reason, failures=failures):
                log = self.root / 'attempts'
                log.write_text('')
                result = subprocess.run(
                    ['/bin/sh', '-c', commands], cwd=self.root, timeout=5,
                    env=dict(PATH=os.defpath, TMPDIR=str(self.root),
                             problem=reason, failures=str(failures)),
                    capture_output=True, text=True)
                self.assertEqual(result.returncode, 0 if ok else 1, result.stderr)
                self.assertEqual('finished' in result.stdout, ok)
                calls = log.read_text().splitlines()
                self.assertEqual(len(calls), attempts)
                self.assertEqual(len(set(calls)), 1)
                self.assertIn('noopenh264', calls[0])
                self.assertIn('mesa-vulkan-drivers', calls[0])
                self.assertEqual(result.stdout.splitlines()[:attempts-1],
                                 ['wait 10', 'wait 20'][:attempts-1])

    def test_tv_image_has_optional_client_runtime_without_installing_apps(self):
        recipe = (HERE / 'Containerfile.deps').read_text()
        packages = recipe.split('dnf -y install', 1)[1].split(';', 1)[0].split()
        for package in ('bluez', 'iwlbluetooth-firmware', 'python3-dbus', 'python3-gobject-base',
                        'flatpak', 'flatpak-libs', 'cage', 'xorg-x11-server-Xwayland', 'dbus-broker', 'dbus-tools',
                        'xdg-desktop-portal', 'xdg-desktop-portal-gtk',
                        'pipewire', 'pipewire-pulseaudio', 'wireplumber', 'kiwix-tools'):
            self.assertIn(package, packages)
        self.assertIn('/usr/bin/flatpak --version', recipe)
        self.assertIn('wlr_xwayland_create /usr/bin/cage', recipe)
        self.assertIn('cruxgarden-portals.conf', recipe)
        self.assertNotRegex(recipe + (HERE / 'session').read_text(),
                            r'flatpak\s+(?:--\S+\s+)*(?:remote-add|install|run)\b')

    def test_image_provisions_and_launches_private_storage(self):
        rules = (HERE / 'update/crux-os.conf').read_text().splitlines()
        self.assertIn('d /var/lib/greetd 0700 greetd greetd -', rules)
        self.assertIn('d /run/crux-os 0755 greetd greetd -', rules)
        # Run just the app branch with a generated executable and an open mask.
        source = (HERE / 'session').read_text()
        self.assertIn('cd /usr/libexec/crux-home', source)
        script = source.replace('cd /usr/libexec/crux-home', 'cd .').replace('/var/lib/greetd', str(self.home))
        if os.uname().sysname == 'Darwin':
            script = script.replace('/usr/bin/stat -c %a', '/usr/bin/stat -f %Lp')
        app = self.root / 'gyro'
        app.write_text('''#!/bin/bash
set -eu
[[ "$HOME" -ef "$PWD/greetd" && "$XDG_DATA_HOME" == "$HOME/.local/share" ]] || exit 20
if [[ "$1" == --check-tv-profile ]]; then
    [[ -z "${CRUX_OS_SESSION-}" ]] || exit 21
    echo 'profile'
    exit 0
fi
[[ "$1" == --fullscreen && "$CRUX_OS_SESSION" == 1 ]] || exit 22
mkdir -p "$XDG_DATA_HOME/Crux Garden Home/Home-v1"
cd "$XDG_DATA_HOME/Crux Garden Home/Home-v1"
touch files.db
''')
        app.chmod(0o700)
        def run(mode='app', **env):
            return subprocess.run(['bash', '-c', 'umask 000\n' + script, 'session', mode],
                                  cwd=self.root, env={'PATH': os.defpath, 'HOME': str(self.home), **env},
                                  capture_output=True, text=True)
        self.assertEqual(run('--check-tv-profile').stdout, 'profile\n')
        self.assertNotEqual(run('--check-tv-profile', CRUX_OS_SESSION='1').returncode, 0)
        for env in ({'HOME': str(self.root)}, {'XDG_DATA_HOME': str(self.root)}):
            self.assertNotEqual(run(**env).returncode, 0)
        for mode in (0o755, 0o750, 0o707):
            self.home.chmod(mode)
            for branch in ('app', '--check-tv-profile'):
                self.assertNotEqual(run(branch).returncode, 0)
                self.assertEqual(self.home.stat().st_mode & 0o777, mode)
        self.home.chmod(0o700)
        self.assertFalse(list(self.home.iterdir()))
        self.assertEqual(run().returncode, 0)
        directory = self.home / '.local/share/Crux Garden Home/Home-v1'
        self.assertEqual(directory.stat().st_mode & 0o777, 0o700)
        self.assertEqual((directory / 'files.db').stat().st_mode & 0o777, 0o600)
        (directory / 'files.db').write_text('saved')
        self.assertEqual(run(XDG_DATA_HOME=str(self.home / '.local/share')).returncode, 0)
        self.assertEqual((directory / 'files.db').read_text(), 'saved')
        parked = self.root / 'other'
        directory.rename(parked)
        directory.symlink_to(parked, target_is_directory=True)
        self.assertNotEqual(run().returncode, 0)
        self.assertEqual((parked / 'files.db').read_text(), 'saved')


if __name__ == '__main__':
    unittest.main()
