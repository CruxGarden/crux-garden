"""Fresh builds only. Adapters return observations, never self-reported passes."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[2]
PROBES = Path(__file__).resolve().parent / 'probes'


def run(*command, timeout=900, **extra):
    result = subprocess.run(command, cwd=ROOT, env={**os.environ, **extra}, text=True,
                            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=timeout)
    if result.returncode:
        # A long TAP run may end with hundreds of successes after the failure.
        failure = result.stdout.find('\nnot ok ')
        detail = result.stdout[failure:failure + 1500] if failure >= 0 else result.stdout[-1600:]
        raise RuntimeError(f'{command[0]} failed ({result.returncode})\n{detail}')
    return result.stdout


def observation(output):
    marker = 'HOME_LIGHTING '
    rows = [line[len(marker):] for line in output.splitlines() if line.startswith(marker)]
    if len(rows) != 1:
        raise ValueError('Expected exactly one lighting observation')
    values = json.loads(rows[0])
    if (not isinstance(values, list) or len(values) != 12 or
            any(not isinstance(row, list) or len(row) != 3 or type(row[0]) is not int or
                not isinstance(row[1], str) or type(row[2]) not in (int, float) or
                not 0 <= row[2] < 24 for row in values)):
        raise ValueError('Invalid or incomplete lighting observation')
    return values


def solar(output):
    rows = [line.removeprefix('HOME_SOLAR ') for line in output.splitlines() if line.startswith('HOME_SOLAR ')]
    if len(rows) != 1:
        raise ValueError('Expected one solar observation')
    return json.loads(rows[0])


def desktop(work, probe='lighting'):
    kit = work / 'kit'
    run('apps/home-desktop/source-kit', kit)
    if probe == 'lighting':
        import palette
        samples = palette.sync(kit / 'src')
    # Inject probes only into this disposable copy. Keep normal Home releases unchanged.
    source = kit / 'src/apps/home-desktop'
    shutil.copyfile(PROBES / 'home.h', source / 'demo-check.h')
    with (source / 'CMakeLists.txt').open('a') as cmake:
        cmake.write("\nfind_package(Qt6 REQUIRED COMPONENTS Test)\n"
                    "target_link_libraries(crux-home PRIVATE Qt6::Test)\n")
    build = work / 'native'
    run(Path(os.environ['QT_HOST']) / 'bin/qt-cmake', '-G', 'Ninja', '-S',
        kit / 'src/apps/home-desktop', '-B', build, f'-DKIT={kit}/src', '-DCMAKE_BUILD_TYPE=Release')
    run('cmake', '--build', build, '--target', 'crux-home', '--parallel', '3')
    home = build / 'Crux Garden Home.app/Contents/MacOS/Crux Garden Home'
    output = run(home, '--calm', '--check-demo', '--probe-' + probe,
                 QML_IMPORT_PATH=str(build / 'plasma/qml'),
                 QT_QPA_PLATFORM='offscreen', QT_QUICK_BACKEND='software')
    if probe == 'lighting':
        return observation(output), samples
    marker = 'HOME_' + probe.upper() + ' '
    records = [line.removeprefix(marker) for line in output.splitlines() if line.startswith(marker)]
    if len(records) != 1:
        raise ValueError(f'Expected a single {probe} observation')
    return json.loads(records[0])


def web(work):
    script = work / 'react.cjs'
    run('node_modules/.bin/esbuild', PROBES / 'react.tsx', '--bundle', '--platform=node',
        '--jsx=automatic', '--loader:.frag=text', f'--outfile={script}')
    output = run('node', script)
    return observation(output), solar(output)


def ios(work):
    model = 'apps/home-ios/GardenLighting.swift'
    run('xcrun', '--sdk', 'iphoneos', 'swiftc', '-target', 'arm64-apple-ios17.0', '-typecheck', model)
    run('swiftc', model, PROBES / 'main.swift', '-o', work / 'swift')
    run('swiftc', model, 'apps/home-ios/tests/SolarCheck.swift', '-o', work / 'solar')
    return observation(run(work / 'swift')), solar(run(work / 'solar', ROOT / 'apps/home-scene/solar.json'))


def android(work):
    compiler = ['bash', os.environ['KOTLINC']] if 'KOTLINC' in os.environ else ['kotlinc']
    run(*compiler, 'apps/home-android/GardenLighting.kt', PROBES / 'Lighting.kt',
        '-include-runtime', '-d', work / 'lighting.jar')
    run(*compiler, 'apps/home-android/GardenLighting.kt', 'apps/home-android/tests/SolarCheck.kt',
        '-include-runtime', '-d', work / 'solar.jar')
    stops = json.loads((ROOT / 'apps/home-scene/solar.json').read_text())
    samples = run('java', '-jar', work / 'solar.jar', *(f'{h}:{key}' for h, key in stops))
    return observation(run('java', '-jar', work / 'lighting.jar')), solar(samples)


def observe(rows, samples):
    return {
        'solar': samples,
        'choices': [r[:2] for r in rows],
        'local': [r for r in rows if r[1] == 'Local time'],
        'presets': [r for r in rows if r[1] != 'Local time'],
    }


if __name__ == '__main__':
    request = json.load(sys.stdin)
    if (request['level'], request['target']) == ('ui', 'desktop'):
        probe, key = {'lighting': ('picker', 'picker'), 'weather': ('weather', 'manual')}[request['feature']]
        with tempfile.TemporaryDirectory(prefix='parity-ui-') as scratch:
            print(json.dumps({key: desktop(Path(scratch), probe)}))
        sys.exit(0)
    if (request['feature'], request['level']) != ('lighting', 'logic'):
        raise ValueError('Expected a lighting logic request')
    build = {'desktop': desktop, 'web': web, 'ios': ios, 'android': android}[request['target']]
    with tempfile.TemporaryDirectory(prefix='parity-') as scratch:
        values = observe(*build(Path(scratch)))
        print(json.dumps({test: values[test] for test in request['tests']}))
