# Home · Botanical Plasma design handoff

**Current direction · December 12, 2026.** Use [Understory](../../experiments/plasma-garden/README.md) as the reference for Plasma’s verdant alien environment, Gyro lighting and soundscape. The earlier Botanical mockups below guide layout and hierarchy.

**Earlier checkpoint · December 12, 2026 · MacBook · Design references only**

Branch `codex/home-botanical-plasma` starts from `7c055b7bd228b9bc3e8b613de302406990e2f9b0`. Receiver unassigned. Daniel requested a durable reference for building Home. No app implementation or release is part of this checkpoint.

## Experiment archive · December 12, 2026

The [Home studies](../../experiments/home-studies/README.md) now preserve the source that was local at the original checkpoint below. The 23 native variants compiled with Qt 6.9.3 on Apple silicon. CTest passed for the final logo, Delighted, conversation (including Home and interaction tests) and standalone Metal probe. The root npm verification passed. Both measurement summaries reproduced from the archived samples. The generator reproduced all 124 views and the contents page with fallback art, and the local PDF check validated 977 links. Source photos, rendered media and binaries remain outside this archive. No Linux device or live service was tested.

## Start here

1. Read the [visual guide](../projects/home/design/README.md) and [motion guide](../projects/home/design/motion.md). The [screen inventory](../projects/home/design/screens.md) links to the selected JPEGs in review order.
2. Compare [Home](../projects/home/design/screens/home.jpg), [AI off](../projects/home/design/screens/off.jpg), [Listening](../projects/home/design/screens/listen.jpg) and [Idle versus Delighted](../projects/home/design/screens/joy.jpg). Use the [transparent mark](../projects/home/design/gyro-mark.png) for the header.
3. On a future implementation task, start by matching those compositions with synthetic data. Bring the same focus, material and spacing rules to dense lists and playback. Check keyboard, touch, controller, reduced motion and the physical mic switch. Measure the real display in the foreground before committing to a performance target.

## What transfers

This branch carries a self-contained visual reference, 40 representative 1280 × 800 stills, the mark and a list of all 124 views. Read it directly in GitHub or offline in a Markdown viewer. The [Qt and WebGL sources](gyro-poc.md) on the base commit are earlier prototypes. The later HTML/CSS mockup workspace, native Deep Space and Delighted experiments, benchmark instrumentation, original review PDF and movies remain local. The sample labels, artwork and connections illustrate the design. No service, authentication, AI, hardware or accessibility qualification follows from them.

## Verification

Documentation and static assets only. On macOS arm64, `git diff --cached --check` passed. A staged-tree check resolved 109 new local references, checked the 124 entries against the review order and found at least one still per section. All 40 JPEGs and the transparent PNG decoded at their expected sizes and matched their sources byte for byte. No application code changed. Application builds, live services and device tests were outside this checkpoint.
