# Crux Garden Home desktop preview

For Fedora 44, see [verified RPM previews](../../docs/projects/linux.md).

Run the [interactive Plasma demo](../../experiments/plasma-daylight/README.md#try-the-demo) directly in Qt Quick. Use `--fullscreen` for a TV. Home scales to fit 16:9 and opens with local light and audio muted. Settings lets you choose the time of day and weather separately. The encounters and media are examples. No account, model or microphone is needed.

| Launch option | Behavior |
| --- | --- |
| `--sound` | Start with audio enabled. |
| `--idle-seconds 90` | After 90 seconds of inactivity in Home, ease the panels away and let Gyro explore. Input brings Home back. |
| `--ambient` | Begin in the forest with the panels hidden. |
| `--dawn`, `--day`, `--twilight`, `--night`, `--midnight` | Hold the light at one point in the day. Use `--local-time` for the local clock. |
| `--rain`, `--storm`, `--snow` | Set a weather layer. Use `--calm` to suppress weather. The separate `--weather` option displays an illustrative forecast. |
| `--light-tour`, `--season-tour`, `--conditions-tour` | Compare a 48-second day, the same day with weather, or weather alone at a fixed hour. Try `--day --conditions-tour`. |
| `--weather-tour` | Preview a day and a passing storm in 24 seconds. Add `--home` to keep Home visible. |
| `--eco` or `--hd` | Cap the forest texture at 800 or 1920 pixels wide. The default is 1280. The UI stays at window resolution. |

## Garden audio

Press **M** or use the player to listen. Try `--ambient --midnight --rain --sound` for steady rain. The [Plasma soundscape](../../experiments/plasma-daylight/README.md#soundscape) uses the same renderer for OS and desktop Home. It needs a stereo output supporting 48 or 44.1 kHz signed 16-bit PCM. Home releases the stream after fading out on mute or minimize. The silent device probe `--audio-check --silent` checks Qt playback progress with zeroed samples.

For a listening comparison, start with `--ambient --midnight --rain --sound`. The default has no background drone. Try **one** of the following options per run.

| Option | What to listen for |
| --- | --- |
| `--hum` | Vesper, a suspended harmony with a stable bass and slow stereo movement. Try `--ambient --midnight --calm --hum --sound`, then replace `--calm` with `--rain`. |
| `--grain-air` | Tiny fragments of the wind stretched into an evolving hum. Also try it with `--calm`. |
| `--grain-rain` | Fleeting trails after some leaf impacts. Needs rain or a passing shower. |

Use the same flags with `--soundtrack` for a repeatable comparison. The base weather and the granular effect use separate random streams. All three listening studies are off by default.

**Warp Core study.** Listen on stereo headphones with `--home --midnight --calm --sound --gyro-solo --gyro-binaural --gyro-phase --gyro-resonance`. Quiet Core puts the crossing beat on F♯3. Add `--gyro-low` for Deep Core, which moves it to B2. Both use two quiet, steady notes underneath the moving pair. Leave out `--pulse-tour` to hear one turn every 24 seconds without acceleration. These voices are optional.

**Gyro’s sustained voice.** On stereo headphones try `--home --midnight --calm --pulse-tour --sound --gyro-solo --gyro-binaural`. Both ears receive a continuous tone. The relative phase follows the rings through six crossings per turn. Add `--gyro-low` for D3 (146.83 Hz) instead of F♯3 (185 Hz). Independently add `--gyro-phase` for soft, breathy upper harmonics. Use `--idle-tour` in place of `--home` to judge distance.

For speakers omit `--gyro-binaural`. This keeps a gentle shared pulse, since mixing the headphone channels together can cause cancellation. Replace `--gyro-solo` with `--gyro-pulse` to hear a quieter forest around Gyro. Vesper remains a separate study. Omit all Gyro flags to audition it with `--hum`.

The tour eases the rings from half speed to 3.5 times their usual speed at 12 seconds and back over the next 12. Omit `--pulse-tour` for the normal steady turn. The weather keeps its own pace.

Run the synthesizer checks from the repository root without a display or audio device.

```sh
c++ -std=c++17 -O2 apps/home-desktop/tests/garden_sound.cpp -o /tmp/garden-sound
/tmp/garden-sound
```

For a film, repeat the same timeline flags and frame rate with `--soundtrack` in place of `--film`. It writes stereo 48 kHz float PCM to stdout with a fixed seed for comparison. Live playback chooses a fresh seed. Both paths read the scene as it changes. [Capture example](../../experiments/plasma-garden/README.md#verify-and-capture).

## Shared device build

[Crux Garden OS](../../docs/projects/os/README.md#shared-native-home) compiles this same CMake target from the [device source archive](../../os/poc/README.md#rebuild-the-source-kit) with `HOME_DEVICE=ON`. Shared scene changes belong here or in [Plasma Garden](../../experiments/plasma-garden/README.md). Keep system power and session hooks in the device build. Its executable retains the name `gyro` for the update health service.

## Build

Start in the repository root with Node from .nvmrc, Python 3, Git, Bash, tar and patch. Use a clean scratch directory and Qt 6.8 or later with Quick Controls, OpenGL, Multimedia and Shader Tools. The build uses the pinned Plasma Native module and the [OS](../../os/poc/README.md) source kit as a base. Assembly adds the forest and a 30 Hz weather profile. Home synthesizes the stereo field during playback. Use Python 3.11 or 3.12 for the kit.

```sh
npm ci
out=$(mktemp -d)
python3 -m venv "$out/tools"
"$out/tools/bin/pip" install numpy==2.2.6
PATH="$out/tools/bin:$PATH" apps/home-desktop/source-kit "$out/kit"
cmake -G Ninja -S apps/home-desktop -B "$out/build" -DKIT="$out/kit/src" -DCMAKE_BUILD_TYPE=Release
cmake --build "$out/build" --target crux-home --parallel 4
```

Mac and Windows packaging uses Python 3.11+ and [pinned Qt sources and notices](../../experiments/home-audit/sources/README.md#packaged-notices-and-sources). Set `CRUX_QT_ARCHIVES` for an offline build.

- **macOS** · Set CMAKE_PREFIX_PATH to the Qt macos directory and add its bin folder to PATH. With ImageMagick and Xcode tools run `apps/home-desktop/package-mac "$out/build" "$out/installer"`. For a local development build copy Crux Garden Home into a scratch directory. The local build is ad hoc signed.
- **Fedora 44** · Install rpm-build, then run `(cd "$out/build" && cpack -G RPM)`. Install the RPM with DNF. The package uses system Qt. Launch Crux Garden Home from the desktop menu or run `crux-home`.
- **Windows x64** · Use the Linux-generated source kit with MSVC, Ninja, Qt and Inno Setup as shown in the [packaging workflow](../../.github/workflows/home-desktop.yml). The setup targets the current user. It installs the x64 Visual C++ release runtime DLLs [alongside the executable](https://learn.microsoft.com/en-us/cpp/windows/choosing-a-deployment-method). Rebuild and redistribute Home to update these private DLLs. Include them in the dependency review. Verify on Windows with OpenGL 3.3 support before sharing.

Use `--check-scene` to check embedded resources without a display. On an installed build run the executable with `--smoke-test` to exercise Home, conversation and return on a real graphics context. Add `--screenshots` in a writable scratch directory to save Home.png and Gyro.png. An exit code of zero means the interaction and Plasma checks passed. The test needs a display and working graphics drivers.

These are internal test packages. Public desktop distribution still needs signing, platform testing and a [dependency and source review](../../ROADMAP.md#qt-distribution-review).

## Standalone installer checks

The [build workflow](../../.github/workflows/home-desktop.yml) builds a shared source kit and packages four internal targets. Choose the artifact for your machine. GitHub sign-in is required and the files expire after seven days.

| Actions artifact | Package and automated checks |
| --- | --- |
| Home-preview-macos-15 | Apple Silicon DMG. Mount read-only, verify the ad hoc signature, architecture and Plasma plugin. |
| Home-preview-windows-2025 | Windows x64 setup. Build 0.1.0 and the candidate from the same revision with different executable versions. Install, upgrade, roll back and uninstall. Each install must match its setup version, registry entry and compiled executable hash, then pass the scene check. A separate job installs the candidate again and runs Home → Gyro → Home with [Mesa software OpenGL](check-graphics.ps1). The test driver stays on that runner. The app needs a working OpenGL 3.3 driver. The test samples the bright nucleus at both positions and checks the darker backdrop. Physical graphics drivers need separate testing. |
| Home-preview-ubuntu-24.04 | Fedora 44 x86-64 RPM built inside a Fedora container. Check architecture, install version 0.1.0, upgrade, then downgrade. Exercise the installed application under Xvfb at each step. |
| Home-preview-ubuntu-24.04-arm | The same installed test on native ARM64 for Fedora 44 aarch64. |

Windows setup uses the [imported x64 runtime DLLs](../../experiments/home-audit/windows_runtime.py) from Visual Studio. The package job checks every staged file against its installed copy. It records the runtime source, file version, size, SHA-256, signature status and signer in `windows-runtime.csv`. The OpenGL preview excludes DirectX compiler DLLs and Qt QML debugger plugins. Verify audio and graphics on a clean PC without development tools before releasing.

The platform artifacts include `payload.txt` for dependency review. It lists files in the mounted Mac bundle, the upgraded Windows installation or the Fedora RPM. Fedora also records the RPM requirements in `requires.txt`. Mac and Windows use Qt’s native platform plugins for PCM playback and exclude the FFmpeg plugin and libraries. Each job produces `qt-inventory.csv` from its own [Qt SDK records](../../experiments/home-audit/README.md). These lists do not establish licensing or source completeness.

Each package archive includes the source commit in `SOURCE` and the installer checksum in `SHA256SUMS`. After extraction, run `shasum -a 256 -c SHA256SUMS` on macOS or `sha256sum -c SHA256SUMS` on Fedora. In Windows PowerShell compare `Get-FileHash *.exe` to `Get-Content SHA256SUMS`. The hashes detect corruption. They do not authenticate a public release. Do not disable platform security to install these builds.

The combined Home-release artifact contains the prepared app source, checksums, Home.json and one installer per platform. Each CI run has a distinct 0.1.N version. Missing packages, mismatched revisions, different release channels and altered package bytes stop assembly. Run `python3 -B -m unittest discover -s apps/home-desktop` with Python 3.11 or later for the offline tests.

## Installing a published preview

These instructions apply once a **home-v0.1.N** prerelease is available on [GitHub](https://github.com/CruxGarden/crux-garden/releases). OS downloads are separate. Close Home before updating. Keep the previous installer.

- **Apple Silicon** — Open the notarized DMG and copy Crux Garden Home to Applications. Use your own `~/Applications` folder if testing the operator updater. Replace the previous copy at the same location.
- **Windows x64** — Open the signed Setup file and run the per-user installer again to upgrade. Use Windows Installed apps to remove it.
- **Fedora 44** — Choose x86_64 or aarch64 to match `uname -m`. Verify the package as below, then use `sudo dnf install ./filename.rpm` with the downloaded file. For a previous verified version use `sudo dnf downgrade ./filename.rpm`. These local RPMs use GitHub attestations. There is no DNF update repository.

## Operator update and recovery test

From a trusted checkout use Python 3.11+ with an authenticated [GitHub CLI](https://cli.github.com/manual/gh_attestation_verify). On Windows, use `py -3` in place of `python3`. Run as the desktop user. The Fedora install step asks for sudo. Avoid running two updates at once.

```sh
python3 apps/home-desktop/home_update.py download
python3 apps/home-desktop/home_update.py check
python3 apps/home-desktop/home_update.py update
python3 apps/home-desktop/home_update.py rollback
```

Choose one operation. Download writes the newest verified installer to the current directory for an initial installation. Check reports whether a later release exists. Update installs the newest release above the installed version. Rollback selects the nearest earlier published release. Both require network access. The utility verifies the manifest and installer against the designated main workflow, release commit, target, size and SHA-256. Before running Setup, the Windows utility checks its embedded version and Authenticode status. It also compares the installed program version with the registry. Fedora checks the RPM name, version and architecture before invoking DNF. A system-wide Mac installation must be updated manually. Automatic background updates and rollback after a later crash are still open work.

### Interrupted Mac update

Close Home before using the operator utility. It verifies the previous and requested versions and both apps’ signatures and Gatekeeper assessments. It then exchanges the two directory names atomically under `~/Applications`. The previous copy stays available until the launch test and installed version check pass. If either fails, the tool attempts to put the previous copy back. Unsupported filesystems fail without moving the working app.

If an interruption leaves `.crux-home-pending`, close Home and run this command from the trusted checkout.

```sh
python3 apps/home-desktop/home_update.py recover
```

This command checks the original bundle, restores it if the exchange happened and prints the location of the interrupted files retained for inspection. It does not download or install another version. It only applies to an unfinished exchange in this utility. If either directory was replaced or the trust check fails, keep both copies for review. Use `rollback` to select an earlier published release after a completed update.

The macOS workflow exercises the filesystem exchange and an abrupt child-process exit in temporary folders. Bundle fixtures simulate trust checks and app launch. Signed and notarized release-to-release recovery still needs testing on a separate Mac.

## Enabling publication

Keep `HOME_RELEASE_ENABLED` unset until [ADR 0103](../../docs/adr/0103-home-desktop-distribution.md) is satisfied. Configure a main-only `home-release` GitHub environment. For Apple, supply `MAC_CERT_P12` (base64), `MAC_CERT_PASSWORD`, `APPLE_ID`, `APPLE_TEAM_ID` and `APPLE_APP_SPECIFIC_PASSWORD`. For an exportable Windows publisher identity use `HOME_WINDOWS_PFX` (base64) and `HOME_WINDOWS_PASSWORD`. Never commit these values. For a hardware-backed key, integrate its signing service first.

After review, setting the repository variable `HOME_RELEASE_ENABLED` to `true` allows eligible pushes to main to publish attested GitHub prereleases. The switch does not start a build by itself. Dispatches and feature branches stay internal. Verify a pair of published previews on clean systems before promising update support.
