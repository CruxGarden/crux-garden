# Install Crux Garden OS from USB on a new PC

[One-page guide for the unsigned x86-64 team ISO (PDF)](Crux-Garden-USB-Install.pdf)

The USB starts the installer. After installation, **Crux Garden runs from the internal drive**. Keep the USB for recovery.

**Which port?** Look at the motherboard ports on the back of the new PC. Plug the stick directly into a matching rectangular USB-A or oval USB-C port. The front ports on the case need an internal connection. If you prepare the stick on a USB-C laptop and the PC has USB-A, a dual-ended stick fits both. Choose the image for the new PC.

Use a spare Intel or AMD x86-64 UEFI PC, a blank internal drive, a keyboard, a TV or monitor and an empty USB stick of at least 8 GB. You can prepare the USB on a different computer. The [installer test](../../../os/release/test-installed-home) uses a blank 64 GiB virtual disk. Physical PCs, Secure Boot and GPU support still need testing. For ARM64, use a [UEFI VM](../../../os/poc/INSTALL.md).

> **Two drives can be erased.** Flashing erases the USB. Installing can erase the internal drive. Back up anything important. With the PC powered off, disconnect other storage so you cannot select it by mistake.

## First power-on of a new build

1. Leave the installer unplugged. Connect a wired keyboard and a display. If the processor includes integrated graphics, try the motherboard video output first. Otherwise use the graphics card. Select the correct input on the TV.
2. Turn on the power supply and press the case power button. Tap the firmware setup key shown at startup. Allow several minutes for the first DDR5 memory check. If the display stays blank, check the TV input and try the other graphics output if available.
3. In firmware, confirm the processor, memory capacity, cooling and blank internal drive. Leave tuning at defaults. Stop if the drive is missing or the processor overheats. Shut down before connecting the USB stick.
4. Look up the one-time boot menu key for your board. For example, on ASRock B650I Lightning WiFi use [F2 or Delete for setup](https://download.asrock.com/Manual/Software/AMD%20X670/Software_BIOS%20Setup%20Guide_English.pdf) and [F11 for the boot menu](https://download.asrock.com/Manual/RAID/B650I%20Lightning%20WiFi/English.pdf#page=13).

## Download and verify

- **Signed preview** · Follow the [signed download and verification steps](preview.md#download-and-verify). Choose the **x86_64 ISO** for USB. The separate [Crux Garden Installer](../../../apps/os-installer/README.md#try-the-helper) can download and verify this version for you.
- **Unsigned team test with local AI** · [Download the x86-64 ISO (5.22 GB)](https://iso.crux.garden/testing/os/50904861794/x86_64/Crux-Garden-OS-x86_64.iso) or choose **OS → Linux PC · Intel or AMD → Unsigned test ISO** at [Downloads](https://crux.garden/#downloads), even when preparing the USB on a Mac. Use test data only. This snapshot has no guarantee of signed updates or rollback.

For the unsigned ISO, run the command for your computer in the download folder. Compare the result with the [build’s SHA-256](https://iso.crux.garden/testing/os/50904861794/x86_64/TESTING.txt). Stop on a mismatch. This checks file integrity only.

| System | Command |
| --- | --- |
| Windows PowerShell | `Get-FileHash Crux-Garden-OS-x86_64.iso -Algorithm SHA256` |
| macOS | `shasum -a 256 Crux-Garden-OS-x86_64.iso` |
| Linux | `sha256sum Crux-Garden-OS-x86_64.iso` |

## Install

1. **Flash the USB.** Open [balenaEtcher](https://etcher.io/), select the ISO, then select the **USB stick** by name and capacity. Choose **Flash**. Wait for verification and eject the stick. Decline any prompt to format it. Copying the ISO onto the stick as a file won't boot.
2. **Boot the new PC.** Connect the keyboard, display and USB. Turn the PC on and press the one-time boot menu key shown at startup. Choose **UEFI** for the USB stick. Select **Test this media & install Crux Garden OS (Home POC)**. Stop if the check fails. Installation works offline.
3. **Choose the internal drive.** At the text menu, type the number beside **Installation Destination** and press **Enter**. “Kickstart insufficient” means the installer needs your selection. Match the blank drive by model and capacity. Select only that drive. Choose **Use Free Space**, then **Standard Partition**. Press **c** and **Enter** to continue at each screen. If the drive is missing, unfamiliar or needs space reclaimed, stop. Use **q** at the main menu to quit.
4. **Create your maintenance login.** Open **User creation**, enable **Create user**, set a username and password and keep **Administrator** checked. The installer uses a US keyboard layout. Save with **c** and **Enter**. The installer can skip this account and the root login is locked.
5. **Confirm installation.** Check the selected disk and administrator one last time. Press **b** and **Enter** to start writing to the internal drive. Wait for the completion prompt. Remove the USB, then press **Enter** to reboot. If needed, choose the internal drive in the boot menu.

## Check the result

Home should appear automatically. Press **F12** to open the system menu. Choose **Restart** and check that Home starts again with the USB disconnected. For networking use Ethernet or **Settings → Wi-Fi** where available. [Set up local AI on the team build](../../../apps/home-desktop/README.md#prepare-local-ai-on-a-fresh-fedora-device).

- **Installer appears again** · Quit before starting another installation. Remove the USB and boot the internal drive.
- **Blank screen** · Check the display input. Try **Ctrl+Alt+F2**, sign in with your maintenance account and run `systemctl status greetd --no-pager`. On a fresh install, record errors before trying `sudo systemctl restart greetd`. Log out and press **Ctrl+Alt+F1** to return.
- **Signed update fails** · See [preview recovery](preview.md#if-home-fails-after-an-update). Reinstalling from USB can erase saved work.

## Graphics and motion

Start with a 1080p 60 Hz display if available. Home chooses the output mode automatically. Check the actual input mode on the TV. A 4K TV can start at 4K even when you expected 1080p.

1. Let Home settle for 30 seconds. Watch the rings for a minute and enter and exit Gyro five times. Look for pauses during the approach, the larger rings and the return of the panels. Repeat at 4K if available. Record the input mode for each run.
2. With Home running, press **Ctrl+Alt+F2**, log in and run the following command. It lists the app's rendering and worker threads.

   ```sh
   ps -p $(pgrep -x gyro) -L -o comm | sort -u
   ```

   Entries like `llvmpipe-0` indicate CPU rendering. We reproduced this in the unaccelerated x86-64 VM. Absence of those entries alone cannot confirm acceleration. If the command reports a missing process, check the Home session. Log out and return with **Ctrl+Alt+F1**.

The [team build package list](https://iso.crux.garden/testing/os/50904861794/x86_64/packages-x86_64.tsv) includes Mesa Vulkan drivers. Treat RTX output as unverified even if the installer displays correctly. On a system with integrated Radeon graphics, try that output first.

## Send back a short report

Include the PC model, CPU, GPU, RAM, disk size, firmware and Secure Boot state, display connection, resolution and refresh rate. List which checks passed, the first step that failed and the exact message or a cropped photo. Omit serial numbers, passwords, personal details and full logs.
