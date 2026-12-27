"""Test the owner grant store without root, TV accounts or any real grants."""

import fcntl
import importlib.util
import os
from pathlib import Path
import stat
import tempfile
import unittest
from unittest.mock import patch


spec = importlib.util.spec_from_file_location('family_store', Path(__file__).with_name('family_store.py'))
store = importlib.util.module_from_spec(spec)
spec.loader.exec_module(store)
REFUSED = (ValueError, OSError)


class FamilyStore(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.base = Path(temp.name)
        self.etc = self.base / 'etc'
        self.etc.mkdir(mode=0o755)
        self.folder = self.etc / 'crux-garden'
        self.file = self.folder / 'tv-call.json'
        for change in (patch.object(store, '_ETC', str(self.etc)),
                       patch.object(store, '_OWNER', os.geteuid()),
                       patch.object(store, '_group', return_value=os.getegid())):
            change.start()
            self.addCleanup(change.stop)

    def test_inspection_and_invalid_requests_never_create_storage(self):
        with store.Store() as grants:
            self.assertIsNone(grants.read('meeting'))
            self.assertIsNone(grants.read('relay'))
            for kind in ('other', '../meeting', 'tv-call.json', None):
                with self.assertRaises(ValueError):
                    grants.replace(kind, b'ok', None)
                with self.assertRaises(ValueError):
                    grants.read(kind)
            for data in (b'', b'x' * 4097, 'text', bytearray(b'x'), None):
                with self.assertRaises(ValueError):
                    grants.replace('relay', data, None)
            for prior in (None, b'stale'):
                with self.assertRaises(ValueError):
                    grants.remove('meeting', prior)
            with self.assertRaises(ValueError):
                grants.replace('meeting', b'new', b'stale')
        self.assertFalse(self.folder.exists())

    def test_atomic_write_reader_keeps_old_inode_and_grants_stay_separate(self):
        with store.Store() as grants:
            grants.replace('meeting', b'a', None)
            grants.replace('relay', b'r' * 4096, None)
            with self.file.open('rb') as old:
                grants.replace('meeting', b'new', b'a')
                self.assertEqual(grants.read('meeting'), b'new')
                self.assertEqual(old.read(), b'a')
            for path, mode in ((self.folder, 0o750), (self.file, 0o640),
                               (self.folder / 'tv-relay.json', 0o640)):
                info = path.lstat()
                self.assertEqual((info.st_uid, info.st_gid, stat.S_IMODE(info.st_mode)),
                                 (os.geteuid(), os.getegid(), mode))
            grants.remove('meeting', b'new')
            self.assertIsNone(grants.read('meeting'))
            self.assertEqual(grants.read('relay'), b'r' * 4096)
        self.assertEqual([p.name for p in self.folder.iterdir()], ['tv-relay.json'])

    def test_wrong_account_and_group_do_not_repair_permissions(self):
        with store.Store() as grants:
            grants.replace('meeting', b'prior', None)
        with patch.object(store, '_OWNER', os.geteuid() + 1), self.assertRaises(ValueError):
            with store.Store() as grants:
                grants.read('meeting')
        with patch.object(store, '_group', return_value=os.getegid() + 1), store.Store() as grants:
            with self.assertRaises(ValueError):
                grants.replace('meeting', b'wrong', b'prior')
        self.assertEqual(self.folder.stat().st_gid, os.getegid())
        self.assertEqual(self.file.read_bytes(), b'prior')

    def test_busy_and_stale_review(self):
        with store.Store() as first, store.Store() as second:
            self.assertIsNone(first.read('meeting'))
            second.replace('meeting', b'initial', None)
            with self.assertRaises(ValueError):
                first.replace('meeting', b'wrong', None)
            reviewed = first.read('meeting')
            fd = os.open(self.folder, os.O_RDONLY | os.O_DIRECTORY)
            try:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                with self.assertRaises(BlockingIOError):
                    first.replace('meeting', b'wrong', reviewed)
                with self.assertRaises(BlockingIOError):
                    second.remove('meeting', reviewed)
            finally:
                os.close(fd)
            second.replace('meeting', b'new', reviewed)
            with self.assertRaises(ValueError):
                first.replace('meeting', b'wrong', reviewed)
            with self.assertRaises(ValueError):
                first.remove('meeting', reviewed)
            self.assertEqual(first.read('meeting'), b'new')

    def test_sibling_review_checks_presence_and_exact_bytes(self):
        with store.Store() as grants, store.Store() as owner:
            with self.assertRaises(ValueError):
                grants.replace('relay', b'new', None, other=b'absent')
            self.assertFalse(self.folder.exists())
            owner.replace('meeting', b'one', None, other=None)
            reviewed = grants.read('meeting')
            owner.replace('meeting', b'two', b'one', other=None)
            with self.assertRaises(ValueError):
                grants.replace('relay', b'pass', None, other=reviewed)
            self.assertIsNone(grants.read('relay'))
            grants.replace('relay', b'pass', None, other=b'two')
            with self.assertRaises(ValueError):
                grants.remove('meeting', b'two', other=None)
            with self.assertRaises(ValueError):
                grants.remove('relay', b'pass', other=reviewed)
            with self.assertRaises(ValueError):
                grants.replace('meeting', b'new', b'two', other=None)
            self.assertEqual(grants.read('meeting'), b'two')
            self.assertEqual(grants.read('relay'), b'pass')
            grants.remove('relay', b'pass', other=b'two')
            grants.remove('meeting', b'two', other=None)

    def test_group_files_are_distinct_pinned_and_guarded_during_review(self):
        with store.Store() as first, store.Store() as second:
            first.replace('meeting', b'private', None)
            first.replace('relay', b'pass', None, other=b'private')
            for kind, original, data in [('group', 'meeting', b'private'), ('group_relay', 'relay', b'pass')]:
                expected = first.read(original)
                second.replace(original, b'changed', expected)
                with self.assertRaises(ValueError):
                    first.replace(kind, b'group', None, parallel=expected)
                self.assertIsNone(first.read(kind))
                second.replace(original, data, b'changed')
            first.replace('group', b'trio', None, other=None, parallel=b'private')
            first.replace('group_relay', b'other', None, other=b'trio', parallel=b'pass')
            for name in ('tv-group.json', 'tv-group-relay.json'):
                self.assertEqual(stat.S_IMODE((self.folder / name).stat().st_mode), 0o640)
            with self.assertRaises(ValueError):
                first.remove('group', b'trio', other=None)
            with self.assertRaises(ValueError):
                first.remove('group_relay', b'other', other=b'private')
            first.remove('group_relay', b'other', other=b'trio')
            first.remove('group', b'trio', other=None)
            self.assertEqual(first.read('meeting'), b'private')
            self.assertEqual(first.read('relay'), b'pass')
            for kind, name in [('group', 'tv-group.json'), ('group_relay', 'tv-group-relay.json')]:
                path = self.folder / name
                path.symlink_to(self.file)
                with self.assertRaises(REFUSED):
                    first.replace(kind, b'unapproved', None)
                path.unlink()

    def test_parallel_slot_change_during_staging_aborts_commit(self):
        sync = os.fsync

        def writer(fd):
            if stat.S_ISREG(os.fstat(fd).st_mode):
                self.file.write_bytes(b'changed')
            sync(fd)

        with store.Store() as grants:
            grants.replace('meeting', b'private', None)
            with patch.object(os, 'fsync', side_effect=writer), self.assertRaises(ValueError):
                grants.replace('group', b'trio', None, other=None, parallel=b'private')
            self.assertIsNone(grants.read('group'))
            self.assertEqual(grants.read('meeting'), b'changed')
        self.assertEqual(list(self.folder.iterdir()), [self.file])

    def test_sibling_change_while_writing_aborts_commit(self):
        sync = os.fsync

        def writer(fd):
            if stat.S_ISREG(os.fstat(fd).st_mode):
                self.file.write_bytes(b'other')
            sync(fd)

        with store.Store() as grants:
            grants.replace('meeting', b'prior', None)
            with patch.object(os, 'fsync', side_effect=writer), self.assertRaises(ValueError):
                grants.replace('relay', b'new', None, other=b'prior')
            self.assertIsNone(grants.read('relay'))
        self.assertEqual(list(self.folder.iterdir()), [self.file])

    def test_concurrent_edit_during_staging(self):
        sync = os.fsync

        def writer(fd):
            if stat.S_ISREG(os.fstat(fd).st_mode):
                self.file.write_bytes(b'other')
            sync(fd)

        with store.Store() as grants:
            grants.replace('meeting', b'prior', None)
            with patch.object(os, 'fsync', side_effect=writer), self.assertRaises(ValueError):
                grants.replace('meeting', b'new', b'prior')
            self.assertEqual(grants.read('meeting'), b'other')
        self.assertEqual(list(self.folder.iterdir()), [self.file])

    def test_precommit_failure_keeps_prior_and_cleans_up(self):
        with store.Store() as grants:
            grants.replace('meeting', b'prior', None)
            for operation in ('write', 'fsync', 'replace'):
                with patch.object(os, operation, side_effect=OSError()), self.assertRaises(OSError):
                    grants.replace('meeting', b'new', b'prior')
                self.assertEqual(grants.read('meeting'), b'prior')
                self.assertEqual(list(self.folder.iterdir()), [self.file])

    def test_rejects_links_special_files_and_unsafe_metadata(self):
        self.folder.mkdir()
        self.folder.chmod(0o750)
        other = self.base / 'other'
        other.write_bytes(b'prior')
        other.chmod(0o640)
        with store.Store() as grants:
            def refused():
                with self.assertRaises(REFUSED):
                    grants.read('meeting')
                with self.assertRaises(REFUSED):
                    grants.replace('meeting', b'new', b'prior')
                with self.assertRaises(REFUSED):
                    grants.remove('meeting', b'prior')
                self.file.unlink()

            self.file.symlink_to(other)
            refused()
            os.link(other, self.file)
            refused()
            os.mkfifo(self.file)
            self.file.chmod(0o640)
            refused()
            for mode, data in ((0o644, b'prior'), (0o660, b'prior'), (0o1640, b'prior'),
                               (0o640, b''), (0o640, b'x' * 4097)):
                self.file.write_bytes(data)
                self.file.chmod(mode)
                refused()
        self.assertEqual(other.read_bytes(), b'prior')

    def test_path_pinning_and_directory_policy(self):
        for path in (self.etc, self.folder):
            with self.subTest(path=path):
                if path == self.folder:
                    self.folder.mkdir()
                path.chmod(0o777)
                with self.assertRaises(REFUSED), store.Store() as grants:
                    grants.replace('meeting', b'prior', None)
                path.chmod(0o750)
                real = path.with_suffix('.old')
                path.rename(real)
                path.symlink_to(real, target_is_directory=True)
                with self.assertRaises(REFUSED), store.Store() as grants:
                    grants.replace('meeting', b'prior', None)
                self.assertEqual(list(real.iterdir()), [])
                path.unlink()
                real.rename(path)
        with store.Store() as grants:
            grants.replace('meeting', b'prior', None)
            old = self.folder.with_suffix('.old')
            self.folder.rename(old)
            self.folder.mkdir()
            self.folder.chmod(0o750)
            self.file.write_bytes(b'prior')
            self.file.chmod(0o640)
            with self.assertRaises(ValueError):
                grants.replace('meeting', b'new', b'prior')
            with self.assertRaises(ValueError):
                grants.remove('meeting', b'prior')
            self.assertEqual((old / self.file.name).read_bytes(), b'prior')
            self.assertEqual(self.file.read_bytes(), b'prior')


if __name__ == '__main__':
    unittest.main()
