# Gyro — native persona and web reference

Updated December 12, 2026 · MacBook · native feature branch.

## TL;DR

**GitHub checkpoint.** Verified with `git ls-remote` on macOS. [Gyro through the larger Glide wordmark](https://github.com/CruxGarden/crux-garden/commit/ee9f42a3b28f3316e79dd692c2e05f8302bbee33) is on `codex/gyro-native`. The [Pearl study and Plasma guidance](https://github.com/CruxGarden/plasma-ui/blob/cec8bd8bc5820b704f7c8a24a36ce9cd39a8c746/plasma-native/README.md#plasma-in-crux-garden) are on `codex/plasma-native` in Plasma UI. These branches contain the prototypes. There was no merge, release or public deployment.

**Direction.** Plasma is the default Mood. See [MVP proposal and later authoring](../../ROADMAP.md#plasma-mood) and [visual and motion decisions](../projects/gyro/README.md#plasma-and-the-crux-garden-mark). Keep the existing circled plus in the app pending an icon decision. Logo timing and type size remain open.

## Study history

**Larger wordmark study · December 12.** The [horizontal](../../apps/gyro/native/evidence/Crux-Garden-Horizontal-Large-Type.mp4) and [square](../../apps/gyro/native/evidence/Crux-Garden-Square-Large-Type.mp4) Glide variants use `--large-wordmark --speed=1`. Cormorant Garamond grows about 10% while Gyro keeps its size. Both files decoded to 1,920 silent frames at 60 fps. Metal CTest and all 205 monorepo tests passed. The default logo is unchanged.

**Slower logo study · December 12.** [Horizontal](../../apps/gyro/native/evidence/Crux-Garden-Horizontal-Glide.mp4) and [square](../../apps/gyro/native/evidence/Crux-Garden-Square-Glide.mp4) use the existing Metal renderer with `--speed=1`. Alignment recurs every 16 seconds. FFmpeg decoded 1,920 silent frames at 60 fps for each. Both originals remain available pending a speed choice.

**Logo · December 12.** Daniel selected the [flatter mark with Cormorant Garamond](../../apps/gyro/native/README.md#crux-garden-logo). Keep 7° less tilt on each side compared with the first proposal. The transparent icon is symmetrical. The logo animation meets it twice per turn and retains the alternating crossings. Leave the existing app icon in place. On macOS Metal the native CTest and npm run verify (205 tests) passed. Checked both 1,920-frame MP4s with ffmpeg and confirmed the 1024 × 1024 PNG alpha mask mirrors exactly across both axes. No push or deployment.

**Mobile downloads · December 12.** Use the [9.05 MB MP4](../../apps/gyro/native/evidence/Gyro-Loop-Mobile.mp4) or [9.74 MB repeating WebP](../../apps/gyro/native/evidence/Gyro-Loop-Mobile.webp) for a 10 MB limit. Both preserve the selected silent 32-second crossing take. On macOS, FFmpeg two-pass H.264 at 2250 kb/s retained 1,920 frames at 1080 × 1080 and 60 fps. FFmpeg decoded the full video against the master (SSIM 0.9963). Pillow decoded all 960 WebP frames at 448 × 448 and verified infinite repeat. No runtime changes.

**Orbital crossings · December 12, local implementation `f74301e` on `codex/gyro-native`.** Daniel selected the first 2× crossing take. Share the [direct MP4](../../apps/gyro/native/evidence/Gyro-Loop.mp4) or [auto-looping WebP](../../apps/gyro/native/evidence/Gyro-Loop.webp). The 32-second silent master includes two full turns at 1080 × 1080 and 60 fps. The WebP requests infinite repeat at 540 × 540 and 30 fps. Both decoded through the final frame. The studio adds a soft pearl reflection and antialiased edges to the selected motion.

[Native mechanism](../../apps/gyro/native/README.md#mechanism) · [Glide](../../apps/gyro/native/evidence/Crossing-Glide.mp4) · [Scripted states](../../apps/gyro/native/evidence/Crossing-Living.mp4) · [Matched comparison](../../apps/gyro/native/evidence/Orbit-and-Gimbal.mp4). Orbit opens at 1×. The two inner rings pass over the pearl in alternation while their far arcs disappear behind it. Depth 0 restores the open view. Gimbal remains selectable. Its three bearings turn continuously, replacing the narrow precession study. All mounts hand off to the [same task display](../../apps/gyro/native/evidence/Progress-open-mobile.mp4). Keep the full-size progress rim, contract only the inner pair and leave music off.

Verified on macOS Apple silicon, Qt 6.9.3 Release with Metal. `cmake --build build`, `ctest --test-dir build -V` and Node 22.19.0 `npm run verify` passed with 205 monorepo tests and zero skips. Native tests sample signed joint travel across Orbit and all three mounts, check actual pixels on either side of a crossing and verify work and release in both modes. The independent indicator renders at 32, 48 and 64 px. No new push or target-device qualification.

**Personality and progress · December 11, complete locally on `codex/gyro-native` after `3f718ea`.** [Native controls and reproduction](../../apps/gyro/native/README.md#progress) · [Greeting and conversation](../../apps/gyro/native/evidence/Living-mobile.mp4) · [Five temperaments](../../apps/gyro/native/evidence/Personalities-mobile.mp4) · [Progress](../../apps/gyro/native/evidence/Progress-open-mobile.mp4) · [Icon sizes](../../apps/gyro/native/evidence/Progress-mobile.mp4). No further push or release.

Daniel asked for a living machine and suggested using tighter, faster orbits for work. He preferred leaving the progress rim at its full diameter. Keep that quieter layout, opposing inner motion, a fixed camera and the separate two-second work period. Studio → Progress can adjust inner contraction and period independently. The `progress` event accepts `"busy"`, fractions through 1 or `null`. Sleep and error cancel. The studio can sound a single completion note. [GyroIndicator.qml](../../apps/gyro/native/GyroIndicator.qml) has an independent silent clock and requires the native catalog and shader. The shared Garden Dark Mood supplies the editable settings including the mechanism. [Gestures.qml](../../apps/gyro/native/Gestures.qml) steers each signature and phrase response. [Performance.qml](../../apps/gyro/native/Performance.qml) supplies scripted film cues.

Verified on macOS Apple silicon with Qt 6.9.3 Release and Metal via `cmake --build build`, `ctest --test-dir build -V` and monorepo `npm run verify` (205 passing). Checked distinct greetings, tap direction, phrase breaks, interruptions, work period, clearance, fixed rim and camera, cancellation, reduced motion and Mood validation. The isolated task indicator rendered at 32, 48 and 64 pixels. The gimbal checks covered 1,920 frames and isolated rotor spin. Eight phone review files decoded at 60 fps with 48 kHz stereo. The comparison is 1080×540. The others are 720×720. The captures simulate tasks and speech levels. Product wiring, microphone, inference, personal history, cross-device continuity, hardware speakers and live performance on other devices remain open.

**Rotation · December 11, local on `codex/gyro-native` after `f3bb4e9`.** [Controls and capture commands](../../apps/gyro/native/README.md#rotation) · [Four speeds](../../apps/gyro/native/evidence/Rotation-grid-mobile.mp4) · [Continuous change](../../apps/gyro/native/evidence/Rotation-film-mobile.mp4) · [High-speed film](../../apps/gyro/native/evidence/Rotation-fast-mobile.mp4). The Mood multiplier spans 0.25×–2.5× with a 1× default. Angular motion and history advance together. The 32× film uses a separate capture rate override and a weighted exposure from 240 simulated frames per second. The music, lighting and pulse clocks are independent. The later progress pass gives work its own period.

Qt 6.9.3 Release on macOS Metal passed CTest for periods, counter-rotation, trail width, clock independence, a change from maximum to minimum mid-turn, valid and invalid events and Mood JSON. Monorepo `npm run verify` passed 205 tests. The three phone clips decoded at 720×720, 60 fps with 48 kHz stereo AAC. No live performance or other device claim. Changes are local.

**Studio · December 11, local on `codex/gyro-native`.** [Film](../../apps/gyro/native/evidence/Gyro-mobile.mp4) · [Settings](../../apps/gyro/native/evidence/Settings-mobile.mp4) · [Understory](../../apps/gyro/native/evidence/listening/Understory.m4a) · [Commands](../../apps/gyro/native/README.md). The earlier GitHub verification only covers the previous work. No push or transfer of the studio pass yet.

Keep translucent sweeps at 1.15 with a 3.6 second history, selectable environments and the clear and mirrored variants. Daniel rejected leaves attached to the hoops. The prior Canopy score lacked depth and rhythm for him. Verdant now uses Understory, a three-revolution rhythmic score. The film uses this one score throughout. The separate collection capture switches voice with the first five editions. Next review is on a phone and hardware speakers, especially the softer lower register and timing.

macOS Apple silicon, Qt 6.9.3 Release, Metal confirmed. Native CTest passed with 28 state/style combinations, 14 distinct editions, seven new stereo voices, atmosphere and Mood checks. Mean Idle seam error was 0.000494 on a 0–255 channel scale. Monorepo `npm run verify` passed all 205 tests. Decoded phone film measured −20.9 LUFS with −6 dB true peak. The 96-second and 36-second masters are generated locally. Use distinct output names on case-insensitive volumes. The initial film export collided with an untracked earlier gyro.mp4 draft. Tracked previews are unchanged. No microphone, account, live model, cross-device transport, speaker or other GPU qualification.

[Native build and event format](../../apps/gyro/native/README.md) · [Ambient loop](../../apps/gyro/native/evidence/orb.mp4) · [Scripted conversation](../../apps/gyro/native/evidence/conversation.mp4) · [Controls](../../apps/gyro/native/evidence/desktop.png).

The supplied atom reference replaces the old no-core and head-on rules. Daniel liked the smaller glowing center and revised fixed-axis motion. Keep the rings prominent, iridescence at 0.30, plasma at 0.08, Idle counter-rotation and a 32-second ambient loop. Keep the outer frame open while the inner pair alternates across the center. The high-detail nucleus remains adjustable. Use the [project overview](../projects/gyro/README.md) for direction.

## Square Plasma pass · December 11

The [native preset](../../apps/gyro/native/CruxGarden.json) follows the landing page’s field, glass tint, mint accent and typography. Use the square display with faint peripheral leaves. Clouds, rays and the ground shadow were removed. No website changes or deployment. Rebuild with `woff2_decompress` available for the two bundled Garden UI fonts. Native Metal tests cover the editable glass values and Mood persistence. This pass supersedes the older portrait captures.

## Fixed framing · December 11

Daniel asked to remove automatic zoom. Native Gyro keeps the same resting scale and fixed ring radii across conversation states. Explicit progress events contract the inner pair. The editable Overall size uses the shared Idle size for all native modes. Breathing and voice still affect the nucleus. The native regression test exercises seven state changes, input peaks and manual zoom.

## State reel · December 11

Use `--states-movie` for the [32-second square sequence](../../apps/gyro/native/evidence/states.mp4). The reel adds glass overtones and short reflections to the native cues. Existing live sound defaults are unchanged. Idle, Listening, Thinking, Uncertain, Error, Speaking, Delighted and Idle trigger at 0, 3, 7, 11, 15, 19, 24 and 28 seconds. Metal CTest and all 205 monorepo tests passed. Decoded audio peaks at −6.6 dBFS. All eight onsets measured at least 5 dB above the following pad. No live speech or physical speaker qualification.

## Ring clearance · December 11

The equal-radius tracks offset along the camera axis in `3208fc8` intersected during rotation. The corrected shader shares a center and uses nested radii with at least 0.103 between neighboring centerlines. The widest 3D tube is 0.096 across. The test checks clearance for every Idle frame and every style/state pair. Rings still occlude each other in projection. Compact avatars draw simplified strokes. The small orb stays centered, with a faint rotating plasma texture and separate drifting light. Refreshed all four captures and reran Metal CTest and monorepo verification.

## Verification and next review

- Apple M3 Pro, macOS, Qt 6.9.3 Release, Node 22.19.0. Monorepo `npm run verify` passed with 205 tests and zero skips. Run CTest separately in the native build. Metal confirmed, 28 distinct state/style renders, equal opposite Idle phases over 1,920 steps, pause, reduced motion, host events, audio samples and Mood round-trip passed. The mean absolute channel difference between native frames at 0 and 32 seconds was below 0.001 on a 0–255 scale.
- The initial H.264 captures used 960 × 1200. The square pass uses 1080 × 1080 at 60 fps. The 24-second conversation uses captions, simulated levels and synthesized sound. Capture timing does not measure real-time performance.
- Next review is on a physical display and at small UI sizes. Other hardware, power, live AI, microphone, speaker listening and production packaging are unverified. Existing Home and planning edits remain outside this checkpoint.

## November 28 web history

Updated: November 28, 2026
Status: ready-for-transfer (published prototype; production AI integration is not included)
Owner: MacBook / Codex; receiver unassigned; sender stops implementation after the verified push
Branch: `codex/gyro-poc`
Base: `dcca939ec8023dc18b14f5fe56ef1d1999aacb54`
Code availability: implementation `9b7da63` plus documentation is included on `codex/gyro-poc`; GitHub branch push authorized November 28. standalone static demo published publicly at https://crux-garden-gyro.thesantiagodog.chatgpt.site. No main merge or native release.

## Web summary

Public review: [Gyro](https://crux-garden-gyro.thesantiagodog.chatgpt.site). Local development: `npm run gyro`, open http://127.0.0.1:4190. Gyro is three simple rings with seven editable states, four visual styles, per-ring shading and optional UI/state audio with four ambient pad choices. All states use the same head-on concentric starting pose, with smooth arrival before their animation restarts. Per-state angles were reverted; no tilted resting pose remains. Full setup/controls: [app README](../../apps/gyro/README.md). Scope: [project](../projects/gyro/README.md).

## November web direction only

- Keep only **three simple circular rings**. The user removed the earlier central core, cage/lattice, engravings, bearings, halo geometry and particle field. Do not restore those from earlier notes.
- **Latest framing correction:** every state uses the same head-on concentric circles and centered orthographic camera. Per-state starting-angle controls/tokens were reverted at the user’s request; the proposed tilted resting pose was also rejected. State changes smoothly return to the common pose before rotation/effects restart from zero. Rapid changes retarget the currently displayed pose. Pause freezes the return; reduced motion/zero Motion scale use the static pose immediately. Return duration uses shared Slow motion duration and Motion scale tokens. Reset view restores camera/zoom and phase. Manual orbit can leave the default view.
- **Glow** LED rings are the default; **Metal**, **Flat** and **Cartoon** provide genuinely different lighting/thickness/outline treatments. Flat is an orthographic, unlit 2D-looking WebGL render and disables camera orbit. All styles use WebGL 2, not WebGPU.
- State presets: blue Idle, green Listening, purple Thinking, gold Speaking, color-cycling Delighted, amber Uncertain and red Error/danger. Each state independently edits color, overall movement speed, three ring-speed multipliers, ring size, glow strength/spread, electrical flow, pulse, color cycling and RGB split. Three rings use deeper/base/lighter shades, adjustable globally. States interpolate smoothly; labels/poses supplement color.
- **Glow controls:** per-state Glow spread maps tight→diffuse through bloom radius/strength. Optional Electrical flow moves a smooth brightness envelope around each ring without changing its uniform color. Both respect pause/reduced motion and persist in Mood JSON.
- **Latest iridescence correction:** each whole ring has one solid color and fades between colors, with the three cycles phase-offset. There is no spatial rainbow/Plasma/physical thin-film shader on a ring. `persona<State>Iridescence` is the existing prototype token for the UI's Color cycling control; it now blends toward a uniform per-ring color. Color cycling advances independently of rotation speed. Pause/reduced motion freeze it.
- **Audio placement/default correction:** State is first and Soundscape second (both expanded) in the scrolling control panel in all presentation contexts. The main view sits beside seven collapsible control sections on desktop; narrow screens stack the panel below. Sound is enabled by default; the first click, tap or keypress starts playback under browser autoplay rules. Mute works before or after activation and remains effective through later interactions; Enable sound explicitly restarts it. Button ticks, transition cues and ambient pads have independent toggles. Each state has its own chord/timbre and named pad; **Warm, Airy, Analog, Deep** change texture/register without losing state harmony. Pad banks crossfade and retire their old voices. Mute closes the AudioContext; hidden tabs fade out. Visual pause does not mute sound. All sound is original procedural Web Audio, with no files, microphone, inference or external service.
- The user explicitly removed the top three-line intro ("A living instrument", "Intelligence, with a little soul.", "A study in presence, curiosity and quiet wonder.") and the invented concentric-circle Crux Garden brand icon. The state buttons and their heading stay. Keep branding text-only until actual brand assets are supplied or selected.

## Implementation and ownership

`apps/gyro/` owns the isolated Vite/React prototype. `src/scene.ts` owns rendering/cleanup; `src/states.ts` owns copy/choreography; `src/optics.ts` owns optional canvas-only RGB split/grain; `src/glow.ts` owns smooth electrical brightness flow; `src/sound.ts` owns pads/cues/UI sounds; `src/main.tsx` owns controls; `src/mood.ts` applies shared tokens. The rejected spatial iridescence shader and its copied license file were removed.

Shared `packages/garden-ui/src/lib/moods/persona-tokens.ts` defines semantic state defaults; `garden-dark.ts` registers those plus visual style, ring-shade factors, outline color and optional lens/grain tokens. Visual settings, including all state presets/style/shades, survive Mood JSON export/import. It is not a full production Mood archive with fonts. Audio choices are memory-only. No browser storage, native shell, account, API inference, real Garden data or new content owner.

The root package/lockfile/tsconfig register `apps/gyro`, `npm run gyro`, `build:gyro` and typecheck/build inclusion in `verify`. Project, agent and handoff indexes are updated. Development-only contexts are `?variant=observatory`, `?variant=conversation`, `?variant=companion`; they are independent of visual style. The floating context switcher is development-only.

Existing Home presentation changes were present before this task: additions in roadmap/current-state index, `docs/projects/home/design/README.md`, briefings and hardware image/provenance. They were preserved across the branch switch and must not be swept into a Gyro-only commit. Existing Migrate source and stopped tasks were not resumed.

## Verification

macOS Apple Silicon, Node 22.19.0, local working tree. Verification is automated browser/PCM evidence, not actual-device listening or production qualification.

- Full `npm run verify`: typecheck, reusable-package boundary guard, Migrate/Gyro builds and **205 engine checks, zero skips**. Final log: `/tmp/gyro-verify-section-labels.log`. Initial sandbox execution needed ordinary approved access to the Swift module cache/local test servers. No product source fix was needed for that environment issue.
- Chromium style/state acceptance: all **28** combinations render; seven states and four styles produce distinct images; red Error default verified. Editing seven appearance properties remains state-local. Reset is state-local. Style/state export/import reproduces exact canvas pixels. All styles fit a 390px viewport, zero page/shader errors. `/tmp/gyro-styles.json`.
- Per-ring shade acceptance: varied versus uniform shades change pixels independently in all four styles; all three factors survive export/import with exact rendered pixel match. `/tmp/gyro-shades.json`.
- Earlier audio synthesis acceptance (opt-in startup superseded below): no AudioContext before opt-in; seven state banks have distinct actual oscillator frequencies/timbres. Old banks retire after crossfades, leaving eight pad oscillators. Button and transition signals are independently audible in PCM; disabled layers are silent; mute closes the context. Sampled pad peak ~0.026, UI tick ~0.013, transition ~0.022, no clipping/errors. `/tmp/gyro-audio.json`.
- Four pad choices produce distinct oscillator textures, crossfade/clean up correctly and preserve independent UI/transition controls. `/tmp/gyro-pads.json`.
- Final whole-ring color/header acceptance: `/tmp/gyro-solid.json` passes: intro/icon absent, seven buttons retained, whole-ring color fading independent of rotation, exact pause/static behavior, zero page/shader errors.
- Earlier zero-angle head-on start/reset acceptance (before per-state poses): `/tmp/gyro-head-on.json`; static/moving Flat-style geometry has mean left/right differences below 0.04/255 and zero top/bottom difference; reset matches geometry pixels exactly. Exclude the correctly changing DOM state labels when comparing the canvas bounding box. `/tmp/gyro-symmetry.json`.
- Glow diffusion/flow acceptance: `/tmp/gyro-glow.json` records per-state diffusion, moving brightness with rotation/pulse stopped, exact pause and saved-setting pixel equivalence.
- Shared head-on return acceptance: `/tmp/gyro-restored-head-on.json` verifies all seven states have identical head-on starting orientations, removed per-state controls, intermediate return frames before new animation, pause, rapid retargeting and Reset view. Full gate passes 205 checks with zero skips. Earlier custom-pose evidence is superseded by this requested reversion.
- Earlier interaction checks covered scripted progression, pause/resume without restarting, direct-state interruption, orbit/reset, OS reduced motion, all three presentation contexts and no horizontal overflow. One run was invalidated by formatter-triggered Vite hot reload, then rerun after writes stopped.
- Desktop Glow/Flat/Cartoon and mobile layouts were visually inspected. The in-app browser host was unavailable; tests used isolated headless Chromium, not the user's browser profile. Generated screenshots/logs remain temporary evidence.
- Existing Migrate font-path warnings and Gyro's non-failing Vite chunk-size advisory remain. No WebKit/Firefox/actual phone, Linux, GPU frame-rate benchmark, production-browser packaging or native package acceptance is claimed. Source-to-style changes are verified; subjective sound quality remains for user listening.

## Next bounded step

Review the running prototype's state legibility at distance, visual styles and sound on real speakers/headphones. Continue from the simple-ring and whole-ring-fade direction. Any model/voice/Assistant integration is separate scoped work. The demo is publicly shareable; Daniel authorized the completed branch push to GitHub. Use the final verified remote SHA in the transfer receipt; receiver remains unassigned. Preserve unrelated Home work when staging; do not resume unrelated roadmap tasks.

## Public demo publication — November 28

Daniel authorized publishing and explicitly chose anyone-with-the-link access. Sites version 1 succeeded; public URL above. No Zulip message was sent: a copyable announcement was drafted in chat.

- Site ID: `appgprj_6b0a844ab4908191bf9c1eb49532233a`; tracked manifest: `apps/gyro/.openai/hosting.json`. Reuse this Site for updates.
- Saved version: `appgprj_6b0a844ab4908191bf9c1eb49532233a~appgver_a4179306bb3881919d9e5414dc2c51d4`; deployment: `appgdep_6b0a848e76388191898cedd8d985f8c4`.
- Canonical source: monorepo `8a2d14f`; isolated static publishing commit: `f5adcd101d26e8de7c9e9935e9d592eaaac4cb5c`. Only built Gyro HTML/assets, manifest and provenance README were uploaded. No monorepo history, private data or unrelated Home files.
- Build: `npm run build:gyro` passes; source full gate remains 205 passing checks. Published anonymous Chromium smoke evidence: `/tmp/gyro-live.json` (HTTP, WebGL, seven states, styles, sound toggle).
- For updates, build `apps/gyro/dist`, obtain a fresh Sites source credential, open the existing Site through the Sites source workflow and replace its static `dist` with the new build. Preserve Site identity/public audience, push/package/save/deploy through that workflow. Local publishing checkout `.agent-local/gyro-site` is ignored scratch, not canonical source. Never run the Sites Git helper against the whole monorepo.

## Published audio update — November 28

Sites version 2 succeeded at the same public URL. Canonical source `2c574d7`; static publishing commit `4e2d244da0f14b429e1f4d5ab9f23b3c88a5dcfa`. Saved version `appgprj_6b0a844ab4908191bf9c1eb49532233a~appgver_b574881f8bfc81919c2990c299933f5f`; deployment `appgdep_6b0a8637a0c88191958d979806c62b80`.

Local Chromium checks `/tmp/gyro-audio-default.json` verify top placement on desktop/390px mobile, enabled-by-default UI, first-interaction activation with actual nonzero PCM, mute before/after startup, mute persistence through state changes, explicit re-enable, keyboard and touch activation, and no horizontal overflow. Live counterpart: `/tmp/gyro-audio-default-live.json`. Full verification gate: 205 pass, zero skips. No inference, microphone or audio recording added.

## Published sidebar and independent ring motion — November 28

Sites version 3 succeeded at the same public URL. Canonical source `8182123`; static publishing commit `f0db44ef6def2156b1b6418ba4befdcecdd213bf`. Saved version `appgprj_6b0a844ab4908191bf9c1eb49532233a~appgver_687bb005221c8191a894e65a359cea12`; deployment `appgdep_6b0a87a30a488191a01c653f4caf4e75`.

- Every state moves all three rings using distinct defaults. `persona<State>InnerSpeed`, `MiddleSpeed`, `OuterSpeed` are editable 0–2× multipliers of that state’s Movement speed. Rotation phase accumulates separately per ring; transitions/reset still restore the common head-on pose. Pause/reduced motion remain respected. Settings reset/export/import include all three rates.
- The large main view stays visible beside a separately scrolling panel. Seven independent details sections cover sound, states, playback, styles, state settings, global ring/effects and Mood. Soundscape and state buttons start expanded; others collapsed. Mobile stacks the controls below the main view.
- `/tmp/gyro-ring-speeds.json`: actual rendered angular deltas are positive and different for all three rings in every state; shared arrival pose; stopping one ring while others preserve a measured 3:1 ratio; pause; state-local editing; exact saved Mood pixel equivalence. Initial isolation test forgot to reset a previously accumulated phase after reduced motion; corrected the test setup, not product code.
- `/tmp/gyro-panel.json` and live `/tmp/gyro-panel-live.json`: desktop main/sidebar placement in all three contexts, seven collapsible sections, sound mute, state/style/rate controls, independent panel scroll and 390px layout without overflow. Screenshots visually inspected. Full gate passes 205 checks, zero skips.

## Published section-label refinement — November 28

Version 4 succeeded: State is above Soundscape; all seven headings are now **State, Soundscape, Playback, Style, Settings, Effects, Mood**. Source `9b7da63`; static publishing commit `29060191af578c42c30d44995c84af524a7a71ea`. Saved version `appgprj_6b0a844ab4908191bf9c1eb49532233a~appgver_8cc4e05b6b308191922634029de10856`; deployment `appgdep_6b0a88695abc8191b84010605a5859dc`.

Full gate: 205 pass, zero skips. Local `/tmp/gyro-labels.json` and live `/tmp/gyro-labels-live.json` check the exact heading order, State above Soundscape, state selection, editable ring speed and collapsible sections. The previous publishing credential expired and was renewed for the same Site; identity and public audience remain unchanged.
