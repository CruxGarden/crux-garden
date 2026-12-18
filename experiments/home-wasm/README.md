# Home in a laptop browser

**December 17, 2026 · Proceed with conditions.** The [desktop preview](../../apps/home-desktop/README.md) from `861a106` runs from the same QML and Plasma source kit on macOS and Chrome. WebGL 2 renders both forest passes, Gyro and the glass surfaces. One browser run missed the 20 ms tail target. Confirm Safari and a 60 Hz display before choosing a delivery plan. The experiment stays on loopback with sample data. The browser has no household data, device controls or navigation service.

## Reproduce on Apple silicon

Use Node from `.nvmrc`, Python 3.12, Git, CMake 3.29 and desktop Qt 6.9.3 with Quick Controls, Multimedia and Shader Tools. Start at the repository root.

```sh
export QT_HOST=/absolute/path/to/Qt/6.9.3/macos
work=$(mktemp -d)
echo "$work"
python3.12 -m venv "$work/tools"
. "$work/tools/bin/activate"
pip install aqtinstall==3.3.0 numpy==2.2.6 ninja
aqt install-qt all_os wasm 6.9.3 wasm_singlethread -O "$work/Qt" -m qtmultimedia qtshadertools
export QT_WASM="$work/Qt/6.9.3/wasm_singlethread"
git clone --depth=1 https://github.com/emscripten-core/emsdk "$work/emsdk"
"$work/emsdk/emsdk" install 3.1.70
"$work/emsdk/emsdk" activate 3.1.70
. "$work/emsdk/emsdk_env.sh"
nvm use
npm ci
npm run verify
experiments/home-wasm/build "$work/run"
python3 -m http.server 8080 --bind 127.0.0.1 --directory "$work/run/site"
```

Open [Home](http://127.0.0.1:8080/crux-home.html). The generated Qt loader starts at Daylight and Clear with a 1280-wide forest. Settings → Play demo or F9 starts the tour. Escape interrupts it. F8 shows timing and emits batches of Qt swap intervals in microseconds to the console. The audio control has no playback in this experiment.

The [build script](build) preserves the native kit under `run/kit/src`. The [Plasma patch](plasma.patch) applies only to a fresh copy in `run/wasm-src`. It keeps upstream pin `09ecfb73c589634b108802287496139591a5b886`. To omit it, use the original native kit. Keep generated files outside Git.

In a second shell with the same variables and tools, build the native reference.

```sh
build_home() {
    "$QT_HOST/bin/qt-cmake" -G Ninja -S "$1/apps/home-desktop" -B "$2" \
        -DKIT="$1" -DCMAKE_BUILD_TYPE=Release
    cmake --build "$2" --target crux-home --parallel 4
    export QML_IMPORT_PATH="$2/plasma/qml"
    home="$2/Crux Garden Home.app/Contents/MacOS/Crux Garden Home"
}
build_home "$work/run/kit/src" "$work/native"
"$home" --check-scene
"$home" --check-demo --calm
(cd "$work/native" && "$home" --smoke-test --silent --screenshots --day --calm)
"$home" --day --calm
```

## What changed

- The first build failed on `GL_FRAMEBUFFER_SRGB`. The static plugin skips that desktop switch, queries fragment uniform vectors and compiles Plasma shaders with ES precision. Half-float targets and multiple draw buffers remain. Chrome reported 1,024 fragment uniform vectors and exposed `EXT_color_buffer_float`. No field renderer errors appeared.
- The stock Qt shader pack produced array indexing errors in ES 1.00. A 3.00 fragment alone then failed to link against Qt's default vertex stage. [Home CMake](../../apps/home-desktop/CMakeLists.txt) pairs the three original fragments with [a pass-through vertex shader](../../apps/home-desktop/web.vert) via `qt_add_shaders`. Host `qsb -d` confirmed GLSL 300 es in all four packs.
- Browser startup uses Qt's WebGL context, a full canvas and embedded imports. The Release build uses -O1 at link time. Multimedia and QVideoSink are available. CMake warned about optional Quick 3D spatial audio. Wasm skips soundscape initialization but still embeds both WAV files. Playback and distribution rights need separate tests.
- Roughly 40 lines changed across Home CMake, main and FrameStats. The adapter adds 12 vertex lines, a 31-line build script and a small upstream patch. Zero duplicate QML screens. A temporary Home → PROOF label in the shared [scene patch](../plasma-daylight/scene.patch) appeared on Mac and Chrome during shader diagnosis. Both final builds restored Home. The source kits have byte-identical `tv/Home.qml`. Only the generated WebGL shader bindings differ.
- A tiny Qt Quick page first verified text, movement and pointer activation. The final Chrome run exercised Library → Across the Stillwater → Back → Apps → Home, Gyro entry and exit, Settings, Twilight, Rain, rapid reversal and tour interruption. Keyboard, pointer, F8 and F9 worked in the automated Chrome session. A Library tab retained its state while a second tab opened Apps. Returning and resizing to 1200 × 790 kept the 16:9 scene centered with bars. Reload returned to Home, Daylight and Clear. Other saved choices remain unverified.
- Root verification, 31 Home Python tests and the native scene, demo and graphical smoke checks passed. The npm installation reported one critical advisory in the existing workspace. No dependency updates here.

## Measure

The [timing script](timing.mjs) opens a fresh headed Chrome instance. Keep the window unobscured. [Analysis](stats.py) groups consecutive samples into 48-second wall-clock windows.

```sh
npm install --prefix "$work" playwright-core@1.66.1
cp experiments/home-wasm/timing.mjs "$work/"
(cd "$work" && node timing.mjs > bench.log 2>&1)
python3 experiments/home-wasm/stats.py "$work/bench.log" "$work/raf.json"
```

Use a disposable native kit for the same trace. Run separately on the same display.

```sh
cp -R "$work/run/kit/src" "$work/trace"
sed -i '' 's/^#ifdef Q_OS_WASM$/#ifndef Q_OS_WASM/' "$work/trace/apps/home-desktop/FrameStats.h"
build_home "$work/trace" "$work/traced"
for i in 1 2 3; do
    "$home" --day --calm --showcase --stats > "$work/native$i.log" 2>&1 &
    pid=$!
    sleep 54
    kill -TERM "$pid"
    wait "$pid" || true
done
python3 experiments/home-wasm/stats.py "$work"/native*.log
```

## Observations

Measured on an Apple M3 Pro, macOS 27.0.1, built-in adaptive display up to 120 Hz, Low Power Mode off. Headed Chrome 159.0.8154.112 reported ANGLE Metal on the M3 Pro. Both clients used 960 × 540 logical pixels, DPR 2, 1920 × 1080 interface, default forest, Daylight, Clear and muted startup. The demo varies light and weather itself. All captures were separate from the timing windows.

Chrome had a 2.2 s settling period after each navigation, then F9 and F8 for three continuous 48 s windows. Native used separate launches of the same tour and overlay after the graphical smoke test warmed the resources. Its first window includes startup. The animation clock can drift from elapsed time. These counters measure Qt swaps and JavaScript callbacks, neither of which establishes physical presentation. The different cadences preclude a speed ranking.

| Clock and run | Events/s | p95 ms | Above 33.3 ms | Worst ms | Time in run |
|---|---:|---:|---:|---:|---:|
| Chrome Qt 1 | 86.59 | 20.60 | 0.02% | 36.00 | 3.14 s |
| Chrome Qt 2 | 85.25 | 20.00 | 0% | 29.10 | 7.38 s |
| Chrome Qt 3 | 86.45 | 19.90 | 0% | 30.80 | 3.32 s |
| Chrome rAF 1 | 86.57 | 19.90 | 0.02% | 33.70 | 3.14 s |
| Chrome rAF 2 | 85.24 | 19.60 | 0% | 29.10 | 6.34 s |
| Chrome rAF 3 | 86.43 | 19.50 | 0% | 30.40 | 3.34 s |
| Native Qt 1 | 59.99 | 19.22 | 0.07% | 65.08 | 0.02 s |
| Native Qt 2 | 59.99 | 20.12 | 0.03% | 33.34 | 3.16 s |
| Native Qt 3 | 59.99 | 20.07 | 0.07% | 62.66 | 0.02 s |

Chrome's median was 86.45 swaps/s and native's was 59.99. Native also exceeded 20 ms p95 twice. The only browser interval over 33.3 ms occurred near the first Home content reveal. Native's longest delay was at startup. All three browser windows remained visible, with no shader, console or asset failures. Reported JS heap at each boundary grew from 9.05 to 10.34 to 12.89 MB. The timing buffer itself grows. These samples exclude GPU memory and cannot diagnose a leak. Collect a longer trace with memory instrumentation before relying on sustained performance.

Five files totaled 43,699,707 bytes uncompressed, including 43,102,871 bytes of Wasm. Python's plain HTTP server on loopback transferred 43,701,207 bytes cold and 43,103,171 warm per Resource Timing, including header estimates. Chrome fetched Wasm again on the second navigation. Loader completion plus two animation callbacks took 874 ms cold and 315 ms warm. These are startup proxies. First accepted input, native startup latency and LAN delivery remain unmeasured. Test cache policy, compression and omitted audio assets before evaluating download time.

Use these results to continue visual and timing validation. Test Safari, real 60 Hz hardware and the existing eco forest setting if pacing still misses the target. Keep any future authenticated navigation adapter separate from this build study.
