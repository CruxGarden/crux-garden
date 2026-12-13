# Crux Garden

**New to this checkout?** Read the [agent guide](AGENTS.md), [Home architecture](docs/projects/home/README.md) and [Crux Garden OS plan](docs/projects/os/README.md). The device direction is Qt Quick on an image-based Linux system. Fedora bootc is the first candidate to validate.

## Try Crux Garden OS

[Signed preview downloads, disk installation and updates](docs/projects/os/preview.md) · [Signed preview guide (PDF)](docs/projects/os/Crux-Garden-OS-Signed-Preview.pdf) · [Release trust](docs/adr/0102-os-preview-trust.md)

[Download the x86-64 and ARM64 installer ISOs](https://github.com/CruxGarden/crux-garden/releases) from the links in the tagged release notes. For the original alpha, use the [USB and VM quick start](docs/projects/os/install.md) or [download the two-page PDF](docs/projects/os/Crux-Garden-OS-Installation-Guide.pdf). The preview boots into a scripted Botanical Plasma Home session. [First install on a spare PC](docs/projects/os/first-install.md) · [Release process and sources](os/release/README.md) · [Direct Qt desktop preview](apps/home-desktop/README.md)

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
