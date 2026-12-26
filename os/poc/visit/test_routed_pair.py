"""Unprivileged checks for the isolated two-TV network driver."""
from contextlib import ExitStack
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import routed_pair as driver


class RouterTest(unittest.TestCase):
    def test_reject_host_before_running_ip(self):
        with patch.object(driver, 'output', side_effect=['a'*64, '123', 'net:[123]']) as command, \
                patch.object(driver.os, 'readlink', return_value='net:[123]'), \
                patch.object(driver.subprocess, 'run'), ExitStack() as cleanup:
            with self.assertRaisesRegex(RuntimeError, 'isolated'):
                driver.Sandbox(cleanup)
            self.assertEqual(command.call_count, 3)

    def test_block_both_directions_until_callback(self):
        with patch.object(driver, 'Sandbox') as sandbox:
            lan = driver.Households.__new__(driver.Households)
            lan.router = sandbox()
            lan.addresses = ['192.168.76.2', '192.168.77.2']
            lan.blocked = False
            dropped = set()

            def route(*args):
                if args[1] in ('add', 'del'):
                    self.assertEqual(args[2], 'blackhole')
                    change = dropped.add if args[1] == 'add' else dropped.remove
                    change(args[-1])
                elif args[1] == 'get':
                    return 'dev home' + str(lan.addresses.index(args[-1]))
                else:
                    return 'blackhole ' + args[-1] if args[-1] in dropped else ''
            lan.router.ip.side_effect = route
            for _ in range(2):
                lan.forward(False)
                self.assertEqual(dropped, {a + '/32' for a in lan.addresses})
            lan.forward(True)
            self.assertFalse(dropped)


if __name__ == '__main__':
    unittest.main()
