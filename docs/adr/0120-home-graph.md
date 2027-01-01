# 0120 · Home uses the local Crux Garden API

Accepted on the feature branch. Extends [Atlas locations](0115-atlas-locations.md), [Profiles](0118-home-profiles.md) and [Connections](0119-profile-connections.md).

## One identity for each item

Home is a client of the Crux Garden API. Give each independently addressable item a Crux. Represent each relationship with a Dimension. A new view of an existing item keeps its identity. Orbit, a search result and a Library row can all point to the same file.

| Dimension | Question | Examples |
| --- | --- | --- |
| Garden | Where does this belong? | A file in a folder, a message in a room, a turn in a Gyro topic |
| Graft | What else refers to it? | Bookmarks, collection entries, tags, links in notes, membership and appearance |
| Gate | Where did it come from? | Conversation context, sender, selected sources and attachments |
| Growth | Which deliberate version is this? | A marked state that a note can reference |

Use the relationships that apply. A change to a setting does not create a marked version. Current playback, a focused control and the page within an article are state of the open item. A page inside a running Builder app stays part of that app.

## Ownership and access

Use the pinned runtime's public `content` and `addresses` exports. The service owns persistence and resolves the current placement. Desktop, web and paired clients pass Atlas addresses through the same authorization boundary. Private tools can return their address with a successful operation through `X-Home-Location` or the native reply. Grant checks still apply on every read and write. Knowing an address or following a Dimension never grants access.

- The installation graph in `people.db` owns profiles, personal Home references, Mood, the single subscription binding, conversations and contact relationships. A personal Home reference uses the authenticated Library's root ID. Each person's private location stays separate from the shared conversation. Only messages explicitly selected for an addressed agent may enter its request. AI Off still applies.
- Guided setup is presentation state. Desktop and web keep separate validated step names on the authenticated profile Crux. A paired phone keeps its step locally and clears it on unlink. The guide cannot grant access. It uses the normal editor and Atlas routes, and remembers a new note’s identity only in the unlocked session.
- A profile's private graph owns its Library, tools, saved references, tags, calendar entries and Gyro history. Shared keeps its separate store. Atlas only shows targets that remain available to the viewer. A direct link in a note can create a Graft after local resolution. A pasted URL or a path that depends on an existing Gate or Graft cannot create authority.
- On phones, saved visits use the portable API record format under the current pairing. The common [fixture](../../tools/home-runtime/portable-content.json) checks the format across runtimes. Private keys, PINs, grants, staged bytes and provider credentials remain in their existing protected stores. Billing and usage still come from the hosted account service.

## Location and saved content checks

- Desktop and web clients use the authenticated owner directory. Native paired clients take a panel address from an authorized response. A phone has no directory endpoint. Discard stale addresses on a failed request, profile change or grant loss. Calendar and Smart Home are public tool names in Atlas. Their phone conversation scopes require live grants. A room can still be available to its members without revealing the author’s private location.
- One [saved transcript](../../tools/home-runtime/portable-transcript.json) exercises the desktop, Swift and Kotlin readers. Each saved visit places its messages and participants under the visit. A sender Gate connects each message to a participant. A missing name or time stays missing. Participants exist within that save, without matching them to contacts. A saved Builder draft has its own placement.
- [Gyro history](../../apps/home-desktop/garden-view/gyro-recovery.test.cjs) uses sender Gates to a private, profile-local speaker and the installed Gyro. Each answer has a separate Gate to the question. Upgrade existing pairs in order, then reject missing or inconsistent links. The transcript stays protected.
- [Shared](../../apps/home-desktop/garden-view/shared-folder.test.cjs) links each item to its last writer with a Gate. The byline is the name at the time of writing. Use a writer identity local to this Shared folder, never a personal profile ID in a response. Old bylines have only a name, so give each one its own anonymous identity. Keep a reviewed copy independent of its private original.
- An unlocked supervised profile can revisit its own saved conversations. The history endpoint and its location use the same personal-client check. Paired devices cannot request that history. Opening it does not grant permission to call anyone.
- Paired phone labels live under the issuing profile’s Devices panel. The private transport stores pairing and access data separately from each portable content record. [TV contacts and groups](../../tools/home-runtime/tv-gardens.test.cjs) keep local names and portraits in private records. Each group has three local participant placements linked by Grafts. Never identify the same person across calls by matching a key or a display name.
- Calendar places active schedules and visible activity under Calendar. One activity Crux represents an occurrence, including subsequent snoozes or dismissal. A Graft refers to the schedule even when it has been retired. The [migration check](../../apps/home-desktop/garden-view/agenda.test.cjs) interrupts the write and reopens the previous schedule. Delivery counters and internal timing state remain private metadata.
- [Owner and paired checks](../../apps/home-desktop/garden-view/household.test.cjs) exercise grant changes. [Browser checks](../../apps/home-web/tests/locations.test.cjs) and the [native journey](../../apps/home-desktop/tests/ProfileJourney.h) switch scopes with a real Library selection behind the panel. [iPhone](../../apps/home-ios/tests/ProfileSpaceCheck.swift) and [Android](../../apps/home-android/tests/AtlasNavigationCheck.kt) verify the paired path contract.

## Outside items

An article's edition and decoded path determine its address. A reconnect gives live devices a new namespace. These addresses are computed in memory. Reading and controlling external items must not create a saved copy or browsing history. Keep a copy only on an explicit save. The reader still requires a live selection for this client and edition. Device responses include only authorized targets.

## Upgrades and verification

Migrate existing content within its owner boundary. The installation schema upgrades transactionally to version 4. A creator Gate connects each explicitly created conversation to the profile that started it. Use the private room index for the upgrade. Implicit chats have no recorded creator. Membership and permission checks stay separate. Atlas adopts earlier bookmarks and named collections on first use. Tags retain an indexed projection for search. Existing note links are processed in bounded background slices. Saved visits can be read locally without an upload. Leave existing contact credentials intact when adopting names.

The repository pins an archive from the API's packaged local runtime. Rebuild it with the API packaging script, run `npm pack` on the resulting local runtime, then update the Home vendor file, lockfile and build provenance check together. The existing five checked build patches still apply to the private bundle. Do not edit installed modules.

Run the packaged service tests against a disposable Home. Check that restarts preserve identities, failed migrations roll back, private targets stay out of Atlas, and a revoked grant or a different pairing cannot read through a saved address. Run the native navigation checks and compare the desktop reader with the API on the same edition and path.
