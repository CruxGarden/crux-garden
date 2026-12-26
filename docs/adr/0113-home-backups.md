# 0113 · Home backups and account access

**December 23, 2026 · Personal desktop trial**

## Decision

**December 25 · Recheck external storage before publishing.** After readback, walk the encrypted inventory again and compare the observed chunk identities, sizes and timestamps. Yield every 128 entries and honor Stop. A changed or missing part prevents a new recovery date. Existing dates remain listed. This avoids reading the entire media collection twice. Metadata-preserving corruption and changes after the final check still require restore verification. See [drive tests](../../apps/home-desktop/garden-view/home-backup.test.cjs).

**December 23 · Lost cloud receipt.** A connection reset after an immutable upload or snapshot commit can leave Home uncertain whether the service stored it. The [client](../../apps/home-desktop/garden-view/home-account.cjs) retries the same request up to three times using the original identifier. Keep refresh token rotation outside this retry loop and stop on quota refusal. The [account fixture](../../apps/home-desktop/garden-view/home-account.test.cjs) loses a receipt and returns the original snapshot on retry.

**December 23 · Drive fills during backup.** If writing or flushing a new encrypted object fails, clean up the temporary file only if the path still identifies the file we opened. Check its identity after writing because exFAT can assign a different one on the first write. [Retry tests](../../apps/home-desktop/garden-view/home-backup.test.cjs) verify a replacement survives, no partial snapshot appears and a retry can reuse complete objects and restore the original bytes on a drive without hard links.

**December 23 · Stop daily backups.** When a scheduled transfer starts just before Stop, allow that copy to finish. Both successful completion and a disconnected drive must leave scheduling off. The [test](../../apps/home-desktop/garden-view/home-protection.test.cjs) runs the scheduled callback before submitting Stop and checks for both a new daily timer and an hourly retry.

The [Home owner](../../apps/home-desktop/garden-view/home.cjs) prepares one recoverable profile. An owner may choose a mounted folder without an account or sign in to store encrypted snapshots on crux.garden. Each destination has an independent recovery phrase. The local browser handles review, progress, account usage and recovery. Neither a paired Files grant nor a Gyro instruction can choose a path, authorize backup or read account usage. The TV session needs a trusted owner flow before enabling any of these operations.

## Snapshot boundary

An isolated [worker](../../apps/home-desktop/garden-view/home-vault-worker.cjs) uses the SQLite online backup API. It copies the graph first and then the object pack. This depends on [immutable content](0105-home-storage.md) being durable before graph publication. Revisit this protocol before introducing concurrent garbage collection. Only graph-referenced loose objects enter the archive. The pack can include extra bytes. Allow local working space for private database copies and compaction. A process crash can leave temporary copies behind.

[Profile checks](../../apps/home-desktop/garden-view/home-backup-profile.cjs) validate the schema, retained content and references, remove registrations and transfer state from private copies and disable Gyro file access. Credentials and pairing files stay outside the snapshot. New storage tables need explicit review. Restores verify the inventory, file digests and SQLite integrity in a fresh folder. The completion marker goes last. Recovery produces readable local files, so use a private destination. Activation remains a separate, offline step.

## Destinations and recovery

**December 24 · [Damaged backup dates](../../apps/home-desktop/garden-view/home-backup.cjs).** Recheck the selected archive before and after listing. Skip individual unsafe or unreadable records without changing them, show a count and keep readable dates available for restore. Never initialize a new key over an archive with unreadable records, even if every date was skipped. Listing a date does not verify its encrypted contents.

The [snapshot format](../../apps/home-desktop/garden-view/home-backup.cjs) uses Node crypto, a random salt, scrypt, separate encryption and identifier keys, AES-256-GCM and keyed, type-specific object IDs. Encrypted pages list 4 MiB pieces. A snapshot appears only after publication of its root. Interrupted uploads can reuse accepted objects on retry. New objects are read back before publication. An unchanged remote object relies on the server index until recovery verifies it. Each snapshot adds at least a new root. Retaining every snapshot is deliberate for this test. Damaged immutable objects, reclamation, key rotation and recovery from lost phrases need a separate policy before general availability. There is no server recovery key. Require an independent format and security review.

The [native chooser](../../apps/home-desktop/garden-view/BackupVolumes.h) lists mounted local candidates and rechecks the selected root. Home never formats, mounts or erases a disk. The owner pins folder identity. A different mount or replacement directory needs a fresh choice. The [scheduler](../../apps/home-desktop/garden-view/home-protection.cjs) holds one daily job and its phrase in memory, retries a missed transfer after an hour and stops on quit. It cannot guarantee delivery across sleep, login or reboot. A future persistent job needs explicit consent, protected local key storage and visible recovery when the drive is absent.

The [hosted API](https://github.com/CruxGarden/api/commit/ff95ecd1084a0119b8325b0980edf75d44f4cfa5) accepts account-local opaque objects up to 5 MiB. The service sees sizes, timing and repeated identifiers within an account. Uploaded objects count against shared storage even before publication. Existing usage includes one Home aggregate. Recovery remains possible above quota. The existing Garden ZIP API has a 500 MiB file ceiling and a different restore contract.

## Crux Garden AI

[Account access](../../apps/home-desktop/garden-view/home-account.cjs) is session-only. Backup access and included chat are separate. The browser never receives the crux.garden access or refresh token. [Gyro](../../apps/home-desktop/garden-view/gyro-garden.cjs) requires a separate choice to use the existing metered Messages service. Only approved conversation text and system instructions are sent. Partial responses and tool calls cannot finalize an answer. A sign-out ends that session. Never replay a paid turn automatically. Show plan allowance windows independently of storage. No subscription products or prices change.

## Open source alternatives

[Restic](https://restic.readthedocs.io/en/stable/030_preparing_a_new_repo.html) supports local and remote repositories and [retention and pruning](https://restic.readthedocs.io/en/stable/060_forget.html). [Kopia](https://kopia.io/docs/features/) provides policies and scheduling. Test both against a sanitized, consistent Home snapshot before freezing a public backup format. Either would need packaging, credentials and per-account metering across supported platforms. Kopia's [server permissions](https://kopia.io/docs/repository-server/) warrant separate tenant repositories. Neither can decide which Home permissions must be revoked after a restore.

Keep the current trial dependency-free beyond Home's runtime. For TV, evaluate [UDisks2](https://storaged.org/doc/udisks2-api/latest/gdbus-org.freedesktop.UDisks2.Filesystem.html) with the existing Fedora polkit setup for mounting and safe removal after owner approval. A desktop folder picker alone cannot authorize a shared TV.
