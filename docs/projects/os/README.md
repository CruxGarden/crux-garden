# Crux Garden OS

[Linux compatibility and downloads](../linux.md)

[Install from USB on a new PC](first-install.md) · [Signed previews and recovery](preview.md) · [Signed preview guide (PDF)](Crux-Garden-OS-Signed-Preview.pdf) · [Original alpha USB and VM guide](install.md) · [Two-page PDF](Crux-Garden-OS-Installation-Guide.pdf)

[Current releases](https://github.com/CruxGarden/crux-garden/releases) · [Trust and recovery](../../adr/0102-os-preview-trust.md)

**Use a release newer than 0.2.0-alpha.5 for fresh installs.** On an existing alpha.5 direct disk use the [one-time boot fix](preview.md#existing-alpha5-direct-disks) before upgrading. Home still uses scripted content.

### Shared native Home

The [interactive evaluation guide](../../../experiments/plasma-daylight/README.md#try-the-demo) covers Home, Library, Apps, sample chats, lighting and testing on different screens. On this branch both OS image types and all standalone Home targets embed the same scene. The download assistant has the same visual treatment and keeps its separate trust checks. The public releases below predate these changes.

Both the OS and standalone installers compile [Home](../../../apps/home-desktop/main.cpp) using one [source kit builder](../../../apps/home-desktop/source-kit). The device flag adds the fullscreen Cage session, system menu, power controls, frame timing and first-frame marker for rollback. Desktop packages omit the OS controls. Both display the living forest, Gyro and weather and open muted. The signed alpha.7 images below predate this integration.

The [OS workflow](../../../.github/workflows/os-build.yml) prepares the kit once for both architectures. Shared renderer, scene and audio changes also trigger the [standalone workflow](../../../.github/workflows/home-desktop.yml). Each workflow keeps its own release version and signing policy. Only the main OS workflow advances the OS preview channel. A standalone app update never updates the OS.

On a `codex/` branch, include `[test-tv-install]` in the push's final commit message to build only x86-64 and run the [offline installation test](../../../.github/workflows/os-boot.yml) on that ISO. The virtual TV must reach the call window from Welcome, reject an invalid invitation, return to Home and restart. This checks the installed controls without a network or media devices. Use `[test-install]` for both architectures. It takes precedence if both markers appear. Neither branch test publishes a release.

For a local rebuild, [assemble the source kit](../../../os/poc/README.md#rebuild-the-source-kit) and use the [same guest script as CI](../../../os/release/README.md#signed-previews-from-main) in a fresh Fedora VM. It can fetch the pinned Fedora base from Fedora's own registry if Quay drops the manifest.

At `15bd0d8`, [both installer and disk builds](https://github.com/CruxGarden/crux-garden/actions/runs/49122481047) and [all four standalone packages](https://github.com/CruxGarden/crux-garden/actions/runs/49122481092) passed. The installed application in each OS image checked its embedded assets and cancelled a simulated restart. The x86 builder also rendered Home, entered Gyro, returned and checked the first-frame marker. A boot from these new images and testing on physical hardware remain open.

### 0.2.0-alpha.12 verification

[Living Plasma Garden](https://github.com/CruxGarden/crux-garden/releases/tag/os-v0.2.0-alpha.12) includes Gyro, the flowers, local daylight, weather and idle exploration. [Build 12](https://github.com/CruxGarden/crux-garden/actions/runs/49137340811) verified all four full downloads. The public checker confirmed both signed manifests, the tag, the main commit and all four image links. The native Installer authenticated this release. The published source kit matched the device session and Home code at `f3d42ab`. The earlier boot and rollback results below apply to their original builds.

### 0.2.0-alpha.7 verification

[Download the corrected preview](https://github.com/CruxGarden/crux-garden/releases/tag/os-v0.2.0-alpha.7). [Candidate checks](https://github.com/CruxGarden/crux-garden/actions/runs/49056210191) and the [main build and publication](https://github.com/CruxGarden/crux-garden/actions/runs/49058948752) passed. The tag, signed feed and commit `e2d1485` matched. Verified both signed OCI manifest digests, all nine supporting assets and public byte ranges on all four images. The publisher checked each full download. Independently downloaded and verified both raw disk files.

On x86-64 KVM, a fresh alpha.7 disk booted Home and Gyro with the extra automount masked, the update timer active and no failed units. A separate corrected alpha.5 VM upgraded through the public channel using the normal update service started manually. After restart the booted digest matched the signed target. Health confirmed it. Manual rollback returned to alpha.5, preserved the two test files, retained the sequence floor at 7 and did not immediately reinstall the rolled-back build. The four installation exercises below used alpha.5. The physical hardware trial is deferred.

### 0.2.0-alpha.5 verification

- The [candidate run](https://github.com/CruxGarden/crux-garden/actions/runs/49048493475) passed before squash. The [separate main build](https://github.com/CruxGarden/crux-garden/actions/runs/49050801120) at `c250bdf` signed checksums and the update feed through KMS. Independent checks matched the public tag, commit and signed channel, both OCI manifest digests, all nine GitHub assets and the four full CDN downloads.
- Booted both published compressed disks after decompression. Each prompted for the local owner password and opened Home. The x86-64 KVM guest also entered Gyro and shut down from the system menu. The ARM64 machine used full CPU emulation and software rendering. It took minutes to draw Home. Do not use it as a hardware performance estimate.
- The x86-64 ISO installed offline from emulated USB to an empty 40 GiB virtual disk. After removing USB, it booted Home, entered Gyro and reported sequence 5 with an active timer and zero failed units.
- The ARM64 ISO also installed offline from emulated USB to an empty 40 GiB virtual disk. A QEMU virt machine with UEFI exposed Anaconda on its serial console. After removing installation media, the normal VirtIO display showed Home. The direct ARM64 disk also reached the scripted Gyro Listening view.
- An online x86-64 lab disk automatically staged the signed feed after 16 minutes. The timer reused 65 of 70 layers. The first restart exposed a GPT automount competing with the OSTree bind mount on the direct disk. The OS remained on the prior deployment. With `boot.automount` masked, the same disk kept its OSTree mount past the idle timeout, staged the same signed digest via the update service and finalized after another two minutes idle. Home and health checks passed, both test files survived and the installed sequence was 5.
- The [recovery exercise](../../../os/release/README.md#december-12--kvm-recovery-exercise) used an intentionally broken local deployment. Recovery depends on reaching systemd. Test physical hardware, bootloader fallback, signing-key rotation and Secure Boot before stable distribution.

**Plan · December 12, 2026.** Build an open-source Linux distribution for [Home](../home/README.md) on official devices, qualified community computers and VMs. The [Home installer POC](../../../os/poc/README.md) passed offline installation on x86-64 and ARM64 UEFI VMs. [Try Crux Garden](../../../os/poc/TRY.md) covers the desktop apps, browser and USB runners. The [OS-13 test](../../../os/tests/bootc/README.md) passed offline staging, reboot and manual rollback with synthetic data on x86-64 KVM. The 0.2 preview adds signed updates and health-based rollback. [Physical trials](first-install.md) remain open.

## Foundation to evaluate

Use Fedora Linux with `bootc` as the first candidate. Build the operating system from version-controlled inputs and distribute it as a versioned OCI image. An installer ISO gets the system onto a disk. Subsequent image deployments update the installed system. A QCOW2 disk lets testers run it in a VM.

Compare the direct Fedora base with Universal Blue where useful. Record the source, version and digest, build process, required firmware, licensing and redistribution constraints, rebuild cost and ability to maintain the result independently. Factor the [Fedora release lifecycle](https://docs.fedoraproject.org/en-US/releases/lifecycle/) into staffing. Budget for regular security rebuilds and rehearsed major upgrades before upstream support ends. See the [platform decision](../../adr/0101-home-platform.md).

## What an owner would see

**MVP proposal.** Power on directly into the graphical Qt Quick Home session. Omit a general-purpose desktop from the standard image. Normal setup, updates, backup and recovery should be usable from Home without shell commands.

Give the owner a documented way to connect a keyboard, switch to a local text console, authenticate with a Linux account and return to Home. Test this with the graphical shell healthy and after a crash. Keep guest access separate and require deliberate elevation for administrative actions. Document that operating system administrators can access data beyond household app permissions. Choose exact keys and account provisioning during the prototype.

An owner who wants KDE or GNOME could build a derived image with desktop packages and a session launcher. With bootc, a [switch to a different image](https://bootc.dev/bootc/man/bootc-switch.8.html) changes the source of future updates. Test the new image in a VM, reboot into it and verify the route back to the official image. The custom image maintainer would need to keep it updated. This is a proposed customization path. A desktop installer and live session switching are outside the current MVP proposal.

## Who owns what

- **Operating System** delivers boot, the compositor, drivers, images, update and recovery mechanisms and persistent storage. Keep these independently maintainable by the owner.
- **System Management** delivers the running services and graphical workflows for provisioning, health, updates, backup, recovery and power. Keep the existing [SYS-10 installation work](https://app.plane.so/cruxgarden/projects/83a65bb2-334e-4513-a44b-a39f5d0e9ca7/issues/800860da-cc05-4697-b105-4690e9d32066) connected to the OS deliverable.
- **Home and local services** keep profiles, credentials, databases, household files and saves on writable storage independent of the OS deployment. Document schema compatibility before migration. A [bootc rollback](https://bootc.dev/bootc/bootc-upgrades.7.html) selects a previous deployment. Restoring data requires its own verified backup and restore procedure.

## Development image

Follow the step numbers. The issue IDs are stable references to the [OS backlog](https://app.plane.so/cruxgarden/projects/b53083cc-0d8f-44a2-a4d2-11ed65a45941/issues/). The checks below describe intended outcomes and can be read offline.

| Step | Item | Evidence required to proceed |
| --- | --- | --- |
| 01 | [OS-13](https://app.plane.so/cruxgarden/projects/b53083cc-0d8f-44a2-a4d2-11ed65a45941/issues/e05b4f6c-cd1d-4fa5-bcf4-3a0f09b29f0e) | Build a minimal image from a pinned recipe. Boot and reboot a disposable VM, demonstrate owner access, try an update and rollback, and record the base comparison and adoption decision. |
| 02 | [OS-6](https://app.plane.so/cruxgarden/projects/b53083cc-0d8f-44a2-a4d2-11ed65a45941/issues/53b8a9ec-b8f3-46fa-b30a-24bbcd2bdc26) | Put test profiles, secrets, databases, saves and files on persistent storage. Compare content and permissions after upgrades and rollback. Test schema compatibility and independent backup restoration. |
| 03 | [OS-1](https://app.plane.so/cruxgarden/projects/b53083cc-0d8f-44a2-a4d2-11ed65a45941/issues/be172954-99bf-4a13-9c13-a40d737f2f81) | Automate OCI builds and installer ISO generation. Rebuild from recorded inputs, publish versioned manifests and checksums, and boot the generated ISO. |
| 04 | [OS-3](https://app.plane.so/cruxgarden/projects/b53083cc-0d8f-44a2-a4d2-11ed65a45941/issues/6cc5de4f-9069-40eb-8068-f596b5965ae3) | Qualify the standard image on integrated graphics. Record kernel, firmware, drivers, display, audio, input and networking, plus the community support boundary. |
| 05 | [OS-2](https://app.plane.so/cruxgarden/projects/b53083cc-0d8f-44a2-a4d2-11ed65a45941/issues/c0a11d4a-d9d9-4d65-a037-bd43abcc813e) | Boot through branding into Wayland and the real Qt Home console. Start supervised local services. Test owner console access, startup failure, shell restart and recovery while services remain available. |
| 06 | [OS-4](https://app.plane.so/cruxgarden/projects/b53083cc-0d8f-44a2-a4d2-11ed65a45941/issues/8d440ffc-b3ae-4bfa-9b15-9a981ff446f1) | Validate a separate NVIDIA image including the RTX 5080. Check driver compatibility, display, playback and inference under load. |
| 07 | [OS-5](https://app.plane.so/cruxgarden/projects/b53083cc-0d8f-44a2-a4d2-11ed65a45941/issues/2d3e6275-be2b-4e92-8412-ed7a4ab53bde) | Deploy an update, interrupt a download and roll back a completed deployment. Verify current Garden data and service compatibility on both versions. Rehearse a Fedora release upgrade. |
| 08 | [OS-8](https://app.plane.so/cruxgarden/projects/b53083cc-0d8f-44a2-a4d2-11ed65a45941/issues/c696a18f-9e79-4aa4-b445-9df29a7658d0) | Simulate a broken deployment and an unbootable default. Recover to a known-good system without erasing the Garden. Record a recovery path independent of Home. |
| 09 | [OS-9](https://app.plane.so/cruxgarden/projects/b53083cc-0d8f-44a2-a4d2-11ed65a45941/issues/77f30b6d-53b8-4afe-8a78-e9516cafcc34) | Distribute a clean QCOW2 image. Verify fresh boot, unique machine identity, storage, networking and updates on documented VM configurations. |
| 10 | [OS-7](https://app.plane.so/cruxgarden/projects/b53083cc-0d8f-44a2-a4d2-11ed65a45941/issues/97909df9-0538-41fe-8482-0f8dff2b1682) | Have an independent tester verify checksums and install the released USB installer on dedicated test disks for standard and NVIDIA hardware. Publish the development downloads, manifests, checksums, supported hardware and known issues. |

**First deliverable.** For OS-13, hand another developer the recipe, exact build and VM commands, host and guest versions, image digest, boot logs, checks before and after rollback and a written go or no-go decision. Use synthetic data. A successful VM boot alone cannot qualify physical hardware.

## Production follow-up

| Order | Item | Outcome |
| --- | --- | --- |
| A | [OS-10](https://app.plane.so/cruxgarden/projects/b53083cc-0d8f-44a2-a4d2-11ed65a45941/issues/d38399f0-c01d-439d-b940-3b8b6bd76822) | Sign releases and verify Secure Boot, key rotation and recovery. |
| B | [OS-11](https://app.plane.so/cruxgarden/projects/b53083cc-0d8f-44a2-a4d2-11ed65a45941/issues/28cf8abb-9834-452c-bc7e-afb39623b2ad) | Establish upstream tracking, patch cadence, licensing, redistribution and end-of-support policy. |
| C | [OS-12](https://app.plane.so/cruxgarden/projects/b53083cc-0d8f-44a2-a4d2-11ed65a45941/issues/943fe8eb-0d4e-4c11-924a-fb6fbfda709a) | After A and B, validate repeatable factory provisioning with unique device identity and a clean first boot. |

## Device candidate

The December 12 x86-64 test image (SHA-256 `be37190d152751a450c0b6917fbdf6ff266ba2a8024fbc021e4df32e952b230b`) passed media verification, emulated USB installation, Home, Gyro, confirmed restart, second boot, confirmed shutdown and disk check in KVM. The build checks for RadeonSI, Zink and the NVK library and driver manifest. Real hardware and proprietary NVIDIA drivers remain untested.

Press **F8** to toggle renderer, pixel dimensions, Qt frame swaps per second and the 95th percentile of swap intervals in the last two-second window. These are app timings, not measured display presentation. The panel identified llvmpipe at 1280 × 720 on the unaccelerated guest. Press **F12** or click the sliders by the clock. Choose with arrows and Enter, or click. Restart and power off require a second choice defaulting to Cancel. Escape backs out. Requests use the local session's standard permissions.

These controls apply to the device candidate. The desktop kit and alpha.1 remain unchanged. Finish the OS install, trust and update work first. Desktop distribution should reuse release verification, versioning, update and recovery patterns where applicable.
