# 0106 · Personal devices and browser imports

**December 18, 2026 · Local preview.** Extends [one Home installation](0104-home-installation.md). The Qt app still owns the process lifetime. The installed service serves the built React client on loopback and uses one SQLite owner for Qt, web and paired edits. Sharing is initially off.

## Personal phones

The authenticated local Devices panel creates an invitation for one of the owner's own devices. The owner chooses a private IPv4 interface and grants library reads or reads plus folder and Note creation, Note editing and tag changes. Organizing files requires a second explicit choice when issuing the invitation. Existing devices keep their previous rights. This is the current personal owner scope. Shared member accounts and remote internet access remain separate work. Never use an owner invitation for a guest. A local name identifies the device for revocation.

The [listener](../../apps/home-desktop/garden-view/devices.cjs) binds that address only. A two-minute, single-use invitation contains the endpoint, a SHA-256 certificate pin and random enrollment credential. Transfer it privately. Each native client verifies the pinned TLS certificate before sending its credential and refuses redirects. Pairing exchanges the invitation for a distinct device token. The phone stores it in iOS Keychain or Android Keystore-backed encrypted preferences. The owner persists a token digest, device name, permission, address, port and private TLS identity in paired-devices.json with restricted creation permissions. Treat backups as sensitive. On restoration, remove this file from the closed restored profile before first launch. Otherwise an old backup may reactivate revoked devices. A changed address or expired certificate requires disconnecting and pairing again.

The phone can read the paged shelf and Atlas. The compact Atlas projection includes parents, direct links, a page of children and metadata. An edit grant permits create, edit and tag commands. An additional organize grant enables the paged destination picker, rename, move, Trash and restore. The Trash endpoint returns recoverable names and placement IDs only. A device cannot permanently delete, upload, access the unbounded library route, manage peers or send native commands. Never forward desktop browser tokens, provider credentials, SQLite files or filesystem paths. Check revisions before writing. Never automatically retry a conflicting draft. Revoking the last device stops the listener. Stop all devices before moving to an untrusted network. A network address alone cannot identify a trusted LAN.

## Imports

Native drops send local file URLs to the existing review and copy workflow. A browser has no native path capability. After confirmation it sends a bounded manifest and the selected bytes to the authenticated loopback endpoint. The owner streams them to an exclusive temporary directory, validates relative paths and lengths, and imports through the same engine. Normal completion or handled failure removes the temporary files. Browser staging requires additional free disk space. Prefer the desktop review for large transfers, interrupted work and recovery. After unexpected process termination check the import status and review before repeating a drop.

## Alternatives and limits

Exposing the browser listener would also expose administrative routes. A second mobile database would add conflict resolution before we need offline authoring. This preview instead keeps a single live owner. Production still needs physical-device tests, platform signing and permissions, independent review, credential rotation and recovery, and household-specific grants before sharing outside the owner's own devices.
