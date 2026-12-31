"""Collect Builder observations from real clients with temporary Home profiles."""
import json
import subprocess
import sys
import tempfile
from pathlib import Path

from household_pair import build_kit, failure_location
from probes import run


def observe(work, target):
    runtime = str(build_kit(work) / 'src/runtime')
    if target == 'web':
        report = run('node', '--test', '--test-reporter=tap',
                     '--test-name-pattern=^(Atlas invitation scopes|A private Library copy survives|An Atlas music invitation|Atlas app drafts|Web Atlas |Web note links|Atlas app commands)',
                     'tools/home-runtime/atlas-builder.test.cjs', HOME_RUNTIME=runtime)
        report += '\n' + run('node', '--test', '--test-reporter=tap',
                            '--test-name-pattern=^(Atlas saves, compares|Share Builder requires|Route controls label)',
                            'tools/home-runtime/browser.test.cjs', HOME_RUNTIME=runtime)
        report += '\n' + run('node', '--test', '--test-reporter=tap',
                            'tools/home-runtime/companion.test.cjs',
                            'tools/home-runtime/paired-library.test.cjs', HOME_RUNTIME=runtime)
        report += '\n' + run('node', '--test', '--test-reporter=tap',
                            '--test-name-pattern=^(companion visits negotiate|mobile companions exchange)',
                            'tools/home-runtime/peer-mobile.test.cjs')
        report += '\n' + run('node', '--test', '--test-reporter=tap', 'apps/home-web/tests/builder.test.cjs')
        passed = [line for line in report.splitlines() if line.startswith('ok ') and '# SKIP' not in line]
        return {'app-graft': all(any(name in line for line in passed) for name in
                                 ('Atlas app drafts', 'Web Atlas opens the same app')),
                'atlas-collaboration': all(any(name in line for line in passed) for name in
                                           ('Atlas invitation scopes', 'An Atlas music invitation', 'Atlas app drafts',
                                            'Confirmed peers opt into Builder', 'A private Library copy survives')),
                'visit-continuity': all(any(name in line for line in passed) for name in
                                        ('companion visits negotiate', 'mobile companions exchange')),
                'atlas-views': all(any(name in line for line in passed) for name in
                                   ('Web Atlas keeps', 'Web Atlas shows a file on page two',
                                    'Web Atlas centers a tag', 'Route controls label')),
                'app-author': all(any(name in line for line in passed) for name in
                                  ('Web Atlas builds', 'Atlas app commands', 'Share Builder requires')),
                'gyro-chat': all(any(name in line for line in passed) for name in
                                 ('Web Gyro continues', 'A paired phone continues')),
                'offline-reading': all(any(name in line for line in passed) for name in
                                       ('Offline Wikipedia binds', 'Offline Wikipedia pages', 'Web Wikipedia turns')),
                'library-access': all(any(name in line for line in passed) for name in
                                      ('Phone imports require', 'Desktop, web and phone', 'Home reviews phone')),
                'note-links': any('Web note links' in line for line in passed),
                'atlas-tools': all(any(name in line for line in passed) for name in
                                   ('Web Atlas opens tools', 'Web Atlas rechecks a named result')),
                'note-history': any('Atlas saves, compares' in line for line in passed),
                'saved-versions': any('Web Atlas separates' in line for line in passed)}
    client = {'ios->desktop': 'ios', 'android->desktop': 'android'}[target]
    folder = work / 'trial'
    # Neither the pairing screen nor any one-time code belongs in the report.
    try:
        run(sys.executable, '-B', f'tools/parity/{client}-trial.py',
            timeout=810, GARDEN_PAIRED_RUNTIME=runtime, GARDEN_APPS_TRIAL='1',
            **{f'GARDEN_{client.upper()}_OUTPUT': str(folder)})
    except (RuntimeError, subprocess.TimeoutExpired) as error:
        where = failure_location(client, folder, error)
        raise RuntimeError(f'{client} paired app check failed{where}') from None
    return {'app-player': (folder / 'app-player.png').is_file(),
            'linked-app-author': (folder / 'app-author.png').is_file(),
            'linked-gyro-chat': all((folder / name).is_file() for name in ('gyro-chat.png', 'gyro-note.png')),
            'linked-offline-reading': (folder / 'offline-reading.png').is_file(),
            'linked-gyro-review': (folder / 'gyro-review.png').is_file(),
            'linked-note-history': (folder / 'note-history.png').is_file()}


if __name__ == '__main__':
    request = json.load(sys.stdin)
    with tempfile.TemporaryDirectory() as scratch:
        data = observe(Path(scratch), request['target'])
        print(json.dumps({name: data[name] for name in request['tests']}))
