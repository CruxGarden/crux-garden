"""Synthetic UDisks and mountinfo only. Never probe the machine's drives."""

from contextlib import redirect_stderr, redirect_stdout
import io
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
import family_usb
import usb


class FamilyUSB(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.point = self.root / 'owner' / 'Blue Disk'
        self.point.mkdir(parents=True)
        self.file = self.point / 'family.json'
        self.file.write_bytes(b'only the meeting profile')
        self.number = self.point.stat().st_dev
        self.path = usb.ROOT + '/block_devices/sdb1'
        self.drive = {'TimeDetected': 21, 'TimeMediaDetected': 23, 'ConnectionBus': 'usb',
                      'Removable': True, 'MediaAvailable': True}
        self.block = {'Drive': '/drive', 'Device': b'/dev/sdb1\0', 'DeviceNumber': self.number,
                      'Size': 32000000000, 'IdUUID': 'disk', 'IdUsage': 'filesystem', 'IdType': 'exfat',
                      'HintSystem': False, 'HintIgnore': False, 'Configuration': []}
        self.fs = {'MountPoints': []}
        self.objects = {self.path: {usb.BUS + '.Block': self.block, usb.BUS + '.Partition': {},
                                    usb.FS: self.fs}, '/drive': {usb.BUS + '.Drive': self.drive}}
        self.storage = Mock()
        self.storage.objects.return_value = self.objects
        self.storage.mount.side_effect = self.mount
        self.storage.unmount.side_effect = lambda _: self.fs.update(MountPoints=[])
        self.table = self.mountinfo()
        self.mock(usb, 'Storage', return_value=self.storage)
        self.mock(family_usb, '_MEDIA', new=self.root)
        self.mock(os, 'geteuid', return_value=1000)
        self.mock(os, 'getuid', return_value=1000)
        self.account = self.mock(family_usb.pwd, 'getpwuid').return_value
        self.account.pw_name = 'owner'
        # Only mountinfo uses builtins.open. Profile reads use real directory
        # descriptors in the disposable fixture.
        self.mock(family_usb, 'open', create=True, side_effect=lambda *_: io.BytesIO(self.table))

    def mock(self, obj, key, **options):
        change = patch.object(obj, key, **options)
        self.addCleanup(change.stop)
        return change.start()

    def mountinfo(self):
        point = os.fsencode(self.point).replace(b' ', b'\\040')
        number = f'{os.major(self.number)}:{os.minor(self.number)}'.encode()
        return b'99 31 ' + number + b' / ' + point + b' ro,nosuid,nodev,noexec - exfat /dev/sdb1 ro\n'

    def mount(self, device):
        self.assertEqual(device, self.path)
        self.fs['MountPoints'] = [os.fsencode(self.point) + b'\0']
        return str(self.point)

    def reject(self, kind='meeting'):
        with self.assertRaises(ValueError) as error:
            family_usb.read_profile(kind)
        self.assertIsNone(error.exception.__context__)

    def test_exact_bytes_and_cleanup(self):
        with redirect_stdout(io.StringIO()) as out, redirect_stderr(io.StringIO()) as err:
            self.assertEqual(family_usb.read_profile('meeting'), self.file.read_bytes())
            self.block['IdType'] = 'vfat'
            (self.point / 'relay.json').write_bytes(b'x' * 4096)
            self.assertEqual(family_usb.read_profile('relay'), b'x' * 4096)
            self.file.write_bytes(b'x')
            self.assertEqual(family_usb.read_profile('meeting'), b'x')
        self.assertEqual(out.getvalue() + err.getvalue(), '')
        self.assertEqual(self.storage.unmount.call_count, 3)
        self.assertEqual(self.fs['MountPoints'], [])

    def test_both_files_use_one_mount_and_are_required(self):
        other = self.point / 'relay.json'
        with self.assertRaises(ValueError):
            family_usb.read_both()
        self.assertEqual(self.fs['MountPoints'], [])
        other.write_bytes(b'pass')
        self.storage.reset_mock()
        self.assertEqual(family_usb.read_both(), (self.file.read_bytes(), b'pass'))
        self.storage.mount.assert_called_once_with(self.path)
        self.storage.unmount.assert_called_once_with(self.path)
        other.unlink()
        other.symlink_to(self.file)
        with self.assertRaises(ValueError):
            family_usb.read_both()
        other.unlink()
        os.link(self.file, other)
        with self.assertRaises(ValueError):
            family_usb.read_both()
        self.assertEqual(self.fs['MountPoints'], [])

    def test_neither_file_is_returned_after_replacement_during_the_other_read(self):
        other = self.point / 'relay.json'
        read = os.read
        for changed, moment in ((self.file, 2), (other, 1)):
            for replace in (True, False):
                changed.write_bytes(b'old')
                other.write_bytes(b'old')
                def swap(fd, count):
                    result = read(fd, count)
                    if reading.call_count == moment:
                        if replace:
                            changed.unlink()
                        changed.write_bytes(b'new')
                        os.utime(changed, (1, 1))
                    return result
                with patch.object(os, 'read', side_effect=swap) as reading, self.assertRaises(ValueError):
                    family_usb.read_both()
                self.assertEqual(self.fs['MountPoints'], [])

    def test_two_file_removal_or_unmount_failure_cancels_the_whole_read(self):
        (self.point / 'relay.json').write_bytes(b'pass')
        read = os.read
        def disconnect(fd, count):
            data = read(fd, count)
            self.drive['TimeMediaDetected'] += 1
            return data
        with patch.object(os, 'read', side_effect=disconnect), self.assertRaises(ValueError):
            family_usb.read_both()
        self.storage.unmount.assert_not_called()
        self.fs['MountPoints'] = []
        self.storage.unmount.side_effect = RuntimeError('private path')
        with self.assertRaises(ValueError) as caught:
            family_usb.read_both()
        self.assertIsNone(caught.exception.__context__)
        self.storage.unmount.assert_called_once_with(self.path)

    def test_identity_and_fixed_selector(self):
        self.reject('../family.json')
        with patch.object(os, 'geteuid', return_value=0), patch.object(os, 'getuid', return_value=0):
            self.reject()
        with patch.object(os, 'getuid', return_value=1010):
            self.reject()
        for user in ('greetd', '..', '/tmp', 'name/path'):
            self.account.pw_name = user
            self.reject()
        self.storage.objects.assert_not_called()

    def test_no_unique_eligible_partition(self):
        for obj, key, value in ((self.fs, 'MountPoints', [b'/media/other\0']),
                                (self.drive, 'Removable', False), (self.drive, 'ConnectionBus', 'sata'),
                                (self.block, 'IdType', 'ext4'), (self.block, 'HintSystem', True)):
            with patch.dict(obj, {key: value}):
                self.reject()
        with patch.dict(self.objects, {self.path + '2': self.objects[self.path]}):
            self.reject()
        del self.objects[self.path][usb.BUS + '.Partition']
        self.reject()
        self.storage.mount.assert_not_called()
        self.storage.unmount.assert_not_called()

    def test_invalid_files_are_closed_and_unmounted(self):
        self.reject('relay')
        for size in (0, 4097):
            self.file.write_bytes(b'x' * size)
            self.reject()
        self.file.unlink()
        other = self.root / 'other'
        other.write_bytes(b'private')
        self.file.symlink_to(other)
        self.reject()
        self.file.unlink()
        os.link(other, self.file)
        self.reject()
        self.file.unlink()
        os.mkfifo(self.file)
        self.reject()
        self.file.unlink()
        self.file.mkdir()
        self.reject()
        self.assertEqual(self.storage.unmount.call_count, 7)

    def test_file_replaced_during_read(self):
        read = os.read

        def replace_file(fd, size):
            data = read(fd, size)
            self.file.unlink()
            self.file.write_bytes(data)
            return data

        with patch.object(os, 'read', side_effect=replace_file):
            self.reject()
        self.storage.unmount.assert_called_once_with(self.path)

    def test_wrong_device_number(self):
        self.number += 1
        self.block['DeviceNumber'] = self.number
        self.table = self.mountinfo()
        self.reject()
        self.storage.unmount.assert_called_once_with(self.path)

    def test_mount_guard(self):
        line = self.table
        for flag in usb.FLAGS:
            self.table = line.replace(flag.encode(), b'rw')
            self.reject()
        self.table = line + line.replace(b'Disk ', b'Disk/inside ')
        self.reject()
        self.table = line
        self.account.pw_name = 'different'
        self.reject()
        self.account.pw_name = 'owner'
        moved = self.root / 'elsewhere'
        self.point.rename(moved)
        self.point.symlink_to(moved)
        self.reject()
        self.assertEqual(self.storage.unmount.call_count, 7)

    def test_device_swap_before_or_after_read(self):
        for when in (2, 3):
            self.fs['MountPoints'] = []
            self.storage.objects.reset_mock()
            def snapshot():
                if self.storage.objects.call_count == when:
                    self.drive['TimeDetected'] += 1
                return self.objects
            self.storage.objects.side_effect = snapshot
            self.reject()
        self.storage.unmount.assert_not_called()

    def test_replaced_mount_is_left_alone(self):
        family_usb.open.side_effect = [io.BytesIO(self.table), io.BytesIO(b'1' + self.table)]
        self.reject()
        self.storage.unmount.assert_not_called()

    def test_no_data_returned_if_unmount_fails(self):
        self.storage.unmount.side_effect = RuntimeError('private path')
        self.reject()
        self.storage.unmount.assert_called_once_with(self.path)


if __name__ == '__main__':
    unittest.main()
