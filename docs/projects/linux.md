# Crux Garden on Linux

Choose by what you want to do. **Home** and **Installer** run on your current computer. **Crux Garden OS** boots on the computer you are setting up. Those can be different machines.

| Goal | Choose | First Linux targets | Availability |
| --- | --- | --- | --- |
| Run the interface on my desktop | [Crux Garden Home](../../apps/home-desktop/README.md) | Fedora 44 · RPM · x86_64 and aarch64 | [Fedora preview releases](https://github.com/CruxGarden/crux-garden/releases?q=fedora-preview) |
| Download and verify an OS image | [Crux Garden Installer](../../apps/os-installer/README.md) | Fedora 44 · RPM · x86_64 and aarch64 | [Fedora preview releases](https://github.com/CruxGarden/crux-garden/releases?q=fedora-preview) |
| Boot a USB installer or VM | [Crux Garden OS](os/preview.md) · ISO | Intel/AMD x86_64 or compatible ARM64 UEFI | [Signed preview](https://github.com/CruxGarden/crux-garden/releases) |
| Write an installed system to a dedicated disk | [Crux Garden OS](os/preview.md) · raw.zst | Same UEFI targets | [Signed preview](https://github.com/CruxGarden/crux-garden/releases) |

**Desktop packages.** On Fedora 44, run `uname -m` to choose the matching RPM. Both apps use Fedora's Qt libraries. DNF installs GNOME Disks with Installer so you can open the verified file and choose your drive. Use the [verification and installation steps](../../tools/distribution/fedora-notes.md) for published RPMs. Each file has GitHub provenance. There is no embedded RPM signature. Other distros have no supported desktop package yet.

**OS images.** Choose the processor of the destination. An Intel or AMD laptop can prepare an ARM64 image. Fedora calls ARM64 `aarch64`. The image filename uses `arm64`. No existing Linux installation is required. A compatible UEFI VM is the best-tested starting point. Board firmware, drivers, Secure Boot and physical installs still need validation.

**On other distros**, you can still [download and verify OS images manually](os/preview.md#download-and-verify). The helper is optional. It saves a verified file. Use a separate image writer available for your computer to flash media, or attach the ISO directly to a VM. **Writing an image erases the selected drive.**

## When to add another distro

Keep one desktop list for Home and Installer. Add a distro and architecture together after both packages pass clean installation, graphics startup, upgrade and rollback. Also check Home's scene, Installer's signature verification and the handoff to an available media writer. Record real machine results separately from container tests. Keep Ubuntu source checks separate from package support. Keep OS boot results separate from desktop compatibility.

[Home package checks](../../.github/workflows/home-desktop.yml) · [Installer package checks](../../.github/workflows/os-installer.yml) · [OS checks](../../.github/workflows/os-build.yml) · [Desktop release gates](../adr/0103-home-desktop-distribution.md)
