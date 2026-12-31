# 0117 · Build together from Atlas

Extends [Atlas locations](0115-atlas-locations.md) and [visit authority](0116-visit-authority.md) for two personal desktop Homes.

## Decision

**New Crux** saves a typed project through the existing Library commands. Home defaults to Library. A writable Library folder can supply the parent. Atlas follows the saved ID. A location and an invitation serve different purposes. Copying an address confers no authority.

**Invite to build** opens the local Connect client. A single-use selection expires in 15 minutes. Claiming it requires the local personal session and matching origin. Strip the launch fragment immediately and keep the resulting project grant in memory only. A Home holds at most eight pending or claimed selections. A claimed selection expires after four hours or earlier on release or Home shutdown. Never send a selection, grant, local route, folder identity or owner credential over WebRTC.

Let the owner inspect the recipient and snapshot. Send the kind before acceptance. Only exchange editable content once both participants agree. The existing two-person visit carries an ordered channel. The v2 project protocol tracks the agreed text, one outstanding edit per participant and the current draft. Merge deletions against characters the author saw. Simultaneous insertions at one position put the inviter first. For a conflicting pixel keep the inviter's color and explain the conflict. Music uses two independent parts. The guest can decline, stop Builder or leave.

Saving is independent of editing. Review freezes the proposed content. Only the local owner can approve replacing the selected project's contents, retaining its ID, parent, kind, origin and name. Re-read through the authorized projection when claiming and before saving on the serialized owner queue. Reject a missing, moved or changed original. A new copy has its own ID and Connect provenance. Closing the session grants no continuing access.

### Builder apps

An App invitation shares the editable design after acceptance. Preview parses the same page grammar as desktop. A link can refer only to a named page in this design. Each participant has an independent, short-lived play session. Names, counters and text are inert UI content. The owner reviews a frozen snapshot before saving changes to an original. That approval preserves an existing shortcut. Keeping a guest copy records its Connect origin. The owner refuses to create an Apps shortcut for a guest copy.

### Resuming a visit on a phone

A phone may start a new invitation from a reviewed draft saved on that device. Its picker lists draft names and dates without chat entries or bodies. Opening one shows its contents and the current recipient locally. The same project and music channels handle fresh acceptance. Keep the archive ID, private copy name, contacts, previous conversation and owner grants off the wire. Editing starts a new session and cannot change the saved snapshot. The isolated visit page has no route to the paired Library.

After a peer disconnects, stop sharing and retain the local review until dismissal. Unsent text and messages lacking a receipt cannot enter saved conversations. A subsequent visit starts empty.

## Trade-offs and checks

Taking turns prevents simultaneous creation. Granting a visitor write access to Library would bypass local review. A persistent shared database would require membership, revocation, offline reconciliation and history policies. Keep this version bounded to one live pair and built-in project formats. A disconnected draft can diverge. Save a local copy before leaving and invite again to resume work.

Test crossing insertions, deletions, composition, malformed messages, slow acknowledgments, consent and disconnect in the [protocol suite](../../apps/home-web/tests/shared-project.test.cjs). Exercise stale selections, concurrent writers and expiry with [Home](../../tools/home-runtime/home.test.cjs). Use [two disposable Homes](../../tools/home-runtime/atlas-builder.test.cjs) to check the bundled clients together.
