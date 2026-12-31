# Crux Garden OS releases

[GitHub Releases](https://github.com/CruxGarden/crux-garden/releases) is the version catalog. An annotated tag such as `os-v0.1.0-alpha.1` identifies a source revision and reviewed checksums. Its release notes link directly to two offline installer ISOs on `https://iso.crux.garden/<tag>/`. Each file retains the original installer firmware and the complete embedded OS. There is no download split, VM runner or network install step.

[Install and verify an image](../poc/INSTALL.md) · [Build details](../poc/README.md) · [Direct Qt preview](../../apps/home-desktop/README.md)

## Test the Fedora package without making an installer

For a manual [Build OS candidates](../../.github/workflows/os-build.yml) run, select the feature branch and **packages**. Confirm that the branch includes this mode before dispatch. If the selector is missing, do not start the older installer workflow. The package check rejects main and tags. The source job shares only the source archive. Native x86-64 and ARM64 jobs run with read-only repository permissions and upload no binaries.

The [package check](check-fedora-home) needs an unprivileged Linux runner with rootless Podman, subordinate user and group IDs, Python 3 and the device source kit. It downloads Fedora 44 dependencies into disposable containers. It compiles the device app offline and tests a separate runtime with the device package list, the installed service and the TV account. The [installed checks](../poc/check-image) use generated media and simulated providers. The compiler container supplies the silent WebM clip so the runtime cannot depend on the build tools.

Only count a pass after both native jobs finish. These containers do not boot. They cannot demonstrate firmware compatibility, a successful installation, physical Wi-Fi, real model performance or cloud sign-in. The [offline tests](test_fedora_home.py) substitute the container commands to test the script itself.

## Test installed Home in disposable VMs

On a `codex/` branch, `[test-tv-install]` requests only the x86-64 TV journey. When only the [offline test files](tv_recheck.py) or handoff and roadmap changed, CI can reuse a recent installer from this branch. The build log names its run. The test still verifies origin and checksum, installs onto a fresh disk and boots offline. Add `[fresh-tv]` to force a rebuild. Changes to the software always require a fresh build.

For a new candidate on a `codex/` branch, include `[test-install]` in the commit message of a push that triggers [Build OS candidates](../../.github/workflows/os-build.yml). Once both installers are built, the same workflow tests them in separate offline VMs using the current run ID. This opt-in does not publish anything or change release behavior on main.

Use [Test installed Home](../../.github/workflows/os-boot.yml) with the numeric run ID of a trusted **Build OS candidates** run in this repository. Both installer artifacts must still be available. Use a checkout with the same [installer answers](../poc/home.ks). Each job verifies the ISO checksum, starts a networkless UEFI guest and checks the actual installer screen. The [VM harness](test-installed-home) accepts only a regular ISO file. It generates a private 64 GiB virtual disk. The only writable disk exposed to the guest is the test disk.

On x86-64 the test reads the virtual display and sends keyboard input. On ARM64 the QEMU virt installer runs on the serial console. The test uses a private Unix socket for that console and reports only fixed progress labels. Both paths choose free space and Standard Partition on the single blank test disk. Both disk boots must still respond on the graphical display. A disk this size exercises a separate home partition. On bootc, the real path is `/var/home`. The installer masks a duplicate `home.mount` on systems where `/home` is a symlink. Without that change GPT discovery could trigger emergency mode.

After installation the test disconnects the ISO and boots twice in separate QEMU processes. On a fresh disk, use the remote keypad to create a disposable profile and confirm its PIN. The welcome guide must appear. On the second boot, the same profile must be selected and locked. Enter the test PIN using the keypad again. Open the F12 menu on each boot. On x86-64, simulated remote keys open **Visit family → Call directly → Open TV calls**. The installed helper must reach **Direct visit → Enter direct code**, reject an invalid first digit and return to the launcher on Back. On both architectures the test then opens **Connect TVs** and backs out of the permission prompt without enabling the service. The VM has no network adapter, microphone or camera. This checks the installed menus and keypad only. The [separate call test](../poc/visit/README.md#check-two-tvs) uses synthetic devices. Test older ISOs using their matching checkout. Inspect the screenshot artifacts and any failed OCR checks. This test does not exercise administrator creation, direct-write images, physical hardware or Secure Boot. If ARM emulation cannot reach the installer, repeat the same steps in a matching UEFI virtual machine and record the exact tested hash separately.

Run `python3 -IB os/release/test_installed_home.py` with Python 3.11 or later to check the harness using simulated VM responses. This cannot qualify an image.

## Build and qualify

1. To make installation media, explicitly select **installers** in [Build OS candidates](../../.github/workflows/os-build.yml) or push a unique `os-build-*` tag. Relevant changes on codex branches also exercise it. Two isolated x86-64 KVM builders start from the pinned Fedora Cloud image. One compiles for ARM64 via emulation. No AWS access is required for the builds. The guest runs the OS build, QML smoke test and media checks. The host verifies the exported digest.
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

### Website download selection

The public Downloads panel verifies the signature on `os-vpreview/channel.json` with the OS preview key. It looks for a complete published Fedora release on GitHub when showing RPMs. The test index `testing/latest.json` is independent of both channels. The site constructs download URLs itself. Each product and OS architecture can advance separately. If a request fails, the page retains known working links.

To publish an approved unsigned test, verify all packages and, for an ISO, install on a blank disk and boot twice without the media. Use a new versioned prefix in this stack. Upload only the reviewed set, including sources, notices, `TESTING.txt` and `SHA256SUMS`. The final publication step checks the public bytes against the same flat directory and advances the index without rebuilding the website.

```sh
# Python 3.11+, current boto3, curl, and the authorized ISO publisher profile
# product is home, installer, x86_64 or arm64
# number is N for package version 0.1.N or the original OS build run ID
python3 tools/distribution/promote_tests.py "$product" "$number" "$staged" --publish-approved
```

Omit the flag to verify without writing. Upload tools that have already compared every byte through CloudFront can provide their trusted local JSON receipt instead of a directory. Each array entry contains `url`, `bytes` and lowercase `sha256`. Never accept a receipt supplied by the build or a remote user. The index write is conditional on its previous ETag. After a conflict, check what was promoted and rerun only if still appropriate. Leave failed uploads unlisted.

## Sources and notices

### OpenH264 in the OS image

The signed alpha.12 [x86_64](https://iso.crux.garden/os-v0.2.0-alpha.12/packages-x86_64.tsv) and [ARM64](https://iso.crux.garden/os-v0.2.0-alpha.12/packages-arm64.tsv) inventories both list openh264 2.6.0-3.fc44. The BSD license covers the code. [Cisco's binary terms](https://www.openh264.org/BINARY_LICENSE.txt) condition its AVC patent coverage on separate end-user delivery and other requirements. Do not assume that coverage for a preloaded image. Have counsel assess existing distribution and any independent rights. Preserve signed historical artifacts and recovery paths pending that decision.

The [shared image recipe](../poc/Containerfile.deps) selects [Fedora 44's noopenh264](https://packages.fedoraproject.org/pkgs/noopenh264/noopenh264/fedora-44.html) to satisfy the library dependency without encoding or decoding H.264. Home's ambient effects use PCM. This decision does not change the owner's repositories. The release step also rejects any subpackage built from the openh264 source RPM. Before promotion verify both candidate package lists contain the stub, inspect the installer environment separately and test Home, PCM playback and updating. A future H.264 feature requires its own review.

### Source delivery

Home and Plasma Native use MIT-licensed project code. The release includes a source kit with the generated scene, Plasma sources, build recipe, licenses and font notices. See also [Plasma UI at the pinned revision](https://github.com/CruxGarden/plasma-ui/tree/09ecfb73c589634b108802287496139591a5b886). The UI dynamically links system Qt libraries. The licenses of bundled Fedora packages, firmware, fonts and Qt apply independently. See each installed package's files in `/usr/share/licenses`, the release GPLv3 and LGPLv3 texts and the [Qt distribution review](../../ROADMAP.md#qt-distribution-review).

The package tables link the installed RPMs to version-specific source RPMs in Fedora's build system. The original installation environment comes from [Fedora 44 Everything](https://download.fedoraproject.org/pub/fedora/linux/releases/44/Everything/). See [Fedora source packages](https://dl.fedoraproject.org/pub/fedora/linux/releases/44/Everything/source/) and the Fedora legal notice on the ISO. Preserve access to corresponding source and patches. Report broken source links to the project. A package index alone does not establish distribution compliance.

The demo has no vendor lock on rebuilding. To test an interface-compatible Qt replacement, rebuild the runtime with the replacement RPMs in the [dependency layer](../poc/Containerfile.deps), reproduce the [installer build](../poc/README.md) and install to a fresh test VM. Keep modified builds separate from official digests. This unsigned alpha does not establish readiness for commercial hardware.

## Signed previews from main

The [disposable Fedora builder](build-guest) tries Fedora's registry for the exact pinned bootc digests before Quay. Quay can expire an old manifest when its daily tag moves. If neither registry serves the reviewed digest, stop and review new architecture pins together. Never fall back to a floating base tag. For a manual build in a fresh Fedora 44 VM, run `os/release/build-guest x86_64` or `os/release/build-guest arm64` as root from the extracted device source kit. This installs builder dependencies and writes configuration inside the VM.

For version 0.2 use [the main workflow](../../.github/workflows/os-build.yml), [installation instructions](../../docs/projects/os/preview.md) and [ADR 0102](../../docs/adr/0102-os-preview-trust.md). The manual 0.1 procedure above is historical. Do not use it to update the signed channel. Branch pushes build candidates, and relevant pushes to main or a manual main dispatch build and publish. Keep both architectures together.

- Run `os/poc/check`, `python3 -B os/release/test_release.py` and `python3 -B os/release/test_preview.py`. The release runner also needs AWS CLI v2, GitHub CLI, OpenSSL and bsdtar. The pinned Fedora VM builds produce both ISOs and the compressed x86-64 disk. A separate native ARM64 runner verifies the ARM64 ISO checksum, imports its OCI payload and builds the second compressed disk. User-mode emulation cannot enter the mount namespace required by bootc.
- The dedicated us-east-1 stack `crux-os-trust` uses [signing.yml](signing.yml) and the Bucket output from `crux-garden-iso`. Keep [public identifiers](preview.json) aligned with the deployed stack. Verify the DER fingerprint before changing [the public key](../poc/preview.pem). Swapping a signing key alone strands earlier clients.
- Sequence numbers are the build workflow's monotonically increasing run numbers. A branch run can leave a gap. Release promotion uses immutable S3 puts, full public download verification, a GitHub prerelease and a conditional channel update in that order. A failed job can leave unpublished staged files. Check S3 object checksums, GitHub release state and the current channel before retrying. If bytes changed, use a fresh main workflow run and a new sequence.
- On a bad rollout, pause the workflow, ship the previous known-good code as a higher sequence after verification and leave older signatures intact. Never advertise a lower number. On a machine use `sudo crux-update rollback` if the prior image is healthy. An owner should retain a separate backup and installer.
- Inspect `journalctl -b -u crux-update.service -u crux-health.service`, `systemctl list-timers crux-update.timer` and `sudo crux-update status`. The installed preview checks at startup and about twice daily. A writable staging cache lives in /var/lib/crux-os. Keep at least 6 GiB free for staging. The read-only live runner skips the timer.

### Test an upgrade before publication

The [upgrade job](../../.github/workflows/os-upgrade.yml) runs on an unprivileged x86 KVM runner before the main publisher gets AWS credentials. It installs the digest-pinned December 23 test image (sequence 210) on a disposable virtual disk. It then loads the new ISO as a read-only source for the installed updater. This exercises a real bootc transaction without attaching the guest to a network. A one-use key and file transport exist only inside the test process. The installed trust key is unchanged. After shutdown, a new QEMU process boots the same disk without the ISO. The test requires the new sequence, the previous deployment in the rollback slot, a retained Home profile marker, first-boot health confirmation and a response to F12. The marker is a persistence check, not a full household restore test.

Edits to the harness on a feature branch replay the two pinned test images (210 to 392). Keep both test URLs available until the baseline fixtures are deliberately replaced. Main always tests its own candidate. After promotion run [the public check](../verify_public.py) for the actual production signature and download links.

For a preview explicitly approved with incomplete cloud sign-ins, include `[preview-local-imports]` in the main commit message. Missing IDs produce a build warning and the unavailable services are listed in the release notes. Supplied IDs must always validate. Other main releases still require both IDs.

For disk images above 5 GB the publisher sends checksummed parts, then completes with `If-None-Match: *`. The publisher role can only start or abort multipart uploads for versioned preview images. A retry verifies any existing object's full SHA-256 before accepting it.

### December 12 · KVM recovery exercise

The 20 GiB sparse x86-64 disk built from bootc passed partition and compression checks, first-boot password creation, local administrator login and reboot on four virtual CPUs with 8 GiB of RAM. The active timer and first-frame marker were present. The health test used an ephemeral RSA test key and an offline file transport in a disposable guest. The installed updater's signature checks, blob cache, deployment code and boot health service ran in the guest. Production key material stayed separate.

Sequence 2 added a marker. After reboot the marker appeared, health confirmed the deployment and there were no failed units. Sequence 3 replaced the Home executable with a non-executable fixture. The three-minute health timeout triggered a rollback and reboot into sequence 2. The guest retained test writes from both deployments, recorded the failed digest, rejected a second attempt at sequence 3 and reported zero failed units. A post-shutdown qcow2 check passed. This does not cover networking, real hardware or failure before systemd.
