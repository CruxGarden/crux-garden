"""Summarize a fresh Parity JSON run for CI or a local review."""
from collections import Counter
import json
from pathlib import Path
import sys


def summary(report):
    if report['action'] != 'check' or not report['rows']:
        raise ValueError('Expected a nonempty check report')
    rows = report['rows']
    counts = Counter(r['status'] for r in rows)
    title = 'Selected checks' if report['filtered'] else 'Home feature parity'
    print(f"## {title}")
    print(f"\n{counts['pass']} of {len(rows)} passed. {counts['planned']} planned.")
    print("Gate passed." if report['gate'] else "Gate failed.")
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
