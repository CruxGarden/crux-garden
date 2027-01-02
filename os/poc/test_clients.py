"""Exercise the common TV build inputs without invoking a compiler or provider."""
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import call, patch


HERE = Path(__file__).resolve().parent
DROPBOX = 'synthetic-public-key'
MICROSOFT = 'abcd1234-5678-90AB-cdef-1234567890ab'


MEDIA_REPORT = {
    'media-reader': ['Pool.png', 'Pool.jpg', 'Pool.webp', 'River.wav', 'Current.webm'],
    'document-reader': True,
    'document-remote': True,
    'text-readers': ['Field.docx', 'Damaged.docx', 'Notes.txt', 'Light.js',
                     'Water.xlsx', 'Sky.pptx', 'Sprout.odt', 'Sprout.ods', 'Sprout.odp'],
    'resume-check': True,
    'offline-cloud-folders': True,
    'pending-export-expiry': True,
    'cloud-space-resume': True,
    'keep-completed': True,
    'transfer-history': True,
    'offline-atlas-recovery': 7,
    'offline-capture-year': True,
    'offline-receipt-recovery': True,
    'interrupted-export-recovery': True,
    'photo-review-retry': True,
    'photo-receipt': True,
}


class Readiness(unittest.TestCase):
    def setUp(self):
        spec = importlib.util.spec_from_file_location('readiness', HERE / 'check_readiness.py')
        self.probe = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.probe)
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.directory = Path(temp.name) / 'crux-os'
        self.home = Path(temp.name) / 'greetd'
        self.home.mkdir()

    def test_tmpfiles_then_drop_to_console_before_creating_marker(self):
        with patch.object(self.probe, 'os') as identity, patch.object(self.probe, 'pwd') as users, \
             patch.object(Path, 'read_text', return_value='mounts'), patch.object(self.probe, 'require_scratch') as guard, \
             patch.object(self.probe, 'seed_home', return_value='saved') as seed, patch.object(self.probe, 'verify_home') as verify, \
             patch.object(self.probe, 'subprocess') as commands, patch.object(self.probe, 'check_marker') as marker:
            users.getpwnam.return_value = SimpleNamespace(pw_uid=41, pw_gid=42, pw_dir=str(self.home))
            identity.geteuid.return_value = 41
            identity.getegid.return_value = 42
            identity.attach_mock(guard, 'guard')
            identity.attach_mock(seed, 'seed')
            identity.attach_mock(verify, 'verify')
            identity.attach_mock(commands.run, 'run')
            identity.attach_mock(marker, 'marker')
            self.probe.check_directory(self.directory, self.home)
            users.getpwnam.assert_called_once_with('greetd')
            self.assertEqual(identity.mock_calls, [
                call.guard(self.directory.parent, self.home, 'mounts'), call.umask(0o077), call.seed(self.home, 41, 42),
                call.run(['/usr/bin/systemd-tmpfiles', '--create', f'--prefix={self.directory}',
                          f'--prefix={self.home}'], check=True),
                call.setgroups([]), call.setgid(42), call.setuid(41), call.geteuid(), call.getegid(),
                call.verify(self.home, 41, 42, 'saved'), call.marker(self.directory, 41, 42)])
            guard.side_effect = ValueError('unsafe mount')
            identity.reset_mock()
            with self.assertRaisesRegex(ValueError, 'unsafe mount'):
                self.probe.check_directory(self.directory, self.home)
            self.assertEqual(identity.mock_calls, [call.guard(self.directory.parent, self.home, 'mounts')])
            guard.side_effect = None
            marker.reset_mock()
            identity.geteuid.return_value = 0
            with self.assertRaises(ValueError):
                self.probe.check_directory(self.directory, self.home)
            marker.assert_not_called()
            self.directory.mkdir()
            identity.reset_mock()
            with self.assertRaises(ValueError):
                self.probe.check_directory(self.directory, self.home)
            self.assertEqual(identity.mock_calls, [])

    def test_upgrade_requires_independent_empty_tmpfs(self):
        home = self.home.resolve()
        run = home.parent / 'run'
        run.mkdir()
        flags = 'rw,nosuid,nodev,noexec'
        rows = [f'{n} 1 0:{n} / {path} {flags} - tmpfs tmpfs rw' for n, path in enumerate((run, home), 2)]
        mounts = '\n'.join(rows)
        self.probe.require_scratch(run, home, mounts)
        for unsafe in (rows[0], rows[1], mounts.replace('tmpfs', 'ext4'), mounts.replace(' / ', ' /subdir '),
                       mounts.replace('0:3', '0:2'), mounts.replace(',noexec', ''), mounts + '\n' + rows[1]):
            with self.subTest(unsafe=unsafe), self.assertRaises(ValueError):
                self.probe.require_scratch(run, home, unsafe)
        (home / 'existing').touch()
        with self.assertRaisesRegex(ValueError, 'empty'):
            self.probe.require_scratch(run, home, mounts)

    def test_upgrade_must_preserve_ownership_permissions_and_saved_contents(self):
        uid, gid = self.home.stat().st_uid, self.home.stat().st_gid
        with patch.object(os, 'chown') as chown:
            saved = self.probe.seed_home(self.home, uid, gid)
            self.assertEqual(chown.call_count, 2)
        path = self.home / 'upgrade-check'
        self.assertEqual(self.home.stat().st_mode & 0o777, 0o755)
        with self.assertRaisesRegex(ValueError, 'protect'):
            self.probe.verify_home(self.home, uid, gid, saved)
        self.home.chmod(0o700)
        self.probe.verify_home(self.home, uid, gid, saved)
        with self.assertRaisesRegex(ValueError, 'protect'):
            self.probe.verify_home(self.home, uid + 1, gid, saved)
        path.chmod(0o644)
        with self.assertRaisesRegex(ValueError, 'saved'):
            self.probe.verify_home(self.home, uid, gid, saved)
        path.chmod(0o600)
        path.write_bytes(b'changed')
        with self.assertRaisesRegex(ValueError, 'saved'):
            self.probe.verify_home(self.home, uid, gid, saved)

    def test_marker_requires_exact_permissions_and_exclusive_creation(self):
        self.directory.mkdir()
        self.directory.chmod(0o755)
        info = self.directory.stat()
        uid, gid = info.st_uid, info.st_gid
        probe = self.probe.check_marker
        probe(self.directory, uid, gid)
        self.assertEqual(list(self.directory.iterdir()), [])
        with self.assertRaises(ValueError):
            probe(self.directory, uid + 1, gid)
        with self.assertRaises(ValueError):
            probe(self.directory, uid, gid + 1)
        link = self.directory.parent / 'redirect'
        link.symlink_to(self.directory, target_is_directory=True)
        with self.assertRaises(ValueError):
            probe(link, uid, gid)
        self.directory.chmod(0o777)
        with self.assertRaises(ValueError):
            probe(self.directory, uid, gid)
        self.directory.chmod(0o755)
        marker = self.directory / f'ready-{os.getpid()}'
        marker.write_bytes(b'existing')
        with self.assertRaises(FileExistsError):
            probe(self.directory, uid, gid)
        self.assertEqual(marker.read_bytes(), b'existing')


class ColdConversation(unittest.TestCase):
    def setUp(self):
        script = HERE.parents[1] / 'apps/home-desktop/tests/local-chat.py'
        spec = importlib.util.spec_from_file_location('chat_fixture', script)
        self.runner = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.runner)

    def test_never_reopen_a_locked_or_unproven_profile(self):
        for fault in ('lock', 'symlink', 'missing'):
            def seed(*args, cwd, **kwargs):
                folder = cwd / 'topic-seed-abcdef'
                folder.mkdir(mode=0o700)
                proof = folder / 'topic-proof.json'
                if fault == 'lock':
                    proof.write_text('{}')
                    (folder / 'owner.lock').touch()
                if fault == 'symlink':
                    (folder / 'other').write_text('{}')
                    proof.symlink_to('other')

            with self.subTest(fault=fault), patch.object(self.runner, 'subprocess') as commands:
                commands.run.side_effect = seed
                with self.assertRaisesRegex(RuntimeError, 'closed named topic'):
                    self.runner.check_cold_topic(['fixture'], SimpleNamespace())
                commands.Popen.assert_not_called()

    def test_refuse_to_mix_two_profiles(self):
        with tempfile.TemporaryDirectory() as scratch:
            seed = Path(scratch) / 'topic-seed-abcdef'
            target = Path(scratch) / 'topic-reopen-abcdef'
            for folder in (seed, target):
                folder.mkdir(mode=0o700)
                (folder / 'data').write_text(folder.name)
            (target / 'transfer-ready').touch()
            with self.assertRaisesRegex(RuntimeError, 'Unexpected contents'):
                self.runner.transfer(Path(scratch), seed, SimpleNamespace(poll=lambda: None))
            for folder in (seed, target):
                self.assertEqual((folder / 'data').read_text(), folder.name)
            self.assertFalse((target / 'transfer-done').exists())

    def test_both_discovery_and_chat_fail_and_count_when_offline(self):
        server = SimpleNamespace(cold=True, cold_requests=0)
        with patch.object(self.runner.Fixture, 'send_error') as error:
            handler = object.__new__(self.runner.Fixture)
            handler.server = server
            handler.do_GET()
            handler.do_POST()
            self.assertEqual(error.call_args_list, [call(503), call(503)])
            self.assertEqual(server.cold_requests, 2)


class Clients(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.kit = Path(tmp.name)
        self.data = self.kit / 'os/migrate-clients.txt'
        self.scripts = self.kit / 'os/poc'
        self.scripts.mkdir(parents=True)
        for script in ('compile', 'migrate-clients'):
            shutil.copy(HERE / script, self.scripts)
        # Stop after capturing the first, configuration-only invocation.
        cmake = self.kit / 'cmake'
        cmake.write_text('#!/bin/bash\nprintf "%s\\n" "$@" > arguments\nexit 19\n')
        cmake.chmod(0o700)
        encoder = self.kit / 'ffmpeg'
        encoder.write_text('''#!/bin/bash
[[ " $* " == *" -c:v libvpx-vp9 "* ]] || exit 2
printf 'silent-frames' > "${!#}"
''')
        encoder.chmod(0o700)
        self.env = {'PATH': str(self.kit) + os.pathsep + os.defpath}

    def pack(self, dropbox='', microsoft='', required=False):
        return subprocess.run(['bash', '-euo', 'pipefail', '-c',
                               'source os/poc/migrate-clients; write_migrate_clients'],
                              cwd=self.kit, capture_output=True, env={
                                  **self.env, 'HOME_DROPBOX_APP_KEY': dropbox,
                                  'HOME_ONEDRIVE_CLIENT_ID': microsoft,
                                  'REQUIRE_MIGRATE_CLIENTS': str(required).lower(),
                                  'DROPBOX_APP_SECRET': 'private', 'OPENAI_API_KEY': 'private'})

    def configure(self, **env):
        return subprocess.run(['bash', 'os/poc/compile', str(self.kit)], cwd=self.kit,
                              env={**self.env, **env}, capture_output=True)

    def test_clean_guest_receives_exact_public_pair(self):
        for dropbox in ('', DROPBOX):
            for microsoft in ('', MICROSOFT):
                result = self.pack(dropbox, microsoft, bool(dropbox and microsoft))
                self.assertEqual(result.returncode, 0)
                self.assertEqual(result.stdout, f'{dropbox}\n{microsoft}\n'.encode())
                self.data.write_bytes(result.stdout)
                self.assertEqual(self.configure().returncode, 19)
                args = (self.kit / 'arguments').read_text().splitlines()
                self.assertIn('-DHOME_SERVICE=ON', args)
                for module in ('Qt6ShaderTools', 'Qt6QuickControls2', 'Qt6Multimedia'):
                    self.assertIn(f'-D{module}_DIR=/usr/lib64/cmake/{module}', args)
                self.assertIn('-DHOME_DROPBOX_APP_KEY=' + dropbox, args)
                self.assertIn('-DHOME_ONEDRIVE_CLIENT_ID=' + microsoft, args)

    def test_release_cannot_silently_hide_a_connector(self):
        for args in [('', ''), (DROPBOX, ''), ('', MICROSOFT)]:
            result = self.pack(*args, required=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertEqual(result.stdout, b'')

    def test_fedora_qt_gui_is_explicit_for_home_and_tv_call(self):
        (self.kit / 'cmake').write_text(r"""#!/bin/bash
case "$1" in
    -S)
        printf '%s\n' "$@" > "$(basename "$2").args"
        if [[ "$2" == os/poc/visit ]]; then exit 37; fi
        mkdir out
        printf '#!/bin/bash\nexit 0\n' > out/home-visit-echo-check
        chmod 700 out/home-visit-echo-check ;;
    --install)
        mkdir -p payload/usr/libexec/crux-home
        cp out/home-visit-echo-check payload/usr/libexec/crux-home/gyro ;;
esac
""")
        result = self.configure()
        self.assertEqual(result.returncode, 37, result.stderr)
        for name in ('home-desktop', 'visit'):
            args = (self.kit / (name + '.args')).read_text().splitlines()
            for module in ('Qt6Gui', 'Qt6Quick', 'Qt6Network'):
                self.assertIn(f'-D{module}_DIR=/usr/lib64/cmake/{module}', args)
            self.assertNotIn('-DQt6Gui_FOUND=TRUE', args)

    def test_tv_echo_check_is_required_before_install(self):
        (self.kit / 'cmake').write_text(r'''#!/bin/bash
set -e
case "$1" in
    -S)
        [[ " $* " == *" -DHOME_DEVICE=ON "* && " $* " == *" -DHOME_TV_ECHO=ON "* ]]
        mkdir out ;;
    --build)
        [[ " $* " == *" home-visit-echo-check "* ]]
        printf '#!/bin/bash\nexit 37\n' > out/home-visit-echo-check
        chmod 700 out/home-visit-echo-check ;;
    --install) touch installed ;;
    *) exit 2 ;;
esac
''')
        result = self.configure()
        self.assertEqual(result.returncode, 37, result.stderr)
        self.assertFalse((self.kit / 'installed').exists())

    def fail_device_check(self, flag):
        # Exercise the shared ARM and x86 builder without creating an image.
        (self.kit / 'cmake').write_text('#!/bin/bash\nexit 0\n')
        (self.kit / 'out').mkdir()
        echo = self.kit / 'out/home-visit-echo-check'
        echo.write_text('#!/bin/bash\nexit 0\n')
        echo.chmod(0o700)
        (self.kit / 'runtime').mkdir()
        (self.kit / 'runtime/home.cjs').write_text('fixture')
        gyro = self.kit / 'payload/usr/libexec/crux-home/gyro'
        gyro.parent.mkdir(parents=True)
        gyro.write_text('''#!/bin/bash
echo "$@" >> probes
if [[ " $* " == *" $FAIL_DEVICE_CHECK "* ]]; then exit 238; fi
''')
        gyro.chmod(0o700)
        result = self.configure(FAIL_DEVICE_CHECK=flag)
        self.assertEqual(result.returncode, 238, result.stderr)
        return (self.kit / 'probes').read_text().splitlines()

    def test_controller_check_failure_stops_packaging(self):
        probes = self.fail_device_check('--check-companions')
        self.assertEqual(probes[-1].split(), [
            '--check-home-navigation', '--check-companions', '--ai-off', '--silent', '--reduce-motion'])

    def test_device_import_failure_stops_packaging(self):
        probes = self.fail_device_check('--check-transfer-resume')
        self.assertEqual(probes[0], '--check-home-service')
        self.assertEqual(set(probes[1].split()), {
            '--check-home-navigation', '--check-transfer-resume', '--check-document-reader',
            '--ai-off', '--silent'})

    def stub_console_checks(self):
        # Stub the host deadline. Never launch a container from a recipe test.
        timeout = self.kit / 'timeout'
        timeout.write_text('''#!/bin/bash
echo "$@" >> probes
if [[ " $* " == *" --check-readiness "* ]]; then
    cat > readiness.py
    echo "${READY-home-ready-directory-v1}"
    echo "${UPGRADE-home-tv-upgrade-v1}"
    exit "${READY_STATUS:-0}"
fi
if [[ " $* " == *" -IB - "* ]]; then cat > profile.py; echo "$PROFILE"; exit "${PROFILE_STATUS:-43}"; fi
if [[ " $* " == *" --check-startup "* ]]; then echo "${STARTUP-home-startup-recovery-v3}"; fi
if [[ " $* " == *" --check-wifi "* ]]; then echo "${WIFI-device-controls-v2}"; fi
if [[ " $* " == *" --check-local-setup --ai-off "* ]]; then echo "${OFF-local-setup-disabled-v1}"; fi
if [[ " $* " == *" --check-local-setup --ai-local-only "* ]]; then echo "${LOCAL-local-setup-ready-v1}"; fi
if [[ " $* " == *" --check-media-reader "* ]]; then
    cat > frames
    if [[ -n ${MEDIA_STATUS:-} ]]; then exit "$MEDIA_STATUS"; fi
    echo '%s'
fi
''' % json.dumps(MEDIA_REPORT))
        timeout.chmod(0o700)

    def test_final_image_requires_home_service_as_console_user(self):
        self.stub_console_checks()
        for arch in ('amd64', 'arm64'):
            result = subprocess.run(['bash', HERE / 'check-image', arch, 'fixture'],
                                    cwd=self.kit, env=self.env, capture_output=True)
            self.assertEqual(result.returncode, 43, result.stderr)
            media, startup, *checks, readiness, probe = (self.kit / 'probes').read_text().splitlines()[-7:]
            self.assertEqual(readiness, f'120 podman run --rm --arch {arch} --network=none --user 0:0 '
                             '--tmpfs /run:rw,nosuid,nodev,noexec,mode=755 '
                             '--tmpfs /var/lib/greetd:rw,nosuid,nodev,noexec,mode=755,notmpcopyup --security-opt=no-new-privileges '
                             '-i --entrypoint /usr/bin/python3 fixture -IB - --check-readiness')
            self.assertEqual((self.kit / 'readiness.py').read_bytes(), (HERE / 'check_readiness.py').read_bytes())
            for flags in ('--check-wifi --ai-off', '--check-local-setup --ai-off',
                          '--check-local-setup --ai-local-only'):
                check, = [p for p in checks if p.endswith('--check-home-navigation ' + flags + ' --silent')]
                self.assertIn(f'--arch {arch} --network=none --user greetd ', check)
                self.assertIn('QT_QPA_PLATFORM=offscreen', check)
            self.assertIn(f'--arch {arch} --network=none --user greetd ', media)
            for recovery in (media, startup):
                self.assertIn(' -e QT_FORCE_STDERR_LOGGING=1 ', recovery)
            self.assertIn(' -i ', media)
            self.assertEqual((self.kit / 'frames').read_bytes(), b'silent-frames')
            self.assertTrue(media.endswith('/gyro fixture --check-home-navigation --check-transfer-resume '
                                           '--check-document-reader --check-media-reader --check-video-reader --ai-off --silent'))
            self.assertIn(f'--arch {arch} --network=none --user greetd ', startup)
            self.assertTrue(startup.endswith('/gyro fixture --check-home-navigation --check-startup --ai-off --silent'))
            self.assertTrue(media.startswith('900 ' if arch == 'arm64' else '120 '), media)
            for command in (startup, *checks):
                self.assertTrue(command.startswith('480 ' if arch == 'arm64' else '120 '), command)
            self.assertIn(f'--arch {arch} ', probe)
            self.assertIn('--network=none ', probe)
            self.assertIn('--user greetd ', probe)
            self.assertNotIn('HOME=/tmp', probe)
            self.assertTrue(probe.endswith(f'-i --entrypoint /usr/bin/python3 fixture -IB - {arch}'))
            self.assertEqual((self.kit / 'profile.py').read_bytes(), (HERE / 'check_profile.py').read_bytes())

    def test_arm_reader_timeout_stops_before_the_next_check(self):
        self.stub_console_checks()
        result = subprocess.run(['bash', HERE / 'check-image', 'arm64', 'fixture'],
                                cwd=self.kit, env={**self.env, 'MEDIA_STATUS': '124'}, capture_output=True)
        self.assertEqual(result.returncode, 124, result.stderr)
        self.assertIn(b'--check-video-reader', result.stderr)
        self.assertNotIn('--check-startup', (self.kit / 'probes').read_text())

    def test_unusable_readiness_directory_stops_packaging(self):
        self.stub_console_checks()
        for arch in ('amd64', 'arm64'):
            for env, code in [({'READY_STATUS': '41'}, 41), ({'READY': ''}, 1),
                              ({'READY': 'home-ready-directory-v10'}, 1), ({'UPGRADE': ''}, 1),
                              ({'UPGRADE': 'home-tv-upgrade-v10'}, 1)]:
                with self.subTest(arch=arch, env=env):
                    result = subprocess.run(['bash', HERE / 'check-image', arch, 'fixture'],
                                            cwd=self.kit, env={**self.env, **env}, capture_output=True)
                    self.assertEqual(result.returncode, code, result.stderr)
                    self.assertFalse((self.kit / 'profile.py').exists())

    def test_wrong_or_absent_tv_profile_result_stops_before_gyro(self):
        self.stub_console_checks()
        for arch in ('amd64', 'arm64'):
            for report in ('', 'home-tv-profile-v1', 'home-tv-profile-v20'):
                result = subprocess.run(['bash', HERE / 'check-image', arch, 'fixture'],
                                        cwd=self.kit, env={**self.env, 'PROFILE': report, 'PROFILE_STATUS': '0'},
                                        capture_output=True)
                self.assertEqual(result.returncode, 1, result.stderr)
                self.assertNotIn('--actions', (self.kit / 'probes').read_text())

    def test_image_requires_isolated_gyro_action_check_and_current_report(self):
        timeout = self.kit / 'timeout'
        timeout.write_text('''#!/bin/bash
if [[ " $* " == *" --check-media-reader "* ]]; then
    cat >/dev/null
    echo '%s'
elif [[ " $* " == *" --actions "* ]]; then
    echo "$@" > action-args
    cat > fixture.py
    echo "$REPORT"
    exit "$STATUS"
elif [[ " $* " == *" --check-startup "* ]]; then echo home-startup-recovery-v3
elif [[ " $* " == *" --check-wifi "* ]]; then echo device-controls-v2
elif [[ " $* " == *" --check-local-setup --ai-off "* ]]; then echo local-setup-disabled-v1
elif [[ " $* " == *" --check-local-setup --ai-local-only "* ]]; then echo local-setup-ready-v1
elif [[ " $* " == *" --check-readiness "* ]]; then cat >/dev/null; echo home-ready-directory-v1; echo home-tv-upgrade-v1
elif [[ " $* " == *" -IB - "* ]]; then cat >/dev/null; echo home-tv-profile-v2; fi
''' % json.dumps(MEDIA_REPORT))
        timeout.chmod(0o700)
        copies = 'gyro-offline-copies-v1'
        pdf = 'gyro-offline-pdf-v1'
        project = 'gyro-project-controls-v1'
        topic = 'gyro-offline-topic-v1'
        complete = f'{project}\n{pdf}\n{copies}\n{topic}'
        for arch in ('amd64', 'arm64'):
            for report, status, expected in [(complete, 0, 0), (complete, 37, 37),
                                             (f'{pdf}\n{copies}\n{topic}', 0, 1), (f'{project}\n{copies}\n{topic}', 0, 1),
                                             (f'{project}\n{pdf}\n{topic}', 0, 1), (f'{project}\n{pdf}\n{copies}', 0, 1),
                                             (complete+'0', 0, 1), ('', 0, 1), ('old', 0, 1)]:
                with self.subTest(arch=arch, report=report, status=status):
                    result = subprocess.run(['bash', HERE / 'check-image', arch, 'fixture'],
                                            cwd=self.kit, env={**self.env, 'REPORT': report, 'STATUS': str(status)},
                                            capture_output=True)
                    self.assertEqual(result.returncode, expected, result.stderr)
                    args = (self.kit / 'action-args').read_text().strip()
                    self.assertIn(f'--arch {arch} --network=none --user greetd -i ', args)
                    self.assertIn('QT_QPA_PLATFORM=offscreen', args)
                    self.assertTrue(args.endswith('/usr/bin/python3 fixture -IB - /usr/libexec/crux-home/gyro '
                                                  '--lmstudio --actions --reduce-motion --image-check'))
                    self.assertEqual((self.kit / 'fixture.py').read_bytes(),
                                     (HERE.parents[1] / 'apps/home-desktop/tests/local-chat.py').read_bytes())

    def test_console_setup_requires_each_result_in_the_finished_image(self):
        self.stub_console_checks()
        for arch in ('amd64', 'arm64'):
            for missing in ({'STARTUP': ''}, {'STARTUP': 'home-startup-recovery-v1'},
                            {'STARTUP': 'home-startup-recovery-v2'},
                            {'STARTUP': 'home-startup-recovery-v30'},
                            {'WIFI': ''}, {'WIFI': 'wifi-navigation-v1'}, {'OFF': ''}, {'LOCAL': 'local-setup-disabled-v1'}):
                with self.subTest(arch=arch, missing=missing):
                    result = subprocess.run(['bash', HERE / 'check-image', arch, 'fixture'],
                                            cwd=self.kit, env={**self.env, **missing}, capture_output=True)
                    self.assertEqual(result.returncode, 1)
                    self.assertIn(b'Missing console check', result.stderr)

    def test_media_failure_stops_final_image_check(self):
        timeout = self.kit / 'timeout'
        timeout.write_text('''#!/bin/bash
echo "$@" >> probes
if [[ " $* " == *" --check-media-reader "* ]]; then cat >/dev/null; exit 243; fi
''')
        timeout.chmod(0o700)
        for arch in ('amd64', 'arm64'):
            result = subprocess.run(['bash', HERE / 'check-image', arch, 'fixture'],
                                    cwd=self.kit, env=self.env, capture_output=True)
            self.assertEqual(result.returncode, 243, result.stderr)
            self.assertNotIn('--check-startup', (self.kit / 'probes').read_text())

    def test_encoder_failure_stops_before_startup(self):
        (self.kit / 'ffmpeg').write_text('#!/bin/bash\nexit 29\n')
        timeout = self.kit / 'timeout'
        timeout.write_text('''#!/bin/bash
echo "$@" >> probes
if [[ " $* " == *" --check-media-reader "* ]]; then
    cat >/dev/null
    echo '%s'
fi
''' % json.dumps(MEDIA_REPORT))
        timeout.chmod(0o700)
        result = subprocess.run(['bash', HERE / 'check-image', 'arm64', 'fixture'],
                                cwd=self.kit, env=self.env, capture_output=True)
        self.assertEqual(result.returncode, 29, result.stderr)
        self.assertNotIn('--check-startup', (self.kit / 'probes').read_text())

    def test_incomplete_report_stops_before_startup(self):
        timeout = self.kit / 'timeout'
        for changes in [
            {'document-remote': False},
            {'text-readers': MEDIA_REPORT['text-readers'][:-1]},
            {'media-reader': ['Pool.png', 'Pool.jpg', 'River.wav', 'Current.webm']},
            {'media-reader': ['Pool.png', 'Pool.jpg', 'Pool.webp', 'River.wav']},
            {'offline-atlas-recovery': 6},
            {'offline-capture-year': False},
            {'offline-cloud-folders': False},
            {'pending-export-expiry': False},
            {'cloud-space-resume': False},
            {'keep-completed': False},
            {'transfer-history': False},
            {'offline-receipt-recovery': False},
            {'interrupted-export-recovery': False},
        ]:
            with self.subTest(changes=changes):
                report = json.dumps({**MEDIA_REPORT, **changes})
                timeout.write_text(f"""#!/bin/bash
if [[ " $* " == *" --check-media-reader "* ]]; then cat >/dev/null; fi
echo '{report}'
""")
                timeout.chmod(0o700)
                result = subprocess.run(['bash', HERE / 'check-image', 'amd64', 'fixture'],
                                        cwd=self.kit, env=self.env, capture_output=True)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(b'did not verify every offline reader', result.stderr)

    def test_reject_malformed_inputs_without_echoing_them(self):
        for args in [('never print', MICROSOFT), ('x' * 257, MICROSOFT),
                     ('bad\nvalue', MICROSOFT), (DROPBOX, MICROSOFT.replace('a', 'x')),
                     (DROPBOX, MICROSOFT + ';more')]:
            result = self.pack(*args)
            self.assertNotEqual(result.returncode, 0)
            self.assertEqual(result.stdout, b'')
            for value in args:
                self.assertNotIn(value.encode(), result.stderr)

    def test_damaged_manifest_stops_before_cmake(self):
        good = self.pack(DROPBOX, MICROSOFT).stdout
        for data in (good[:-1], good + b'extra\n', b'\0' + good, b'$(touch executed)\n\n'):
            self.data.write_bytes(data)
            self.assertNotIn(self.configure().returncode, (0, 19))
            self.assertFalse((self.kit / 'executed').exists())
            self.assertFalse((self.kit / 'arguments').exists())

    def test_direct_build_without_manifest(self):
        self.assertEqual(self.configure(HOME_DROPBOX_APP_KEY=DROPBOX).returncode, 19)
        self.assertIn('-DHOME_DROPBOX_APP_KEY=' + DROPBOX, (self.kit / 'arguments').read_text())


if __name__ == '__main__':
    unittest.main()
