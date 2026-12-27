"""Offline tests only. Do not invoke Podman from the unit suite."""
import io
from pathlib import Path
import subprocess
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import check_window as probe


class WindowTest(unittest.TestCase):
    def test_requires_active_page_and_process_until_deadline(self):
        def test(status, log):
            return probe.diagnosis(subprocess.CompletedProcess([], status, stdout=log))
        loaded = b'qml: TV call screen loaded\n'
        self.assertEqual(test(124, loaded), 'loaded')
        self.assertEqual(test(0, loaded), 'closed after loading')
        self.assertEqual(test(124, b''), 'timeout before load')
        self.assertEqual(test(0, b'TV helper exited 133'), 'trace trap')
        self.assertEqual(test(0, b'TV helper exited 139'), 'segmentation fault')
        self.assertEqual(test(1, b'FATAL: No usable sandbox!'), 'browser sandbox')
        self.assertEqual(test(1, b'Failed to create wl_display'), 'Wayland display')

    def test_warning_is_not_a_sandbox_failure(self):
        def diagnosis(log):
            return probe.diagnosis(subprocess.CompletedProcess([], 0, stdout=log))
        warning = b'ERROR:zygote_host_impl_linux.cc(304)] Failed to adjust OOM score\n'
        self.assertEqual(diagnosis(warning + b'TV helper exited 139'), 'segmentation fault')
        self.assertEqual(diagnosis(b'ERROR:zygote_host_impl_linux.cc(192) warning\nFATAL:gpu_data_manager.cc'),
                         'graphics startup')
        self.assertEqual(diagnosis(warning + b'FATAL:gpu_data_manager_impl_private.cc] failure'),
                         'graphics startup')
        self.assertEqual(diagnosis(b'FATAL:zygote_host_impl_linux.cc] Check failed: /private: No such file'),
                         'zygote host: missing file')
        self.assertEqual(diagnosis(b'Failed to move to new namespace: operation not permitted'),
                         'browser namespace')

    def test_child_error_survives_a_failed_handshake(self):
        fatal = b'\nFATAL:zygote_host_impl_linux.cc] Check failed: ReceiveFixedMessage(fds[0], kZygoteHelloMessage): No such file'
        for log, expected in (
                (b'TV engine unavailable', 'missing browser executable'),
                (b'TV engine library check failed', 'browser dependency check failed'),
                (b'QtWebEngineProcess: error while loading shared libraries: private.so', 'browser library loading'),
                (b'Failed to move to new namespace: Operation not permitted', 'browser namespace'),
                (b'', 'zygote hello handshake')):
            with self.subTest(expected=expected):
                self.assertEqual(probe.diagnosis(subprocess.CompletedProcess([], 0, stdout=log + fatal)), expected)
        self.assertIn('ld-linux-x86-64.so.2 --list', probe.SESSION)

    def test_official_browser_failure_sites_are_bounded(self):
        for site, expected in ((b'(192)', 'zygote host site 192'), (b':204]', 'zygote host site 204'),
                               (b'(999)', 'zygote host')):
            log = b'FATAL:zygote_host_impl_linux.cc' + site + b' private error'
            self.assertEqual(probe.diagnosis(subprocess.CompletedProcess([], 0, stdout=log)), expected)

    def test_builder_has_private_devices_and_network_and_no_raw_output(self):
        log = b'TV session started\nTV display ready\nFATAL:zygote_host_impl_linux.cc private: Permission denied'
        with patch.object(subprocess, 'run', return_value=subprocess.CompletedProcess(
                [], 0, stdout=log)) as invoke, patch('sys.stdout', new_callable=io.StringIO) as output:
            self.assertFalse(probe.check(native=True))
        self.assertEqual(output.getvalue(), 'Offline Fedora TV window probe: zygote host: permission denied exit 0\n')
        args = invoke.call_args.args[0]
        self.assertEqual(args[0], 'systemd-run')
        self.assertIn('--uid=nobody', args)
        for setting in ('PrivateNetwork=yes', 'PrivateDevices=yes', 'PrivateTmp=yes', 'ProtectHome=yes',
                        'ProtectSystem=strict', 'NoNewPrivileges=yes', 'CapabilityBoundingSet=',
                        'TemporaryFileSystem=/run'):
            self.assertIn('--property=' + setting, args)
        self.assertIn('--working-directory=/usr/libexec/crux-home', args)
        self.assertFalse(any('Bind' in arg for arg in args))
        self.assertEqual(invoke.call_args.kwargs['input'], probe.SESSION.encode())
        with patch.object(subprocess, 'run', return_value=subprocess.CompletedProcess(
                [], 125, stdout=b'private service error')), patch('sys.stdout', new_callable=io.StringIO) as output:
            self.assertFalse(probe.check(native=True))
        self.assertEqual(output.getvalue(), 'Offline Fedora TV window probe: service setup exit 125\n')

    def test_loader_retry_keeps_the_original_session_and_cannot_hide_failure(self):
        fatal = b'FATAL:zygote_host_impl_linux.cc] Check failed: No such file'
        trace = (b'      521:    transferring control: /usr/libexec/crux-home/crux-tv-call\n'
                 b'        1:    transferring control: /usr/lib64/qt6/libexec/QtWebEngineProcess\n'
                 b'private fixture\nqml: TV call screen loaded')
        with patch.object(subprocess, 'run', side_effect=[
                subprocess.CompletedProcess([], 0, stdout=fatal),
                subprocess.CompletedProcess([], 124, stdout=trace)]) as invoke, \
                patch('sys.stdout', new_callable=io.StringIO) as output:
            self.assertFalse(probe.check())
        normal, retry = invoke.call_args_list
        self.assertEqual(normal.args, retry.args)
        self.assertEqual(normal.args[0], probe.command_for(False))
        self.assertNotIn(b'LD_DEBUG', normal.kwargs['input'])
        self.assertIn(b'env -i LD_DEBUG=libs HOME=', retry.kwargs['input'])
        self.assertEqual(normal.kwargs['input'], retry.kwargs['input'].replace(b'LD_DEBUG=libs ', b''))
        self.assertIn('browser entered', output.getvalue())
        self.assertNotIn('private', output.getvalue())
        self.assertNotIn('521', output.getvalue())
        self.assertNotIn('QtWebEngineProcess', output.getvalue())

    def test_loader_distinguishes_child_initialization_from_program_entry(self):
        main = b'   7:\ttransferring control: /usr/libexec/crux-home/crux-tv-call\n'
        path = b'/usr/lib64/qt6/libexec/QtWebEngineProcess'
        for line, expected in (
                (b'find library=' + path, 'no browser entry observed'),
                (b'initialize program: ' + path, 'browser initializing'),
                (b'transferring control: ' + path, 'browser entered'),
                (b'transferring control: ' + path + b'.old', 'no browser entry observed'),
                (b'transferring control: /private/QtWebEngineProcess', 'no browser entry observed')):
            self.assertEqual(probe.loader_stage(main + b'    1:\t' + line + b'\n'), expected)
        self.assertEqual(probe.loader_stage(b'private'), 'loader trace unavailable')

    def test_fedora_control_and_success_do_not_trigger_a_retry(self):
        for native, output, status, expected in (
                (False, b'qml: TV call screen loaded', 124, True),
                (True, b'TV session started\nFATAL:zygote_host_impl_linux.cc', 0, False)):
            with patch.object(subprocess, 'run', return_value=subprocess.CompletedProcess(
                    [], status, stdout=output)) as invoke, patch('sys.stdout', new_callable=io.StringIO):
                self.assertEqual(probe.check(native), expected)
            invoke.assert_called_once()

    def test_container_failure_is_distinct_from_call_failure(self):
        def diagnose(output):
            return probe.diagnosis(subprocess.CompletedProcess([], 125, stdout=output))
        self.assertEqual(diagnose(b'Error: no space left on device'), 'container storage')
        self.assertEqual(diagnose(b'Error: crun: operation not permitted'), 'container permissions')
        self.assertEqual(diagnose(b'Error: shm-size conflicts with ipc'), 'container shared memory')
        self.assertEqual(diagnose(b'Error: other'), 'container launch')
        self.assertEqual(diagnose(b'TV session started\n'), 'display setup')
        self.assertEqual(diagnose(b'TV session started\nTV display ready\nTV helper exited 134'), 'abort')

    def test_runner_timeout_does_not_print_arguments(self):
        with patch.object(subprocess, 'run', side_effect=subprocess.TimeoutExpired('private fixture', 45)), \
                patch('sys.stdout', new_callable=io.StringIO) as output:
            self.assertFalse(probe.check())
        self.assertEqual(output.getvalue(), 'Offline TV window probe: runner unavailable\n')

    def test_isolation_and_private_failure(self):
        with patch.object(subprocess, 'run', return_value=subprocess.CompletedProcess(
                [], 1, stdout=b'private fixture: failed to load component')) as invoke, \
                patch('sys.stdout', new_callable=io.StringIO) as output:
            self.assertFalse(probe.check())
        self.assertEqual(output.getvalue(), 'Offline TV window probe: Qt imports exit 1\n')
        args = invoke.call_args.args[0]
        self.assertIn('--network=none', args)
        self.assertIn('--cap-drop=ALL', args)
        self.assertIn('--pull=never', args)
        self.assertEqual(args[args.index('--user')+1], 'greetd')
        self.assertFalse(any(x.startswith(('--device', '-v', '--mount', '--privileged')) for x in args))
        self.assertIn('-i', args)
        self.assertEqual(args[-2:], ['localhost/crux-garden/home:poc', '-seu'])
        script = invoke.call_args.kwargs['input'].decode()
        self.assertNotIn('DISABLE_SANDBOX', script)
        self.assertNotIn('CHROMIUM_FLAGS', script)
        self.assertIn('/usr/libexec/crux-home/crux-tv-call', script)
        self.assertIn('</dev/null', script)
        subprocess.run(['bash', '-n'], input=script, text=True, check=True)


if __name__ == '__main__':
    unittest.main()
