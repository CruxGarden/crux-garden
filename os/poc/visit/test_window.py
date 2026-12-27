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
        self.assertEqual(diagnosis(warning + b'FATAL:gpu_data_manager_impl_private.cc] failure'),
                         'graphics startup')
        self.assertEqual(diagnosis(b'FATAL:zygote_host_impl_linux.cc] Check failed: /private: No such file'),
                         'zygote host: missing file')
        self.assertEqual(diagnosis(b'Failed to move to new namespace: operation not permitted'),
                         'browser namespace')

    def test_builder_has_private_devices_and_network_and_no_raw_output(self):
        log = b'TV session started\nTV display ready\nFATAL:zygote_host_impl_linux.cc private: Permission denied'
        with patch.object(subprocess, 'run', return_value=subprocess.CompletedProcess(
                [], 0, stdout=log)) as invoke, patch('sys.stdout', new_callable=io.StringIO) as output:
            self.assertFalse(probe.check(native=True))
        self.assertEqual(output.getvalue(), 'Offline Fedora TV window probe: zygote host: permission denied exit 0\n')
        args = invoke.call_args.args[0]
        self.assertEqual(args[0], 'systemd-run')
        self.assertIn('--uid=nobody', args)
        for setting in ('PrivateNetwork=yes', 'PrivateDevices=yes', 'PrivateTmp=yes', 'ProtectHome=tmpfs',
                        'ProtectSystem=strict', 'NoNewPrivileges=yes', 'CapabilityBoundingSet=',
                        'TemporaryFileSystem=/run'):
            self.assertIn('--property=' + setting, args)
        binds = [item.split(':')[-1] for item in args if 'BindReadOnlyPaths=' in item]
        self.assertEqual(binds, ['/usr/libexec/crux-home/crux-tv-call', '/usr/libexec/crux-home/tv-call'])
        self.assertEqual(invoke.call_args.kwargs['input'], probe.SESSION.encode())
        with patch.object(subprocess, 'run', return_value=subprocess.CompletedProcess(
                [], 125, stdout=b'private service error')), patch('sys.stdout', new_callable=io.StringIO) as output:
            self.assertFalse(probe.check(native=True))
        self.assertEqual(output.getvalue(), 'Offline Fedora TV window probe: service setup exit 125\n')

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
