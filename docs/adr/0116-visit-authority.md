# 0116 · Local control during visits

Accepted for the Home feature branch. Extends [family visits](0114-garden-visits.md) and [Atlas locations](0115-atlas-locations.md).

## Decision

Treat the peer as independently operated and potentially modified. A visit proves neither a person’s identity nor permission for some future action. Our Home owns the participant label, exit, consent and destination. Treat messages, titles, projects and files as untrusted data.

- The personal visit header remains outside the shared editor. Keep the local contact name or guest label and exit visible during expanded Builder. The dedicated call view has its own controls. Do not allow a project to draw over system decisions.
- Use separate collaboration channels. Turning off Builder closes both project and music channels for that visit without hanging up. Leaving or losing the visit must not flush a pending draft as a final send. An explicit end of editing can synchronize the final edit. Already transmitted material cannot be recalled.
- The local user reviews the intended recipient and files before a new offer, including a single device file. Approval of a visit cannot stand in for either party’s transfer decision. See [transaction authorization guidance](https://cheatsheetseries.owasp.org/cheatsheets/Transaction_Authorization_Cheat_Sheet.html).
- Save a frozen snapshot by explicit owner action. A [local selection from Atlas](0117-atlas-collaboration.md) also permits updating its original after review. Enforce the session, origin, owner role, input shape, size and project type on the local service. Never accept a target ID or trust marker from the peer. Only the owner sets the Connect origin on a new Library project. Keep it through edits. The marker does not grant privileges.
- Use built-in viewers for the supported formats. Shared text cannot acquire credentials, read other files, run programs, authorize payments, invoke Gyro or publish. Outside actions need separate local decisions. Exported files and independently modified clients fall outside the viewer boundary.

## Alternatives and consequences

A central approval service would exclude independent and offline use. Trusting a saved contact, a familiar Mood or a remote confirmation flag would let another client make decisions for the household. Prohibiting all collaboration would prevent the intended family experience. Keep consent close to each action instead. This adds a review step for one-file offers and cannot stop a person from sharing something voluntarily.

## Regression scenario

A familiar device invites a family member to a quiz, requests a login code, then asks for a private document. The visitor must be able to see the source, decline, block further Builder invitations, keep talking or leave. Selecting a file and canceling must send no name, size or bytes. A late edit cannot replace a reviewed copy. Reopen after restart to check the origin. Exercise a narrow phone and TV remote as well as a mouse. Use [the operator guide](../projects/home/trust.md) to route an incident.
