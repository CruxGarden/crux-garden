# 0112 · TV game and media clients

**December 22, 2026 · Feature branch trial**

## Decision

A TV release needs a usable path from the couch to playback, a game or an article and back to Home. Keep the [Qt shell](0101-home-platform.md) running as Cage’s primary client. Home can play supported originals and display local Wikipedia results itself. Use external clients for game libraries and Jellyfin. QR codes remain optional shopping links.

The [local catalog](../../apps/home-desktop/garden-view/home.cjs) supplies the choices. The [native handoff](../../apps/home-desktop/garden-view/AppHandoff.h) checks the role, catalog, active TV session and system installation. Only a deliberate action in Home launches a client. An import, paired connection or Gyro suggestion never runs a binary. [Client IDs and arguments](../../apps/home-desktop/garden-view/TvClients.h) are fixed. Only installed Steam and GOG titles in the offered list qualify. Re-read the approved cache before starting a title and reject a changed selection. Never run game paths or launch arguments from a manifest.

Use the owner’s system Flatpak installations. The [session](../../os/poc/session) runs under the TV account. Pass display, audio, session bus and locale settings to the client without copying Home’s private environment. Reset inherited Flatpak filesystem grants, including access to the host home directory. No blanket Garden sharing follows a launch. This does not isolate network access, peripherals, portal choices, existing application data or signed-in accounts between viewers. Review client permissions and the [library grant boundary](0111-home-media-libraries.md) separately. A controlled folder integration on TV is still needed.

Track one client until exit and retain the pane and selection. Back never kills a client. The TV [Guide handler](../../apps/home-desktop/navigation/LinuxGamepad.h) accepts a fresh gamepad Guide press during play. Ordinary navigation remains local to the focused window. No device grab, privileged daemon or global keyboard capture. The game may also see Guide.

Before launch a [short-lived helper](../../apps/home-desktop/navigation/tv-focus/focus.c) identifies the unique active Home window on the single-seat Cage display. It uses the [Wayland protocol](../../apps/home-desktop/navigation/tv-focus/wlr-foreign-toplevel-management-unstable-v1.xml) to switch between that window and the last active non-Home surface. This is window history on the shared TV, not proof of which process owns a window or permission to grant access to a library. No titles, identifiers or arbitrary commands cross the pipe. [Qt](../../apps/home-desktop/garden-view/TvFocus.h) offers Resume only after observed activation. If the window disappears, clear Resume. If observation fails, still allow launch and explain the full-exit fallback. Never restart a game to resume it.

Some clients minimize, redirect to another instance or outlive a launcher. The trial follows the launcher lifetime. Switching windows cannot guarantee a paused game, a save, or recovery of a hung client. Those cases, controller conflicts, TV remotes and controller-only owner authentication still need work.

## Single installation approval

The [administrator command](../../os/poc/approve-client) holds a resolved system Flatpak transaction for one fresh stable client and its required new dependencies. The owner configures the signing keys, reviews the source, refs, commits, sizes and permissions on a separate console and authorizes one offer. No persistent privileged service or password entry in Home. Existing app updates and additional remotes require separate owner action.

For three minutes any process under the shared TV user can accept this exact offer. The [TV client](../../apps/home-desktop/garden-view/TvApproval.h) and helper verify local peer identities. An offer is consumed once and the helper rechecks the source and transaction before continuing. Home checks deployment before presenting a separate Open action. Home cannot supply commands, package IDs or download URLs. Pairing, Files access and Gyro confer no approval rights. The [Fedora fixture](../../os/poc/tests/tv-install/check) uses a private signed repository with inert payloads.

## Controller pairing

Use [BlueZ](https://bluez.github.io/) on the OS and keep discovery, pairing and reconnect controls inside the [TV settings](../../os/poc/README.md#pair-a-controller). The desktop app uses its host’s pairing UI. Device administration is local to the console. A Files or household grant provides no pairing method. The [input reader](../../apps/home-desktop/navigation/LinuxGamepad.h) checks udev joystick metadata as well as the usual links, verifies the live device and never changes input permissions. Check connection, usable controls in Home and in-game support separately. The local button test consumes mapped input only while Home has focus. Its temporary per-connection identifier separates observations from different pads. It makes no claim that a controller corresponds to a particular BlueZ record. No recording, persistent identifier or global input capture.

## Alternatives and release checks

Bundling storefronts would choose licensing, updates and accounts for the owner. Invoking arbitrary executable paths or browser handlers would allow imported content to change what runs. Replacing Home with a game would lose the session and interrupt local services.

Use the [isolated focus tests](../../os/poc/tests/tv-focus/check) for Qt, Wayland and Xwayland, then follow the [TV test steps](../../os/poc/README.md#optional-game-and-media-clients-on-tv). [Unit fixtures](../../apps/home-desktop/tests/TvClientsCheck.cpp) and the [installed scene](../../apps/home-desktop/tests/CompanionCheck.inc) can verify discovery, key handling and missing-client behavior without a personal library. Before release, test on a booted console with an owned title, a working server, HDMI, a remote and a controller. Record client and hardware versions, sign-in method, save persistence, Back, full exit, missing apps and crash recovery. Never infer ARM game compatibility from an ARM OS build.
