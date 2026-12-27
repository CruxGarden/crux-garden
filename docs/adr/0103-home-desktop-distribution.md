# 0103 · Standalone Home preview distribution

**December 12, 2026 · Proposed for public previews.** Packaging is under test. Public release remains disabled pending the checks below.

Home is a native Qt application using the prepared TV scene from [0101](0101-home-platform.md). A desktop installation must never install an OS image, join the [OS update channel](0102-os-preview-trust.md) or require an OS signing credential.

## Release identity

Use the [Home workflow](../../.github/workflows/home-desktop.yml) run number for the patch component of 0.1.N. A local build defaults to 0.1.0. Preserve the workflow counter. A candidate may leave gaps in the sequence. Build all targets from one shared source kit and require the revision, version, channel, asset name, size and checksum to agree. Test with a disposable profile before promotion.

Branch, dispatch and default main builds produce seven-day internal artifacts. Only a push to main with the explicit release switch can publish a Home prerelease. Protect the home-release environment for main only. Keep credentials in that environment. A publication creates a fresh home-v0.1.N tag. Never move an existing tag or overwrite assets. On a partial failure inspect any draft or orphan tag, then fix forward with a new build. The desktop prerelease must not replace the default GitHub release.

## Trust and recovery

Sign the Mac bundle from the inside out with Developer ID, hardened runtime and timestamps. Sign the disk image, submit it to Apple, staple the ticket and check Gatekeeper. Sign the Windows program, Plasma plugin, installer and uninstaller with a timestamped publisher signature. Package Fedora against system Qt. The current RPM trust path is a GitHub build attestation verified before DNF, without an embedded RPM signature or signed DNF repository.

Attest the versioned installers, shared source, manifest and checksums using the release workflow identity. A checksum alone cannot authenticate a download. The [operator utility](../../apps/home-desktop/home_update.py) checks provenance for both manifest and installer against the tag commit, main ref, repository and workflow before installation. It refuses a downgrade except on an explicit rollback. GitHub, protected main, release administration and the build supply chain are trusted. The tool needs network access for rollback and does not protect against a compromised publisher.

Do not treat an interactive command-line test as unattended end-user updating. Test a pair of public previews and actual recovery with independent machines before adding automatic checks, a user-visible deferral option, cached recovery and automatic fallback. Retain the previous working version until the new one starts successfully. Keep user data outside the application bundle.

## Public release gates

1. Review all deployed Qt, multimedia, codec and other dependencies, exact corresponding source and notices under [the distribution review](../../ROADMAP.md#qt-distribution-review). The app source archive includes the prepared scene and Plasma source. It omits external Qt and FFmpeg source. Do not enable publishing until the remaining source and notice obligations are covered.
2. Configure the protected environment and establish Apple notarization and Windows publisher signing. A non-exportable Windows key requires a signing provider integration in place of the PFX path.
3. Verify the packaged graphics path on Windows, platform trust on clean systems, and attestation verification with the actual release identity. Keep release authorization separate from a merge. The approval switch is an operator control, not a substitute for these checks.

[Apple code signing](https://developer.apple.com/documentation/xcode/creating-distribution-signed-code-for-the-mac) · [Notarization](https://developer.apple.com/documentation/security/customizing-the-notarization-workflow) · [SignTool](https://learn.microsoft.com/en-us/windows/win32/seccrypto/signtool) · [GitHub attestation verification](https://cli.github.com/manual/gh_attestation_verify)

## December 13 · Fedora preview promotion

Daniel requested public downloads for each ready platform. Promote the Fedora 44 system-library RPMs independently of the four-platform Home channel. Require both native architectures for both applications, matching successful pushes to main and GitHub provenance for the promoted files. Use a dedicated [manual workflow](../../.github/workflows/fedora-preview.yml) and tag namespace. This keeps the multi-platform manifest complete, lets Fedora supply Qt and avoids posting unnotarized or unsigned Mac and Windows installers. The [verification guide](../../tools/distribution/fedora-notes.md) covers this channel. The Home updater ignores Fedora-only tags.

## December 21 · Explicit standalone test distribution

Daniel approved permanent, publicly accessible unsigned testing downloads for **Home 0.1.153 only** after the four installed-package jobs, Windows rendering and the combined checksum check passed. Seven-day Actions links expire and require a GitHub account. Use the existing Crux Garden CDN for the [test files and notices](https://iso.crux.garden/testing/home/0.1.153/TESTING.txt). The [bucket policy](../../os/release/downloads.yml) allows CloudFront reads of the authorized version directory. Keep the bucket private. Use new paths for new versions and never replace existing downloads.

The manifest preserves the original internal channel. This exception confers no signing, notarization, dependency clearance or updater eligibility. Keep the main release switch off until the release gates above pass. The separate USB writer has no such exception.

Daniel also approved the [Intel Mac build](https://iso.crux.garden/testing/home/0.1.153/intel/TESTING.txt) as a fifth unsigned test download. Keep its evidence and checksum separate from the original four-package manifest. The local Intel build uses the same source kit, Qt 6.9.3 notices and Qt source archives. All 101 Mach-O files include x86-64 with a minimum version no higher than macOS 12. Rosetta tests exercised the mounted DMG, including restarting the local service, Atlas, file imports, document reading, chat with a test server and tag review. Physical Intel machines and older macOS versions remain unverified.
