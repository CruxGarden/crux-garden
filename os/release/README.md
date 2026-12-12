# Crux Garden OS releases

[GitHub Releases](https://github.com/CruxGarden/crux-garden/releases) is the version catalog. An annotated tag such as `os-v0.1.0-alpha.1` identifies a source revision and reviewed checksums. Its release notes link directly to two offline installer ISOs on `https://iso.crux.garden/<tag>/`. Each file retains the original installer firmware and the complete embedded OS. There is no download split, VM runner or network install step.

[Install and verify an image](../poc/INSTALL.md) · [Build details](../poc/README.md) · [Direct Qt preview](../../apps/home-desktop/README.md)

## Build and qualify

1. Run [Build OS candidates](../../.github/workflows/os-build.yml) manually after it reaches the default branch, or push a unique `os-build-*` tag. Relevant changes on codex branches also exercise it. Two isolated x86-64 KVM builders start from the pinned Fedora Cloud image. One compiles for ARM64 via emulation. No AWS access is required. The guest runs the OS build, QML smoke test and media checks. The host verifies the exported digest.
2. Download and extract the two seven-day Actions artifacts into separate `installer-x86_64` and `installer-arm64` folders under a scratch directory. Each contains the ISO, digest, RPM inventory and source kit. Copy the unmodified GPLv3 and LGPLv3 texts into the scratch root as `GPL-3.0.txt` and `LGPL-3.0.txt`. Preserve exact source inputs for each release.
3. Check the digests. Install those exact ISOs offline to fresh virtual disks and remove the optical drive. Check reboot, Home and Gyro on each architecture. Record results, limitations and candidate commit in the notes. Never use a rebuilt candidate's digest as proof of a different file. Packages and timestamps can change between builds.
4. From the source revision used for the build, prepare the release in a new folder outside Git. Python 3.11 or newer is required. The preparation command compares source kits, validates the input hashes and creates the versioned names, package source links and tracked checksums. Review the dependency list and source availability for this build. Write the notes using [the first release](os-v0.1.0-alpha.1/notes.md) as the template. Keep only source, notes and manifests in Git.

```sh
tag=os-v0.1.0-alpha.2  # example only
python3 -B os/release/prepare.py "$tag" "$scratch" "$scratch/upload"
python3 -B os/release/test_release.py
```

## Promote a tested candidate

Run the upload only with release authorization. Use the AWS CLI with a profile for the Crux Garden account and support for `s3 cp --no-overwrite`. The public CDN serves versioned files as soon as they are staged. No production credentials are kept in GitHub Actions. Use a fresh tag for every change. Do not replace existing downloads or move tags.

```sh
python3 os/release/publish.py "$tag" --stage "$scratch/upload"
python3 os/release/publish.py "$tag"
git add "os/release/$tag"
git diff --cached --check
git commit -m "Record tested installers for $tag"
git push origin HEAD
git tag -a "$tag" -m "Crux Garden OS ${tag#os-v}"
git push origin "refs/tags/$tag"
```

[Publish OS preview](../../.github/workflows/os-release.yml) checks the tag and downloads every byte of both installers and the supporting files from the public hostname. Any checksum mismatch stops publication. Only numbered alpha, beta or rc tags are accepted. GitHub receives the prerelease, checksums, notices, package lists and Home source archive. The two large installers stay on the CDN. Confirm the actual GitHub release and links after the job completes. A failed upload or draft is incomplete. Investigate before retrying the same job.

**First release.** The two full installers were produced in local Fedora builders using the [original recipe](../poc/README.md) before automation. The x86-64 installation passed on KVM and the ARM64 installation passed on Parallels 27. Their hashes come from these tested files. Fresh CI builds are separate candidates. A smaller VM-only experiment removed some temporary installer firmware. It was excluded from release.

## Download infrastructure

[CloudFormation](downloads.yml) defines the dedicated `crux-garden-iso` stack in us-east-1. Supply the existing public zone ID as HostedZoneId and the ACM certificate covering iso.crux.garden as CertificateArn. Review a change set before changes. The versioned S3 bucket has public access blocked. CloudFront's signed origin requests allow read access only under release prefixes. The distribution accepts HTTPS downloads and byte ranges. Public traffic and storage can incur AWS charges. Monitor usage and retain the original files and corresponding sources. Changes to DNS or the origin can break every historical link.

## Sources and notices

Home and Plasma Native use MIT-licensed project code. The release includes a source kit with the generated scene, Plasma sources, build recipe, licenses and font notices. See also [Plasma UI at the pinned revision](https://github.com/CruxGarden/plasma-ui/tree/09ecfb73c589634b108802287496139591a5b886). The UI dynamically links system Qt libraries. The licenses of bundled Fedora packages, firmware, fonts and Qt apply independently. See each installed package's files in `/usr/share/licenses`, the release GPLv3 and LGPLv3 texts and the [Qt distribution review](../../ROADMAP.md#qt-distribution-review).

The package tables link the installed RPMs to version-specific source RPMs in Fedora's build system. The original installation environment comes from [Fedora 44 Everything](https://download.fedoraproject.org/pub/fedora/linux/releases/44/Everything/). See [Fedora source packages](https://dl.fedoraproject.org/pub/fedora/linux/releases/44/Everything/source/) and the Fedora legal notice on the ISO. Preserve access to corresponding source and patches. Report broken source links to the project. A package index alone does not establish distribution compliance.

The demo has no vendor lock on rebuilding. To test an interface-compatible Qt replacement, rebuild the runtime with the replacement RPMs in the [dependency layer](../poc/Containerfile.deps), reproduce the [installer build](../poc/README.md) and install to a fresh test VM. Keep modified builds separate from official digests. This unsigned alpha does not establish readiness for commercial hardware.
