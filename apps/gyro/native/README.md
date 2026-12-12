# Gyro on Qt Quick

[Film · 96 seconds](evidence/Gyro-mobile.mp4) · [Prism settings · 36 seconds](evidence/Settings-mobile.mp4) · [Understory · audio](evidence/listening/Understory.m4a) · [Studio controls](evidence/studio.png)

## Rotation

[Four speeds together](evidence/Rotation-grid-mobile.mp4) · [Ease through the presets](evidence/Rotation-film-mobile.mp4) · [High-speed study](evidence/Rotation-fast-mobile.mp4) · [Rotation controls](evidence/rotation.png)

Choose a preset or drag **Rotation → Ring speed** between 0.25× and 2.5×. The Mood stores the multiplier in `personaRotationRate`. It follows you across editions and states. The default Serene Idle orbit takes 32 seconds.

| Preset | Speed | Seconds per turn at Idle |
| ------ | ----: | -----------------------: |
| Drift  |  0.5× |                       64 |
| Glide  |    1× |                       32 |
| Flow   |  1.5× |                     21.3 |
| Surge  |    2× |                       16 |

A critically damped spring changes angular velocity without resetting the pose. The multiplier applies after state and temperament adjustments. Per-state ring ratios stay editable under Movement. Trail history uses seconds at 1×, so the sweep retains its angular width as the speed changes. Pulse, background animation and music keep their own clocks. Pausing or enabling reduced motion still takes precedence.

Start with `./build/gyro --speed=0.75` or send `{"speed":1.5}` over the local event stream to change speed during an interaction. Values outside the slider range are rejected at launch and on Mood import. Invalid speed events leave the current rate alone. The phase input still addresses the standard 32-second dial. For example, phase 8 seeks to a quarter turn at any speed.

## Studio

Choose an edition with the menu or swatches. Genesis opens on the original Crux Garden palette. [Prism and Stillwater](evidence/glass.jpg) use refracted glass and a mirror finish respectively. The shader samples a procedural room containing the selected environment. Prism also traces the other hoops behind each tube. These studies do not use the camera. Verdant carries luminous strands inside its rings and a seedling in its nucleus. Foliage stays in the background.

- **Setting** combines nine backdrops with independent pollen, rain, contour and ripple layers. [Compare six combinations](evidence/settings.jpg). Background detail scales the whole setting. Daylight follows local time unless the host supplies light. Palette from image extracts a dominant hue from a selected local file. Only the resulting colors enter the Mood.
- **Orbits** adjusts the [translucent sweep](evidence/trails.jpg) from zero to two, with 1.15 as the default. Its 0.5–7 second history records the signed motion of each ring. A ray intersects both sides of each swept sphere and solves for the age of the crossing. The trail follows the current viewing angle and inclination. Compact icons and reduced motion skip the effect. One to three hoops, spacing, thickness and nucleus size remain editable.
- **Character** controls temperament, occasional alignment, sleep and a numeric signature. Vary selects a signature that changes visual phase and some musical patterns. Match preset names uses a local keyword lookup. Try “curious glass in deep water”. This is a deterministic preset editor. Save and reopen a Mood to keep a combination.
- **Material** selects the surface and nucleus independently. Use Glow for these finishes. Other rendering styles retain their simpler shading.
- **Soundscape** starts muted. The sound toggle, ambience and cues are independent. Tap closer to or farther from the center for three pitches. Original keeps the earlier chord instrument. Crystal, Tide, Bronze, Felt, Wood, Canopy and Understory use the same native 48 kHz stereo synthesizer in playback and capture. Understory uses a 48-bar arrangement in 6/8 with interlocking pitched percussion, bass pickups, suspended chords and a quieter middle section. Its electrical accents drive highlights on the orbits. Sixteen bars match a default 32-second Idle revolution. Sound is free-running during live interaction.

This standalone C++17 prototype uses Qt Quick's GPU backend (Metal on the tested Mac). The [web study](../README.md) still runs independently. Node and esbuild extract the existing state names, Mood defaults, chords and pad definitions at build time. There is no browser, account, network service, inference engine or microphone in the running program.

## Run

Use the repository's Node version and installed workspace dependencies. Add CMake, Ninja, `woff2_decompress` (from woff2) and Qt 6.7+ with Quick, Quick Controls, Shader Tools and Multimedia to the build environment. Set CMAKE_PREFIX_PATH to the Qt kit. From this directory run

```sh
cmake -S . -B build -G Ninja -DCMAKE_BUILD_TYPE=Release
cmake --build build
ctest --test-dir build -V
./build/gyro
```

Play demo runs a synthetic exchange. Sound starts muted. Select Sound off to enable the score and transition cues. P or double-click hides the panel, Escape restores it, R resets the view, Space pauses movement and F toggles full screen. Drag to orbit and scroll to zoom. Movement → Overall size controls framing across all native states using the Mood’s `personaIdleSize`. Other state size values are preserved for the web study. Breathing and speech animate the nucleus while the camera scale and ring radii remain fixed. Use `./build/gyro --display` for the uncluttered square view. The interactive Mac build reads Reduce Motion at startup. Setting Motion scale to zero also holds a static pose.

## Drive the avatar

On macOS and other Unix hosts start with `--events` to consume one JSON object per line from standard input. Events can interrupt the demo. The host retains ownership of voice capture, transcription and inference.

```sh
{
  echo '{"state":"listening","text":"What grows in morning light?"}'
  sleep 3
  echo '{"state":"thinking"}'
  sleep 2
  echo '{"state":"speaking","text":"Basil would thrive here.","level":0.8}'
  sleep 0.2
  echo '{"level":0.54}'
  sleep 3
  echo '{"state":"idle"}'
} | ./build/gyro --events --display
```

States are idle, listening, thinking, speaking, delighted, uncertain and error. Optional level samples in [0, 1] drive a spring that releases after 105 ms without updates. A level sample preserves state and caption. Text is plain and limited to 180 UTF-16 code units. Lines over 8 KiB and invalid state names are ignored. EOF leaves the window open.

Local producers may also send `{"edition":"Prism","atmosphere":"Rain","phase":8,"light":0.6}`, `{"ring":2}` or `{"sleep":true}`. Phase is the position in seconds on a 32-second Idle turn. Hosts can send the same phase to several views. No clock or network synchronization service is included. Light ranges from 0 to 1 with null restoring local time. Ring numbers are zero-based. Sleep releases the sound device and softens the display. Use false to wake.

## Crux Garden palette

[CruxGarden.json](CruxGarden.json) is the native default and an importable Mood preset. The field colors, panel tint and mint accent come from the Crux Garden landing page. The native shader samples an iridescent spectrum along the curved edges of the rings. Faint leaves sit at the corners of the square view. The display and the captures share this treatment. Typography uses the Garden UI copies of Outfit and Cormorant Garamond with their OFL notices.

| Use                      | Color     |
| ------------------------ | --------- |
| Midnight background      | `#050b12` |
| Canopy                   | `#0f5e46` |
| Leaf                     | `#3fbf8f` |
| Smoked glass             | `#061016` |
| Mint accent and Idle     | `#9ff3e4` |
| Type and reflected light | `#eef4f6` |

Open Mood to edit these six swatches, rim strength and width, glass opacity and edge highlights. Light edits the active state color. Save exports the complete Mood, including the edits. Restore returns to the Crux Garden preset.

## Rendering

[Presence](Presence.qml) shares one time base and state across [Orb](Orb.qml) instances. Damped springs preserve velocity through retargeting. At default Idle settings the paired orbits make equal and opposite revolutions at a fixed inclination in 32 seconds. The outer hoop turns on a separate fixed oblique axis to avoid eclipsing the center at rest. The rings share a center. The default gap between adjacent radii is 0.103 scene units. The editor clamps each gap to at least the tube diameter plus 0.007 units. That leaves at least 0.007 units of clearance at every orientation. The rings still pass in front of each other on screen. The shader traces the three tubes and shades their inlays, rails and moving reflections. Compact avatars use projected strokes with a smaller outer tilt to keep the center clear.

Material exposes two shared Mood values. `personaPearlescence` controls the inlay, separate from each state's whole-ring cycling. `personaPlasma` blends a soft glowing orb at zero into a luminous, deforming surface at one in Glow and Metal. At default Idle the faint plasma pattern turns once about the vertical axis every 32 seconds. The center stays fixed while the key light and brightness vary separately. Mood JSON saves these controls alongside the state values. Neither a font archive nor a user profile is required.

## Reproduce the evidence

The native test uses a real Qt window and requires a working graphics session. It checks clearance, fixed framing, loop continuity, the 28 state/style combinations, 14 editions, atmosphere controls, Mood and palette handling, input, silent output and distinct stereo scores. Run the separate monorepo gate with `npm run verify` at the repository root.

Capture from the native directory using ffmpeg with libx264 and AAC on PATH or set FFMPEG. The original film and settings phone previews use 720×720 at 30 fps. Their masters use 60 fixed clock steps per second. This is offline capture, not a live performance benchmark.

```sh
./build/gyro --film
./build/gyro --settings-movie
for name in Gyro Settings; do
  "${FFMPEG:-ffmpeg}" -i "evidence/$name-film.mp4" -vf 'scale=720:720,fps=30' -c:v libx264 -crf 19 -movflags +faststart -c:a copy -y "evidence/$name-mobile.mp4"
done
./build/gyro --studio --edition=Prism
./build/gyro --sound-study
./build/gyro --ambient-movie --edition=Verdant
./build/gyro --collection-movie
./build/gyro --collection-stills
./build/gyro --settings-stills
```

The speed studies use a square 60 fps output. The high-speed film alone exceeds the studio range. It moves through 1×, 4×, 8×, 16× and 32× before returning to 1×. The renderer evaluates 240 native time steps per second and combines three adjacent samples per output frame for motion blur. The score runs at normal speed.

```sh
./build/gyro --studio --speed=1
./build/gyro --speed-grid --edition=Prism
./build/gyro --speed-movie
./build/gyro --fast-movie
for name in grid film fast; do
  crf=19
  if [ "$name" = fast ]; then crf=18; fi
  "${FFMPEG:-ffmpeg}" -i "evidence/Rotation-$name.mp4" -vf scale=720:720:flags=lanczos -c:v libx264 -crf "$crf" -preset medium -movflags +faststart -c:a copy -y "evidence/Rotation-$name-mobile.mp4"
done
```

The film and settings study share Understory. The 80-second collection movie compares the first five editions and their individual scores through a scripted state sequence. The ambient movie writes evidence/ambient.mp4. The still sets go to build/collection and build/settings. Pass `--trail=0` or `--trail=2` for the outer examples in the comparison. The sound study writes eight level-matched M4As in evidence/listening. All captures replace their named outputs.

[Previous idle loop](evidence/orb.mp4) · [Seven states](evidence/states.mp4) · [Conversation](evidence/conversation.mp4) · [Resting pose](evidence/orb.png) · [Earlier controls](evidence/desktop.png)

These previous captures predate the trails and stereo scores. The original switches `--stills`, `--desktop`, `--movie`, `--states-movie` and `--demo-movie` now render the current design into those paths. The conversation and state clips use synthetic levels without voice playback. Other hardware, physical speakers, packaging, microphone and live AI integration remain unqualified.
