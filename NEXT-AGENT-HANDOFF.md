# Crux Garden project handoff

## TL;DR

**December 13, 2026 · [Home installer checks](apps/home-desktop/README.md).** Windows now builds two executables to test upgrade and rollback. The operator checks embedded Windows versions and the Fedora RPM identity before installation. Platform verification is pending on draft PR #2. Keep public release disabled.

**December 13, 2026 · [Interrupted Mac updates](apps/home-desktop/README.md#interrupted-mac-update).** [Internal Home 0.1.16](https://github.com/CruxGarden/crux-garden/actions/runs/49081432113) passed all four package jobs, Windows rendering and assembly at `7ee7bb4`. The standalone operator updater now rejects an unexpected bundle version before replacement, swaps directory names atomically, and keeps both copies recoverable through the final launch and version checks. Explicit `recover` restores an interrupted exchange. Public updates and unattended recovery remain gated.

**December 13, 2026 · [Standalone Home 0.1.15](https://github.com/CruxGarden/crux-garden/actions/runs/49076052576).** All four internal packages, Windows software rendering and assembly passed at `b24176e` in [draft PR #2](https://github.com/CruxGarden/crux-garden/pull/2). On the [M3 Pro at 1080p](experiments/home-profile/README.md#mac-gpu-follow-up), eco, default and detail all averaged about 118–119 fps with 54%, 70% and 99% whole-device GPU activity. Keep 1280 as the default forest width. Test eco on lower-power hardware. The visualizer stays a roadmap idea.

**December 13, 2026 · [Qt source and attribution review](experiments/home-audit/sources/README.md).** 46,538 SDK file hashes matched on each platform. Missing Git metadata, different tag records and unresolved revision evidence are recorded. Keep publication off until the review and independent platform checks are complete.

**December 13, 2026 · [Standalone installer tests](apps/home-desktop/README.md#standalone-installer-checks).** Added an installed Windows software OpenGL test, switched Windows to native multimedia, and included Qt inventory checks for Mac and Windows. Qt’s bundled Windows software driver failed the new test with GLSL 1.30. Plasma needs 3.30. The [isolated Mesa test](https://github.com/CruxGarden/crux-garden/actions/runs/49075658229/job/150959844148) then passed both 960×540 images and Home → Gyro → Home. The follow-up places the Visual C++ runtime beside Home and verifies its installed hashes. Keep physical Windows graphics, audio and public trust checks separate.

**December 13, 2026 · [Gyro as a music visualizer](ROADMAP.md#gyro-as-a-music-visualizer).** Explore music playback that lights Gyro and the surrounding Plasma forest. Concept only.

**December 13, 2026 · Living Plasma in [standalone Home](apps/home-desktop/README.md).** [PR #1](https://github.com/CruxGarden/crux-garden/pull/1) landed as `c04e7e3` with the story notes, logo exporter and initial installers. [PR #2](https://github.com/CruxGarden/crux-garden/pull/2) opens the desktop app over the forest. [Internal candidate 0.1.12](https://github.com/CruxGarden/crux-garden/actions/runs/49073483271) at `0bbb2b7` passed all four installer jobs and assembly with the smaller Mac package and per-platform file lists. Sound and idle exploration are opt-in. The OS keeps its previous scene. These builds remain internal.

**December 13 · [Render comparison](experiments/home-profile/README.md) and [Mac payload review](experiments/home-audit/README.md).** Home rendered at about 60 fps in a 4K Xwayland window on the RTX 5080. Frame intervals at p95 were about 23 ms. Repeat with the TV awake and on integrated graphics. The Mac inventory matched 89 binary names to Qt records. Public signing, source and notice review, paired updates and recovery are still open.

**December 13, 2026 · [Plasma wordmark](docs/projects/gyro/README.md#plasma-and-the-crux-garden-mark).** Six static PNGs and the [native exporter](experiments/plasma-garden/README.md#export-the-plasma-wordmark) are tracked. Keep animation files local.

**[Story mode](ROADMAP.md#story-mode) · deferred.** The living plasma flowers represent the energy of creation. Players use them to make things. Keep story mode optional and separate from the current Plasma Mood work.

**December 12, 2026 · Plasma is a verdant alien landscape.** Daniel selected [Understory](experiments/plasma-garden/README.md) as the reference for the default Plasma Mood. Place the viewer inside a dense, horizonless forest. Gyro lights the haze and the translucent growths around it. Its rings share their iridescence. Home overlays the living forest. The separate Qt study now includes local-time daylight and occasional wind, rain and distant thunder. Gyro exploring the flowers after inactivity is an opt-in experiment. At this checkpoint the desktop installers and OS used the earlier scene.

**December 12, 2026 · [Standalone Home PR #1](https://github.com/CruxGarden/crux-garden/pull/1).** [Candidate 0.1.10](https://github.com/CruxGarden/crux-garden/actions/runs/49064017625) passed all four installer jobs and assembly. Internal only. Both Fedora architectures passed installed graphical tests through upgrade and downgrade. The Windows installer fixture passed replacement and removal. Windows graphics remain unverified. A local Apple Silicon Developer ID build passed Home → Gyro → Home. Gatekeeper rejected the unnotarized image and the updater left the destination unchanged. Public signing, third-party sources, real release updates and unattended recovery remain open. Keep the OS channel independent.

**Product direction.** [Built-in activities](ROADMAP.md#doing-things-together) can open directly in Home. Future [app definitions](ROADMAP.md#portable-app-definitions) should be editable by hand and [with Gyro](ROADMAP.md#designing-with-gyro). Other [3D places](ROADMAP.md#moods-as-3d-places) remain proposals.

**December 12, 2026 · [OS 0.2.0-alpha.7](https://github.com/CruxGarden/crux-garden/releases/tag/os-v0.2.0-alpha.7) live.** [Install](docs/projects/os/preview.md) · [Evidence](docs/projects/os/README.md) · [Release workflow](https://github.com/CruxGarden/crux-garden/actions/runs/49058948752) · [Trust](docs/adr/0102-os-preview-trust.md). Four signed downloads. The x86-64 KVM guest passed fresh disk boot, a live upgrade from the corrected alpha.5 installation and a manual rollback with data retained. Earlier tests covered both USB installers, both disk architectures and automatic recovery from a broken Home. Physical testing deferred. Continue with standalone Home builds.

**December 12, 2026 · OS first.** Complete signed x86-64 and ARM64 installation, main-branch delivery, automatic updates and recovery before resuming standalone packaging. The [device controls](docs/projects/os/README.md#device-candidate) passed an x86-64 USB install and power cycle in KVM. Physical GPU tests remain open.

**December 12, 2026 · OS quick start.** Share the [general installation guide](docs/projects/os/install.md) or [two-page PDF](docs/projects/os/Crux-Garden-OS-Installation-Guide.pdf) for alpha.1. The public ISO boots an installer. The temporary USB runner and other previews are separate private builds. Both download URLs and the checksum manifest were checked. Physical USB boot remains unverified.

**December 12, 2026 · Graphics readiness.** Checked the x86-64 alpha.1 OCI files, RPM database and published inventory. RadeonSI and AMDGPU are present. RTX lacks the NVK userspace driver. See the [graphics check](docs/projects/os/first-install.md#graphics-and-motion). On the separate Omarchy TV build, Qt logged 3,600 swaps in 30.024 s at 3840 × 2160 with a proprietary RTX 5080 driver. Do not extrapolate that result to the ISO.

**December 12, 2026 · OS-13.** The [x86-64 lab](os/tests/bootc/README.md) booted alpha.1 from emulated USB, installed offline, staged a marker layer, rebooted into it and rolled back. Synthetic edits from both deployments survived. The fixture supplies a local source missing after normal installation. No feed ships. Use the [first physical test checklist](docs/projects/os/first-install.md) on an isolated spare PC. Record GPU, HDMI output, two boots and poweroff before claiming hardware support.

**December 12, 2026 · OS 0.1.0-alpha.1.** [Release procedure](os/release/README.md) · [Install guide](os/poc/INSTALL.md) · [Checksums](os/release/os-v0.1.0-alpha.1/SHA256SUMS). The VM-tested full images are live in a [tagged GitHub prerelease](https://github.com/CruxGarden/crux-garden/releases/tag/os-v0.1.0-alpha.1) with single-file downloads from iso.crux.garden. Keep anonymous S3 access blocked. New builds are separate candidates. Preserve historical URLs and digests. The first release has no automatic updates, signing, physical hardware certification or real assistant services.

**Verified December 12, 2026.** The annotated tag points to `83bb2c2`. [Publication](https://github.com/CruxGarden/crux-garden/actions/runs/49043356061), [both independent ISO builds](https://github.com/CruxGarden/crux-garden/actions/runs/49041953722) and [all three desktop packages](https://github.com/CruxGarden/crux-garden/actions/runs/49042992771) passed. Both CDN downloads matched the tested originals. The seven GitHub assets matched the recorded hashes. Desktop packages are short-lived test artifacts. On slow software rendering, wait for both transition endpoints instead of sampling after a fixed delay.

**December 12, 2026 · [Direct Home preview](apps/home-desktop/README.md).** Prefer a native install for demonstrating the TV scene. The [desktop builds](.github/workflows/home-desktop.yml) reuse the OS renderer. Local macOS arm64 and Fedora x86-64 installed builds passed Home → Gyro → Home. Test Windows separately. Keep the VM preview for OS evaluation.

**December 12, 2026 · OS release candidates.** [GitHub Actions](.github/workflows/os-build.yml) builds the two full offline ISOs in disposable Fedora builders. Keep release hosting separate from Git and short-lived CI artifacts. Use a tagged GitHub prerelease linking full downloads on iso.crux.garden. See the [distribution stack](os/release/downloads.yml). Test each candidate before promotion.

**December 12, 2026 · Try Crux Garden.** [Preview guide](os/poc/TRY.md) · [Build and test record](os/poc/README.md#arm64-and-try-crux-garden). Offline x86-64 and ARM64 installers, two read-only runners, an Apple Silicon app, a Windows x64 launcher and a private desktop browser VM demo are available as private proofs. Mac, Parallels with 3D off, x86 KVM and Chromium reached Home. Verify Windows WHPX, physical USB, NVIDIA support and clean shutdown before wider trials. OS-13 update and rollback remain open.

**December 12, 2026 · OS installer POC.** [Recipe and verification](os/poc/README.md) · [Install and controls](os/poc/INSTALL.md). An x86-64 UEFI VM installed from the embedded Fedora 44 OCI image offline and booted into the native Botanical Plasma Home demo twice. The owner console and Gyro interaction worked. OS-13 still needs updates, rollback and recovery evidence. Keep ISO files, keys, VM disks and recordings outside Git.

**Start here · December 12, 2026.** A checkout of `main` now includes the [Home studies](experiments/home-studies/README.md), [40 selected mockups](docs/projects/home/design/screens.md), [Qt distribution review](ROADMAP.md#qt-distribution-review) and [media ownership proposal](ROADMAP.md#media-ownership). Follow the [clean checkout instructions](#continue-from-a-clean-checkout). The Home scenes use a separate build of Plasma Native.

**December 12, 2026 · Recovered experiments.** [Home studies](experiments/home-studies/README.md) contains 23 native snapshots, including the later Botanical renderer, Delighted, reflection and conversation experiments, the Home mockup generator and benchmark records. Run the checks in the archive guide. Use the tracked versions for future changes. The production Home runtime and device qualification remain open.

**Home platform · December 12, 2026.** Start with [agent guidance](AGENTS.md), [Home and its MVP](docs/projects/home/README.md) and [decision 0101](docs/adr/0101-home-platform.md). Continue the [OS-13 VM proof](docs/projects/os/README.md#development-image). Next UI work is [Home and AI Off in Qt Quick](docs/projects/home/README.md#first-implementation). The installer recipe stays in Git and the built media stays outside it.

**Media ownership · December 12, 2026.** [MVP proposal](ROADMAP.md#media-ownership) — Aim for one verified way to buy and keep a local copy in each supported media category. Use existing sellers. Where no suitable source exists, keep local import available and defer purchasing.

**Plasma and Gyro · December 12, 2026** — Plasma is the default Mood. [Offering one customizable Mood at launch](ROADMAP.md#plasma-mood) is the current proposal. Keep movies and animated previews local. The [Gyro mark](docs/projects/gyro/README.md#plasma-and-the-crux-garden-mark) is a candidate to succeed the circled plus. [Logo studies](apps/gyro/native/README.md#crux-garden-logo) · [Native handoff](docs/handoffs/gyro-poc.md).

## Gyro on main

The December 12 squash includes the native prototype, the WebGL reference, shared Mood sources and required fonts. The original study branch inherited a larger workspace. The earlier 205-test results in the [study history](docs/handoffs/gyro-poc.md#study-history) belong to that workspace. Here, run `npm ci` and `npm run verify` with Node 22.19.0 and follow the [Qt Quick build and test steps](apps/gyro/native/README.md#run). The assistant uses simulated events. No app icon replacement, live model connection or device qualification has been made.

On macOS with Node 22.19.0 and Qt 6.9.3, the scoped workspace passed a fresh npm install, `npm run verify`, the native release build and `ctest --test-dir build --output-on-failure`. The Gyro sources match `eb65099`. Linux and hardware performance were outside this merge check.

## Home

### Standalone package and builder direction

- December 13, 2026 · The earlier Windows rollback fixture changed a marker and registry entry while reinstalling the same executable. The replacement builds 0.1.0 and the candidate from one revision and checks the installed binary against each build. Reproduced mismatched installer metadata reaching the mocked installer paths on Windows and Fedora. All 28 desktop and six audit tests passed locally after adding preflight checks. Real signed release pairs and clean machines remain separate gates.

- December 13, 2026 · Reproduced a version mismatch that discarded the Mac backup before the operator checked the installed version. 25 local desktop tests passed, including an interrupted process on the actual Mac filesystem. The disposable fixtures mock trust and launch. A separate signed but unnotarized internal image failed Gatekeeper and left its disposable destination untouched. All 13 recovery cases also [passed on the GitHub Mac runner](https://github.com/CruxGarden/crux-garden/actions/runs/49081432113/job/150977247927). The TV session was locked. Keep publication disabled and verify real paired updates only after the release gates are met.

- December 13, 2026 · Replaced the uninvoked Windows runtime installer with app-local CRT DLLs. The [installed graphics job](https://github.com/CruxGarden/crux-garden/actions/runs/49076052576/job/150961198135) checked both 960×540 frames and returned Home. CI matched 41 of 57 Windows and 89 of 91 Mac binary names to Qt. The 19 Python tests and workflow lint passed. Corrected the original Linux default texture label. Repeated Mac live frame measurements in reverse order and sampled whole-device GPU activity. The Omarchy session remained locked. Keep the TV check, clean hardware tests, source and notice reconciliation, platform signing, paired release upgrades and recovery open.

- December 13, 2026 · Windows validation uses a current Mesa driver on a separate runner. The older bundled Mesa is excluded from setup. The Mac and Windows package jobs now emit CSVs for review. The TV session was still locked. Keep the music visualizer as an idea only.

- December 13, 2026 · Recorded Daniel’s music visualizer idea and a possible first scene. No playback or renderer changes. Checked the roadmap links and whitespace.

- December 13, 2026 · `codex/living-plasma-home` / [draft #2](https://github.com/CruxGarden/crux-garden/pull/2). Local 62 MiB ad hoc DMG passed signature, resources, interaction and two-layer audio checks when mounted. Omarchy passed installed Home → Gyro → Home and late audio-device arrival using an isolated PipeWire sink. A scratch Qt input test confirmed Return wakes idle exploration without engaging Gyro. Once HDMI returned, the installed app passed a muted two-layer audio check with the HDMI sink running. The Omarchy session was locked. Visible TV presentation and audible output remain unverified. The ordinary installed binary is staged at `~/.local/share/crux-garden/understory-1213/installed/bin/crux-home` on the lab machine. Use `--fullscreen --idle-seconds 90` in its graphical session. M toggles audio. The OS image and startup settings are unchanged.
- December 13, 2026 · Verification included `npm run verify`, 13 package tests, two inventory tests, workflow lint, six byte-identical logo exports, seven comparison scenarios and a check of links. Keep the Mac/Windows inventory CSV outside Git. Review the next Windows payload against its own SDK.

- December 13, 2026 · After the squash merge, switched desktop packaging to a [shared scene kit](apps/home-desktop/source-kit) and added installed resource checks. The local Mac build passed Home → Gyro → Home and muted audio checks. The mounted Mac app and Omarchy rendered the forest. Linux had no detected audio device with HDMI asleep. Both effects started on an isolated PipeWire sink, including when it appeared after launch. Keep videos out of Git and public release disabled.

- December 13, 2026 · Rebuilt the logo from a fresh source kit on Mac. All six PNGs matched the originals byte for byte. Native Gyro CTest, the 13 desktop packaging tests and Home workflow lint passed.

- December 12, 2026 · Daniel established that players create with the plasma flowers. The flowers represent the energy of creation. The interaction is still undecided.

- December 12, 2026 · Daniel asked to preserve the complete [story mode notes](ROADMAP.md#story-mode) in GitHub. The roadmap distinguishes the established premise from possible lessons, social activities, the hidden ARG and unresolved questions. The optional game remains deferred.

- December 12, 2026 · Preserved the idle idea as an opt-in Understory study. Daniel calls Gyro’s personality “open curiosity”. An isolated offscreen Qt input test verified an interrupted departure, pointer and key wake, no click through, a second Return to enter conversation, and no idle during conversation or frozen motion. Try `--idle-seconds 90` or record `--film --idle-tour`. No changes to the default experience or installer builds.

- December 12, 2026 · Added daylight, wind, rain, diffuse storm light and synchronized stereo ambience to Understory. Run the study with `--weather-tour` for a 24-second preview. On the M3 Pro, the Home → Gyro → Home smoke test and muted weather audio check passed. Both MP4 exports decoded 720 frames with stereo audio. Live weather uses a local demo timer. Integration with Schedules and release builds remains open.

- December 12, 2026 · Daniel confirmed the verdant alien forest as Plasma’s default design. Use Understory for the environment and lighting, and the earlier Home mockups for screen layout.

- December 12, 2026 · Understory passed the Qt graphical interaction and silent audio playback checks on an Apple M3 Pro, including from a fresh copy of the Developer ID signed DMG. Apple notarization is pending. Copy the license into the bundle as a regular file. An external symlink fails strict signing. At 1280×720 the 180-frame synchronous readback test measured ambient p50/p95 of 10.8/12.4 ms and Home 12.0/13.4 ms. These are local capture timings. The 0 and 24 second ambient frames matched exactly. Both 24-second 1080p videos and smaller phone exports remain outside Git. No Windows, Linux or TV performance claim for this experiment.

[Desktop recipe](apps/home-desktop/README.md) · [Trust and blockers](docs/adr/0103-home-desktop-distribution.md) · [Workflow](.github/workflows/home-desktop.yml). Test offline with `python3 -B -m unittest discover -s apps/home-desktop`. The Windows fixture uses the current program twice with distinct installer versions. Fedora uses separately compiled versions. The profile marker is synthetic. A Mac developer build can pass a launch test locally and still fail a Gatekeeper assessment. Use an equals sign before inline codesign requirements. Keep `--version` independent of graphics initialization.

The [first-party native apps](ROADMAP.md#doing-things-together) open directly from Home. Future [portable app definitions](ROADMAP.md#portable-app-definitions) should go through the same parser, importer and runtime for built-in apps and creator previews. [Gyro and manual edits](ROADMAP.md#designing-with-gyro) should share one draft. See the [builder destinations](ROADMAP.md#app-builder-destinations) before planning exports. This is product direction only.

### Continue from a clean checkout

1. Read [AGENTS.md](AGENTS.md). With Python 3 and zsh, run `python3 experiments/home-studies/verify.py` from the root. Expect 23 studies and two matching measurement summaries. On a machine with work in progress, use a separate worktree and leave existing files intact.
2. For visual work, follow the [build instructions](experiments/home-studies/README.md). Start with `finalgyro` for the independent axes and pearl, `joy` for Delighted and `encounter` for the reversible camera and panels. Use the [Botanical Plasma visuals](docs/projects/home/design/README.md) for Home. Deep Space demonstrates motion. The original Gyro defaults predate these choices.
3. The Home scenes need [Plasma Native at 09ecfb7](https://github.com/CruxGarden/plasma-ui/tree/09ecfb73c589634b108802287496139591a5b886/plasma-native) built for the same Qt kit. The mockup renderer substitutes artwork when local files are missing. Movies and source photos stay local. See the [tested scope](docs/handoffs/home-plasma.md) before interpreting benchmarks.
4. For the next implementation task, follow the [first UI steps](docs/projects/home/README.md#first-implementation) or the [OS-13 proof](docs/projects/os/README.md#development-image), according to the assignment. Linux performance, real household services and release compliance remain unverified. Leave merges to Daniel unless explicitly delegated.

**December 12, 2026 · Platform checkpoint.** Recorded the Fedora evaluation, all 13 OS items and the proposed owner text console. Use the [OS guide](docs/projects/os/README.md) for scope and validation. The [design handoff](docs/handoffs/home-plasma.md) covers the assets. No app code changed.

**December 12, 2026 · Design checkpoint.** Read the [Home build handoff](docs/handoffs/home-plasma.md) and [visual guide](docs/projects/home/design/README.md). The snapshot includes 40 representative stills across 11 sections, an inventory of all 124 views and the transparent Botanical mark. The later experiment archive includes the source for the visual studies. Rendered movies remain local.

The existing [Home discovery work](docs/crux-garden-home-discovery.md) and [lab instructions](experiments/home-lab/README.md) remain separate from Gyro.

**Platform verification.** On macOS the staged document and asset check resolved 172 new local references, checked all 124 inventory entries and decoded the 40 JPEGs and transparent PNG against the source files. `git diff --cached --check origin/main` passed. Application builds, OS boot and hardware tests were outside this documentation change.

## Media ownership

December 12 · Reviewed seller documentation and examples. No purchases, integrations or target-device tests have been performed. Next, pick one available title per launch category and check the full workflow on the pilot hardware, including offline use after restart and restoration from the saved file. Record the region, format, result and any dependencies for each selection.
