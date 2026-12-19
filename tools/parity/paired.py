"""Optional live native checks. Only use the temporary loopback owner."""
from contextlib import contextmanager
from pathlib import Path
import subprocess
import tempfile


@contextmanager
def invitation(runtime):
    fixture = Path(__file__).parent / 'probes/files/linked.cjs'
    with tempfile.TemporaryDirectory(prefix='paired-home-') as profile:
        with subprocess.Popen(['node', fixture, Path(runtime).resolve(), profile],
                              text=True, stdin=subprocess.PIPE, stdout=subprocess.PIPE) as host:
            try:
                for line in host.stdout:
                    if line.startswith('INVITE '):
                        yield line.strip().split()[1]
                        host.communicate('check\n', timeout=15)
                        if host.returncode:
                            raise RuntimeError('Home could not verify the final note')
                        return
                raise RuntimeError('Missing invitation')
            finally:
                if host.poll() is None:
                    host.kill()
