"""Check personal Files against a fresh, disposable Home service."""
import json
import os
from pathlib import Path
import sys
import tempfile
from probes import PROBES, run


def playback_positions(work, target):
    if target == 'ios':
        base = Path('apps/home-ios')
        run('swiftc', base / 'trial/PlaybackPositions.swift', base / 'tests/PlaybackPositionsCheck.swift',
            '-o', work / 'positions')
        output = run(work / 'positions')
    elif target == 'android':
        base = Path('apps/home-android')
        compiler = ['bash', os.environ['KOTLINC']] if 'KOTLINC' in os.environ else ['kotlinc']
        run(*compiler, base / 'trial/PlaybackPositions.kt', base / 'tests/PlaybackPositionsCheck.kt',
            '-include-runtime', '-d', work / 'positions.jar')
        output = run('java', '-jar', work / 'positions.jar')
    else:
        raise ValueError('Unknown phone client')
    marker = 'PLAYBACK_POSITIONS '
    result, = [json.loads(line[len(marker):]) for line in output.splitlines() if line.startswith(marker)]
    return result


def observe(work, target):
    args = []
    if target == 'ios':
        model = 'apps/home-ios/GardenNavigation.swift'
        run('xcrun', '--sdk', 'iphoneos', 'swiftc', '-target', 'arm64-apple-ios17.0', '-typecheck', model)
        run('swiftc', model, PROBES / 'files/main.swift', '-o', work / 'files')
        args = [work / 'files']
    elif target == 'android':
        compiler = ['bash', os.environ['KOTLINC']] if 'KOTLINC' in os.environ else ['kotlinc']
        run(*compiler, 'apps/home-android/GardenNavigation.kt', PROBES / 'files/Files.kt',
            '-include-runtime', '-d', work / 'files.jar')
        args = ['java', '-jar', work / 'files.jar']
    elif target != 'web':
        raise ValueError('Unknown Files client')
    # As in the household probes, build the actual owner from the prepared
    # dependencies. Reinstalling here can remove Playwright from another
    # running trial. The desktop kit still runs the full owner suite.
    run('apps/home-desktop/source-kit', work / 'kit')
    run('node', 'tools/home-runtime/build.mjs', work / 'kit/src')
    output = run('node', 'tools/parity/files.cjs', work / 'kit/src/runtime', work / 'data', target, *args)
    report, = [json.loads(line[6:]) for line in output.splitlines() if line.startswith('FILES ')]
    return report


if __name__ == '__main__':
    request = json.load(sys.stdin)
    with tempfile.TemporaryDirectory() as scratch:
        work = Path(scratch)
        data = observe(work, request['target'])
        if 'playback-positions' in request['tests']:
            data['playback-positions'] = playback_positions(work, request['target'])
        print(json.dumps({name: data[name] for name in request['tests']}))
