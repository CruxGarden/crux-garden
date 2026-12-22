# 0112 · TV game and media clients

**December 22, 2026 · Feature branch trial**

## Decision

A TV release needs a usable path from the couch to playback, a game or an article and back to Home. Keep the [Qt shell](0101-home-platform.md) running as Cage’s primary client. Home can play supported originals and display local Wikipedia results itself. Use external clients for game libraries and Jellyfin. QR codes remain optional shopping links.

The [local catalog](../../apps/home-desktop/garden-view/home.cjs) supplies the choices. The [native handoff](../../apps/home-desktop/garden-view/AppHandoff.h) checks the role, catalog, active TV session and system installation. Only a deliberate action in Home launches a client. An import, paired connection or Gyro suggestion never runs a binary. [Client IDs and arguments](../../apps/home-desktop/garden-view/TvClients.h) are fixed. Only installed Steam and GOG titles in the offered list qualify. Re-read the approved cache before starting a title and reject a changed selection. Never run game paths or launch arguments from a manifest.

Use the owner’s system Flatpak installations. The [session](../../os/poc/session) runs under the TV account. Pass display, audio, session bus and locale settings to the client without copying Home’s private environment. Reset inherited Flatpak filesystem grants, including access to the host home directory. No blanket Garden sharing follows a launch. This does not isolate network access, peripherals, portal choices, existing application data or signed-in accounts between viewers. Review client permissions and the [library grant boundary](0111-home-media-libraries.md) separately. A controlled folder integration on TV is still needed.

Track the process until exit, preserve the pane and restore focus. Never kill a client to implement Back. Some clients minimize, redirect to another instance or outlive a game. A full exit is the currently supported return path. A system-level return action that preserves play, reliable recovery from a hung launcher and owner-approved installation from the TV are open work.

## Alternatives and release checks

Bundling storefronts would choose licensing, updates and accounts for the owner. Invoking arbitrary executable paths or browser handlers would allow imported content to change what runs. Replacing Home with a game would lose the session and interrupt local services.

Use the [TV test steps](../../os/poc/README.md#optional-game-and-media-clients-on-tv). [Unit fixtures](../../apps/home-desktop/tests/TvClientsCheck.cpp) and the [installed scene](../../apps/home-desktop/tests/CompanionCheck.inc) can verify discovery, key handling and missing-client behavior without a personal library. Before release, test on a booted console with an owned title, a working server, HDMI, a remote and a controller. Record client and hardware versions, sign-in method, save persistence, Back, full exit, missing apps and crash recovery. Never infer ARM game compatibility from an ARM OS build.
