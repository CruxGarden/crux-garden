# Plasma · daylight study

An opt-in native rendering of the [Plasma Garden](../plasma-garden/README.md). This study keeps the released dark appearance and default packages untouched. The daylight treatment belongs to the same Mood. The existing clock, rain, wind, idle behavior and reduced-motion settings still apply.

## Art direction

Keep the viewer **inside** the forest. Leave the horizon hidden. Let yellow-green light penetrate the upper mist, hold deep jade between the stems and allow the more distant flowers to disappear into haze. A few suspended particles give the eye a depth reference. The earlier regular fern shapes at the frame edges looked artificial and were removed.

Gyro and the flowers share the same iridescent film. Preserve narrow gold and violet edges against the greener light. A gentle camera move follows the transition between Home and exploration. The upper flowers, near bloom and background move at different rates. Keep that depth when simplifying the shader.

Use muted, translucent sage for the panels, deep green for their text and pearl for labels seen directly against the forest. Keep the brightest highlights on Gyro and the petals. Adjust the study's named glass values in the generated `tv/Palettes.js` under `daylight`. Before integration expose them through the Mood editor and verify contrast during weather changes and across the full animation.

## Home layout

The selected study places the five tabs at upper left, aligned with the greeting. The clock, settings and search sit opposite. Gyro appears once in the scene. The only lower control is the compact Understory player at right. The player and tabs share the same frosted panel, type size, height and corner treatment. Keep the area around the central flowers open. The tabs slide up and the player slides down when the controls recede.

Search retains the prototype’s scripted Gyro entry point. The player toggles the soundscape. The tab labels are illustrative. Mood selection belongs in Settings in the proposed design. The study does not implement the picker or change the OS settings menu. The TV menu target still lines up with the settings glyph. Real typed search must work with AI off.

## Frosted panels

Preview night with `"$app" --night --calm --silent`. For a matched capture, use `--still 0 --hd --night --calm --silent`. The same frame starts the sunrise. Without either flag the study still opens in daylight. If both flags are present sunrise takes priority.

Use the same frosted surface and tint opacity in both lighting conditions. At night the tint deepens from sage to eucalyptus, refraction recedes, and the rims pick up just a trace of the pearl. Keep the brightest iridescence on Gyro and the flowers. The panel labels use cooler, softer inks at night. Keep the floating greeting and date independent of the panel palette.

The first night trial used a lighter green that gave the panels too much visual weight. In matched 1080p snapshots of the original glass and the deeper frost, the brightest pixel along the central search rim fell from 0.327 to 0.068 in relative luminance. The previous search label had about 8:1 contrast in that frame, estimated from peak label and median panel luminance. These measurements predate the compact search icon. This is a visual study. Check other frames and the change of text color on a real TV before adopting it.

## Sunrise

Pass `--sunrise` to start in the dark and reach daylight once. After 1.5 seconds a warm opening rises through the mist, the tips of the flowers catch the sun, then the light settles into green by 21 seconds. Gyro keeps moving throughout. The camera stays in the daylight study’s framing so the transition never swaps scenes. Reduced motion starts in daylight. The default study without this flag still opens in daylight. The capture uses a fixed morning time. This is a preview of the lighting change only, with no new scheduling or settings behavior.

Render the far stems and flowers at one quarter of the width and height. Gather 36 samples over a circular aperture in the foreground pass before drawing the nearer stems, flowers, Gyro and glass. Check for fine detail surviving on the closest petals while the background recedes. The panel tint changes continuously. The text and icons switch polarity together around 13 seconds to avoid fading through the glass color. Check contrast on a TV before integration.

## Reproduce on Apple Silicon

Use the [native prerequisites](../plasma-garden/README.md#run-on-apple-silicon). From the checkout root, prepare a fresh desktop kit in a scratch directory outside Git. Alternatively use the verified `home-scene-sources.tar.gz` from [Fedora preview 1](https://github.com/CruxGarden/crux-garden/releases/tag/fedora-preview-1) and extract it into the empty `kit` directory below, skipping the source-kit command.

```sh
set -eu
root=$PWD
work=$(mktemp -d)
kit="$work/kit"
apps/home-desktop/source-kit "$work/input"
mkdir "$kit"
tar -xzf "$work/input/Home-sources.tar.gz" -C "$kit"
(cd "$kit" && git apply --check "$root/experiments/plasma-daylight/scene.patch" &&
    git apply "$root/experiments/plasma-daylight/scene.patch")
cmake -G Ninja -S apps/home-desktop -B "$work/build" -DKIT="$kit" -DCMAKE_BUILD_TYPE=Release
cmake --build "$work/build" --target crux-home --parallel 4
export QML_IMPORT_PATH="$work/build/plasma/qml"
app="$work/build/Crux Garden Home.app/Contents/MacOS/Crux Garden Home"
cd "$work"
"$app" --check-scene
"$app" --smoke-test --screenshots --silent
"$app" --sunrise --idle-tour --hd --silent
```

The [patch](scene.patch) applies only to the prepared scene. If the baseline changes, review the differences in both opal functions before refreshing it. Keep video outside Git. To export a silent 24-second demonstration with the native fixed-step capture, use a local FFmpeg with libx264.

```sh
"$app" --film --sunrise --calm --idle-tour --hd --silent | ffmpeg -f rawvideo -pix_fmt rgba -s 1920x1080 -r 30 -i - \
  -vf 'scale=out_color_matrix=bt709,format=yuv420p' -colorspace bt709 -c:v libx264 \
  -crf 16 -maxrate 2850k -bufsize 3800k -preset fast -an -movflags +faststart Sunrise.mp4
```

Remove `--idle-tour` and change the output name to `Sunrise-Home.mp4` for the same morning with the panels in view. Both recordings decoded to 720 frames at 1080p and 30 fps.

Tested December 13 on an Apple M3 Pro with Qt 6.9.3. The embedded scene and Home → Gyro → Home checks passed. The preview uses the existing accelerated idle tour. It does not change the device timeout or add a runtime theme switch. Check real TV readability and low-end GPU cost before adopting the additional shader work.
