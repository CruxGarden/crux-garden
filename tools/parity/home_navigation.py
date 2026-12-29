"""Collect observations from an installed Qt Home using a disposable API profile."""
import json
import os
from pathlib import Path
import sys
import tempfile
from probes import run


def observe(work):
    kit, native, stage = work / 'kit', work / 'native', work / 'installed'
    run('apps/home-desktop/source-kit', kit, '--home-service')
    qt = Path(os.environ['QT_HOST'])
    run(qt / 'bin/qt-cmake', '-G', 'Ninja', '-S', kit / 'src/apps/home-desktop',
        '-B', native, f'-DKIT={kit}/src', '-DCMAKE_BUILD_TYPE=Release')
    run('cmake', '--build', native, '--target', 'crux-home', '--parallel', '4')
    run('cmake', '--install', native, '--prefix', stage)
    binary = stage / 'Crux Garden Home.app/Contents/MacOS/Crux Garden Home'
    output = run(binary, '--check-home-navigation', QT_QPA_PLATFORM='offscreen',
                 QT_QUICK_BACKEND='software', DYLD_FRAMEWORK_PATH=str(qt / 'lib'))
    report, = [json.loads(line) for line in output.splitlines() if line.startswith('{')]
    projects = run(binary, '--check-home-navigation', '--check-builder', '--ai-off', '--silent',
                   QT_QPA_PLATFORM='offscreen', QT_QUICK_BACKEND='software', DYLD_FRAMEWORK_PATH=str(qt / 'lib'))
    created, = [json.loads(line) for line in projects.splitlines() if line.startswith('{')]
    return {**report, **created}


if __name__ == '__main__':
    request = json.load(sys.stdin)
    with tempfile.TemporaryDirectory() as scratch:
        data = observe(Path(scratch))
        print(json.dumps({name: data[name] for name in request['tests']}))
