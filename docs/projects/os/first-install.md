# First physical install · Crux Garden OS 0.1.0-alpha.1

This is an **installer**. It writes an operating system to a disk. For a first hardware test, use a spare Intel or AMD x86-64 UEFI PC with **one blank SSD**. If you can't disconnect the everyday drives, [use a VM](../../../os/poc/INSTALL.md) instead.

The goal is to boot straight into Botanical Plasma Home twice, try Gyro on the intended display and shut down cleanly. The unsigned alpha runs a scripted demo offline. It has no live assistant, automatic updates or recovery wizard. Use test data only.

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

## Send back a short report

Include the PC model, CPU, GPU, RAM, disk size, firmware and Secure Boot state, display connection, resolution and refresh rate. List which checks passed, the first step that failed and the exact message or a cropped photo. Omit serial numbers, passwords, personal details and full logs.
