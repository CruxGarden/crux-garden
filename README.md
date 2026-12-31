# Crux Garden

[Who runs a Garden?](docs/projects/home/trust.md) · [Linux compatibility and downloads](docs/projects/linux.md) · [From a code change to a download](docs/projects/distribution.md)

**New to this checkout?** Read the [agent guide](AGENTS.md), [Home architecture](docs/projects/home/README.md) and [Crux Garden OS plan](docs/projects/os/README.md). The device direction is Qt Quick on an image-based Linux system. Fedora bootc is the first candidate to validate.

## Try the standalone app

**Home 0.1.395 · Unsigned test downloads** · [Instructions and source files](https://iso.crux.garden/testing/home/0.1.395/TESTING.txt) · [Checksums](https://iso.crux.garden/testing/home/0.1.395/SHA256SUMS)

Choose **App** at [crux.garden](https://crux.garden/#downloads) for your existing desktop. On a Mac, check **About This Mac** for the processor. Open the matching DMG. You can run Home from the disk image if macOS permits it. Copy it to Applications to keep using it after ejecting the disk image. The separate [USB helper 0.1.52](https://iso.crux.garden/testing/installer/0.1.52/TESTING.txt) verifies the signed OS preview. Use an image writer for the unsigned OS test.

| Test computer | Standalone app |
| --- | --- |
| Mac with Apple silicon | [Disk image](https://iso.crux.garden/testing/home/0.1.395/Crux-Garden-Home-0.1.395-macOS-arm64.dmg) |
| Intel Mac | [Disk image](https://iso.crux.garden/testing/home/0.1.395/Crux-Garden-Home-0.1.395-macOS-x86_64.dmg) |
| Windows on Intel or AMD x64 | [Setup](https://iso.crux.garden/testing/home/0.1.395/Crux-Garden-Home-0.1.395-Windows-x64.exe) |
| Fedora 44 on Intel or AMD | [x86-64 RPM](https://iso.crux.garden/testing/home/0.1.395/Crux-Garden-Home-0.1.395-Fedora44-x86_64.rpm) |
| Fedora 44 on ARM | [ARM64 RPM](https://iso.crux.garden/testing/home/0.1.395/Crux-Garden-Home-0.1.395-Fedora44-aarch64.rpm) |

The links above pin [this Home build](https://github.com/CruxGarden/crux-garden/actions/runs/52165624663). All five downloads use the same checksum list. For the latest approved downloads, visit [Downloads](https://crux.garden/#downloads).

Use a test computer. These builds lack public signing and notarization. Keep security protections enabled. If your computer blocks launch, stop and report the message. The [published Fedora previews](tools/distribution/fedora-notes.md) remain separate.

## Try Crux Garden OS

### Unsigned test installers

[Install from USB on a new PC](docs/projects/os/first-install.md) · [Print the team guide (PDF)](docs/projects/os/Crux-Garden-USB-Install.pdf)

For built-in local AI, choose **OS → Unsigned test ISO** at [Downloads](https://crux.garden/#downloads). Read the guide and compare the checksum before using a blank test disk. Installation can erase the disk. The pinned images below passed offline installation and two disk boots in UEFI virtual machines. On Parallels 27 for Apple silicon, turn off 3D acceleration for this VM before starting. ARM64 passed on Parallels. The hosted ARM emulator timed out during installation. Physical systems still need testing. These snapshots carry no guarantee of signed updates or rollback.

| Test system | Installer | Instructions and SHA-256 |
| --- | --- | --- |
| Intel or AMD PC | [x86-64 ISO](https://iso.crux.garden/testing/os/52165624700/x86_64/Crux-Garden-OS-x86_64.iso) | [x86-64 guide](https://iso.crux.garden/testing/os/52165624700/x86_64/TESTING.txt) |
| ARM64 UEFI virtual machine | [ARM64 ISO](https://iso.crux.garden/testing/os/52165624700/arm64/Crux-Garden-OS-arm64.iso) | [ARM64 guide](https://iso.crux.garden/testing/os/52165624700/arm64/TESTING.txt) |

Open [Gyro → Connect AI → Set up local AI](apps/home-desktop/README.md#prepare-local-ai-on-a-fresh-fedora-device). Download Qwen2.5 once, then chat offline without an account or API key. The [standalone app](#try-the-standalone-app) connects to [Ollama or LM Studio](apps/home-desktop/README.md#local-gyro-chat) running on your computer.

### Signed previews

[OS previews](https://github.com/CruxGarden/crux-garden/releases?q=os-v) · [Interactive demo guide](experiments/plasma-daylight/README.md#try-the-demo)

On the interactive preview, open **Settings → Play demo** or press **F9** for a 48-second tour. Press **Esc** to take over. Use **F8** to compare frame timing on different screens. The earlier OS alpha.12 and Fedora preview 1 have the original Garden without the tour.

1. Open [GitHub Releases](https://github.com/CruxGarden/crux-garden/releases) and find the newest **Crux Garden OS** preview.
2. In the release description, choose **x86_64.iso** for an Intel or AMD PC or **arm64.iso** for a compatible ARM UEFI system. The links download from `iso.crux.garden`.
3. Under **Assets**, download `SHA256SUMS` and `SHA256SUMS.sig` for that release. [Verify the image and install from USB or a VM](docs/projects/os/preview.md). Use a blank target disk.

[Installation PDF](docs/projects/os/Crux-Garden-OS-Signed-Preview.pdf) · [First physical test](docs/projects/os/first-install.md) · [Release process](os/release/README.md#signed-previews-from-main) · [Trust and recovery](docs/adr/0102-os-preview-trust.md) · [Standalone Home](apps/home-desktop/README.md)

## Gyro and Plasma

[Gyro](docs/projects/gyro/README.md) is the Crux Garden persona prototype. [Plasma](ROADMAP.md#plasma-mood) is the default Mood. See the [native build instructions](apps/gyro/native/README.md#run), [logo studies](apps/gyro/native/README.md#crux-garden-logo) and [current handoff](NEXT-AGENT-HANDOFF.md).

Use the Node version in `.nvmrc` and run `npm ci` at the repository root. Run `npm run gyro` for the WebGL reference and `npm run verify` for its typecheck and build. The Qt Quick version has its own build and CTest suite.

[Parity](tools/parity/README.md) tracks shared behavior across Qt desktop, React web, Swift iOS and Kotlin Android. The pinned [npm package](https://www.npmjs.com/package/@cruxgarden/parity) supplies both `parity` and `crux-build`. Run `npm run parity -- plan` to see the requirements and `npm run verify:home` on a Mac with the Qt toolchain to exercise the desktop app. Open the [offline dashboard](tools/parity/README.md#open-the-dashboard) from CI to compare the results. The mobile trials use sample data until pairing is available.

## Crux Garden Home

Start with the [Botanical Plasma design guide](docs/projects/home/design/README.md), [MVP screen inventory](docs/projects/home/design/screens.md) and [Gyro conversation choreography](docs/projects/home/design/motion.md). These are visual references for building Home.

Project documentation and discovery work for Crux Garden Home.

- [Omarchy remote access and development guide](docs/omarchy-remote-access-guide.md) — SSH, Moonlight/Sunshine, headless operation and working from a Mac.
- [Local AI and home-services discovery](docs/crux-garden-home-discovery.md) — software choices, installation evidence, capability tests, measured failures and next steps.
- [Run the discovery stack](experiments/home-lab/README.md) — commands, source, reproducible experiments, service recovery and removal.

Large downloaded models, Wikipedia archives, media, ROM fixtures and private credentials stay on the workstation, outside this repository. The experiment contains generators and provenance records instead.
