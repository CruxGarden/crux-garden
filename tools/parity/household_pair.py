"""Collect paired journeys or run focused Calendar or review checks on a simulator host."""
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile

from probes import run


def single(output, marker):
    lines = [s.removeprefix(marker) for s in output.splitlines() if s.startswith(marker)]
    if len(lines) != 1:
        raise ValueError('Expected one ' + marker.strip() + ' observation')
    value = json.loads(lines[0])
    if not isinstance(value, list):
        raise ValueError('Expected an array for ' + marker.strip())
    return value


def review_result(output):
    ui = single(output, 'REVIEW_UI ')
    owner = single(output, 'REVIEW_OWNER ')
    if (len(ui) != 5 or type(ui[4]) is not bool or len(owner) != 2 or
            any(type(n) is not int or n < 0 for n in ui[:4] + owner)):
        raise ValueError('Invalid paired review observation')
    return ui + owner


def build_kit(work):
    kit = work / 'kit'
    run('apps/home-desktop/source-kit', kit)
    run('node', 'tools/home-runtime/build.mjs', kit / 'src')
    return kit


def failure_location(client, trial, error):
    # Preserve a source line for a simulator assertion without exposing
    # any log text or invitation in a public Parity report.
    log = trial / 'build.log'
    where = ''
    if client == 'ios' and log.is_file():
        build = log.read_text(errors='replace')
        match = re.search(r'NavigationTests[.]swift:([0-9]{1,5}):(?:[0-9]+:)? error:', build)
        if match:
            where = f' at PairedTests.swift line {match[1]}'
        elif ('sandbox-exec: sandbox_apply: Operation not permitted' in build and
              "external macro implementation type 'SwiftUIMacros." in build):
            where = ' while starting the SwiftUI macro sandbox'
    if client == 'android':
        source = r'android-trial[.]py", line ([0-9]{1,5}), in '
        match = re.search(source + r'(?:submit|calendar_view|replay_note|file_access|revoked_review)\b', str(error))
        if not match:
            match = re.search(source + r'connected\b', str(error))
        # Long tracebacks can push connected() outside the retained tail.
        # Keep just the source location of the first visible UI check.
        if not match:
            match = re.search(source + r'(?:editor_bounds|zone|calendar_colors|smart_colors|'
                              r'check_regions|frame_pixels|check_colors|wait_for_text|screen|action)\b',
                              str(error))
        if match:
            where = f' at android-trial.py line {match[1]}'
        # Report only fixed categories. Exceptions can contain the entire
        # accessibility tree, a local path or the text of an unsaved note.
        panel = re.search(
            r'\nValueError: Home panel wait (library-options|home-menu|empty-calendar|study-panel|calendar-private|appliances-private) '
            r'with (outside-app|menu|library|denied|offline|loading|calendar-tabs|calendar-shell|devices|other)\n?\Z',
            str(error))
        if isinstance(error, subprocess.TimeoutExpired):
            where += ' (runner timed out)'
        elif panel:
            where += f' (panel: expected {panel[1]}, saw {panel[2]})'
        else:
            for marker, category in (
                ('TimeoutError: Android tour deadline reached', 'tour timed out'),
                ('RuntimeError: Android accessibility tree unavailable', 'accessibility unavailable'),
                ('RuntimeError: Could not capture a complete Android display frame', 'capture failed'),
                ('ValueError: Calendar count did not update in ', 'calendar count did not settle'),
                ('ValueError: Expected ', 'unexpected screen'),
                ('ValueError: Missing ', 'missing control or color'),
                ('subprocess.TimeoutExpired:', 'device command timed out'),
            ):
                if '\n' + marker in str(error):
                    where += f' ({category})'
                    break
    return where


def observe(work, target, *, kit=None, repeated_hour=False, review_only=False,
            lighting_only=False, files=False, access=False, preview=False, household_only=False):
    calendar_only = target in ('ios', 'android')
    client = target if calendar_only else {'ios->desktop': 'ios', 'android->desktop': 'android'}[target]
    if kit is None:
        kit = build_kit(work)
    trial = work / ('hour' if repeated_hour else 'trial')
    # The full trip includes private pairing codes. Keep simulator output and
    # temporary screenshots out of the report, including when the trial fails.
    try:
        # Leave time after the native tour deadline to shut down the disposable
        # device and discard its invitations. Individual UI waits stay short.
        budget = 900 if calendar_only else (1200 if client == 'ios' else 1620)
        # Parity kills an adapter after 900 seconds. Leave time to reap the
        # emulator and remove the temporary Home on the focused Android trip.
        if household_only or preview:
            budget = 820
        output = run(sys.executable, '-B', f'tools/parity/{client}-trial.py',
                     timeout=budget, GARDEN_PAIRED_RUNTIME=str(kit / 'src/runtime'),
                     GARDEN_HOUSEHOLD_TRIAL='1' if household_only else '0',
                     GARDEN_FILES_PREVIEW_ONLY='1' if preview else '0',
                     GARDEN_FILES_ACCESS_ONLY='1' if access else '0',
                     GARDEN_FILES_REPLAY_ONLY='1' if files else '0',
                     GARDEN_CALENDAR_TRIAL='1' if calendar_only and not repeated_hour else '0',
                     GARDEN_REPEATED_HOUR_TRIAL='1' if repeated_hour else '0',
                     GARDEN_LIGHTING_TRIAL='1' if lighting_only else '0',
                     GARDEN_REVIEW_TRIAL='1' if review_only else '0',
                     **{f'GARDEN_{client.upper()}_OUTPUT': str(trial)})
    except (RuntimeError, subprocess.TimeoutExpired) as error:
        where = failure_location(client, trial, error)
        raise RuntimeError(f'{client} paired trial failed{where}. Run the native trial locally for diagnostics.') from None
    if repeated_hour:
        timestamps = single(output, 'CALENDAR_HOUR ')
        if (len(timestamps) != 2 or any(not isinstance(v, str) or
                not re.fullmatch(r'\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00[.]000Z', v) for v in timestamps)):
            raise ValueError('Invalid repeated-hour observation')
        return {'repeated-hour': timestamps}
    if preview:
        ui = single(output, 'FILE_PREVIEW_UI ')
        owner = single(output, 'FILE_PREVIEW_OWNER ')
        player = single(output, 'FILE_PLAYBACK_UI ')
        stream = single(output, 'FILE_PLAYBACK_OWNER ')
        if any(len(row) != 4 or any(type(v) is not bool for v in row) for row in (ui, owner, player, stream)):
            raise ValueError('Invalid paired preview observation')
        return {'preview-grant': ui[:3] + owner[:3], 'meta-preview': [ui[3], owner[3], ui[2], owner[2]],
                'playback-grant': player + stream}
    if access:
        ui = single(output, 'FILE_ACCESS_UI ')
        owner = single(output, 'FILE_ACCESS_OWNER ')
        if len(ui) != 4 or len(owner) != 4 or any(type(v) is not bool for v in ui + owner):
            raise ValueError('Invalid paired Files access observation')
        return {'withdrawal': ui + owner}
    if files:
        replay = single(output, 'FILE_REPLAY_UI ')
        owner = single(output, 'FILE_REPLAY_OWNER ')
        if (len(replay) != 3 or any(type(x) is not bool for x in replay) or
                len(owner) != 2 or type(owner[1]) is not bool or
                not isinstance(owner[0], list) or any(type(code) is not int for code in owner[0])):
            raise ValueError('Invalid paired Files observation')
        return {'paired-history': replay + owner}
    if lighting_only:
        result = single(output, 'LIGHTING_UI ')
        size = 3 if client == 'android' else 1
        if len(result) != size or type(result[0]) is not int or result[0] < 0:
            raise ValueError('Invalid paired lighting observation')
        if client == 'android' and not all(value is True for value in result[1:]):
            raise ValueError('Android search or menu did not follow the new light')
        def sample_count(marker):
            count = single(output, marker + ' ')
            if len(count) != 1 or type(count[0]) is not int or count[0] < 0:
                raise ValueError(f'Invalid paired color observation for {marker}')
            return count
        return {'paired-surfaces': result[:1],
                'paired-calendar-colors': sample_count('PAIRED_CALENDAR_COLORS'),
                'paired-smart-colors': sample_count('PAIRED_SMART_COLORS')}
    if calendar_only:
        values = single(output, 'CALENDAR_UI ')
        if (len(values) != 4 or type(values[3]) is not bool or
                any(type(count) is not int or count < 0 for count in values[:3])):
            raise ValueError('Invalid native Calendar UI observation')
        retry = single(output, 'CALENDAR_RETRY ')
        if (len(retry) != 3 or type(retry[2]) is not bool or
                any(type(count) is not int or count < 0 for count in retry[:2])):
            raise ValueError('Invalid Calendar retry observation')
        snooze = single(output, 'CALENDAR_SNOOZE ')
        if len(snooze) != 3 or any(type(value) is not bool for value in snooze):
            raise ValueError('Invalid Calendar snooze observation')
        skipped = single(output, 'CALENDAR_SKIPPED ')
        if len(skipped) != 3 or any(type(n) is not int or n < 0 for n in skipped):
            raise ValueError('Invalid Calendar skipped observation')
        due = single(output, 'CALENDAR_DUE ')
        if len(due) != 3 or any(type(n) is not int or n < 0 for n in due):
            raise ValueError('Invalid Calendar due observation')
        counts = single(output, 'CALENDAR_COUNT ')
        if (len(counts) != 4 or type(counts[3]) is not bool or
                any(type(n) is not int or not 0 <= n <= 256 for n in counts[:3])):
            raise ValueError('Invalid Calendar count observation')
        return {'calendar-month': values, 'paired-retry': retry, 'paired-snooze': snooze,
                'paired-skipped': skipped, 'paired-due': due, 'paired-count': counts}
    if review_only:
        return {'review-revocation': review_result(output)}
    records = [line.removeprefix('HOUSEHOLD_PAIR ') for line in output.splitlines()
               if line.startswith('HOUSEHOLD_PAIR ')]
    if len(records) != 1:
        raise ValueError('Expected a single owner observation after the native trial')
    data = json.loads(records[0])
    months = [line.removeprefix('HOUSEHOLD_MONTH ') for line in output.splitlines()
              if line.startswith('HOUSEHOLD_MONTH ')]
    if len(months) != 1:
        raise ValueError('Expected a single month observation after the native trial')
    counts = json.loads(months[0])
    if (not isinstance(counts, list) or len(counts) != 3 or
            any(type(count) is not int or not 0 <= count <= 31 for count in counts)):
        raise ValueError('Invalid month observation')
    data['calendar-month'] = counts
    return data


def calendar_pair(work, client, tests):
    # Share only this invocation's freshly built binaries. Keep simulated
    # clocks, owner profiles and grants separate from the ordinary Calendar.
    kit = build_kit(work)
    data = {}
    if set(tests) - {'paired-repeated-hour'}:
        data = observe(work, client, kit=kit)
        data['paired-month'] = data.pop('calendar-month')
    if 'paired-repeated-hour' in tests:
        hour = observe(work, client, kit=kit, repeated_hour=True)
        data['paired-repeated-hour'] = hour['repeated-hour']
    return data


def check_calendar(work, client, *, repeated_hour=False):
    # Hosted CI selects all single-client suites without a simulator SDK.
    # Use the same acceptance value on a prepared host, never a cached report.
    feature = Path(__file__).resolve().parents[2] / 'parity/features/calendar.json'
    case = 'AC-calendar-12' if repeated_hour else 'AC-calendar-1'
    criterion, = [row for row in json.loads(feature.read_text())['criteria']
                  if row['id'] == case and row['level'] == 'ui']
    actual = observe(work, client, repeated_hour=repeated_hour)[criterion['test']]
    if actual != criterion['expected']:
        raise ValueError(f'{client} {criterion["id"]} mismatch: {actual}')
    return {criterion['test']: actual}


if __name__ == '__main__':
    with tempfile.TemporaryDirectory(prefix='paired-parity-') as scratch:
        if (len(sys.argv) == 3 and sys.argv[1] in ('--calendar-ui', '--calendar-hour')
                and sys.argv[2] in ('ios', 'android')):
            print(json.dumps(check_calendar(Path(scratch), sys.argv[2], repeated_hour=sys.argv[1] == '--calendar-hour')))
        elif len(sys.argv) == 1:
            request = json.load(sys.stdin)
            if request['feature'] == 'calendar':
                client = {'ios->desktop': 'ios', 'android->desktop': 'android'}[request['target']]
                data = calendar_pair(Path(scratch), client, request['tests'])
            else:
                data = observe(Path(scratch), request['target'],
                               household_only=(request['target'] == 'android->desktop'
                                               and request['feature'] == 'household'),
                               preview=request['feature'] == 'files-preview',
                               access=request['feature'] == 'files-access',
                               files=request['feature'] == 'personal-files',
                               review_only=request['feature'] == 'household-controls',
                               lighting_only=request['feature'] == 'lighting')
            print(json.dumps({name: data[name] for name in request['tests']}))
        else:
            raise SystemExit('Use --calendar-ui or --calendar-hour followed by ios or android')
