# 0108 · Private Atlas collections

**December 19, 2026 · Desktop preview**

## Decision

The [Home owner](0104-home-installation.md) keeps named collections in
[local SQLite tables](../../apps/home-desktop/garden-view/atlas-collections.cjs).
The collection belongs to the active Home and author. Each membership
records a Crux ID and insertion order. Membership grants no access. Only
the trusted native command pipe exposes these actions.

Create the tables on first use. Keep collections out of startup settings.
Resolve members, counts, parent labels and return anchors against the
current authorized Atlas projection on every read. Reject stale revisions
and an entire selection if any chosen ID is unavailable. Accept up to
128 IDs per add and send at most 24 results per page. Serialize edits with
the other Home writes. They leave the underlying graph revision unchanged.

Removal marks one reference deleted. Deleting the collection hides the
container and all its references. These are logical deletions. They do
not erase the underlying rows. Trash can hide an original and restoring
that same identity can make it visible again. Reusing a name grants
nothing. A visit keeps its filter and neighboring IDs in memory for Back.

## Alternatives and consequences

Folders would change placement. Tags would write to the original, including
items the user can only read. Copying files or materializing titles would
duplicate data and risk exposing stale names. A single settings array would
load the whole membership list at startup. Instead, the owner walks the
requested collection for exact counts. Benchmark large selections before
making a higher scale claim. The current preview has no sharing, sync,
permanent purge or saved rule evaluation. Those need separate decisions.
