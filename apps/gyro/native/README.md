# Gyro on Qt Quick

[Idle loop](evidence/orb.mp4) · [Seven states with sound](evidence/states.mp4) · [Conversation with sound](evidence/conversation.mp4) · [Resting pose](evidence/orb.png) · [Controls and avatars](evidence/desktop.png)

This standalone C++17 prototype uses Qt Quick's GPU backend (Metal on the tested Mac). The [web study](../README.md) still runs independently. Node and esbuild extract the existing state names, Mood defaults, chords and pad definitions at build time. There is no browser, account, network service, inference engine or microphone in the running program.

## Run

Use the repository's Node version and installed workspace dependencies. Add CMake, Ninja, `woff2_decompress` (from woff2) and Qt 6.7+ with Quick, Quick Controls, Shader Tools and Multimedia to the build environment. Set CMAKE_PREFIX_PATH to the Qt kit. From this directory run

```sh
cmake -S . -B build -G Ninja -DCMAKE_BUILD_TYPE=Release
cmake --build build
ctest --test-dir build -V
./build/gyro
```

Play demo runs a synthetic exchange. Sound starts muted. Select Sound off to enable the chord pad and transition cues. P or double-click hides the panel, Escape restores it, R resets the view, Space pauses movement and F toggles full screen. Drag to orbit and scroll to zoom. Movement → Overall size controls framing across all native states using the Mood’s `personaIdleSize`. Other state size values are preserved for the web study. Breathing and speech animate the nucleus while the camera scale and ring radii remain fixed. Use `./build/gyro --display` for the uncluttered square view. The interactive Mac build reads Reduce Motion at startup. Setting Motion scale to zero also holds a static pose.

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

## Crux Garden palette

[CruxGarden.json](CruxGarden.json) is the native default and an importable Mood preset. The field colors, panel tint and mint accent come from the Crux Garden landing page. The native shader samples an iridescent spectrum along the curved edges of the rings. Faint leaves sit at the corners of the square view. The display and the captures share this treatment. Typography uses the Garden UI copies of Outfit and Cormorant Garamond with their OFL notices.

| Use | Color |
| --- | --- |
| Midnight background | `#050b12` |
| Canopy | `#0f5e46` |
| Leaf | `#3fbf8f` |
| Smoked glass | `#061016` |
| Mint accent and Idle | `#9ff3e4` |
| Type and reflected light | `#eef4f6` |

Open Mood to edit these six swatches, rim strength and width, glass opacity and edge highlights. Light edits the active state color. Save exports the complete Mood, including the edits. Restore returns to the Crux Garden preset.

## Rendering

[Presence](Presence.qml) shares one time base and state across [Orb](Orb.qml) instances. Damped springs preserve velocity through retargeting. At default Idle settings the paired orbits make equal and opposite revolutions at a fixed inclination in 32 seconds. The outer hoop turns on a separate fixed oblique axis to avoid eclipsing the center at rest. The rings share a center. Adjacent radii differ by at least 0.103 scene units and the widest 3D tube has diameter 0.096. That leaves at least 0.007 units of clearance at every orientation. The rings still pass in front of each other on screen. The shader traces the three tubes and shades their inlays, rails and moving reflections. Compact avatars use projected strokes with a smaller outer tilt to keep the center clear.

Material exposes two shared Mood values. `personaPearlescence` controls the inlay, separate from each state's whole-ring cycling. `personaPlasma` blends a soft glowing orb at zero into a luminous, deforming surface at one in Glow and Metal. At default Idle the faint plasma pattern turns once about the vertical axis every 32 seconds. The center stays fixed while the key light and brightness vary separately. Mood JSON saves these controls alongside the state values. Neither a font archive nor a user profile is required.

## Reproduce the evidence

The native test uses a real Qt window and requires a working graphics session. It checks 3D ring clearance, motion, the loop boundary, rendering across 28 combinations, both material controls, event parsing and release, Mood persistence and offline audio. Run the separate monorepo gate with `npm run verify` at the repository root.

From this directory use `./build/gyro --stills`, `--desktop`, `--movie`, `--states-movie` or `--demo-movie` to replace the corresponding file in evidence. All movie commands require ffmpeg with libx264, optionally selected via FFMPEG. Captures advance the native view in 1/60 second steps without recording the desktop. The conversation uses a scripted level envelope and synthesized accompaniment. The separate 32-second state reel cycles through all seven states and returns to Idle. Its mix adds glassy overtones and short reflections to the native state cues, with a quieter underlying pad. Both clips use synthetic levels without microphone input or voice playback. The 60 fps encode does not measure live throughput. Other hardware, packaging, actual speakers, microphone and live AI integration remain unqualified.
