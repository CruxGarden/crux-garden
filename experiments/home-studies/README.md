# Home studies · December 12, 2026

These are runnable studies and measurements for [Home](../../docs/projects/home/README.md). Use the [design guide](../../docs/projects/home/design/README.md) and [motion notes](../../docs/projects/home/design/motion.md) to see which directions Daniel selected. The studies use simulated events and sample data. They do not implement the OS or a production Home shell.

| Start with | What to look for |
| --- | --- |
| [Motion proofs](motion/README.md) | Current mark, Orbital and Gimbal, plus Precession and Resonance concepts |
| [finalgyro](native/finalgyro) | Earlier balanced Botanical logo with optically equalized spans |
| [joy](native/joy) | Delighted briefly intensifies the Idle finish |
| [encounter](native/encounter) | Reversible conversation entry in Deep Space, panel choreography and input handling |
| [chrome-study](native/chrome-study), [silver-home](native/silver-home), [sky-home](native/sky-home) | Reflections and refraction, glass panels and alternate environments |
| [Mockup generator](mockups) | Botanical Home, 124 views, contents page and a linked PDF |
| [Metal readings](measurements/gyrometer/summary.txt) and [conversation readings](measurements/encounter-meter/summary.txt) | Timings on one M3 Pro, with raw samples and analysis |

## Run a native study

Use Node 22.19.0 and run `npm ci` at the monorepo root. Follow the [native prerequisites](../../apps/gyro/native/README.md#run), including CMake, Ninja, woff2_decompress and Qt. Use a desktop session. The measurements use macOS frameworks and the Metal probe requires Qt private headers. The original kit was Qt 6.9.3 on Apple silicon.

From this directory, list the 23 variants, build the selected renderer and export a local still.

```sh
python3 study.py
python3 study.py finalgyro
ctest --test-dir .work/finalgyro/out --output-on-failure
(cd .work/finalgyro && out/gyro --logo-stacked --large-wordmark --speed=1 --stills)
```

Use `--movie` in place of `--stills` for a local loop with FFmpeg. Use `joy` for the Delighted study. Output goes under the study's working directory. [studies.json](native/studies.json) identifies every input by its source directory. Shared files from the original Gyro checkout are frozen in [base](native/base). The runner regenerates the persona catalog from the workspace, uses its licensed fonts and assembles files in ignored `.work/<name>`. To inspect the inputs without compiling, use `python3 study.py NAME --prepare-only`. Edit tracked sources instead of generated copies.

### Home and environments

Build the separate [Crux.Plasma module](https://github.com/CruxGarden/plasma-ui/tree/09ecfb73c589634b108802287496139591a5b886/plasma-native) for the same Qt kit. Set `PLASMA_QML` to the absolute path of its `build/qml` directory containing `Crux/Plasma/qmldir`. The Home studies use OpenGL.

```sh
python3 study.py encounter
ctest --test-dir .work/encounter/out --output-on-failure
(cd .work/encounter && PHOTO=mark SAMPLES=1 out/gyro --logo-stacked --large-wordmark)
```

Use Space to enter the conversation and Escape to return. Try reversing during travel. The runner supplies the tracked mark and uses it as a fallback album cover. Place your own cover.jpg in the study directory to override it. The photographic and fantasy experiments need external art. Supply a panorama as NAME.png in the study directory and set PHOTO=NAME. For the scene tests use arboretum and mossy_forest for home-scene and silver-home, dawn for sky-home, and nebula for nebula-home. Keep scene inputs and exports local.

## Reproduce the measurements

Run `python3 verify.py` here with Python 3 and zsh. It checks every source map and reproduces both captured summaries. The .gpu files retain just the numeric utilization samples from diagnostic logs. CPU percentages are relative to one core. The conversation tests used a locked Mac. GPU elapsed time excludes presentation, and duplicate callbacks can report zero. Do not infer Linux minimum hardware or sustained frame rate from these runs.

To sample a fresh run, keep new data separate from the preserved measurements.

```sh
python3 study.py gyrometer
(cd .work/gyrometer && FPS=60 SIDE=720 DURATION=11000 out/gyro --display > live.csv)
python3 study.py pace
(cd .work/pace && PHOTO=mark SAMPLES=4 QUERY=1 out/gyro --measure > live.csv 2> live.log)
```

For the standalone Plasma comparison, pass the pinned Plasma UI checkout's `plasma-native/evidence` directory to `python3 plasma/replay.py PATH`. Add `--plots` with Pillow and macOS Arial installed. The two reports and plots are rebuilt in `.work/plasma-reports`. The template commentary describes the original data. The Pearl capture scripts run from a separate disposable Plasma Native build with FFmpeg and PLASMA_DEMO_ICON set to the mark PNG.

## Regenerate the mockups

Use local Chrome and run the following commands here. The nested npm lockfile keeps these dependencies separate from the application.

```sh
(cd mockups && npm ci && npm run render)
python3 verify.py --frames
(cd mockups && python3 book.py)
```

The optional PDF step uses ReportLab and pypdf. Use `npm run render -- home listen joy` inside mockups for individual frames. The renderer lists missing art and substitutes swatches or a more saturated mark for the Delighted pose. To match the original art supply your own matching files in mockups/assets, including d.png. The [40 selected stills](../../docs/projects/home/design/screens.md) remain the visual reference. For the local tour, render the additional opening frame with `npm run render -- opening`, place the square Gyro-only clip in mockups/evidence/Plasma-Final-Gyro.mp4 and run `python3 reel.py` with FFmpeg installed.

## Historical recipes

[Recipes](recipes) preserve earlier shaders, sound design, motion math, comparison and capture scripts. These are historical working notes. Some edit source in place, expect intermediate files or write to relative output paths. Inspect them and use a disposable sandbox if reconstructing an earlier step. The supported entry points for this archive are above. Keep recordings, build products, downloaded artwork and machine-specific logs out of Git.
