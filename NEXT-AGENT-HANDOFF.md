# Crux Garden project handoff

## TL;DR

**Start here for the Home session · December 12, 2026.** Use `codex/preserve-home-experiments` for the complete prototype work. At handoff, main (`b98adf3`) has the design guide and 40 mockups. This branch adds the [runnable studies](experiments/home-studies/README.md) at `4457f8a`. The [media ownership proposal](https://github.com/CruxGarden/crux-garden/blob/0b2c5abbabeb6f476713d9abd48dbfae5d6434db/ROADMAP.md#media-ownership) remains on a separate branch. Read the [Qt distribution review](ROADMAP.md#qt-distribution-review) before choosing modules or packaging the device.

**December 12, 2026 · Recovered experiments.** [Home studies](experiments/home-studies/README.md) contains 23 native snapshots, including the later Botanical renderer, Delighted, reflection and conversation experiments, the Home mockup generator and benchmark records. Run the checks in the archive guide. Use the tracked versions for future changes. The production Home runtime and device qualification remain open.

**Home platform · December 12, 2026.** Start with [agent guidance](AGENTS.md), [Home and its MVP](docs/projects/home/README.md) and [decision 0101](docs/adr/0101-home-platform.md). Next OS work is the [OS-13 VM proof](docs/projects/os/README.md#development-image). Next UI work is [Home and AI Off in Qt Quick](docs/projects/home/README.md#first-implementation). No OS image or Home application ships in this checkout.

**Plasma and Gyro · December 12, 2026** — Plasma is the default Mood. [Offering one customizable Mood at launch](ROADMAP.md#plasma-mood) is the current proposal. Keep movies and animated previews local. The [Gyro mark](docs/projects/gyro/README.md#plasma-and-the-crux-garden-mark) is a candidate to succeed the circled plus. [Logo studies](apps/gyro/native/README.md#crux-garden-logo) · [Native handoff](docs/handoffs/gyro-poc.md).

## Gyro on main

The December 12 squash includes the native prototype, the WebGL reference, shared Mood sources and required fonts. The original study branch inherited a larger workspace. The earlier 205-test results in the [study history](docs/handoffs/gyro-poc.md#study-history) belong to that workspace. Here, run `npm ci` and `npm run verify` with Node 22.19.0 and follow the [Qt Quick build and test steps](apps/gyro/native/README.md#run). The assistant uses simulated events. No app icon replacement, live model connection or device qualification has been made.

On macOS with Node 22.19.0 and Qt 6.9.3, the scoped workspace passed a fresh npm install, `npm run verify`, the native release build and `ctest --test-dir build --output-on-failure`. The Gyro sources match `eb65099`. Linux and hardware performance were outside this merge check.

## Home

### Continue from a clean checkout

1. Read [AGENTS.md](AGENTS.md). With Python 3 and zsh, run `python3 experiments/home-studies/verify.py` from the root. Expect 23 studies and two matching measurement summaries. On a machine with work in progress, use a separate worktree and leave existing files intact.
2. For visual work, follow the [build instructions](experiments/home-studies/README.md). Start with `finalgyro` for the independent axes and pearl, `joy` for Delighted and `encounter` for the reversible camera and panels. Use the [Botanical Plasma visuals](docs/projects/home/design/README.md) for Home. Deep Space demonstrates motion. The original Gyro defaults predate these choices.
3. The Home scenes need [Plasma Native at 09ecfb7](https://github.com/CruxGarden/plasma-ui/tree/09ecfb73c589634b108802287496139591a5b886/plasma-native) built for the same Qt kit. The mockup renderer substitutes artwork when local files are missing. Movies and source photos stay local. See the [tested scope](docs/handoffs/home-plasma.md) before interpreting benchmarks.
4. For the next implementation task, follow the [first UI steps](docs/projects/home/README.md#first-implementation) or the [OS-13 proof](docs/projects/os/README.md#development-image), according to the assignment. Linux performance, real household services and release compliance remain unverified. Preserve the separate media proposal and leave merges to Daniel unless explicitly delegated.

**December 12, 2026 · Platform checkpoint.** Recorded the Fedora evaluation, all 13 OS items and the proposed owner text console. Use the [OS guide](docs/projects/os/README.md) for scope and validation. The [design handoff](docs/handoffs/home-plasma.md) covers the assets. No app code changed.

**December 12, 2026 · Design checkpoint.** Read the [Home build handoff](docs/handoffs/home-plasma.md) and [visual guide](docs/projects/home/design/README.md). The snapshot includes 40 representative stills across 11 sections, an inventory of all 124 views and the transparent Botanical mark. The Home runtime, local experiments and movies are outside this checkpoint.

The existing [Home discovery work](docs/crux-garden-home-discovery.md) and [lab instructions](experiments/home-lab/README.md) remain separate from Gyro.

**Platform verification.** On macOS the staged document and asset check resolved 172 new local references, checked all 124 inventory entries and decoded the 40 JPEGs and transparent PNG against the source files. `git diff --cached --check origin/main` passed. Application builds, OS boot and hardware tests were outside this documentation change.
