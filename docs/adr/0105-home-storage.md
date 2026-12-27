# 0105 · Home storage and browsing during imports

**December 18, 2026 · Accepted for the local desktop preview.**

## Decision

**December 25 · [Verify bundled API patches](../../tools/home-runtime/build.mjs).** A linked dependency directory can give the loader and patcher different paths to the same local API. Match canonical paths after checking the source hashes and fail the build if any expected override goes unused. A copied patch file alone cannot prove that streaming import is in the runtime.

Keep the [local API](0104-home-installation.md) as the single owner. Store graph metadata in `files.db`. New immutable objects up to 64 KiB, including manifests, go into `objects.db`, a SQLite WITHOUT ROWID table keyed by binary SHA-256. Other bytes remain hash-named files in `objects/`. Read previously stored loose objects in place. The [store](../../apps/home-desktop/garden-view/object-store.cjs) verifies bytes against their content address. Hash keys, version history and identity semantics are unchanged.

Version 2 profiles require the pack database. A version 1 profile switches its marker on its first new packed write. Old Home builds refuse version 2. Preserve a complete offline backup before trying a new build. Restore the whole closed profile to roll back. Never delete loose originals or overwrite an existing profile to reclaim space. An explicit, verified repack of existing loose objects is future work.

The graph transaction may refer only to previously published immutable bytes. The separate pack commits with synchronous FULL before graph publication. Failure can leave orphaned objects. Defer reclamation until every retained reference and interrupted job can be accounted for. No cross-database atomic commit is assumed. Flush large staged files before renaming, verify streamed data against its fingerprint and size before creating a reference, and verify again through the stored head before checkpointing. Reconcile committed identities on resume. Real loss of power and filesystem durability still need qualification.

## Concurrency

[Home](../../apps/home-desktop/garden-view/home.cjs) admits reads and edits to existing Notes between owner operations and during streaming, outside graph transactions. Only one import can run. During copy, readers use the pre-transfer projection and row boundary. A pause, error or completion refreshes the revision. A resume verifies earlier copies before proceeding. A new import invalidates previous undo records. The owner serializes Note saves through the same queue between operations. Each save requires the current revision, a visible writable Note and its content head. A save invalidates cached text without rebuilding the frozen membership index. Structural changes, new entries and other mutations wait until the job ends.

The [API extension](../../tools/home-runtime/stream-import.patch) hashes streams outside the graph transaction and binds the result to that creation only. The regular Files path streams over 1 MiB. The extension and owner must agree on the threshold. Integrate this in the pinned API on its next refresh. Keep archive extraction and browser file permissions separate.

## Continuation

Use a digest-named private partial for an original over 1 MiB. Compare its bytes with the reviewed source on resume, reuse the matching prefix and write from the first divergent chunk. Reject unexpected file types, hard links and oversized partials. Flush every 32 MiB of writes, on pause and before publication. The entire source is hashed again. Never infer integrity from an offset. The partial is disposable when ending a job. This trades sequential reads for bounded memory and avoids writing a long intact prefix again.

## Local folder batches

**December 20, 2026.** One native folder selection has one approval, ordered inventory, checkpoint and final receipt. The [owner](../../apps/home-desktop/garden-view/migrate.cjs) splits work before a group would exceed 250,000 new identities or 1 TiB of source bytes. A group includes the first file and every newly required parent. Reject an indivisible group that cannot fit a 256-entry inventory page or transfer limit. The 256 GiB individual file guard applies before hashing. Keep the same parent IDs across boundaries. Only ordinary local folder picks and single-folder drops use this policy.

Seal the entire inventory before asking for approval. Estimate the whole transfer, counting each large missing object once. Recompute batch boundaries and remaining costs from verified pages on restart. Hold one cost per boundary in memory. Check live owner, Home, folder membership through the destination, source ancestry and available space before continuing. The read projection stays frozen across boundaries. Stop on a failed check and preserve the last verified entry. Only the first outstanding ID may already exist after interruption. Verify it before advancing. Abandoning the remaining work retains completed copies and reports the number left.

### Membership checks in wide folders

For a single parent and member, the [Home API extension](../../tools/home-runtime/membership-target.patch) selects the existing `idx_dimensions_target` index. The normal API still checks the requested parent, type, kind and live status, preserves deterministic ordering on lookup and soft-deletes only matching memberships on removal. Listing children and checking for cycles still use the source direction. Keep the membership check and transaction even for freshly generated IDs.

The alternative plan visited every sibling to check a missing pair. A second permanent pair index would increase storage and writes for every dimension. The target index is already required by Atlas. Verify the [actual SQL plans and behavior](../../apps/home-desktop/garden-view/file-owner.test.cjs) on each API refresh. Keep this change on a provenance-checked copy while Home uses the pinned package. Remove the patch when the shared API provides an equivalent plan.

### Reading a content head

The [read extension](../../tools/home-runtime/read-head.patch) resolves an ordinary live Crux and its current content head in one parameterized SQLite statement. A left join distinguishes a Crux with no head from an unknown ID. Working Copies, ID collisions, deleted records and missing owners follow the pinned API’s existing context rules. Write admission retains the full checks for history, projections, tasks and merges. Home still validates membership and the imported item’s identity before selecting its content.

Keep two separate reads during verification. The first selects a revision and manifest root. The second checks that both still match and the format is supported before the manifest can supply bytes. A cached head shared between those operations could hide a concurrent change. The [regression](../../apps/home-desktop/garden-view/file-owner.test.cjs) changes each field independently and checks ID collisions and missing parents. Keep this extension on provenance-checked copies until the shared API supplies the same read behavior.

## Verified preview prefixes

A large original can be too expensive to hash at every selection. When an import, check or export already verifies all its bytes, the [object store](../../apps/home-desktop/garden-view/object-store.cjs) can retain a SHA-256 digest of the first 16 KiB of text-like content or recognized image data over 128 KiB. The optional `preview_prefix_v1` table in `objects.db` binds the digest to the immutable object fingerprint. It stores no path, filename or excerpt. Existing originals stay on metadata until a full check provides this evidence. Opening a profile or browsing a folder never triggers a backfill.

For a [recognized name](../../apps/home-desktop/garden-view/atlas-text.cjs), resolve the current head and original manifest entry under visible Files membership. Require a regular file of the recorded size. Authenticate the bounded read against that digest and check the revision, current head and live ancestor chain before returning details. Reject invalid UTF-8 and binary controls. Drop a partial final scalar at the byte boundary. Qt receives at most 4,096 UTF-16 units as plain text. Skip content on failure. The digest covers only the first 16 KiB. A complete check is still required to verify the rest of the file.

For PNG and JPEG files, the [image reader](../../apps/home-desktop/garden-view/atlas-image.cjs) reports only the dimensions from a complete PNG IHDR with valid CRC or a supported JPEG frame within the verified prefix. Skip embedded JPEG markers in metadata. Do not send partial images, decompress, request a second range or imply the remaining file is decodable. The thumbnail path still requires the whole small object.

## Alternatives and limits

A file per tiny object consumed most of the space in the [measured fixture](../projects/home/import-readiness.md). Packing every video would make large database backups and recovery unnecessarily expensive. PostgreSQL adds a second service to maintain while the app currently needs only one writer. Reconsider if independent household writers regularly contend after measuring queue time. Serving reads between import operations preserves the permission and transaction boundaries without introducing a second graph owner.
