## Install the Botanical Plasma Home preview

| Machine | Offline installer | Size |
| --- | --- | --- |
| Intel or AMD 64-bit UEFI | [Download x86-64 ISO]({base}/{x86}) | 2.59 GB |
| ARM64 UEFI virtual machine | [Download ARM64 ISO]({base}/{arm}) | 2.57 GB |

**Use a new VM with an empty 40 GiB disk. Installation can erase data.** [Installation instructions and controls](https://github.com/CruxGarden/crux-garden/blob/{tag}/os/poc/INSTALL.md) · [SHA-256 checksums]({base}/SHA256SUMS)

This early, unsigned demo boots into the native Qt Home scene. Press Space to begin a scripted conversation with Gyro and Esc to return. There is no live AI, microphone input, recovery system or automatic update channel. Use test data only.

We tested offline installation on x86-64 QEMU/KVM and ARM64 Parallels 27 with 3D acceleration off. The ARM64 image is for a UEFI VM on Apple Silicon. Do not install directly on a Mac. Physical devices, Secure Boot, NVIDIA graphics and reliable guest shutdown remain unqualified.

### Verify the ISO

- x86-64 `{sha_x86}`
- ARM64 `{sha_arm}`

### Sources and notices

This independent project uses Fedora Linux 44 components and is unaffiliated with the Fedora Project. See [source availability and licenses](https://github.com/CruxGarden/crux-garden/blob/{tag}/os/release/README.md#sources-and-notices), [Home source kit]({base}/Home-sources.tar.gz), [x86-64 package sources]({base}/packages-x86_64.tsv) and [ARM64 package sources]({base}/packages-arm64.tsv). Shared Qt libraries are distributed under the applicable open-source licenses. GPLv3 and LGPLv3 texts are attached.
