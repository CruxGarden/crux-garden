"""Unprivileged checks for the isolated two-TV network driver."""
from contextlib import ExitStack
from pathlib import Path
import sys
import unittest
from unittest.mock import Mock, call, patch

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

    def test_direct_route_has_no_operator_or_host_network(self):
        with patch.object(driver, 'Sandbox') as sandbox, \
                patch.object(driver, 'TV') as tv, patch.object(driver, 'run') as run, \
                patch.object(driver, 'callback') as callback, \
                patch.object(driver.subprocess, 'Popen') as service, ExitStack() as cleanup:
            router, left, right = [Mock(ns=str(i), container=str(i)*64) for i in range(3)]
            sandbox.side_effect = [router, left, right]
            router.ip.return_value = ''
            left.ip.return_value = 'src 198.18.70.2'
            right.ip.return_value = 'src 198.18.71.2'
            homes = driver.DirectHomes(cleanup)
            self.assertEqual(homes.addresses, ['198.18.70.2', '198.18.71.2'])
            with patch.object(homes, 'forward') as restore:
                homes.visit('/fixture', blocked=True)
                homes.visit('/fixture', blocked=False)
                self.assertEqual(restore.call_args_list, [call(True), call(True)])
            service.assert_not_called()
            callback.assert_called_once()
            self.assertEqual(tv.call_count, 6)
            for request, endpoint in zip(tv.call_args_list, [left, right] * 3):
                args = request.kwargs['prefix']
                self.assertEqual(args[args.index('--network') + 1], 'container:' + endpoint.container)
                self.assertEqual(args[args.index('--cap-drop') + 1], 'ALL')
                self.assertEqual([arg for arg in args if arg.endswith(':ro')], ['/fixture:/assets:ro'])
                self.assertEqual(args[-1], '/src/build/check-tv-remote')
                self.assertIn('CG_TV_TEST_ROUTED=1', args)
                if 'CG_TV_TEST_DIRECT_HOME=/contact' in args:
                    profiles = [arg for arg in args if arg.endswith(':/contact:rw')]
                    self.assertEqual(len(profiles), 1)
                    self.assertEqual(Path(profiles[0].split(':')[0]).name,
                                     'a' if endpoint is left else 'b')
                self.assertFalse(any('CG_TV_' in arg and arg not in
                                     ('CG_TV_TEST_DIRECT_HOME=/contact', 'CG_TV_TEST_ROUTED=1')
                                     for arg in args))
            mounts = [[arg for arg in req.kwargs['prefix'] if arg.endswith(':/contact:rw')]
                      for req in tv.call_args_list]
            self.assertEqual(mounts[:2], [[], []])
            self.assertNotEqual(mounts[2], mounts[3])
            self.assertEqual(mounts[2:4], mounts[4:])
            self.assertEqual([c.kwargs['blocked'] for c in run.call_args_list], [True, False])
            self.assertTrue(all(c.kwargs['direct'] for c in run.call_args_list))

    def test_each_gateway_allows_media_and_only_operator_tcp_from_its_tv(self):
        with patch.object(driver, 'Sandbox') as sandbox, \
                patch.object(driver.subprocess, 'Popen') as service, \
                patch.dict(driver.os.environ, CG_TV_STUN_BIN=__file__), ExitStack() as cleanup:
            router, first, second, left, right = [Mock(ns=str(index), container='0'*64)
                                                  for index in range(5)]
            sandbox.side_effect = [router, first, second, left, right]
            router.ip.return_value = ''
            for node, ip in ((first, '192.168.1.2'), (second, '192.168.1.2'),
                             (left, '198.18.0.2'), (right, '198.18.1.2')):
                node.ip.return_value = 'src ' + ip
            child = service.return_value.__enter__.return_value
            child.stdout.readline.return_value = 'ready\n'
            pair = driver.TranslatedHomes(cleanup)
            self.assertEqual(pair.environment()['CG_TV_TEST_NAT'], '1')
            self.assertEqual(service.call_count, 2)
            operator = service.call_args.args[0]
            self.assertIn(pair.environment()['CG_TV_SERVICES'] + ':/services:ro', operator)
            self.assertEqual(operator[-1], 'operator')
            self.assertIn('container:' + router.container, operator)
            child.stdin.write.assert_called_once_with('["198.18.0.2", "198.18.1.2"]\n')
            for gateway, address in ((left, '198.18.0.2'), (right, '198.18.1.2')):
                rules = gateway.firewall.call_args_list
                self.assertEqual(rules, [
                    call('-P', 'FORWARD', 'DROP'),
                    call('-A', 'INPUT', '-i', 'eth0', '-p', 'udp', '-j', 'DROP'),
                    call('-A', 'FORWARD', '-i', 'lan', '-o', 'eth0', '-s', '192.168.1.2',
                         '-p', 'udp', '-j', 'ACCEPT'),
                    call('-A', 'FORWARD', '-i', 'eth0', '-o', 'lan', '-d', '192.168.1.2',
                         '-p', 'udp', '-m', 'conntrack', '--ctstate', 'ESTABLISHED', '-j', 'ACCEPT'),
                    call('-A', 'FORWARD', '-i', 'lan', '-o', 'eth0', '-s', '192.168.1.2', '-d', '198.18.2.1',
                         '-p', 'tcp', '-m', 'multiport', '--dports', '8443,5349', '-j', 'ACCEPT'),
                    call('-A', 'FORWARD', '-i', 'eth0', '-o', 'lan', '-s', '198.18.2.1', '-d', '192.168.1.2',
                         '-p', 'tcp', '-m', 'conntrack', '--ctstate', 'ESTABLISHED', '-j', 'ACCEPT'),
                    call('-t', 'nat', '-A', 'POSTROUTING', '-s', '192.168.1.2', '-o', 'eth0',
                         '-j', 'SNAT', '--to-source', address),
                ])
            for enabled, policy in ((False, 'DROP'), (True, 'ACCEPT')):
                router.firewall.return_value = '-P FORWARD ' + policy
                pair.forward(enabled)
                router.firewall.assert_any_call('-P', 'FORWARD', policy)
            router.firewall.return_value = '-P FORWARD ACCEPT'
            with self.assertRaisesRegex(RuntimeError, 'forwarding rules'):
                pair.forward(False)

    def test_lost_namespace_rejects_firewall_changes(self):
        box = driver.Sandbox.__new__(driver.Sandbox)
        box.ns = 'net:[123]'
        box.pid = '123'
        with patch.object(driver, 'output', return_value='net:[456]') as command:
            with self.assertRaisesRegex(RuntimeError, 'Lost the fixture'):
                box.firewall('-P', 'FORWARD', 'DROP')
            command.assert_called_once_with('sudo', '-n', '/usr/bin/readlink', '/proc/123/ns/net')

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
