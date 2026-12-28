# Crux Garden OS · Signed previews

[Download the guide as a PDF](Crux-Garden-OS-Signed-Preview.pdf)

**Already made a USB stick for a new Intel or AMD PC?** Follow the [blank-drive walkthrough](first-install.md#install) from step 2. Keep your verified USB. The PC will run from its internal drive after installation.

### Already running Home on a TV?

Leave the installer USB unplugged. Back up your [Home library](#protect-the-library) before updating. Connect the installed PC to the internet and leave it on. It starts a check 10–20 minutes after startup, then about every 12 hours. Downloads can take longer. A signed update takes effect on the **next restart after the download finishes**. On the TV press **F12 → Restart**. On builds with the update indicator, open **Settings → System** to check the running preview number. **Restart to apply** appears when the next verified update is ready.

If you want to check progress, press **Ctrl+Alt+F2** and sign in with your local administrator account. Run `cat /usr/share/crux-os/sequence` for the running build number and `sudo crux-update status` for pending updates. Use [the update commands](#administrator-commands) to request an immediate check. Return to Home with **Ctrl+Alt+F1**. If the version file is missing, stop and identify the installed image first.

The updater only accepts signed releases newer than the installed sequence and previously attempted updates. The December 23 x86 test installer carried sequence 210 and the December 27 test installer carried 392. Neither could receive signed preview 48. A newer signed build can reach both through the same channel. A new test ISO on Downloads alone does not trigger automatic delivery.

### Existing alpha.5 direct disks

For a fresh install, use a preview newer than 0.2.0-alpha.5. If you already wrote the alpha.5 **raw disk**, press **Ctrl+Alt+F2**, sign in as **owner**, run `sudo systemctl mask boot.automount` and restart before checking for updates. This keeps the OS boot mount available during shutdown. Skip this step on ISO installs and newer disks. If the upgrade did not take, check `cat /usr/share/crux-os/sequence` and `sudo crux-update status`. An attempted release number can be higher than the installed one. A newer signed release can still install.

## Download and verify

Start with a virtual machine (VM) or a spare drive. Earlier 0.2 previews opened a scripted demo. Later builds run local Home services. Back up your files before installing. **0.1.0-alpha.1** has no updater and needs a fresh install.

### Pick an image

Use the architecture of the computer that will boot the image. You can prepare it on a different computer. [Linux compatibility and desktop packages](../linux.md).

Open [GitHub Releases](https://github.com/CruxGarden/crux-garden/releases) and choose the newest Crux Garden OS 0.2 preview. Select an image link in the release description. Your browser downloads the full file from `iso.crux.garden`. Expand **Assets** on that same release to download **SHA256SUMS** and **SHA256SUMS.sig**.

**x86_64** for Intel or AMD UEFI computers and VMs. **arm64** for compatible 64-bit ARM UEFI machines and VMs. Individual boards require suitable firmware and drivers. Physical hardware, Secure Boot and direct Mac installation remain unverified.

**.iso** for a USB installer or virtual DVD. **.raw.zst** for a preinstalled system you write directly to a dedicated disk.

### Check the signature and file

Get [preview.pem](../../../os/poc/preview.pem) from a trusted checkout. In the download folder, run these commands using OpenSSL on Linux, macOS or Windows with WSL. Replace IMAGE with your exact downloaded filename.

`openssl pkey -pubin -in preview.pem -outform DER | openssl dgst -sha256`

`openssl dgst -sha256 -verify preview.pem -signature SHA256SUMS.sig SHA256SUMS`

`openssl dgst -sha256 IMAGE`

Check the first result against the trusted key fingerprint below. Require **Verified OK** from the second command. Compare the last hash with the matching file in SHA256SUMS.

`bd9d1b74d94e68a4331f21062252cf33779804a324aaf287367ee443d84a6ed0`

> **Stop on any mismatch.** The download signature is independent of firmware Secure Boot.

## Install on a blank drive

> **Writing an image erases the selected drive.** Check its model and capacity. Disconnect other storage first. Choose one path below.

On Fedora 44 you can use [GNOME Disks](https://packages.fedoraproject.org/pkgs/gnome-disk-utility/gnome-disk-utility/fedora-44.html) for either drive option. Select the spare drive, choose **Restore Disk Image**, then select the verified ISO or expanded raw file. Double-check the destination before confirming.

### USB installer or VM

1. **USB** · Write the ISO to an empty USB stick (8 GB suggested) with Disks or [balenaEtcher](https://etcher.io/). Wait for the write to finish and verify it. Decline any prompt to format it. Boot the target machine from the USB’s UEFI entry.
2. **Or VM** · Create a UEFI Linux VM with 4 virtual CPUs, 8 GiB of RAM and a blank 40 GiB disk. Attach the ISO as a DVD. For Apple Silicon with Parallels, choose ARM64, VirtIO graphics and turn off 3D acceleration.
3. Choose the media test and install entry. If an ARM VM displays a blank screen, check its serial console for the installer menu. Wait for the text menu. Type an option number and press **Enter**. Use **c** and Enter to continue.
4. Open **Installation Destination**. Select just the blank disk, then **Use Free Space** and **Standard Partition**. If you see unexpected disks or a request to reclaim space, quit with **q** from the main menu.
5. In **User creation**, choose a username and password. Keep **Administrator** enabled. Check the disk again and press **b** and Enter to install. Eject the USB or DVD when finished and reboot.

### Direct disk

1. Install [Zstandard](https://github.com/facebook/zstd) and run `zstd -d IMAGE.raw.zst` with your actual filename. Allow 20 GiB for the expanded file.
2. Select the **.raw** file in Disks or Etcher. Write it to a dedicated external SSD of at least 32 GB. Verify the write. The initial layout uses 20 GiB. Use the ISO to allocate more space.
3. Boot that drive in UEFI mode. Choose a local password for the administrator **owner**. No characters appear as you type.

## Home and recovery

**Space** opens the Gyro conversation. **Esc** returns. **F8** shows graphics timing. **F12** opens the system menu for restart and shutdown.

**Interactive previews after alpha.12** · Start **Settings → Play demo** or press **F9**. The live 48-second tour loops until you click or press **Esc**. Motion must be enabled. Use the arrows and Return to try Library and Apps. Press **D** to watch the light change. [Try a conversation and compare screens](../../../experiments/plasma-daylight/README.md#try-the-demo). Media, apps and replies are examples. Use sample text.

In the living Plasma Garden, Gyro lights the flowers. Choose lighting in Settings on the interactive preview. Leave Home idle for 90 seconds to let Gyro explore. A key press brings the panels back. The timer pauses in conversation and in the system menu. Sound starts muted. Press **M** to hear the garden or mute it again. The alpha.7 images have the earlier scene.

### Connect and update

**Newer development builds only.** Open **Settings → Wi-Fi** or **F12 → Wi-Fi**. Select a network. On builds with the on-screen keypad, use the remote arrows and Select to enter a password with printable ASCII characters. A keyboard also works and supports international characters. Confirm **Connect**. To switch, disconnect first. For a changed password, disconnect, choose **Forget** and join again. Home manages networks it saved. The offline USB preview stays offline.

Connect Ethernet, or press **Ctrl+Alt+F2** and sign in with your administrator account. Run `sudo nmtui` and choose **Activate a connection** for supported Wi-Fi. Log out and press **Ctrl+Alt+F1** to return to Home.

With internet access, signed previews download and stage automatically. The first check starts about 10–20 minutes after boot, then roughly every 12 hours. Keep at least 6 GiB free. **Restart to apply** the staged update.

### Administrator commands

**Inspect** · `sudo crux-update status`

**Check now** · `sudo crux-update check`

**Stage now** · `sudo crux-update stage`

**Roll back** · Run `sudo crux-update rollback` and restart if the command succeeds. The updater refuses a failed or unconfirmed version and waits for any pending system change to finish. Files stay on disk, but older versions of Home may be unable to open them. See [how to protect the library](#protect-the-library).

To pause scheduled checks, create `/etc/crux-updates-paused` with `sudo touch /etc/crux-updates-paused`. Remove that file to resume.

### If Home fails after an update

If Home shows Retry, press Select on the remote or Return on the keyboard. The background alone does not count as a successful start. If the first boot reaches the health service but Home fails to start within three minutes, the system can restart into the previous OS. It checks that the previous version still matches the one recorded before the update and that no other change is queued.

If the kernel cannot start, select the previous version in the boot menu. Returning to the previous OS does not count as a successful test of the new one. Keep recovery media nearby.

### Protect the library

Before trying a new version, close Home and its local service. Keep a private backup of the entire `Home-v1` directory, including both databases, any journal files, the version marker and all subdirectories. Keep each backup separate. A copy made before an update only contains work saved by that date.

Keep the backup private. Before first launch of a restored copy, move `paired-devices.json` out of the restored `Home-v1` directory if present. Leave the source and original backup untouched. Otherwise the same Home can [reactivate old device permissions](../../adr/0106-home-pairing.md#personal-phones), even for a phone removed after that backup. Pair trusted devices again.

On TV builds that have `/var/lib/greetd/.crux-home-profile`, back up this private file alongside the matching library. Keep its owner and permissions intact. If startup fails, check that you restored the matching pair. Do not delete the file to bypass the check. Older builds may lack this protection. Losing the entire TV home also loses the record used to identify the library.

Home with [version 2 storage](../../adr/0105-home-storage.md) can open a complete version 1 library. Once it saves new packed data, a version 1 reader will refuse to open that library. The alpha.39 OS preview predates the Files service.

If you roll back and cannot see your files, preserve the newer profile intact. Never edit `files.version`, combine databases from different copies or overwrite the newer profile. Use a compatible Home build with a separate copy of the complete profile. Check a saved conversation and export a few originals before relying on recovery.
