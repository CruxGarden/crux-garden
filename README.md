# Crux Garden

[Linux compatibility and downloads](docs/projects/linux.md) · [From a code change to a download](docs/projects/distribution.md)

**New to this checkout?** Read the [agent guide](AGENTS.md), [Home architecture](docs/projects/home/README.md) and [Crux Garden OS plan](docs/projects/os/README.md). The device direction is Qt Quick on an image-based Linux system. Fedora bootc is the first candidate to validate.

**Already running Fedora 44?** [Download Home or Installer for x86_64 or aarch64](https://github.com/CruxGarden/crux-garden/releases?q=fedora-preview). Home runs the Plasma Garden on your desktop. Installer prepares Crux Garden OS media. [Check the package before installing](tools/distribution/fedora-notes.md).

## Try Crux Garden OS

[OS previews](https://github.com/CruxGarden/crux-garden/releases?q=os-v) · [Interactive demo guide](experiments/plasma-daylight/README.md#try-the-demo)

On the interactive preview, open **Settings → Play demo** or press **F9** for a 48-second tour. Press **Esc** to take over. Use **F8** to compare frame timing on different screens. The earlier OS alpha.12 and Fedora preview 1 have the original Garden without the tour.

1. Open [GitHub Releases](https://github.com/CruxGarden/crux-garden/releases) and find the newest **Crux Garden OS** preview.
2. In the release description, choose **x86_64.iso** for an Intel or AMD PC or **arm64.iso** for a compatible ARM UEFI system. The links download from `iso.crux.garden`.
3. Under **Assets**, download `SHA256SUMS` and `SHA256SUMS.sig` for that release. [Verify the image and install from USB or a VM](docs/projects/os/preview.md). Use a blank target disk.

[Installation PDF](docs/projects/os/Crux-Garden-OS-Signed-Preview.pdf) · [First physical test](docs/projects/os/first-install.md) · [Release process](os/release/README.md#signed-previews-from-main) · [Trust and recovery](docs/adr/0102-os-preview-trust.md) · [Standalone Home](apps/home-desktop/README.md)

## Gyro and Plasma

[Gyro](docs/projects/gyro/README.md) is the Crux Garden persona prototype. [Plasma](ROADMAP.md#plasma-mood) is the default Mood. See the [native build instructions](apps/gyro/native/README.md#run), [logo studies](apps/gyro/native/README.md#crux-garden-logo) and [current handoff](NEXT-AGENT-HANDOFF.md).

Use the Node version in `.nvmrc` and run `npm ci` at the repository root. Run `npm run gyro` for the WebGL reference and `npm run verify` for its typecheck and build. The Qt Quick version has its own build and CTest suite.

## Crux Garden Home

Start with the [Botanical Plasma design guide](docs/projects/home/design/README.md), [MVP screen inventory](docs/projects/home/design/screens.md) and [Gyro conversation choreography](docs/projects/home/design/motion.md). These are visual references for building Home.

Project documentation and discovery work for Crux Garden Home.

- [Omarchy remote access and development guide](docs/omarchy-remote-access-guide.md) — SSH, Moonlight/Sunshine, headless operation and working from a Mac.
- [Local AI and home-services discovery](docs/crux-garden-home-discovery.md) — software choices, installation evidence, capability tests, measured failures and next steps.
- [Run the discovery stack](experiments/home-lab/README.md) — commands, source, reproducible experiments, service recovery and removal.

Large downloaded models, Wikipedia archives, media, ROM fixtures and private credentials stay on the workstation, outside this repository. The experiment contains generators and provenance records instead.
