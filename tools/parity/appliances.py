"""Run native confirmation and receipt tests without connecting appliances."""
import json
import os
from pathlib import Path
import sys
import tempfile

from probes import run


def receipts(work, target):
    if target == 'ios':
        app = Path('apps/home-ios')
        run('swiftc', app / 'trial/PairedSmartHome.swift', app / 'tests/ApplianceCheck.swift',
            '-o', work / 'review')
        return run(work / 'review')
    if target == 'android':
        app = Path('apps/home-android')
        compiler = ['bash', os.environ['KOTLINC']] if 'KOTLINC' in os.environ else ['kotlinc']
        run(*compiler, app / 'trial/ApplianceReview.kt', app / 'trial/ThermostatReview.kt',
            app / 'tests/ApplianceCheck.kt', '-include-runtime', '-d', work / 'review.jar')
        return run('java', '-jar', work / 'review.jar')
    raise ValueError('Unsupported appliance client')


if __name__ == '__main__':
    request = json.load(sys.stdin)
    if request['tests'] != ['room-review']:
        raise ValueError('Unexpected household tests')
    with tempfile.TemporaryDirectory() as scratch:
        output = receipts(Path(scratch), request['target'])
    marker = 'HOUSEHOLD '
    row, = [s[len(marker):] for s in output.splitlines() if s.startswith(marker)]
    print(json.dumps({'room-review': row.split('\t')}))
