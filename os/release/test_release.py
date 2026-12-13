import contextlib
import hashlib
import io
import tarfile
import prepare
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import sys

from prepare import package_sources
import publish


class ReleaseTests(unittest.TestCase):
    tag = "os-v0.1.0-alpha.1"

    def test_only_numbered_prereleases(self):
        for tag in ["v1", "os-v1.0.0", "os-v0.1.0-rc.0", "os-v1.0.1-rc.2/other", "../alpha"]:
            with self.assertRaises(ValueError):
                publish.filenames(tag)
        self.assertEqual(len(publish.files(self.tag)), 8)

    def test_invalid_manifest(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "sums"
            row = "a" * 64 + "  x.iso\n"
            for data in ["", row * 2, row.replace("x.iso", "../x.iso"), "bad  x.iso"]:
                path.write_text(data)
                with self.assertRaises(ValueError):
                    publish.manifest(path, ["x.iso"])

    def test_digest_and_download_gate(self):
        with tempfile.TemporaryDirectory() as tmp:
            file = Path(tmp) / "example.iso"
            file.write_bytes(b"tested")
            publish.verify(file, hashlib.sha256(b"tested").hexdigest())
            file.write_bytes(b"truncated")
            with self.assertRaises(ValueError):
                publish.verify(file, hashlib.sha256(b"tested").hexdigest())

        def bad_download(command, **kwargs):
            self.assertEqual(command[0], "curl")
            Path(command[command.index("--output") + 1]).write_bytes(b"wrong")

        with patch.object(sys, "argv", ["publish.py", self.tag, "--publish"]), \
             patch.object(publish.subprocess, "run", side_effect=bad_download) as run:
            with self.assertRaises(ValueError):
                publish.main()
            self.assertEqual(run.call_count, 1)

    def test_prepare_and_publish_two_tested_architectures(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            tag = "os-v2.0.0-rc.1"
            for name in ("GPL-3.0.txt", "LGPL-3.0.txt"):
                (folder / name).write_text("fixture")
            for arch in ("arm64", "x86_64"):
                candidate = folder / f"installer-{arch}"
                candidate.mkdir()
                image = f"Crux-Garden-OS-{arch}.iso"
                (candidate / image).write_bytes(arch.encode())
                (candidate / f"SHA256SUMS-{arch}").write_text(prepare.checksums(candidate, [image]))
                (candidate / f"packages-{arch}.tsv").write_text("pkg\tpkg-1-1.src.rpm\tMIT")
                with tarfile.open(candidate / "Home-sources.tar.gz", "w:gz") as kit:
                    for name in ("tv/Home.qml", "os/poc/home.ks", "plasma-src/LICENSE"):
                        kit.addfile(tarfile.TarInfo(name))
            out = folder / "out"
            with patch.object(prepare, "ROOT", folder), patch.object(sys, "argv", [
                    "prepare.py", tag, str(folder), str(out)]), contextlib.redirect_stdout(io.StringIO()):
                prepare.main()
            (folder / tag / "notes.md").write_text("{base}/{x86} {base}/{arm}")
            commands = []

            def fake_run(command, **kwargs):
                if command[0] == "curl":
                    dest = Path(command[command.index("--output") + 1])
                    dest.write_bytes((out / dest.name).read_bytes())
                else:
                    commands.append(command)
                    for image in publish.filenames(tag):
                        self.assertIn(f"https://iso.crux.garden/{tag}/{image}", kwargs["input"])
                        self.assertFalse(any(arg.endswith(image) for arg in command))

            with patch.object(publish, "ROOT", folder), \
                 patch.object(sys, "argv", ["publish.py", tag, "--publish"]), \
                 patch.object(publish.subprocess, "run", side_effect=fake_run), \
                 patch.object(publish.subprocess, "check_output", return_value="same-commit"), \
                 contextlib.redirect_stdout(io.StringIO()):
                publish.main()
            self.assertEqual(len(commands), 1)
            self.assertEqual(commands[0][:4], ["gh", "release", "create", tag])
            self.assertIn("--prerelease", commands[0])

    def test_codec_redistribution(self):
        for arch in ("x86_64", "aarch64"):
            suffix = "2.6.0-3.fc44"
            for package in ("openh264", "gstreamer1-plugin-openh264", "mozilla-openh264"):
                with self.assertRaisesRegex(ValueError, "Bundled OpenH264"):
                    package_sources(f"{package}-{suffix}.{arch}\topenh264-{suffix}.src.rpm\tBSD-2-Clause")
            stub = f"noopenh264-2.6.0-4.fc44.{arch}\tnoopenh264-2.6.0-4.fc44.src.rpm\tBSD-2-Clause"
            self.assertIn("/noopenh264/", package_sources(stub))

    def test_koji_sources(self):
        raw = "qt6-qtbase-6.11.3-1.fc44.x86_64\tqt6-qtbase-6.11.3-1.fc44.src.rpm\tLGPL-3.0-only"
        self.assertIn("/qt6-qtbase/6.11.3/1.fc44/src/", package_sources(raw))
        with self.assertRaises(ValueError):
            package_sources("missing\t(none)\tMIT")


if __name__ == "__main__":
    unittest.main()
