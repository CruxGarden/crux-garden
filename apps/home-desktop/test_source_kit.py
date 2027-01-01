"""Run the kit's real npm ci against a locked local API and loopback registry fixtures."""

import base64
import hashlib
import io
import json
import os
import shutil
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
import subprocess
import tarfile
import tempfile
import threading
import unittest


KIT = Path(__file__).resolve().with_name("source-kit")
RUNTIME = KIT.parents[2] / "tools/home-runtime"
API = "@cruxgarden/local-api"
LOCK = json.loads((RUNTIME / "package-lock.json").read_text())["packages"]["node_modules/" + API]
PIN = LOCK["resolved"]
REACHED_BUILD = 81


def tarball(version):
    data = json.dumps({
        "name": "@cruxgarden/local-api", "version": version,
        "bin": {"mock-api": "entry.js"},
        "scripts": {"install": "exit 1"},  # The kit must keep --ignore-scripts.
    }).encode()
    result = io.BytesIO()
    with tarfile.open(fileobj=result, mode="w:gz") as archive:
        entry = tarfile.TarInfo("package/package.json")
        entry.size = len(data)
        archive.addfile(entry, io.BytesIO(data))
        archive.addfile(tarfile.TarInfo("package/entry.js"))
    return result.getvalue()


class SourceKitTest(unittest.TestCase):
    def install(self, mode, statuses=None, corrupt=False, missing=False):
        expected = tarball("1.0.0")
        served = tarball("1.0.1") if corrupt else expected
        requests = []
        primary = "/pinned.tgz"

        class Server(BaseHTTPRequestHandler):
            def do_GET(self):
                replies = statuses or [404]
                index = min(len(requests), len(replies) - 1)
                requests.append(self.path)
                status = replies[index]
                body = served if status == 200 else b"Backend.max_conn reached"
                self.send_response(status, "Backend.max_conn reached" if status == 503 else None)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *args):
                pass

        with tempfile.TemporaryDirectory() as tmp, HTTPServer(("127.0.0.1", 0), Server) as server:
            root = Path(tmp)
            runtime = root / "tools/home-runtime"
            runtime.mkdir(parents=True)
            origin = f"http://127.0.0.1:{server.server_port}"
            url = origin + primary if statuses else PIN
            if not statuses and not missing:
                archive = runtime / PIN.removeprefix("file:")
                archive.parent.mkdir(parents=True)
                archive.write_bytes(served)
            shutil.copyfile(RUNTIME / "install-locked.mjs", runtime / "install-locked.mjs")
            package = {"name": "home-fixture", "version": "1.0.0",
                       "dependencies": {"@cruxgarden/local-api": url}}
            integrity = "sha512-" + base64.b64encode(hashlib.sha512(expected).digest()).decode()
            lock = json.dumps({"lockfileVersion": 3, "packages": {
                "": package,
                "node_modules/@cruxgarden/local-api": {
                    "bin": {"mock-api": "entry.js"},
                    "version": "1.0.0", "resolved": url, "integrity": integrity, "hasInstallScript": True,
                },
            }})
            (runtime / "package.json").write_text(json.dumps(package))
            (runtime / "package-lock.json").write_text(lock)
            # Stub the unrelated scene fetch and stop at the first bundler call.
            for name, script in {
                "bin/git": 'if [ "$1" = init ]; then mkdir -p "$3"; fi',
                "bin/python3": 'mkdir -p "$4"',
                "bin/cmake": 'test "$3" = -P && test "$4" = apps/home-desktop/navigation/assemble.cmake',
                "os/poc/prepare": "exit 0",
                "os/poc/migrate-clients": "write_migrate_clients() { :; }",
                "os/release/build-guest": "exit 0",
            }.items():
                path = root / name
                path.parent.mkdir(exist_ok=True, parents=True)
                path.write_text("#!/bin/sh\n" + script + "\n")
                path.chmod(0o755)
            (runtime / "build.mjs").write_text(f"process.exit({REACHED_BUILD})\n")
            # Keep npm's real retry count, with millisecond waits and no user cache.
            env = dict(PATH=f"{root}/bin:{os.environ['PATH']}", HOME=tmp, TMPDIR=tmp,
                       npm_config_registry=origin, npm_config_audit="false", npm_config_update_notifier="false",
                       npm_config_fetch_retry_mintimeout="1", npm_config_fetch_retry_maxtimeout="5")
            if not statuses:
                env["npm_config_offline"] = "true"
            thread = threading.Thread(target=server.serve_forever, args=(0.01,))
            thread.start()
            try:
                result = subprocess.run([KIT, "kit", mode], env=env, cwd=root,
                                        capture_output=True, text=True, timeout=30)
            finally:
                server.shutdown()
                thread.join()
            self.assertEqual((runtime / "package-lock.json").read_text(), lock)
            self.assertEqual((runtime / "package.json").read_text(), json.dumps(package))
            self.assertEqual(list(root.glob("home-runtime-*")), [])
            self.assertEqual(set(requests), {primary} if statuses else set(), result.stderr)
            if result.returncode == REACHED_BUILD:
                installed = runtime / "node_modules/@cruxgarden/local-api/package.json"
                self.assertEqual(json.loads(installed.read_text())["version"], "1.0.0")
                self.assertFalse((runtime / "node_modules/.bin/mock-api").exists())
            return result, len(requests)

    def test_runtime_pins_the_packaged_local_api(self):
        self.assertEqual(json.loads((RUNTIME / "package.json").read_text())["dependencies"][API], PIN)
        self.assertEqual(PIN, f"file:vendor/cruxgarden-local-api-{LOCK['version']}.tgz")
        archive = RUNTIME / PIN.removeprefix("file:")
        digest = hashlib.sha512(archive.read_bytes()).digest()
        self.assertEqual(LOCK["integrity"], "sha512-" + base64.b64encode(digest).decode())
        with tarfile.open(archive) as package:
            manifest = json.load(package.extractfile("package/package.json"))
            self.assertEqual((manifest["name"], manifest["version"]), (API, LOCK["version"]))
            for name in ("./content", "./addresses"):
                self.assertIn(name, manifest["exports"])

    def test_local_archive_installs_without_network(self):
        for mode in ("--device", "--home-service"):
            with self.subTest(mode=mode):
                result, _ = self.install(mode)
                self.assertEqual(result.returncode, REACHED_BUILD, result.stderr)

    def test_missing_or_changed_local_archive_stops_before_build(self):
        for missing, reason in [(True, "ENOENT"), (False, "EINTEGRITY")]:
            with self.subTest(missing=missing):
                result, _ = self.install("--device", missing=missing, corrupt=not missing)
                self.assertNotIn(result.returncode, [0, REACHED_BUILD])
                self.assertIn(reason, result.stderr)

    def test_retry_transient_tarball_outage(self):
        for mode in ("--device", "--home-service"):
            with self.subTest(mode=mode):
                result, attempts = self.install(mode, [503, 503, 503, 200])
                self.assertEqual(result.returncode, REACHED_BUILD, result.stderr)
                self.assertEqual(attempts, 4)

    def test_permanent_or_corrupt_responses_stop_before_build(self):
        for status, reason in [(503, "E503"), (404, "E404"), (200, "EINTEGRITY")]:
            with self.subTest(status=status):
                result, attempts = self.install("--device", [status], corrupt=status == 200)
                self.assertNotIn(result.returncode, [0, REACHED_BUILD])
                self.assertIn(reason, result.stderr)
                if status != 200:
                    self.assertEqual(attempts, 6 if status == 503 else 1)
