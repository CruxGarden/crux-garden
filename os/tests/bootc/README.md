# OS-13 · Offline update and rollback

**December 12, 2026 · Proceed with controlled Fedora bootc trials.** The released x86-64 alpha.1 installed from emulated USB, booted a second deployment and returned to the original with the latest synthetic data intact. [Selected console output and image digests](results.txt) · [Image build and original install](../../poc/README.md) · [Hardware test checklist](../../../docs/projects/os/first-install.md)

The installer records a local source at `oci:/run/install/repo/crux.oci`. That path normally disappears when the installer is removed. We mounted **separate test media** there inside a disposable VM. The published OS has no update feed. Never run this test on an owner's machine.

## Observations

| Boot | Running deployment | Evidence |
| --- | --- | --- |
| 1 | Released alpha.1 | Home started. The test created synthetic data. `bootc upgrade` reused 70 layers and staged one 129-byte compressed layer. The running image stayed unchanged. |
| 2 | 44.20261212.1-lab | The new marker appeared in /usr. The original was available for rollback. File hashes, modes, UID and GID matched. The test edited the save and user file, inserted another database row and ran `bootc rollback`. |
| 3 | Released alpha.1 | The original digest returned, the marker disappeared and the lab image occupied the rollback slot. Both SQLite rows survived. The second inventory matched, including edits from boot 2. |

On each boot, Home and the scripted Gyro interaction worked, the administrator could log in, SELinux was enforcing and no system units had failed. The guest powered off and `qemu-img check` found no disk errors. One successful poweroff does not establish shutdown reliability. Track the SELinux test-label diagnostic and fstab advisory from the [original run](../../poc/README.md#reference-run--december-12-2026).

The inventory covers a save, synthetic secret and SQLite file under /var/lib, an administrator-owned file under /var/home and a local /etc setting. **Rolling back the OS kept newer data.** Plan for the older app to read data written by the newer app. This test changed no application code or database schema.

OS-13 remains partial. Compare the alternative base, test a durable signed source and real application changes, interrupt an update and recover from a failed boot. Hardware, ARM updates and automatic recovery remain untested.

## Reproduce in a fresh scratch directory

Recorded on Linux 7.2.15-1-omarchy, QEMU 11.1.2 with KVM, matching 4 MiB OVMF files, Fedora 44 guest with kernel 7.3.8 and Qt 6.11.3. The original run used QMP screenshots and keystrokes. These Bash commands open a window instead. Use x86-64 Linux, Python 3, bsdtar and mkisofs. Set `repo` to the checkout root and `OVMF_CODE` and `OVMF_VARS` to the firmware and variables template. Put the [released ISO](https://github.com/CruxGarden/crux-garden/releases/tag/os-v0.1.0-alpha.1) in the scratch directory.

```bash
set -eu
lab="$repo/os/tests/bootc"
iso=Crux-Garden-OS-0.1.0-alpha.1-x86_64.iso
grep "  $iso$" "$repo/os/release/os-v0.1.0-alpha.1/SHA256SUMS" | sha256sum -c -
for name in nvram.fd test.qcow2 media crux.oci test-media.iso; do
    test ! -e "$name" || exit 1
done
mkdir media
bsdtar -xf "$iso" crux.oci
python3 "$lab/make_fixture.py" crux.oci media/crux.oci >media/update.digest
cp "$lab/probe" media/
mkisofs -quiet -R -J -joliet-long -V CGTEST -o test-media.iso media
qemu-img create -f qcow2 test.qcow2 40G
cp "$OVMF_VARS" nvram.fd
vm=(qemu-system-x86_64 -machine q35,accel=kvm -cpu host -smp 4 -m 8192
    -nodefaults -nic none -device virtio-vga,xres=1280,yres=720 -device virtio-rng-pci
    -drive file="$OVMF_CODE",if=pflash,format=raw,unit=0,readonly=on
    -drive file=nvram.fd,if=pflash,format=raw,unit=1
    -drive file=test.qcow2,id=disk,if=none,format=qcow2,discard=unmap
    -device virtio-blk-pci,drive=disk,bootindex=1)
"${vm[@]}" -no-reboot -serial file:install.log -device qemu-xhci \
    -drive file="$iso",if=none,id=usb,readonly=on,format=raw \
    -device usb-storage,drive=usb,bootindex=2
```

Choose the media test and install entry. Use the [installer steps](../../poc/INSTALL.md) with a disposable administrator named **labuser**. Wait for installation to finish and the VM to exit on reboot. In the same host shell, boot the installed disk with the fixture attached.

```bash
"${vm[@]}" -smbios type=1,serial=crux-update-test -serial file:boot.log \
    -drive file=test-media.iso,if=none,id=cd,media=cdrom,readonly=on,format=raw \
    -device ide-cd,drive=cd,bootindex=2
```

On **each** boot, confirm Home → Space → Gyro → Esc → Home. Press Ctrl+Alt+F2, log in as labuser, run `sudo bash` and mount the read-only fixture inside the guest.

```bash
mkdir -p /run/install/repo
mount -o ro /dev/sr0 /run/install/repo
cd /run/install/repo
```

Run **one** step per boot. Stop on any failure. Capture the output before rebooting.

1. Run `bash probe stage`, expect `PASS stage`, then `reboot`.
2. Run `bash probe rollback`, expect `PASS rollback`, then `reboot`.
3. Run `bash probe verify`, expect `PASS verify`, then `poweroff`.

After QEMU exits, run `qemu-img check test.qcow2` on the host. The probe compares the lab deployment against the digest generated with this fixture. Compression can vary across Python versions. Keep the test media, logs and guest disk out of Git.
