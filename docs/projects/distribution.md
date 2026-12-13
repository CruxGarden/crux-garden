# From a code change to a download

Start with [GitHub Releases](https://github.com/CruxGarden/crux-garden/releases) for public downloads. For an OS preview, follow the four image links in its description. [Choose and verify an image](os/preview.md) before writing it. An Actions artifact is a short-lived test build.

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
| [Crux Garden Installer](../../.github/workflows/os-installer.yml) | Tests the helper that prepares OS media. It produces Fedora RPM candidates. Mac and Windows build checks do not publish end-user packages. The helper reads the signed OS feed, so each OS release does not require a new helper. |

Each workflow's `on.push.paths` list determines which files start it. For example, editing only `apps/os-installer/Main.qml` runs the helper workflow. Changing only this guide publishes nothing. No manual tag is needed for the 0.2 OS channel. The older [tag workflow](../../.github/workflows/os-release.yml) belongs to the historical release procedure.

## Promote tested Fedora RPMs

After both desktop workflows succeed on the same main push, an authorized maintainer can run [Publish tested Fedora previews](../../.github/workflows/fedora-preview.yml) on main. Supply the **run IDs** from the two Actions URLs while their artifacts still exist. Installer inputs expire after one day. The workflow checks the revision, workflow identities, package versions, names, architectures and digests. It publishes only the four Fedora 44 RPMs, their scene source kits and supporting metadata under a separate `fedora-preview-N` tag. The source checkout at the tag includes the Installer code.

GitHub attests the promotion, which verifies the attestations before publication. [Users verify the RPMs before running DNF](../../tools/distribution/fedora-notes.md). This manual preview path is independent of the multi-platform updater, the OS channel and the Home release switch. The protected Mac and Windows distribution paths still require their own signing and dependency review.

## Check the live version

From a trusted checkout with macOS or Linux, Python 3.11+, curl and OpenSSL, run the following commands. No release credentials are needed.

```sh
python3 -B os/test_verify_public.py
python3 -B os/verify_public.py
```

To check one release, add `--expect-commit FULL_MAIN_SHA --expect-run N`. Use the main OS build's number and full commit, even if other changes have landed since. For example, alpha.7 came from run 7 at `e2d14853a55e4d509a17a70c0ea11de196f6aeb5`.

The [checker](../../os/verify_public.py) compares the signed channel, Git tag, public release, GitHub and CDN checksum files and all four image links. It requests 64 bytes per image. That confirms the downloads respond. A complete image still needs its own checksum check. Physical installs and boot tests are separate.
