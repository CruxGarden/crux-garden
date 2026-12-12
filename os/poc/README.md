# Crux Garden OS · Home POC

[Installation and controls](INSTALL.md) · [OS plan](../../docs/projects/os/README.md) · [Home](../../docs/projects/home/README.md)

A private x86-64 Fedora 44 bootc experiment for OS-13. Anaconda installs an embedded OCI directory offline. On startup greetd opens a single Cage Wayland session on VT1 as an unprivileged user. The owner uses a separate console on VT2. SSH and automatic image updates are masked. This POC trusts the installation medium. Check the ISO digest before use. The installed image references a path on that medium and has no long-term update source.

The renderer uses the encounter study, Opal ring shader, final Orb component, native Plasma module and the same TV adjustments for 8-bit RGB, dithering and anti-aliasing. The console selects the active display, scales the 960 × 540 layout and preserves its aspect ratio. Use one connected display at boot. The greeting and conversation use fixed samples. This build has no real voice processing or household services.

## Rebuild the source kit

Start with a fresh Linux checkout, Node 22, npm, Python 3, Git, GNU patch and the separate Plasma UI repository. The reference build used monorepo base `fdb8f54699f0ee08167c4c4a8a8b2628f1ec9564` with this recipe applied. Pass the absolute Plasma checkout path in `PLASMA_REPO`. From the monorepo root run the following.

```bash
set -euo pipefail
npm ci
os/poc/check
scratch=$(mktemp -d)
git -C "$PLASMA_REPO" archive 09ecfb73c589634b108802287496139591a5b886 \
  -- plasma-native src package.json LICENSE | gzip -1 > "$scratch/plasma.tar.gz"
os/poc/prepare "$scratch/src" "$scratch/plasma.tar.gz"
tar -czf "$scratch/Home-sources.tar.gz" -C "$scratch/src" tv fonts plasma-src LICENSE \
  -C "$PWD" os/poc
```

## Build in a disposable Fedora 44 x86-64 VM

Transfer only `Home-sources.tar.gz` to the VM. Start a root Bash shell in its directory. Use a fresh builder with curl, working network, loop devices and enough storage. The reference VM used a 100 GiB sparse disk. The installer ISO and runtime image are built inside the guest.

```bash
set -euo pipefail
dnf install -y podman skopeo lorax
dnf install -y --setopt=install_weak_deps=False qt6-qtbase-devel qt6-qtdeclarative-devel \
  qt6-qtwayland-devel qt6-qtmultimedia-devel qt6-qtshadertools-devel qt6-qttools-devel \
  woff2-tools nodejs22 gcc-c++ cmake ninja-build git patch
w=$(mktemp -d /var/tmp/crux.XXXXXX)
tar xzf Home-sources.tar.gz -C "$w"
cd "$w"
os/poc/compile "$w"
os/poc/check "$w"
curl -fL --retry 3 -o everything.iso \
  https://download.fedoraproject.org/pub/fedora/linux/releases/44/Everything/x86_64/iso/Fedora-Everything-netinst-x86_64-44-1.7.iso
mkdir -p deps image
cp os/poc/Containerfile.deps deps/Containerfile
podman pull "$(awk '/^FROM / {print $2}' deps/Containerfile)"
podman build --network=host --pull=never -t localhost/crux-deps:44 deps
cp -a payload os/poc/{Containerfile,session,greetd.toml,home.ks} image/
os/poc/make-iso "$w/image" "$w/everything.iso"
cd image
sha256sum -c SHA256SUMS
```

Keep the ISO, `packages.txt` and `SHA256SUMS` together outside Git. The base digest and installer checksum are pinned. Fedora package updates and timestamps can change the resulting digest. The scene smoke test catches early QML load failures. Always test the graphical session from an actual installed disk too.

## VM check

Use QEMU/KVM on x86-64 Linux. Set `OVMF_CODE` and `OVMF_VARS` to the matching 4 MiB UEFI firmware and variables template files. Use a new directory with only the ISO. The example opens a window for keyboard interaction. The recorded run used the same virtual hardware headless with QMP screenshots and key events.

```bash
set -eu
test ! -e test.qcow2 && test ! -e nvram.fd || exit 1
qemu-img create -f qcow2 test.qcow2 40G
cp "$OVMF_VARS" nvram.fd
machine=(qemu-system-x86_64 -machine q35,accel=kvm -cpu host -smp 8 -m 10240
  -nodefaults -nic none -device virtio-vga,xres=1280,yres=720 -device virtio-rng-pci
  -drive file="$OVMF_CODE",if=pflash,format=raw,unit=0,readonly=on
  -drive file=nvram.fd,if=pflash,format=raw,unit=1
  -drive file=test.qcow2,id=disk,if=none,format=qcow2,discard=unmap
  -device virtio-blk-pci,drive=disk,bootindex=1)
"${machine[@]}" -no-reboot -serial file:install.log \
  -drive file=Crux-Garden-OS-x86_64.iso,if=none,id=cd,media=cdrom,readonly=on,format=raw \
  -device ide-cd,drive=cd,bootindex=2
qemu-img check test.qcow2
"${machine[@]}" -serial file:boot.log
```

Follow [the interactive steps](INSTALL.md) during the first run. Stop if installation fails. In the second run verify Home automatically appears. Press Space, wait for the scripted exchange and press Esc. From the owner console run `sudo bootc status`, `getenforce` and `systemctl --failed`. Reboot and repeat the Home check.

## Reference run · December 12, 2026

- ISO SHA-256 `c99b261b4ded63015d32472e35b7dfd6f6edf38880ff9fd3e70c176531499bd5` (2,591,162,368 bytes).
- Installed OCI digest `sha256:d51515c2cc5b216fe2d808eb29429e37ad7ad56ab0b492ddf7e2f6d9507039fa`.
- Linux 7.2.15 host, QEMU 11.1.2, Fedora builder kernel 6.19.10, Podman 5.8.1, Lorax 44.7. Installed kernel 7.3.8, Qt 6.11.3, Cage 0.3.1, greetd 0.10.3.
- Media check, disconnected install, separate disk boot, Home → scripted Gyro → Home, owner login, matching bootc digest and reboot to Home passed. SELinux enforcing, zero failed system units. The serial console and virtual display can show boot diagnostics. Running bootc status logged an invalid test label and an fstab reload advisory. Investigate before deployment testing.
- The original bootc Kickstart command required a network adapter. Use the local ostreecontainer path here. The file-based QML scene needs Gestures.qml even though a copy is embedded for a different entry point. The reference ISO contains an extra unused copy of the Plasma module in a nested qml directory from a repeat compile. The current staging script prevents that duplication and passed a clean source-kit build.
- Proceed with private VM demonstrations. Hardware qualification, graphics performance, signed distribution, package and source obligations, update and rollback with persistent data, and recovery remain open. OS-13 is partial.
