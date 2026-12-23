# 0114 · Family visits between Gardens

**December 23 · Required for MVP.** The first two-Home trial uses the bundled browser. The living-room experience and independent internet trials are release requirements.

## Decision

A family should be able to choose someone on the TV, hear their voice, see them if both choose video, and keep a conversation on their own Home. Each Home makes its own decisions. Visiting another household never grants Files, Calendar, lights, Gyro or owner access. Pairing a personal phone with your own Home is a separate relationship under [ADR 0106](0106-home-pairing.md).

Use a [WebRTC peer connection](https://webrtc.org/getting-started/peer-connections) for the first visit. Audio, video and ordered data channels share one connection. Keep call consent, file acceptance and text separate. The two clients negotiate capability before either captures media. A call needs a fresh answer. Both sides must be ready before either sends microphone or camera content. Leaving releases both devices. No call recording.

Both codes advertise support for audio-only answers with an optional `voiceOnly` flag. It grants no permissions. For a pending video invitation, a matching `voice` answer limits capture to microphones. On a connected video call either side can release its camera immediately and send `downgrade` for the current call. The receiver also stops its camera. Neither side changes its microphone or mute state. Unlike a temporary pause, this cannot be reversed within that call. Older Homes keep the original controls. Test with synthetic devices on direct and family relay routes before checking both camera indicators on actual TVs.

The invitation and reply contain session descriptions, including connectivity information. Share them privately. Compare a short number derived from both session fingerprints over a separate trusted channel. A matching display helps verify this visit. It is neither a saved contact nor a long-term identity. There is no directory and no public invitation service. A visitor never needs the local browser URL or its owner credential.

## Getting through to family

1. **In this build**, try a direct connection using the addresses the browsers can gather. No default address publication, STUN, hosted signaling or relays. The person exchanging codes supplies the signaling path. If opted in, the local browser can also gather candidates through a [TURN relay](https://webrtc.org/getting-started/turn-server) specified by that household. Gathering contacts the server even when a direct path ultimately wins. A server can observe network metadata. Never accept a server configuration or password from an incoming invitation.
2. **In this build**, use the available direct addresses if a configured relay stalls. Allow a brief interruption to recover in place. Preserve the draft and show a reconnecting state. A complete failure requires a new invitation. The local relay test removes direct candidates before the receiving browser sees them. A successful loopback test cannot predict reachability across two household routers.
3. **Next**, pair once with mutual approval. Use the phone to scan an invitation on the TV or move it privately. Verify each person and Garden, save revocable contact credentials in protected local storage and let both owners forget the relationship. Reject expired and replayed requests. A contact has permission to ring, never permission to open a camera. Give a household quiet hours, block and a generic missed-call indicator.
4. **Next**, keep a small set of last successful routes for each trusted contact, expiring stale addresses. Probe the LAN, reachable internet addresses and the family's explicitly approved rendezvous points. Use a reachable family Garden to forward connection requests without a global address book. Try direct connectivity, including IPv6 and coordinated NAT traversal where available. Use a consenting family relay if direct delivery fails. Bound sessions, throughput and time. Return to direct when stable. Never silently open router ports or enroll a Garden as a relay.
5. **Failure case**, if both Homes are unreachable and no trusted path remains, a local contact record alone cannot connect them. Show a simple reason and retry option. Offer external help only as an explicit choice if a hosted option is introduced. Keep messages and files at the endpoints. Support offline local work throughout.

## Data and controls

**December 23 · Live text delivery.** Two capable Homes opt into receipts in the invitation and reply. The ordered data channel numbers messages from one in each direction. A Home acknowledges only the next valid message after handing it to the live conversation. Only the next matching receipt for an outstanding message can advance delivery. Stop the visit on a sequence violation. Without this capability, continue using plain text with no delivery label.

Delivered means the other Home reported receipt. It makes no claim about reading, disk storage or a future connection. Never retry automatically if a visit ends with unconfirmed text. The counters expire with the connection and stay out of saved conversations. A future inbox needs durable IDs and deduplication across visits before any offline replay.

In this trial the owner can save up to 200 visible text messages as a named local snapshot. The personal API scopes each snapshot to the Home profile. The private files are plaintext on disk under `Home-v1/visits`. They are excluded from Atlas, Gyro, device grants and Home backup. OS-level copies remain possible. Deleting a local snapshot cannot recall another person's copy. File offers require a separate accept and download action. No file is opened automatically.

For release, use private per-person history with stable message IDs, delivery acknowledgements, retention controls and a deliberate backup choice. Never show private history on an unattended TV. Keep the shared screen separate from the owner API. A shared screen may receive only the approved call and explicitly selected items. Prove safe return using [ADR 0112](0112-tv-clients.md). The [TV probe](../../os/poc/visit/) is for synthetic media only.

## Alternatives and release checks

The [Iroh trial](../../experiments/remote-task/README.md) exercised remote task access. It remains a candidate for authenticated contact routing. Full Garden replication, sending owner URLs, and mandatory provider accounts are unsuitable for a family call. Evaluate relay software separately before shipping a listener.

Run the [Visit checks](../../tools/parity/README.md#check-garden-visits). Then test two separate household networks, a sleeping peer, changed addresses, unavailable UDP, a busy or revoked relay, partial file transfer and disconnect during consent. Test calls on both installer architectures with TV speakers, real cameras, echo cancellation and remote control. Verify the camera indicator and hardware release after ending, losing focus or switching profiles. Keep private network addresses, credentials, titles and transcripts out of logs.
