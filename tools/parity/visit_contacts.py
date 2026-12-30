"""Observe per-device contact state and native TLS interoperability offscreen."""
import json
import os
from pathlib import Path
import sys
import tempfile

from probes import run


def qt_environment():
    # Compile the real exchange and the Home child-process controller. Neither
    # harness reads a real contact, opens a window or needs multimedia devices.
    qt = Path(os.environ['QT_HOST']).resolve()
    env = {'QT_PLUGIN_PATH': str(qt / 'plugins')}
    if sys.platform == 'darwin':
        openssl = Path(os.environ.get('OPENSSL_ROOT_DIR', '/opt/homebrew/opt/openssl@3'))
        # macOS clears DYLD_* when the Swift check runs through /bin/bash.
        # The meeting fixtures use this root to restore Qt's OpenSSL backend.
        env['OPENSSL_ROOT_DIR'] = str(openssl)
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
    return flags, env


def compile_check(directory, source, flags):
    binary = Path(directory) / Path(source).stem
    run(os.environ.get('CXX', 'c++'), '-std=c++20', source, '-o', binary, *flags)
    return binary


def media(target):
    commands = {
        'ios->desktop': ['bash', 'apps/home-ios/tests/meeting-check.sh'],
        'android->desktop': [sys.executable, '-B', 'apps/home-android/tests/check-meeting.py'],
    }
    flags, env = qt_environment()
    with tempfile.TemporaryDirectory() as scratch:
        binary = compile_check(scratch, 'os/poc/visit/ExchangeCheck.cpp', flags)
        output = run(*commands[target], CG_TV_CALL_EXCHANGE=str(binary), **env)
        marker = '# VISIT_PAIR_MEDIA '
        row, = [line for line in output.splitlines() if line.startswith(marker)]
        return json.loads(row[len(marker):])


def desktop():
    flags, env = qt_environment()
    with tempfile.TemporaryDirectory() as scratch:
        run(compile_check(scratch, 'apps/home-desktop/tests/TvClientsCheck.cpp', flags), **env)
        binary = compile_check(scratch, 'os/poc/visit/ExchangeCheck.cpp', flags)
        result = run(binary, **env)
        signaling = run(
            'node', '--test', '--test-reporter=tap',
            '--test-name-pattern=paired TVs verify the ring|three TVs visit each approved peer',
            'os/poc/visit/ExchangeMeeting.test.cjs',
            CG_TV_CALL_EXCHANGE=str(binary), **env,
        )
        roles = [line.split()[-1] for line in signaling.splitlines()
                 if line.startswith('# ASSISTED_ROLE ')]
        return result, roles


def contacts(target):
    if target == 'desktop':
        output, roles = desktop()
    elif target == 'android':
        output = run('bash', 'apps/home-android/tests/check-visits')
    elif target == 'ios':
        output = run('bash', 'apps/home-ios/tests/visit-check.sh')
    else:
        raise ValueError('Unsupported contacts target')
    row, = [s for s in output.splitlines() if s.startswith('DIRECT_CONTACTS ')]
    counts = [int(number) for number in row.split()[1:]]
    if target != 'desktop':
        output = run('bash', f'apps/home-{target}/tests/meeting-check.sh')
        row, = [s for s in output.splitlines() if s.startswith('ASSISTED_VISITS ')]
        roles = row.split()[1:]
    return {'direct-contacts': counts, 'assisted-signaling': roles}


if __name__ == '__main__':
    request = json.load(sys.stdin)
    if (request['feature'] == 'assisted-visits' and request['level'] == 'pair'
            and request['tests'] == ['phone-tv-media']):
        print(json.dumps({'phone-tv-media': media(request['target'])}))
    elif request['feature'] != 'garden-visits':
        raise ValueError('Unexpected feature')
    elif request['level'] == 'logic':
        if request['tests'] != ['direct-contacts', 'assisted-signaling']:
            raise ValueError('Unexpected contact checks')
        print(json.dumps(contacts(request['target'])))
    elif (request['level'] == 'pair' and request['tests'] == ['mobile-transport']
          and request['target'] == 'ios->android'):
        output = run(sys.executable, '-B', 'apps/home-ios/tests/visit-cross.py')
        hosts = {'swift-visit-cross': 'ios', 'visit-cross': 'android'}
        print(json.dumps({'mobile-transport': [hosts[line.split()[0]] for line in output.splitlines()
                                              if line.endswith('verified pins and exchanged frames')]}))
    else:
        raise ValueError('Unexpected visit checks')
