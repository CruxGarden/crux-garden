# 0111 · Read-only libraries for local players

**December 22, 2026 · Desktop trial**

## Decision

Keep the [Home service](0104-home-installation.md) as the only reader of the private [object store](0105-home-storage.md) on behalf of media apps. An owner can explicitly grant a consumer selected types of current and future originals under one Files folder. Each grant has a separate local endpoint. The application registry defines allowed MIME types. Opening an app, importing media, assigning tags or asking Gyro to search does not grant access.

The importer records supported media types on the Crux and its original file entry after checking the extension and container signature. A recognized container can still contain codecs a particular player cannot decode. The service checks the actual bytes when opening a file and handles older originals without rewriting them. Atlas displays the recorded type in Meta. A live membership check must reach the granted folder and the owner's Files root. Membership in a search or collection alone is insufficient.

Serve a read-only WebDAV subset on loopback. Each consumer gets its own random capability URL, stable port and profile-scoped grant. Only the local native control channel manages them. The URL is a secret. Anyone on that computer who obtains it can use it, including a process with access to local mount details. This is a single-user desktop trial. Do not treat the label as proof of the caller's identity or expose these addresses on a LAN.

The temporary SQLite name index is rebuilt in pages when the Files revision changes. Serve only matching originals under Music, Videos, Games or Archives, flattening the names with a stable per-Crux suffix. Read packed files in memory and seek larger originals in bounded chunks. Live reads rely on import-time integrity verification and file-size checks so seeking does not hash the whole movie. Closing Home or withdrawing a grant stops the endpoint. The macOS helper manages a private read-only mount outside the profile. Third-party caches and already delivered data remain outside Home's control.

Jellyfin subtitle access requires explicit video and subtitle grants together. Pair one text track with a unique video in the same folder and recheck both before serving. RetroArch and Kiwix use independent grants and mount points. Only expose recognized single-file cartridge images or ZIM editions respectively. No automatic core, game or server execution follows an import.

## Alternatives and limits

- Independent exports consume extra storage and stop following changes. Keep them for deliberate offline copies and separately selected subtitle tracks.
- Hard links and symlinks could let another application damage an immutable object. Neither represents objects packed into SQLite.
- A managed Jellyfin server, OS service account and automatic scan notifications are separate decisions. The current trial needs a local mount and the player's own scan schedule. Use a private library with appropriate viewer permissions. Only expose personal footage where external metadata lookup is disabled.

See the [setup and integration check](../../apps/home-desktop/README.md#live-media-libraries).
