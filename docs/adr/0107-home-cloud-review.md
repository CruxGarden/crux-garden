# 0107 · One-way cloud review in Home

**December 19, 2026 · Accepted for the desktop preview.**

## Decision

The [Home owner](0104-home-installation.md) keeps the provider session,
reviews one bounded page at a time and requires approval before fetching
originals. The desktop receives counts, a review ID and one change detail
at a time. Paired clients can see committed Library items. They cannot
retrieve the review or control the provider connection.

A remote ID identifies an original within a specific Home, member,
provider account, namespace and representation. Its name can change. Its
bytes can match another original. Each committed copy records its source
and content version. The preview keeps changed versions in separate
folders and preserves local names, moves and Trash.

A rename with unchanged content can create a new association without
creating a Crux. Keep that association in the owner's SQLite database.
If the user later trashes the original or an ancestor, hold replacements
at the known path. Also follow a held replacement by its remote ID when
it moves again. Recompute which originals are locally excluded on each
review. Restoring a local item can clear the hold on a later observation.

The [Dropbox implementation](../../tools/home-runtime/dropbox-page.patch)
commits path associations, outstanding exports and the cursor in one
transaction after copy verification. A failed cursor write rolls back
changes to both indexes.
A crash after this transaction can leave a job to verify again. Replay uses
reserved local IDs and treats the committed cursor as success. See
[Home storage](0105-home-storage.md) for the separate content checkpoint.

A document that cannot be downloaded as an original needs an explicit
decision. Require the owner to approve the precise number of deferred
documents along with the reviewed batch and download size. Keep a private
list keyed by source and original. Only verification of a fresh copy of
that original clears its entry. Remote removal, an older matching copy
and local exclusions leave the document visible for follow-up.

## Alternatives and limits

Matching on path alone mistakes replacements for edits. Matching on ID
alone can reintroduce files the user removed. Writing a cursor separately
from the additional paths can lose the record of a rename on interruption.

Blocking a whole account on one document prevents access to later pages.
Silently skipping it would leave the owner with a misleading impression
of completeness. Pending exports stores normalized and display paths in
local SQLite so the owner can identify missing documents after restarting.
Disconnect hides the list and retains its records. The native owner must
reconnect to the same account and namespace to see them. Downloaded folder
imports cannot prove that an individual provider document was exported.

The separate path association index stores scoped digests. It cannot reconstruct a list
of every previous filename. A reused name can hold an unrelated replacement
while the old original remains excluded. Keep these cases visible in review.
The index grows with distinct associations. Expiration needs an explicit
retention decision. A complete migration receipt, persisted account grants
and unattended updates remain outside this preview. The [offline trial](../projects/home/import-readiness.md#dropbox-change-pages-in-an-isolated-home)
documents the checks and their limits.
