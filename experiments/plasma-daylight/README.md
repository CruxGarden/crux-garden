# Plasma · daylight study

An opt-in native rendering of the [Plasma Garden](../plasma-garden/README.md). This study keeps the released dark appearance and default packages untouched. The daylight treatment belongs to the same Mood. The existing clock, rain, wind, idle behavior and reduced-motion settings still apply.

## Art direction

Keep the viewer **inside** the forest. Leave the horizon hidden. Let yellow-green light penetrate the upper mist, hold deep jade between the stems and allow the more distant flowers to disappear into haze. A few suspended particles give the eye a depth reference. The earlier regular fern shapes at the frame edges looked artificial and were removed.

Gyro and the flowers share the same iridescent film. Preserve narrow gold and violet edges against the greener light. A gentle camera move follows the transition between Home and exploration. The upper flowers, near bloom and background move at different rates. Keep that depth when simplifying the shader.

Use muted, translucent sage for the panels, deep green for their text and pearl for labels seen directly against the forest. Keep the brightest highlights on Gyro and the petals. Adjust the study's named glass values in the generated `tv/Palettes.js` under `daylight`. Before integration expose them through the Mood editor and verify contrast during weather changes and across the full animation.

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
"$app" --idle-tour --hd --silent
```

The [patch](scene.patch) applies only to the prepared scene. If the baseline changes, review the differences in both opal functions before refreshing it. Keep video outside Git. To export a silent 24-second demonstration with the native fixed-step capture, use a local FFmpeg with libx264.

```sh
"$app" --film --idle-tour --hd --silent | ffmpeg -f rawvideo -pix_fmt rgba -s 1920x1080 -r 30 -i - \
  -vf 'scale=out_color_matrix=bt709,format=yuv420p' -colorspace bt709 -c:v libx264 \
  -crf 17 -maxrate 2900k -bufsize 4750k -preset fast -an -movflags +faststart Daylight.mp4
```

Tested December 13 on an Apple M3 Pro with Qt 6.9.3. The embedded scene and Home → Gyro → Home checks passed. The preview uses the existing accelerated idle tour. It does not change the device timeout or add a runtime theme switch. Check real TV readability and low-end GPU cost before adopting the additional shader work.
