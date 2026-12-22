"""Optional live native checks. Only use the temporary loopback owner."""
from contextlib import contextmanager
from pathlib import Path
from http.client import HTTPConnection
import subprocess
import tempfile


@contextmanager
def paired_owner(runtime):
    fixture = Path(__file__).parent / 'probes/files/linked.cjs'
    with tempfile.TemporaryDirectory(prefix='paired-home-') as profile:
        with subprocess.Popen(['node', fixture, Path(runtime).resolve(), profile],
                              text=True, stdin=subprocess.PIPE, stdout=subprocess.PIPE) as host:
            try:
                for line in host.stdout:
                    if line.startswith('CONTROL '):
                        _, port, key = line.split()
                        yield Owner(int(port), key)
                        output, _ = host.communicate('check\n', timeout=15)
                        if host.returncode:
                            raise RuntimeError('Home could not verify the final note')
                        for result in output.splitlines():
                            if result.startswith('HOUSEHOLD_PAIR '):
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
