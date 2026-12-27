"""Run the kit's real npm ci against a single locked, loopback-only dependency."""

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
PIN = json.loads((RUNTIME / "package-lock.json").read_text())["packages"]["node_modules/@cruxgarden/local-api"]["resolved"]
COMMIT, FILE = PIN.split("/CruxGarden/app/")[1].split("/", 1)
RAW = f"/CruxGarden/app/{COMMIT}/{FILE}"
CONTENTS = f"/repos/CruxGarden/app/contents/{FILE}?ref={COMMIT}"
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
    def install(self, mode, statuses, corrupt=False, fallback=None):
        expected = tarball("1.0.0")
        served = tarball("1.0.1") if corrupt else expected
        requests = []
        primary = "/pinned.tgz" if fallback == "unrelated" else RAW

        class Server(BaseHTTPRequestHandler):
            def do_GET(self):
                index = min(len(requests), len(statuses) - 1)
                requests.append(self.path)
                status = statuses[index]
                body = served if status == 200 else b"Backend.max_conn reached"
                if self.path == CONTENTS:
                    status = 200 if self.headers.get("Accept") == "application/vnd.github.raw+json" else 406
                    if fallback == "unavailable":
                        status = 503
                    body = expected if fallback == "verified" else tarball("1.0.2")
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
            url = PIN if primary == RAW else origin + primary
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
            # Keep the real pinned URL in the lock. Redirect both npm's HTTPS
            # transport and Node fetch to the fixture in this subprocess only.
            (root / "offline.cjs").write_text("""
const http = require('node:http');
const https = require('node:https');
const origin = process.env.npm_config_registry;
https.request = (options, callback) => {
  if (options.hostname !== 'raw.githubusercontent.com') throw Error('Unexpected HTTPS request');
  return http.request(origin + options.path, callback);
};
const localFetch = global.fetch;
global.fetch = (url, init) => {
  const remote = new URL(url);
  if (remote.origin !== 'https://api.github.com') throw Error('Unexpected fetch');
  return localFetch(origin + remote.pathname + remote.search, init);
};
""")
            env["NODE_OPTIONS"] = f'--require="{root}/offline.cjs"'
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
            if fallback in ("verified", "corrupt", "unavailable"):
                self.assertEqual(requests, [RAW] * 6 + [CONTENTS], result.stderr)
            else:
                self.assertEqual(set(requests), {primary}, result.stderr)
            if result.returncode == REACHED_BUILD:
                installed = runtime / "node_modules/@cruxgarden/local-api/package.json"
                self.assertEqual(json.loads(installed.read_text())["version"], "1.0.0")
                self.assertFalse((runtime / "node_modules/.bin/mock-api").exists())
            return result, len(requests)

    def test_verified_pinned_fallback(self):
        for mode in ("--device", "--home-service"):
            with self.subTest(mode=mode):
                result, _ = self.install(mode, [503], fallback="verified")
                self.assertEqual(result.returncode, REACHED_BUILD, result.stderr)

    def test_bad_fallback_stops_before_build(self):
        for fallback, reason in [("corrupt", "failed package-lock.json integrity check"),
                                 ("unavailable", "GitHub Contents returned 503")]:
            with self.subTest(fallback=fallback):
                result, _ = self.install("--device", [503], fallback=fallback)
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
                result, attempts = self.install("--device", [status], corrupt=status == 200,
                                                fallback="unrelated" if status == 503 else None)
                self.assertNotIn(result.returncode, [0, REACHED_BUILD])
                self.assertIn(reason, result.stderr)
                if status != 200:
                    self.assertEqual(attempts, 6 if status == 503 else 1)
