import contextlib
import io
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import verify_fedora as public

SHA = "a" * 40
TAG = "fedora-preview-11"


class PublicTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.out = self.root / "verified"
        self.release = dict(tag_name=TAG, draft=False, prerelease=True, assets=[])
        for product in ("home", "installer"):
            for arch in ("x86_64", "aarch64"):
                (self.root / f"crux-garden-{product}-preview-0.1.3-{arch}.rpm").write_bytes(b"rpm")
            (self.root / f"{product}-scene-sources.tar.gz").write_bytes(b"source")
        (self.root / "SOURCE").write_text(SHA + "\n")
        (self.root / "SHA256SUMS").write_text("".join(
            f"{public.digest(p)}  {p.name}\n" for p in sorted(self.root.iterdir())))
        for p in self.root.iterdir():
            self.release["assets"].append(dict(name=p.name, size=p.stat().st_size, state="uploaded"))
        self.requests = []

    def command(self, argv, check):
        self.assertTrue(check)
        if argv[0] == "curl":
            name = argv[-1].split("/")[-1]
            Path(argv[-2]).write_bytes((self.root / name).read_bytes())
        else:
            self.assertEqual(argv[:3], ["gh", "attestation", "verify"])
            self.assertEqual(argv[argv.index("--source-digest")+1], SHA)
            self.assertIn("refs/heads/main", argv)
            self.assertIn(public.REPO + "/.github/workflows/fedora-preview.yml", argv)
            self.assertIn("--deny-self-hosted-runners", argv)
            self.requests.append(argv[3].name)

    def verify(self, command=None, expected=SHA):
        with patch.object(public.subprocess, "run", side_effect=command or self.command), \
                patch.object(public.subprocess, "check_output", side_effect=[json.dumps(self.release), SHA]):
            with contextlib.redirect_stdout(io.StringIO()):
                public.verify(TAG, expected, self.out)

    def test_selects_only_numbered_fedora_releases(self):
        self.assertEqual(public.latest(["fedora-preview-9", "home-v0.1.40", TAG,
                                        "fedora-preview-12test", "fedora-preview-020"]), TAG)

    def test_all_assets_attested(self):
        self.verify()
        self.assertEqual(len(self.requests), 8)
        self.assertEqual(set(self.requests), {p.name for p in self.out.iterdir()})
        with self.assertRaisesRegex(ValueError, "new output"):
            self.verify()

    def test_wrong_revision_or_unpublished(self):
        with self.assertRaisesRegex(ValueError, "tag commit"):
            self.verify(expected="b"*40)
        self.release["draft"] = True
        with self.assertRaisesRegex(ValueError, "published"):
            self.verify()
        self.assertFalse(self.requests)

    def test_unknown_name_or_mixed_architectures(self):
        item = next(i for i in self.release["assets"] if i["name"].endswith(".rpm"))
        item["name"] = item["name"].replace("0.1.3", "0.1.4")
        with self.assertRaisesRegex(ValueError, "architecture"):
            self.verify()
        item["name"] = "../test.rpm"
        with self.assertRaisesRegex(ValueError, "name"):
            self.verify()
        self.assertFalse(self.requests)

    def test_failed_attestation_or_changed_file_retains_no_download(self):
        def fail(argv, check):
            self.command(argv, check)
            if len(self.requests) == 3:
                raise subprocess.CalledProcessError(1, "gh")
        with self.assertRaises(subprocess.CalledProcessError):
            self.verify(fail)
        self.assertFalse(self.out.exists())
        next(self.root.glob("*.rpm")).write_bytes(b"bad")
        with self.assertRaisesRegex(ValueError, "checksums"):
            self.verify()
        self.assertFalse(self.out.exists())


if __name__ == "__main__":
    unittest.main()
