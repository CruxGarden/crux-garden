# 0118 · Profiles, Shared and Conversations

Accepted for the Home feature branch. Extends [local storage](0105-home-storage.md), [Atlas locations](0115-atlas-locations.md) and [visit authority](0116-visit-authority.md).

## Identity and ownership

One person unlocks Home at a time. Remember the last selection and ask for a PIN on every launch. Claim the existing Library when creating the first profile. [Admin approval](0119-profile-connections.md) is required to add another profile. A paired phone acts for its owner, within the device grants. It cannot pick a different profile.

The picker runs before any personal service. It passes PINs over a private process pipe. The local profile index keeps salted PIN verifiers, failure counters, the last selected person, a short-lived session digest and each Library's expected identity. A new login replaces the previous ticket. On switch, stop the old service and discard its entire UI before showing the picker. The PIN controls application access. The operating system account still owns the files. Disk encryption and protection from an administrator are separate concerns.

The first person keeps Home-v1. Other people get independent Home API directories under Profiles-v1 with their own hierarchy, history, preferences and device grants. Bind the original claim to Profiles-v1.owner. Missing or mismatched records must fail closed. Back up the marker, index and all owners together for machine recovery. An individual Library export does not transfer other people or conversations.

## Sharing

Shared has a separate local graph. A transfer to or from it makes a reviewed copy. Revoking permission does not recall an already accepted copy. Home and Shared include local Admins and Members, including future profiles. Children need the corresponding grants. A direct or group thread belongs only to its resolved membership. Build membership from the unlocked sender and locally issued person IDs. A name is display text. Keep per-person read positions and deduplicate retries by sender and request ID.

Phone access to conversations and Shared requires separate grants. Editing Shared also requires edit access. Recheck permissions when the request completes. A remote peer has no access through those grants. Continue to use an invitation to a particular Visit, then review individual file transfers there.

## One drawer, distinct audiences

The right pane is independent of Atlas and the current route. Opening a conversation preserves the left navigation and work surface. Narrow layouts cover the work temporarily. Context stays local until the user adds the displayed title to a draft and sends it. A title conveys no capability to open a file.

Keep recipient type and location explicit in routing. Local people use profile IDs, connected people use an accepted Visit, and Gyro uses the selected local or remote provider with its own topic and consent. Human text cannot execute tools. No group history is forwarded to an agent. AI Off leaves human chat and Shared usable. To address an agent in a mixed thread, select messages, review the recipients and confirm. A request targets one connected model and identifies a fixed set of messages. The owner resolves membership, orders the selected text, checks the model selection and both phone grants, and checks access again at completion. A second agent receives exactly the original selection. The owner attributes each response in the thread and creates no private Gyro transcript. Remote requests require explicit consent. Replacing or disconnecting the model invalidates its handle. An uncertain provider request cannot be replayed by a network retry.

## Local media

A profile can attach one photo or clip up to 16 MiB. Transfer in 48 KiB blocks over the authenticated Conversations channel. Stage at most four incomplete files in memory for five minutes of inactivity. A phone grant replacement invalidates an in-flight upload. Persist the bytes and message in one transaction. Retrying the same upload and send cannot change the audience or create a duplicate. Never use a client path as a server filename.

Reading a thread returns only the type and size. Check the current profile, grant and message membership for each requested block. Open on explicit action and release temporary content on dismissal. Recipients receive the original media, including any embedded metadata. A selected caption is text. Never attach the file to inference or include it in scope discovery.

## Scope and identity

The Atlas tab selects an exact item through its live membership in the current owner's projection. A new thread gets its own random room ID. It is independent of its location, recipients and first message. Retry with the original request ID to recover the same room. Two notes with the same name stay separate. Moving or renaming a note keeps its identity. Never send a private item ID or the owner's current display title to another person. A recipient sees the thread in their own inbox. Resolving an old room identifier requires the exact audience, including the current sender. The global index includes all these conversations. A scoped Gyro topic also has a private local association. Strip that association before requesting inference.

## Alternatives

Switching a renderer filter over a single personal Library would leave searches, workers, browser tabs and permissions attached to the previous owner. Putting chat in the center would replace the location under discussion. Instead the Conversations tab in Atlas opens its location on the right.
