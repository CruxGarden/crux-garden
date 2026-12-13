# Measuring standalone Home on Mac and Linux

Follow the [desktop prerequisites](../../apps/home-desktop/README.md#build). Use a live macOS session or Linux with X11 or Xwayland. Use the entire source-kit output, including `base/src`. The packaged source archive alone omits the comparison scene.

```sh
out=$(mktemp -d)
apps/home-desktop/source-kit "$out/kit"
experiments/home-profile/compare "$out/kit" "$out/runs"
```

The tool builds two scratch copies with the same C++ host, window size, clock and Qt settings. The control takes Home.qml, gyro.frag and silver.frag from the pre-forest kit. Both open Home without starting audio. The visible test windows can cover other apps. Both platforms test 1080p. Linux also tests 4K. It does not change display modes. Check both scenes visually with the regular installed app before comparing numbers.

The basic Qt render loop calls a timer after rendering each frame. After a 1.5 second warmup we collect 12 seconds of frame intervals and process CPU time without synchronous pixel readback. CPU is relative to one logical core. On supported NVIDIA systems the script also samples process SM activity with `nvidia-smi pmon`. The counter is coarse and clock speed varies. Missing samples are excluded. It cannot predict frame cost on another GPU.

## Omarchy · December 13, 2026

Ryzen 9 9900X3D, RTX 5080, Qt 6.12, Xwayland, OpenGL. The 4K number describes the window. Only the background texture changes with the quality setting.

| Window | Scene | Frames/s | CPU % of one core | Mean SM % | p95 interval (ms) |
| --- | --- | ---: | ---: | ---: | ---: |
| 3840×2160 | Earlier Home | 60.03 | 5.84 | 7.5 | 23.12 |
| 3840×2160 | Forest, default 1280 | 59.97 | 6.19 | 5.7 | 23.32 |
| 3840×2160 | Forest, weather tour | 59.97 | 7.01 | 7.8 | 23.33 |
| 3840×2160 | Forest, eco 800 | 60.03 | 6.03 | 3.8 | 23.24 |
| 3840×2160 | Forest, detail 1920 | 59.97 | 6.24 | 8.0 | 23.34 |
| 1920×1080 | Earlier Home | 59.97 | 5.79 | 2.6 | 23.22 |
| 1920×1080 | Forest, default 1280 | 60.00 | 6.07 | 5.3 | 23.33 |
| 1920×1080 | Forest, weather tour | 59.97 | 7.21 | 5.2 | 23.33 |
| 1920×1080 | Forest, eco 800 | 59.94 | 6.07 | 3.4 | 23.34 |
| 1920×1080 | Forest, detail 1920 | 59.97 | 6.14 | 6.6 | 23.24 |

The original 1080p forest row used the default texture width. A second run explicitly selected the 1920 cap and added weather and eco. The 1080p control had seven valid GPU samples and the 1920 detail run had eight. The others had ten each. In a separate 4K run the control and default forest measured 6.6% and 6.1% SM activity. Avoid ranking the two by this small difference. All scenes kept up with the observed 60 Hz cadence on this host. Some intervals exceeded 16.7 ms even in the control.

The HDMI output reported power saving during the initial comparison. These measurements cover app rendering only. When HDMI returned, the app passed a muted playback test with PipeWire reporting the physical sink running. The session was locked. Repeat on an unlocked TV to check presentation, input and audible output. Run on a modest integrated GPU before setting minimum requirements. Avoid using Qt's offscreen platform here. It produced text over a blank scene on this host.

## Mac · December 13, 2026

Apple M3 Pro, Retina display, Qt 6.9.3, Cocoa, OpenGL, 1920×1080 framebuffer. These are measurements of the desktop scene with its normal OpenGL backend. A Metal build would require a separate comparison.

| Scene | Frames/s | CPU % of one core | p95 interval (ms) |
| --- | ---: | ---: | ---: |
| Earlier Home | 118.15 | 29.88 | 12.33 |
| Forest, default 1280 | 117.00 | 30.48 | 12.42 |
| Forest, weather tour | 118.85 | 30.40 | 12.07 |
| Forest, eco 800 | 118.56 | 29.79 | 12.53 |
| Forest, detail 1920 | 119.17 | 13.64 | 10.04 |

In reverse order the detail, default and earlier scenes averaged 118.83, 117.83 and 118.48 frames/s. Their process CPU measurements were 14.16%, 28.90% and 30.43% of one logical core. The lower CPU time for the full-width texture repeated. These tests do not establish its cause or determine energy efficiency. The default remains 1280.

### Mac GPU follow-up

A separate pass sampled the Apple GPU's device-wide utilization counter with `ioreg` ten times per run, about once per second. All applications and the compositor contribute. Five readings with the test app closed beforehand averaged 28.6%. After the initial three runs, readings returned to 28–29% following one 71% sample. Do not subtract a baseline to infer a per-process cost or compare this counter directly with NVIDIA SM occupancy.

| Scene at 1080p | Frames/s | CPU % of one core | Whole-device GPU % |
| --- | ---: | ---: | ---: |
| Earlier Home | 118.51 | 28.33 | 53.7 |
| Forest, detail 1920 | 118.33 | 13.83 | 99.4 |
| Forest, default 1280 | 118.92 | 28.72 | 70.3 |
| Forest, eco 800 | 118.74 | 28.25 | 54.0 |
| Forest, weather tour | 118.57 | 31.33 | 70.5 |

At this cadence the 1920 texture left little GPU headroom. For this hardware the 800 preset kept the device counter close to earlier Home. Compare image quality from the couch and test an explicit 60 fps limit before choosing a power policy. This run measured neither watts nor battery life.
