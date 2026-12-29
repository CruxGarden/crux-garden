"""Compare day grouping in the shipped client models across a short local day."""
import json
import os
from pathlib import Path
import sys
import tempfile

from probes import run


def days(work, target):
    if target == 'ios':
        app = 'apps/home-ios'
        run('swiftc', f'{app}/trial/AgendaMonth.swift', f'{app}/tests/AgendaMonthCheck.swift',
            '-o', work / 'days')
        return run(work / 'days')
    if target == 'android':
        app = 'apps/home-android'
        compiler = ['bash', os.environ['KOTLINC']] if 'KOTLINC' in os.environ else ['kotlinc']
        run(*compiler, f'{app}/trial/AgendaMonth.kt', f'{app}/trial/ReadRecovery.kt',
            f'{app}/tests/AgendaMonthCheck.kt',
            '-include-runtime', '-d', work / 'days.jar')
        return run('java', '-jar', work / 'days.jar')
    if target == 'web':
        run('node_modules/.bin/esbuild', 'tools/parity/probes/calendar.ts', '--bundle',
            '--platform=node', '--jsx=automatic', f'--outfile={work / "days.cjs"}')
        return run('node', work / 'days.cjs', TZ='America/Los_Angeles')
    raise ValueError('Unsupported calendar client')


if __name__ == '__main__':
    request = json.load(sys.stdin)
    with tempfile.TemporaryDirectory() as scratch:
        counts = json.loads(days(Path(scratch), request['target']))
        print(json.dumps({'local-days': counts}))
