"""Exercise the device helper without a bus, privileges or attached media."""

import importlib.util
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch

spec = importlib.util.spec_from_file_location('crux_usb', Path(__file__).with_name('usb.py'))
usb = importlib.util.module_from_spec(spec)
spec.loader.exec_module(usb)


class UsbTest(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.directory = Path(tmp.name)
        self.path = usb.ROOT + '/block_devices/sdb1'
        self.drive = {'TimeDetected': 41, 'TimeMediaDetected': 43, 'ConnectionBus': 'usb',
                      'Removable': True, 'MediaAvailable': True}
        self.block = {'Drive': '/drive', 'Device': b'/dev/sdb1\0',
                      'DeviceNumber': os.makedev(8, 17), 'Size': 32000000000,
                      'IdUUID': 'private-serial', 'IdUsage': 'filesystem', 'IdType': 'exfat',
                      'HintSystem': False, 'HintIgnore': False, 'Configuration': [],
                      'IdLabel': 'Bloom\n\u202eDisk'}
        self.fs = {'MountPoints': []}
        objects = {self.path: {usb.BUS + '.Block': self.block, usb.FS: self.fs},
                   '/drive': {usb.BUS + '.Drive': self.drive}}
        self.storage = Mock()
        self.storage.objects.return_value = objects
        self.point = '/run/media/greetd/Blue Disk'
        self.stamp = 'original'
        self.storage.mount.side_effect = self.mount
        self.storage.unmount.side_effect = lambda _: self.fs.update(MountPoints=[])
        self.picker = usb.Picker(self.storage, self.directory, self.record)

    def mount(self, path):
        self.assertEqual(path, self.path)
        self.fs['MountPoints'] = [os.fsencode(self.point) + b'\0']
        return self.point

    def record(self, point, number):
        self.assertEqual(point, self.point)
        self.assertEqual(number, self.block['DeviceNumber'])
        return self.stamp

    def key(self):
        return self.picker.run('')['drives'][0]['key']

    def test_explicit_mount_and_close_across_home_restart(self):
        scan = self.picker.run('')
        self.assertEqual(scan['drives'][0]['name'], 'BloomDisk · exFAT · 32.0 GB · sdb1')
        self.assertNotIn('private-serial', json.dumps(scan))
        self.storage.mount.assert_not_called()
        key = self.key()
        result = self.picker.run(key)
        self.assertTrue(result['drives'][0]['opened'])
        self.assertNotIn('/run/', json.dumps(result))
        self.assertNotIn('private-serial', next(self.directory.iterdir()).read_text())
        self.assertEqual(self.picker.run(key)['message'], usb.CHANGED)
        self.storage.unmount.assert_not_called()
        other = usb.Picker(self.storage, self.directory, self.record)
        close = other.run(self.key())
        self.assertFalse(close['drives'][0]['opened'])
        self.storage.unmount.assert_called_once_with(self.path)
        self.assertFalse(list(self.directory.iterdir()))

    def test_only_ordinary_usb_filesystems(self):
        key = self.key()
        for what, changes in [
            (self.drive, {'ConnectionBus': 'ata', 'Removable': False, 'MediaAvailable': False}),
            (self.block, {'HintSystem': True, 'HintIgnore': True, 'IdUUID': '', 'IdUsage': 'crypto',
                          'Configuration': [('fstab', {})], 'Device': b'/dev/loop3\0', 'IdType': 'ext4'}),
            (self.fs, {'MountPoints': [b'/run/media/greetd/Other\0']}),
        ]:
            for field, value in changes.items():
                with self.subTest(field=field), patch.dict(what, {field: value}):
                    self.assertEqual(self.picker.run(key)['drives'], [])
        self.storage.mount.assert_not_called()
        self.storage.unmount.assert_not_called()

    def test_replacement_same_path_blocks_open_and_close(self):
        key = self.key()
        self.drive['TimeDetected'] += 1
        self.assertEqual(self.picker.run(key)['message'], usb.CHANGED)
        self.storage.mount.assert_not_called()
        self.picker.run(self.key())
        key = self.key()
        self.stamp = 'different'
        self.assertEqual(self.picker.run(key)['drives'], [])
        self.storage.unmount.assert_not_called()

    def test_vanished_mount_does_not_hide_another_volume(self):
        self.picker.run(self.key())
        stale = self.key()
        objects = self.storage.objects.return_value
        objects[usb.ROOT + '/block_devices/sdb2'] = {
            usb.BUS + '.Block': {**self.block, 'Device': b'/dev/sdb2\0',
                                 'DeviceNumber': os.makedev(8, 18), 'IdUUID': 'second'},
            usb.FS: {'MountPoints': []},
        }
        self.picker.record = Mock(side_effect=FileNotFoundError('gone'))
        result = self.picker.run(stale)
        self.assertEqual(result['message'], usb.CHANGED)
        self.assertEqual(len(result['drives']), 1)
        self.assertIn('sdb2', result['drives'][0]['name'])
        self.assertFalse(result['drives'][0]['opened'])
        self.assertEqual(self.picker.run('')['drives'], result['drives'])
        self.storage.mount.assert_called_once_with(self.path)
        self.storage.unmount.assert_not_called()

    def test_unreadable_receipt_blocks_disconnect(self):
        self.picker.run(self.key())
        stale = self.key()
        next(self.directory.iterdir()).write_bytes(b'\xff')
        self.assertEqual(self.picker.run(stale), {'drives': [], 'message': usb.CHANGED})
        self.storage.unmount.assert_not_called()

    def test_after_mount_recheck(self):
        def replaced(path):
            self.block['IdUUID'] = 'new'
            return self.mount(path)

        self.storage.mount.side_effect = replaced
        result = self.picker.run(self.key())
        self.assertEqual(result['drives'], [])
        self.assertIn('Could not verify', result['message'])
        self.assertFalse(list(self.directory.iterdir()))
        self.storage.unmount.assert_not_called()

    def test_busy_volume_can_be_retried(self):
        self.picker.run(self.key())
        key = self.key()
        self.storage.unmount.side_effect = PermissionError('busy')
        with self.assertRaises(PermissionError):
            self.picker.run(key)
        self.assertEqual(self.key(), key)

    def test_kernel_record_requires_matching_number_flags_and_single_mount(self):
        line = b'99 31 8:17 / /run/media/greetd/Blue\\040Disk ro,nosuid,nodev,noexec - exfat /dev/sdb1 ro\n'
        def check(table):
            return usb.mount_record(table, self.point, self.block['DeviceNumber'])

        self.assertTrue(check(line))
        for flag in usb.FLAGS:
            self.assertIsNone(check(line.replace(flag.encode(), b'rw')))
        self.assertIsNone(check(line + line))
        self.assertIsNone(check(line + line.replace(b'Disk ', b'Disk/other ')))
        self.assertIsNone(check(line.replace(b'8:17', b'8:18')))
        self.assertIsNone(check(line[:-1]))

    def test_error_display_omits_device_and_account_details(self):
        for name, text in [('DeviceBusy', 'in use'), ('NotAuthorizedCanObtain', 'Check access'),
                           ('Unknown', 'Check that')]:
            error = RuntimeError('private device path')
            error.get_dbus_name = lambda: usb.BUS + '.Error.' + name
            with patch.object(usb, 'main', side_effect=error):
                result = usb.respond()
                self.assertIn(text, result['message'])
                self.assertNotIn('private', json.dumps(result))
                self.assertEqual(result['drives'], [])

    def test_dbus_uses_fixed_noninteractive_options(self):
        storage = object.__new__(usb.Storage)
        storage.options = dict
        storage.call = Mock()
        storage.mount(self.path)
        storage.call.assert_called_once_with(self.path, usb.FS, 'Mount', {
            'auth.no_user_interaction': True, 'options': 'ro,nosuid,nodev,noexec'})
        storage.unmount(self.path)
        storage.call.assert_called_with(self.path, usb.FS, 'Unmount', {'auth.no_user_interaction': True})


if __name__ == '__main__':
    unittest.main()
