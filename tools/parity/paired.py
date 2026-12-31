"""Optional live native checks. Only use the temporary loopback owner."""
from contextlib import contextmanager
from pathlib import Path
from http.client import HTTPConnection
import subprocess
import tempfile


@contextmanager
def paired_owner(runtime, *, repeated_hour=False, calendar_only=False, review_only=False, lighting_only=False, replay_only=False, access_only=False, household_only=False, preview_only=False, apps_only=False):
    fixture = Path(__file__).parent / 'probes/files/linked.cjs'
    with tempfile.TemporaryDirectory(prefix='paired-home-') as profile:
        args = ['node', fixture, Path(runtime).resolve(), profile]
        if apps_only:
            args.append('--apps-only')
        elif preview_only:
            args.append('--preview-only')
        elif repeated_hour:
            args.append('--repeated-hour')
        elif household_only:
            args.append('--household-only')
        elif access_only:
            args.append('--access-only')
        elif replay_only:
            args.append('--replay-only')
        elif lighting_only:
            args.append('--lighting-only')
        elif calendar_only:
            args.append('--calendar-only')
        elif review_only:
            args.append('--review-only')
        with subprocess.Popen(args,
                              text=True, stdin=subprocess.PIPE, stdout=subprocess.PIPE) as host:
            try:
                for line in host.stdout:
                    if line.startswith('CONTROL '):
                        _, port, key = line.split()
                        yield Owner(int(port), key)
                        output, _ = host.communicate('check\n', timeout=15)
                        if host.returncode:
                            raise RuntimeError('Home could not verify the paired trial')
                        for result in output.splitlines():
                            if result.startswith(('FILE_PREVIEW_OWNER ', 'FILE_PLAYBACK_OWNER ', 'CALENDAR_HOUR ', 'FILE_ACCESS_OWNER ', 'FILE_REPLAY_OWNER ', 'HOUSEHOLD_PAIR ', 'CALENDAR_RETRY ', 'CALENDAR_SNOOZE ', 'REVIEW_OWNER ')):
                                print(result)
                        return
                raise RuntimeError('Missing owner')
            finally:
                if host.poll() is None:
                    host.kill()

class Owner:
    def __init__(self, port, key):
        self.port = port
        self.key = key

    def step(self, action):
        client = HTTPConnection('127.0.0.1', self.port, timeout=20)
        try:
            client.request('POST', '/' + action, headers={'Authorization': 'Bearer ' + self.key})
            response = client.getresponse()
            if response.status != 200:
                raise RuntimeError('Fixture failed at ' + action)
            return response.read().decode()
        finally:
            client.close()
