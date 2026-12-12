# Crux Garden OS · Home preview

This is an **offline x86-64 installer** for a proof of concept. Booting the ISO opens an installer. Booting the installed disk opens Botanical Plasma Home.

## Try it in a VM first

1. Check the ISO against the accompanying SHA256SUMS. On macOS open Terminal in this folder and run `shasum -a 256 -c SHA256SUMS`. On Linux run `sha256sum -c SHA256SUMS`.
2. Set up an x86-64 UEFI machine with one **empty 40 GiB virtual disk**, a keyboard and a single 16:9 display. The test used 8 virtual CPUs, 10 GiB RAM and VirtIO graphics. These are test settings, not minimum requirements. No network is needed.
3. Attach `Crux-Garden-OS-x86_64.iso` as a virtual DVD and boot it. Choose the Crux Garden OS install entry. Give the text installer a minute to start.
4. Select **Installation Destination**. “Kickstart insufficient” means the installer is waiting for your disk choice. Confirm only the blank disk is selected. Press **c** and Enter to continue. Choose **Use Free Space** and **Standard Partition**. Confirm each screen with **c** and Enter. **Use All Space can erase existing data.** If the disk or choices differ, quit and check the VM.
5. Select **User creation**. Enable **Create user**, choose a username and password and leave **Administrator** checked. This gives you maintenance access. The installer can skip this step, so check it shows your administrator before proceeding. Root is locked.
6. Recheck the target. Enter **b** to begin. At completion, eject the virtual DVD and reboot from disk. After startup, Home appears without a graphical login.

For a physical trial, use a spare x86-64 UEFI computer and a spare USB drive. Write the ISO as a disk image to the USB drive, which erases it. Disconnect all storage except that USB drive and a dedicated blank target disk. Choose the USB from the computer’s one-time boot menu. Follow the steps above, removing the USB after installation. Physical hardware, Secure Boot and proprietary GPU drivers have not been qualified.

## Explore Home

- Press **Space** or **Enter** to move between Home and the scripted Gyro conversation. **Esc** returns Home.
- The clock uses the system time zone, initially UTC. The interface illustrates sample content. No microphone, AI service, account or media library is connected.
- **Ctrl+Alt+F2** opens the owner console. Log in using the account created during installation. Use `sudo systemctl poweroff` to shut down. To return to Home, log out and press **Ctrl+Alt+F1**. A VM may require its Send Key menu.
- For a blank screen, check `systemctl status greetd` from the owner console and try `sudo systemctl restart greetd`. Keep the display connected at boot.

Use this private, unsigned preview with test data only. There is no release update channel or recovery workflow. Keep your everyday OS intact.
