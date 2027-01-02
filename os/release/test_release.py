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

    def test_fedora_builders_include_wayland_and_tv_echo_dependencies(self):
        release = Path(__file__).resolve().parent
        for script in (release.parent / "poc/build-arm", release / "build-guest",
                       release / "check-fedora-home"):
            with self.subTest(builder=script.name):
                commands = script.read_text().replace("\\\n", " ").splitlines()
                sdk, = (line.split() for line in commands if "wayland-devel" in line.split())
                if script.name == "build-arm":
                    self.assertIn('--installroot="$sdk"', sdk)
                self.assertIn("pkgconf-pkg-config", sdk)
                self.assertIn("rpm", sdk)
                self.assertIn("speexdsp-devel", sdk)
                self.assertIn("qt6-qtwebengine-devel", sdk)
                self.assertIn("qt6-qtmultimedia-devel", sdk)
                self.assertIn("openssl-devel", sdk)
        recipe = (release.parent / "poc/Containerfile.deps").read_text()
        runtime = recipe.split("dnf -y install", 1)[1].split(";", 1)[0].split()
        self.assertIn("speexdsp", runtime)
        self.assertNotIn("speexdsp-devel", runtime)
        self.assertIn("qt6-qtwebengine", runtime)
        self.assertNotIn("qt6-qtwebengine-devel", runtime)

    def test_netinst_mirror_has_bounded_retries(self):
        import shlex
        guest = Path(__file__).with_name("build-guest").read_text()
        command, = (line for line in guest.replace("\\\n", " ").splitlines()
                    if "Fedora-Everything-netinst-" in line)
        args = shlex.split(command)
        self.assertIn("--retry-all-errors", args)

        def positive(flag):
            value = int(args[args.index(flag) + 1])
            self.assertGreater(value, 0)
            return value

        positive("--speed-limit")
        self.assertLess(positive("--speed-time"), positive("--max-time"))
        # curl lets its last attempt finish after the retry window.
        self.assertLessEqual(positive("--retry-max-time") + positive("--max-time"), 720)

    def test_installed_tv_policy_is_only_namespace_chroot(self):
        image = (Path(__file__).resolve().parents[1] / "poc/Containerfile").read_text()
        # Exercise the image command without accessing a real policy store.
        import subprocess
        script, = (part.split("\n# ", 1)[0] for part in image.split("\nRUN ")[1:]
                   if "crux_tv_sandbox.cil" in part)
        with tempfile.TemporaryDirectory() as scratch:
            script = script.replace("/tmp/crux_tv_sandbox.cil", "./crux_tv_sandbox.cil")
            stubs = r"""
rpm() { echo "$arch"; }
semodule() {
    case "$*" in
        "-s targeted --noreload -i ./crux_tv_sandbox.cil") cat "$5" > checked ;;
        "-s targeted -l") echo crux_tv_sandbox ;;
        *) exit 3 ;;
    esac
}
"""
            for arch in ("aarch64", "x86_64"):
                subprocess.run(["/bin/sh", "-c", stubs + script], cwd=scratch,
                               env={"arch": arch, "PATH": "/usr/bin:/bin"}, check=True)
                checked = Path(scratch, "checked")
                if arch == "aarch64":
                    self.assertFalse(checked.exists())
                else:
                    self.assertEqual(checked.read_text(), "(allow xdm_t self (cap_userns (sys_chroot)))\n")
                self.assertFalse(Path(scratch, "crux_tv_sandbox.cil").exists())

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
                rpm_arch = "aarch64" if arch == "arm64" else "x86_64"
                (candidate / f"packages-{arch}.tsv").write_text(f"pkg-1-1.{rpm_arch}\tpkg-1-1.src.rpm\tMIT")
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

    def test_inventory_requires_native_packages_and_rejects_foreign_rows(self):
        def row(arch):
            return f"pkg-1-1.fc44.{arch}\tpkg-1-1.fc44.src.rpm\tMIT\n"

        common = "gpg-pubkey-abc-123.(none)\t(none)\t(none)\n" + row("noarch")
        for target, native, foreign in (("x86_64", "x86_64", "aarch64"), ("arm64", "aarch64", "x86_64")):
            raw = common + row(native)
            table = package_sources(raw, target)
            self.assertIn(f".{native}\t", table)
            self.assertIn(".noarch\t", table)
            self.assertNotIn("gpg-pubkey", table)
            for invalid in ("", common, row(foreign), raw + row(foreign), raw + row("unknown"),
                            f"{native}\tpkg-1-1.src.rpm\tMIT"):
                with self.subTest(target=target, inventory=invalid), self.assertRaises(ValueError):
                    package_sources(invalid, target)
        self.assertIn(".i686\t", package_sources(row("x86_64") + row("i686"), "x86_64"))
        with self.assertRaises(ValueError):
            package_sources(row("aarch64") + row("i686"), "arm64")
        with self.assertRaises(ValueError):
            package_sources(row("i686"), "x86_64")
        with self.assertRaises(ValueError):
            package_sources(row("aarch64"), "aarch64")

    def test_codec_redistribution(self):
        for target, arch in (("x86_64", "x86_64"), ("arm64", "aarch64")):
            suffix = "2.6.0-3.fc44"
            for package in ("openh264", "gstreamer1-plugin-openh264", "mozilla-openh264"):
                with self.assertRaisesRegex(ValueError, "Bundled OpenH264"):
                    package_sources(f"{package}-{suffix}.{arch}\topenh264-{suffix}.src.rpm\tBSD-2-Clause", target)
            stub = f"noopenh264-2.6.0-4.fc44.{arch}\tnoopenh264-2.6.0-4.fc44.src.rpm\tBSD-2-Clause"
            self.assertIn("/noopenh264/", package_sources(stub, target))

    def test_koji_sources(self):
        raw = "qt6-qtbase-6.11.3-1.fc44.x86_64\tqt6-qtbase-6.11.3-1.fc44.src.rpm\tLGPL-3.0-only"
        self.assertIn("/qt6-qtbase/6.11.3/1.fc44/src/", package_sources(raw, "x86_64"))
        with self.assertRaises(ValueError):
            package_sources("missing-1-1.x86_64\t(none)\tMIT", "x86_64")


if __name__ == "__main__":
    unittest.main()
