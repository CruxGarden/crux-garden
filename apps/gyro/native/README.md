# Gyro on Qt Quick

[Download the 1080p square loop](evidence/Gyro-Loop.mp4) · [Automatic loop](evidence/Gyro-Loop.webp) · [Crossing still](evidence/Gyro-Loop.png) · [Resting pace](evidence/Crossing-Glide.mp4) · [In conversation](evidence/Crossing-Living.mp4)

The silent 2× loop is the first crossing take Daniel chose. It runs for 32 seconds, including two complete turns and eight alternating crossings of the pearl. The MP4 carries 1,920 frames at 60 fps. Enable repeat in a video player. The 540 × 540 WebP carries the same motion at 30 fps and requests infinite repeat. The current shader also softens the edge against the pearl and lets its glow catch the glass.

## Crux Garden logo

[Horizontal animation](evidence/Crux-Garden-Horizontal.mp4) · [Square animation](evidence/Crux-Garden-Square.mp4) · [Transparent icon](evidence/Gyro-Icon.png) · [Horizontal still](evidence/Crux-Garden-Horizontal.png) · [Square still](evidence/Crux-Garden-Square.png)

[Slower horizontal animation](evidence/Crux-Garden-Horizontal-Glide.mp4) · [Slower square animation](evidence/Crux-Garden-Square-Glide.mp4)

[Larger name, horizontal](evidence/Crux-Garden-Horizontal-Large-Type.mp4) · [Horizontal still](evidence/Crux-Garden-Horizontal-Large-Type.png) · [Larger name, square](evidence/Crux-Garden-Square-Large-Type.mp4) · [Square still](evidence/Crux-Garden-Square-Large-Type.png)

For the larger Glide variant, use `--large-wordmark` with either layout and set the movie speed to `--speed=1`. The type grows by approximately 10% while the icon keeps its size. The horizontal pair stays centered with the same gap. Both layouts write separate `-Large-Type` files.

The Glide previews use `--speed=1` for one full turn in 32 seconds. The rings align every 16 seconds while the light and pearl retain their original pace. Render into a separate working directory with an `evidence/` folder to keep both speeds.

The selected logo pairs Gyro with Cormorant Garamond. The inner ellipses sit about 46.6° above horizontal at alignment. Twice per turn, the logo eases the visible hoops into equal spans, brings the outer rim face-on and softens the trails. Both bearings keep turning. This optical treatment applies only to logo views. The avatar, Gimbal and task displays retain their own geometry.

Run from this directory with the native build and ffmpeg available. The icon export mirrors the silhouette on both axes with a mint-to-violet gradient. The movies show 32 seconds of motion at 60 fps, reaching the mark every eight seconds at 2×.

```sh
./build/gyro --icon
for layout in --logo --logo-stacked; do
  ./build/gyro "$layout" --stills
  ./build/gyro "$layout" --movie --speed=2
done
```

## Mechanism

Gyro opens in **Orbit**. The inner hoops make continuous turns in opposite directions around two fixed, inclined axes. Their near arcs cross the pearl in alternation. The far arcs disappear behind it. The outer hoop maintains an open silhouette. In Serene Idle at Glide, the first pass arrives four seconds in, then another every eight seconds. **Orbit depth** (`personaOrbitDepth`, 0–1) controls the tilt of the axes. At 1 each hoop passes over the center twice a turn. At 0 the pearl stays clear. Small icons use the open view for readability.

[Orbit and vertical Gimbal at 2×](evidence/Orbit-and-Gimbal.mp4) · [Comparison still](evidence/Orbit-and-Gimbal.png) · [64 seconds of Orbit](evidence/Orbit-2x.mp4) · [64 seconds of Gimbal](evidence/Gimbal-vertical-2x.mp4)

Choose **Gimbal** for a driven mechanism. [Gimbal.js](Gimbal.js) builds the outer support, perpendicular hinge and wheel axle from three independent angles. Each angle advances in one direction through a full turn. Inlays show the wheel spinning relative to its cage. Movement exposes rotor, hinge and outer speeds. This is prescribed motion with implied bearings. It does not simulate torque or inertia.

Select the mechanism with `--orbit` or `--gimbal`, set the Mood token `personaMechanism`, or send `{"mechanism":"Orbit"}` or `{"mechanism":"Gimbal"}` over the event stream.

## Axis

**Axis** in Gimbal mode stores the mount in `personaAxis`. Send `{"axis":"Vertical pivot"}` or `{"axis":"Vertical rotor"}` to change it without resetting the wheel phase.

| Axis             | Orientation                              | Launch option      |
| ---------------- | ---------------------------------------- | ------------------ |
| Horizontal pivot | Horizontal support                       | `--gimbal`         |
| Vertical pivot   | Upright support carrying a tilting wheel | `--vertical`       |
| Vertical rotor   | Upright wheel axle seen from 30° above   | `--vertical-rotor` |

Studio playback and new captures omit background music. Effects start off. Use the studio’s **Effects** button or append `--effects` to a scene capture for state and completion sounds. The latter writes a separate file with an `-effects` suffix. Historical studies may still have audio.

## Progress

[Full-size rim · 18 seconds](evidence/Progress-open-mobile.mp4) · [With icon sizes](evidence/Progress-mobile.mp4) · [From Gimbal](evidence/Gimbal-progress-mobile.mp4) · [Still](evidence/progress.png)

Both mechanisms and the standalone indicator use one task layout. The outside rim keeps its diameter and faces the viewer. Only the inner hoops draw inward and spin faster, keeping the center clear. The camera stays fixed. Gimbal dissolves briefly into the task display while its underlying angles continue to advance. The original mechanism resumes after release.

In **Progress**, use Busy, drag the percentage slider, then Finish or Cancel. The Mood stores inner compactness (`personaCompactness`, 0.4–1) and the work period (`personaWorkPeriod`, 1–8 seconds per turn at normal motion scale). The default work period is two seconds.

The host sends task updates independently of voice states via `--events`. The movie simulates a single job. The studio has no access to actual exports or transfers.

| Event                 | Result                                                                                            |
| --------------------- | ------------------------------------------------------------------------------------------------- |
| `{"progress":"busy"}` | A light travels around the rim while the total is unknown.                                        |
| `{"progress":0.42}`   | The rim fills clockwise from twelve o’clock. Send fractions from 0 to 1.                          |
| `{"progress":1}`      | The full rim holds briefly. The rings reopen with a small discovery gesture and an optional note. |
| `{"progress":null}`   | Release quietly. Error and sleep also cancel.                                                     |

A task never invents a percentage. Reduced motion shows a static arc that changes with incoming values. A pause freezes animation. The compact renderer uses projected strokes and more space between the hoops.

### Embedding in Qt Quick

[GyroIndicator.qml](GyroIndicator.qml) is a silent, independent indicator, also used beside the studio slider. Include the native scene resources and shader, and expose the generated `persona.json` as the `catalog` context property as in [main.cpp](main.cpp). Each instance owns its clock and task state. Bind the host’s reduced motion preference. At icon sizes the background is transparent. Animation stops once the indicator has faded away. A producer can use the same progress values as the event stream.

```qml
GyroIndicator {
    label: qsTr("Export")
    width: 48
    height: 48
    reducedMotion: settings.reduceMotion
    progress: exportJob.progress
}
```

## Personality

[Curious in Prism · 32 seconds](evidence/Living-mobile.mp4) · [Five temperaments · 60 seconds](evidence/Personalities-mobile.mp4) · [Studio controls](evidence/personality.png)

The same greeting gets a slow opening from Serene, a double take from Curious, a bow from Dignified, two rebounds from Playful and a sidelong turn from Mysterious. Compare them in that order at 12-second intervals. The films use scripted events and synthetic levels. No speech is recorded.

Use **Personality** or start with `--temperament=Curious`. Tap to turn toward a point. Wake greets, and a pause after a sustained phrase can draw a listening nod. A longer quiet interval can prompt a glance. Repeated packets in the same state preserve the gesture in flight. Send `{"temperament":"Curious","gesture":"recall"}` or use any of `greet`, `nod`, `ponder`, `recall`, `discover`, `settle`. A gesture can interrupt another without resetting the orbit. Mood controls include Expressiveness (`personaExpression`, 0–1.25) and Spontaneous gestures (`personaAutonomy`, on or off). Zero expressiveness suppresses gestures. Turning off spontaneous gestures retains deliberate cues and state transitions.

## Rotation

[Four speeds together](evidence/Rotation-grid-mobile.mp4) · [Ease through the presets](evidence/Rotation-film-mobile.mp4) · [High-speed study](evidence/Rotation-fast-mobile.mp4) · [Rotation controls](evidence/rotation.png)

Choose a preset or drag **Rotation → Ring speed** between 0.25× and 2.5×. The Mood stores the multiplier in `personaRotationRate`. It follows you across editions and states. The following periods describe Serene Idle in Orbit mode. Gimbal uses the same multiplier with the periods above.

| Preset | Speed | Seconds per turn at Idle |
| ------ | ----: | -----------------------: |
| Drift  |  0.5× |                       64 |
| Glide  |    1× |                       32 |
| Flow   |  1.5× |                     21.3 |
| Surge  |    2× |                       16 |

A critically damped spring changes angular velocity without resetting the pose. The multiplier applies after state and temperament adjustments. Per-state ring ratios stay editable under Movement. Trail history uses seconds at 1×, so the sweep retains its angular width as the speed changes. Pulse and background animation keep their own clocks. Pausing or enabling reduced motion still takes precedence.

Start with `./build/gyro --speed=0.75` or send `{"speed":1.5}` over the local event stream to change speed during an interaction. Values outside the slider range are rejected at launch and on Mood import. Invalid speed events leave the current rate alone. The phase input still addresses the standard 32-second dial. For example, phase 8 seeks to a quarter turn at any speed.

## Studio

Choose an edition with the menu or swatches. Genesis opens on the original Crux Garden palette. [Prism and Stillwater](evidence/glass.jpg) use refracted glass and a mirror finish respectively. The shader samples a procedural room containing the selected environment. Prism also traces the other hoops behind each tube. These studies do not use the camera. Verdant carries luminous strands inside its rings and a seedling in its nucleus. Foliage stays in the background.

- **Setting** combines nine backdrops with independent pollen, rain, contour and ripple layers. [Compare six combinations](evidence/settings.jpg). Background detail scales the whole setting. Daylight follows local time unless the host supplies light. Palette from image extracts a dominant hue from a selected local file. Only the resulting colors enter the Mood.
- **Orbits** adjusts the [translucent sweep](evidence/trails.jpg) from zero to two, with 1.15 as the default. Its 0.5–7 second history records the signed motion of each ring. A ray intersects both sides of each swept sphere and solves for the age of the crossing. The trail follows the current viewing angle and inclination. Compact icons and reduced motion skip the effect. One to three hoops, spacing, thickness and nucleus size remain editable.
- **Signature** controls occasional alignment and a numeric signature. Vary selects a signature that changes visual phase and some musical patterns. Match preset names uses a local keyword lookup. Try “curious glass in deep water”. This is a deterministic preset editor. Save and reopen a Mood to keep a combination.
- **Material** selects the surface and nucleus independently. Use Glow for these finishes. Other rendering styles retain their simpler shading.
- **Sound effects** controls optional transition, tap and completion cues. Tap closer to or farther from the center for three pitches. Changing the voice selects the cue instrument. The earlier compositions remain available only as separate sound studies.

This standalone C++17 prototype uses Qt Quick's GPU backend (Metal on the tested Mac). The [web study](../README.md) still runs independently. Node and esbuild extract the existing state names, Mood defaults, chords and pad definitions at build time. There is no browser, account, network service, inference engine or microphone in the running program.

## Run

Use the repository's Node version and installed workspace dependencies. Add CMake, Ninja, `woff2_decompress` (from woff2) and Qt 6.7+ with Quick, Quick Controls, Shader Tools and Multimedia to the build environment. Set CMAKE_PREFIX_PATH to the Qt kit. From this directory run

```sh
cmake -S . -B build -G Ninja -DCMAKE_BUILD_TYPE=Release
cmake --build build
ctest --test-dir build -V
./build/gyro
```

Play demo runs a synthetic exchange. Sound starts muted. Select Effects off to enable cues. P or double-click hides the panel, Escape restores it, R resets the view, Space pauses movement and F toggles full screen. Drag to orbit and scroll to zoom. Movement → Overall size controls framing across all native states using the Mood’s `personaIdleSize`. Other state size values are preserved for the web study. Breathing and speech animate the nucleus while camera scale and ring radii stay fixed. In Orbit, explicit progress events can draw the inner pair inward. Use `./build/gyro --display` for the uncluttered square view. The interactive Mac build reads Reduce Motion at startup. Setting Motion scale to zero also holds a static pose.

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

[Presence](Presence.qml) shares one time base and state across [Orb](Orb.qml) instances. Damped springs preserve velocity through retargeting. In Orbit at default Idle settings the paired orbits make equal and opposite revolutions at a fixed inclination in 32 seconds. The outer hoop turns at a shallower inclination to frame the two alternating crossings. The rings share a center. The default gap between adjacent radii is 0.103 scene units. The editor clamps each gap to at least the tube diameter plus 0.007 units. That leaves at least 0.007 units of clearance at every orientation. The rings still pass in front of each other on screen. The shader traces the three tubes and shades their inlays, rails and moving reflections. Compact avatars use projected strokes with a smaller outer tilt to keep the center clear.

Material exposes two shared Mood values. `personaPearlescence` controls the inlay, separate from each state's whole-ring cycling. `personaPlasma` blends a soft glowing orb at zero into a luminous, deforming surface at one in Glow and Metal. At default Idle the faint plasma pattern turns once about the vertical axis every 32 seconds. The center stays fixed while the key light and brightness vary separately. Mood JSON saves these controls alongside the state values. Neither a font archive nor a user profile is required.

## Reproduce the evidence

The native test unwraps the signed angles at the shader for Orbit and all three Gimbal mounts. Pixel tests distinguish both hoops from the pearl at each crossing and check the near and far arcs on either side of the first pass. It checks all three mount choices and confirms silence at rest and opt-in effects for all eight voices. It uses a real Qt window and requires a working graphics session. It checks clearance, fixed framing, loop continuity, the 28 state/style combinations, 14 editions, atmosphere controls, Mood and palette handling, gestures, taps, work speed and clearance, task interruptions, static progress, input, silent output and distinct stereo scores. Run the separate monorepo gate with `npm run verify` at the repository root.

Capture from the native directory using ffmpeg with libx264 on PATH or set FFMPEG. Optional sound effects need AAC. The extended studies encode two passes through a 32-second native render. The comparison uses the same render from each mechanism at 2×. Capture Orbit from a scratch directory to preserve the earlier orb.mp4. The two turns at 2× share a single 32-second lighting cycle. The last frame is one time step before the first frame of the following cycle.

```sh
mkdir -p build/orbit-preview/evidence
(cd build/orbit-preview && ../gyro --movie --orbit --speed=2)
"${FFMPEG:-ffmpeg}" -v error -stream_loop 1 -i build/orbit-preview/evidence/orb.mp4 -vf scale=720:720:flags=lanczos -an -c:v libx264 -crf 17 -movflags +faststart -y evidence/Orbit-2x.mp4
# Derive the repeating image from the selected take.
"${FFMPEG:-ffmpeg}" -v error -i evidence/Gyro-Loop.mp4 -vf 'framestep=2,scale=540:540:flags=lanczos' -r 30 -an -c:v libwebp_anim -quality 79 -compression_level 4 -loop 0 -y evidence/Gyro-Loop.webp
./build/gyro --gimbal-movie --vertical
./build/gyro --gimbal-movie --vertical-rotor
./build/gyro --living-movie --vertical
for rate in 2 1; do
  ./build/gyro --movie --vertical --speed="$rate"
  if [ "$rate" = 2 ]; then
    "${FFMPEG:-ffmpeg}" -v error -i build/orbit-preview/evidence/orb.mp4 -i evidence/orb-vertical.mp4 -filter_complex '[0:v]scale=600:600:flags=lanczos[l];[1:v]scale=600:600:flags=lanczos[r];[l][r]hstack[comparison]' -map '[comparison]' -an -c:v libx264 -crf 17 -movflags +faststart -y evidence/Orbit-and-Gimbal.mp4
  fi
  "${FFMPEG:-ffmpeg}" -v error -stream_loop 1 -i evidence/orb-vertical.mp4 -vf scale=720:720:flags=lanczos -an -c:v libx264 -crf 17 -movflags +faststart -y "evidence/Gimbal-vertical-${rate}x.mp4"
done
./build/gyro --movie --vertical-rotor --speed=2
"${FFMPEG:-ffmpeg}" -v error -stream_loop 1 -i evidence/orb-rotor-up.mp4 -vf scale=720:720:flags=lanczos -an -c:v libx264 -crf 16 -movflags +faststart -y evidence/Gimbal-rotor-up-2x.mp4
```

The original film and settings phone previews use 720×720 at 30 fps. Their masters use 60 fixed clock steps per second. This is offline capture, not a live performance benchmark.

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

Use these commands to capture 60 fps previews. Add `--avatars` for labels and 32, 48 and 64 pixel examples.

```sh
./build/gyro --studio --temperament=Curious
./build/gyro --gimbal-movie
./build/gyro --living-movie --gimbal
./build/gyro --progress-movie --gimbal
"${FFMPEG:-ffmpeg}" -ss 1 -i evidence/Gimbal.mp4 -frames:v 1 -y evidence/gimbal.png
./build/gyro --living-movie --edition=Prism --temperament=Curious
./build/gyro --personality-movie
./build/gyro --progress-movie
./build/gyro --progress-movie --avatars
for name in Living Personalities Progress-open Gimbal Gimbal-living Gimbal-progress; do
  crf=19
  case "$name" in Progress-open|Gimbal-progress) crf=17 ;; esac
  "${FFMPEG:-ffmpeg}" -i "evidence/$name.mp4" -vf scale=720:720:flags=lanczos -c:v libx264 -crf "$crf" -preset medium -movflags +faststart -c:a copy -y "evidence/$name-mobile.mp4"
done
"${FFMPEG:-ffmpeg}" -i evidence/Progress-avatars.mp4 -vf scale=720:720:flags=lanczos -an -c:v libx264 -crf 17 -movflags +faststart -y evidence/Progress-mobile.mp4
"${FFMPEG:-ffmpeg}" -ss 10.25 -i evidence/Progress-open.mp4 -frames:v 1 -y evidence/progress.png
```

The speed studies use a square 60 fps output. The high-speed film exceeds the ambient Rotation range. It moves through 1×, 4×, 8×, 16× and 32× before returning to 1×. The renderer evaluates 240 native time steps per second and combines three adjacent samples per output frame for motion blur.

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

The 80-second collection movie compares the first five editions through a scripted state sequence. The ambient movie writes evidence/ambient.mp4. The still sets go to build/collection and build/settings. Pass `--trail=0` or `--trail=2` for the outer examples in the comparison. The sound study writes eight level-matched M4As in evidence/listening. All captures replace their named outputs.

[Previous idle loop](evidence/orb.mp4) · [Seven states](evidence/states.mp4) · [Conversation](evidence/conversation.mp4) · [Resting pose](evidence/orb.png) · [Earlier controls](evidence/desktop.png)

These previous captures predate the trails and stereo scores. The original switches `--stills`, `--desktop`, `--movie`, `--states-movie` and `--demo-movie` now render the current design into those paths. The conversation and state clips use synthetic levels without voice playback. Other hardware, physical speakers, packaging, microphone and live AI integration remain unqualified.
