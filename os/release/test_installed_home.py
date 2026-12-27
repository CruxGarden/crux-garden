"""Check isolation and both UI assertions without accessing a physical disk."""
import contextlib
from pathlib import Path
import runpy
import socket
import tempfile
from threading import Thread
import time
import unittest
from unittest.mock import Mock, patch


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
                cpu="aarch64" if serial else "x86_64", vm=vm, run=Mock(), wait_for_screen=verify, screen=Mock(), monitor=Mock(),
                time=Mock(monotonic=time.monotonic), iso="test.iso", stock=stock, press=keys
            )):
                check()
            self.assertEqual([phase for phase, _ in calls], ["interactive", "first", "second"])
            self.assertIn("file=test.iso,if=none,id=media,format=raw,readonly=on", calls[0][1])
            self.assertEqual(calls[1][1], [])
            self.assertEqual(calls[2][1], [])
            self.assertEqual(sum(call.args == ("f12",) for call in keys.call_args_list), 2)

            # Only directional keys, OK and Back before the system checks.
            # In particular, never accept pairing in a boot test.
            disk_keys = [key for event in keys.call_args_list for key in event.args]
            start = disk_keys.index("down")
            helper_keys = [] if serial else ["down", "ret", "ret", "right", "ret", "right", "ret", "esc"]
            self.assertEqual(disk_keys[start:], [
                "down", "down", "down", "ret", "down", "ret", *helper_keys,
                "esc", "down", "down", "ret", "esc", "esc",
                "f12", "esc", "f12", "esc",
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

                    def launch(args):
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
        for screen in ("family", "direct", "tv-chooser", "tv-direct", "tv-keypad",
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
