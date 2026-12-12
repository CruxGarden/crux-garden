# Crux Garden project handoff

## TL;DR

**Gyro · December 12, 2026.** The [canonical static mark](docs/projects/home/design/gyro-mark.png) is a true frame of Orbital. Keep unequal ring radii and natural asymmetry. The two [motion choices](docs/projects/home/design/motion.md#motion-choices) are Orbital and Gimbal. [Precession and Resonance](experiments/home-studies/motion/README.md) are experiments only.

**Start here · December 12, 2026.** A checkout of `main` now includes the [Home studies](experiments/home-studies/README.md), [40 selected mockups](docs/projects/home/design/screens.md), [Qt distribution review](ROADMAP.md#qt-distribution-review) and [media ownership proposal](ROADMAP.md#media-ownership). Follow the [clean checkout instructions](#continue-from-a-clean-checkout). The Home scenes use a separate build of Plasma Native.

**December 12, 2026 · Recovered experiments.** [Home studies](experiments/home-studies/README.md) contains 23 native snapshots, including the later Botanical renderer, Delighted, reflection and conversation experiments, the Home mockup generator and benchmark records. Run the checks in the archive guide. Use the tracked versions for future changes. The production Home runtime and device qualification remain open.

**Home platform · December 12, 2026.** Start with [agent guidance](AGENTS.md), [Home and its MVP](docs/projects/home/README.md) and [decision 0101](docs/adr/0101-home-platform.md). Next OS work is the [OS-13 VM proof](docs/projects/os/README.md#development-image). Next UI work is [Home and AI Off in Qt Quick](docs/projects/home/README.md#first-implementation). No OS image or Home application ships in this checkout.

**Media ownership · December 12, 2026.** [MVP proposal](ROADMAP.md#media-ownership) — Aim for one verified way to buy and keep a local copy in each supported media category. Use existing sellers. Where no suitable source exists, keep local import available and defer purchasing.

**Plasma and Gyro · December 12, 2026** — Plasma is the default Mood. [Offering one customizable Mood at launch](ROADMAP.md#plasma-mood) is the current proposal. Keep movies and animated previews local. The [Gyro mark](docs/projects/gyro/README.md#plasma-and-the-crux-garden-mark) is the brand reference. Installing it as the app icon is a separate step. [Logo studies](apps/gyro/native/README.md#crux-garden-logo) · [Native handoff](docs/handoffs/gyro-poc.md).

## Gyro motion checkpoint

December 12 · The native studio labels its two existing mechanisms Orbital and Gimbal. The separate motion host renders the current mark and four silent comparisons. The installed icon and historical presets stay unchanged. Native CTest covered both mechanism names and the retained Orbit token. On Qt 6.9.3 with Metal, all five local MP4s decoded at 60 fps for 24 seconds. Compare the two experiments before assigning them to states. No movies belong in Git.

## Gyro on main

The December 12 squash includes the native prototype, the WebGL reference, shared Mood sources and required fonts. The original study branch inherited a larger workspace. The earlier 205-test results in the [study history](docs/handoffs/gyro-poc.md#study-history) belong to that workspace. Here, run `npm ci` and `npm run verify` with Node 22.19.0 and follow the [Qt Quick build and test steps](apps/gyro/native/README.md#run). The assistant uses simulated events. No app icon replacement, live model connection or device qualification has been made.

On macOS with Node 22.19.0 and Qt 6.9.3, the scoped workspace passed a fresh npm install, `npm run verify`, the native release build and `ctest --test-dir build --output-on-failure`. The Gyro sources match `eb65099`. Linux and hardware performance were outside this merge check.

## Home

### Continue from a clean checkout

1. Read [AGENTS.md](AGENTS.md). With Python 3 and zsh, run `python3 experiments/home-studies/verify.py` from the root. Expect 23 studies and two matching measurement summaries. On a machine with work in progress, use a separate worktree and leave existing files intact.
2. For visual work, follow the [build instructions](experiments/home-studies/README.md). Start with the [motion proof](experiments/home-studies/motion/README.md) for the mark and axes, `joy` for Delighted and `encounter` for the reversible camera and panels. Use the [Botanical Plasma visuals](docs/projects/home/design/README.md) for Home. Deep Space demonstrates motion. The original Gyro defaults predate these choices.
3. The Home scenes need [Plasma Native at 09ecfb7](https://github.com/CruxGarden/plasma-ui/tree/09ecfb73c589634b108802287496139591a5b886/plasma-native) built for the same Qt kit. The mockup renderer substitutes artwork when local files are missing. Movies and source photos stay local. See the [tested scope](docs/handoffs/home-plasma.md) before interpreting benchmarks.
4. For the next implementation task, follow the [first UI steps](docs/projects/home/README.md#first-implementation) or the [OS-13 proof](docs/projects/os/README.md#development-image), according to the assignment. Linux performance, real household services and release compliance remain unverified. Leave merges to Daniel unless explicitly delegated.

**December 12, 2026 · Platform checkpoint.** Recorded the Fedora evaluation, all 13 OS items and the proposed owner text console. Use the [OS guide](docs/projects/os/README.md) for scope and validation. The [design handoff](docs/handoffs/home-plasma.md) covers the assets. No app code changed.

**December 12, 2026 · Design checkpoint.** Read the [Home build handoff](docs/handoffs/home-plasma.md) and [visual guide](docs/projects/home/design/README.md). The snapshot includes 40 representative stills across 11 sections, an inventory of all 124 views and the transparent Botanical mark. The later experiment archive includes the source for the visual studies. Rendered movies remain local.

The existing [Home discovery work](docs/crux-garden-home-discovery.md) and [lab instructions](experiments/home-lab/README.md) remain separate from Gyro.

**Platform verification.** On macOS the staged document and asset check resolved 172 new local references, checked all 124 inventory entries and decoded the 40 JPEGs and transparent PNG against the source files. `git diff --cached --check origin/main` passed. Application builds, OS boot and hardware tests were outside this documentation change.

## Media ownership

December 12 · Reviewed seller documentation and examples. No purchases, integrations or target-device tests have been performed. Next, pick one available title per launch category and check the full workflow on the pilot hardware, including offline use after restart and restoration from the saved file. Record the region, format, result and any dependencies for each selection.
