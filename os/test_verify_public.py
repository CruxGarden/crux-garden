import base64
import json
from pathlib import Path
import subprocess
import unittest
from unittest.mock import patch

import verify_public as public


class PreviewTests(unittest.TestCase):
    def setUp(self):
        fixture = Path(__file__).resolve().parents[1] / "apps/os-installer/fixtures"
        self.feed = (fixture / "channel.json").read_bytes()
        self.sums = (fixture / "SHA256SUMS").read_bytes()
        self.sig = base64.b64decode((fixture / "signature.b64").read_bytes())
        self.tag = "os-v0.2.0-alpha.7"
        self.commit = "e2d14853a55e4d509a17a70c0ea11de196f6aeb5"
        self.ref = {"type": "commit", "sha": self.commit}
        self.images = [line.split()[1] for line in self.sums.decode().splitlines()
                       if line.split()[1].startswith("Crux-")]
        self.release = {
            "tag_name": self.tag, "draft": False,
            "assets": [{"name": name, "state": "uploaded"} for name in
                       sorted(public.SUPPORT | {"SHA256SUMS", "SHA256SUMS.sig", "channel.json"})],
            "body": "\n".join(f"[{name}]({public.updater.URL}/{self.tag}/{name})"
                              for name in self.images),
        }
        self.samples = []
        self.get = self.enterContext(patch.object(public, "fetch", side_effect=self.fetch))

    def fetch(self, url, *, sample=False):
        if sample:
            self.samples.append(url)
            return bytes(64)
        if url.endswith("/git/ref/tags/" + self.tag):
            return json.dumps({"object": self.ref}).encode()
        if url.endswith("/releases/tags/" + self.tag):
            return json.dumps(self.release).encode()
        return {"channel.json": self.feed, "SHA256SUMS": self.sums,
                "SHA256SUMS.sig": self.sig}[url.split("/")[-1]]

    def test_release(self):
        self.assertEqual(public.check(self.commit, 7), (self.tag, self.commit))
        self.assertCountEqual(self.samples, [f"{public.updater.URL}/{self.tag}/{image}"
                                             for image in self.images])
        self.assertEqual(len(self.samples), 4)

    def test_not_the_requested_build(self):
        with self.assertRaisesRegex(ValueError, "expected"):
            public.check("0" * 40)

    def test_same_commit_older_run(self):
        with self.assertRaisesRegex(ValueError, "differs from run"):
            public.check(self.commit, 8)

    def test_wrong_tag_target(self):
        self.ref["sha"] = "0" * 40
        with self.assertRaisesRegex(ValueError, "Git tag"):
            public.check()

    def test_draft(self):
        self.release["draft"] = True
        with self.assertRaisesRegex(ValueError, "public release"):
            public.check()

    def test_missing_asset(self):
        self.release["assets"].pop()
        with self.assertRaisesRegex(ValueError, "assets"):
            public.check()

    def test_incomplete_notes(self):
        self.release["body"] = self.release["body"].splitlines()[0]
        with self.assertRaisesRegex(ValueError, "link"):
            public.check()

    def test_corrupt_checksums(self):
        self.sums += b"\n"
        with self.assertRaises(subprocess.CalledProcessError):
            public.check()

    def test_mirror_mismatch(self):
        self.get.side_effect = lambda url: (b"different" if url.startswith(public.GITHUB)
                                            else self.fetch(url))
        with self.assertRaisesRegex(ValueError, "disagree"):
            public.check()


class RangeTests(unittest.TestCase):
    def test_must_be_partial(self):
        for result in (bytes(64) + b"200", bytes(3) + b"206"):
            with patch.object(subprocess, "check_output", return_value=result):
                with self.assertRaisesRegex(ValueError, "Range unavailable"):
                    public.fetch("https://example.invalid/image", sample=True)


if __name__ == "__main__":
    unittest.main()
