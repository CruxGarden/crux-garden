# Understory · a Plasma Garden study

**Understory is the native reference for [Plasma](../../ROADMAP.md#plasma-mood), Crux Garden’s default Mood.** The desktop app uses the same scene. The study keeps a separate identity and opens directly in the forest. The camera sits inside a forest with no skyline or ground plane. A moving Gyro illuminates mist, curved stems and folded translucent flowers. The petals and hoops use the same iridescent color function. The first bloom peaks eight seconds into the loop. Home can enter the scene, start the scripted Gyro encounter and return.

This is a procedural scene with perspective depth layers, approximate normals, a moving point light, haze scattering and local occlusion. It does not support free walking or general scene import. The experiment overlays the [Home sources](../../apps/home-desktop/README.md) in a scratch directory so it can be evaluated separately from the OS and desktop release builds. No stock assets or music are needed. Keep renders and installers out of Git.

## Run on Apple Silicon

Use the Home prerequisites, Qt 6.9.3 with Multimedia and Shader Tools, Python 3.11 or newer with NumPy, Node from .nvmrc, CMake and Ninja. Set CMAKE_PREFIX_PATH to the Qt macos directory and put its bin directory on PATH. Start at the monorepo root.

```sh
npm ci
out=$(mktemp -d)
apps/home-desktop/source-kit "$out/kit"
python3 experiments/plasma-garden/prepare.py "$out/kit/base/src" "$out/src"
cmake -G Ninja -S "$out/src/apps/home-desktop" -B "$out/build" -DKIT="$out/src" -DCMAKE_BUILD_TYPE=Release
cmake --build "$out/build" --target crux-home --parallel 4
export QML_IMPORT_PATH="$out/build/plasma/qml"
app="$out/build/Crux Garden Understory.app/Contents/MacOS/Crux Garden Understory"
"$app"
```

Click the background or press **H** to reveal Home. **Space** enters or leaves the encounter. **Escape** backs out. **M** mutes the soundscape. **L** toggles the light on the forest. **G** hides Gyro in ambient view. **R** holds the environment still. **Q** quits. Other Home controls are illustrative.

Use `--home` to start with the interface visible, `--tour` for a repeating Home transition, `--forest` for plants alone, `--unlit` for a lighting comparison or `--silent` to start muted. The scene texture defaults to a maximum width of 1280 pixels. `--eco` limits it to 800 and `--hd` allows 1920.

## Optional idle study

Start with `--idle-seconds 90` to try a 90-second wait on Home. Omit the flag or pass zero to leave automatic idle off. This only observes input in the study window. The timer waits for Home to settle and pauses during the scripted conversation. It stays off with reduced motion or a frozen scene. Hiding Home manually still works independently.

On inactivity, the panels drift away over 3.6 seconds. Gyro follows the same continuous path through the flowers, carrying the light. The first key, mouse movement, click, scroll or touch restores Home over 1.45 seconds. To check for accidental activation, wake over Gyro with a click or press Return. Home should appear without entering the conversation. Once Home settles, repeat to talk to Gyro.

For a 24-second recording add `--idle-tour` to the film command below. The preview uses a three-second wait and simulates a wake at 19.5 seconds. Use `-af volume=0.68` to match the interactive ambience level.

## Daylight and weather

The live forest follows the local clock with a fixed dawn from 03:00 to 08:00 and dusk from 17:00 to 22:00. Weather is simulated offline. The first shower starts after 150 seconds, then recurs after quiet intervals of 280 to 540 seconds. Press **W** to call a shower early. Start with `--calm` to disable storms. **M** mutes both sound layers. Reduced motion suppresses storms.

Use `--weather-tour` to compress the daylight cycle into 24 seconds. Home arrives at 8.25 seconds and starts to recede at 19.75 seconds. The clock in Home still shows local time. Add `--home` to leave the controls in place. To capture this tour, add `--weather-tour` to the film command below and replace `understory.wav` with `preview.wav`. The live app uses separate ambience and storm tracks. The same generator produces the stereo preview mix and 30 Hz wind, rain and light cues for the shader.

## Transition timing

The 24-second tour starts in the forest. At 4.75 seconds Gyro moves toward the Home position. The date, greeting, search and lower controls arrive on staggered curves over 2.78 seconds. At 11.4 seconds the panels leave for the scripted conversation. They return at 16.45 seconds. At 20.45 seconds Home recedes into the forest. The ambient cycle runs continuously. In interactive mode the same progress value reverses when Home is dismissed mid-transition. Reduced motion suppresses travel.

## Verify and capture

- Run `"$app" --smoke-test` to exercise Home → Gyro → Home. Run `"$app" --weather-tour --audio-check --silent` to verify the Qt audio loop starts without changing system volume.
- From a scratch directory, `"$app" --still 8 --hd` writes garden.png. Compare with `--unlit` at the same time. Compare 0 and 24 seconds to check the ambient loop boundary.
- `"$app" --benchmark` measures 240 frames including synchronous window readback. Repeat with `--home`. Add `--hd` for 1080p or `--uhd` for 4K. This is a local diagnostic, not a TV refresh or GPU-only measurement.
- With FFmpeg on PATH, capture a fixed-step 24-second 1080p sequence and mux the original synthesized stereo track. Add `--tour` to the app invocation for the interface transition. Live audio fades down during conversation. The example below uses the full ambient track.

```sh
"$app" --film --hd | ffmpeg -f rawvideo -pix_fmt rgba -s 1920x1080 -r 30 -i - \
  -i "$out/src/understory.wav" -c:v libx264 -pix_fmt yuv420p -crf 17 \
  -c:a aac -b:a 192k -movflags +faststart "$out/Understory.mp4"
```

For a local Mac disk image use `"$out/src/apps/home-desktop/package-mac" "$out/build" "$out/installer"` with the desktop packaging prerequisites. This experiment has its own bundle identifier and no update channel. Distribution trust is tracked separately in [ADR 0103](../../docs/adr/0103-home-desktop-distribution.md).

## Export the Plasma wordmark

[Six PNG references](../../docs/projects/gyro/README.md#plasma-and-the-crux-garden-mark) pair the actual opening pose with Cormorant Garamond. The logo build uses a separate scratch tree. The renderer keeps the three unequal radii and uses the same material and lighting as Home. Omit `--animate` for stills alone. For animations, put FFmpeg with libx264 and libwebp_anim on PATH. Keep generated movies and animated WebP files outside the checkout.

Using the prepared kit and Mac prerequisites above, run from the monorepo root.

```sh
brand=experiments/plasma-garden/brand
python3 "$brand/prepare.py" "$out/kit/src" "$out/logo-src"
cmake -G Ninja -S "$out/logo-src/apps/home-desktop" -B "$out/logo" -DKIT="$out/logo-src" -DCMAKE_BUILD_TYPE=Release
cmake --build "$out/logo" --target crux-home --parallel 4
export QML_IMPORT_PATH="$out/logo/plasma/qml"
"$brand/export" "$out/logo/Crux Garden Understory.app/Contents/MacOS/Crux Garden Understory" "$out/exports" --animate
```

The output directory must be new. The two silent loops run for 24 seconds at 30 fps. Square PNGs are 2400 × 2400 and horizontal PNGs are 4320 × 1440. The transparent versions are designed for dark backgrounds.
