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

    def test_qt_webengine_release_handshakes_do_not_blame_stale_errno(self):
        for site, expected in ((b'(210)', 'zygote boot handshake'), (b':224]', 'zygote hello handshake'),
                               (b'(192)', 'zygote host'), (b':204]', 'zygote host'), (b'(999)', 'zygote host')):
            log = b'TV WebEngine 6.11.3\nFATAL:content/browser/zygote_host/zygote_host_impl_linux.cc' + site
            if 'handshake' in expected:
                log += b' Check failed: . : No such file or directory (2)'
            with self.subTest(site=site):
                self.assertEqual(probe.diagnosis(subprocess.CompletedProcess([], 0, stdout=log)), expected)
        log = b'TV WebEngine 6.12.0\nFATAL:zygote_host_impl_linux.cc:210] private'
        self.assertEqual(probe.diagnosis(subprocess.CompletedProcess([], 0, stdout=log)), 'zygote host')
        log = b'TV WebEngine 6.11.3\nFailed to create a new namespace\nFATAL:zygote_host_impl_linux.cc:210] No such file'
        self.assertEqual(probe.diagnosis(subprocess.CompletedProcess([], 0, stdout=log)), 'browser namespace')

    def test_loader_debug_messages_are_not_fatal_symbol_errors(self):
        parent = b'TV WebEngine 6.11.3\nFATAL:zygote_host_impl_linux.cc:210] No such file\n'
        for line, expected in (
            (b'   16: /private.so: error: symbol lookup error: undefined symbol: optional (fatal)', 'zygote boot handshake'),
            (b'QtWebEngineProcess: symbol lookup error: private.so: undefined symbol: required', 'browser symbol lookup'),
        ):
            with self.subTest(expected=expected):
                self.assertEqual(probe.diagnosis(subprocess.CompletedProcess([], 0, stdout=parent + line)), expected)

    def test_child_fatal_precedes_parent_handshake(self):
        for child, reason in ((b'zygote_main_linux.cc', 'browser child initialization'),
                              (b'credentials.cc', 'process credentials'),
                              (b'namespace_sandbox.cc', 'browser namespace'),
                              (b'sandbox_linux.cc', 'browser sandbox')):
            with self.subTest(child=child):
                host = b'FATAL:zygote_host_impl_linux.cc:210] No such file'
                for level, expected in ((b'FATAL:', reason), (b'WARNING:', 'zygote boot handshake')):
                    log = b'TV WebEngine 6.11.3\n' + level + child + b':3] private\n' + host
                    self.assertEqual(probe.diagnosis(subprocess.CompletedProcess([], 1, stdout=log)), expected)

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

    def test_builder_guest_hello_failure_checks_only_browser_events(self):
        failed = b'FATAL:zygote_host_impl_linux.cc] Check failed: kZygoteHelloMessage'
        for event, expected in (
                (b'type=1400 avc: denied { sys_chroot } comm="QtWebEngineProc" permissive=0', 'policy denied chroot'),
                (b'type=1400 avc: denied comm="QtWebEngineProc" permissive=1', 'no matching kernel event'),
                (b'type=1326 comm="QtWebEngineProc" sig=31', 'system call blocked'),
                (b'type=1326 comm="other" sig=31', 'no matching kernel event'),
                (b'traps: QtWebEngineProc[23] general protection fault', 'browser fault'),
                (b'QtWebEngineProc[23]: segfault at private', 'browser fault'),
                (b'QtWebEngineProc[23]: segfault at private in private.so[123]', 'browser fault'),
                (b'QtWebEngineProc[23]: segfault at private in libc.so.6.bak[123]', 'browser fault'),
                (b'QtWebEngineProc[23]: segfault at private in libc.so.6[abcd]', 'browser fault in C runtime'),
                (b'traps: QtWebEngineProc[23] general protection fault in ld-linux-x86-64.so.2[abc]',
                 'browser fault in loader'),
                (b'QtWebEngineProc[23]: segfault at private in libQt6WebEngineCore.so.6.11.3[abc]',
                 'browser fault in Qt WebEngine'),
                (b'QtWebEngineProc[23]: segfault at private in libcap.so.2.77[abc]',
                 'browser fault in capabilities library'),
                (b'', 'no matching kernel event')):
            with self.subTest(expected=expected), patch.object(subprocess, 'run', side_effect=[
                    subprocess.CompletedProcess([], 0, stdout=failed),
                    subprocess.CompletedProcess([], 0, stdout=event + b' private')]) as invoke, \
                    patch('sys.stdout', new_callable=io.StringIO) as output:
                with patch.object(probe, 'compare_runtime') as compare:
                    self.assertFalse(probe.check(guest=True))
                    self.assertEqual(compare.called, expected == 'browser fault in C runtime')
                command = invoke.call_args.args[0]
                self.assertEqual(command[0], 'journalctl')
                self.assertIn('--grep=QtWebEngineProc', command)
                self.assertIn('--boot', command)
                self.assertIn('--since', command)
                self.assertIn(expected, output.getvalue())
                self.assertNotIn('private', output.getvalue())

    def test_crash_comparisons_keep_isolation_and_cannot_hide_failure(self):
        crash = b'FATAL:zygote_host_impl_linux.cc] Check failed: kZygoteHelloMessage'
        loaded = b'qml: TV call screen loaded'
        event = b'QtWebEngineProc[23]: segfault at private in libc.so.6[abcd]'
        with patch.object(subprocess, 'run', side_effect=[
                subprocess.CompletedProcess([], 0, stdout=crash),
                subprocess.CompletedProcess([], 0, stdout=event),
                *[subprocess.CompletedProcess([], 124, stdout=loaded)] * 3]) as invoke, \
                patch('sys.stdout', new_callable=io.StringIO) as output:
            self.assertFalse(probe.check(guest=True))
        normal, _, account, privileges, linker = invoke.call_args_list
        baseline = normal.args[0]
        self.assertIn('--network=none', baseline)
        self.assertIn('--cap-drop=ALL', baseline)
        self.assertEqual(account.args[0], ['nobody' if arg == 'greetd' else arg for arg in baseline])
        self.assertEqual(privileges.args[0], baseline[:2] + ['--security-opt=no-new-privileges'] + baseline[2:])
        self.assertEqual(linker.args, normal.args)
        self.assertEqual(account.kwargs, normal.kwargs)
        self.assertEqual(privileges.kwargs, normal.kwargs)
        self.assertEqual(linker.kwargs['input'], normal.kwargs['input'].replace(
            b'env -i HOME=', b'env -i LD_BIND_NOW=1 HOME='))
        self.assertEqual(output.getvalue().count('loaded exit 124'), 3)
        self.assertNotIn('private', output.getvalue())

    def test_runtime_symbol_requires_an_exact_range_and_never_logs_addresses(self):
        table = b"""  LOAD 0x1000 0x2000 0x2000 0x1000 0x1200 R E 0x1000
          13: 00002100    16 FUNC GLOBAL DEFAULT 4 __libc_fork@@GLIBC_PRIVATE
          14: 00002110    40 OBJECT GLOBAL DEFAULT 4 other
          15: 00002110    ?? FUNC GLOBAL DEFAULT 4 unexpected
        """
        for marker, wanted in ((b'1100,abc+def', '__libc_fork'), (b'110f,abc+def', '__libc_fork'),
                               (b'1110,abc+def', None), (b'2100,abc+def', None),
                               (b'1100+abc', None), (b'private', None)):
            with patch.object(subprocess, 'run', return_value=subprocess.CompletedProcess(
                    [], 0, stdout=table)) as read:
                line = b'QtWebEngineProc[1]: segfault at private in libc.so.6[' + marker + b']'
                self.assertEqual(probe.runtime_symbol(line), wanted)
                if read.called:
                    self.assertEqual(read.call_args.args[0][-1], '/usr/lib64/libc.so.6')
        with patch.object(subprocess, 'run', side_effect=OSError('private')):
            self.assertIsNone(probe.runtime_symbol(b' in libc.so.6[1100,abc+def]'))

    def test_unavailable_guest_journal_preserves_the_original_failure(self):
        failed = b'FATAL:zygote_host_impl_linux.cc] Check failed: kZygoteHelloMessage'
        with patch.object(subprocess, 'run', side_effect=[
                subprocess.CompletedProcess([], 0, stdout=failed), OSError('private error')]), \
                patch('sys.stdout', new_callable=io.StringIO) as output:
            self.assertFalse(probe.check(guest=True))
        self.assertIn('guest journal unavailable', output.getvalue())
        self.assertNotIn('private', output.getvalue())

    def test_no_journal_access_outside_builder_guest(self):
        failed = b'FATAL:zygote_host_impl_linux.cc] Check failed: kZygoteHelloMessage'
        with patch.object(subprocess, 'run', return_value=subprocess.CompletedProcess(
                [], 1, stdout=failed)) as invoke, patch('sys.stdout', new_callable=io.StringIO):
            self.assertFalse(probe.check())
            invoke.assert_called_once()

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
