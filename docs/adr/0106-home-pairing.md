# 0106 · Personal devices and browser imports

**December 18, 2026 · Local preview.** Extends [one Home installation](0104-home-installation.md). The Qt app still owns the process lifetime. The installed service serves the built React client on loopback and uses one SQLite owner for Qt, web and paired edits. Sharing is initially off.

## Undo in the local browser

**December 23.** The local Files tab can reverse its own uninterrupted sequence of saves. The [owner](../../apps/home-desktop/garden-view/file-owner.cjs) retains up to 50 undo entries across clients. An opaque, rotating ticket marks the tab holding the latest save. A private weak map ties action names to the exact inverse entries issued to that tab. Reversal requires the current revision, matching ticket, and a matching top entry. An unrelated change ends the sequence. A new save clears Redo. Text fields keep their native shortcuts.

The [loopback endpoint](../../apps/home-desktop/garden-view/home.cjs) accepts just the direction and revision in a replay request. It never accepts a command list, file path or destination for replay. The tab keeps its ticket only in memory and sends it in a request header. Reads cannot recover it. A paired client cannot obtain or use a browser ticket. A lost response causes the tab to refresh and discard its ticket. It never replays the request automatically.

## Undo on paired phones

**December 23.** A phone with both edit and organize access can opt into its own run of reversible Files changes. The [pairing service](../../apps/home-desktop/garden-view/devices.cjs) supplies the authenticated device ID. Home binds each rotating ticket to that ID, the revision and the exact inverse entries. A device cannot supply another ID in a request. Neither a new pairing nor a local browser can continue that sequence. An edit-only phone receives no ticket.

The Files queue waits for the owner first, then serializes the grant check and change with revocation. Home checks access again before responding. Keep tickets in memory, discard them on disconnect or loss of access, and inspect the latest snapshot on a conflict. Never retry a lost write automatically. This permission adds no Calendar, appliance or original-file access.

## Original previews in the local browser

**December 23.** The [Files and Atlas preview](../../apps/home-web/src/OriginalPreview.tsx) requests one currently selected original by ID and revision. Only the same-origin browser with the local owner token may use this read. The [owner](../../apps/home-desktop/garden-view/file-owner.cjs) reuses the Atlas visibility and content checks. The response contains either inert UTF-8 text with a truncation flag, a validated PNG or JPEG data URL with dimensions, or an empty object for unsupported formats. Neither storage paths nor arbitrary commands are request fields. Keep image data out of shelf and graph responses. Changing the selection or revision clears the displayed preview and aborts the previous request.

Paired phones cannot access this endpoint, including with Files management enabled. Serving originals to a remote device would require its own permission and revocation design. The [owner tests](../../tools/home-runtime/home.test.cjs) exercise phone denial, stale revisions, Trash, binary inputs and malformed queries.

## Personal phones

The authenticated local Devices panel creates an invitation for one of the owner's own devices. The owner chooses a private IPv4 interface and grants library reads or reads plus folder and Note creation, Note editing and tag changes. Organizing files requires a second explicit choice when issuing the invitation. Existing devices keep their previous rights. This is the current personal owner scope. Shared member accounts and remote internet access remain separate work. Never use an owner invitation for a guest. A local name identifies the device for revocation.

The [listener](../../apps/home-desktop/garden-view/devices.cjs) binds that address only. A two-minute, single-use invitation contains the endpoint, a SHA-256 certificate pin and random enrollment credential. Transfer it privately. Each native client verifies the pinned TLS certificate before sending its credential and refuses redirects. Pairing exchanges the invitation for a distinct device token. The phone stores it in iOS Keychain or Android Keystore-backed encrypted preferences. The owner persists a token digest, device name, permission, address, port and private TLS identity in paired-devices.json with restricted creation permissions. Treat backups as sensitive. On restoration, remove this file from the closed restored profile before first launch. Otherwise an old backup may reactivate revoked devices. A changed address or expired certificate requires disconnecting and pairing again.

**December 19 · Restore boundary.** The [local owner](../../apps/home-desktop/garden-view/file-owner.cjs) supplies the active Home and author IDs from the opened database. Store them with the device grants. Require both to match before exposing a device name or restarting the listener. Copying the grant file to another profile previously enabled the old devices there. Older files without these IDs require a new invitation. Leave the file in place until enrollment succeeds or the owner explicitly stops sharing. Restoring a backup of the **same** Home and owner can still revive old grants. The backup precaution above still applies.

The phone can read the paged shelf and Atlas. The compact Atlas projection includes parents, direct links, a page of children and metadata. An edit grant permits create, edit and tag commands. An additional organize grant enables the paged destination picker, rename, move, Trash and restore. The Trash endpoint returns recoverable names and placement IDs only. A device cannot permanently delete, upload, access the unbounded library route, manage peers or send native commands. Never forward desktop browser tokens, provider credentials, SQLite files or filesystem paths. Check revisions before writing. Never automatically retry a conflicting draft. Revoking the last device stops the listener. Stop all devices before moving to an untrusted network. A network address alone cannot identify a trusted LAN.

**December 19.** The [Home service](../../apps/home-desktop/garden-view/home.cjs) serializes device permission changes separately from SQLite operations. Waiting for a pending preview before processing a revocation would let the preview leave Home first. Check the grant at admission, before executing queued work and immediately before sending the response. A revoked device receives no response body or loses the connection if the listener closes. Revocation cannot recall delivered data or reverse an accepted mutation.

## Calendar on a personal phone

**December 22 · Optional grant.** The loopback owner can grant or withdraw Calendar after pairing. The choice is per device. Existing and newly paired phones start without it, even with permission to organize Files. Calendar access covers reading and changing every schedule plus reading its history in that profile. A phone with read-only Files can still manage Calendar when explicitly allowed. Invitations cannot pre-authorize this. Calendar confers no access to appliances.

Only the owner can call the Calendar grant operation in Devices. Persist the choice with the existing scoped device record. A paired POST to `/api/agenda` needs the same live grant at admission, when dequeued, after reading the schedule and at response time. Replacing the device record invalidates the earlier Calendar request even on immediate reapproval. Check the occurrence on acknowledgements and cancellations. Concurrent operations serialize through Home. An already submitted write may complete. The phone must refresh after an ambiguous result and never automatically replay a write.

A [timer](../../apps/home-desktop/README.md#gyro-timers-and-voice) is a one-time reminder under this same Calendar grant. The phone submits a duration and a request identifier. Home sets the deadline and deduplicates repeated submissions while the request is retained. No separate mobile alarm runs after Calendar closes. The client displays a countdown and reads Home at expiry. Only an observed due state can trigger a chime. Withdrawing Calendar removes access to the shared timer without cancelling it for other clients.

**December 23 · A count during a paired visit.** After opening Calendar, a phone user can turn on **Show due count in Files** for the current visit. The optional `dueCount` operation on the same Calendar endpoint accepts no other fields. Home evaluates the usual due conditions and returns only the count. Requests cannot claim a chime, obtain deadlines or authorize any action through Files. The [owner test](../../apps/home-desktop/garden-view/household.test.cjs) checks denial, a delivery shared by two simultaneous reads, unchanged history and local sound eligibility.

While Files or Atlas is visible, refresh about every 15 seconds with one request at a time. Discard late replies and expire the last observation 20 seconds after the read began. Hide on interruption or read failure. A denial turns the option off. Never store the observation or schedule a local alarm from it. A phone cannot reliably recheck withdrawn access while suspended.

**December 23 · Snooze timing.** All four clients send a ten-minute duration with the schedule ID, original occurrence and revision. The [owner](../../apps/home-desktop/garden-view/agenda.cjs) measures the delay from the same clock used for its history entry. Accept one duration or an explicit future date. Reject ambiguous requests, missing references on relative requests and stale revisions. A delayed retry must never postpone a later delivery. Month follows the matching item in the saved reply. Local displays still depend on each device’s clock and time zone.

**December 22 · Calendar retry.** After an uncertain new schedule submission a phone may hold that one packet in memory until the view closes, the app leaves the foreground, access ends or the user writes again. A fresh authorized read must precede an explicit retry. Send the original request unchanged. The owner checks the receipt against active entries and retained history. No background replay. This does not authorize retry of an appliance change. Committed external Calendar changes signal Qt to reread through its private pipe. No titles, times or device data travel in that signal.

Revocation blocks further reads at Home. It cannot recall previously delivered information. The open phone Calendar rechecks every 15 seconds, clears on denial and discards its local snapshot when hidden. A refusal from Calendar alone does not imply that Files has been revoked. A separate Files request still checks the device. Stop all devices or revoke the device itself to withdraw all permissions.

Both phone clients can filter recent Calendar activity to skipped occurrences. A later occurrence links to Month only when the same owner snapshot supplies a matching schedule ID with a newer occurrence. The phone uses its current delivery time, including snoozes, and never guesses the next date from a title. This path only reads the existing Calendar grant.

### Calendar alerts in the local browser

[Alert sound](../../apps/home-web/src/TimerBell.ts) requires a user gesture, an audio context and an exclusive Web Lock scoped to the browser origin. It lasts for one tab visit. Reload or page exit releases the lock. No notification permission, device token or household content is saved.

While enabled the tab listens for anonymous signals over authenticated loopback `GET /api/agenda/changes`. A single byte on connection and after each committed Calendar change prompts a new read. Phone credentials cannot open this stream. A hidden tab requests deadlines and due flags using `tick` with `alerts: true`. It receives no title or history. The ordinary tick still omits reminder deadlines. Only a previously observed pending item freshly confirmed due within 15 seconds can ring. A missed deadline read gets one retry. The running browser can suspend timers and audio, so this does not replace the device's alert path.

The [Calendar owner](../../apps/home-desktop/garden-view/agenda.cjs) arbitrates sound across Qt and local browser profiles. After a pending reminder becomes due, each audible client sends only its observed IDs and delivery times to `chime`. The owner serializes these requests with edits, checks the saved due state without advancing it, and grants playback once per delivery within 15 seconds. Claims never dismiss an alert. The bounded in-memory record expires with the owner. Startup ignores already due reminders. A paired phone cannot claim playback, even with Calendar access. A lost grant reply, a muted output or suspension can mean silence. Keep the due item visible and never replay an uncertain sound.

### Cancelling a phone review

A cancelled Gyro review cannot authorize a later action. [Android](../../apps/home-android/trial/ReviewUpload.kt) checks consent and appliance expiry again when the connection yields its output stream. [iOS](../../apps/home-ios/trial/GyroReview.swift) ties the displayed action to a single live review, even when two requests are identical. These guard pending work. They cannot retract bytes already sent or cancel an action already accepted by Home.

**December 23 · Interrupted requests.** During a slow iPhone review or write, keep the open panel’s 15-second permission check running. Use an independent Calendar list or Smart Home status read scoped to that operation. Discard successful snapshots. Ignore transport failures and stale replies. On denial, clear the panel and mark any pending change unconfirmed. Never retry a command automatically. The [iPhone fixture](../../apps/home-ios/tests/PendingAccessTests.swift) holds the original reply to exercise withdrawal.

On Android the notification shade can cover a resumed activity. The [household panel](../../apps/home-android/trial/HouseholdPanel.kt) tracks focus on its own window and on the Gyro request and confirmation dialogs. Leaving a request cancels dictation, drops its draft and invalidates the pending response. Returning requires a fresh read. Opening a Calendar editor or date picker inside the app keeps that editor active.

## Selected appliances on a personal phone

**December 22 · Manual controls.** Only the local browser owner can [share appliances](../../apps/home-desktop/README.md#pair-a-personal-phone) after pairing. Each [grant](../../apps/home-desktop/garden-view/appliance-grants.cjs) names one paired device and up to 16 controllable Home Assistant entity IDs. A phone can request a filtered snapshot, refresh, set a selected light or thermostat, or run Evening on selected lamps and retry its own failures. A later switch cancels an earlier pending retry for that lamp. Home keeps the server address, token, connection management and other devices private. The independent Qt session cannot be delegated.

Give physical controls a shorter lifetime than Files or Calendar. Keep the grant in memory for at most an hour. Polls never extend it. Bind reviews to the exact grant and inventory revision. Replacing a grant, reconnecting Home Assistant, stopping pairing or restarting Home invalidates earlier reviews. Phone access uses the existing pinned connection and a separate permission check before the request, each control call and the response. Revocation aborts outstanding checks. Home cannot reverse a change that already reached the device. After an uncertain result refresh the observed state rather than sending the command again.

## Phone requests through Gyro

**December 22 · Review and confirm.** The phone can use [iOS](../../apps/home-ios/trial/GyroSpeech.swift) or [Android](../../apps/home-android/trial/PhoneSpeech.kt) on-device English speech to fill an editable field. Never automatically send a transcript, start listening on permission grant or fall back to cloud speech. Typing and manual controls remain available.

Review sends only the request text and any required revision over the paired connection. Use the [shared grammar](../../apps/home-desktop/garden-view/GyroRequests.js) on Home. The Calendar operation `reviewTimer` returns a duration without advancing the schedule. Smart Home’s `reviewAppliance` resolves a single named light or thermostat from the current grant and revision without contacting Home Assistant. Private and unknown names produce the same refusal. Neither review stores a transcript or grants permission. Confirm with the ordinary timer, switch or thermostat operation, which checks access again. A light must still have its reviewed name before Home sends the change. A Files grant alone authorizes neither path.

## Reading grants in Atlas

**December 19 · Qt preview.** Only an explicit request from the private desktop pipe for the current installation's Settings identity and library revision can expose the paired-device list in [Meta](../../apps/home-desktop/README.md#meta-in-atlas). The owner checks visibility first. The [inspector](../../apps/home-desktop/garden-view/devices.cjs) returns at most 16 names and access levels plus sharing and re-pairing status. It never sends device IDs, host addresses, invitations, pins or credentials. The list is local. Reading it does not contact a phone, start a listener or change a grant.

A change in persisted grants invalidates both panes independently of the library revision. The [navigation model](../../apps/home-desktop/navigation/GardenNavigation.h) discards outstanding request IDs before notifying the view. The names also clear when leaving the preview. Only the existing local browser flow can change pairings. Home automation devices remain outside this capability.

## Imports

Native drops send local file URLs to the existing review and copy workflow. A browser has no native path capability. After confirmation it sends a bounded manifest and the selected bytes to the authenticated loopback endpoint. The owner streams them to an exclusive temporary directory, validates relative paths and lengths, and imports through the same engine. Normal completion or handled failure removes the temporary files. Browser staging requires additional free disk space. Prefer the desktop review for large transfers, interrupted work and recovery. After unexpected process termination check the import status and review before repeating a drop.

## Alternatives and limits

Exposing the browser listener would also expose administrative routes. A second mobile database would add conflict resolution before we need offline authoring. This preview instead keeps a single live owner. Production still needs physical-device tests, platform signing and permissions, independent review, credential rotation and recovery, and household-specific grants before sharing outside the owner's own devices.
