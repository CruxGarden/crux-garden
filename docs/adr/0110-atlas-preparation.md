# 0110 · Keep Home responsive during Atlas index replacement

Accepted on the desktop development branch, December 19, 2026. Amends the single connection rule in [ADR 0109](0109-atlas-index.md#servicing-shell-navigation-during-a-rebuild) during a cold installed service rebuild. The [Home ownership and import rules](0105-home-storage.md#concurrency) still apply.

## Problem

The owner could serve Home, Apps and Library between batches, but SQLite runs each statement synchronously. In the [1M trial](../projects/home/import-readiness.md#shell-navigation-during-index-removal-and-sorting), dropping a stale index held up a shell request for over a second. Building the unique identity index also blocked reads with no old tables to remove. Smaller batches cannot interrupt those statements.

## Decision

Keep the exclusive Home process, its original API connection and its serialized command queue. When the installed service must build a large Atlas, the [owner](../../apps/home-desktop/garden-view/file-owner.cjs) starts one [worker thread](../../apps/home-desktop/garden-view/atlas-worker.cjs) on a short-lived connection to the same SQLite file in WAL mode. The worker verifies the author, Home, installed destinations and Files root before changing derived tables. Its only input comes from the owner. It runs the existing Atlas builder, closes its connection and reports completion. It accepts no client commands, SQL or file selections.

While the worker runs, the queue holds the operation that requested Atlas. Only ordinary opens of Home, Apps and Library can pass it on the private pipe. Serialize at most 16 such reads on the original connection, using live placement and membership. Drain them before inspecting the new index. Keep dependent reads and all edits in the ordinary queue. During a frozen import the worker path is disabled. Warm opens, small libraries and title indexing use the existing connection.

The [cache](../../apps/home-desktop/garden-view/atlas-cache.cjs) reserves row 2 during construction. Readers accept only row 1. A write to Cruxes or Dimensions removes both kinds of record in the source transaction. Publication can only promote a surviving row 2 for this owner. The parent waits for a successful worker exit and revalidates the completion record, triggers, table set and owner before using any pages. A crash with only row 2 left requires a rebuild.

**December 21 · Interrupted replacement.** Before the worker can remove the old tables, the owner drops its temporary date trigger. Otherwise a failed rebuild can leave subsequent Note saves referring to a missing table. A reusable index must also have one valid title cursor. Trashing the last items may leave the cursor ahead of the last surviving row. A missing, duplicated or invalid cursor requires a rebuild. The [two-build test](../../tools/home-runtime/atlas-rollback.test.cjs) exercises interruption before publication, retry, rollback and a second upgrade.

## Alternatives and costs

Serving cached shell responses would bypass fresh access checks. Updating the unique ID index on every insert would add random writes and would leave the long drops in place. A separate service would introduce another lifetime and lock to coordinate. The worker adds temporary memory and keeps a second connection open during the rebuild. Measure that cost alongside time to a complete branch. Responsive shell reads alone do not establish fluid Atlas navigation.

## Verification

The [pipe test](../../tools/home-runtime/home.test.cjs) holds the SQLite write slot until all three routes respond and checks that a dependent query waits. The [owner tests](../../apps/home-desktop/garden-view/file-owner.test.cjs) revoke membership after the row has entered the projection. The [rebuild probe](../../apps/home-desktop/tests/atlas-rebuild.py) can kill the process mid-build, revoke one file on the disposable copy and verify the rebuilt count and identity on restart.
