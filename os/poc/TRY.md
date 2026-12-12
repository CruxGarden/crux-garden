# Try Crux Garden · December 12, 2026

Private proof of concept. All previews boot a real Fedora 44 guest with native Botanical Plasma Home. Space or Enter visits Gyro and Esc returns Home. The conversation and media are scripted. There is no microphone, live AI or connected personal library. Graphics may be CPU rendered and use several cores. Close the session when finished.

## Choose a preview

| Where | Open | What to expect |
| --- | --- | --- |
| Apple Silicon Mac | Try-Crux-Garden.dmg | Drag Try Crux Garden into Applications and open it. The self-contained app uses Apple Virtualization. No Parallels requirement. Command-Q ends the session. |
| Windows 10 or 11 x64 | Try-Crux-Garden.exe | Requires Intel or AMD hardware and Windows Hypervisor Platform. Confirm extraction and allow about 3 GB of spare space. Close the QEMU window to finish. The first Windows host boot is pending. |
| Desktop browser | http://127.0.0.1:8473 | Open on the configured host or a computer with the private SSH tunnel. Select Enter Garden. One temporary session runs for up to 20 minutes. End session frees the VM. This address is private to the configured machine. |
| UEFI PC | Crux-Garden-USB-x86_64.img | A directly bootable guest. No installation screen. Tested with virtual USB storage. |
| ARM64 UEFI VM | Crux-Garden-USB-arm64.img | Same read-only disk used by the Mac app. Generic ARM hardware needs compatible firmware and drivers. |
| Install to an empty disk | Crux-Garden-OS-x86_64.iso or Crux-Garden-OS-arm64.iso | A separate interactive offline installer. Use the matching architecture and a new blank virtual disk. Follow INSTALL.md. For Parallels use a Linux ARM guest with VirtIO graphics and 3D acceleration off. |

Verify downloads in the folder containing all six files using `shasum -a 256 -c ALL-SHA256SUMS` on macOS or `sha256sum -c ALL-SHA256SUMS` on Linux. For a single file on Windows use PowerShell `Get-FileHash .\Try-Crux-Garden.exe -Algorithm SHA256` and compare with the manifest. These are private builds without public signing or notarization. No automatic updates.

## Boot a USB runner

1. Select the .img for your target. Write the raw image with a disk imaging utility to an empty USB drive of at least 4 GB. **This erases the selected USB drive.** Check its model and capacity first. Do not choose the internal disk. Copying the file to a formatted USB drive will not prepare it.
2. Leave the display and keyboard connected and select the USB device in the machine’s one-time UEFI boot menu. The runner boots straight into Home. If the installer appears, quit without selecting a destination.
3. Changes go to a temporary memory overlay. Shut down before removing the USB drive. Boot normally to return to the original system. Decline any host prompt to initialize or repair the Linux disk.

No physical machine has been qualified. The PC runner includes Fedora graphics drivers and firmware. The proprietary NVIDIA driver used in the original TV lab is absent. RTX 5080 acceleration, Secure Boot and direct boot on Apple Silicon are unverified. Use the Mac app on Apple Silicon.
