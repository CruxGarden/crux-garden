"""No real accounts, system directories, Flatpak repositories or listening sockets."""

from contextlib import redirect_stdout
from importlib.machinery import SourceFileLoader
from importlib.util import module_from_spec, spec_from_loader
import io
import os
from pathlib import Path
import struct
import tempfile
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
            return approval.serve(listener, UID, 'jellyfin', recheck)

    def test_confirm_once_and_close_before_running(self):
        status, first, replay = Peer(b'STATUS\n'), Peer(INSTALL), Peer(INSTALL)
        verify = Mock()
        self.assertTrue(self.send(status, first, replay, recheck=verify))
        self.assertEqual(status.reply, b'OFFER jellyfin ' + TOKEN + b'\n')
        self.assertEqual(first.reply, b'STARTED\n')
        self.assertTrue(status.closed and first.closed)
        self.assertFalse(replay.reply)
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
        with patch.object(approval, 'boottime', side_effect=[10, 10, 191]):
            listener.accept.side_effect = TimeoutError()
            self.assertFalse(approval.serve(listener, UID, 'heroic', Mock()))
        listener.settimeout.assert_called_once_with(2)

    def test_another_owner_cannot_replace_live_offer(self):
        with patch.object(approval.pwd, 'getpwnam', return_value=SimpleNamespace(pw_uid=UID, pw_gid=UID)), \
                patch.object(approval, 'DIRECTORY') as directory, patch.object(approval.os, 'open', return_value=42), \
                patch.object(approval.os, 'fstat', return_value=SimpleNamespace(st_uid=0, st_mode=0o750)), \
                patch.object(approval.os, 'close'), patch.object(approval.os, 'fchown') as chown, \
                patch.object(approval.fcntl, 'flock', side_effect=BlockingIOError()) as lock:
            with self.assertRaises(BlockingIOError):
                approval.offer('heroic', Mock())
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
        self.offer = Mock(side_effect=lambda key, recheck: recheck() is None)
        repository = SimpleNamespace(Flatpak=self.flatpak, GLib=self.glib)
        for item in (patch.dict('sys.modules', {'gi': Mock(), 'gi.repository': repository}),
                     patch.object(approval, 'SYSTEM', self.system), patch.object(approval, 'trusted'),
                     patch.object(approval, 'review', self.review), patch.object(approval, 'offer', self.offer)):
            item.start()
            self.addCleanup(item.stop)

    def test_one_held_system_transaction_for_specific_stable_app(self):
        self.assertTrue(approval.install('jellyfin'))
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

    def test_reject_changed_plan_keys_or_installed_app(self):
        def change(key, recheck):
            self.app.get_commit.return_value = 'b' * 64
            recheck()
            return True
        self.offer.side_effect = change
        with self.assertRaises(approval.Refused):
            approval.install('jellyfin')
        self.assertTrue(self.offer.called)
        self.offer.reset_mock()
        self.app.get_commit.return_value = 'a' * 64
        def replace_key(key, recheck):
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
        def change_config(key, recheck):
            (self.system / 'repo' / 'config').write_text('updated')
            recheck()
            return True

        def change_subpaths(key, recheck):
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


class ApprovalTests(unittest.TestCase):
    def test_review_escapes_controls_and_needs_exact_phrase(self):
        for answer in ('', 'yes', 'INSTALL steam', 'INSTALL jellyfin'):
            with patch('builtins.input', return_value=answer), redirect_stdout(io.StringIO()) as output:
                self.assertEqual(approval.review('jellyfin', ['line\x1b[2J\u202e']),
                                 answer == 'INSTALL jellyfin')
            self.assertNotIn('\x1b', output.getvalue())
            self.assertNotIn('\u202e', output.getvalue())

    def test_no_root_or_shared_tv_or_pipe(self):
        for effective, origin, tty in ((UID, '101', True), (0, str(UID), True),
                                        (0, '101', False), (0, '0', True)):
            with patch.object(approval.sys, 'argv', ['tool', 'steam']), \
                    patch.object(os, 'geteuid', return_value=effective), \
                    patch.object(os, 'environ', {'SUDO_UID': origin}), \
                    patch.object(approval.pwd, 'getpwnam', return_value=SimpleNamespace(pw_uid=UID)), \
                    patch.object(os, 'isatty', return_value=tty), patch.object(approval, 'install') as install, \
                    self.assertRaises(SystemExit):
                approval.main()
            install.assert_not_called()


if __name__ == '__main__':
    unittest.main()
