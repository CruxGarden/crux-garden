# 0102 · OS preview distribution and rollback

**December 12, 2026 · Preview only.** Continue evaluating Fedora bootc under [0101](0101-home-platform.md). Finish the OS installation and update cycle before further desktop work.

## Decision

Use a single numbered **preview** channel. Changes to OS inputs on main build both architectures. The [workflow](../../.github/workflows/os-build.yml) assigns the release sequence from the workflow run number and bakes it into each image. Preserve that counter when changing workflows. Both matrix jobs and release checks must succeed. Branches build candidates without signing permission.

GitHub carries the tag, release links, manifests, licenses and source kit. Serve installers, persistent disk images and content-addressed OCI blobs through the dedicated download distribution. Upload versioned objects conditionally, verify the release downloads and publish the prerelease before advancing the channel with a conditional write. S3 versioning can help operators investigate a bad channel promotion. Never move tags or replace old release bytes.

An asymmetric AWS KMS key signs SHA256SUMS and the update metadata with RSA-3072 PKCS#1 v1.5 and SHA-256. An IAM role uses [GitHub OIDC](https://docs.github.com/en/actions/how-tos/secure-your-work/security-harden-deployments/oidc-in-aws) and accepts only this repository's main branch. The role cannot export signing key material or delete releases. The role, bucket and key identifiers are public configuration. A compromise of main, signing administration or the build supply chain remains significant. Review workflow and trust changes as release-critical code.

## Installed system

The immutable OS contains a public key and sequence floor. A systemd timer checks the signed feed, validates platform and version, downloads only missing or changed blobs and verifies their hashes and sizes. Reconstruct a local OCI layout and expose it at the installer source path only while staging. The [client](../../os/poc/update/crux_update.py) verifies content before handing it to bootc. Bootc reports an unverified local transport because the trust check happens outside it. Use the client for managed updates.

The running deployment stays active until the next normal restart. If the first boot health check times out, select only the recorded previous deployment and reboot once. Preserve the highest attempted sequence after rollback. The local administrator can pause checks, check manually, inspect state or request the previous deployment. Data survives a rollback, so applications must support reading newer data or provide a tested restoration path.

**December 20 · Home service readiness.** The forest can animate even if the local API failed. [Home](../../os/poc/HomeStartup.h) now waits for the UI to accept a navigation page from the local API and swap a frame. It creates an empty marker in the volatile runtime directory for its own process ID and withdraws it on service failure. The updater checks for the same live console process and marker twice, two seconds apart, within the existing three minutes. It ignores the earlier unqualified marker. This covers startup only. Test profile compatibility and recovery separately on each upgrade.

**December 21 · Update compatibility.** The [publisher](../../os/release/preview.py) and [device](../../os/poc/update/crux_update.py) now use the same limits before reading image metadata and fetching layers. Require a manifest up to 1 MiB, a configuration up to 8 MiB and 1–512 layers of at most 4 GiB each, totaling less than 8 GiB. Check the Linux architecture and the [package inventory](../../os/release/prepare.py) against the target before signing. A pending update takes priority over another download. The one-time health check waits up to 30 seconds for the updater lock before it reads the latest state.

## Limits and alternatives

A checksum by itself cannot authenticate a download. Avoid embedding a private key in CI secrets or trusting the CDN alone. A public container registry with independent image verification remains an option. Content-addressed storage lets this trial reuse the existing download service. The first update can download a full image. Retaining shared blobs consumes disk and cloud storage.

Before stable distribution, rehearse signing-key replacement and revocation, protect releases against feed freeze and first-install downgrade, review source and redistribution obligations, qualify Secure Boot and test bootloader-level fallback. The first-boot service cannot recover an unbootable kernel, or an update that disables that service. It cannot detect a wrong-looking but rendering scene. Physical x86 and ARM compatibility needs a tested model list.
