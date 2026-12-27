"""Linux CI only. Two homes and a router with no uplink or published ports."""
import contextlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile

sys.path.insert(0, str(Path(__file__).resolve().parent))
from check_pair import TV, callback, direct_home, run, run_contact


def output(*args):
    return subprocess.check_output(args, text=True, timeout=20).strip()


class Sandbox:
    """Only enter fresh Docker network namespaces, never the runner's network."""

    def __init__(self, stack, *, router=False):
        self.container = output(
            'docker', 'run', '-d', '--rm', '--network', 'none', '--cap-drop', 'ALL',
            '--sysctl', 'net.ipv6.conf.default.disable_ipv6=1',
            '--sysctl', 'net.ipv6.conf.all.disable_ipv6=1',
            '--sysctl', f'net.ipv4.ip_forward={int(router)}',
            '--entrypoint', '/usr/bin/sleep', 'visit-fixture', '600')
        if not re.fullmatch('[0-9a-f]{64}', self.container):
            raise RuntimeError('Unexpected sandbox id')
        stack.callback(subprocess.run, ['docker', 'stop', '-t', '1', self.container],
                       stdout=subprocess.DEVNULL, timeout=15)
        self.pid = output('docker', 'inspect', '--format', '{{.State.Pid}}', self.container)
        if not re.fullmatch('[1-9][0-9]*', self.pid) or self.pid == '1':
            raise RuntimeError('Missing sandbox process')
        self.ns = self.network_id()
        if self.ns == os.readlink('/proc/self/ns/net'):
            raise RuntimeError('Sandbox must be isolated')
        links = self.ip('-o', 'link', 'show')
        if not links.startswith('1: lo:') or '\n' in links:
            raise RuntimeError('Unexpected sandbox interface')

    def network_id(self):
        ns = output('sudo', '-n', '/usr/bin/readlink', f'/proc/{self.pid}/ns/net')
        if not re.fullmatch(r'net:\[[0-9]+\]', ns):
            raise RuntimeError('Missing network namespace')
        return ns

    def ip(self, *args):
        return self._inside('/usr/sbin/ip', *args)

    def firewall(self, *args):
        return self._inside('/usr/sbin/iptables', '-w', '5', *args)

    def _inside(self, program, *args):
        if self.network_id() != self.ns:
            raise RuntimeError('Lost the fixture network')
        return output('sudo', '-n', 'nsenter', '--target', self.pid, '--net',
                      '--', program, *args)


def attach(router, link, endpoint, prefix):
    gateway, client = prefix + '1', prefix + '2'
    router.ip('link', 'add', link, 'type', 'veth', 'peer', 'name', 'eth0', 'netns', endpoint.pid)
    router.ip('addr', 'add', gateway + '/24', 'dev', link)
    router.ip('link', 'set', link, 'up')
    endpoint.ip('addr', 'add', client + '/24', 'dev', 'eth0')
    endpoint.ip('link', 'set', 'eth0', 'up')
    endpoint.ip('route', 'add', 'default', 'via', gateway, 'dev', 'eth0')
    if 'src ' + client not in endpoint.ip('route', 'get', '192.0.2.1'):
        raise RuntimeError('Missing route through the fixture gateway')
    return client


class Households:
    translated = False
    subnets = ('192.168.76.', '192.168.77.')

    def __init__(self, stack):
        self.router = Sandbox(stack, router=True)
        self.tvs = [Sandbox(stack), Sandbox(stack)]
        edges = [Sandbox(stack, router=True) for _ in self.tvs] if self.translated else []
        nodes = [self.router, *self.tvs, *edges]
        if len({node.ns for node in nodes}) != len(nodes):
            raise RuntimeError('Each household needs its own network')
        self.blocked = False
        self.addresses = []
        for index, tv in enumerate(self.tvs):
            link = f'home{index}'
            if self.translated:
                edge = edges[index]
                outside = attach(self.router, link, edge, f'198.18.{index}.')
                # Both homes have the same private numbering. A host
                # candidate can only reach the sending TV, never its peer.
                inside = attach(edge, 'lan', tv, '192.168.1.')
                configure_gateway(edge, inside, outside)
                self.addresses.append(outside)
            else:
                self.addresses.append(attach(self.router, link, tv, self.subnets[index]))
        if self.router.ip('route', 'show', 'default'):
            raise RuntimeError('Test router must have no uplink')

    def environment(self):
        return {f'CG_TV_LAN_{index}': tv.container for index, tv in enumerate(self.tvs)}

    def forward(self, enabled):
        block = not enabled
        if self.blocked != block:
            for address in self.addresses:
                self.router.ip('route', 'del' if enabled else 'add', 'blackhole', address + '/32')
            self.blocked = block
        for index, address in enumerate(self.addresses):
            route = self.router.ip('-4', 'route', 'show', 'type', 'blackhole', 'exact', address + '/32')
            if enabled:
                if route or f'dev home{index}' not in self.router.ip('route', 'get', address):
                    raise RuntimeError('Could not restore direct route')
            elif not route.startswith('blackhole ' + address):
                raise RuntimeError('Direct route was not blocked')


class DirectHomes(Households):
    # The synthetic routed client accepts only these two benchmark hosts.
    # Never run an operator, DNS, STUN, TURN or proxy in these namespaces.
    subnets = ('198.18.70.', '198.18.71.')

    def visit(self, assets, blocked):
        with contextlib.ExitStack() as stack:
            self.forward(True)
            homes = None
            if not blocked:
                base = Path(stack.enter_context(tempfile.TemporaryDirectory()))
                homes = [direct_home(base, slot) for slot in ('a', 'b')]

            def start(index):
                tv = self.tvs[index]
                prefix = [
                    'docker', 'run', '--rm', '--init', '--log-driver', 'none', '-i',
                    '--network', 'container:' + tv.container, '--cap-drop', 'ALL',
                    '--user', f'{os.getuid()}:{os.getgid()}', '--shm-size=512m',
                    '-v', str(assets) + ':/assets:ro',
                    '-e', 'QT_QPA_PLATFORM=offscreen', '-e', 'QT_QUICK_BACKEND=software',
                    '-e', 'QT_FORCE_STDERR_LOGGING=1', '-e', 'QT_LOGGING_RULES=*.info=true',
                    '-e', 'HOME=/tmp',
                ]
                if homes:
                    prefix.extend(['-v', str(homes[index]) + ':/contact:rw',
                                   '-e', 'CG_TV_TEST_DIRECT_HOME=/contact'])
                prefix.extend(['-e', 'CG_TV_TEST_ROUTED=1',
                               '--entrypoint', '/src/build/check-tv-remote'])
                client = TV('visit-fixture', '/assets', prefix=prefix)
                stack.enter_context(contextlib.closing(client))
                client.wait(lambda d: bool(d.get('buttons')), 'direct TV startup')
                return client

            run(start(0), start(1), direct=True, blocked=blocked, networks=self, homes=homes)
            if homes:
                callback(start(0), start(1))


def configure_gateway(edge, inside, outside):
    # Outbound UDP, operator TCP and stateful replies. No port forwards or static
    # inbound mapping. The outer router has no route to the private LAN.
    edge.firewall('-P', 'FORWARD', 'DROP')
    # A peer can send its first ICE check before this TV sends one back.
    # Drop unsolicited WAN datagrams destined for the gateway itself. An
    # accepted local packet would reserve the reverse tuple in conntrack
    # and make SNAT pick a different port from the one learned via STUN.
    # Replies to a TV's existing mapping take FORWARD, never INPUT.
    edge.firewall('-A', 'INPUT', '-i', 'eth0', '-p', 'udp', '-j', 'DROP')
    edge.firewall('-A', 'FORWARD', '-i', 'lan', '-o', 'eth0', '-s', inside, '-p', 'udp', '-j', 'ACCEPT')
    edge.firewall('-A', 'FORWARD', '-i', 'eth0', '-o', 'lan', '-d', inside, '-p', 'udp',
                  '-m', 'conntrack', '--ctstate', 'ESTABLISHED', '-j', 'ACCEPT')
    edge.firewall('-A', 'FORWARD', '-i', 'lan', '-o', 'eth0', '-s', inside, '-d', '198.18.2.1',
                  '-p', 'tcp', '-m', 'multiport', '--dports', '8443,5349', '-j', 'ACCEPT')
    edge.firewall('-A', 'FORWARD', '-i', 'eth0', '-o', 'lan', '-s', '198.18.2.1', '-d', inside,
                  '-p', 'tcp', '-m', 'conntrack', '--ctstate', 'ESTABLISHED', '-j', 'ACCEPT')
    edge.firewall('-t', 'nat', '-A', 'POSTROUTING', '-s', inside, '-o', 'eth0',
                  '-j', 'SNAT', '--to-source', outside)


class TranslatedHomes(Households):
    translated = True

    def __init__(self, stack):
        super().__init__(stack)
        self.router.ip('addr', 'add', '198.18.2.1/32', 'dev', 'lo')
        # Use the same supervised lookup service as the private pilot. Only
        # the two outside addresses are permitted to request their mappings.
        helper = Path(os.environ['CG_TV_STUN_BIN']).resolve(strict=True)
        server = stack.enter_context(subprocess.Popen([
            'docker', 'run', '--rm', '-i', '--network', 'container:' + self.router.container,
            '--user', f'{os.getuid()}:{os.getgid()}', '--cap-drop', 'ALL', '--read-only',
            '-v', str(helper) + ':/tmp/tv-stun:ro', '--entrypoint', '/tmp/tv-stun',
            'visit-fixture', '-listen', '198.18.2.1:3478', '-pilot',
        ], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True))
        stack.callback(server.stdin.close)
        server.stdin.write(json.dumps(self.addresses) + '\n')
        server.stdin.flush()
        if server.stdout.readline() != 'ready\n':
            raise RuntimeError('Private TV address lookup did not start')

        # Never mount either service socket in the TVs. Keep the test driver
        # on its own channel so remote keys are still usable during an outage.
        self.services = stack.enter_context(tempfile.TemporaryDirectory(dir='/tmp'))
        proxy = stack.enter_context(subprocess.Popen([
            'docker', 'run', '--rm', '-i', '--network', 'container:' + self.router.container,
            '--user', f'{os.getuid()}:{os.getgid()}', '--cap-drop', 'ALL', '--read-only',
            '-v', self.services + ':/services:ro', '--entrypoint', 'node',
            'visit-fixture', 'os/poc/visit/routed-menu.cjs', 'operator',
        ], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True))
        stack.callback(proxy.stdin.close)
        if proxy.stdout.readline() != 'ready\n':
            raise RuntimeError('Private TV meeting and relay bridge did not start')

    def environment(self):
        return dict(super().environment(), CG_TV_TEST_NAT='1', CG_TV_SERVICES=self.services)

    def forward(self, enabled):
        # Keep STUN, meeting and relay services reachable throughout. Only
        # traffic from one gateway to the other is dropped.
        policy = 'ACCEPT' if enabled else 'DROP'
        self.router.firewall('-P', 'FORWARD', policy)
        if self.router.firewall('-S', 'FORWARD') != '-P FORWARD ' + policy:
            raise RuntimeError('Unexpected forwarding rules in the test router')


def main(source, topology):
    if sys.platform != 'linux' or 'CRUX_OS_SESSION' in os.environ or os.getuid() == 0:
        raise RuntimeError('Requires an unprivileged Linux fixture runner')
    with contextlib.ExitStack() as stack:
        networks = topology(stack)
        assets = Path(stack.enter_context(tempfile.TemporaryDirectory())).resolve()
        for name in ('visit.html', 'visit.css', 'face.ttf'):
            shutil.copyfile(source / name, assets / name)
        probe = Path(__file__).with_name('pair-probe.js').read_bytes()
        (assets / 'visit.js').write_bytes(probe + b'\n' + (source / 'visit.js').read_bytes())
        if isinstance(networks, DirectHomes):
            networks.visit(assets, blocked=True)
            print('PASS: isolated router blocked direct visit, no assistance or capture', flush=True)
            networks.visit(assets, blocked=False)
            print('PASS: two routed TVs without operator, mutual save, restart, audio and video callback', flush=True)
            return
        run_contact(None, assets, stack, 'remote-relay', networks)
        path = 'two stateful NAT gateways and pilot STUN' if networks.translated else 'separate subnets'
        print('PASS:', path, 'restart and direct callback, relay grants retired', flush=True)


if __name__ == '__main__':
    main(Path(sys.argv[1]), DirectHomes)
    main(Path(sys.argv[1]), Households)
    main(Path(sys.argv[1]), TranslatedHomes)
