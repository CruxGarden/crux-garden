# 0104 · One Home installation for desktop and browser

**December 18, 2026 · Accepted for the local preview.**

## Decision

Install the [Qt desktop](../../apps/home-desktop/README.md#one-home-installation), the local Crux Garden API and the compiled React client together. The API owns one local Garden. Qt starts the service at launch and connects over private pipes. The browser receives assets and a limited Files API on an ephemeral loopback port. Both use the same serialized commands, revisions, SQLite database and content-addressed Blob Store. A new personal profile has an empty root Garden.

The API bundle contains the actual [LocalGraphRuntime](https://github.com/CruxGarden/api/tree/849c39af01b04428a0acd228a2161b18a749ded5/src/local). The [build](../../tools/home-runtime/build.mjs) checks the API source revision, and npm checks the archive integrity. The hosted authentication, publishing, sync and inference services are outside this package.

## Why

Separate databases would need reconciliation whenever a user moved between the two views. Giving a web page the entire desktop command channel would also give it native file import and export capabilities. A shared command layer with an explicit browser allowlist keeps those operations behind the desktop file pickers. Stale writes require review. Clients must preserve unsaved text.

## Follow-up

[ADR 0106](0106-home-pairing.md) adds an opt-in separate listener for personal devices and permits byte-only imports from the loopback client. The original boundary below still applies to other members and remote connections.

## Boundaries

Home starts and stops with the desktop process in this preview. A fresh launch gives the browser a new grant. The service accepts only the exact loopback host and port. The browser removes the grant from its URL and retains it in session storage. Treat the launch URL like a credential. The OS console uses the same owner and hides the browser action.

Distribute Swift and Kotlin clients separately through their respective stores. Remote devices require explicit pairing, per-member and per-device permissions, revocation, and transport tests before enabling access beyond this computer. A background service that survives desktop exit also needs its own login, update and recovery behavior. Those are separate milestones.

## Retry in the same desktop session

The [private pipe](../../apps/home-desktop/garden-view/FileSession.h) remembers a fingerprint of the first local author, Home, shortcut IDs and Files root for the lifetime of the process. On Retry, Qt clears the two panes, previews and route history, verifies that it still holds the profile lock and passes the expected fingerprint to its new child. The [owner](../../apps/home-desktop/garden-view/file-owner.cjs) compares the stored identities before opening the object store or starting web and paired listeners. An absent or different installation cannot receive pending commands or a browser grant through this restart. Starting a new desktop process establishes a fresh session.

The fingerprint detects accidental replacement. It grants no access and cannot distinguish a copy with identical IDs. Keep authorization, scope checks and the shortcut check on the navigation handshake. A write can commit before its reply is lost. Retry reads a fresh revision and never resubmits that write. The [recovery test](../../apps/home-desktop/tests/atlas-retry.py) covers a committed rename and interrupted Notes.

Qt retains changed Note drafts and unconfirmed Note saves in memory for this desktop session only. Retry itself displays no draft. When someone requests recovery, Qt sends the current revision and original Note or destination folder ID to the owner with the operation type. The owner checks visibility and current editing or creation rights before Qt reveals the draft. The private check never includes its title or body. The browser cannot request it.

The original identity and operation stay with the draft across repeated interruptions. Changing the destination or editing a recovered title cannot rebind it. When the browser reports a library change during review, Qt clears the editor, retains the latest text in memory and requires another access check. Saving a copy carries the original identity as well as the destination. The owner checks both at the current revision. A rejected save must not reopen stale text.

The owner may already have saved the Note or accepted a competing edit. Offer the retained text as a new Note in the chosen folder. Saving the copy is a separate, revision-checked action. Retire the draft after a successful reply, explicit discard or exit. Never write it to the clipboard automatically. A full app crash or quit loses unsaved text.

## Private navigation in Qt

**December 19 · Desktop preview.** [Private Atlas](../../apps/home-desktop/README.md#private-atlas) uses the same local owner and access checks. Its two panes share a disposable workspace. Private actions stay within the graph and Meta. Neither a private Crux nor a return snapshot can enter the outer route stack. The desktop navigation model refuses marking, restoring, Saved operations and copying an address in this mode.

On exit, drop the workspace, retire both panes' pending request IDs and queue a reset of transient search cursors, counts, scoped membership, candidate and result tables and cached text on the owner pipe. Keep the authorized persistent index and ordinary Home and Files state. The [installed scene check](../../apps/home-desktop/navigation/HomeJourney.h) waits for the owner acknowledgement, replays stale preview packets and exercises an ordinary Forward and a fresh Atlas opening. This isolates navigation within the running app. It offers no forensic erasure or new user identity. Persistent recents and session restoration remain off.

## Personal OpenAI access in desktop Home

**December 20 · Personal desktop preview.** The free, locally hosted open-source build offers [ChatGPT plan access](https://developers.openai.com/siwc/token-sharing-open-source) and a separate personal OpenAI API key. One connection belongs to the foreground desktop owner. This preview assumes a private OS login. Never expose either connection over the web server, pairing service, shared device console or background job. Access starts disconnected. The launch policy can disable cloud use independently of Files permissions. Paid editions, bundled hardware and hosted distribution require a separate [eligibility and terms review](https://openai.com/policies/sign-in-with-chatgpt-terms/).

The [sign-in client](../../apps/home-desktop/garden-view/openai-signin.cjs) follows [registration and consent](https://developers.openai.com/siwc/token-sharing-open-source/sign-in) with a system browser, per-attempt loopback callback and verified ID token. The [session](../../apps/home-desktop/garden-view/openai-session.cjs) persists only a host ID and separate per-profile registration records containing an opaque local ID, issued client ID, verified subject, display label and last-used time. A registration cannot authorize a request. Recheck identity before reconnecting. Separate registrations can have the same verified email.

Temporary credentials live in the owner process. The masked API key crosses only the private Qt pipe. Neither a command argument nor a stored setting supplies a key. Only an approved chat turn may refresh a near-expiry ChatGPT grant. Recheck permission after rotation. Disconnect cancels active work, clears the selection and attempts to revoke the renewable session. Closing the process drops credentials, with no guarantee of remote revocation. [Session guidance](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions) describes the difference.

The [Responses client](../../apps/home-desktop/garden-view/openai-responses.cjs) lists account models and requests a bounded text stream from the public API. A saved topic requires explicit authorization before its recent messages leave this Home. Bind consent to the selected connection and topic revision. Advance it only when that turn commits. Never transmit local search results, implicitly switch billing sources or replay failed requests. Reviewed import suggestions stay local.

**December 20 · Creating files from Gyro.** Local Note drafts, PDF rendering and editable slide generation use the selected completed answer. They require no provider tools. On a private desktop only, the API key holder can authorize hosted Code Interpreter for one message. All other turns, including ChatGPT plan access, remain text only. No provider can issue host commands or choose a destination path.

Only accept structured container references from that response. Keep offers in memory and bind them to the connection and saved topic revision. On an individual save, retrieve from the fixed provider endpoint, never a model-supplied URL. The owner stages bounded bytes privately, checks names and format signatures, and rechecks permission and revisions before importing through Files. Validation is not a malware scan. Generated originals inherit normal Library permissions after import. Local fixtures establish transport and storage behavior. Live provider eligibility, billing and generated output quality need separate verification.

## Local Gyro and the Files reader

**December 20 · Single-owner preview.** Keep [local chat](../../apps/home-desktop/README.md#local-gyro-chat) on a separate numbered channel on the existing private Qt pipe. Reuse the Home profile and SQLite owner. The browser and personal-device grants do not include conversations, model discovery or native reader slots. Keeping network waits outside the serialized database queue lets navigation continue while a model streams. Recheck authority before accepting results.

The user chooses a discovered local model per session. Home contacts fixed loopback addresses, refuses redirects and filters known remote model aliases. The server remains a trust boundary. AI Off is enforced by the service. A choice of model allows recent context from the selected conversation only. A separate request and Files permission allow filename and tag suggestions. A person must approve labels through the ordinary Files write path. Model text never grants authority.

Only complete pairs enter profile-scoped SQLite history. Cap each profile at 100 topics and each topic at 64 exchanges or 512 KiB. At most the last 12 exchanges within 24,000 bytes accompany the current question. History in this preview is local profile data. Household isolation, retention controls and recording private navigation remain separate decisions.

For [opening media](../../apps/home-desktop/README.md#opening-media), Qt chooses a temporary directory. The owner verifies the content head and the original bytes before exposing a checked copy. Qt uses only a generated local name and an allowed container suffix. This deliberately limits playback size until a seekable reader can preserve verification and revocation without copying entire movies.

**December 20 · Undo by review page.** Offer one choice for two to eight unchanged files and list the exact additions beside each name. A separate token binds this operation to the ordered, currently visible originals, their versions, tag sets, page, transfer and Files revision. Recheck the entire list before writing. Reject a stale choice even if some files still qualify. A fresh review excludes manual edits. Use one local API transaction and recheck draft permission before completion. Patch the affected Atlas tag entries under one cache invalidation. No model or provider call is needed for undo. A later review never resubmits the undone items.

**December 20 · Local batch preview.** The owner offers a separate single-use choice for the ordered list of two to eight pending filenames displayed by Qt. The scope includes receipt, page, revision, identities and versions. A single-file approval cannot authorize this list. Send names individually and check the whole scope again between inferences. Keep suggestions in the session until the next individual decision. Closing the review cancels pending inference and discards the outstanding UI choices. A restart loses unapproved suggestions. Only explicit Apply or Skip writes a decision. Keep the individual undo rule below.

**December 20 · Private review pages.** The [index writer](../../apps/home-desktop/garden-view/import-review-pages.cjs) collects IDs and fingerprints only after readback, including when resuming a checkpoint. Up to eight bindings stay inside the private receipt. Larger transfers flush at most 128 bindings per write to SQLite, keyed by owner, job and page. A completed receipt publishes the page count only after every binding is staged. A failed index leaves the copy usable. The receipt transaction removes abandoned pages for stopped or unindexed jobs and expires old pages with their owner's 100-receipt history. Exported JSON omits the index and bindings.

The owner validates the requested page against the receipt, verifies its digest and rechecks each file in that page against current access and content. A missing or corrupt page cannot authorize changes. Changing pages makes no inference request and invalidates earlier choices. Counts and undo are local to a page. The decision stays with the original Crux across restart.

**December 20 · Reviewed import tags.** A completed [transfer receipt](../../apps/home-desktop/garden-view/migrate.cjs) can bind verified originals to the member, batch, Crux IDs, filenames, placement and content fingerprints. The owner omits these bindings from exported receipts. The [organizer](../../apps/home-desktop/garden-view/import-tags.cjs) checks the receipt, current ancestry, content head and draft permission. A single-use choice binds the filename shown in Qt to one local inference request. A separate choice authorizes adding only the reviewed labels. The model receives no existing labels or file content in this flow. The tag list and decision are saved in one Crux metadata write. A manual tag edit retires Gyro undo on that file. Undo and Skip do not requeue an item. A receipt grants no permission to organize future copies. No provider credentials or AI output control the [transfer checkpoint](0107-home-cloud-review.md).

**December 20 · File lookup from chat.** A recognized request from the user can prefill a title. The person confirms Search and then chooses Open. The Home owner looks up at most seven candidates in the local Atlas title index independently of both navigation panes. Only the private Qt session receives up to six visible choices with single-use identifiers valid for one minute. Opening requires a current selection, Files permission, unchanged Files revision and a valid placement. Recheck membership and the content head around the read. Qt owns a separate temporary media slot through Back or dismissal. Neither the model nor saved chat receives the local query, results or opened bytes. The existing model transport still accepts only conversation text and separately authorized tag suggestions.
