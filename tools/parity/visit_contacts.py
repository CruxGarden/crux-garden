"""Observe per-device contact state and native TLS interoperability offscreen."""
import json
import os
from pathlib import Path
import sys
import tempfile

from probes import run


def desktop():
    # Compile the real exchange and the Home child-process controller. Neither
    # harness reads a real contact, opens a window or needs multimedia devices.
    qt = Path(os.environ['QT_HOST']).resolve()
    env = {'QT_PLUGIN_PATH': str(qt / 'plugins')}
    if sys.platform == 'darwin':
        openssl = Path(os.environ.get('OPENSSL_ROOT_DIR', '/opt/homebrew/opt/openssl@3'))
        env['DYLD_LIBRARY_PATH'] = str(openssl / 'lib')
        flags = ['-F', qt / 'lib', '-Wl,-rpath,' + str(qt / 'lib'),
                 '-isystem', qt / 'lib/QtCore.framework/Headers',
                 '-isystem', qt / 'lib/QtNetwork.framework/Headers',
                 '-isystem', openssl / 'include', '-L', openssl / 'lib',
                 '-framework', 'QtCore', '-framework', 'QtNetwork', '-lcrypto']
    elif sys.platform.startswith('linux'):
        import shlex
        flags = shlex.split(run('pkg-config', '--cflags', '--libs', 'Qt6Core', 'Qt6Network', 'libcrypto'))
    else:
        raise ValueError('Use a macOS or Linux host for the TV checks')
    with tempfile.TemporaryDirectory() as scratch:
        for source in ('apps/home-desktop/tests/TvClientsCheck.cpp', 'os/poc/visit/ExchangeCheck.cpp'):
            binary = Path(scratch) / Path(source).stem
            run(os.environ.get('CXX', 'c++'), '-std=c++20', source, '-o', binary, *flags)
            result = run(binary, **env)
    return result


def contacts(target):
    if target == 'desktop':
        output = desktop()
    elif target == 'android':
        output = run('bash', 'apps/home-android/tests/check-visits')
    elif target == 'ios':
        output = run('bash', 'apps/home-ios/tests/visit-check.sh')
    else:
        raise ValueError('Unsupported contacts target')
    row, = [s for s in output.splitlines() if s.startswith('DIRECT_CONTACTS ')]
    return [int(number) for number in row.split()[1:]]


if __name__ == '__main__':
    request = json.load(sys.stdin)
    if request['feature'] != 'garden-visits':
        raise ValueError('Unexpected feature')
    if request['level'] == 'logic' and request['tests'] == ['direct-contacts']:
        print(json.dumps({'direct-contacts': contacts(request['target'])}))
    elif (request['level'] == 'pair' and request['tests'] == ['mobile-transport']
          and request['target'] == 'ios->android'):
        output = run(sys.executable, '-B', 'apps/home-ios/tests/visit-cross.py')
        hosts = {'swift-visit-cross': 'ios', 'visit-cross': 'android'}
        print(json.dumps({'mobile-transport': [hosts[line.split()[0]] for line in output.splitlines()
                                              if line.endswith('verified pins and exchanged frames')]}))
    else:
        raise ValueError('Unexpected visit checks')
