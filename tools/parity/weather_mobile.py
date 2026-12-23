"""Exercise the paired renderers' actual climate vectors, independent of the UI trials."""
import json
import os
from pathlib import Path
import sys
import tempfile

from probes import PROBES, run


def observe(work, target):
    source = PROBES / 'weather'
    if target == 'ios':
        model = 'apps/home-ios/trial/GardenWeather.swift'
        run('xcrun', '--sdk', 'iphoneos', 'swiftc', '-target', 'arm64-apple-ios17.0', '-typecheck', model)
        run('swiftc', model, source / 'main.swift', '-o', work / 'weather')
        return json.loads(run(work / 'weather'))
    if target == 'android':
        compiler = ['bash', os.environ['KOTLINC']] if 'KOTLINC' in os.environ else ['kotlinc']
        run(*compiler, 'apps/home-android/trial/GardenWeather.kt', source / 'Weather.kt',
            '-include-runtime', '-d', work / 'weather.jar')
        return json.loads(run('java', '-jar', work / 'weather.jar'))
    raise ValueError('Unknown weather target')


if __name__ == '__main__':
    request = json.load(sys.stdin)
    with tempfile.TemporaryDirectory(prefix='weather-mobile-') as scratch:
        print(json.dumps({'manual': observe(Path(scratch), request['target'])}))
