# Crux Garden

[Linux compatibility and downloads](docs/projects/linux.md) · [From a code change to a download](docs/projects/distribution.md)

**New to this checkout?** Read the [agent guide](AGENTS.md), [Home architecture](docs/projects/home/README.md) and [Crux Garden OS plan](docs/projects/os/README.md). The device direction is Qt Quick on an image-based Linux system. Fedora bootc is the first candidate to validate.

## Try the standalone app

**For the team demo, download App.** It runs directly on your computer. You don't need a virtual machine, USB drive or OS installation. The separate **Installer** prepares a drive for Crux Garden OS.

| Test computer | App · Crux Garden Home 0.1.50 | OS Installer 0.1.37 |
| --- | --- | --- |
| macOS · Apple silicon | [Mac app](https://github.com/CruxGarden/crux-garden/actions/runs/49226895912/artifacts/16722983078) | [Mac installer](https://github.com/CruxGarden/crux-garden/actions/runs/49226895939/artifacts/16723830774) |
| Windows · Intel or AMD 64-bit | [Windows app](https://github.com/CruxGarden/crux-garden/actions/runs/49226895912/artifacts/16724075707) | [Windows installer](https://github.com/CruxGarden/crux-garden/actions/runs/49226895939/artifacts/16723074083) |

**Test builds only.** Sign in to GitHub with repository read access and download before **December 21, 2026**. These packages lack public signing or notarization. Use a test computer. If your system blocks launch, stop and report the message. Keep security protections enabled.

1. Extract the ZIP. Check that `SOURCE` matches [919c8d9](https://github.com/CruxGarden/crux-garden/commit/919c8d9191e0397f7c959fedfcbad4b29749fee2). In the folder containing `SHA256SUMS`, run `shasum -a 256 -c SHA256SUMS` on macOS or compare `Get-FileHash *.exe -Algorithm SHA256` with that file in Windows PowerShell. Stop if anything differs.
2. On Mac, open the DMG and copy **Crux Garden Home** to Applications. On Windows, run **Crux-Garden-Home-Setup-x64.exe**. Open **Crux Garden Home**.
3. Choose **Settings → Play demo** for the 48-second tour. Press **Esc** to explore or **F8** to see frame timing.

After the links expire, ask a maintainer for a fresh pair of successful [App](https://github.com/CruxGarden/crux-garden/actions/workflows/home-desktop.yml) and [Installer](https://github.com/CruxGarden/crux-garden/actions/workflows/os-installer.yml) runs from the same revision.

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

[Parity](tools/parity/README.md) tracks shared behavior across Qt desktop, React web, Swift iOS and Kotlin Android. The pinned [npm package](https://www.npmjs.com/package/@cruxgarden/parity) supplies both `parity` and `crux-build`. Run `npm run parity -- plan` to see the requirements and `npm run verify:home` on a Mac with the Qt toolchain to exercise the desktop app. Open the [offline dashboard](tools/parity/README.md#open-the-dashboard) from CI to compare the results. The mobile trials use sample data until pairing is available.

## Crux Garden Home

Start with the [Botanical Plasma design guide](docs/projects/home/design/README.md), [MVP screen inventory](docs/projects/home/design/screens.md) and [Gyro conversation choreography](docs/projects/home/design/motion.md). These are visual references for building Home.

Project documentation and discovery work for Crux Garden Home.

- [Omarchy remote access and development guide](docs/omarchy-remote-access-guide.md) — SSH, Moonlight/Sunshine, headless operation and working from a Mac.
- [Local AI and home-services discovery](docs/crux-garden-home-discovery.md) — software choices, installation evidence, capability tests, measured failures and next steps.
- [Run the discovery stack](experiments/home-lab/README.md) — commands, source, reproducible experiments, service recovery and removal.

Large downloaded models, Wikipedia archives, media, ROM fixtures and private credentials stay on the workstation, outside this repository. The experiment contains generators and provenance records instead.
