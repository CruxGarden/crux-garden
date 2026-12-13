# Install a signed OS preview

Use a [GitHub prerelease](https://github.com/CruxGarden/crux-garden/releases) with **SHA256SUMS.sig**. Choose **x86_64** for an Intel or AMD UEFI system or **arm64** for a compatible ARM64 UEFI guest. Start with a VM or a spare disk. ARM boards need compatible firmware and drivers. Direct Mac installation and Secure Boot are unverified.

| Download | Use it when |
| --- | --- |
| **.iso** | You want the installer to partition a blank disk. Flash the ISO to USB or attach it as a virtual DVD. |
| **.raw.zst** | You want a preinstalled system. Decompress it and write the raw image to a dedicated drive. |

## Verify first

Download the image, **SHA256SUMS** and **SHA256SUMS.sig** from the same release. Get [preview.pem](../../../os/poc/preview.pem) from a trusted checkout. Compare its public key fingerprint with the one you trust before accepting the signature. Use OpenSSL and a SHA-256 utility, for example in a Linux terminal, macOS Terminal or Windows with WSL.

```sh
openssl pkey -pubin -in preview.pem -outform DER | openssl dgst -sha256
openssl dgst -sha256 -verify preview.pem -signature SHA256SUMS.sig SHA256SUMS
openssl dgst -sha256 YOUR-DOWNLOADED-FILE
```

The initial key fingerprint is `bd9d1b74d94e68a4331f21062252cf33779804a324aaf287367ee443d84a6ed0`. Require **Verified OK** and an exact match between the last hash and the file’s line in SHA256SUMS. Stop on any mismatch. This signature authenticates downloads, independently of firmware boot policy.

## Choose one path

**USB or virtual DVD** · Use [Etcher](https://etcher.io/) to flash the ISO to an empty USB stick (8 GB suggested), or attach it to a VM as a DVD. Boot in UEFI mode, test the media, select just the blank disk, then **Use Free Space** and **Standard Partition**. Create an administrator. Review the disk, press **b** and Enter, then eject the installer when finished and reboot.

**Direct disk** · With [Zstandard](https://github.com/facebook/zstd) installed, run `zstd -d YOUR-FILE.raw.zst`. Allow 20 GiB for the expanded file. Use an imaging tool that writes raw bytes and verifies the result. Select the **.raw** file and a dedicated external SSD of at least 32 GB. **Writing erases the entire selected drive.** Verify model and capacity. Disconnect other storage. Boot from that drive using UEFI and choose a password for the local administrator **owner**. The initial disk layout uses 20 GiB. Use the ISO if you want the installer to allocate more space.

## Use and maintain

- **Space** visits the scripted Gyro conversation. **Esc** returns. **F8** shows graphics timing. **F12** opens the system menu.
- With networking available, signed preview updates download and stage automatically. Reboot to apply. The first check starts about 10–20 minutes after boot. Later checks run roughly every 12 hours.
- Press **Ctrl+Alt+F2**, sign in and use `sudo crux-update status` to inspect deployments. Run `sudo crux-update check` to check now or `sudo crux-update stage` to stage one. Log out and press **Ctrl+Alt+F1** to return.
- To return to the previous deployment, run `sudo crux-update rollback` and reboot. Current user data survives. Keep separate backups. To pause scheduled updates create `/etc/crux-updates-paused` with `sudo touch /etc/crux-updates-paused`. Remove that file to resume.
- A first boot that reaches the health service but fails to start Home within three minutes can revert to the recorded prior deployment. If the kernel cannot start, use the previous deployment in the boot menu. Keep recovery media nearby.

**Already on 0.1.0-alpha.1?** That build has no updater. Back up any data and install the new preview on a blank drive. Its [historical checksums](../../../os/release/os-v0.1.0-alpha.1/SHA256SUMS) now have a [detached signature](../../../os/release/os-v0.1.0-alpha.1/SHA256SUMS.sig) in the repository.
