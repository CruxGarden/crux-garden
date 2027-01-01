"""Run the real web guide and both clients' local progression checks."""
import hashlib
import json
import os
from pathlib import Path
import sys
import tempfile

from probes import run


def observe(work, target):
    if target == 'web':
        return run('node', '--test', '--test-reporter=tap', 'apps/home-web/tests/quick-start.test.cjs')
    if target == 'ios':
        app = Path('apps/home-ios')
        run('swiftc', app / 'trial/ProfileSpace.swift', app / 'tests/ProfileSpaceCheck.swift',
            '-o', work / 'profile')
        return run(work / 'profile')
    if target != 'android':
        raise ValueError('Unsupported client')
    # The CI profile job already downloads this host-only Android implementation.
    jar = Path(os.environ.get('ANDROID_JSON_JAR', Path(os.getenv('RUNNER_TEMP', '.')) / 'android-json.jar'))
    if not jar.is_file() or hashlib.sha256(jar.read_bytes()).hexdigest() != (
            'dfb7bae2f404cfe0b72b4d23944698cb716b7665171812a0a4d0f5926c0fac79'):
        raise SystemExit('Set ANDROID_JSON_JAR to the pinned host fixture from parity.yml.')
    app = Path('apps/home-android')
    compiler = ['bash', os.environ['KOTLINC']] if 'KOTLINC' in os.environ else ['kotlinc']
    run(*compiler, app / 'trial/ProfileSpace.kt', app / 'tests/ProfileSpaceCheck.kt',
        '-cp', jar, '-include-runtime', '-d', work / 'profile.jar')
    return run('java', '-cp', f'{jar}{os.pathsep}{work / "profile.jar"}', 'garden.crux.home.ProfileSpaceCheckKt')


if __name__ == '__main__':
    request = json.load(sys.stdin)
    target = request['target']
    with tempfile.TemporaryDirectory() as directory:
        try:
            output = observe(Path(directory), target)
        except RuntimeError:
            raise SystemExit('Guide check failed on ' + target) from None
    key = 'guided-first-use' if target == 'web' else 'paired-guide'
    print(json.dumps({key: sum(line.removeprefix('# ') == 'GUIDE_PASSED'
                               for line in output.splitlines()) == 1}))
