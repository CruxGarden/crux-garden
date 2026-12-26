"""No real accounts, system directories, Flatpak repositories or listening sockets."""

from contextlib import ExitStack, contextmanager, redirect_stdout
import fcntl
from importlib.machinery import SourceFileLoader
from importlib.util import module_from_spec, spec_from_loader
import io
import os
from pathlib import Path
import pty
import select
import signal
import struct
import subprocess
import sys
import tempfile
import termios
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

loader = SourceFileLoader('approval', str(Path(__file__).with_name('approve-client')))
approval = module_from_spec(spec_from_loader(loader.name, loader))
loader.exec_module(approval)
APP = 'org.jellyfin.JellyfinDesktop'
REF = f'app/{APP}/x86_64/stable'
RUNTIME = 'runtime/org.example.Platform/x86_64/26.0'
URL = 'https://dl.flathub.org/repo/'
UID = 999
TOKEN = b'a' * 32
INSTALL = b'INSTALL jellyfin ' + TOKEN + b'\n'


class Peer:
    def __init__(self, line, uid=UID):
        self.uid = uid
        self.data = line
        self.reply = b''
        self.closed = False

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.close()

    def close(self):
        self.closed = True

    def getsockopt(self, level, option, size):
        return struct.pack('3i', 567, self.uid, UID)

    def recv(self, size):
        # Include fragmentation even for valid requests.
        n = min(size, 7)
        data, self.data = self.data[:n], self.data[n:]
        return data

    def sendall(self, data):
        self.reply += data

    def settimeout(self, seconds):
        assert 0 < seconds <= 2
        self.timeout = seconds


class OfferTests(unittest.TestCase):
    def setUp(self):
        # The host test runner may be macOS. Only Fedora runs the helper.
        if not hasattr(approval.time, 'CLOCK_BOOTTIME'):
            clock = patch.object(approval.time, 'CLOCK_BOOTTIME', approval.time.CLOCK_MONOTONIC, create=True)
            clock.start()
            self.addCleanup(clock.stop)

    def send(self, *peers, recheck=lambda: None):
        listener = Mock()
        listener.accept.side_effect = [(p, None) for p in peers] + [TimeoutError()]
        with patch.object(approval.socket, 'SO_PEERCRED', 17, create=True), \
                patch.object(approval.secrets, 'token_hex', return_value=TOKEN.decode()):
            deadline = approval.boottime() + approval.LIFETIME
            return approval.serve(listener, UID, 'jellyfin', recheck, deadline, os.terminal_size((1, 1)))

    def test_confirm_once_and_hold_only_the_accepted_stream(self):
        status, first, replay = Peer(b'STATUS\n'), Peer(INSTALL), Peer(INSTALL)
        verify = Mock()
        with patch.object(approval, 'boottime', return_value=10):
            self.assertIs(self.send(status, first, replay, recheck=verify), first)
        self.assertEqual(status.reply, b'OFFER jellyfin ' + TOKEN + b' 190000\n')
        self.assertEqual(first.reply, b'')
        self.assertTrue(status.closed)
        self.assertFalse(first.closed)
        first.close()
        self.assertFalse(replay.reply)
        verify.assert_called_once_with()

    def test_late_status_cannot_restart_approval_clock(self):
        first, late, install = Peer(b'STATUS\n'), Peer(b'STATUS\n'), Peer(INSTALL)
        with patch.object(approval, 'boottime', side_effect=lambda: 189.2 if first.closed else 10.125):
            self.assertIs(self.send(first, late, install), install)
        self.assertEqual(first.reply, b'OFFER jellyfin ' + TOKEN + b' 190125\n')
        self.assertEqual(late.reply, first.reply)

    def test_leaving_guide_mid_status_does_not_consume_or_renew_approval(self):
        # Back closes the socket without waiting for the status reply.
        gone, resumed, confirmed = Peer(b'STATUS\n'), Peer(b'STATUS\n'), Peer(INSTALL)
        gone.sendall = Mock(side_effect=BrokenPipeError())
        verify = Mock()
        with patch.object(approval, 'boottime', side_effect=lambda: 180 if gone.closed else 10):
            self.assertIs(self.send(gone, resumed, confirmed, recheck=verify), confirmed)
        self.assertTrue(gone.closed and resumed.closed)
        self.assertEqual(resumed.reply, b'OFFER jellyfin ' + TOKEN + b' 190000\n')
        verify.assert_called_once_with()

    def test_wrong_peer_token_client_or_frame_never_confirms(self):
        peers = [Peer(b'STATUS\n', UID + 1), Peer(INSTALL, 0), Peer(b'STATUS\nINSTALL\n'),
                 Peer(INSTALL.replace(b'jellyfin', b'heroic')), Peer(INSTALL[:-1]),
                 Peer(INSTALL.replace(TOKEN, b'b' * 32)), Peer(INSTALL + b'\x00'),
                 Peer(INSTALL + INSTALL), Peer(b'x' * 1024)]
        verify = Mock()
        # End the offer after the final rejection.
        with patch.object(approval, 'boottime', side_effect=lambda: 191 if peers[-1].closed else 10):
            self.assertFalse(self.send(*peers, recheck=verify))
        self.assertTrue(all(p.reply == b'DENIED\n' and p.closed for p in peers))
        verify.assert_not_called()

    def test_change_and_expiration_after_selection_deny_install(self):
        for error in (approval.Refused(), FileNotFoundError()):
            peer = Peer(INSTALL)
            self.assertFalse(self.send(peer, recheck=Mock(side_effect=error)))
            self.assertEqual(peer.reply, b'DENIED\n')
        with patch.object(approval, 'boottime', return_value=10) as clock:
            peer = Peer(INSTALL)
            self.assertFalse(self.send(peer, recheck=lambda: setattr(clock, 'return_value', 190)))
            self.assertEqual(peer.reply, b'DENIED\n')

    def test_suspend_expires_the_review_even_if_monotonic_time_stops(self):
        # The TV sleeps after selection but before the source recheck ends.
        clock = Mock(return_value=10)
        with patch.object(approval, 'time', SimpleNamespace(
                CLOCK_BOOTTIME=7, clock_gettime=clock, monotonic=lambda: 10)):
            peer = Peer(INSTALL)
            self.assertFalse(self.send(peer, recheck=lambda: setattr(clock, 'return_value', 191)))
            self.assertEqual(peer.reply, b'DENIED\n')
            clock.assert_called_with(7)

    def test_idle_offer_releases_lock_promptly_after_waking(self):
        listener = Mock()
        with patch.object(approval, 'boottime', side_effect=[10, 191]):
            listener.accept.side_effect = TimeoutError()
            self.assertFalse(approval.serve(listener, UID, 'heroic', Mock(), 190, os.terminal_size((1, 1))))
        listener.settimeout.assert_called_once_with(2)

    @contextmanager
    def owner_listener(self):
        tv = SimpleNamespace(pw_uid=UID, pw_gid=UID)
        master, slave = pty.openpty()
        self.addCleanup(os.close, master)
        with os.fdopen(slave) as console, patch.object(approval.sys, 'stdin', console), \
                patch.object(approval.pwd, 'getpwnam', return_value=tv), \
                patch.object(approval, 'DIRECTORY') as directory, \
                patch.object(approval.os, 'open', return_value=42), \
                patch.object(approval.os, 'fstat', return_value=SimpleNamespace(st_uid=0, st_mode=0o750)), \
                patch.object(approval.os, 'close') as close, patch.object(approval.os, 'fchown'), \
                patch.object(approval.os, 'fchmod'), patch.object(approval.os, 'chown'), \
                patch.object(approval.os, 'chmod'), patch.object(approval.os.path, 'lexists', return_value=False), \
                patch.object(approval.fcntl, 'flock') as lock, patch.object(approval.socket, 'socket') as socket, \
                patch.object(approval.socket, 'SO_PEERCRED', 17, create=True), \
                patch.object(approval.secrets, 'token_hex', return_value=TOKEN.decode()), \
                redirect_stdout(io.StringIO()) as screen:
            yield SimpleNamespace(master=master, slave=slave, listener=socket.return_value.__enter__.return_value,
                                  close=close, socket=socket.return_value, path=directory / 'offer', lock=lock, screen=screen)

    def test_owner_handoff_keeps_instructions_visible_and_discards_queued_input(self):
        for interrupt in (False, True):
            with self.subTest(interrupt=interrupt), self.owner_listener() as owner:
                original = termios.tcgetattr(owner.slave)
                original[3] |= termios.ECHONL
                termios.tcsetattr(owner.slave, termios.TCSANOW, original)

                def accept():
                    # A held Return can scroll the whole handoff away. A pasted
                    # line must not reach a shell after the helper exits either.
                    os.write(owner.master, b'\r' * 12 + b'exit\r')
                    self.assertTrue(select.select([owner.slave], [], [], 1)[0])
                    self.assertFalse(select.select([owner.master], [], [], 0)[0])
                    self.assertTrue(termios.tcgetattr(owner.slave)[3] & termios.ISIG)
                    if interrupt:
                        raise KeyboardInterrupt()
                    return Peer(INSTALL), None

                owner.listener.accept.side_effect = accept
                if interrupt:
                    with self.assertRaises(KeyboardInterrupt), ExitStack() as lifetime:
                        approval.offer('jellyfin', Mock(), lifetime)
                else:
                    with ExitStack() as lifetime:
                        self.assertIsNotNone(approval.offer('jellyfin', Mock(), lifetime))
                        # The accepted transaction is still running.
                        self.assertFalse(termios.tcgetattr(owner.slave)[3] & (termios.ECHO | termios.ECHONL))
                self.assertEqual(termios.tcgetattr(owner.slave), original)
                self.assertFalse(select.select([owner.slave], [], [], 0)[0])

    def test_listener_setup_uses_only_time_left_after_consent(self):
        status, install = Peer(b'STATUS\n'), Peer(INSTALL)
        with self.owner_listener() as owner, patch.object(approval, 'boottime', return_value=10.125) as clock:
            owner.listener.listen.side_effect = lambda _: setattr(clock, 'return_value', 180)
            owner.listener.accept.side_effect = [(status, None), (install, None)]
            with ExitStack() as lifetime:
                self.assertIs(approval.offer('jellyfin', Mock(), lifetime), install)
                self.assertEqual(status.reply, b'OFFER jellyfin ' + TOKEN + b' 190125\n')

    def test_sleep_before_first_status_cannot_revive_expired_consent(self):
        for stage in ('socket', 'console'):
            recheck = Mock()
            with self.subTest(stage=stage), self.owner_listener() as owner, \
                    patch.object(approval, 'boottime', return_value=10) as clock, \
                    patch.object(owner.screen, 'flush') as flush:
                delay = owner.listener.listen if stage == 'socket' else flush
                delay.side_effect = lambda *_: setattr(clock, 'return_value', 191)
                owner.listener.accept.side_effect = [(Peer(b'STATUS\n'), None), (Peer(INSTALL), None)]
                with ExitStack() as lifetime:
                    self.assertIsNone(approval.offer('jellyfin', recheck, lifetime))
                owner.listener.accept.assert_not_called()
                recheck.assert_not_called()
                owner.path.unlink.assert_called_once_with()
                owner.close.assert_called_once_with(42)

    def test_short_console_keeps_the_app_and_return_keys_visible_until_confirmation(self):
        for key, (number, label) in approval.MENU.items():
            for columns, height in ((25, 13), (29, 12), (40, 10)):
                size = os.terminal_size((columns, height))
                with self.subTest(key=key, size=size), self.owner_listener() as owner, \
                        patch.object(approval.shutil, 'get_terminal_size', return_value=size), \
                        patch('builtins.input', side_effect=lambda prompt:
                              'INSTALL ' + number if 'INSTALL' in prompt else ''), ExitStack() as lifetime:
                    self.assertTrue(approval.review(key, ['permission'], numbered=True))
                    owner.screen.seek(0)
                    owner.screen.truncate()
                    install = Peer(INSTALL.replace(b'jellyfin', key.encode()))
                    owner.listener.accept.side_effect = [(install, None)]
                    self.assertIs(approval.offer(key, Mock(), lifetime), install)
                    text = owner.screen.getvalue()
                    # The cursor occupies one more row while the listener waits.
                    rows = sum(1 + len(line) // columns for line in text.splitlines())
                    self.assertLessEqual(rows + 1, height)
                    for instruction in (label, 'Ctrl+Alt+F1', 'Check approval', 'Install', 'Ctrl+C',
                                        'Ctrl+Alt+F2', 'exit'):
                        self.assertIn(instruction, text)

    def test_shrinking_during_handoff_withdraws_before_any_tv_request(self):
        for sizes in ([(40, 5)], [(40, 10), (40, 5)], [(40, 10), (24, 10)]):
            with self.subTest(sizes=sizes), self.owner_listener() as owner, \
                    patch.object(approval.shutil, 'get_terminal_size',
                                 side_effect=[os.terminal_size(size) for size in sizes]):
                owner.listener.accept.side_effect = [(Peer(INSTALL), None)]
                with self.assertRaisesRegex(approval.Refused, 'console'), ExitStack() as lifetime:
                    approval.offer('jellyfin', Mock(), lifetime)
                owner.listener.accept.assert_not_called()
                owner.path.unlink.assert_called_once_with()
                owner.close.assert_called_once_with(42)

    def test_hidden_handoff_withdraws_a_live_offer_even_during_confirmation(self):
        for stage in ('idle', 'status', 'install', 'recheck'):
            with self.subTest(stage=stage), self.owner_listener() as owner, \
                    patch.object(approval.shutil, 'get_terminal_size',
                                 return_value=os.terminal_size((40, 10))) as size:
                status = Peer(b'STATUS\n')
                next_peer = Peer(b'STATUS\n' if stage == 'status' else INSTALL)
                pending = iter([status, next_peer, Peer(INSTALL)])

                def accept():
                    peer = next(pending)
                    if peer is next_peer and stage != 'recheck':
                        size.return_value = os.terminal_size((40, 5))
                        if stage == 'idle':
                            raise TimeoutError()
                    return peer, None

                def recheck():
                    if stage == 'recheck':
                        size.return_value = os.terminal_size((24, 10))

                owner.listener.accept.side_effect = accept
                with self.assertRaisesRegex(approval.Refused, 'console'), ExitStack() as lifetime:
                    approval.offer('jellyfin', recheck, lifetime)
                self.assertTrue(status.reply.startswith(b'OFFER jellyfin '))
                self.assertEqual(owner.listener.accept.call_count, 2)
                if stage != 'idle':
                    self.assertEqual(next_peer.reply, b'DENIED\n')
                    self.assertTrue(next_peer.closed)
                owner.path.unlink.assert_called_once_with()
                owner.close.assert_called_once_with(42)

    def test_visible_handoff_keeps_the_same_offer_after_resize(self):
        status, resized, install = Peer(b'STATUS\n'), Peer(b'STATUS\n'), Peer(INSTALL)
        with self.owner_listener() as owner, patch.object(approval.shutil, 'get_terminal_size',
                side_effect=lambda: os.terminal_size((70, 10) if status.closed else (80, 24))), \
                patch.object(approval, 'boottime', side_effect=lambda: 90 if status.closed else 10):
            owner.listener.accept.side_effect = [(status, None), (resized, None), (install, None)]
            with ExitStack() as lifetime:
                self.assertIs(approval.offer('jellyfin', Mock(), lifetime), install)
                self.assertEqual(status.reply, b'OFFER jellyfin ' + TOKEN + b' 190000\n')
                self.assertEqual(resized.reply, status.reply)

    def test_listener_removed_while_stream_and_lock_stay_until_result(self):
        peer = Peer(INSTALL)
        with self.owner_listener() as owner:
            owner.listener.accept.side_effect = [(peer, None)]
            with ExitStack() as lifetime:
                self.assertIs(approval.offer('jellyfin', Mock(), lifetime), peer)
                for text in ('Jellyfin Desktop', 'Ctrl+Alt+F1', 'Check approval', 'Install', 'Ctrl+Alt+F2'):
                    self.assertIn(text, owner.screen.getvalue())
                owner.socket.__exit__.assert_called_once()
                owner.path.unlink.assert_called_once_with()
                owner.lock.assert_called_once_with(42, approval.fcntl.LOCK_EX | approval.fcntl.LOCK_NB)
                owner.close.assert_not_called()
                self.assertFalse(peer.closed)
            self.assertTrue(peer.closed)
            owner.close.assert_called_once_with(42)

    def test_another_owner_cannot_replace_live_offer(self):
        with patch.object(approval.pwd, 'getpwnam', return_value=SimpleNamespace(pw_uid=UID, pw_gid=UID)), \
                patch.object(approval, 'DIRECTORY') as directory, patch.object(approval.os, 'open', return_value=42), \
                patch.object(approval.os, 'fstat', return_value=SimpleNamespace(st_uid=0, st_mode=0o750)), \
                patch.object(approval.os, 'close'), patch.object(approval.os, 'fchown') as chown, \
                patch.object(approval.fcntl, 'flock', side_effect=BlockingIOError()) as lock:
            with self.assertRaises(BlockingIOError):
                with ExitStack() as lifetime:
                    approval.offer('heroic', Mock(), lifetime)
            lock.assert_called_once_with(42, approval.fcntl.LOCK_EX | approval.fcntl.LOCK_NB)
            chown.assert_not_called()
            directory.__truediv__.assert_not_called()


def operation(ref):
    op = Mock()
    op.get_remote.return_value = 'flathub'
    op.get_operation_type.return_value = 'install'
    op.get_requires_authentication.return_value = False
    op.get_bundle_path.return_value = None
    op.get_is_skipped.return_value = False
    op.get_subpaths.return_value = None
    op.get_related_to_ops.return_value = []
    op.get_ref.return_value = ref
    op.get_commit.return_value = 'a' * 64
    op.get_download_size.return_value = 20
    op.get_installed_size.return_value = 40
    meta = op.get_metadata.return_value
    meta.get_string.return_value = APP
    meta.to_data.return_value = ('[Context]\nsockets=wayland;', 26)
    return op


class TransactionTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.system = Path(temp.name)
        repo = self.system / 'repo'
        repo.mkdir()
        (repo / 'config').write_text('synthetic')
        (repo / 'flathub.trustedkeys.gpg').write_bytes(b'synthetic')
        self.remote = Mock()
        self.remote.get_name.return_value = 'flathub'
        self.remote.get_url.return_value = URL
        self.remote.get_gpg_verify.return_value = True
        self.remote.get_disabled.return_value = False
        self.local = Mock()
        self.local.get_is_user.return_value = False
        self.local.get_path.return_value.get_path.return_value = str(self.system)
        self.local.get_remote_by_name.return_value = self.remote
        self.local.list_installed_refs_by_kind.return_value = []
        self.glib = Mock()
        self.config = self.glib.KeyFile.new.return_value
        self.config.get_boolean.return_value = True
        self.config.get_string.return_value = URL
        self.config.get_keys.return_value = (['url', 'gpg-verify-summary'], 2)
        self.flatpak = Mock()
        self.flatpak.Installation.new_system.return_value = self.local
        self.flatpak.TransactionOperationType.INSTALL = 'install'
        self.flatpak.get_default_arch.return_value = 'x86_64'
        self.transaction = self.flatpak.Transaction.new_for_installation.return_value
        self.app = operation(REF)
        self.runtime = operation(RUNTIME)
        self.runtime.get_related_to_ops.return_value = [self.app]
        self.transaction.get_operations.return_value = [self.runtime, self.app]
        self.callbacks = {}
        self.transaction.connect.side_effect = self.callbacks.__setitem__
        self.transaction.run.side_effect = lambda _: (
            self.callbacks['ready-pre-auth'](self.transaction)
            and self.callbacks['ready'](self.transaction))
        self.review = Mock(return_value=True)
        self.peer = Peer(INSTALL)

        def confirm(key, recheck, lifetime):
            recheck()
            return lifetime.enter_context(self.peer)

        self.offer = Mock(side_effect=confirm)
        repository = SimpleNamespace(Flatpak=self.flatpak, GLib=self.glib)
        for item in (patch.dict('sys.modules', {'gi': Mock(), 'gi.repository': repository}),
                     patch.object(approval, 'SYSTEM', self.system), patch.object(approval, 'trusted'),
                     patch.object(approval, 'review', self.review), patch.object(approval, 'offer', self.offer)):
            item.start()
            self.addCleanup(item.stop)

    def test_one_held_system_transaction_for_specific_stable_app(self):
        self.assertTrue(approval.install('jellyfin'))
        self.assertEqual(self.peer.reply, b'INSTALLED\n')
        self.assertTrue(self.peer.closed)
        self.flatpak.Transaction.new_for_installation.assert_called_once_with(self.local, None)
        self.transaction.add_install.assert_called_once_with('flathub', REF, None)
        self.transaction.run.assert_called_once_with(None)
        self.assertFalse(self.callbacks['add-new-remote']())
        self.assertEqual(self.callbacks['choose-remote-for-ref'](None, '', '', ['other']), -1)
        self.assertEqual(self.callbacks['choose-remote-for-ref'](None, '', '', ['other', 'flathub']), 1)
        self.assertFalse(self.callbacks['ready'](self.transaction))
        self.offer.assert_called_once()
        key, lines = self.review.call_args.args
        self.assertEqual(key, 'jellyfin')
        for value in (REF, RUNTIME, 'a' * 64, 'sockets=wayland;'):
            self.assertIn(value, lines)

    def test_owner_sees_combined_estimate_and_low_space_before_consent(self):
        self.runtime.get_download_size.return_value = 500_000_000
        self.app.get_download_size.return_value = 250_000_000
        self.runtime.get_installed_size.return_value = 1_500_000_000
        self.app.get_installed_size.return_value = 500_000_000
        self.review.return_value = False
        with patch('shutil.disk_usage', return_value=SimpleNamespace(free=1_000_000_000)) as usage:
            with self.assertRaisesRegex(approval.Refused, 'cancelled'):
                approval.install('jellyfin')
        usage.assert_called_once_with(self.system)
        _, lines = self.review.call_args.args
        self.assertIn('Estimated download 750.0 MB, installed 2.0 GB', lines)
        self.assertIn('Available space 1.0 GB', lines)
        self.assertTrue(any('low on space' in line for line in lines))
        self.assertIn('Download 500000000 bytes, installed 1500000000 bytes', lines)
        self.offer.assert_not_called()

    def test_missing_estimate_or_free_space_never_implies_it_fits(self):
        self.runtime.get_download_size.return_value = 0
        with patch('shutil.disk_usage', side_effect=OSError('private path')):
            self.assertTrue(approval.install('jellyfin'))
        _, lines = self.review.call_args.args
        self.assertIn('Estimated download unknown, installed 80 bytes', lines)
        self.assertIn('Available space unknown', lines)
        self.assertNotIn('private path', str(lines))

    def test_no_early_reply_and_actual_transaction_failure(self):
        for failure in (False, RuntimeError('private error')):
            self.peer = Peer(INSTALL)

            def fail_after_confirmation(_):
                self.assertTrue(self.callbacks['ready'](self.transaction))
                self.assertEqual(self.peer.reply, b'')
                self.assertFalse(self.peer.closed)
                if failure:
                    raise failure
                return False

            self.transaction.run.side_effect = fail_after_confirmation
            with self.assertRaises(approval.Refused):
                approval.install('jellyfin')
            self.assertEqual(self.peer.reply, b'FAILED\n')
            self.assertTrue(self.peer.closed)
            self.assertLessEqual(self.peer.timeout, 2)

    def test_real_private_stream_observes_result_and_eof_only_after_run(self):
        for succeeds, reply in ((True, b'INSTALLED\n'), (False, b'FAILED\n')):
            self.peer, tv = approval.socket.socketpair()
            with tv:
                tv.shutdown(approval.socket.SHUT_WR)
                tv.settimeout(1)

                def finish(_):
                    self.assertTrue(self.callbacks['ready'](self.transaction))
                    tv.setblocking(False)
                    with self.assertRaises(BlockingIOError):
                        tv.recv(64)
                    tv.settimeout(1)
                    return succeeds

                self.transaction.run.side_effect = finish
                if succeeds:
                    self.assertTrue(approval.install('jellyfin'))
                else:
                    with self.assertRaises(approval.Refused):
                        approval.install('jellyfin')
                self.assertEqual(tv.recv(64), reply)
                self.assertEqual(tv.recv(64), b'')

    def test_tv_disconnect_does_not_cancel_or_retry_the_install(self):
        for error in (BrokenPipeError(), TimeoutError()):
            self.peer = Peer(INSTALL)
            self.peer.sendall = Mock(side_effect=error)
            self.assertTrue(approval.install('jellyfin'))
            self.assertTrue(self.peer.closed)
            self.peer.sendall.assert_called_once_with(b'INSTALLED\n')
            self.assertLessEqual(self.peer.timeout, 2)
        self.assertEqual(self.transaction.run.call_count, 2)

    def test_numbered_review_holds_the_selected_transaction(self):
        self.assertTrue(approval.install('jellyfin', numbered=True))
        self.transaction.add_install.assert_called_once_with('flathub', REF, None)
        self.assertEqual(self.review.call_args.args[0], 'jellyfin')
        self.assertEqual(self.review.call_args.kwargs, {'numbered': True, 'arrows': False})
        self.assertIn(REF, self.review.call_args.args[1])
        self.assertEqual(self.offer.call_args.args[0], 'jellyfin')

    def test_remote_approval_keeps_the_exact_offer_and_tv_handoff(self):
        self.assertTrue(approval.install('jellyfin', numbered=True, arrows=True))
        self.assertEqual(self.review.call_args.kwargs, {'numbered': True, 'arrows': True})
        self.assertIn(REF, self.review.call_args.args[1])
        self.transaction.add_install.assert_called_once_with('flathub', REF, None)
        self.assertEqual(self.offer.call_args.args[0], 'jellyfin')
        self.assertEqual(self.peer.reply, b'INSTALLED\n')

    def test_remote_cancellation_stops_before_tv_handoff(self):
        self.review.return_value = False
        with self.assertRaisesRegex(approval.Refused, 'Approval cancelled'):
            approval.install('jellyfin', numbered=True, arrows=True)
        self.offer.assert_not_called()

    def test_reject_unsigned_redirected_and_disabled_sources(self):
        for fn, bad in ((self.remote.get_gpg_verify, False), (self.remote.get_disabled, True),
                        (self.remote.get_url, 'file:///tmp/fixture'), (self.remote.get_url, URL + '../'),
                        (self.config.get_boolean, False), (self.config.get_string, 'https://other.invalid'),
                        (self.config.get_keys, (['url', 'metalink'], 2)),
                        (self.local.get_is_user, True)):
            previous = fn.return_value
            fn.return_value = bad
            with self.assertRaises(approval.Refused):
                approval.install('jellyfin')
            fn.return_value = previous
        self.review.assert_not_called()
        self.offer.assert_not_called()

    def test_reject_other_apps_updates_bundles_and_wrong_architecture(self):
        for fn, bad in ((self.app.get_ref, REF.replace('stable', 'beta')),
                        (self.app.get_ref, REF.replace('x86_64', 'aarch64')),
                        (self.app.get_metadata.return_value.get_string, 'other.app'),
                        (self.runtime.get_operation_type, 'update'), (self.runtime.get_remote, 'other'),
                        (self.runtime.get_ref, REF), (self.runtime.get_ref, 'app/other/arm/stable'),
                        (self.runtime.get_bundle_path, '/tmp/bundle'), (self.runtime.get_commit, ''),
                        (self.runtime.get_is_skipped, True), (self.runtime.get_related_to_ops, []),
                        (self.runtime.get_related_to_ops, [self.runtime]),
                        (self.runtime.get_requires_authentication, True)):
            previous = fn.return_value
            fn.return_value = bad
            with self.assertRaises(approval.Refused):
                approval.install('jellyfin')
            fn.return_value = previous
        self.review.assert_not_called()
        self.offer.assert_not_called()

    def test_installed_ref_without_current_link_blocks_source_change(self):
        ref = Mock(get_name=lambda: APP)
        for stage in ('listing', 'approval'):
            with self.subTest(stage=stage), patch.object(approval.subprocess, 'run') as run, \
                    patch.object(approval, 'confirm_source') as confirm:
                run.return_value.stdout = b'other\n'
                # No current symlink. An existing record, even one appearing
                # during the owner's prompt, still prevents adding a source.
                self.local.list_installed_refs_by_kind.side_effect = (
                    [[ref]] if stage == 'listing' else [[], [ref]])
                with self.assertRaisesRegex(approval.Refused, 'Jellyfin Desktop.*Restore.*Check again'):
                    approval.setup_source('jellyfin')
                self.assertEqual(confirm.call_count, int(stage == 'approval'))
                self.assertEqual([call.args[0][1] for call in run.call_args_list], ['remotes'])
        self.offer.assert_not_called()

    def test_unknown_local_apps_stop_source_change(self):
        for stage in ('listing', 'approval'):
            with self.subTest(stage=stage), patch.object(approval.subprocess, 'run') as run, \
                    patch.object(approval, 'confirm_source') as confirm:
                run.return_value.stdout = b'other\n'
                error = RuntimeError('database unavailable')
                self.local.list_installed_refs_by_kind.side_effect = (
                    [error] if stage == 'listing' else [[], error])
                with self.assertRaisesRegex(approval.Refused, 'flatpak list --system --app'):
                    approval.setup_source('jellyfin')
                self.assertEqual(confirm.call_count, int(stage == 'approval'))
                run.assert_called_once()

    def test_other_installed_ref_preserves_separate_source_consent(self):
        with patch.object(approval.subprocess, 'run') as run, patch.object(approval, 'confirm_source') as confirm:
            run.return_value.stdout = b'other\n'
            self.local.list_installed_refs_by_kind.return_value = [Mock(get_name=lambda: approval.CLIENTS['steam'])]
            approval.setup_source('jellyfin')
            confirm.assert_called_once_with(arrows=False)
            self.assertEqual([call.args[0][1] for call in run.call_args_list], ['remotes', 'remote-add'])
            self.assertEqual(self.flatpak.Installation.new_system.call_count, 2)
            self.offer.assert_not_called()

    def test_existing_app_recovery_precedes_remote_resolution(self):
        # The TV may have lost its completion reply while the app was installed.
        self.local.list_installed_refs_by_kind.return_value = [Mock(get_name=lambda: APP)]
        self.transaction.run.side_effect = RuntimeError('offline')
        with self.assertRaisesRegex(approval.Refused, 'Jellyfin Desktop.*Check again'):
            approval.install('jellyfin')
        self.flatpak.Transaction.new_for_installation.assert_not_called()
        self.review.assert_not_called()
        self.offer.assert_not_called()

    def test_deployment_during_review_still_stops_installation(self):
        def while_reviewing(*args):
            self.local.list_installed_refs_by_kind.return_value = [Mock(get_name=lambda: APP)]
            return True

        self.review.side_effect = while_reviewing
        with self.assertRaises(approval.Refused):
            approval.install('jellyfin')
        self.review.assert_called_once()
        self.offer.assert_called_once()
        self.assertEqual(self.peer.reply, b'')

    def test_reject_changed_plan_keys_or_installed_app(self):
        def change(key, recheck, lifetime):
            self.app.get_commit.return_value = 'b' * 64
            recheck()
            return True
        self.offer.side_effect = change
        with self.assertRaises(approval.Refused):
            approval.install('jellyfin')
        self.assertTrue(self.offer.called)
        self.offer.reset_mock()
        self.app.get_commit.return_value = 'a' * 64
        def replace_key(key, recheck, lifetime):
            (self.system / 'repo' / 'flathub.trustedkeys.gpg').write_bytes(b'changed')
            recheck()
            return True
        self.offer.side_effect = replace_key
        with self.assertRaises(approval.Refused):
            approval.install('jellyfin')
        self.assertTrue(self.offer.called)
        self.offer.reset_mock()
        self.local.list_installed_refs_by_kind.return_value = [Mock(get_name=lambda: APP)]
        with self.assertRaises(approval.Refused):
            approval.install('jellyfin')
        self.offer.assert_not_called()

    def test_config_and_runtime_selection_frozen_after_owner_review(self):
        def change_config(key, recheck, lifetime):
            (self.system / 'repo' / 'config').write_text('updated')
            recheck()
            return True

        def change_subpaths(key, recheck, lifetime):
            self.runtime.get_subpaths.return_value = ['/locale/extra']
            recheck()
            return True

        for change in (change_config, change_subpaths):
            self.offer.side_effect = change
            with self.assertRaisesRegex(approval.Refused, 'approved source or plan changed'):
                approval.install('jellyfin')

    def test_owner_must_explicitly_consent_before_offering(self):
        self.review.return_value = False
        with self.assertRaises(approval.Refused):
            approval.install('jellyfin')
        self.offer.assert_not_called()


class OwnerMenuTerminalTests(unittest.TestCase):
    """Run just the picker and a synthetic review. No sudo or Flatpak."""

    def picker(self, steps, result, *, lines=1, source=False):
        master, slave = pty.openpty()
        self.addCleanup(os.close, master)
        self.addCleanup(os.close, slave)
        # A fresh private terminal can report a zero-sized screen.
        fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack('HHHH', 16, 48, 0, 0))
        original = termios.tcgetattr(slave)
        script = """
import runpy, sys
owner = runpy.run_path(sys.argv[1])
try:
    key, arrows = owner['choose_client']()
    print('Reviewing', key)
    if sys.argv[3] == 'True':
        owner['confirm_source'](arrows=arrows)
    print('Approved', owner['review'](key, ['Synthetic permission'] * int(sys.argv[2]),
                                      numbered=True, arrows=arrows))
except owner['Refused']:
    print('Cancelled')
except KeyboardInterrupt:
    print('Interrupted')
"""
        args = [sys.executable, '-I', '-B', '-c', script, approval.__file__, str(lines), str(source)]
        with subprocess.Popen(args, stdin=slave, stdout=slave, stderr=slave, env={'PATH': '/usr/bin:/bin'}) as proc:
            try:
                output = b''
                for prompt, keys in steps + [(result, b'')]:
                    while prompt not in output:
                        self.assertTrue(select.select([master], [], [], 2)[0], output)
                        output += os.read(master, 4096)
                    output = output.split(prompt, 1)[1]
                    if keys is None:
                        proc.send_signal(signal.SIGINT)
                    elif keys:
                        os.write(master, keys)
                self.assertEqual(proc.wait(timeout=2), 0)
                self.assertEqual(termios.tcgetattr(slave), original)
            finally:
                if proc.poll() is None:
                    proc.kill()

    def test_remote_reviews_source_and_permissions_separately(self):
        self.picker([(b'> Cancel', b'\x1b[B\x1b[C'),
                     (b'Flathub is a third-party', b''),
                     (b'> Cancel', b'\x1bOB'),
                     (b'> ADD FLATHUB', b'\r'),
                     (b'Right next', b'\x1b[C'),
                     (b'> Cancel', b'\x1b[D'),
                     (b'Right next', b'\x1bOC'),
                     (b'App 1  Heroic for GOG', b''),
                     (b'> Cancel', b'\x1b[B'),
                     (b'> INSTALL 1', b'\r')], b'Approved True', source=True, lines=12)

    def test_remote_never_accepts_queued_or_default_choices(self):
        self.picker([(b'> Cancel', b'2\x1b[C\x1b[B\r'),
                     (b'> Cancel', b'\r')], b'Cancelled', source=True)
        self.picker([(b'> Cancel', b'3\x1b[C'),
                     (b'Right next', b'\x1b[C\x1b[B\r'),
                     (b'> Cancel', b'\r')], b'Approved False', lines=12)
        self.picker([(b'> Cancel', b'4\x1b[C'),
                     (b'> Cancel', b'\x1b[B\r'),
                     (b'> INSTALL 4', b'\x1b[A'),
                     (b'> Cancel', b'\r')], b'Approved False')
        self.picker([(b'> Cancel', b'2\x1b[C'),
                     (b'> Cancel', b'\x1b[B'),
                     (b'> INSTALL 2', None)], b'Interrupted')

    def test_owner_arrows_only_select_a_review(self):
        self.picker([(b'> Cancel', b'\x1b[B'),
                     (b'> 1 Heroic for GOG', b'\x1b[B\x1b[B'),
                     (b'> 3 RetroArch', b'\x1b[A'),
                     (b'> 2 Steam', b'\r'),
                     (b'Reviewing steam', b''),
                     (b'Approve with INSTALL 2', b'\r')], b'Approved False')

    def test_owner_number_still_needs_a_fresh_confirmation(self):
        self.picker([(b'> Cancel', b'4\rINSTALL 4\r'),
                     (b'Reviewing jellyfin', b''),
                     (b'Approve with INSTALL 4', b'INSTALL 3\r')], b'Approved False')
        self.picker([(b'> Cancel', b'4\r'),
                     (b'Approve with INSTALL 4', b'INSTALL 4\r')], b'Approved True')

    def test_next_page_cannot_also_approve_the_install(self):
        # The first page fills this console. Only a fresh answer on the
        # next page can approve the installation.
        self.picker([(b'> Cancel', b'4\r'),
                     (b'Enter for next page', b'\rINSTALL 4\r'),
                     (b'Approve with INSTALL 4', b'Q\r')], b'Approved False', lines=12)
        self.picker([(b'> Cancel', b'4\r'),
                     (b'Enter for next page', b'\r'),
                     (b'Approve with INSTALL 4', b'INSTALL 4\r')], b'Approved True', lines=12)

    def test_owner_interrupt_restores_the_console(self):
        self.picker([(b'> Cancel', b'\x1bOB'), (b'> 1 Heroic for GOG', None)], b'Interrupted')

    def test_owner_picker_starts_on_cancel_and_rejects_invalid_input(self):
        for keys in (b'\r', b'\x1b[A\r', b'\x1b[B\x1b[A\r', b'\x1b[D', b'\x1b', b'01\r', b'12\r', b'Q'):
            with self.subTest(keys=keys):
                self.picker([(b'> Cancel', keys)], b'Cancelled')


class ApprovalTests(unittest.TestCase):
    def menu(self, choice, *, arrows=False, account=101, trust=True, existing=False, named=False, source_run=None):
        with ExitStack() as stack:
            root = Path(stack.enter_context(tempfile.TemporaryDirectory())) / 'flatpak'
            stack.enter_context(patch.object(approval, 'SYSTEM', root))
            stack.enter_context(patch.object(approval, 'trusted'))
            if existing:
                app = root / 'app' / APP
                (app / 'x86_64' / 'stable').mkdir(parents=True)
                (app / 'current').symlink_to('x86_64/stable')
            argv = ['tool', 'jellyfin', '--setup'] if named else ['tool']
            stack.enter_context(patch.object(approval.sys, 'argv', argv))
            stack.enter_context(patch.object(os, 'geteuid', return_value=0))
            stack.enter_context(patch.object(os, 'environ', {'SUDO_UID': str(account)}))
            stack.enter_context(patch.object(approval.pwd, 'getpwnam', return_value=SimpleNamespace(pw_uid=UID)))
            stack.enter_context(patch.object(os, 'isatty', return_value=True))
            stack.enter_context(patch.object(os, 'ttyname', return_value='/dev/tty2'))
            stack.enter_context(patch.object(os, 'chdir'))
            stack.enter_context(redirect_stdout(io.StringIO()))
            self.ask = stack.enter_context(patch.object(approval, 'pick_number', return_value=(choice, arrows)))
            if source_run is not None:
                stack.enter_context(patch.object(approval.subprocess, 'run', source_run))
            self.setup = stack.enter_context(patch.object(
                approval, 'setup_source', wraps=approval.setup_source if source_run is not None else None))
            if not trust:
                self.setup.side_effect = approval.Refused('Source setup cancelled.')
            self.install = stack.enter_context(patch.object(approval, 'install'))
            approval.main()

    def test_remote_choice_stays_on_authenticated_menu(self):
        for number, key in enumerate(('heroic', 'steam', 'retroarch', 'jellyfin'), 1):
            self.menu(str(number), arrows=True)
            self.setup.assert_called_once_with(key, arrows=True)
            self.install.assert_called_once_with(key, numbered=True, arrows=True)
        self.menu('4', arrows=True, named=True)
        self.ask.assert_not_called()
        self.setup.assert_called_once_with('jellyfin', arrows=False)
        self.install.assert_called_once_with('jellyfin', numbered=False, arrows=False)

    def test_console_menu_fixed_choices_and_separate_approval(self):
        for number, key in enumerate(('heroic', 'steam', 'retroarch', 'jellyfin'), 1):
            self.menu(str(number))
            self.setup.assert_called_once_with(key, arrows=False)
            self.install.assert_called_once_with(key, numbered=True, arrows=False)
            for answer in ('', str(number), f'INSTALL {number % 4 + 1}', 'INSTALL ' + key, f'INSTALL {number}'):
                with patch('builtins.input', return_value=answer), redirect_stdout(io.StringIO()) as screen:
                    self.assertEqual(approval.review(key, ['synthetic'], numbered=True),
                                     answer == f'INSTALL {number}')
                self.assertIn(approval.CLIENTS[key], screen.getvalue())

    def test_owner_retry_never_adds_a_source_for_an_existing_client(self):
        for named in (False, True):
            with self.subTest(named=named):
                with self.assertRaisesRegex(SystemExit, 'Jellyfin Desktop.*Check again'):
                    self.menu('4', existing=True, named=named)
                self.setup.assert_not_called()
                self.install.assert_not_called()

    def test_deployment_appearing_during_source_setup_stops_before_remote_add(self):
        def deploy(*, arrows=False):
            self.assertFalse(arrows)
            app = approval.SYSTEM / 'app' / APP
            (app / 'x86_64' / 'stable').mkdir(parents=True)
            (app / 'current').symlink_to('x86_64/stable')

        for named in (False, True):
            for step in ('listing', 'approval'):
                with self.subTest(named=named, step=step):
                    def command(argv, **kwargs):
                        if step == 'listing' and argv[1] == 'remotes':
                            deploy()
                        return SimpleNamespace(stdout=b'')

                    run = Mock(side_effect=command)
                    action = deploy if step == 'approval' else None
                    with patch.object(approval, 'confirm_source', side_effect=action) as confirm:
                        with self.assertRaisesRegex(SystemExit, 'Jellyfin Desktop.*Check again'):
                            self.menu('4', named=named, source_run=run)
                    self.assertEqual(confirm.call_count, int(step == 'approval'))
                    self.assertEqual([call.args[0][1] for call in run.call_args_list], ['remotes'])
                    self.install.assert_not_called()

    def test_another_existing_client_does_not_block_fresh_setup(self):
        run = Mock(return_value=SimpleNamespace(stdout=b''))
        with patch.object(approval, 'confirm_source') as confirm:
            self.menu('2', existing=True, source_run=run)
        confirm.assert_called_once_with(arrows=False)
        self.assertEqual([call.args[0][1] for call in run.call_args_list], ['remotes', 'remote-add'])
        self.setup.assert_called_once_with('steam', arrows=False)
        self.install.assert_called_once_with('steam', numbered=True, arrows=False)

    def test_console_menu_cannot_bypass_owner_or_source(self):
        for choice in ('', '0', '5', '01', ' 1', '1 x', 'heroic', '--setup', 'INSTALL 1'):
            with self.assertRaises(SystemExit):
                self.menu(choice)
            self.setup.assert_not_called()
            self.install.assert_not_called()
        with self.assertRaises(SystemExit):
            self.menu('1', account=UID)
        self.ask.assert_not_called()
        self.setup.assert_not_called()
        self.install.assert_not_called()
        with self.assertRaises(SystemExit):
            self.menu('1', trust=False)
        self.setup.assert_called_once_with('heroic', arrows=False)
        self.install.assert_not_called()

    def test_configured_source_is_never_replaced(self):
        with patch.object(approval.subprocess, 'run') as run, patch('builtins.input') as ask:
            run.return_value.stdout = b'other\nflathub\n'
            approval.setup_source()
            ask.assert_not_called()
            run.assert_called_once()

    def test_first_use_is_separate_from_app_approval(self):
        for answer in ('', 'INSTALL steam', 'ADD FLATHUB'):
            with patch.object(approval.subprocess, 'run') as run, redirect_stdout(io.StringIO()), \
                    patch('builtins.input', return_value=answer):
                run.return_value.stdout = b'flathub-test\n'
                if answer != 'ADD FLATHUB':
                    with self.assertRaises(approval.Refused):
                        approval.setup_source()
                    run.assert_called_once()
                    continue
                approval.setup_source()
                self.assertEqual(run.call_count, 2)
                self.assertEqual(run.call_args.args[0], ['/usr/bin/flatpak', 'remote-add', '--system',
                                 '--if-not-exists', '--from', 'flathub', 'https://dl.flathub.org/repo/flathub.flatpakrepo'])

    def test_source_consent_requires_visible_warning(self):
        full = os.terminal_size((80, 24))
        small = os.terminal_size((32, 6))
        for initial, final in ((small, small), (full, os.terminal_size((80, 4))),
                               (full, os.terminal_size((32, 24)))):
            with self.subTest(initial=initial, final=final), patch.object(approval.subprocess, 'run') as run, \
                    patch.object(approval.shutil, 'get_terminal_size', side_effect=[initial, final]), \
                    redirect_stdout(io.StringIO()), patch('builtins.input', return_value='ADD FLATHUB') as ask:
                run.return_value.stdout = b'other\n'
                with self.assertRaisesRegex(approval.Refused, 'console'):
                    approval.setup_source()
                self.assertEqual(ask.call_count, int(initial == full))
                run.assert_called_once()

    def test_source_warning_and_typed_consent_fit_large_text_console(self):
        def answer(prompt):
            rows = (screen.getvalue() + prompt + 'ADD FLATHUB').splitlines()
            self.assertTrue(all(len(row) < 40 for row in rows))
            self.assertLessEqual(len(rows), 12)
            self.assertIn(approval.FLATHUB_REPO, ''.join(rows))
            warning = ' '.join(rows)
            self.assertIn('signing key', warning)
            self.assertIn('all users', warning)
            self.assertIn('stays configured', warning)
            return 'ADD FLATHUB'

        with patch.object(approval.subprocess, 'run') as run, redirect_stdout(io.StringIO()) as screen, \
                patch.object(approval.shutil, 'get_terminal_size', return_value=os.terminal_size((40, 12))), \
                patch('builtins.input', side_effect=answer):
            run.return_value.stdout = b'other\n'
            approval.setup_source()
            self.assertEqual(run.call_count, 2)

    def test_setup_failures_stop_before_installation(self):
        with patch.object(approval.subprocess, 'run', side_effect=OSError()), self.assertRaises(approval.Refused):
            approval.setup_source()
        with patch.object(approval.sys, 'argv', ['tool', 'steam', '--setup', 'other']), \
                patch.object(approval, 'setup_source') as setup, self.assertRaises(SystemExit):
            approval.main()
        setup.assert_not_called()

    def test_review_escapes_controls_and_needs_exact_phrase(self):
        for answer in ('', 'yes', 'INSTALL steam', 'INSTALL jellyfin'):
            with patch('builtins.input', return_value=answer), redirect_stdout(io.StringIO()) as output:
                self.assertEqual(approval.review('jellyfin', ['line\x1b[2J\u202e']),
                                 answer == 'INSTALL jellyfin')
            self.assertNotIn('\x1b', output.getvalue())
            self.assertNotIn('\u202e', output.getvalue())

    def test_small_console_can_revisit_permissions_before_approval(self):
        lines = [f'Permission {i:02}' for i in range(28)] + ['x' * 90]
        pages = []

        def read(prompt):
            page = screen.getvalue()
            screen.seek(0)
            screen.truncate()
            self.assertLessEqual(len(page.splitlines()) + 1, 16)
            self.assertTrue(all(len(line) < 48 for line in page.splitlines()))
            self.assertIn('Jellyfin Desktop', page)
            pages.append(page)
            if 'INSTALL' in prompt:
                self.assertIn(APP, page)
                return 'P' if pages.count(pages[-1]) == 1 else 'INSTALL 4'
            return ''

        with patch.object(approval.shutil, 'get_terminal_size', return_value=os.terminal_size((48, 16))), \
                redirect_stdout(io.StringIO()) as screen, patch('builtins.input', side_effect=read):
            self.assertTrue(approval.review('jellyfin', lines, numbered=True))
        self.assertGreater(len(pages), 4)
        self.assertEqual(pages[-4:-2], pages[-2:])
        body = [line[2:] for page in pages[:-2] for line in page.splitlines() if line.startswith('  ')]
        self.assertEqual(''.join(body), ''.join(lines))

    def test_large_text_console_keeps_review_and_typed_approval_visible(self):
        lines = [f'Permission {i:02}' for i in range(31)]
        for numbered in (True, False):
            pages = []
            def answer(prompt):
                page = screen.getvalue()
                screen.seek(0)
                screen.truncate()
                pages.append(page)
                typed = ('INSTALL 4' if numbered else 'INSTALL jellyfin') if 'INSTALL' in prompt else ''
                rows = (page + prompt + typed).splitlines()
                self.assertLessEqual(sum(1 + len(row) // 40 for row in rows), 12)
                if typed:
                    self.assertIn(APP, page)
                    self.assertIn('Jellyfin Desktop', page)
                    self.assertIn('system install', page)
                return typed

            with patch.object(approval.shutil, 'get_terminal_size', return_value=os.terminal_size((40, 12))), \
                    redirect_stdout(io.StringIO()) as screen, patch('builtins.input', side_effect=answer):
                self.assertTrue(approval.review('jellyfin', lines, numbered=numbered))
            self.assertLessEqual(len(pages), 5)
            self.assertEqual([row[2:] for page in pages for row in page.splitlines()
                              if row.startswith('  ')], lines)

    def test_remote_approval_needs_the_whole_warning_on_screen(self):
        sizes = [os.terminal_size((40, 12)), os.terminal_size((39, 11))]
        for source in (False, True):
            with self.subTest(source=source), redirect_stdout(io.StringIO()), \
                    patch.object(approval.shutil, 'get_terminal_size', side_effect=sizes), \
                    patch.object(approval, 'arrow_answer', side_effect=lambda confirm: confirm) as answer:
                with self.assertRaisesRegex(approval.Refused, 'console'):
                    if source:
                        approval.confirm_source(arrows=True)
                    else:
                        approval.review('steam', [], numbered=True, arrows=True)
                answer.assert_called_once_with('ADD FLATHUB' if source else 'INSTALL 2')

    def test_shrinking_an_owner_review_cannot_confirm_hidden_content(self):
        sizes = [os.terminal_size((80, 24)), os.terminal_size((40, 12))]
        with patch.object(approval.shutil, 'get_terminal_size', side_effect=sizes), \
                redirect_stdout(io.StringIO()), patch('builtins.input', return_value='INSTALL 4'):
            with self.assertRaisesRegex(approval.Refused, 'console'):
                approval.review('jellyfin', ['permission'], numbered=True)

    def test_early_confirmation_cannot_skip_review_pages(self):
        with patch.object(approval.shutil, 'get_terminal_size', return_value=os.terminal_size((80, 24))), \
                patch('builtins.input', return_value='INSTALL 4') as ask, redirect_stdout(io.StringIO()):
            self.assertFalse(approval.review('jellyfin', ['permissions'] * 100, numbered=True))
        ask.assert_called_once()
        self.assertNotIn('INSTALL', ask.call_args.args[0])

    def test_no_root_or_shared_tv_or_pipe(self):
        for effective, origin, tty in ((UID, '101', True), (0, str(UID), True),
                                        (0, '101', False), (0, '0', True)):
            with patch.object(approval.sys, 'argv', ['tool', 'steam', '--setup']), \
                    patch.object(approval, 'setup_source') as setup, \
                    patch.object(os, 'geteuid', return_value=effective), \
                    patch.object(os, 'environ', {'SUDO_UID': origin}), \
                    patch.object(approval.pwd, 'getpwnam', return_value=SimpleNamespace(pw_uid=UID)), \
                    patch.object(os, 'isatty', return_value=tty), patch.object(approval, 'install') as install, \
                    self.assertRaises(SystemExit):
                approval.main()
            install.assert_not_called()
            setup.assert_not_called()


if __name__ == '__main__':
    unittest.main()
