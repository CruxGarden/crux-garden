import base64
import hashlib
import json
from pathlib import Path
from types import SimpleNamespace
import shutil
import subprocess
import tempfile
import time
import unittest
from unittest.mock import patch

import preview

client = preview.client


class PublisherTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.path = Path(temporary.name) / "candidate.iso"
        self.path.write_bytes(b"abcdefg")
        self.sent = []
        self.options = ["--bucket", "fixture", "--key", "candidate.iso"]

    def send(self, args):
        self.assertEqual(args[:2], ["aws", "s3api"])
        self.assertEqual(args[3:7], self.options)
        if args[2] == "create-multipart-upload":
            return b'{"UploadId":"test"}'
        if args[2] == "upload-part":
            chunk = Path(args[args.index("--body") + 1]).read_bytes()
            self.sent.append(chunk)
            checksum = preview.encoded(hashlib.sha256(chunk).digest())
            self.assertEqual(args[args.index("--checksum-sha256") + 1], checksum)
            return json.dumps({"ChecksumSHA256": checksum, "ETag": str(len(self.sent))})
        if args[2] == "complete-multipart-upload":
            self.assertEqual(args[args.index("--if-none-match") + 1], "*")
            parts = json.loads(args[args.index("--multipart-upload") + 1])["Parts"]
            self.assertEqual([p["PartNumber"] for p in parts], [1, 2, 3])
            if hasattr(self, "existing"):
                raise subprocess.CalledProcessError(1, args)
            return b""
        if args[2] == "get-object":
            Path(args[7]).write_bytes(self.existing)
            return b""
        self.fail(args[2])

    def test_large_upload_is_conditional_and_checks_all_parts(self):
        with patch.object(subprocess, "check_output", self.send), patch.object(subprocess, "run") as abort:
            preview.multipart(self.options, self.path, "immutable", part_size=3)
            self.assertEqual(self.sent, [b"abc", b"def", b"g"])
            abort.assert_not_called()

    def test_existing_object_must_match_exactly_and_abort_only_our_parts(self):
        with patch.object(subprocess, "check_output", self.send), patch.object(subprocess, "run") as abort:
            self.existing = b"wrong"
            with self.assertRaisesRegex(ValueError, "SHA-256 mismatch"):
                preview.multipart(self.options, self.path, "immutable", part_size=3)
            self.sent.clear()
            self.existing = self.path.read_bytes()
            preview.multipart(self.options, self.path, "immutable", part_size=3)
            self.assertEqual(abort.call_count, 2)
            for call in abort.call_args_list:
                self.assertEqual(call.args[0], ["aws", "s3api", "abort-multipart-upload",
                                                *self.options, "--upload-id", "test"])

    def test_release_notes_match_supplied_sign_ins(self):
        import tarfile
        import io
        for data, expected in [(b"\n\n", ["Dropbox", "OneDrive"]), (b"id\n\n", ["OneDrive"]),
                               (b"\nid\n", ["Dropbox"]), (b"a\nb\n", [])]:
            with tarfile.open(self.path, "w:gz") as kit:
                entry = tarfile.TarInfo("os/migrate-clients.txt")
                entry.size = len(data)
                kit.addfile(entry, io.BytesIO(data))
            self.assertEqual(preview.missing_clients(self.path), expected)


class UpdateTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        temporary = tempfile.TemporaryDirectory()
        cls.addClassCleanup(temporary.cleanup)
        cls.temp = Path(temporary.name)
        cls.private = cls.temp / "key"
        cls.public = cls.temp / "key.pub"
        subprocess.run(["openssl", "genrsa", "-out", cls.private, "2048"], check=True,
                       stderr=subprocess.DEVNULL)
        subprocess.run(["openssl", "pkey", "-in", cls.private, "-pubout", "-out", cls.public],
                       check=True)

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.d = Path(temp.name)
        self.oci = self.d / "source"
        self.pool = self.oci / "blobs/sha256"
        self.pool.mkdir(parents=True)
        self.image = {"layers": [self.blob(b"fixture")], "config": self.blob(
            b'{"architecture":"amd64","os":"linux"}')}
        self.ref = self.blob(json.dumps(self.image).encode())
        (self.oci / "index.json").write_text(json.dumps({"manifests": [self.ref]}))
        self.payload = dict(sequence=8, channel="crux-os-preview-v1", tag="os-v0.2.0-alpha.8",
                            images={"x86_64": self.ref}, issued=int(time.time()))

    def blob(self, data):
        digest = hashlib.sha256(data).hexdigest()
        (self.pool / digest).write_bytes(data)
        return {"digest": "sha256:" + digest, "size": len(data)}

    def envelope(self, tamper=False):
        data = json.dumps(self.payload).encode()
        signature = subprocess.check_output(
            ["openssl", "dgst", "-sha256", "-sign", self.private], input=data)
        return json.dumps({"data": preview.encoded(data + (b" " if tamper else b"")),
                           "signature": preview.encoded(signature)}).encode()

    def test_signed_payload_and_historical_signature(self):
        self.assertEqual(client.verify(self.envelope(), self.public, "x86_64"), (8, self.ref))
        folder = preview.ROOT / "os-v0.1.0-alpha.1"
        subprocess.run(["openssl", "dgst", "-sha256", "-verify", preview.KEY, "-signature",
                        folder / "SHA256SUMS.sig", folder / "SHA256SUMS"], check=True)

    def test_tampering_and_wrong_key(self):
        for envelope, public in ((self.envelope(True), self.public),
                                 (self.envelope(), preview.KEY)):
            with self.assertRaises(subprocess.CalledProcessError):
                client.verify(envelope, public, "x86_64")

    def test_wrong_channel_version_and_arch(self):
        for key, value in [("channel", "unrelated"), ("tag", "os-v0.2.0-alpha.7"),
                           ("issued", int(time.time()) + 7200)]:
            with patch.dict(self.payload, {key: value}), self.assertRaises(ValueError):
                client.verify(self.envelope(), self.public, "x86_64")
        with self.assertRaises(KeyError):
            client.verify(self.envelope(), self.public, "arm64")
        with self.assertRaises(ValueError):
            preview.inspect_image(self.oci, "arm64")

    def test_content_addressed_reuse_and_tamper(self):
        ref, files = preview.inspect_image(self.oci, "x86_64")
        self.assertEqual(len(files), 3)
        cache = self.d / "cache"
        def download(url, path, size):
            shutil.copyfile(self.pool / url.split("/")[-1], path)
        with patch.object(client, "download", side_effect=download) as fetch:
            client.materialize(cache, ref, "x86_64")
            client.materialize(cache, ref, "x86_64")
            self.assertEqual(fetch.call_count, 3)
            self.assertEqual(preview.inspect_image(cache, "x86_64")[0], ref)
            digest = self.image["layers"][0]["digest"][7:]
            (cache / "blobs/sha256" / digest).write_bytes(b"changed")
            client.materialize(cache, ref, "x86_64")
            self.assertEqual(fetch.call_count, 4)
            (self.pool / digest).write_bytes(b"changed")
            with self.assertRaises(ValueError):
                client.materialize(self.d / "broken", ref, "x86_64")
            self.assertFalse((self.d / "broken/index.json").exists())
            self.assertFalse((self.d / "broken/blobs/sha256" / (digest + ".part")).exists())

    def test_interrupted_layer_is_removed_and_verified_blobs_are_reused(self):
        cache = self.d / "cache"
        digest = self.image["layers"][0]["digest"][7:]
        requests = []

        def download(url, path, size):
            name = url.split("/")[-1]
            requests.append(name)
            if name == digest and requests.count(name) == 1:
                path.write_bytes(b"fix")
                raise OSError("connection lost")
            shutil.copyfile(self.pool / name, path)

        with patch.object(client, "download", side_effect=download):
            with self.assertRaisesRegex(OSError, "connection lost"):
                client.materialize(cache, self.ref, "x86_64")
            self.assertFalse((cache / "index.json").exists())
            self.assertFalse((cache / "blobs/sha256" / (digest + ".part")).exists())
            client.materialize(cache, self.ref, "x86_64")
        self.assertEqual(requests, [self.ref["digest"][7:], self.image["config"]["digest"][7:],
                                    digest, digest])
        self.assertEqual(preview.inspect_image(cache, "x86_64")[0], self.ref)

    def test_stage_reclaims_only_abandoned_layers_before_checking_space(self):
        pool = self.d / "oci/blobs/sha256"
        pool.mkdir(parents=True)
        for path in (pool, pool.parent, pool.parent.parent):
            path.chmod(0o700)
        part = pool / ("a" * 64 + ".part")
        part.write_bytes(b"abandoned")
        sentinel = self.d / "original"
        sentinel.write_bytes(b"keep")
        (pool / ("b" * 64 + ".part")).symlink_to(sentinel)
        (pool / ("c" * 64 + ".part")).hardlink_to(sentinel)
        (pool / ("d" * 64 + ".part")).mkdir()
        for name in ("notes.part", "f" * 64, "a" * 63 + ".part"):
            (pool / name).write_bytes(b"keep")
        before = set(pool.iterdir())
        (self.d / "sequence").write_text("7")
        source = self.d / "installer"
        initial = {"booted": {"image": {"imageDigest": "old"}}}

        def usage(path):
            return SimpleNamespace(free=(5 if part.exists() else 6) * 1024**3)

        with patch.multiple(client, ROOT=self.d, STATE=self.d, SOURCE=source), \
             patch.object(client, "status", return_value=initial), \
             patch.object(client, "download", side_effect=lambda _, path, limit: path.write_bytes(b"feed")), \
             patch.object(client, "verify", return_value=(8, self.ref)), \
             patch.object(client.shutil, "disk_usage", side_effect=usage), \
             patch.object(client, "materialize", side_effect=RuntimeError("ready to fetch")) as fetch:
            client.stage({}, True)
            client.stage({"sequence": 8}, False)
            source.mkdir()
            with self.assertRaisesRegex(ValueError, "already mounted"):
                client.stage({}, False)
            source.rmdir()
            self.assertEqual(set(pool.iterdir()), before)
            with self.assertRaisesRegex(RuntimeError, "ready to fetch"):
                client.stage({}, False)
            fetch.assert_called_once()
            self.assertEqual(set(pool.iterdir()), before - {part})
            self.assertEqual(sentinel.read_bytes(), b"keep")
            with patch.object(client.shutil, "disk_usage", return_value=SimpleNamespace(free=6 * 1024**3 - 1)):
                with self.assertRaisesRegex(ValueError, "6 GiB"):
                    client.stage({}, False)
            fetch.assert_called_once()
            self.assertFalse((self.d / "state.json").exists())
            pool.rename(self.d / "other")
            pool.symlink_to(self.d / "other")
            part.write_bytes(b"outside")
            with self.assertRaisesRegex(ValueError, "cache"):
                client.stage({}, False)
            self.assertEqual(part.read_bytes(), b"outside")

    def test_never_download_through_a_redirected_partial(self):
        cache = self.d / "cache"
        pool = cache / "blobs/sha256"
        pool.mkdir(parents=True)
        target = self.d / "original"
        target.write_bytes(b"keep")
        partial = pool / (self.ref["digest"][7:] + ".part")
        partial.symlink_to(target)
        with patch.object(client, "download") as fetch, self.assertRaises(FileExistsError):
            client.materialize(cache, self.ref, "x86_64")
        fetch.assert_not_called()
        self.assertTrue(partial.is_symlink())
        self.assertEqual(target.read_bytes(), b"keep")

    def test_traversal_and_oversize(self):
        for name, size in [("sha256:../x", 5), ("sha256:" + "f" * 64, 2**40)]:
            with self.assertRaises(ValueError):
                client.descriptor({"digest": name, "size": size})

    def test_publisher_and_device_reject_the_same_uninstallable_images(self):
        layer = self.image["layers"][0]
        for arch, machine in (("x86_64", "amd64"), ("arm64", "arm64")):
            cfg = self.blob(json.dumps({"architecture": machine, "os": "linux"}).encode())
            for layers, config, error in [
                ([], cfg, "layer count"),
                ([layer] * 513, cfg, "layer count"),
                ([dict(layer, size=4 * 1024**3)] * 2, cfg, "Image too large"),
                ([layer], dict(cfg, size=8 * client.LIMIT + 1), "Invalid size"),
            ]:
                with self.subTest(arch=arch, count=len(layers), error=error):
                    ref = self.blob(json.dumps({"layers": layers, "config": config}).encode())
                    (self.oci / "index.json").write_text(json.dumps({"manifests": [ref]}))
                    with self.assertRaisesRegex(ValueError, error):
                        preview.inspect_image(self.oci, arch)
                    with patch.object(client, "download") as transfer, self.assertRaisesRegex(ValueError, error):
                        client.materialize(self.oci, ref, arch)
                    transfer.assert_not_called()
        oversized = dict(self.ref, size=client.LIMIT + 1)
        (self.oci / "index.json").write_text(json.dumps({"manifests": [oversized]}))
        with self.assertRaisesRegex(ValueError, "Invalid size"):
            preview.inspect_image(self.oci, "x86_64")

    def test_pending_update_never_ties_up_the_health_check_with_a_download(self):
        with patch.object(client, "download") as fetch, patch.object(client, "status") as status:
            for check in (True, False):
                client.stage({"pending": {"target": "new"}}, check)
            fetch.assert_not_called()
            status.assert_not_called()

    def test_only_confirmation_waits_for_a_busy_updater(self):
        with (self.d / "lock").open("w") as held, patch.object(client, "STATE", self.d), \
             patch.object(client.os, "umask"), patch.object(time, "sleep") as sleep, \
             patch.object(client, "confirm") as confirm, patch.object(subprocess, "run") as run:
            client.fcntl.flock(held, client.fcntl.LOCK_EX)
            for action in ("status", "rollback", "stage", "check", "confirm"):
                with patch.object(client.sys, "argv", ["crux-update", action]), self.assertRaises(BlockingIOError):
                    client.main()
                if action != "confirm":
                    sleep.assert_not_called()
            self.assertEqual(sleep.call_count, 30)
            confirm.assert_not_called()
            run.assert_not_called()
            def finish_previous_command(seconds):
                (self.d / "state.json").write_text('{"sequence": 8}')
                client.fcntl.flock(held, client.fcntl.LOCK_UN)
            sleep.side_effect = finish_previous_command
            with patch.object(client.sys, "argv", ["crux-update", "confirm"]):
                client.main()
            confirm.assert_called_once_with({"sequence": 8})

    def test_interactive_status_keeps_progress_out_of_json(self):
        with patch.object(subprocess, "check_output", return_value=b'{"status":{"staged":null}}') as command:
            self.assertEqual(client.status(), {"staged": None})
            command.assert_called_once_with(["bootc", "status", "--json"], stderr=subprocess.PIPE)

    def test_replay_downgrade_and_pending(self):
        st = {"booted": {"image": {"imageDigest": "old"}}}
        self.assertIsNone(client.decide(st, {}, 3, 4, "new"))
        self.assertTrue(client.decide(st, {}, 4, 4, "new"))
        self.assertTrue(client.decide(st, {"sequence": 8}, 3, 7, "new"))
        self.assertTrue(client.decide(st, {"pending": True}, 3, 7, "new"))
        self.assertTrue(client.decide(st, {}, 3, 4, "old"))
        for field in ("staged", "rollbackQueued"):
            self.assertTrue(client.decide(st | {field: True}, {}, 3, 4, "new"))

    def test_tv_notified_only_after_staging(self):
        notice = self.d / "crux-preview-staged"
        with patch.multiple(client, STATE=self.d, STAGED_NOTICE=notice), \
             patch.object(client.os, "umask"), patch.object(client.sys, "argv", ["crux-update", "stage"]), \
             patch.object(client, "stage") as stage:
            stage.side_effect = ValueError("bad digest")
            with self.assertRaisesRegex(ValueError, "bad digest"):
                client.main()
            self.assertFalse(notice.exists())
            stage.side_effect = None
            stage.return_value = None
            client.main()
            self.assertFalse(notice.exists())
            stage.return_value = 8
            client.main()
            self.assertEqual(notice.read_bytes(), b"8")
            self.assertEqual(notice.stat().st_mode & 0o777, 0o644)
            # A repeat while pending must not lose the notice.
            stage.return_value = None
            client.main()
            self.assertEqual(notice.read_bytes(), b"8")
            # A failed notification cannot invalidate a successful stage.
            stage.return_value = 9
            with patch.object(client, "atomic", side_effect=OSError("full")):
                client.main()

    def test_download_does_not_overwrite_a_new_deployment_decision(self):
        old = {"image": {"imageDigest": "old"}}
        other = {"image": {"imageDigest": "other"}}
        initial = {"booted": old}
        source = self.d / "installer"
        (self.d / "sequence").write_text("7")
        (self.d / "boot").write_text("current")
        staged = {"staged": {"image": {"imageDigest": self.ref["digest"]}}}
        for change in ({"booted": other}, {"staged": other}, {"rollbackQueued": True}, {}):
            with self.subTest(change=change), patch.multiple(
                client, ROOT=self.d, STATE=self.d, SOURCE=source, BOOT_ID=self.d / "boot"
            ), patch.object(client, "status", side_effect=[initial, initial | change, initial | staged]), \
                 patch.object(client, "download", side_effect=lambda _, path, limit: path.write_bytes(b"feed")), \
                 patch.object(client, "verify", return_value=(8, self.ref)), \
                 patch.object(client.shutil, "disk_usage", return_value=SimpleNamespace(free=10**10)), \
                 patch.object(client, "materialize") as fetch, patch.object(subprocess, "run") as run:
                state = self.d / "state.json"
                if change:
                    with self.assertRaisesRegex(ValueError, "Deployment changed"):
                        client.stage({}, False)
                    run.assert_not_called()
                    self.assertFalse(state.exists())
                else:
                    self.assertEqual(client.stage({}, False), 8)
                    run.assert_called_once_with(["bootc", "upgrade"], check=True)
                    self.assertEqual(json.loads(state.read_text()), {
                        "sequence": 8, "pending": {"boot": "current", "target": self.ref["digest"], "before": "old"}
                    })
                fetch.assert_called_once()
                self.assertFalse(source.is_symlink())

    def test_manual_rollback_explains_older_home_may_not_read_saved_files(self):
        st = {"rollback": {"image": {"imageDigest": "previous"}}}
        with patch.object(client, "STATE", self.d), patch.object(client, "status", return_value=st), \
             patch.object(client.os, "umask"), patch.object(client.sys, "argv", ["crux-update", "rollback"]), \
             patch.object(subprocess, "run") as run, patch("builtins.print") as show:
            client.main()
            run.assert_called_once_with(["bootc", "rollback"], check=True)
            message = show.call_args.args[0]
            self.assertIn("older Home", message)
            self.assertIn("entire profile with Home closed", message)

    def test_failed_finalization_retains_failed_rollback_guard(self):
        history = {"sequence": 8, "failed": "broken",
                   "pending": {"boot": "previous", "before": "old", "target": "new"}}
        boot = self.d / "boot"
        boot.write_text("current")
        st = {"booted": {"image": {"imageDigest": "old"}},
              "rollback": {"image": {"imageDigest": "broken"}}}
        with patch.object(client, "STATE", self.d), patch.object(client, "BOOT_ID", boot), \
             patch.object(client, "status", return_value=st), patch.object(subprocess, "run") as run:
            client.confirm(history)
            run.assert_not_called()
            self.assertEqual(json.loads((self.d / "state.json").read_text()),
                             {"sequence": 8, "failed": "broken", "unconfirmed": "new"})

    def test_previous_boot_keeps_health_check_for_staged_or_queued_target(self):
        history = {"sequence": 8, "pending": {"boot": "previous", "before": "old", "target": "new"}}
        boot = self.d / "boot"
        boot.write_text("current")
        state = self.d / "state.json"
        old = {"image": {"imageDigest": "old"}}
        new = {"image": {"imageDigest": "new"}}
        for change in ({"staged": new}, {"rollback": new, "rollbackQueued": True}):
            state.write_text(json.dumps(history))
            with self.subTest(change=change), patch.object(client, "STATE", self.d), \
                 patch.object(client, "BOOT_ID", boot), patch.object(subprocess, "run") as run, \
                 patch.object(client, "status", return_value={"booted": old, **change}):
                client.confirm(history)
                run.assert_not_called()
                self.assertEqual(json.loads(state.read_text()), history)

    def test_previous_boot_cannot_roll_back_to_an_unconfirmed_target(self):
        history = {"sequence": 8, "pending": {"boot": "previous", "before": "old", "target": "new"}}
        boot = self.d / "boot"
        boot.write_text("current")
        state = self.d / "state.json"
        state.write_text(json.dumps(history))
        st = {"booted": {"image": {"imageDigest": "old"}},
              "rollback": {"image": {"imageDigest": "new"}}}
        with patch.object(client, "STATE", self.d), patch.object(client, "BOOT_ID", boot), \
             patch.object(client, "status", return_value=st), patch.object(subprocess, "run") as run, \
             patch.object(client.os, "umask"), patch.object(client.sys, "argv", ["crux-update", "rollback"]):
            with self.assertRaises(ValueError):
                client.main()
            client.confirm(history)
            retained = json.loads(state.read_text())
            self.assertEqual(retained, {"sequence": 8, "unconfirmed": "new"})
            self.assertIsNone(client.decide(st, retained, 7, 9, "newer"))
            with self.assertRaises(ValueError):
                client.main()
            # A later failed staging attempt leaves the same rollback slot.
            client.confirm({**retained, "sequence": 9,
                            "pending": {"boot": "previous", "before": "old", "target": "newer"}})
            self.assertEqual(json.loads(state.read_text()), {"sequence": 9, "unconfirmed": "new"})
            with self.assertRaises(ValueError):
                client.main()
            run.assert_not_called()

    def test_readiness_requires_the_matching_live_console_process(self):
        (self.d / "ready").touch()  # Old first-frame signal.
        (self.d / "ready-12").touch()  # A previous process in this boot.
        (self.d / "ready-35").symlink_to(self.d / "ready-12")
        (self.d / "ready-36").write_text("bad")
        (self.d / "ready-37").mkdir()
        result = subprocess.CompletedProcess([], 0, stdout="34\n35\n36\n37\n")
        with patch.object(client, "READY_DIR", self.d), patch.object(subprocess, "run", return_value=result) as run:
            self.assertEqual(client.console_signals()[0], set())
            run.assert_called_once_with(["pgrep", "-x", "-u", "greetd", "gyro"],
                                        stdout=subprocess.PIPE, text=True)
            (self.d / "ready-34").touch()
            self.assertEqual(client.console_signals()[0], {"34"})
            result.returncode = 1
            self.assertEqual(client.console_signals()[0], set())

    def test_unusable_readiness_path_cannot_confirm_or_abort_recovery(self):
        folder = self.d / "run"
        signal = self.d / "ready-34"
        signal.touch()
        result = subprocess.CompletedProcess([], 0, stdout="34\n")
        with patch.object(client, "READY_DIR", folder), patch.object(subprocess, "run", return_value=result):
            self.assertEqual(client.console_signals()[0], set())
            folder.touch()
            self.assertEqual(client.console_signals()[0], set())
            folder.unlink()
            folder.symlink_to(self.d, target_is_directory=True)
            self.assertEqual(client.console_signals()[0], set())
            folder.unlink()
            folder.mkdir()
            marker = folder / "ready-34"
            marker.hardlink_to(signal)
            self.assertEqual(client.console_signals()[0], set())
            marker.unlink()
            marker.touch()
            folder.chmod(0o777)
            self.assertEqual(client.console_signals()[0], set())
            folder.chmod(0o755)
            self.assertEqual(client.console_signals()[0], {"34"})

    def test_only_live_regular_profile_markers_defer_without_confirming(self):
        for pid in (10,11,12):
            (self.d / f"ready-{pid}").touch()
        (self.d / "locked-10").symlink_to(self.d / "ready-10")
        (self.d / "locked-11").write_text("bad")
        (self.d / "locked-12").touch()
        (self.d / "locked-13").touch()
        result = subprocess.CompletedProcess([], 0, stdout="10\n11\n12\n")
        with patch.object(client, "READY_DIR", self.d), patch.object(subprocess, "run", return_value=result):
            self.assertEqual(client.console_signals(), ({"10","11"},{"12"}))

    def test_locked_boot_preserves_pending_and_releases_lock_until_unlock(self):
        history = {"sequence": 8, "pending": {"boot": "previous", "before": "old", "target": "new"}}
        boot = self.d / "boot"
        boot.write_text("current")
        state = self.d / "state.json"
        state.write_text(json.dumps(history))
        st = {"booted": {"image": {"imageDigest": "new"}}}
        locked = (set(), {"34"})
        samples = [locked]*4 + [(set(),set()), ({"34"},set()), ({"34"},set())]

        def wait(seconds):
            self.assertEqual(json.loads(state.read_text()), history)
            if seconds == 10:
                with (self.d / "lock").open("w") as free:
                    client.fcntl.flock(free, client.fcntl.LOCK_EX | client.fcntl.LOCK_NB)

        with patch.object(client, "STATE", self.d), patch.object(client, "BOOT_ID", boot), \
             patch.object(client.sys, "argv", ["crux-update", "confirm"]), patch.object(client.os,"umask"), \
             patch.object(client, "status", return_value=st) as status, patch.object(time,"sleep",side_effect=wait), \
             patch.object(client, "console_signals", side_effect=samples), patch.object(subprocess,"run") as run:
            client.main()
            run.assert_not_called()
            self.assertEqual(status.call_count, 2)
            self.assertEqual(json.loads(state.read_text()), {"sequence": 8})

    def test_confirmation_waits_for_one_stable_session(self):
        history = {"sequence": 8, "pending": {"boot": "previous", "before": "old", "target": "new"}}
        boot = self.d / "boot"
        boot.write_text("current")
        st = {"booted": {"image": {"imageDigest": "new"}}}
        samples = [{"11"}, {"12"}, set(), {"12"}, {"12"}]
        with patch.object(client, "STATE", self.d), patch.object(client, "BOOT_ID", boot), \
             patch.object(client, "status", return_value=st), patch.object(time, "sleep") as sleep, \
             patch.object(client, "console_signals", side_effect=[(p, set()) for p in samples]), patch.object(subprocess, "run") as run:
            client.confirm(history)
            self.assertEqual(sleep.call_count, len(samples) - 1)
            run.assert_not_called()
            self.assertEqual(json.loads((self.d / "state.json").read_text()), {"sequence": 8})

    def test_unhealthy_release_only_rolls_back_to_recorded_digest(self):
        history = {"sequence": 8, "pending": {"boot": "previous", "before": "old", "target": "new"}}
        boot = self.d / "boot"
        boot.write_text("current")
        st = {"booted": {"image": {"imageDigest": "new"}}}
        with patch.object(client, "STATE", self.d), patch.object(client, "BOOT_ID", boot), \
             patch.object(client, "status", return_value=st), patch.object(time, "sleep"), \
             patch.object(client, "console_signals", return_value=(set(),set())), patch.object(subprocess, "run") as run:
            with self.assertRaises(ValueError):
                client.confirm(history)
            st["rollback"] = {"image": {"imageDigest": "old"}}
            client.confirm(history)
            self.assertEqual([args[0][0] for args in run.call_args_list],
                             [["bootc", "rollback"], ["systemctl", "reboot"]])
            self.assertEqual(json.loads((self.d / "state.json").read_text()),
                             {"sequence": 8, "failed": "new"})

    def test_health_timeout_rechecks_deployments_before_rollback(self):
        history = {"sequence": 8, "pending": {"boot": "previous", "before": "old", "target": "new"}}
        boot = self.d / "boot"
        boot.write_text("current")
        state = self.d / "state.json"
        initial = {"booted": {"image": {"imageDigest": "new"}},
                   "rollback": {"image": {"imageDigest": "old"}}}
        other = {"image": {"imageDigest": "other"}}
        for change in ({"rollback": other}, {"rollback": None}, {"booted": other},
                       {"staged": other}, {"rollbackQueued": True}):
            state.write_text(json.dumps(history))
            with self.subTest(change=change), patch.object(client, "STATE", self.d), \
                 patch.object(client, "BOOT_ID", boot), patch.object(time, "sleep"), \
                 patch.object(client, "status", side_effect=[initial, initial | change]), \
                 patch.object(client, "console_signals", return_value=(set(),set())), patch.object(subprocess, "run") as run:
                with self.assertRaises(ValueError):
                    client.confirm(history)
                run.assert_not_called()
                self.assertEqual(json.loads(state.read_text()), history)


if __name__ == "__main__":
    unittest.main()
