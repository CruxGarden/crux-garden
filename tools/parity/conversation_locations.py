"""Observe authenticated scope titles, browser sends and native panel parsers."""
import json
import os
from pathlib import Path
import re
import sys
import tempfile

from probes import run


def observe(work, target):
    if target == 'ios':
        app = Path('apps/home-ios')
        run('swiftc', app / 'trial/ProfileSpace.swift', app / 'tests/ProfileSpaceCheck.swift',
            '-o', work / 'profile')
        return run(work / 'profile')
    if target == 'android':
        app = Path('apps/home-android')
        compiler = ['bash', os.environ['KOTLINC']] if 'KOTLINC' in os.environ else ['kotlinc']
        run(*compiler, app / 'GardenNavigation.kt', app / 'tests/AtlasNavigationCheck.kt',
            '-include-runtime', '-d', work / 'atlas.jar')
        return run('java', '-jar', work / 'atlas.jar')
    if target == 'web':
        return run('node', '--test', '--test-reporter=tap', 'apps/home-web/tests/locations.test.cjs')
    if target == 'desktop':
        runtime = os.environ.get('HOME_RUNTIME')
        if not runtime:
            from household_pair import build_kit
            runtime = str(build_kit(work) / 'src/runtime')
        return run('node', '--test', '--test-reporter=tap',
                   '--test-name-pattern=^profile members and Shared',
                   'apps/home-desktop/garden-view/household.test.cjs',
                   HOME_RUNTIME=runtime, FILES_API=runtime)
    raise ValueError('Unknown client')


if __name__ == '__main__':
    request = json.load(sys.stdin)
    with tempfile.TemporaryDirectory() as directory:
        try:
            output = observe(Path(directory), request['target'])
        except RuntimeError:
            # The owner can include private fixture fields in assertion diffs.
            raise SystemExit('Panel location check failed on ' + request['target']) from None
    # Emit only the fixed panel names, paths or counts from disposable fixtures.
    value, = re.findall(r'^(?:# )?PANEL_SCOPES (\[.*\])$', output, re.MULTILINE)
    test, = request['tests']
    print(json.dumps({test: json.loads(value)}))
