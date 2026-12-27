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
