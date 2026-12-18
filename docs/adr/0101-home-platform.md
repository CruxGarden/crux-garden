# 0101 · Crux Garden Home platform

**December 12, 2026 · Product direction agreed. OS foundation pending validation.**

## Decision

Build the primary device interface in **Qt 6 Quick** with QML for presentation and C++ for native integration. Boot into Home on Wayland. Ship the complete system as **Crux Garden OS**, an open-source, image-based Linux distribution. Target official hardware, a documented set of compatible community computers and VMs. Keep application services portable.

Evaluate **Fedora Linux with bootc and OCI images** first. Compare a direct Fedora base with Universal Blue if it simplifies maintenance. Record the choice and evidence in the [OS plan](../projects/os/README.md) after OS-13. The current proposal gives the owner local command-line access and omits a bundled general-purpose desktop.

## Why this boundary

- **Device UI.** Native rendering gives us direct control of the display, shaders, input and animation budget while media and inference compete for resources. React in Electron would reuse web components but introduce a browser runtime on the console. Qt adds its own packaging, graphics qualification and accessibility work. Keep the WebGL study for comparison. This decision applies to Home on the device. It leaves browser clients and other desktop products independent.
- **Distribution.** A versioned hardware and service stack gives support a known deployment to test and recover. Three full-stack installers for Linux, Windows and macOS would multiply driver, startup and update combinations. Owning an OS instead requires security updates, release testing, licensing review, recovery and owner documentation.
- **Ownership.** Keep the build recipe public and user data independent of the deployed image. A person should be able to maintain their computer even if our distribution service goes away. Preserve a path back to a known-good system.

## Evidence and limits

The December 17 [local navigation experiment](../../apps/home-desktop/README.md#local-garden-navigation) keeps rendering, input, transitions and visit history in Qt. Its private child process hosts the existing local API and alone opens the isolated database. A route names an identity and an optional placement. The owner resolves membership afresh and returns a bounded projection. Qt never executes code supplied by a record. The development transport does not decide how clients authenticate or how an OS image will host the service.

[Native Gyro](../../apps/gyro/native/README.md) demonstrates Qt Quick. The separate [native Plasma study](https://github.com/CruxGarden/plasma-ui/tree/09ecfb73c589634b108802287496139591a5b886/plasma-native) explores QML materials. Neither implements the Home shell.

In the [M3 Pro comparison](https://github.com/CruxGarden/plasma-ui/blob/09ecfb73c589634b108802287496139591a5b886/plasma-native/PERFORMANCE.md), the synthetic Qt Metal fixture used 43–58% less process CPU time than Electron WebGL2 at 60 updates per second. Mean elapsed frame time was 8–10% lower at 1080p and **42% higher** in the heavy 720p case. These are different workloads from a Linux device running Home. Metal was the Mac benchmark backend. Linux backend selection, GPU savings and minimum hardware remain open.

Revisit the choice if the [Home acceptance tests](../projects/home/README.md#first-implementation) show sustained frame stalls, unacceptable power use or inaccessible controls, or if we cannot maintain and recover the proposed OS safely.
