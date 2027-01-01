"""Keep the reviewed Home assignments separate from actual test results."""
import argparse
from collections import Counter, defaultdict
import difflib
import json
from pathlib import Path
import subprocess
import sys

BASELINE = Path(__file__).with_name('BASELINE.md')
CLIENTS = ('desktop', 'web', 'ios', 'android')
IDENTITY = ('feature', 'criterion', 'test', 'level', 'target')


TV = ('garden-visits', 'AC-garden-visits-2', 'living-room', 'device', 'desktop')


def assignments(plan, titles=None):
    if plan['action'] != 'plan' or plan['filtered'] or not plan['rows']:
        raise ValueError('Generate the complete Parity plan first.')
    grouped = defaultdict(list)
    totals = Counter()
    for row in plan['rows']:
        key = tuple(row[k] for k in IDENTITY[:-1])
        targets = grouped[key]
        if row['required']:
            targets.append(row['target'])
            totals[row['target']] += 1
    lines = [
        '# Home parity baseline', '',
        'This table records **required checks**. See the [run guide](README.md) for evidence.',
        'A dash means there is no assignment here. A phone-to-Home test runs separately from a phone-only check.',
        'Unassigned proposals are listed for review. They contribute no passes.', '',
        f'## {sum(totals.values())} required checks', '',
        '| Client or connection | Required |',
        '| --- | ---: |',
    ]
    names = dict(zip(CLIENTS, ('Desktop', 'Web', 'iOS', 'Android')))
    for target in sorted(totals):
        label = ' → '.join(names.get(c, c) for c in target.split('->'))
        lines.append(f'| {label} | {totals[target]} |')
    last = None
    for (feature, criterion, test, level), targets in sorted(grouped.items()):
        if feature != last:
            last = feature
            if lines[-1]:
                lines.append('')
            title = (titles or {}).get(feature, feature)
            lines.extend([f'## [{title}](../../parity/features/{feature}.json)', '',
                          '| Check | Level | Desktop | Web | iOS | Android | Paired checks |',
                          '| --- | --- | --- | --- | --- | --- | --- |'])
        # Existing transport exercises one iPhone and one Android endpoint together.
        for suffix in ('', '->desktop'):
            if ('ios' + suffix in targets) != ('android' + suffix in targets):
                raise ValueError(f'{criterion} diverges between phones. Review both assignments.')
        clients = ['yes' if name in targets else '–' for name in CLIENTS]
        pairs = ', '.join(sorted(t for t in targets if '->' in t)) or '–'
        label = criterion + ' · ' + test
        if not targets:
            label += ' (proposed)'
        lines.append('| ' + ' | '.join([label, level, *clients, pairs]) + ' |')
    return '\n'.join(lines) + '\n'


def check_runners(plan, runners):
    def key(row):
        return row['feature'], row['level'], row['target']
    available = {key(r) for r in runners}
    # This exact physical acceptance check remains mandatory in the full report.
    missing = [row['criterion'] + ' on ' + row['target'] for row in plan['rows']
               if row['required'] and key(row) not in available and
               tuple(row[field] for field in IDENTITY) != TV]
    if missing:
        raise ValueError('Required check has no runner: ' + ', '.join(missing))


def audit(plan, report, paired, *, automated=False, additional=()):
    if additional and (not paired or automated):
        raise ValueError('Only paired trials can be split across reports.')
    reports = (report, *additional)
    for part in reports:
        if (part['action'] != 'check' or part['dirty'] is not False or plan['dirty'] is not False or
                not plan['base'] or part['base'] != plan['base']):
            raise ValueError('Evidence must come from this clean checkout.')
        if not part['rows']:
            raise ValueError('Empty report.')

    def index(rows):
        result = {tuple(r[k] for k in IDENTITY): r for r in rows}
        if not result or len(result) != len(rows):
            raise ValueError('Missing or duplicate rows.')
        return result
    expected = index([r for r in plan['rows'] if (r['level'] == 'pair') == paired])
    actual = index([row for part in reports for row in part['rows']])
    if additional:
        # Filtered runners omit unassigned platform combinations. They are
        # proposals, never passes. Still validate any optional result supplied.
        expected = {k: row for k, row in expected.items()
                    if row['required'] or row['status'] != 'planned' or k in actual}
    if expected.keys() != actual.keys():
        raise ValueError('The report does not cover this entire selection.')
    failed = []
    pending_tv = False
    for key, row in expected.items():
        result = actual[key]
        if result['required'] is not row['required']:
            raise ValueError(f'Assignment changed for {key}.')
        if automated and key == TV and row['required'] and result['status'] == 'missing':
            pending_tv = True
            continue
        if result['status'] != 'pass' and (row['required'] or result['status'] != 'planned'):
            failed.append(f"{row['criterion']} on {row['target']} is {result['status']}")
    expected_gate = not pending_tv
    if failed or any(part['gate'] is not expected_gate for part in reports):
        raise ValueError('Incomplete parity. ' + ', '.join(failed))


def main():
    parser = argparse.ArgumentParser()
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--write', action='store_true')
    mode.add_argument('--clients', type=Path)
    mode.add_argument('--pairs', type=Path, nargs='+',
                      help='Audit all pairs from one report or disjoint reports on the same revision')
    mode.add_argument('--automated', type=Path, help='Audit client automation while retaining the missing TV result')
    args = parser.parse_args()
    plan = json.loads(subprocess.check_output([
        'node', 'node_modules/@cruxgarden/parity/bin/parity.js', 'plan', '--json']))
    check_runners(plan, json.loads(Path('parity.json').read_text())['runners'])
    titles = {f.stem: json.loads(f.read_text())['title']
              for f in Path('parity/features').glob('*.json')}
    content = assignments(plan, titles)
    if args.write:
        BASELINE.write_text(content)
        return
    original = BASELINE.read_text()
    if original != content:
        print(''.join(difflib.unified_diff(original.splitlines(True), content.splitlines(True),
                                           fromfile='Reviewed', tofile='Current plan')))
        sys.exit('Review the change before running npm run parity:baseline -- --write')
    if args.pairs:
        first, *others = [json.loads(path.read_text()) for path in args.pairs]
        audit(plan, first, True, additional=others)
    elif args.clients or args.automated:
        report = args.clients or args.automated
        audit(plan, json.loads(report.read_text()), False, automated=bool(args.automated))
        if args.automated:
            print('Automated client checks passed. Full sign-off also requires paired and physical evidence.')
    print('Home assignments match the reviewed baseline.')


if __name__ == '__main__':
    main()
