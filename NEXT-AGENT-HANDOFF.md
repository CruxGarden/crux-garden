# Crux Garden project handoff

## TL;DR

**December 12, 2026 · Recovered experiments.** [Home studies](experiments/home-studies/README.md) contains 23 native snapshots, including the later Botanical renderer, Delighted, reflection and conversation experiments, the Home mockup generator and benchmark records. Run the checks in the archive guide. Use the tracked versions for future changes. The production Home runtime and device qualification remain open.

**Home platform · December 12, 2026.** Start with [agent guidance](AGENTS.md), [Home and its MVP](docs/projects/home/README.md) and [decision 0101](docs/adr/0101-home-platform.md). Next OS work is the [OS-13 VM proof](docs/projects/os/README.md#development-image). Next UI work is [Home and AI Off in Qt Quick](docs/projects/home/README.md#first-implementation). No OS image or Home application ships in this checkout.

**Plasma and Gyro · December 12, 2026** — Plasma is the default Mood. [Offering one customizable Mood at launch](ROADMAP.md#plasma-mood) is the current proposal. Keep movies and animated previews local. The [Gyro mark](docs/projects/gyro/README.md#plasma-and-the-crux-garden-mark) is a candidate to succeed the circled plus. [Logo studies](apps/gyro/native/README.md#crux-garden-logo) · [Native handoff](docs/handoffs/gyro-poc.md).

## Gyro on main

The December 12 squash includes the native prototype, the WebGL reference, shared Mood sources and required fonts. The original study branch inherited a larger workspace. The earlier 205-test results in the [study history](docs/handoffs/gyro-poc.md#study-history) belong to that workspace. Here, run `npm ci` and `npm run verify` with Node 22.19.0 and follow the [Qt Quick build and test steps](apps/gyro/native/README.md#run). The assistant uses simulated events. No app icon replacement, live model connection or device qualification has been made.

On macOS with Node 22.19.0 and Qt 6.9.3, the scoped workspace passed a fresh npm install, `npm run verify`, the native release build and `ctest --test-dir build --output-on-failure`. The Gyro sources match `eb65099`. Linux and hardware performance were outside this merge check.

## Home

**December 12, 2026 · Platform checkpoint.** Recorded the Fedora evaluation, all 13 OS items and the proposed owner text console. Use the [OS guide](docs/projects/os/README.md) for scope and validation. The [design handoff](docs/handoffs/home-plasma.md) covers the assets. No app code changed.

**December 12, 2026 · Design checkpoint.** Read the [Home build handoff](docs/handoffs/home-plasma.md) and [visual guide](docs/projects/home/design/README.md). The snapshot includes 40 representative stills across 11 sections, an inventory of all 124 views and the transparent Botanical mark. The Home runtime, local experiments and movies are outside this checkpoint.

The existing [Home discovery work](docs/crux-garden-home-discovery.md) and [lab instructions](experiments/home-lab/README.md) remain separate from Gyro.

**Platform verification.** On macOS the staged document and asset check resolved 172 new local references, checked all 124 inventory entries and decoded the 40 JPEGs and transparent PNG against the source files. `git diff --cached --check origin/main` passed. Application builds, OS boot and hardware tests were outside this documentation change.
