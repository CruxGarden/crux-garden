"""Two isolated peers on loopback with real Network.framework / JVM TLS."""
from pathlib import Path
import re
import select
import subprocess
import tempfile

root = Path(__file__).resolve().parents[3]
trial = root / "apps/home-ios/trial"
android = root / "apps/home-android/tests/visit-cross"


def line(peer):
    if not select.select([peer.stdout], [], [], 60)[0]:
        raise TimeoutError("No peer announcement")
    return peer.stdout.readline().strip()


def trial_pair(a, b):
    with subprocess.Popen([a, "host"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as host:
        try:
            port, pin = line(host).split()
            assert 1024 < int(port) < 65536 and re.fullmatch("[a-f0-9]{64}", pin)
            with subprocess.Popen([b, "join", port, pin], stdout=subprocess.PIPE, text=True) as client:
                try:
                    peer = line(client)
                    assert re.fullmatch("[a-f0-9]{64}", peer) and peer != pin
                    print(peer, file=host.stdin, flush=True)
                    assert client.wait(timeout=60) == 0 and host.wait(timeout=60) == 0
                finally:
                    if client.poll() is None:
                        client.terminate()
        finally:
            if host.poll() is None:
                host.terminate()


with tempfile.TemporaryDirectory() as scratch:
    ios = Path(scratch) / "swift-visit-cross"
    subprocess.run(["swiftc", trial / "VisitRoute.swift", trial / "VisitTLS.swift",
                    trial.parent / "tests/VisitCross.swift", "-o", ios], check=True)
    for server, client in [(ios, android), (android, ios)]:
        trial_pair(server, client)
        print(f"{server.name} host and {client.name} client verified pins and exchanged frames")
