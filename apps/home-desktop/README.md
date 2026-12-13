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

## Standalone installer checks

The [build workflow](../../.github/workflows/home-desktop.yml) builds a shared source kit and packages four internal targets. Choose the artifact for your machine. GitHub sign-in is required and the files expire after seven days.

| Actions artifact | Package and automated checks |
| --- | --- |
| Home-preview-macos-15 | Apple Silicon DMG. Mount read-only, verify the ad hoc signature, architecture and Plasma plugin. |
| Home-preview-windows-2025 | Windows x64 setup. Install to a temporary user directory, compare installed file hashes, then uninstall. This does not test the graphics driver. |
| Home-preview-ubuntu-24.04 | Fedora 44 x86-64 RPM built inside a Fedora container. Check the RPM architecture, install it and run the graphical test under Xvfb. |
| Home-preview-ubuntu-24.04-arm | The same installed test on native ARM64 for Fedora 44 aarch64. |

Each package archive includes the source commit in `SOURCE` and the installer checksum in `SHA256SUMS`. After extraction, run `shasum -a 256 -c SHA256SUMS` on macOS or `sha256sum -c SHA256SUMS` on Fedora. In Windows PowerShell compare `Get-FileHash *.exe` to `Get-Content SHA256SUMS`. The hashes detect corruption. They do not authenticate a public release. Do not disable platform security to install these builds.

Keep desktop promotion separate from the OS feed. Next steps are publisher identities and platform trust, tagged releases with notices and corresponding source, a supported upgrade path, and rollback tests with retained user data. The OS signing role stays scoped to OS releases.
