# Crux Garden OS · Quick install

## Choose your setup

[0.1.0-alpha.1](https://github.com/CruxGarden/crux-garden/releases/tag/os-v0.1.0-alpha.1) is an unsigned, offline demo. Home and Gyro use sample content. There’s no live AI or automatic update service.

> **Use a blank disk.** The public ISO starts an installer. Choose a virtual machine (VM) to avoid changing your PC’s partitions.

### Download and verify
Choose by the computer or VM you’ll boot.

[**x86-64 · 2.59 GB**](https://iso.crux.garden/os-v0.1.0-alpha.1/Crux-Garden-OS-0.1.0-alpha.1-x86_64.iso) for Intel or AMD UEFI PCs and VMs

[**ARM64 · 2.57 GB**](https://iso.crux.garden/os-v0.1.0-alpha.1/Crux-Garden-OS-0.1.0-alpha.1-arm64.iso) for ARM UEFI VMs only

In the download folder, replace `IMAGE.iso` with the filename. Compare the result with [SHA256SUMS](https://iso.crux.garden/os-v0.1.0-alpha.1/SHA256SUMS). Stop if it differs.

**Windows PowerShell**  `Get-FileHash IMAGE.iso -Algorithm SHA256`

**macOS**  `shasum -a 256 IMAGE.iso`

**Linux**  `sha256sum IMAGE.iso`

### Option A · Flash a USB and boot a PC
1. Open [balenaEtcher](https://etcher.io/) on Windows, macOS or Linux. Select the x86-64 ISO file and target an empty USB stick (8 GB suggested).
2. Check the USB model and size. **Flashing erases the stick.** Click **Flash**, wait for validation and eject it. Decline any format prompt.
3. With the PC off, disconnect all drives except the blank target SSD. Plug in the USB, keyboard and display. Start the PC and select the USB’s **UEFI** entry in the boot menu.

### Option B · Start a VM
Create a Linux VM with UEFI, 4–6 virtual CPUs, 8 GiB RAM and a blank 40 GiB virtual disk. Attach the ISO as a virtual DVD and start the VM. In Parallels on Apple Silicon, use ARM64, VirtIO graphics and **3D acceleration off**.

On an ARM64 QEMU VM, the installer menu can appear in the VM’s serial console while the display stays blank. Use the serial console to make your installation choices. After ejecting the ISO and booting from disk, switch back to the graphical display for Home.

## Install and start Home

### USB and VM installation
> **Stop if you see unexpected disks or a request to reclaim space.** Press **q** at the main menu to quit before installation begins.

1. Choose the media test and install entry. If the check passes, wait for the text menu. Type the option number and press **Enter**. Press **c** and Enter to continue.
2. Open **Installation Destination**. “Kickstart insufficient” means a disk choice is needed. Check the blank disk’s size and model. Select **Use Free Space**, then **Standard Partition**.
3. Under **User creation**, create a user and password. Keep **Administrator** enabled for maintenance.
4. Recheck the disk and account. Press **b** and Enter to begin. Once installation finishes, remove the USB or eject the virtual DVD. Reboot from disk.

### First boot
Home opens automatically. Press **Space** to visit Gyro and **Esc** to return. For shutdown, press **Ctrl+Alt+F2**, sign in and run `sudo systemctl poweroff`.

### Other ways to try it
**Private builds** · [Try Crux Garden](../../../os/poc/TRY.md) runs in a VM or browser. The [desktop app](../../../apps/home-desktop/README.md) runs Home on your existing OS.

**Live USB** · If you have the private runner, flash its **.img** instead of the ISO. Leave it connected until shutdown. Changes disappear on power-off.

[Installation help and console controls](../../../os/poc/INSTALL.md) · Physical hardware and Secure Boot remain unverified.
