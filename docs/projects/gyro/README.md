# Gyro

## Viewer comparison · December 12, 2026

[Orbit left, vertical Gimbal right](../../../apps/gyro/native/evidence/Orbit-and-Gimbal.mp4) · [Orbit at 2×](../../../apps/gyro/native/evidence/Orbit-2x.mp4) · [Vertical pivot at 2×](../../../apps/gyro/native/evidence/Gimbal-vertical-2x.mp4) · [Compare mounts](../../../apps/gyro/native/evidence/Gimbal-axes.mp4)

Daniel is weighing the expressive counter-rotation against the linked mechanism. He leans toward the earlier Orbit. Keep both available pending the choice. Horizontal pivot remains the default. The [Axis control](../../../apps/gyro/native/README.md#axis) adds vertical pivot and stabilized vertical rotor views. The longer previews repeat a native 32-second render for 64 seconds at 60 fps.

Daniel rejected the backing music. Studio playback and new captures now omit it. Transition, tap and completion effects are opt-in. The separate historical sound studies remain available.

## Gimbal motion · December 11, 2026

[One cycle](../../../apps/gyro/native/evidence/Gimbal-mobile.mp4) · [Conversation](../../../apps/gyro/native/evidence/Gimbal-living-mobile.mp4) · [Progress](../../../apps/gyro/native/evidence/Gimbal-progress-mobile.mp4)

Daniel asked that the rings stand up to scrutiny as a gyroscope while keeping a graceful silhouette. The [native preset](../../../apps/gyro/native/README.md#mechanism) now defaults to Gimbal. Two nested pivots carry a spinning wheel. The bearing angles follow a prescribed precession path. Radii and joint relationships stay fixed. Orbit remains selectable for the original opposing sweeps and the compact task graphic. The native studio is a motion study. Torque simulation and physical construction are outside this implementation.

## Personality and task progress · December 11, 2026

[Living machine](../../../apps/gyro/native/evidence/Living-mobile.mp4) · [Five temperaments](../../../apps/gyro/native/evidence/Personalities-mobile.mp4) · [Progress](../../../apps/gyro/native/evidence/Progress-open-mobile.mp4) · [Compare rim spacing](../../../apps/gyro/native/evidence/Progress-compare.mp4)

Each temperament has its own greeting and listening posture. Gyro turns toward a tap, acknowledges pauses and can interrupt a gesture without restarting the orbit. The host can cue a deliberate response or supply levels. The demonstrations use scripted inputs. Learned personal history, live inference and microphone input remain open.

Daniel preferred the quieter, full-diameter progress ring. For the standalone indicator, keep the outer rim separate while the inner hoops gather and accelerate. A passing highlight indicates work of unknown duration. A clockwise arc shows measured progress. [GyroIndicator](../../../apps/gyro/native/GyroIndicator.qml) exposes this behavior to independent Qt Quick tasks without persona audio. The [studio](../../../apps/gyro/native/README.md#progress) previews both modes. Actual product jobs and target hardware remain future integration work.

## Rotation · December 11, 2026

The [native Rotation controls](../../../apps/gyro/native/README.md#rotation) adjust all orbits together. Keep Glide at 1× as the default. [Compare the four presets](../../../apps/gyro/native/evidence/Rotation-grid-mobile.mp4) or [watch the 32× experiment](../../../apps/gyro/native/evidence/Rotation-fast-mobile.mp4). The faster rates are a film study. Daniel has not selected a faster default or a new state mapping.

## Native studio · December 11, 2026

[Film](../../../apps/gyro/native/evidence/Gyro-mobile.mp4) · [Setting studies](../../../apps/gyro/native/evidence/Settings-mobile.mp4) · [Controls](../../../apps/gyro/native/evidence/studio.png) · [Understory](../../../apps/gyro/native/evidence/listening/Understory.m4a)

Preserve the layered translucent sweeps, fixed framing, slow counter-rotation and small center. Daniel liked the sweeps and requested clear glass, reflections and independent background details. Keep foliage off the rings. The native [studio](../../../apps/gyro/native/README.md) combines 14 editions, 11 nuclei, nine settings, four optional moving layers, five temperaments and eight voices. The first electrical soundscape felt flat to Daniel. Understory adds movement in 6/8, a bass pickup, contrasting stereo distances and a break before the return. The December 12 decision retires that backing music from playback.

The native experiment includes local image palette sampling, preset matching, shareable Mood JSON, plucked notes and host-supplied phase, light and atmosphere. Future exploration includes sustained personal evolution, opt-in live context, cross-device continuity, model-driven design and community sharing. No service, live capture or publication is part of the study.

## Native direction · December 11, 2026

The [native study](../../../apps/gyro/native/README.md) supersedes the November design constraints. Daniel supplied a flat atom reference and selected a luminous, smaller pearl framed by three iridescent orbits. Start from a mirrored cross. In Orbit, keep the inner pair counter-rotating about a fixed axis, with the outer ring inclined to keep the nucleus visible. Preserve the 32-second ambient rhythm, soft light and gentle transitions. The [display](../../../apps/gyro/native/evidence/orb.mp4) and [compact avatars](../../../apps/gyro/native/evidence/desktop.png) share a driver. Live voice, model integration and target hardware qualification remain open.

The [Crux Garden palette](../../../apps/gyro/native/CruxGarden.json) brings the site’s dark glass, iridescent edges, mint accent and typography into the square display. Keep the background deep and quiet with just a suggestion of leaves at the edges.

## November web reference

**Gyro** is an interactive gyroscope AI persona proof of concept for Crux Garden, authorized November 28, 2026. The web prototype uses **three simple rings**, with recognizable states and selectable styles. The user explicitly removed the earlier complicated core, lattice, engravings and particles; do not restore those from stale notes. They liked the simple LED rings and requested state-specific color/motion/size/effects, other visual styles, sound and per-ring shade variation.

### Web study

Can a non-humanoid persona communicate its state clearly from a distance while feeling playful? The seven presets are blue Idle, green Listening, purple Thinking, gold Speaking, whole-ring color-cycling Delighted, amber Uncertain and red Error/danger. Each has independent editable color, overall speed, three per-ring speed multipliers, size, glow strength/spread, electrical flow, pulse, color cycling and RGB split. Three rings use deeper/base/lighter shades of the same state color. All states share one head-on concentric starting pose. State changes ease back to it before the animation starts from zero; rapid selections retarget the currently displayed pose. Per-state angles were reverted at the user’s request.

Glow, Metal, Flat and Cartoon styles retain the same state vocabulary. The simple geometry remains consistent; style changes lighting, ring thickness, outline and shading. Flat is a 2D-looking orthographic WebGL rendering. WebGL 2 is the current GPU renderer; no WebGPU claim.

Optional local synthesized sound provides a separate ambient chord/timbre for each state, crossfading pads, distinct transition cues and soft button sounds. A large main view has a scrolling side panel with seven collapsible sections (stacked below on mobile). State is first, followed by Soundscape; all section headings are single words; sound is enabled by default and starts on the first click, tap or keypress. Mute remains effective until explicitly enabled again; the three layers can be switched separately. No microphone, model, account or external media service is connected. The latest color treatment is a solid color per ring fading smoothly over time; the spatial rainbow material was rejected. The introductory hero copy and invented brand icon were removed; state buttons stay.

[apps/gyro](../../../apps/gyro/README.md) runs via `npm run gyro`. Appearance uses shared Garden Mood tokens and visual settings can be exported/imported. State and audio otherwise live in memory. Three development presentation contexts let the same persona stand alone, accompany a conversation or sit beside work.

### Web review

Review state legibility from a distance, the four visual styles and sound levels on actual speakers/headphones. Choose the motion/material direction before connecting real model events. Device/GPU performance, actual mobile browsers, production packaging and real Assistant/voice integration remain future scoped work.

Gyro is the project name; Assistant remains the personal-agent name. There is no new database, native shell or content owner. The user-approved simplification is current direction; the final production persona and integration protocol remain open.

See [handoff](../../handoffs/gyro-poc.md) for code availability and exact checks.
