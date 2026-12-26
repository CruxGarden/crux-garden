"""Linux CI only. Two homes and a router with no uplink or published ports."""
import contextlib
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile

sys.path.insert(0, str(Path(__file__).resolve().parent))
from check_pair import run_contact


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
        if self.network_id() != self.ns:
            raise RuntimeError('Lost the fixture network')
        return output('sudo', '-n', 'nsenter', '--target', self.pid, '--net',
                      '--', '/usr/sbin/ip', *args)


class Households:
    def __init__(self, stack):
        self.router = Sandbox(stack, router=True)
        self.tvs = [Sandbox(stack), Sandbox(stack)]
        if len({self.router.ns, *(tv.ns for tv in self.tvs)}) != 3:
            raise RuntimeError('Each household needs its own network')
        self.blocked = False
        self.addresses = []
        for index, tv in enumerate(self.tvs):
            subnet = f'192.168.{76 + index}.'
            gateway, client = subnet + '1', subnet + '2'
            self.addresses.append(client)
            link = f'home{index}'
            self.router.ip('link', 'add', link, 'type', 'veth', 'peer',
                           'name', 'eth0', 'netns', tv.pid)
            self.router.ip('addr', 'add', gateway + '/24', 'dev', link)
            self.router.ip('link', 'set', link, 'up')
            tv.ip('addr', 'add', client + '/24', 'dev', 'eth0')
            tv.ip('link', 'set', 'eth0', 'up')
            tv.ip('route', 'add', 'default', 'via', gateway, 'dev', 'eth0')
            if 'src ' + client not in tv.ip('route', 'get', '192.0.2.1'):
                raise RuntimeError('TV has no route through its gateway')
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


def main(source):
    if sys.platform != 'linux' or 'CRUX_OS_SESSION' in os.environ or os.getuid() == 0:
        raise RuntimeError('Requires an unprivileged Linux fixture runner')
    with contextlib.ExitStack() as stack:
        networks = Households(stack)
        assets = Path(stack.enter_context(tempfile.TemporaryDirectory())).resolve()
        for name in ('visit.html', 'visit.css', 'face.ttf'):
            shutil.copyfile(source / name, assets / name)
        probe = Path(__file__).with_name('pair-probe.js').read_bytes()
        (assets / 'visit.js').write_bytes(probe + b'\n' + (source / 'visit.js').read_bytes())
        run_contact(None, assets, stack, 'remote-relay', networks)
        print('PASS: separate subnets, restart and direct callback, relay grants retired')


if __name__ == '__main__':
    main(Path(sys.argv[1]))
