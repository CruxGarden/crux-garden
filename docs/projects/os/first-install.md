# Install Crux Garden OS from USB on a new PC

[One-page guide for the unsigned x86-64 team ISO (PDF)](Crux-Garden-USB-Install.pdf)

The USB starts the installer. After installation, **Crux Garden runs from the internal drive**. Keep the USB for recovery.

**Which port?** Look at the motherboard ports on the back of the new PC. Plug the stick directly into a matching rectangular USB-A or oval USB-C port. The front ports on the case need an internal connection. If you prepare the stick on a USB-C laptop and the PC has USB-A, a dual-ended stick fits both. Choose the image for the new PC.

Use a spare Intel or AMD x86-64 UEFI PC, a blank internal drive, a keyboard, a TV or monitor and an empty USB stick of at least 8 GB. You can prepare the USB on a different computer. The [installer test](../../../os/release/test-installed-home) uses a blank 64 GiB virtual disk. Physical PCs, Secure Boot and GPU support still need testing. For ARM64, use a [UEFI VM](../../../os/poc/INSTALL.md).

> **Two drives can be erased.** Flashing erases the USB. Installing can erase the internal drive. Back up anything important. With the PC powered off, disconnect other storage so you cannot select it by mistake.

## First power-on of a new build

**Install the CPU cooler before powering on, even for a quick test outside the case.** Unplug the power supply. Remove the cooler's protective cover, check for pre-applied thermal paste and [apply paste only if needed](https://www.amd.com/en/resources/support-articles/faqs/cpu-7.html). Follow the cooler's mounting instructions and connect its fan to CPU_FAN. For the [Noctua NH-L12S on AMD AM5](https://cdn.noctua.at/media/noctua_nh_l12s_manual_en_web.pdf?download=true#page=2), use the supplied paste as shown on page 2.

**Keyboard.** Use a USB keyboard or a wireless keyboard with its own paired USB receiver. For a [Logitech K400](https://www.logitech.com/assets/42364/2/k400-quick-start-guide.pdf#page=1), plug the receiver into a rear USB port and switch the keyboard on before starting the PC. Leave it plugged in alongside the installer. If the top row controls media, hold **Fn** with the boot key. Make sure the keyboard works in firmware before proceeding. Bluetooth pairing inside Home comes later.

**Testing without a case.** With power disconnected, support the board on a dry, nonconductive surface. Use a momentary PC power switch connected to the two power-button pins in your board's manual. For a brief bench test without a switch, see [Intel's procedure](https://www.intel.com/content/www/us/en/gaming/resources/how-to-build-a-gaming-pc.html). The [ASRock B650I Lightning WiFi diagram](https://download.asrock.com/Manual/B650I%20Lightning%20WiFi.pdf#page=43) identifies the PWRBTN# and GND pair on PANEL1. If unsure, stop. Never leave a jumper across them.

**Which key?** Check the motherboard manual before powering on. For the ASRock B650I Lightning WiFi use [Delete or F2 for setup](https://download.asrock.com/Manual/Software/AMD%20X670/Software_BIOS%20Setup%20Guide_English.pdf) and [F11 for the boot menu](https://download.asrock.com/Manual/RAID/B650I%20Lightning%20WiFi/English.pdf#page=13). On other boards the keys can differ.

1. Leave the installer unplugged. Connect the keyboard or its receiver and a display. If the processor includes integrated graphics, try the motherboard video output first. Otherwise use the graphics card. Select the correct input on the TV.
2. Turn on the power supply and start the PC. Immediately tap the setup key repeatedly (**Delete** on the ASRock above) until the BIOS or UEFI settings appear. Start tapping even if the screen is still dark. Allow several minutes for the first DDR5 memory check. If the display stays blank, check the TV input and try the other graphics output if available.
3. In firmware, confirm the processor, memory capacity, cooling and blank internal drive. Leave tuning at defaults. Stop if the drive is missing or the processor overheats. Once the firmware is idle, press the power button briefly to shut down before connecting the installer. Never cut power during a firmware update or installation.

## Download and verify

- **Signed preview** · Follow the [signed download and verification steps](preview.md#download-and-verify). Choose the **x86_64 ISO** for USB. The separate [Crux Garden Installer](../../../apps/os-installer/README.md#try-the-helper) can download and verify this version for you.
- **Unsigned team test with local AI** · Choose **OS → Linux PC · Intel or AMD → Unsigned test ISO** at [Downloads](https://crux.garden/#downloads), even when preparing the USB on a Mac. Use test data only. This snapshot has no guarantee of signed updates or rollback.

For the unsigned ISO, open **Test guide & checksum** beside that download and save the checksum at the same time. Run the command for your computer in the download folder and compare the result. Stop on a mismatch. This checks file integrity only.

| System | Command |
| --- | --- |
| Windows PowerShell | `Get-FileHash Crux-Garden-OS-x86_64.iso -Algorithm SHA256` |
| macOS | `shasum -a 256 Crux-Garden-OS-x86_64.iso` |
| Linux | `sha256sum Crux-Garden-OS-x86_64.iso` |

## Install

1. **Flash the USB.** Open [balenaEtcher](https://etcher.io/), select the ISO, then select the **USB stick** by name and capacity. Choose **Flash**. Wait for verification and eject the stick. Decline any prompt to format it. Copying the ISO onto the stick as a file won't boot.
2. **Boot the new PC.** Connect the keyboard, display and USB. Start the PC and immediately tap the boot menu key repeatedly (**F11** on the ASRock above). Choose the **UEFI** entry that names your USB stick. Select **Test this media & install Crux Garden OS (Home POC)**. Stop if the check fails. Installation works offline.
3. **Choose the internal drive.** At the text menu, type the number beside **Installation Destination** and press **Enter**. “Kickstart insufficient” means the installer needs your selection. Match the blank drive by model and capacity. Select only that drive. Choose **Use Free Space**, then **Standard Partition**. Press **c** and **Enter** to continue at each screen. If the drive is missing, unfamiliar or needs space reclaimed, stop. Use **q** at the main menu to quit.
4. **Create your maintenance login.** Open **User creation**, enable **Create user**, set a username and password and keep **Administrator** checked. The installer uses a US keyboard layout. Save with **c** and **Enter**. The installer can skip this account and the root login is locked.
5. **Confirm installation.** Check the selected disk and administrator one last time. Press **b** and **Enter** to start writing to the internal drive. Wait for the completion prompt. Remove the USB, then press **Enter** to reboot. If needed, choose the internal drive in the boot menu.

## Check the result

Home should appear automatically. If **Welcome to Crux Garden** appears, press **Esc** to close the guide. Press **F12** to open the system menu. Use Left and Right to choose an action and Enter to select it. If the keyboard controls sound, try **Fn + F12**.

1. **Check the SSD.** Choose **Restart**, confirm and make sure Home starts again with the USB disconnected.
2. **Connect to the network.** Use Ethernet or open **Settings → Wi-Fi**. On the team build you can also press **F12** and choose **Wi-Fi**. Choose your network, enter the password if prompted, select **Connect…**, review the prompt and choose **Connect**. Look for **Connected**. [Set up local AI on the team build](../../../apps/home-desktop/README.md#prepare-local-ai-on-a-fresh-fedora-device).
3. **Shut down.** Save any open work. Press **F12**, select **Shut down** and confirm. If the menu is unavailable, use **Ctrl+Alt+F2**, sign in with the maintenance account and run `sudo systemctl poweroff`.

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

The [team build package list](https://iso.crux.garden/testing/os/51431216629/x86_64/packages-x86_64.tsv) includes Mesa Vulkan drivers. Treat RTX output as unverified even if the installer displays correctly. On a system with integrated Radeon graphics, try that output first.

## Send back a short report

Include the PC model, CPU, GPU, RAM, disk size, firmware and Secure Boot state, display connection, resolution and refresh rate. List which checks passed, the first step that failed and the exact message or a cropped photo. Omit serial numbers, passwords, personal details and full logs.

## Optional TV calls

On a new TV, start at **Explore Home** in the welcome guide. Press **Down** three times and **OK** on **Visit family**. Opening the menu keeps the microphone and camera off. Press **Back** to leave. You can return through **Apps → Visit family**.

For two TVs on the same network, open **Apps → Visit family → Call directly → Open TV calls**. Choose **Host a visit** on one TV and **Join a visit** on the other. Enter the seven digits, then compare the eight digits on both screens before confirming. [Local calls](../../../apps/home-desktop/README.md#two-tvs-on-the-same-network) need no server setup.

For another home, try [Direct visit](../../../apps/home-desktop/README.md#direct-visit-between-homes) from the same call window. Both networks need a reachable route. Keep the longer code private because it includes your network address. Compare the separate eight digits on both screens. If they match, both people can choose **Save this TV**. For a [return call](../../../apps/home-desktop/README.md#return-call-without-a-service), choose **Allow ringing** for the saved contact and return Home. The other person chooses **Connect to saved TV**. To receive just one visit instead, choose **Wait for saved TV** and stay in the call window for up to five minutes.

If direct visits are blocked, both homes can opt in to **Connect TVs** if your operator has enabled [TV introductions](../../../os/poc/visit/README.md#tv-introductions) for each network. [Pair two TVs](../../../apps/home-desktop/README.md#pair-with-the-remote) or [meet on three TVs](../../../apps/home-desktop/README.md#meet-on-three-tvs) using the remotes. If you see the local call window, choose **Assisted setup → Return Home**, then **Connect TVs** or **Pair a TV**. Compare the digits privately. A relay needs separate approval.

If the TV sleeps before a call opens, return to **Visit family** and choose the saved person or group to call again. Each household still decides whether to answer and when to enable its microphone or camera.

For an independently operated [family meeting service](../../../os/poc/visit/README.md#another-home), open **Advanced** if shown, then **Call setup → Setup guide**. The owner needs a keyboard and [this TV’s setup files](../../../os/poc/visit/README.md#set-up-a-tv-from-usb) on a separate private USB drive. Keep the installer for recovery. If both files are on the same drive, use **10** for private calls or **11** for a three-TV group. Approve the optional relay separately. Use **Check again** on the TV to see what was saved.
