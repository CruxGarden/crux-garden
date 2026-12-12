# Crux Garden Home desktop preview

Run the scripted TV encounter directly as a Qt Quick application. It has no guest OS, guest disk, remote session, account or microphone. Use Space, Enter or click Gyro to start. Esc returns Home. Q quits. Pass `--fullscreen` for a TV. The layout scales to fit 16:9. The other Home controls are illustrative.

## Build

Start in the repository root with Node from .nvmrc, Python 3, Git, Bash, tar and patch. Use a clean scratch directory and Qt 6.8 or later with Quick Controls, OpenGL, Multimedia and Shader Tools. The build uses the pinned Plasma Native module and the same prepared Home scene, mark, shaders and catalog as [the OS](../../os/poc/README.md).

```sh
npm ci
out=$(mktemp -d)
os/release/source-kit "$out/kit"
cmake -G Ninja -S apps/home-desktop -B "$out/build" -DKIT="$out/kit/src" -DCMAKE_BUILD_TYPE=Release
cmake --build "$out/build" --target crux-home --parallel 4
```

- **macOS** · Set CMAKE_PREFIX_PATH to the Qt macos directory and add its bin folder to PATH. With ImageMagick and Xcode tools run `apps/home-desktop/package-mac "$out/build" "$out/installer"`. Open the DMG and drag Crux Garden Home to Applications. The local build is ad hoc signed.
- **Fedora 44** · Install rpm-build, then run `(cd "$out/build" && cpack -G RPM)`. Install the RPM with DNF. The package uses system Qt. Launch Crux Garden Home from the desktop menu or run `crux-home`.
- **Windows x64** · Use the Linux-generated source kit with MSVC, Ninja, Qt and Inno Setup as shown in the [packaging workflow](../../.github/workflows/home-desktop.yml). The setup targets the current user. Verify on Windows with OpenGL 3.3 support before sharing.

On an installed build run the executable with `--smoke-test` to exercise Home, conversation and return on a real graphics context. Add `--screenshots` in a writable scratch directory to save Home.png and Gyro.png. An exit code of zero means the interaction and Plasma checks passed. The test needs a display and working graphics drivers.

These are internal test packages. Public desktop distribution still needs signing, platform testing and a [dependency and source review](../../ROADMAP.md#qt-distribution-review).
