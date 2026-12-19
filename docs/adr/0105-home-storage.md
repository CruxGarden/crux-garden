# 0105 · Home storage and browsing during imports

**December 18, 2026 · Accepted for the local desktop preview.**

## Decision

Keep the [local API](0104-home-installation.md) as the single owner. Store graph metadata in `files.db`. New immutable objects up to 64 KiB, including manifests, go into `objects.db`, a SQLite WITHOUT ROWID table keyed by binary SHA-256. Other bytes remain hash-named files in `objects/`. Read previously stored loose objects in place. The [store](../../apps/home-desktop/garden-view/object-store.cjs) verifies bytes against their content address. Hash keys, version history and identity semantics are unchanged.

Version 2 profiles require the pack database. A version 1 profile switches its marker on its first new packed write. Old Home builds refuse version 2. Preserve a complete offline backup before trying a new build. Restore the whole closed profile to roll back. Never delete loose originals or overwrite an existing profile to reclaim space. An explicit, verified repack of existing loose objects is future work.

The graph transaction may refer only to previously published immutable bytes. The separate pack commits with synchronous FULL before graph publication. Failure can leave orphaned objects. Defer reclamation until every retained reference and interrupted job can be accounted for. No cross-database atomic commit is assumed. Flush large staged files before renaming, verify streamed data against its fingerprint and size before creating a reference, and verify again through the stored head before checkpointing. Reconcile committed identities on resume. Real loss of power and filesystem durability still need qualification.

## Concurrency

[Home](../../apps/home-desktop/garden-view/home.cjs) admits read-only commands between owner operations and during streaming, outside graph transactions. Only one import can run. During copy, readers use the pre-transfer projection and row boundary. A pause, error or completion refreshes the revision. A resume verifies earlier copies before proceeding. A new import invalidates previous undo records. Concurrent writes could change the reviewed destination or invalidate checkpoint assumptions and are refused.

The [API extension](../../tools/home-runtime/stream-import.patch) hashes streams outside the graph transaction and binds the result to that creation only. The regular Files path streams over 1 MiB. The extension and owner must agree on the threshold. Integrate this in the pinned API on its next refresh. Keep archive extraction and browser file permissions separate.

## Alternatives and limits

A file per tiny object consumed most of the space in the [measured fixture](../projects/home/import-readiness.md). Packing every video would make large database backups and recovery unnecessarily expensive. PostgreSQL adds a second service to maintain while the app currently needs only one writer. Reconsider if independent household writers regularly contend after measuring queue time. Serving reads between import operations preserves the permission and transaction boundaries without introducing a second graph owner.
