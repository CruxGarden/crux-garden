# Measuring Home on Linux

On a machine with X11 or Xwayland, follow the [desktop prerequisites](../../apps/home-desktop/README.md#build). Use the entire source-kit output, including `base/src`. The packaged source archive alone omits the comparison scene.

```sh
out=$(mktemp -d)
apps/home-desktop/source-kit "$out/kit"
experiments/home-profile/compare "$out/kit" "$out/runs"
```

The tool builds two scratch copies with the same C++ host, window size, clock and Qt settings. The control takes Home.qml, gyro.frag and silver.frag from the pre-forest kit. Both open Home without starting audio. The test uses an unmanaged window that can cover the desktop. It does not change display modes. Check both scenes visually with the regular installed app before comparing numbers.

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
| 1920×1080 | Forest, detail 1920 | 60.00 | 6.07 | 5.3 | 23.33 |

The 1080p control had seven valid GPU samples. The others had ten each. In a separate 4K run the control and default forest measured 6.6% and 6.1% SM activity. Avoid ranking the two by this small difference. All scenes kept up with the observed 60 Hz cadence on this host. Some intervals exceeded 16.7 ms even in the control.

The HDMI output reported power saving. These measurements cover app rendering only. When HDMI returned, the app passed a muted playback test with PipeWire reporting the physical sink running. The session was locked. Repeat on an unlocked TV to check presentation, input and audible output. Run on integrated graphics before setting minimum requirements. Avoid using Qt's offscreen platform here. It produced text over a blank scene on this host.
