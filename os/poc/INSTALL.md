# Crux Garden OS · Home preview

[Choose the tagged preview on GitHub](https://github.com/CruxGarden/crux-garden/releases). Use the ISO links in the release notes. Select **x86-64** for Intel or AMD UEFI machines and **ARM64** for an ARM UEFI virtual machine. Each image includes the installer and OS and works offline. Booting the ISO opens an installer. Booting the installed disk opens Botanical Plasma Home.

## Try it in a VM first

1. Compare the hash of the file you downloaded against its entry in the same GitHub release. Substitute the full filename for IMAGE.iso. On macOS run `shasum -a 256 IMAGE.iso`, on Linux `sha256sum IMAGE.iso`, or in Windows PowerShell `Get-FileHash IMAGE.iso -Algorithm SHA256`. Stop if the values differ.
2. Set up a matching UEFI virtual machine with one **empty 40 GiB virtual disk**, a keyboard and a single 16:9 display. The x86-64 test used 8 virtual CPUs, 10 GiB RAM and VirtIO graphics. These are test settings, not minimum requirements. For Apple Silicon, use an ARM Linux VM in Parallels with VirtIO graphics and **3D acceleration off**. The ARM64 trial used 6 virtual CPUs and 8 GiB RAM. Do not install directly onto a Mac. No network is needed.
3. Attach the downloaded ISO as a virtual DVD and boot it. Choose the Crux Garden OS install entry. Give the text installer a minute to start. If an ARM64 QEMU VM shows a blank display, open its serial console for the installation menu. Return to the graphical display after booting from disk.
4. Select **Installation Destination**. “Kickstart insufficient” means the installer is waiting for your disk choice. Confirm only the blank disk is selected. Press **c** and Enter to continue. Choose **Use Free Space** and **Standard Partition**. Confirm each screen with **c** and Enter. **Use All Space can erase existing data.** If the disk or choices differ, quit and check the VM.
5. Select **User creation**. Enable **Create user**, choose a username and password and leave **Administrator** checked. This gives you maintenance access. The installer can skip this step, so check it shows your administrator before proceeding. Root is locked.
6. Recheck the target. Enter **b** to begin. At completion, eject the virtual DVD and reboot from disk. Home opens **Profiles**.
7. Choose your name and a 6–12 digit PIN. The first profile takes ownership of any existing Library. On the next boot, unlock the selected profile or choose another one. Keep your PIN safe. There is no reset. The administrator password is separate.

For a physical trial, use a spare x86-64 UEFI computer and a spare USB drive. Write the ISO as a disk image to the USB drive, which erases it. Disconnect all storage except that USB drive and a dedicated blank target disk. Choose the USB from the computer’s one-time boot menu. Follow the steps above, removing the USB after installation. Physical hardware, Secure Boot and proprietary GPU drivers have not been qualified.

## Explore Home

- Press **Space** or **Enter** to move between Home and the scripted Gyro conversation. **Esc** returns Home.
- The clock uses the system time zone, initially UTC. The interface illustrates sample content. No microphone, AI service, account or media library is connected.
- On builds with **Settings → Wi-Fi**, choose a network and press OK in the empty password field. Use the D-pad and OK to enter the password, select **Next**, then choose **Connect**. A physical keyboard also works. **F12 → Wi-Fi** opens the same panel. Disconnect before switching. For a changed password, forget the saved network and join again.

- On builds with **Settings → Bluetooth**, put your controller in pairing mode, choose **Scan**, select it and confirm **Pair**. See [controller setup](README.md#pair-a-controller) for compatibility and reconnection.
- Open **Settings → System** to see the running preview number. When the next signed preview is staged, select **Restart**, review the prompt, then confirm. Back up your library before updating. **F12** opens the same menu.
- **Ctrl+Alt+F2** opens the owner console. Log in using the account created during installation. Use `sudo systemctl poweroff` to shut down. To return to Home, log out and press **Ctrl+Alt+F1**. A VM may require its Send Key menu.
- For a blank screen, check `systemctl status greetd` from the owner console and try `sudo systemctl restart greetd`. Keep the display connected at boot.

Use this unsigned preview with test data only. There is no release update channel or recovery workflow. Keep your everyday OS intact.
