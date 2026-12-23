# Visit on a TV · Fedora probe

This standalone Qt Quick client exercises the [TV bundle](../../../apps/home-web/src/visit-tv.tsx) on a private Wayland display. It is outside the OS build, owner service and [TV client list](../../../docs/adr/0112-tv-clients.md). It refuses the installed Home session. Use a disposable Fedora 44 environment without host devices, personal data or external networking for the test.

## Run

In a fresh **test environment** install the dependencies before disconnecting its network.

```sh
dnf -y --setopt=install_weak_deps=False --exclude='openh264*' \
  --exclude='mozilla-openh264' --exclude='gstreamer1-plugin-openh264' install \
  noopenh264 qt6-qtwebengine-devel qt6-qtdeclarative-devel qt6-qtwayland \
  cage mesa-dri-drivers gcc-c++ cmake ninja-build
```

From the repository root with the Node tools and an assembled Home kit, prepare the four public static assets. Copy just that output and the sources to the test environment if building separately.

```sh
node tools/home-runtime/build-visit.mjs "$KIT" /tmp/tv-web
```

As an unprivileged user, from the repository root in the isolated environment, run

```sh
cmake -S os/poc/visit -B /tmp/visit-build -G Ninja -DVISIT_CHECK=ON
cmake --build /tmp/visit-build
os/poc/visit/check /tmp/visit-build/check-visit /tmp/tv-web
```

The test appends a probe to a temporary copy of the bundle. The check executable uses Qt key events to cancel the first mic request, approve two fresh mic requests and approve a combined mic and camera request. It requires a permission denial on Cancel, checks that each simulated stream supplies the requested audio or audio and video tracks, and verifies that stopping ends each track. It also checks an Opus/VP8/data channel offer and exit from the panel’s Close button. Qt 6.11 retained a denial within the page until the helper explicitly reset that decision.

For the first Cancel only, Chromium can report `NotAllowedError` and Fedora Qt 6.11.3 can report `AbortError: Invalid state`. [Qt returns an empty device set](https://github.com/qt/qtwebengine/blob/v6.11.3/src/core/media_capture_devices_dispatcher.cpp#L381-L432) on denial and [Blink maps that status to an abort](https://github.com/chromium/chromium/blob/140.0.7339.264/third_party/blink/renderer/modules/mediastream/user_media_request.cc#L955-L963). The native check independently requires one explicit denial followed by exactly three grants. Run `node --test tools/home-runtime/peer-probe.test.cjs` from the repository root to check both outcomes, unexpected access, unrelated errors and failed or incomplete captures before the Fedora run.

For a manual test on an isolated graphical session, use `/tmp/visit-build/crux-visit /tmp/tv-web`. Only the check executable sends keys. Press Right then OK to allow simulated capture once. Cancel starts selected. Back cancels the review. Guide or losing window focus ends the helper. The loopback server serves only the four static files. The browser runs off the record with a temporary home and has no Home access token.

## Limits

The [x86-64 and ARM64 runs](https://github.com/CruxGarden/crux-garden/actions/runs/51374037653) passed on Fedora 44 with headless Cage and software rendering. Each checked one Qt client with simulated media. The TV trial excludes saved history and file access. Test actual controller and remote input, Home handoff, the audio source and echo cancellation, camera access and indicators, relay connectivity and GPU load separately. A real-device build needs a separate permission review. This helper always selects simulated media.
