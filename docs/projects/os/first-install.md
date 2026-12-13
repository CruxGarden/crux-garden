# First physical install · Crux Garden OS 0.1.0-alpha.1

This is an **installer**. It writes an operating system to a disk. For a first hardware test, use a spare Intel or AMD x86-64 UEFI PC with **one blank SSD**. If you can't disconnect the everyday drives, [use a VM](../../../os/poc/INSTALL.md) instead.

The goal is to boot straight into Botanical Plasma Home twice, try Gyro on the intended display and shut down cleanly. The unsigned alpha runs a scripted demo offline. It has no live assistant, automatic updates or recovery wizard. Use test data only.

**Have integrated Radeon graphics and an RTX card?** Start with the Radeon enabled and selected as the primary GPU in firmware. Connect the TV to the motherboard HDMI port. If the machine is still being assembled, try this run before adding the RTX card. [Why the port matters](#graphics-and-motion)

## Before turning on the test PC

- Have a keyboard, one monitor or TV, a disposable USB stick (8 GB or larger suggested) and a dedicated blank SSD ready. The [virtual USB test](../../../os/tests/bootc/README.md) used four virtual CPUs, 8 GiB RAM and a 40 GiB disk. A 64 GB or larger SSD gives some room. Hardware minimums are unknown.
- This release has no qualified physical machines, Secure Boot configuration or proprietary NVIDIA driver support. The ARM64 release is for UEFI virtual machines. Skip Macs and ARM boards for this test.
- [Download the x86-64 ISO (2.59 GB)](https://iso.crux.garden/os-v0.1.0-alpha.1/Crux-Garden-OS-0.1.0-alpha.1-x86_64.iso) from the [tagged release](https://github.com/CruxGarden/crux-garden/releases/tag/os-v0.1.0-alpha.1). Check the file against [SHA256SUMS](../../../os/release/os-v0.1.0-alpha.1/SHA256SUMS). Replace `IMAGE.iso` with the downloaded filename.

| System | Command |
| --- | --- |
| Windows PowerShell | `Get-FileHash IMAGE.iso -Algorithm SHA256` |
| macOS | `shasum -a 256 IMAGE.iso` |
| Linux | `sha256sum IMAGE.iso` |

The x86-64 result must match `c99b261b4ded63015d32472e35b7dfd6f6edf38880ff9fd3e70c176531499bd5` (case insensitive). Stop on a mismatch.

## Install

1. In a USB image writer, choose the ISO and verify the **USB stick** by model and size. Writing erases the stick. Choose raw image or DD mode if asked. Eject it after writing.
2. With the test PC powered off, disconnect every drive except the blank target SSD. Connect the screen, keyboard and installer USB. Leave networking disconnected.
3. Use the one-time boot menu to start the USB in UEFI mode. Choose the media test and install entry. If firmware refuses it or the media check fails, stop and record the message.
4. In the text installer, open **Installation Destination**. “Kickstart insufficient” means a selection is needed. Check the target against the blank SSD's size and model. **Stop if there is any doubt, unexpected storage, or a request to reclaim space.** Choose **Use Free Space** and **Standard Partition**. Confirm each screen with **c** and Enter.
5. Open **User creation**. Enable **Create user**, set a username and a unique test password, and keep **Administrator** checked. This is the maintenance login. Root is locked.
6. Verify the account and disk selections, then press **b** and Enter to install. When installation finishes, remove the USB and reboot from the SSD.

## Check the result

- [ ] Home appears without a login. The clock starts in UTC. Check for screen cropping, flicker and stutter on the intended display.
- [ ] Press **Space** to bring Gyro forward. Wait for the scripted interaction and press **Esc** to return.
- [ ] Press **Ctrl+Alt+F2** and log in as the administrator. Run `sudo bootc status` and `systemctl --failed --no-pager`. Expect the booted image digest to start with `sha256:d51515c2cc5b` and zero failed units.
- [ ] Run `sudo systemctl reboot`. Verify Home and Gyro again without the USB.
- [ ] Return to the console, log in and run `sudo systemctl poweroff`. Confirm the PC powers down.

For a blank screen, try **Ctrl+Alt+F2** and check `systemctl status greetd --no-pager`. If the console works, record the error before trying `sudo systemctl restart greetd`. Log out and use **Ctrl+Alt+F1** to return to Home.

## Graphics and motion

Start with a 1080p 60 Hz display if available. The alpha chooses the output mode automatically. Check the actual input mode on the TV. A 4K TV can start at 4K even when you expected 1080p.

1. Let Home settle for 30 seconds. Watch the rings for a minute and enter and exit Gyro five times. Look for pauses during the approach, the larger rings and the return of the panels. Repeat at 4K if available. Record the input mode for each run.
2. With Home running, press **Ctrl+Alt+F2**, log in and run the following command. It lists the app's rendering and worker threads.

   ```sh
   ps -p $(pgrep -x gyro) -L -o comm | sort -u
   ```

   Entries like `llvmpipe-0` indicate CPU rendering. We reproduced this in the unaccelerated x86-64 VM. Absence of those entries alone cannot confirm acceleration. If the command reports a missing process, check the Home session. Log out and return with **Ctrl+Alt+F1**.

The [alpha.1 package list](https://github.com/CruxGarden/crux-garden/releases/download/os-v0.1.0-alpha.1/packages-x86_64.tsv) includes GPU firmware and Mesa 26.2.8. We found AMDGPU and RadeonSI in the embedded image. For RTX cards, [Mesa uses NVK and Zink for OpenGL](https://docs.mesa3d.org/drivers/nvk.html). The image contains Nouveau and Zink but lacks the NVK library and Vulkan driver manifest supplied by [Fedora's mesa-vulkan-drivers package](https://packages.fedoraproject.org/pkgs/mesa/mesa-vulkan-drivers/fedora-44-updates.html). No proprietary NVIDIA driver ships either. Treat RTX output as unverified even if the installer displays correctly.

## Send back a short report

Include the PC model, CPU, GPU, RAM, disk size, firmware and Secure Boot state, display connection, resolution and refresh rate. List which checks passed, the first step that failed and the exact message or a cropped photo. Omit serial numbers, passwords, personal details and full logs.
