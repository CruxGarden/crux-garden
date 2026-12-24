"""Run one private visit using two disposable Qt Homes and simulated devices."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

from probes import run


def visit(work):
    if 'CRUX_OS_SESSION' in os.environ or sys.platform not in ('darwin', 'linux'):
        raise RuntimeError('Use a personal macOS or Linux test host')
    qt = Path(os.environ.get('QT_HOST') or os.environ['CMAKE_PREFIX_PATH']).resolve()
    if os.environ.get('HOME_VISIT_KIT'):
        kit = Path(os.environ['HOME_VISIT_KIT']).resolve(strict=True)
    else:
        run('apps/home-desktop/source-kit', work / 'kit', '--home-service')
        kit = work / 'kit/src'
    build = work / 'qt'
    options = []
    if sys.platform == 'darwin':
        # An Intel CMake under Rosetta can otherwise produce a translated UI
        # controlling an arm64 service. Match the actual package target.
        cpu = run('node', '-p', 'process.arch').strip()
        arch = {'arm64': 'arm64', 'x64': 'x86_64'}[cpu]
        options.append(f'-DCMAKE_OSX_ARCHITECTURES={arch}')
    run('cmake', '-G', 'Ninja', '-S', 'apps/home-desktop', '-B', build,
        f'-DKIT={kit}', f'-DCMAKE_PREFIX_PATH={qt}', '-DHOME_VISIT_PAIR_CHECK=ON',
        '-DCMAKE_BUILD_TYPE=Release', *options)
    run('cmake', '--build', build, '--target', 'crux-home', '--parallel', '3')
    install = subprocess.run(['cmake', '--install', build, '--prefix', work / 'blocked'],
                             capture_output=True, text=True, timeout=15)
    if not install.returncode or 'Never install the two-Home test fixture' not in install.stderr:
        raise RuntimeError('Expected the test-only install guard')
    if sys.platform == 'darwin':
        contents = build / 'Crux Garden Home.app/Contents'
        binary = contents / 'MacOS/Crux Garden Home'
        files = contents / 'Resources/files'
    else:
        binary = build / 'crux-home'
        files = work / 'lib/crux-home/files'
    shutil.copytree(kit / 'runtime', files)
    if sys.platform == 'darwin':
        (files / 'node').symlink_to(shutil.which('node'))
        for item in [binary, build / 'plasma/qml/Crux/Plasma/libplasmanative.dylib',
                     files / f'node_modules/better-sqlite3/prebuilds/darwin-{cpu}.node']:
            run('lipo', item, '-verify_arch', arch)
    guard = subprocess.run([binary, '--check-home-navigation', '--check-companions',
                            '--ai-off', '--silent'], env={'QT_QPA_PLATFORM': 'offscreen'},
                           capture_output=True, timeout=15)
    if guard.returncode != 40:
        raise RuntimeError('Expected the test-only launch guard')
    output = run('node', 'tools/home-runtime/check-visit-pair.cjs', binary, timeout=245,
                 QML_IMPORT_PATH=f'{build}/plasma/qml:{qt}/qml',
                 QT_QPA_PLATFORM_PLUGIN_PATH=f'{qt}/plugins/platforms', DEBUG='', NODE_DEBUG='')
    rows = [line[10:] for line in output.splitlines() if line.startswith('HOME_PAIR ')]
    if len(rows) != 1:
        raise RuntimeError('Expected one two-Home observation')
    return json.loads(rows[0])


if __name__ == '__main__':
    if json.load(sys.stdin) != dict(feature='home-visits', level='ui', target='desktop',
                                    tests=['personal-call']):
        raise ValueError('Unexpected visit check')
    with tempfile.TemporaryDirectory(prefix='home-visit-') as scratch:
        print(json.dumps({'personal-call': visit(Path(scratch))}))
