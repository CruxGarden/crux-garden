"""Check isolation and both UI assertions without accessing a physical disk."""
import contextlib
from pathlib import Path
import runpy
import socket
import subprocess
import tempfile
from threading import Thread
import time
import unittest
from unittest.mock import Mock, patch


class InstallerReuse(unittest.TestCase):
    def test_only_tv_replays_skip_source_assembly(self):
        path = Path(__file__).resolve().parents[2] / ".github/workflows/os-build.yml"
        source, rest = path.read_text().split("  fedora-packages:", 1)
        self.assertLess(source.index("tv_recheck.py"), source.index("os/release/source-kit"))
        self.assertIn("env.TV_ONLY == 'true' && !contains(github.event.head_commit.message, '[fresh-tv]')", source)
        self.assertIn("startsWith(github.ref, 'refs/heads/codex/')", source)
        self.assertIn("!contains(github.event.head_commit.message, '[test-install]')", source)
        self.assertEqual(source.count('if: "!steps.previous.outputs.build"'), 3)
        self.assertIn("tv_build: ${{ steps.previous.outputs.build }}", source)
        self.assertIn("needs.source.outputs.tv_build || format('{0}', github.run_id)", rest)
        self.assertNotIn("needs.build.outputs.tv_build", rest)

    def test_only_same_branch_ancestor_with_test_changes_can_replace_build(self):
        previous = runpy.run_path(str(Path(__file__).with_name("tv_recheck.py")))["previous"]
        origin = {"repository_id": 7, "head_repository_id": 7, "head_branch": "codex/test",
                  "head_sha": "previous", "id": 15}
        artifact = {"workflow_run": origin, "name": "installer-x86_64", "expired": False}
        for item in (dict(artifact, expired=True), dict(artifact, name="installer-arm64"),
                     dict(artifact, workflow_run=None),
                     *(dict(artifact, workflow_run=dict(origin, **change)) for change in [
                         {"head_sha": "unrelated"}, {"head_sha": "current"}, {"head_branch": "main"},
                         {"repository_id": 8}, {"head_repository_id": 9}, {"id": "15\nextra=data"}])):
            with patch.dict(previous.__globals__, git=Mock(return_value=b"current\nprevious\n")):
                self.assertIsNone(previous([item], 7, "codex/test"))
        for paths, expected in ((b"ROADMAP.md\0os/release/inspect-tv-boot\0", 15),
                                (b"os/poc/session\0", None),
                         (b".github/workflows/os-build.yml\0", None),
                                (b"os/release/test-installed-home\0os/poc/visit/main.cpp\0", None),
                                (b"ROADMAP.md\nOS\0", None), (b"", None)):
            repo = Mock(side_effect=[b"current\nprevious\n", paths])
            with patch.dict(previous.__globals__, git=repo):
                self.assertEqual(previous([artifact], 7, "codex/test"), expected)
                self.assertIsNone(previous([artifact], 7, "main"))
                repo.assert_called_with("diff", "--no-renames", "--name-only", "-z", "previous", "HEAD", "--")


class InstalledPair(unittest.TestCase):
    def setUp(self):
        here = Path(__file__).resolve().parent
        self.wire = runpy.run_path(str(here / 'tv_wire.py'))
        self.ui = runpy.run_path(str(here / 'installed_pair.py'))

    def test_virtual_pair_only_inherits_one_private_socket(self):
        start = runpy.run_path(str(Path(__file__).with_name("test-installed-home")))["vm"]
        with tempfile.TemporaryDirectory() as scratch, contextlib.chdir(scratch):
            base = ["qemu-system-x86_64", "-m", "6144", "-smp", "4", "-nic", "none"]
            with patch.dict(start.__wrapped__.__globals__, {"base": base, "cpu": "x86_64",
                            "evidence": Path(scratch)}), patch("subprocess.Popen") as launch, self.wire["cable"]() as ports:
                with self.assertRaises(RuntimeError), start("first", [], port=ports[0]):
                    pass
                launch.assert_not_called()
                with start("paired", [], port=ports[0]):
                    self.assertEqual(launch.call_args.kwargs["pass_fds"], (ports[0].fileno(),))
                    self.assertNotIn("-nic", launch.call_args.args[0])
                    self.assertIn("null", launch.call_args.args[0])
                self.assertEqual(base[-2:], ["-nic", "none"])

    def test_paired_kvm_ready_before_next_acl_and_retry_only_kvm_denial(self):
        start = runpy.run_path(str(Path(__file__).with_name("test-installed-home")))["vm"]
        with tempfile.TemporaryDirectory() as scratch, contextlib.chdir(scratch), self.wire["cable"]() as ports:
            events = []
            def launch(*args, **kwargs):
                events.append("launch")
                running = failure is None or events.count("launch") == 3
                if not running:
                    kwargs["stderr"].write(failure)
                return Mock(poll=Mock(return_value=None if running else 1))
            def ready(command):
                self.assertEqual(command, {"execute": "query-status"})
                events.append("ready")
            def acl(*args):
                self.assertEqual(args[2:4], ("setfacl", "-m"))
                self.assertEqual(args[-1], "/dev/kvm")
                events.append("acl")
            with patch.dict(start.__wrapped__.__globals__, {
                    "base": ["qemu-system-x86_64", "-accel", "kvm", "-m", "6144", "-smp", "4", "-nic", "none"],
                    "cpu": "x86_64", "evidence": Path(scratch), "monitor": ready, "run": acl
                    }), patch("subprocess.Popen", launch), patch("time.sleep"):
                failure = None
                with start("paired", [], port=ports[0]):
                    failure = b"qemu-system-x86_64: -accel kvm: failed to initialize kvm: Permission denied\n"
                    with start("paired", [], port=ports[1]):
                        self.assertEqual(events, ["acl", "launch", "ready",
                                                  "acl", "launch", "acl", "launch", "ready"])
                for failure in (b"unrelated private error", failure):
                    events.clear()
                    with self.assertRaisesRegex(RuntimeError, "^Paired TV did not start$"), \
                            start("paired", [], port=ports[0]):
                        self.fail("An exited TV cannot be ready")
                    self.assertEqual(events.count("launch"), 1 if failure.startswith(b"unrelated") else 2)

    def test_two_closed_ports_with_dhcp_and_no_other_destinations(self):
        from struct import pack, unpack
        wire = self.wire
        events = []
        with wire['cable'](lambda index, label: events.append((index, label))) as ports:
            streams = [wire['receive'](p) for p in ports]
            try:
                for i, port in enumerate(ports):
                    port.settimeout(2)
                    self.assertEqual(port.family, socket.AF_UNIX)
                    mac = wire['MAC'][i]
                    client = wire['TV'][i]
                    router = wire['ROUTER']
                    gateway = wire['GATEWAY'][i]
                    for message, expected in ((1, 2), (3, 5)):
                        discover = (b'\xff'*6 + mac + b'\x08\0\x45' + bytes(8) + b'\x11' + bytes(10)
                                    + pack('!4H', 68, 67, 0, 0) + b'\x01\x01\x06\0abcd' + bytes(20)
                                    + mac + bytes(202) + b'\x63\x82\x53\x63\x35\x01' + bytes([message, 255]))
                        port.sendall(pack('!I', len(discover)) + discover)
                        ack = next(streams[i])
                        self.assertEqual(ack[46:50], b'abcd')
                        self.assertEqual(ack[58:66], client + gateway)
                        self.assertEqual(ack[282:285], bytes([53, 1, expected]))
                        self.assertEqual(sum(unpack('!10H', ack[14:34])) % 65535, 0)
                    arp = (b'\xff'*6 + mac + bytes.fromhex('08060001080006040001')
                           + mac + client + bytes(6) + gateway)
                    port.sendall(pack('!I', len(arp)) + arp)
                    self.assertEqual(next(streams[i])[22:], router + gateway + mac + client)
                    header = router + mac + b'\x08\0\x45' + bytes(8) + b'\x11' + bytes(2) + client
                    other = wire['TV'][1-i]
                    for target, dest_port in ((other, 53), (bytes(4), 50000), (gateway, 50000)):
                        blocked = header + target + pack('!4H', 50001, dest_port, 8, 0)
                        self.assertIsNone(wire['forward'](i, blocked))
                    frame = header + other + pack('!4H', 50001, 50000, 8, 0)
                    port.sendall(pack('!I', len(frame)) + frame)
                    self.assertEqual(next(streams[1-i]), wire['MAC'][1-i] + router + frame[12:])
                    self.assertEqual([label for index, label in events if index == i], [
                        'lease offered', 'lease acknowledged', 'address in use', 'direct datagram'])
                    self.assertEqual(wire['link_stage'](i, frame[:23] + bytes([6]) + frame[24:],
                                                        (1-i, frame)), 'direct signaling')
            finally:
                for stream in streams:
                    stream.close()

    def test_returning_home_navigates_to_apps_before_selecting(self):
        controller = {"press": Mock()}
        with tempfile.TemporaryDirectory() as scratch, patch("time.sleep"):
            tv = self.ui["Screen"](Path(scratch), Mock(), controller)
            def check(name, pattern, *args, **kwargs):
                if name == "Apps":
                    self.assertRegex("Connect", pattern)
                    self.assertNotRegex("Home", pattern)
                    self.assertNotRegex("Library", pattern)
                    self.assertNotRegex("Apps", pattern)
                    self.assertTrue(controller["press"].called)
                    for keys in controller["press"].call_args_list:
                        self.assertEqual(keys.args, ("right",))
            tv.expect = Mock(side_effect=check)
            tv.home(True)
            self.assertEqual(tv.expect.call_args_list[0].args[0], "Apps")
            self.assertEqual(tv.expect.call_args_list[-1].args[0], "saved choices")

    def test_returning_tv_never_selects_an_unrecognized_tile(self):
        controller = {"press": Mock()}
        with tempfile.TemporaryDirectory() as scratch, patch("time.sleep"):
            tv = self.ui["Screen"](Path(scratch), Mock(), controller)
            tv.process.poll.return_value = None
            tv.expect = Mock(side_effect=self.ui["MissingScreen"]("Missing Apps"))
            with self.assertRaisesRegex(RuntimeError, "Missing Apps"):
                tv.home(True)
            self.assertGreater(tv.expect.call_count, 1)
            self.assertLess(tv.expect.call_count, 10)
            for keys in controller["press"].call_args_list:
                self.assertEqual(keys.args, ("right",))

    def test_read_only_digits_on_identified_invitation_screen(self):
        import sys
        from unittest.mock import MagicMock
        body = "4123456789054321"
        code = body + "%02d" % (int(body) % 97)
        def read(*args, **kwargs):
            if "tessedit_char_whitelist=0123456789" in args[0]:
                return subprocess.CompletedProcess([], 0, stdout=code.encode())
            return subprocess.CompletedProcess([], 0, stdout=b"Direct visit\n4I23456789O54321\n")
        with tempfile.TemporaryDirectory() as scratch, patch.dict(sys.modules, {"PIL": MagicMock()}), \
                patch("time.sleep"), patch("builtins.print") as log, \
                patch("subprocess.run", side_effect=read) as recognize:
            controller = {"monitor": Mock(), "press": Mock()}
            process = Mock()
            process.poll.side_effect = [None, 1]
            tv = self.ui["Screen"](Path(scratch), process, controller)
            self.assertEqual(tv.expect("private invitation", "Direct visit", 18), code)
            self.assertEqual(controller["monitor"].call_count, 1)
            self.assertNotIn(code, str(log.call_args_list))
            controller["press"].assert_not_called()
            process.poll.side_effect = [None, 1]
            recognize.reset_mock()
            with self.assertRaisesRegex(RuntimeError, "did not reach comparison"):
                tv.expect("comparison", "Numbers match", 8)
            self.assertTrue(all("tessedit_char_whitelist=0123456789" not in call.args[0]
                                for call in recognize.call_args_list))

    def test_read_comparison_line_only_after_finding_the_prompt(self):
        import sys
        from unittest.mock import MagicMock
        replies = [b"Compare both screens\nOO18 23II\nNumbers match", b"01823", b"0018 2311"]
        with tempfile.TemporaryDirectory() as scratch, patch.dict(sys.modules, {"PIL": MagicMock()}), \
                patch("time.sleep"), patch("builtins.print") as log, \
                patch("subprocess.run", side_effect=[subprocess.CompletedProcess([], 0, stdout=r)
                                                     for r in replies]) as read:
            controller = {"monitor": Mock(), "press": Mock()}
            process = Mock()
            process.poll.side_effect = [None, 1]
            tv = self.ui["Screen"](Path(scratch), process, controller)
            as_line = Mock(return_value=Mock())
            with patch.dict(tv.expect.__globals__, comparison_line=as_line):
                self.assertEqual(tv.expect("comparison", "Numbers match", 8), "00182311")
                as_line.assert_called_once()
            self.assertIn("8", read.call_args.args[0])
            self.assertEqual(controller["monitor"].call_count, 1)
            controller["press"].assert_not_called()
            self.assertNotIn("0018", str(log.call_args_list))

    def test_reject_uncertain_comparison_shapes(self):
        try:
            from PIL import Image, ImageDraw
        except ImportError:
            self.skipTest("Pillow is installed by the VM job")
        for count in (7, 8, 9):
            for paper, ink in ((30, 240), (215, 24)):
                frame = Image.new("L", (1024, 768), paper)
                draw = ImageDraw.Draw(frame)
                for n in range(count):
                    x = 365 + n * 36
                    draw.rectangle((x, 400, x + 20, 434), fill=ink)
                line = self.ui['comparison_line'](frame)
                self.assertEqual(line is not None, count == 8)

    def test_slow_frame_cannot_confirm_digits_or_repeat_input(self):
        import sys
        from unittest.mock import MagicMock
        slow = subprocess.TimeoutExpired("test", 10, output=b"Numbers match\n11112222")
        good = subprocess.CompletedProcess([], 0, stdout=b"Numbers match\n33334444")
        with tempfile.TemporaryDirectory() as scratch, patch.dict(sys.modules, {"PIL": MagicMock()}), \
                patch("time.sleep"), patch("builtins.print") as log, \
                patch("subprocess.run", side_effect=[slow, good]) as read:
            controller = {"monitor": Mock(), "press": Mock()}
            process = Mock()
            process.poll.return_value = None
            tv = self.ui["Screen"](Path(scratch), process, controller)
            self.assertEqual(tv.expect("comparison", "Numbers match", 8), "33334444")
            self.assertEqual(read.call_count, 2)
            self.assertEqual(read.call_args.kwargs["env"]["OMP_THREAD_LIMIT"], "1")
            self.assertEqual(controller["monitor"].call_count, 2)
            controller["press"].assert_not_called()
            self.assertNotRegex(str(log.call_args_list), r"11112222|33334444")

    def test_digits_only_remote_path_and_compare_before_saving(self):
        body = '4123456789054321'
        code = body + '%02d' % (int(body) % 97)
        extract = self.ui['extract']
        self.assertEqual(extract('Direct visit\n' + ' '.join(code[i:i+6] for i in range(0, 18, 6)), 18), code)
        self.assertIsNone(extract(body + '99', 18))
        self.assertEqual(extract('Compare both screens\n0001 0002', 8), '00010002')
        cursor, output = 3, ''
        for key in self.ui['keypad'](code):
            if key == 'ret':
                output += '123456789.0'[cursor]
            else:
                cursor += {'right': 1, 'left': -1, 'up': -3, 'down': 3}[key]
        self.assertEqual(output, code)
        for matching in (False, True):
            a, b = Mock(), Mock()
            a.expect.side_effect = [code, '11112222', None, None, None]
            b.expect.side_effect = [None, '11112222' if matching else '11112223', None, None]
            if matching:
                self.ui['pair'](a, b)
                for tv in (a, b):
                    self.assertEqual(tv.expect.call_args.args[0], 'saved')
                    self.assertEqual(tv.press.call_args.args, ('left', 'ret'))
            else:
                with self.assertRaisesRegex(RuntimeError, 'Different verification numbers'):
                    self.ui['pair'](a, b)
                self.assertEqual(a.press.call_count, 1)
                self.assertEqual(b.press.call_count, 3)
        a, b = Mock(), Mock()
        self.ui['callback'](a, b)
        self.assertEqual(a.expect.call_args.args[0], 'decline')


class InstalledBrowserEvidence(unittest.TestCase):
    def setUp(self):
        self.read = runpy.run_path(str(Path(__file__).with_name("inspect-tv-boot")))["inspect"]
        self.disk = Mock()
        self.disk.list_filesystems.return_value = {"/dev/fake": "xfs", "/dev/swap": "swap"}
        self.disk.glob_expand.side_effect = lambda path: (
            ["/ostree/deploy/default/var/log/"] if path == "/ostree/deploy/*/var/log"
            else ["/ostree/deploy/default/var/log/journal/" + "a"*32] if path.endswith("journal/*") else [])
        self.disk.is_file.return_value = False
        self.disk.journal_skip.return_value = 2
        self.disk.journal_next.return_value = False

    def test_uses_only_own_read_only_offline_image(self):
        self.disk.journal_next.side_effect = [True, True, False]
        self.disk.journal_get.side_effect = [
            [{"attrname": "_TRANSPORT", "attrval": b"stdout"},
             {"attrname": "MESSAGE", "attrval": b'comm="QtWebEngineProc" avc: denied { sys_chroot } permissive=0'}],
            [{"attrname": "_TRANSPORT", "attrval": b"kernel"},
             {"attrname": "MESSAGE", "attrval": b"QtWebEngineProc[22]: segfault at private in libc.so.6[123]"}]]
        self.assertEqual(self.read(self.disk), {"browser fault in libc"})
        self.disk.set_network.assert_called_once_with(False)
        self.disk.add_drive_opts.assert_called_once_with("blank.qcow2", format="qcow2", readonly=True)
        self.disk.mount_ro.assert_called_once_with("/dev/fake", "/")
        self.disk.umount_all.assert_called_once()
        self.disk.journal_skip.assert_called_once_with(1 << 30)
        self.assertEqual(self.disk.journal_close.call_count, 2)

    def test_long_journal_seeks_to_shutdown_and_keeps_only_unique_labels(self):
        self.disk.journal_skip.side_effect = [30000, 28976]
        self.disk.journal_next.return_value = True
        self.disk.journal_get.return_value = [
            {"attrname": "_TRANSPORT", "attrval": b"kernel"},
            {"attrname": "MESSAGE", "attrval": b"QtWebEngineProc[42]: segfault at private"}]
        events = []
        self.assertEqual(self.read(self.disk, events.append), {"browser fault"})
        self.disk.journal_skip.assert_called_with(28976)
        self.assertEqual(self.disk.journal_get.call_count, 1024)
        self.assertEqual(events, ["launch", "filesystems", "journal", "browser fault"])

    def test_stalled_reader_keeps_confirmed_labels_without_disclosing_raw_output(self):
        report = runpy.run_path(
            str(Path(__file__).with_name("test-installed-home")))["report_tv_failure"]
        proc = Mock()
        proc.wait.return_value = 0
        for error, expected in (
                (subprocess.TimeoutExpired("test", 180, output=b"launch\naudit\nbrowser denied chroot\njournal\n",
                                           stderr=b"private"), "browser denied chroot (journal timeout)"),
                (subprocess.CalledProcessError(1, "test", output=b"launch\n", stderr=b"private"),
                 "unavailable (launch error)"),
                (subprocess.TimeoutExpired("test", 180, output=b"private\n"), "unavailable")):
            with patch.dict(report.__globals__, run=Mock(side_effect=error), monitor=Mock()), \
                    patch.dict("os.environ", CHECK_TV_BOOT="1"), patch("builtins.print") as output:
                report(proc)
            self.assertIn(expected, str(output.call_args_list))
            self.assertNotIn("private", str(output.call_args_list))

    def test_only_matching_enforced_denials(self):
        self.disk.is_file.return_value = True
        self.disk.filesize.return_value = 9000000
        self.disk.pread.return_value = (
            b'type=AVC msg=audit(1): avc: denied { sys_chroot } comm="other" permissive=0\n'
            b'type=AVC msg=audit(2): avc: denied { sys_admin } comm="QtWebEngineProc" permissive=1\n'
            b'type=AVC msg=audit(3): avc: denied { sys_chroot } comm="QtWebEngineProc" private '
            b'scontext=system_u:system_r:xdm_t:s0 tclass=cap_userns permissive=0\n')
        self.assertEqual(self.read(self.disk), {"greeter denied namespace chroot"})
        self.assertLessEqual(self.disk.pread.call_args.args[1], 2**20)

    def test_reports_only_fixed_labels_after_shutdown(self):
        report = runpy.run_path(
            str(Path(__file__).with_name("test-installed-home")))["report_tv_failure"]
        for reply, expected in ((b"browser fault in libc\n", "browser fault in libc"),
                                (b"browser fault, private\n", "unavailable"),
                                (b"guest details\n", "unavailable")):
            proc = Mock()
            proc.wait.return_value = 0
            reader = Mock(return_value=Mock(stdout=reply))
            with patch.dict(report.__globals__, run=reader, monitor=Mock()), \
                    patch.dict("os.environ", CHECK_TV_BOOT="1"), patch("builtins.print") as output:
                report(proc)
            proc.wait.assert_called_once_with(timeout=90)
            self.assertTrue(reader.call_args.kwargs["capture_output"])
            self.assertIn(expected, str(output.call_args_list))
            self.assertNotIn("private", str(output.call_args_list))
            self.assertNotIn("guest details", str(output.call_args_list))
        with patch.dict(report.__globals__, run=Mock(), monitor=Mock()), \
                patch.dict("os.environ", CHECK_TV_BOOT="1"):
            proc.wait.return_value = 1
            report(proc)
            report.__globals__["run"].assert_not_called()

    def test_nonmatching_data_is_inconclusive(self):
        self.disk.journal_open.side_effect = RuntimeError("private")
        self.assertEqual(self.read(self.disk), set())
        self.disk.umount_all.assert_called_once()


class InstalledHome(unittest.TestCase):
    def exercise(self, failure=None, welcome=True, serial=None):
        here = Path(__file__).resolve().parent
        check = runpy.run_path(str(here / "test-installed-home"))["check"]
        stock = (here.parent / "poc/home.ks").read_bytes()
        calls = []
        with tempfile.TemporaryDirectory() as scratch, contextlib.chdir(scratch):
            Path("home.ks").write_bytes(stock if failure != "media" else b"unknown")

            @contextlib.contextmanager
            def vm(phase, args):
                calls.append((phase, args))
                proc = Mock()
                proc.poll.return_value = None
                proc.wait.return_value = 0
                yield proc, serial if phase == "interactive" else None

            def verify(phase, process, pattern, timeout):
                if phase == "profile-intro":
                    self.assertRegex("I’m Gyro.\nLet’s set up your Home.", pattern)
                    self.assertNotRegex("Unlock\nAdd profile", pattern)
                if phase == "profile-create":
                    self.assertRegex("New PIN · 6–12 digits\nRepeat PIN\nCreate profile", pattern)
                    self.assertNotRegex("Unlock\nAdd profile", pattern)
                if phase == "profile-unlock":
                    self.assertRegex("Unlock\nDelete 0 OK\nAdd profile", pattern)
                    self.assertNotRegex("New PIN\nRepeat PIN\nCreate profile", pattern)
                if phase == "first-desktop" and not welcome:
                    raise RuntimeError("first-desktop")
                if phase == "family":
                    self.assertNotRegex("Visit family\nPair TVs or call someone on your network.", pattern)
                    self.assertNotRegex("Call directly\nOpen TV calls\nConnect TVs", pattern)
                    self.assertRegex("Visit family\nCall directly\nConnect TVs", pattern)
                    self.assertRegex("Visit farnily\nTry a direct visit first.", pattern)
                if phase == "direct":
                    self.assertNotRegex("Visit family\nCall directly\nConnect TVs", pattern)
                    self.assertRegex("Call directly\nOpen TV calls", pattern)
                if phase == "tv-chooser":
                    self.assertNotRegex("Call directly\nOpen TV calls", pattern)
                    # The launcher also tells the user to host a visit.
                    self.assertNotRegex("Call directly\nOn the same network, host a visit and join with seven digits.", "(?i)" + pattern)
                    self.assertRegex("Call from TV\nDirect visit\nHost a visit", pattern)
                    self.assertRegex("Direct visit\nHost a visit\nJoin a visit", pattern)
                if phase == "tv-direct":
                    self.assertNotRegex("Call from TV\nDirect visit\nHost a visit", pattern)
                    self.assertRegex("Host directly\nEnter direct code", pattern)
                if phase == "tv-keypad":
                    self.assertNotRegex("Host directly\nEnter direct code", pattern)
                    self.assertRegex("Enter direct code\nOnly enter a code from someone you trust.", pattern)
                    # The installed 720p keypad wraps the warning. OCR can also misread zero.
                    self.assertRegex("Enter direct code\nOnly enter a code from someone you\n"
                                     "trust. It contains their network 7 8 9\nClear ie} Delete", pattern)
                    self.assertNotRegex("Enter direct code\nConnect\nReturn Home", pattern)
                if phase == "tv-invalid":
                    self.assertNotRegex("Enter direct code\nClear 0 Delete", pattern)
                    self.assertRegex("Enter direct code\nCheck the code. Start with 4 or 6.", pattern)
                if phase == "tv-closed":
                    self.assertNotRegex("TV call\nUse the call window to manage your visit.", pattern)
                    self.assertRegex("Call directly\nOpen TV calls", pattern)
                if phase == "family-consent":
                    self.assertNotRegex("Visit family\nCall directly\nConnect TVs", pattern)
                    self.assertRegex("Connect TVs\nEnable and continue", pattern)
                if serial and phase in ("installer", "selection", "partition", "install"):
                    raise AssertionError("ARM installer menu is on the serial console")
                if phase == failure:
                    raise RuntimeError(phase)

            keys = Mock()
            # Only an actual QEMU boot should print installed milestones to CI.
            with patch.dict(check.__globals__, dict(
                print=Mock(),
                cpu="aarch64" if serial else "x86_64", kvm=False, vm=vm, run=Mock(return_value=Mock(stdout=b"")),
                wait_for_screen=verify, screen=Mock(), monitor=Mock(),
                time=Mock(monotonic=time.monotonic), iso="test.iso", stock=stock, press=keys
            )):
                with patch.dict("os.environ", CHECK_TV_PAIR="0"):
                    check()
            self.assertEqual([phase for phase, _ in calls], ["interactive", "first", "second"])
            self.assertIn("file=test.iso,if=none,id=media,format=raw,readonly=on", calls[0][1])
            self.assertEqual(calls[1][1], [])
            self.assertEqual(calls[2][1], [])
            self.assertEqual(sum(call.args == ("f12",) for call in keys.call_args_list), 2)

            # Only directional keys, OK and Back before the system checks.
            # In particular, never accept pairing in a boot test.
            disk_keys = [key for event in keys.call_args_list for key in event.args]
            name = ["ret", "ret"] + ["right"]*5 + ["down"]*4 + ["ret"]
            pin = ["ret", "ret", "right", "ret", "right", "ret", "down", "ret",
                   "down", "ret", "left", "ret", "right", "down", "ret"]
            start = disk_keys.index("right") - 3
            helper_keys = [] if serial else ["ret", "ret", "right", "ret", "right", "ret", "esc"]
            self.assertEqual(disk_keys[start:], [
                "ret", *name, *pin, *pin, "down", "ret", "down", "down", "down", "ret", "down", "ret", *helper_keys,
                "esc", "down", "down", "ret", "esc", "esc",
                "f12", "esc", *pin, "f12", "esc",
            ])

    def test_arm_serial_install_still_requires_both_graphical_boot_checks(self):
        prompts = [
            (b"UEFI\nprivate fixture\n3) [!] Installation \x1b[1mDestination", b"3\r"),
            (b"1 disk selected; 64 GiB capacity; 64 GiB free", b"c\r"),
            (b"3) [ ] Use Free Space", b"3\rc\r"),
            (b"1) [ ] Standard Partition", b"1\rc\r"),
            (b"Automatic partitioning selected", b"b\r"),
            (b"Installation complete\nPress ENTER to quit:", b"\r"),
        ]
        for failure in (None, "first", "second"):
            with self.subTest(failure=failure), contextlib.ExitStack() as stack:
                reader, writer = [stack.enter_context(s) for s in socket.socketpair()]
                writer.settimeout(3)
                received = []

                def guest():
                    with writer:
                        for text, expected in prompts:
                            writer.sendall(text)
                            data = bytearray()
                            while len(data) < len(expected):
                                chunk = writer.recv(len(expected) - len(data))
                                if not chunk:
                                    return
                                data.extend(chunk)
                            received.append(bytes(data))

                thread = Thread(target=guest)
                thread.start()
                with patch("builtins.print") as output:
                    try:
                        if failure:
                            with self.assertRaisesRegex(RuntimeError, failure):
                                self.exercise(failure, serial=reader)
                        else:
                            self.exercise(welcome=True, serial=reader)
                    finally:
                        reader.close()
                        thread.join(4)
                self.assertFalse(thread.is_alive())
                self.assertNotIn("private fixture", str(output.call_args_list))
                self.assertEqual(received, [keys for _, keys in prompts])

    def test_installer_shutdown_drains_private_uart_with_one_deadline(self):
        wait = runpy.run_path(str(Path(__file__).with_name("test-installed-home")))["wait_for_shutdown"]
        for cpu, kvm, budget in (("aarch64", False, 900), ("aarch64", True, 180), ("x86_64", False, 180)):
            with self.subTest(cpu=cpu, kvm=kvm):
                proc = Mock()
                proc.poll.return_value = None
                proc.wait.return_value = 0
                port = Mock()
                port.recv.side_effect = [TimeoutError(), b"private console output", b""]
                clock = Mock()
                clock.monotonic.side_effect = [0, 1, 2, 3, 4]
                with patch.dict(wait.__globals__, dict(cpu=cpu, kvm=kvm, time=clock)), patch("builtins.print") as out:
                    wait(proc, "Installer", port)
                self.assertEqual(port.recv.call_count, 3)
                proc.wait.assert_called_once_with(timeout=budget - 4)
                self.assertNotIn("private", str(out.call_args_list))

    def test_shutdown_requires_a_clean_exit(self):
        wait = runpy.run_path(str(Path(__file__).with_name("test-installed-home")))["wait_for_shutdown"]
        with patch.dict(wait.__globals__, dict(cpu="aarch64", kvm=False)):
            proc = Mock()
            proc.wait.return_value = 1
            with self.assertRaisesRegex(RuntimeError, "did not exit cleanly"):
                wait(proc, "First boot")
            proc.wait.side_effect = subprocess.TimeoutExpired("qemu", 900)
            with self.assertRaisesRegex(RuntimeError, "did not power down in time"):
                wait(proc, "Installer")

    def test_arm_emulation_only_extends_boot_and_install_time(self):
        install = runpy.run_path(str(Path(__file__).with_name("test-installed-home")))["serial_install"]
        for emulated, boot, copy in ((False, 900, 1800), (True, 1500, 3600)):
            with self.subTest(emulated=emulated):
                guest = Mock()
                guest.recv.side_effect = [
                    b"Installation Destination", b"1 disk selected; 64 GiB free",
                    b"Use Free Space", b"Standard Partition", b"Automatic partitioning",
                    TimeoutError(),
                ]
                clock = Mock()
                clock.monotonic.return_value = 0
                with patch.dict(install.__globals__, {"time": clock}), \
                        self.assertRaisesRegex(RuntimeError, "ready to reboot"):
                    install(guest, emulated=emulated)
                self.assertEqual([c.args[0] for c in guest.settimeout.call_args_list],
                                 [boot, 180, 180, 180, 180, copy])
                self.assertEqual(guest.sendall.call_args.args, (b"b\r",))

    def test_arm_installer_stops_at_unexpected_disk(self):
        install = runpy.run_path(str(Path(__file__).with_name("test-installed-home")))["serial_install"]
        guest = Mock()
        guest.recv.side_effect = [b"Installation Dest", b"ination", b"2 disks selected; 64 GiB free", b""]
        with patch.dict(install.__globals__, {"time": Mock(monotonic=time.monotonic)}), \
                self.assertRaisesRegex(RuntimeError, "blank disk"):
            install(guest)
        guest.sendall.assert_called_once_with(b"3\r")

    def test_serial_device_is_private_to_arm_installer(self):
        start = runpy.run_path(str(Path(__file__).with_name("test-installed-home")))["vm"]
        with tempfile.TemporaryDirectory() as scratch, contextlib.chdir(scratch):
            for cpu, phase in (("aarch64", "interactive"), ("aarch64", "first"), ("x86_64", "interactive")):
                with self.subTest(cpu=cpu, phase=phase), socket.socket(socket.AF_UNIX) as guest:
                    interactive = cpu == "aarch64" and phase == "interactive"

                    def launch(args, *, pass_fds, stderr=None):
                        self.assertIsNone(stderr)
                        self.assertEqual(pass_fds, ())
                        device = args[args.index("-serial") + 1]
                        if interactive:
                            self.assertEqual(device, "unix:installer.sock")
                            guest.connect(device.removeprefix("unix:"))
                            guest.sendall(b"test")
                        else:
                            self.assertEqual(device, "file:" + str(Path(scratch, phase + ".log")))
                        return Mock()

                    with patch.dict(start.__wrapped__.__globals__, {"cpu": cpu, "base": [], "evidence": Path(scratch)}), \
                            patch("subprocess.Popen", side_effect=launch), start(phase, []) as (_, stream):
                        if interactive:
                            self.assertEqual(stream.recv(4), b"test")
                        else:
                            self.assertIsNone(stream)

    def test_panel_retry_uses_the_same_frame_and_never_combines_screens(self):
        wait = runpy.run_path(str(Path(__file__).with_name("test-installed-home")))["wait_for_screen"]
        for phase, plain, contrast, retry, passed in (
                ("family", "Understory", "Try a direct visit first.", True, True),
                ("family", "Try a direct visit first.", "unused", False, True),
                ("family", "Try a direct", "visit first.", True, False),
                ("tv-chooser", "Call directly", "Calls stopped while building the call screen.", True, False),
                ("selection", "Understory", "Try a direct visit first.", False, False)):
            with self.subTest(phase=phase, plain=plain):
                clock, frame, fallback = Mock(), Mock(), Mock(return_value=contrast)
                clock.monotonic.side_effect = [0, 1, 10]
                proc = Mock()
                proc.poll.return_value = None
                with patch.dict(wait.__globals__, dict(time=clock, screen=frame,
                        screen_text=Mock(return_value=plain), panel_text=fallback)), patch("builtins.print"):
                    pattern = "Call from TV|Join a visit" if phase == "tv-chooser" else "Try a direct visit"
                    if passed:
                        wait(phase, proc, pattern, 5)
                    else:
                        with self.assertRaisesRegex(RuntimeError, "Could not verify " + phase):
                            wait(phase, proc, pattern, 5)
                frame.assert_called_once_with(phase)
                if retry:
                    fallback.assert_called_once_with(phase)
                else:
                    fallback.assert_not_called()

    def test_call_startup_failure_stops_immediately_without_transcribing_the_screen(self):
        wait = runpy.run_path(str(Path(__file__).with_name("test-installed-home")))["wait_for_screen"]
        for text, expected in (("Home couldn’t start the protected call window.", "protected window startup"),
                               ("Calls stopped while building the call screen.", "call screen construction")):
            with self.subTest(expected=expected):
                clock, proc = Mock(), Mock()
                clock.monotonic.side_effect = [0, 1, 100]
                proc.poll.return_value = None
                with patch.dict(wait.__globals__, dict(time=clock, screen=Mock(), screen_text=Mock(return_value=""),
                        panel_text=Mock(return_value="Call directly\nOpen TV calls\nprivate fixture\n" + text))), \
                        patch("builtins.print") as output:
                    with self.assertRaisesRegex(RuntimeError, "Could not verify tv-chooser: " + expected):
                        wait("tv-chooser", proc, "Call from TV|Join a visit", 90)
                self.assertEqual(clock.monotonic.call_count, 2)
                self.assertNotIn("private", str(output.call_args_list))

    def test_inactive_display_reports_only_serial_milestones(self):
        wait = runpy.run_path(str(Path(__file__).with_name("test-installed-home")))["wait_for_screen"]
        with tempfile.TemporaryDirectory() as scratch:
            Path(scratch, "interactive.log").write_bytes(b"UEFI boot\\nprivate fixture\\nEFI stub")
            proc = Mock()
            proc.poll.return_value = None
            clock = Mock()
            clock.monotonic.side_effect = [0, 1, 10]
            with patch.dict(wait.__globals__, dict(
                    evidence=Path(scratch), time=clock, screen=Mock(),
                    screen_text=Mock(return_value="Display output is not active."))), \
                    patch("builtins.print") as output:
                with self.assertRaisesRegex(RuntimeError, "Could not verify installer"):
                    wait("installer", proc, "Installation Destination", 5)
                self.assertEqual(output.call_args.args[1], ["UEFI", "EFI stub"])
                self.assertNotIn("private fixture", str(output.call_args_list))

    def test_arm_software_emulation_only(self):
        cpu = runpy.run_path(str(Path(__file__).with_name("test-installed-home")))["virtual_cpu"]
        for arch in ("x86_64", "aarch64"):
            self.assertEqual(cpu(arch, True), "host")
        self.assertEqual(cpu("x86_64", False), "max")
        self.assertEqual(cpu("aarch64", False), "cortex-a72")

    def test_first_run_requires_the_guide_and_family_consent_before_system_menu(self):
        with self.assertRaisesRegex(RuntimeError, "first-desktop"):
            self.exercise(welcome=False)
        for screen in ("profile-intro", "profile-create", "profile-unlock", "shortcuts", "family", "direct", "tv-chooser", "tv-direct", "tv-keypad",
                       "tv-invalid", "tv-closed", "family-consent"):
            with self.subTest(screen=screen), self.assertRaisesRegex(RuntimeError, screen):
                self.exercise(screen)

    def test_interactive_install_then_two_disk_boots(self):
        self.exercise()

    def test_reject_wrong_media_or_missing_screen(self):
        for phase in ("media", "selection", "partition", "install", "first", "second"):
            with self.subTest(phase=phase), self.assertRaises(RuntimeError):
                self.exercise(phase)


if __name__ == "__main__":
    unittest.main()
