# Crux Garden roadmap

## TL;DR

**Distribution · December 12, 2026.** [Qt review and release checks](#qt-distribution-review) cover commercial hardware and MIT source publication. The [media purchase and import proposal](https://github.com/CruxGarden/crux-garden/blob/0b2c5abbabeb6f476713d9abd48dbfae5d6434db/ROADMAP.md#media-ownership) is a separate candidate for MVP.

**December 12, 2026 · Experiment preservation.** [Home studies](experiments/home-studies/README.md) retains the source and measurements behind the Home designs. Compare the archived studies before porting the chosen behavior into the device UI. The integration and Linux hardware tests remain open.

**Platform · December 12, 2026.** [Home architecture and MVP](docs/projects/home/README.md) · [0101 · Platform decision](docs/adr/0101-home-platform.md) · [OS sequence](docs/projects/os/README.md). Build the device console in Qt Quick. Prove Fedora bootc in a VM before choosing the base. The proposed standard image includes Home and an owner CLI.

**Home · December 12, 2026.** [Botanical Plasma](#home-visual-direction) defines the shell, Gyro conversation and visual review criteria for Home. Design reference complete. Implementation remains open.

**Plasma and Gyro · December 12, 2026** — Plasma is the default Mood. [Offering one customizable Mood at launch](#plasma-mood) is the current proposal. Keep movies and animated previews local. The [Gyro mark](docs/projects/gyro/README.md#plasma-and-the-crux-garden-mark) is a candidate to succeed the circled plus. [Logo studies](apps/gyro/native/README.md#crux-garden-logo) · [Native handoff](docs/handoffs/gyro-poc.md).

## Plasma Mood

Use the [Botanical treatment](docs/projects/home/design/README.md) for the first Home implementation.

**Decision · December 12, 2026.** Plasma is the default Mood for Crux Garden. Use the [Gyro mark and motion](docs/projects/gyro/README.md#plasma-and-the-crux-garden-mark) and [Pearl panel study](https://github.com/CruxGarden/plasma-ui/blob/09ecfb73c589634b108802287496139591a5b886/plasma-native/README.md#pearl-rim-study) as visual references. Preserve a recognizable identity from the smallest avatar to a full display.

**MVP proposal.** Ship one customizable Plasma Mood. Let people tune a small set of controls while keeping the experience coherent. Candidates include palette and iridescence, background detail, glass finish, motion and Gyro appearance or pace. The launch scope and exact controls remain open.

**Later.** Let people design, save and share their own Moods through deeper editing in the Mood Builder. Keep the shared Theme Tokens and Mood package model intact. A simpler launch surface should preserve the existing ability to edit, export and import those values. Keep legibility, focus and reduced motion available in every configuration.

## Home visual direction

Use [the platform decision](docs/adr/0101-home-platform.md) for the device host and the [Home stories](docs/projects/home/README.md#mvp-stories-to-prove) for functional scope.

Use [Home in Botanical Plasma](docs/projects/home/design/README.md) as the visual acceptance reference. Preserve the quiet botanical field, pearl glass, icon-only header and reversible transition to a centered Gyro. The [screen inventory](docs/projects/home/design/screens.md) groups the proposed surfaces and alternate states. [Motion and performance notes](docs/projects/home/design/motion.md) distinguish measured results from targets.

Start with the same Home layout with AI available and off. Check activation, interruption and return with reduced motion as well as full motion. Then verify dense content, TV focus, touch layouts and recovery states. Specific integrations, graphics backend and minimum hardware remain open.

## Gyro — interactive persona study

December 11 · Native visual prototype implemented. Shared appearance values, optional sound, local state and speech-level input, display and small avatar views. Review on a target screen and measure power and frame pacing before choosing deployment hardware.

**Earlier web study · November 28.** `apps/gyro` is a registered workspace with `npm run gyro`, typecheck/build in the verification gate, and shared Mood JSON editing/export/import. The web study uses three simple rings; the earlier core, lattice, engravings and particles were explicitly removed. Glow, Metal, Flat and Cartoon styles share seven editable states: blue Idle, green Listening, purple Thinking, gold Speaking, whole-ring color-cycling Delighted, amber Uncertain and red Error/danger. Each state owns color, speed, size, glow strength/spread, electrical flow, pulse, color cycling and RGB split; the rings use deeper/base/lighter shades. Optional local Web Audio includes crossfading state pads with Warm/Airy/Analog/Deep choices, transition cues and button sounds with independent toggles. All styles use head-on framing with centered, mirrored axis motion. Every state uses the same head-on concentric starting pose. State changes ease back to it, then restart animation phase. Rapid changes retarget the current pose. Reset view restores the shared pose and phase. Per-state angles were reverted; the proposed tilted resting pose was rejected. Each ring uses one solid color that fades over time; the spatial rainbow material was rejected. Introductory hero copy and the invented brand icon were removed while preserving state controls. Three development presentation contexts remain available. WebGL 2 is the renderer, with no real model or microphone connection. Demo version 4 is published publicly through Sites from monorepo source `9b7da63`; the isolated static publishing source is `29060191af578c42c30d44995c84af524a7a71ea`. Sidebar labels are State, Soundscape, Playback, Style, Settings, Effects and Mood. Daniel authorized pushing the completed Gyro feature branch to GitHub; no main merge is included. Final production integration and device qualification are open. See [project](docs/projects/gyro/README.md) and [validation handoff](docs/handoffs/gyro-poc.md).

## Qt distribution review

**Preliminary review · December 12, 2026.** Daniel wants to sell hardware and publish Crux Garden's own code under [MIT](LICENSE). The [Gyro build](apps/gyro/native/CMakeLists.txt) and [Plasma Native build](https://github.com/CruxGarden/plasma-ui/blob/09ecfb73c589634b108802287496139591a5b886/plasma-native/CMakeLists.txt) appear compatible with using Qt's LGPL option. The inspected macOS builds use shared Qt frameworks. This review covers the prototypes. Recheck the final Linux image, including every plugin, against the licenses for the versions shipped.

- **Module selection.** Check the [Qt 6.9 module list](https://doc.qt.io/archives/qt-6.9/licensing.html) before adding dependencies. Flag Qt Quick 3D, Qt Virtual Keyboard and Qt Wayland Compositor for license review. The proposed Wayland client can use a separate compositor. Keep the GPL [qsb compiler](https://doc.qt.io/archives/qt-6.9/qtshadertools-index.html) in the build environment.
- **Device test.** For the shared-library route, verify an owner can install and run an interface-compatible modified Qt on the actual device, including with the planned boot and update policies. Document the installation steps and preserve reverse engineering rights for debugging modifications. Check [LGPLv3 section 4](https://doc.qt.io/qt-6/lgpl.html) and [Qt's distribution guidance](https://www.qt.io/development/open-source-lgpl-obligations).
- **Release materials.** Provide prominent notices, GPLv3 and LGPLv3 texts and compliant access to exact corresponding source for distributed LGPL libraries, including patches. Retain MIT, font and other third-party notices. Check rights to art and branding independently.
- **Media.** The [capture helper](apps/gyro/native/capture.h) invokes an external FFmpeg executable with libx264. Audit the actual [FFmpeg configuration](https://ffmpeg.org/legal.html), [multimedia backend and codec rights](https://doc.qt.io/archives/qt-6.9/qtmultimedia-index.html) before redistributing them. Review the release with licensing counsel before shipping.
