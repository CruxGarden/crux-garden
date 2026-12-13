# From a code change to a download

Start with [GitHub Releases](https://github.com/CruxGarden/crux-garden/releases) for public downloads. For an OS preview, follow the four image links in its description. [Choose and verify an image](os/preview.md) before writing it. An Actions artifact is a short-lived test build.

Before promotion check the [dependency review](dependency-review.md) for the exact channel. The desktop packages and the complete OS image have different redistribution requirements.

## Example · Changing how Gyro moves in Home

1. Change the renderer in `apps/home-desktop/main.cpp` on a `codex/` branch and push. This file starts the OS and standalone Home workflows. Review the tests, downloaded candidates and [changes in the PR](https://github.com/CruxGarden/crux-garden/pull/2). There is no public release at this point.
2. Review before merging. **Merging this change into main authorizes the automated OS preview path.** The workflows build again from the main revision. A squash merge has its own commit. Review that revision and run number in [Build OS candidates](https://github.com/CruxGarden/crux-garden/actions/workflows/os-build.yml).
3. The [OS workflow](../../.github/workflows/os-build.yml) checks the two architectures, both ISO and direct-disk builds, and the update and trust tests. The [publisher](../../os/release/preview.py) verifies the inputs, signs the checksums and update feed, uploads versioned files and verifies full downloads from the CDN. It creates a GitHub prerelease and advances the signed update feed last.
4. [Verify public OS downloads](../../.github/workflows/public-preview.yml) independently checks the published commit and run number after a successful main build. This is a read-only check after publication. A failure leaves the release in place. Check the tag, CDN and feed before retrying. Follow the [recovery procedure](../../os/release/README.md#signed-previews-from-main).
5. New users can download the images. Installed 0.2 previews check after startup and roughly twice daily while online. They stage an update automatically and apply it at restart. [Rollback and recovery](os/preview.md#home-and-recovery) cover the previous deployment.

## Which product ships?

| Product | What a relevant push to main does |
| --- | --- |
| [Crux Garden OS](../../.github/workflows/os-build.yml) | Publishes a signed preview after checks pass. The tag is `os-v0.2.0-alpha.N`, where N is the OS workflow run number. Numbers can skip. **A manual OS build on main can also publish.** |
| [Standalone Home](../../.github/workflows/home-desktop.yml) | Builds and tests Mac, Windows and Fedora packages. Public prereleases require the separate Home switch, signing and [release checks](../adr/0103-home-desktop-distribution.md). Mac notarization and Windows publisher signing remain required. Fedora has its own promotion below. |
| [Crux Garden Installer](../../.github/workflows/os-installer.yml) | Tests the helper that prepares OS media. It produces Fedora RPM candidates. Mac and Windows build checks do not publish end-user packages. The [Windows setup check](../../apps/os-installer/check-windows.ps1) exercises the installed app in test mode. The helper reads the signed OS feed, so each OS release does not require a new helper. |

## Test one design on several screens

Use the three workflow runs for the same commit. Compare the complete commit hash, including the working branch. A passing workflow for another commit is insufficient.

| Workflow | Candidate to use after success |
| --- | --- |
| Native Home preview | Download the matching Home-preview package or Home-release bundle. Check SOURCE and SHA256SUMS. Run [the screen tour](../../experiments/plasma-daylight/README.md#compare-screens). |
| Check OS installer | Read the final summary or Installer-report-N. Match the package and checksum to the Mac, Windows or Fedora artifact there. The report also identifies the source kit and captured frames. The helper always offers the published signed OS. |
| Build OS candidates | For an isolated evaluation VM, use installer-x86_64 or installer-arm64 and the corresponding SHA256SUMS file. The x86 disk travels with its ISO. The ARM disk has its own disk-arm64 artifact. Use the matching DISK-SHA256SUMS. |

Check the revision against GitHub and verify checksums before launching any candidate. These temporary checksums detect mismatches within a build. They do not provide a publisher signature. Keep candidate installs on disposable test systems. Do not bypass platform trust warnings or write a candidate to an everyday drive. Check [public download instructions](os/preview.md) before sharing releases.

Each workflow's `on.push.paths` list determines which files start it. For example, editing only `apps/os-installer/Main.qml` runs the helper workflow. Changing only this guide publishes nothing. No manual tag is needed for the 0.2 OS channel. The older [tag workflow](../../.github/workflows/os-release.yml) belongs to the historical release procedure.

## Promote tested Fedora RPMs

After both desktop workflows succeed on the same main push, an authorized maintainer can run [Publish tested Fedora previews](../../.github/workflows/fedora-preview.yml) on main. Supply the **run IDs** from the two Actions URLs while their artifacts still exist. Both source kits and the package artifacts expire after seven days. The workflow checks the revision, workflow identities, package versions, names, architectures and digests. It publishes only the four Fedora 44 RPMs, their scene source kits and supporting metadata under a separate `fedora-preview-N` tag. The source checkout at the tag includes the Installer code.

GitHub attests the promotion, which verifies the attestations before publication. [Users verify the RPMs before running DNF](../../tools/distribution/fedora-notes.md). This manual preview path is independent of the multi-platform updater, the OS channel and the Home release switch. The protected Mac and Windows distribution paths still require their own signing and dependency review.

## Verify a published Fedora preview

From a trusted checkout with an authenticated GitHub CLI, curl and Python 3.11+, choose a new directory for the [verified download](../../tools/distribution/verify_fedora.py).

```sh
python3 -B tools/distribution/verify_fedora.py ./fedora-verified
```

The default selects the highest numbered public Fedora preview. Add `--tag fedora-preview-1` for a specific release. All eight files must pass attestation verification against the tagged main commit and promotion workflow. Both architectures must have matching versions per product. The tool checks the complete manifest before moving the files into place. It leaves installation to the [Fedora instructions](../../tools/distribution/fedora-notes.md).

The [public check](../../.github/workflows/public-fedora.yml) repeats this after a successful promotion. It uses the exact release number and commit. Each native runner gives a disposable Fedora 44 container read-only access to the downloads. The [install test](../../tools/distribution/check-fedora-installed) exercises Home, Gyro and Installer as an ordinary user under a virtual display. No drives, signing keys or host profiles enter the container. Check the three screenshots per architecture in the workflow artifacts within seven days.

[First public test](https://github.com/CruxGarden/crux-garden/actions/runs/49145760836) · Both native runners verified all eight public assets for `fedora-preview-1` at `f3d42ab`. Home 0.1.23 and Installer 0.1.6 installed together, rendered all three screens and uninstalled on each architecture. The first ARM attempt stalled while fetching Fedora metadata. The check now retries metadata separately before starting any installation transaction.

## Check the live version

From a trusted checkout with macOS or Linux, Python 3.11+, curl and OpenSSL, run the following commands. No release credentials are needed.

```sh
python3 -B os/test_verify_public.py
python3 -B os/verify_public.py
```

To check one release, add `--expect-commit FULL_MAIN_SHA --expect-run N`. Use the main OS build's number and full commit, even if other changes have landed since. For example, alpha.7 came from run 7 at `e2d14853a55e4d509a17a70c0ea11de196f6aeb5`.

The [checker](../../os/verify_public.py) compares the signed channel, Git tag, public release, GitHub and CDN checksum files and all four image links. It requests 64 bytes per image. That confirms the downloads respond. A complete image still needs its own checksum check. Physical installs and boot tests are separate.

## Apple signing and notarization

Use a dedicated macOS release machine. [Home](../../apps/home-desktop/with-developer-id) and [Installer](../../apps/os-installer/README.md) support a temporary signing keychain. Build with Developer ID Application, hardened runtime and Apple timestamps. Verify that the signed packages contain the expected assets, attribution and licenses before submission. Do not commit certificates, signing passwords or Apple credentials.

Set `APPLE_TEAM_ID` to the expected developer team. Run the following checks on the actual signed disk images. The [notarization helper](../../tools/distribution/notarize-mac) mounts each image read-only and verifies its signature, the app identifier and the nested code. The Apple Silicon check requires the expected team signature on every Mach-O binary. It checks for a timestamp and hardened runtime on every architecture slice, including the second slice of universal Qt frameworks. Without a profile the commands stop before submission.

```sh
tools/distribution/notarize-mac Home ./Crux-Garden-Home.dmg
tools/distribution/notarize-mac Installer ./Crux-Garden-Installer.dmg
```

### Resume an interrupted Apple submission

For an authorized candidate on a release Mac, add `--profile NAME` to use an existing [notarytool Keychain profile](https://developer.apple.com/documentation/security/customizing-the-notarization-workflow). Use Python 3.11 or later. Keep each signed DMG in its own private release directory outside the checkout. Keep its filename and directory unchanged until the submission completes.

The [local helper](../../tools/distribution/notary.py) reserves a directory beside the image, such as `Crux-Garden-Home.dmg.notary/`. It records the product, team and SHA-256, saves Apple's submission ID and then waits up to 20 minutes. The receipt omits the Keychain profile and its credentials.

- **Timeout after receiving an ID** — Repeat the same command. The helper checks the candidate, then waits for the saved submission. A different product, team or file digest stops recovery.
- **No receipt** — An interrupted upload may have reached Apple. Inspect `xcrun notarytool history --keychain-profile NAME` and reconcile the submission manually. Preserve the directory. The helper refuses another upload when the result is unknown.
- **Rejected** — Inspect `xcrun notarytool log ID --keychain-profile NAME`. Keep the evidence and prepare a corrected build in a new directory.
- **Accepted** — The helper staples a temporary copy, verifies the ticket, Developer ID signature and timestamp, and checks Gatekeeper. Only then does it save the DMG inside the receipt directory and print its SHA-256. The original stays unchanged. A retry never overwrites a completed copy.

Verify a quarantined copy of the **stapled output** on an independent Mac before publishing. The [distribution review](../adr/0103-home-desktop-distribution.md) includes separate source, notice and trust checks. These recovery steps apply to the local Keychain helper. Hosted Home builds still use a separate signing job.

Run `python3 -B -m unittest discover -s tools/distribution` for offline tests. The tests simulate Apple's responses. Actual acceptance, stapling and Gatekeeper checks on the final ticket still need a configured account.
