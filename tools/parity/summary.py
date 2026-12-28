"""Summarize a fresh Parity JSON run for CI or a local review."""
from collections import Counter
import json
from pathlib import Path
import sys


def summary(report):
    if report['action'] != 'check' or not report['rows']:
        raise ValueError('Expected a nonempty check report')
    rows = report['rows']
    required = [row for row in rows if row['required']]
    passed = sum(row['status'] == 'pass' for row in required)
    counts = Counter(row['target'] for row in required)
    successes = Counter(row['target'] for row in required if row['status'] == 'pass')
    optional = Counter(row['target'] for row in rows if not row['required'])
    title = 'Selected checks' if report['filtered'] else 'Home feature parity'
    print(f"## {title}")
    print(f"\n{passed} of {len(required)} required checks passed. {sum(optional.values())} optional assignments.")
    print("Gate passed." if report['gate'] else "Gate failed.")
    print("\n| Client or direction | Required | Passed | Outstanding | Optional |")
    print("|---|---:|---:|---:|---:|")
    for target in sorted(counts.keys() | optional.keys()):
        total = counts[target]
        done = successes[target]
        print(f"| {target} | {total} | {done} | {total - done} | {optional[target]} |")
    for row in required:
        if row['status'] != 'pass':
            print(f"\n* {row['target']} · {row['criterion']} ({row['level']}) · {row['status']}")
    print("\n| Criterion | Level | Target | Result |")
    print("|---|---|---|---|")
    groups = {}
    for row in rows:
        key = row['criterion'], row['level'], row['status']
        groups.setdefault(key, []).append(row['target'])
    for (criterion, level, status), clients in groups.items():
        names = ', '.join(clients)
        if level == 'pair' and len(clients) > 3 and status in ('planned', 'pass'):
            names = f'{len(clients)} client directions'
        print(f'| {criterion} | {level} | {names} | {status} |')


if __name__ == '__main__':
    summary(json.loads(Path(sys.argv[1]).read_text()))
