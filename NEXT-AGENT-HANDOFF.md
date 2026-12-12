# Crux Garden project handoff

## TL;DR

**Media ownership · December 12, 2026.** [MVP proposal](ROADMAP.md#media-ownership) — Aim for one verified way to buy and keep a local copy in each supported media category. Use existing sellers. Where no suitable source exists, keep local import available and defer purchasing.

**Plasma and Gyro · December 12, 2026** — Plasma is the default Mood. [Offering one customizable Mood at launch](ROADMAP.md#plasma-mood) is the current proposal. Keep movies and animated previews local. The [Gyro mark](docs/projects/gyro/README.md#plasma-and-the-crux-garden-mark) is a candidate to succeed the circled plus. [Logo studies](apps/gyro/native/README.md#crux-garden-logo) · [Native handoff](docs/handoffs/gyro-poc.md).

## Gyro on main

The December 12 squash includes the native prototype, the WebGL reference, shared Mood sources and required fonts. The original study branch inherited a larger workspace. The earlier 205-test results in the [study history](docs/handoffs/gyro-poc.md#study-history) belong to that workspace. Here, run `npm ci` and `npm run verify` with Node 22.19.0 and follow the [Qt Quick build and test steps](apps/gyro/native/README.md#run). The assistant uses simulated events. No app icon replacement, live model connection or device qualification has been made.

On macOS with Node 22.19.0 and Qt 6.9.3, the scoped workspace passed a fresh npm install, `npm run verify`, the native release build and `ctest --test-dir build --output-on-failure`. The Gyro sources match `eb65099`. Linux and hardware performance were outside this merge check.

## Home

The existing [Home discovery work](docs/crux-garden-home-discovery.md) and [lab instructions](experiments/home-lab/README.md) remain separate from Gyro.

## Media ownership

December 12 · Reviewed seller documentation and examples. No purchases, integrations or target-device tests have been performed. Next, pick one available title per launch category and check the full workflow on the pilot hardware, including offline use after restart and restoration from the saved file. Record the region, format, result and any dependencies for each selection.
