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
Before this transaction commits, a crash can leave verified copies and a
pending job. Resume verifies the original source and reuses reserved local
IDs. Stop can keep the copies offline. After commit, the receipt and
retirement of the job are durable together. See
[Home storage](0105-home-storage.md) for the separate content checkpoint.

**December 20 · Storage limits.** The owner offers Resume only after it
saves the approved job in SQLite. If that first write fails, keep the
review open and require approval again. A storage limit during download
or inventory writing takes precedence over any provider retry timer.
Recheck free space and the original account on explicit Resume. Staged
downloads count toward storage use and only verified Library copies
count toward the receipt. A failed offline Stop must leave the pending
job intact until its receipt can be saved.

**December 20 · Recovery before the inventory is ready.** On explicit
Resume, check the session and the original staging directories before
discarding an interrupted stream. A partial with a second link must match
an entry in the approved inventory. Recheck completed originals against
the approved provider revision and checksum. Fetch generated Drive
exports again because the conversion supplies no checksum.

If length or checksum proves a cached original is damaged, the
[reader](../../apps/home-desktop/garden-view/cloud-page.cjs) rechecks
the provider, session and single-link file identity before removing just
that temporary file. Pause for another explicit Resume. A cancellation,
read error, changed revision or replaced file cannot establish damage.
Keep the approved inventory, reserved IDs and provider position intact.
This rule ends when the verified inventory is ready.

**December 20 · Cleanup after commit.** A process exit can leave private
downloads between the SQLite commit and removal of the temporary folder.
The owner records the folder's physical identity digest in the private
part of the receipt. On startup, [Migrate](../../apps/home-desktop/garden-view/migrate.cjs)
can retry removal for the current owner's last 100 receipts, including
stopped jobs. Skip pending IDs, unrecognized directories, replaced folders,
links and older receipts without that identity. A busy folder can wait
until the next start while its receipt is retained. No provider access is
needed. Keep verified originals and their SQLite review pages intact.

A document that cannot be downloaded as an original needs an explicit
decision. Require the owner to approve the precise number of deferred
documents along with the reviewed batch and download size. Keep a private
list keyed by source and original. Only verification of a fresh copy of
that original clears its entry. Remote removal, an older matching copy
and local exclusions leave the document visible for follow-up.

## Desktop connections

The [desktop owner](../../apps/home-desktop/garden-view/cloud-signin.cjs)
handles one sign-in attempt at a time. Use the system browser and a
single-use loopback callback with state and PKCE. Keep the verifier and
credentials within the owner. The public client ID and challenge travel
to the browser. Home reads Google desktop configuration from a separate
local file on explicit connect. Neither the app bundle nor the published
Home API supplies that file.

Keep grants in memory. Recheck account and namespace on renewal before
reading more content. After a restart the user must reconnect to the same
account to resume. This lets a review survive a restart without giving
the app persistent access to the cloud account.

**December 20 · Session changes during review.** For Dropbox and Google Drive, the [owner](../../apps/home-desktop/garden-view/file-owner.cjs) binds the current native review to the authenticated client and its namespace or Drive root. A new session requires a source check before showing the review again. Keep pending copies and oversized document approvals under the same rule. Never disclose review names, issue details or approval tokens on browser reads. The original source is checked again at approval and Resume. The [OneDrive folder check](#personal-onedrive-on-tv-and-desktop) also verifies the folder before each issue request.

**December 20 · Expiry during local copying.** Staged downloads can outlive the session. The [transfer](../../apps/home-desktop/garden-view/migrate.cjs) checks the same live client and verified review before each create, during streamed manifest reads and before committing the page. These checks use local session state. They cannot detect revocation at the provider until the owner learns of it. Keep verified copies when the page pauses. Resume checks the source again and replays reserved IDs. Stop can settle the verified count offline without advancing the provider cursor or enabling tag review on that partial batch.

## Dropbox on TV

The December 20 device trial uses a developer-supplied public app key and a
[Dropbox authorization code](https://docs.dropboxapi.com/dropbox-api/docs/oauth)
with PKCE. The local service builds the authorization URL, keeps its verifier
and sends the QR matrix to the initiating Qt screen. No external QR service,
web callback, shared secret or refresh grant. Bind one submitted code to the
current attempt. Forget it on submission, cancellation or expiry. Validate
the provider account against the returned token before opening a reader.
Reconnecting a paused review must still match its original account and
namespace. Require review before download. Disable automatic checks for
this device flow. A synthetic exchange proves the handling of the replies
we simulated. Live registration, actual code entry and TV scanning are open.

## Downloaded exports on TV

The device can receive extracted Google Drive and Google Photos Takeout
folders, fully downloaded Dropbox, OneDrive and iCloud Drive folders,
and exported iCloud Photos originals. Keep
the same deduplication and local receipt identity as a generic folder
export. Reject known partial downloads, library packages and unconverted
Drive shortcuts. A folder choice cannot grant cloud access. The existing
desktop Drive scan needs read-only Drive access beyond the scopes listed in
[Google's limited-input flow](https://developers.google.com/identity/protocols/oauth2/limited-input-device#allowedscopes).
Keep any future companion grant separate from TV, browser and paired-client
permissions. Never forward account tokens between these clients.

**Explicit USB access.** A separate device-only [client](../../os/poc/usb.py) asks the system [UDisks2 Filesystem service](https://storaged.org/doc/udisks2-api/latest/gdbus-org.freedesktop.UDisks2.Filesystem.html) for a noninteractive read-only mount. Never escalate, unlock, issue shell commands, install broad policy exceptions or automatically open attached devices. Require a local choice of an unconfigured removable USB FAT or exFAT volume. Re-enumerate before acting. After opening, check insertion identity, device number, returned mount point, access and kernel flags. Keep only a digest of the mount record in a private runtime directory keyed by a digest of device identity. Refuse to unmount a volume opened elsewhere or with a changed mount record. Never force a busy unmount. This controls access to a trusted volume for the TV session. It grants no account, copy or sync permission. No browser, paired client or model receives this interface.

**TV locations.** The [picker](../../apps/home-desktop/garden-view/ExportVolumes.h) offers up to 16 readable, already mounted local device roots under `/run/media/`, `/media/` or `/mnt/` to the Linux device session. It never mounts or unlocks a drive. Recheck the mount record, folder and displayed selection before passing a local folder to review. Refuse stacked or nested mounts, symlink aliases and silent folder substitutions. A per-list key identifies a shortcut only. The existing local import review and source identity checks still apply. Keep the desktop native chooser and the ordinary local folder option.

**Split exports.** [Part enumeration](../../apps/home-desktop/garden-view/export-parts.cjs) checks each component before excluding hidden entries. Apply the shared download checks to an extracted set as well. A known placeholder, unfinished download, Photos library package, empty media file, Drive link or recognizable delivery archive blocks the review. Preserve legitimate ZIP originals, sidecars and the existing receipt identity. An absent part cannot be inferred from the folders present, so show the count and ask the user to compare it with the source. An unexpected device or directory identity pauses copying until the original is available.

**Photo metadata across parts.** The [local review](../../apps/home-desktop/garden-view/export-context.cjs) counts missing originals, ambiguous metadata matches and unmatched playlist entries separately. Count affected metadata files because several can refer to one original. Resolve dates only from a unique, exact name in the same logical folder. Reserve conflicting names before considering a second metadata suffix. Never read a path supplied in file contents. A conflict suppresses the date and relationship only. Keep every original, including the metadata. Show counts without adding filenames to these diagnostics. To add another part, cancel before copying and review the complete set again.

## Personal OneDrive on TV and desktop

The December 20 trial extends the same review boundary to a TV without a
browser. The native owner handles [device sign-in](../../apps/home-desktop/garden-view/onedrive-signin.cjs).
Only the short code, verification address and expiry cross the native pipe.
No access token, device credential or download ticket belongs in a UI
reply, a browser response or a saved review. Reconnect explicitly after
expiry or restart. Unattended grants require a separate decision.

Microsoft's delegated [Files.Read permission](https://learn.microsoft.com/en-us/graph/api/driveitem-list-children?view=graph-rest-1.0)
covers the personal account. Disclose its scope before sign-in.
The [transport](../../apps/home-desktop/garden-view/onedrive-folder-transport.cjs)
resolves one top-level folder named Crux Garden, pins the owner, drive
and folder, and lists only direct children in pages of up to 200.
Keep drive-wide delta out of this path. Do not descend into subfolders.
Treat the download URL as a short-lived credential. Never send the Graph
authorization header to a download host.

[Review](../../apps/home-desktop/garden-view/onedrive.cjs) binds each batch
to the source, version and byte count. Check placement and version around
download. Compare the streamed bytes to the provider SHA-1 for transfer
integrity and retain the local SHA-256 for the copy. Defer originals that
supply only QuickXor. Revisit the first page after completing a scan.
The incoming ledger prevents unchanged downloads across sessions.
A missing item on a later pass never instructs Home to delete a local file.

**December 20 · Review privacy.** A stored review identifier cannot authorize access to names or issue details. Bind a staged [review](../../apps/home-desktop/garden-view/file-owner.cjs) to a live client in memory. On reconnection verify the original personal folder once before redisplaying those details. Recheck its identity before paging through issues and before transfer. Expiry or mismatch withholds names, issue details and the approval token. Clear stale issue details in Qt and keep Cancel available. Browser requests cannot initiate the check. Existing verified originals stay available locally.

## My Drive

The [Drive reader](../../apps/home-desktop/garden-view/drive.cjs) captures
a change token before listing owned files. Taking it after the scan risks
missing edits during pagination. Persist the baseline with each approved
listing page and switch to changes after the last page. A rejected listing
continuation requires a new review. A failed change check retains the
previous checkpoint.

Track each Drive object across representations. For ordinary files use
the provider SHA-256 checksum to recognize repeated content. A generated
export has no original checksum. Key that version by Drive revision and
approved format, reserve an upper bound before downloading and verify
the stored bytes locally. Never infer that a conversion preserves all
of the provider document. A metadata-only change may cause a second export.

A name can refer to multiple Drive objects. When a locally excluded
original moves, a sibling at that new name might sort first. Resolve
colliding names against the local exclusions and previously approved
aliases for the entire page before selecting any downloads. The holds
use the same transaction and remain tied to the excluded original. A
later page cannot retroactively exclude an earlier approved copy.

Drive and Dropbox share the [owner transfer code](../../apps/home-desktop/garden-view/cloud-page.cjs)
and transaction. Keys separate providers, accounts, roots, Homes and
members. Existing SQLite table names retain the Dropbox prefix. See the
[isolated trial](../projects/home/import-readiness.md#google-drive-changes-in-an-isolated-home)
for coverage and limits.

## Approval after discovery

If a local exclusion exists and the current provider page is incomplete,
enumerate unfamiliar names and bind their count to the approval for that
page. This gives the owner a chance to reject a possible replacement
without loading the entire account or deleting earlier approved copies.

Drive may report an export size limit only after a format was approved.
Recognize only an explicit export limit response or a validated export
larger than the cap. Recheck its revision and access. Keep a separate
verified inventory for the remaining copies and retain each folder with
its first surviving file. Persist a second review ID and the affected
count before adding any files or moving the cursor. The owner can cancel
or explicitly defer those documents. Other failures remain errors.

## Session checks

A separate opt-in per connected client allows a metadata check after
the last approved page. The [check](../../apps/home-desktop/garden-view/cloud-check.cjs)
runs outside the writer queue. A new review invalidates an outstanding
response. Stopping, disconnecting or losing the original session also
invalidates it. A detected change waits for owner review. No timer can
approve a download, write a checkpoint or retain account access on quit.

## Manual review attempts

A failed check may never create a batch. The
[review log](../../apps/home-desktop/garden-view/source-reviews.cjs)
keeps the latest attempt and last successful manual review separately
from the [transfer receipts](#local-transfer-receipts). A success means
Home finished building a review for a folder or one provider page. It
does not mean the owner approved it, copied files or finished paging.

Write an in-progress marker before requesting the provider page or
validating the watched folder. A newly selected folder must first have a
stable identity. Record the outcome after the review returns. On restart
an unfinished marker is an interruption. A status write failure must
never discard a valid review, change a provider cursor or block recovery.
If the final status cannot be stored, flag it in the current session.
After a storage failure the previous durable state may be incomplete.

Keep at most 16 source identities per Home member. Bind those entries by
a digest of the Home, member, provider and pinned identity. Save only
that key, times and outcome. Only the current account for each provider
and the active watched folder can appear in the desktop response.
Disconnect hides that entry. Automatic metadata checks remain separate
and follow their existing consent and lifetime rules. Neither web
requests nor paired sessions receive review diagnostics.

## Comparing one-way changes

Within an account or watched folder, identify the most recent imported
Crux for each changed source object by its receipt and insertion order.
Keep the original parent and title with the import. Store the previous
Crux ID on the new copy. A later rename, tag or move belongs to the user.
A differing original fingerprint requires explicit approval to keep both.
Continue to honor exclusions and suppress already imported versions.

Bind the comparison to the current local content head, metadata, title,
parent and visibility in Library. Recheck before downloading and before
creating the separate copy, including on resume. A stale review stops the
transfer without advancing the provider cursor. A successful transfer
never rewrites the earlier Crux. This is a guard against stale approvals,
not an atomic lock on all future edits.

The desktop receives one comparison at a time. Local folders keep two
counts per staged page to locate edited and ordinary copies independently.
The owner retains the comparison digest privately and records only a count
of verified conflicts in the exportable receipt.

## Local transfer receipts

The [owner](../../apps/home-desktop/garden-view/migrate.cjs) counts files,
bytes and conversions only after reading back the stored copy. Save these
totals alongside the per-entry checkpoint. Replay rebuilds the totals from
zero, so a retry never adds an already verified prefix twice. A paused job
keeps that checkpoint. A user who ends an active transfer gets a stopped
receipt with outstanding counts. Closing an unapproved review adds nothing.

On a paused local import, [Remaining files](../../apps/home-desktop/garden-view/remaining-files.test.cjs)
starts after the verified file count. A created folder advances the entry
checkpoint without verifying a file. For paged jobs, store a digest of the
cumulative file counts per inventory page alongside the manifest digest.
Seek by file ordinal and verify only the inventory pages needed for up to
five originals per request. Older paged jobs can still resume or stop.
A missing or damaged index cannot prove that nothing remains.

Only the native owner can request this list for the current revision, root
and review. Return display paths and sizes from local metadata, never open
the source, change a cursor or add names to the receipt. A TV user may
reopen a trusted removable volume read-only during review. Resume requires
a separate action and the original identity and content checks. A volume
label cannot replace these checks or transfer watch consent.

Home asks before discarding a started transfer. On Stop, only the first
entry after the checkpoint could have been committed without a saved
acknowledgement. Verify its local identity, placement and stored bytes
before counting it. Retain earlier verified totals as historical evidence.
Set `unconfirmed` on the stopped receipt if that check cannot be trusted.
[Stopping](../../apps/home-desktop/garden-view/stop-recovery.test.cjs)
requires neither the original drive nor an account. It never creates a
replacement, advances a cursor or starts watching. A failed local source
check can show the relative filename on the native retry screen only.

A confirmed stopped local receipt may retain the private [Gyro review
index](0104-home-installation.md#local-gyro-and-the-files-reader) for the
verified copies. Receipt export omits the index, file bindings and private
count marker. Closing a transfer grants no permission to read filenames
with a model or to act on the remaining files.

The [SQLite transaction](../../tools/home-runtime/dropbox-page.patch)
retires the active job together with its summary and either the provider
cursor and outcomes or the exact-export marker, as applicable. A write
failure keeps the job retryable. A receipt covers one batch, including
an approved provider page with no new copies. It cannot establish account
completeness or verify the current contents of edited files.

Keep the newest 100 summaries per Home and member, in commit order.
Pruning removes only summaries. It leaves exclusion history, import
identity, pending documents and provider positions intact. Only the
desktop owner can page through or export receipts. The JSON summary
omits source paths, account identities, cursor data and credentials.
Build the visible and saved receipt from the same explicit list of source
labels, counts and flags. Ignore unknown private fields. Reject malformed
labels, counts or flags before displaying or saving the summary.
The owner rereads the selected receipt before export and rejects a
changed selection or an existing filename. This export has no signature.

For a verified, completed folder or split export, keep nonzero metadata
issues in that same transaction. The [receipt](../../apps/home-desktop/garden-view/migrate.cjs)
projects only integer counts of missing or ambiguous date matches,
unmatched playlist entries and unreadable metadata files. Check the counts
against the verified file count and playlist limit on write and read.
Ignore invalid summaries. A stopped batch cannot claim results for the
whole inventory, even after its last file verified. Preserve old receipts
as they are. The optional summary grants no access to filenames or Gyro.

## Offline verification by source

Store the existing opaque source digest and provider type in the private
receipt row. This lets an owner select the correct account or folder even
after disconnecting or approving an empty page. Strip the binding before
returning the receipt to Qt or exporting it. Accept only a retained
receipt selected by position and a stamp over its job ID and contents.
A caller cannot supply a source ID. Earlier receipts without that binding
remain readable. Do not guess the source from a display name.

The [local check](../../apps/home-desktop/garden-view/check-copies.cjs)
shares the importer's visibility rules. Verify every reachable version,
including those whose receipts have expired. Count a missing link only
when a retained batch reports more verified copies than its surviving
links. Keep changed content, damaged content and held versions separate.
Return aggregate counts to the desktop. Never advance the provider,
restore a trashed item or write a new receipt for a read-only check.
Do not infer account completeness or use these checks as permission to
remove the source.

### Reviewing the results

Keep a temporary SQLite index of the latest check on the owner connection.
Group reachable copies by outcome with a stable position within each group.
Insert at most 64 records at once. Retain identity and content references
without duplicating paths or names. The index grows with the number of
linked versions. The check response stays bounded.

The desktop requests one row by check ID, outcome and position. Resolve
its current Library name and parent under the same member and root.
Recheck the membership chain, source link, import batch and content head
before displaying the result and again before revealing the selected ID.
An unreadable copy can have a missing head. A missing or changed link
cannot be substituted by name. Changing the Library revision, restarting
the service or starting another check invalidates the selection. No row
details enter exported receipts, the browser API or paired responses.

## December 20 amendment · Downloaded folders

The native owner can explicitly authorize additions from one trusted,
already downloaded folder into Library. Metadata checks alone still grant
no authority. Any writer to the chosen source can add content to Library,
so the confirmation names the folder, states this consequence and starts
on Back. Browser, paired and model requests cannot authorize the watcher.

Bind approval to the member, Home profile, destination, canonical root,
physical folder identity and last reviewed inventory. Rescan before
accepting the one-use offer. The local setting can survive startup. It
contains no provider token. A provider account always needs its own review.

After two matching changed inventories, rebuild the content review in the
normal owner queue. Check the inventory again, protect local changes and
Trash, require free space and limit the batch to 100 additions and 1 GiB.
Require resident regular files on the source volume and refuse hard links.
On conflict or loss of authority leave the batch for manual review. Preserve
the standard verified receipts and reserved identities. Revocation can
interrupt a stream and does not require a mounted source. A checkpoint
can constrain manual recovery but cannot approve another batch.

The checks rely on a trusted source and the host filesystem. This is not a
sandbox for hostile writers. A failed settings write suspends automation
for this session. Retry revocation before restart to clear durable consent.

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
retention decision. Account-wide reconciliation, persisted account grants
and unattended provider updates remain outside this preview. The [offline trial](../projects/home/import-readiness.md#dropbox-change-pages-in-an-isolated-home)
documents the checks and their limits.
