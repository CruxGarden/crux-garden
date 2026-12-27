# Crux Garden Installer

[Linux compatibility and downloads](../../docs/projects/linux.md)

[Fedora 44 preview](https://github.com/CruxGarden/crux-garden/releases/tag/fedora-preview-1) · Native Qt helper for preparing [Crux Garden OS](../../docs/projects/os/preview.md) installation media. It uses the [Home source kit](../home-desktop/source-kit) for Gyro, the forest, fonts and shaders. The host computer can be different from the machine that will run Crux Garden.

The evaluation build uses the [Plasma scene](../../experiments/plasma-daylight/README.md#try-the-demo) and includes Night, Daylight and motion controls. Its panels, labels and controls use the [same palette as Home](../../tools/parity/README.md#keep-the-home-palette-in-sync). The release label comes from the authenticated OS feed. The helper cannot fetch an unsigned branch image. After publication, the same helper discovers the new signed OS automatically.

## Try the helper

1. Choose the **target** computer. Pick Intel or AMD for most UEFI PCs. ARM64 requires compatible firmware and drivers. Use a VM on Apple Silicon. Direct installation on Macs is unsupported.
2. Choose **USB installer** to download an ISO, or **External drive** for a preinstalled disk. Choose a folder on your computer, away from the drive you plan to erase. Allow 24 GB of local free space for a disk image.
3. Wait for verification. A matching ISO filename already in the folder is checked in place. A different checksum stops the operation. An existing raw disk file blocks expansion. Nothing is overwritten. Pause and resume work while this window stays open.
4. On Fedora 44, choose **Open in Disks**. Select the destination in the Restore Disk Image dialog. On Mac or Windows, choose **Open in Etcher** or [get Etcher](https://etcher.io/) separately and select the verified file manually. For a VM, use the ISO directly. No writer is needed.
5. **Flashing erases the selected drive.** Check the model and capacity. Use a spare 8 GB USB stick for the ISO or a dedicated external SSD of at least 32 GB for the raw file. Wait for the writer to finish and check the result. For a new Intel or AMD PC, [boot the USB and install on a blank internal drive](../../docs/projects/os/first-install.md#install) starting at step 2. For a [direct disk](../../docs/projects/os/preview.md#direct-disk), boot from the written drive itself.

The Fedora RPM requires [GNOME Disks](https://packages.fedoraproject.org/pkgs/gnome-disk-utility/gnome-disk-utility/fedora-44.html). DNF installs it if needed. The helper passes only [the image path to the restore dialog](https://manpages.debian.org/trixie/gnome-disk-utility/gnome-disks.1.en.html). It never supplies a destination. On systems without Disks the helper passes one local source path to an installed [balenaEtcher](https://github.com/balena-io/etcher/blob/v2.1.9/lib/gui/etcher.ts). It has no device writer, elevation path, automatic drive selection or unattended install. Portable Etcher builds may need manual file selection. Etcher is a separate application and is not bundled. Recheck the source before flashing. The handoff checks size and modification time, and cannot control another program replacing the file.

## Trust and scope

The app embeds the OS preview public key. OpenSSL verifies the signed channel and SHA256SUMS. The signed tag must match the sequence and channel. The built-in minimum is alpha.7. A local setting records the highest authenticated sequence. The four eligible filenames derive from that sequence. Downloads must stay on the fixed HTTPS origin. The app checks byte ranges on resume and hashes the saved file before revealing it. For the disk, libzstd expands authenticated input into a second temporary file with an exact 20 GiB output bound. An incompatible layout requires an installer update.

The installer cannot establish freshness on a new machine or after its local settings are removed. Key rotation, interrupted-process cleanup, package signing, independent machine tests and physical drive tests remain open. The helper authenticates OS images. Use a Developer ID signature and Apple notarization before public Mac distribution. A local build defaults to an ad hoc signature. The [Fedora release procedure](../../docs/projects/distribution.md#promote-tested-fedora-rpms) handles the two Linux packages.

## Build and test

To build the Fedora 44 RPM, use the [two-container check](check-fedora) on x86_64 or aarch64 as shown in [CI](../../.github/workflows/os-installer.yml). The build uses CPack, system Qt, OpenSSL and Zstandard. A fresh container installs the RPM, opens the installed app as an ordinary user under Xvfb and checks GNOME Disks detection and signed OS metadata after install, upgrade and downgrade. Removal must preserve the test profile. The workflow retains the candidate, checksum, source revision, dependency list and screenshots for seven days. The checksum detects corruption only. The Ubuntu job checks source compatibility.

Use the [existing Home build recipe](../home-desktop/README.md#build) through source kit creation. The following assumes the kit is in $out/kit/src. Install Qt 6.8+ with Quick, Quick Controls, Shader Tools and Network, CMake, Ninja, OpenSSL 3 and Zstandard development files. See [CI](../../.github/workflows/os-installer.yml) for platform configuration.

```sh
cmake -S apps/os-installer -B "$out/installer" -G Ninja -DKIT="$out/kit/src" -DCMAKE_BUILD_TYPE=Release
cmake --build "$out/installer" --parallel 3
ctest --test-dir "$out/installer" --output-on-failure
"$out/installer/check-installer" os/poc/preview.pem --live
```

The offline tests use signed [alpha.7](https://github.com/CruxGarden/crux-garden/releases/tag/os-v0.2.0-alpha.7) metadata in fixtures. The live check reads only the channel and signed manifests. For a full scratch download add three arguments after --live, for example `arm64 disk "$out/empty"` or `x86_64 iso "$out/empty"`. Use a new empty directory. This test pauses, resumes, verifies and checks the GPT or ISO header. It never launches Etcher.

Mac and Windows packaging uses Python 3.11+ and [pinned Qt sources and notices](../../experiments/home-audit/sources/README.md#packaged-notices-and-sources). Set `CRUX_QT_ARCHIVES` for an offline build.

On Mac use Xcode tools and Homebrew openssl@3 and zstd. Configure with `-DOPENSSL_ROOT_DIR="$(brew --prefix openssl@3)" -DOPENSSL_USE_STATIC_LIBS=TRUE` and make Qt's bin directory available. Run `apps/os-installer/package-mac "$out/installer" "$out/dmg"` for local testing. To use a temporary Developer ID keychain instead, pass `--installer`, the certificate path, the build folder and a new output folder to [with-developer-id](../home-desktop/with-developer-id). Supply the password through MAC_CERT_PASSWORD. Pass --screenshot to the app from an empty scratch folder to save Installer.png after signature verification. Add --verify-local to exercise an existing, correctly named x86 ISO in that folder.

## Windows setup checks

On a disposable x64 Windows runner, [CI](../../.github/workflows/os-installer.yml) stages Qt, the required Visual C++ runtime files, OpenSSL and Zstandard. [Inno Setup](installer.iss) installs for the current user. The [test](check-windows.ps1) compares the installed payload, captures the installed app after it verifies the signed OS feed without SDK paths, then uninstalls. The explicit `-TestOnly` switch yields an unsigned diagnostic artifact. Keep it out of releases.

For a signing rehearsal on a dedicated Windows host, supply `-Thumbprint` with the certificate's SHA-1 identifier in the current user's signing store. SignTool signs the executable, setup and uninstaller with SHA-256 and a timestamp. Verification requires that exact publisher and timestamp. This path requires a compatible installed identity. Test with real publisher credentials and complete dependency review before public release.

### Direct3D rendering

The [earlier Windows run](https://github.com/CruxGarden/crux-garden/actions/runs/49143662761/job/151174342977) saved a screenshot even though the HLSL compiler rejected dynamically indexed vector writes in Gyro. The [Windows shader preparation](direct3d.cmake) uses constant components for the three ring masks and explicitly samples the single panorama level. The installed check requires a visible nucleus and dark background. Shader compilation errors also fail the check. Other platforms keep the shared shader unchanged.

[Windows 0.1.9](https://github.com/CruxGarden/crux-garden/actions/runs/49144988654/job/151178653497) passed the installed Direct3D test at 1000 × 640. Its screenshot shows both the garden and Gyro. It selected the authenticated OS alpha.12 feed. This check uses the software Direct3D renderer on the Windows runner. It leaves physical GPU and trusted publisher tests open.

### Cold-start checks

The installed `--screenshot` test authenticates the public catalog and waits for a frame with the chooser. It saves Installer.png and checks for the bright nucleus at the center of Gyro. Inspect the QML, first frame, catalog and capture timestamps separately when debugging slow software renderers. The in-app deadline is 180 seconds and the Fedora and Windows runners enforce 210 seconds outside the process. Normal network deadlines and verification still apply. Use a fresh scratch directory for each capture.
