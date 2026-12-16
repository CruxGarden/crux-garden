# Garden Network evaluation

**December 16, 2026 · Research and proposed experiment.** No networking stack has been selected. No live trials have run.

**Could two households pair new Gardens and keep sharing if the networking provider went away?** This is the deciding question for Causeway, libp2p and Iroh. A successful transfer between already connected devices answers only part of it.

## The household experience

One family invites another to view a holiday album. Both households confirm who is connecting. The host shares one album for viewing and one file for copying. The visitor can play a video without discovering the host’s other albums, household profiles or services. The host can see who has access and stop sharing during playback.

Start with this [Home MVP story](README.md#mvp-stories-to-prove). The same connection could later carry a [Show and Tell](../../../ROADMAP.md#show-and-tell) session or a [Family Game Night](../../../ROADMAP.md#family-game-night) invitation. Each activity would define its own permissions and session rules. Public publishing, off-site backup, multiwriter sync and shared AI compute have separate availability and trust requirements. Leave them outside this trial.

## What Causeway offers

[NetcoreNetwork describes](https://www.netcore.network/learn) a distributed directory that helps devices locate and authenticate peers. [Causeway](https://www.netcore.network/causeway) exposes those functions through a command-line client and an advertised SDK. It offers WireGuard and WebRTC data channels. Application traffic can go directly between devices. The [launch announcement](https://www.netcore.network/press/introducing-causeway) also describes decentralized fallback relays.

[Causeway Drop](https://www.netcore.network/drop) shows mutual approval and temporary file sharing. The [NetcoreWorkspace repository](https://github.com/ankitanetcore/NetcoreWorkspace) shows how to reach a hosted application through Causeway. Its MIT license covers that example application. The repository explicitly excludes Causeway.

**Evidence as of December 16.** The [product FAQ](https://www.netcore.network/causeway) describes a test network and promises source for the underlying network at mainnet launch. [Netcore’s homepage](https://www.netcore.network/) lists January 15, 2027 as the target. Verify what ships. The [EE Journal interview](https://www.eejournal.com/article/the-internet-if-a-wants-to-talk-to-b-why-does-c-need-to-be-involved/) explains the founders’ design. This review found no independent Causeway security audit or reproducible connection and streaming benchmarks.

## What Garden must control

- **Identity and consent.** A device connection identifies a peer. [Local services](README.md#how-the-pieces-fit) decide which household member can share, which recipient may act, on which items, for how long. Apply the same checks to Home, Gyro and automation. Keep the catalog private until a grant exists.
- **Invitations.** Test a short-lived, single-use invitation that authenticates the intended peer and carries enough information to reach an initial contact. A known reachable Garden may assist. Test expiry, reuse and mistaken identity.
- **Data access.** Expose only the named share operations. Keep the unrestricted local API and administrative services private. Recheck access on reconnect and stop new reads when a grant ends. A recipient may retain bytes already copied or buffered.
- **Relay operation.** Some networks [require an intermediary](https://www.rfc-editor.org/rfc/rfc8656). A reachable third Garden may volunteer to carry end-to-end encrypted traffic. Require opt-in, visible usage, time and data limits, and a way to stop. Document the addresses, identifiers and timing information each participant can observe.
- **Recovery.** Explain whether a peer is asleep, a route is unavailable or access ended when known. Offer a retry or new invitation when appropriate. Local work must continue offline with AI off.

## Candidates to compare

| Candidate | Why test it | What needs proof |
| --- | --- | --- |
| [libp2p](https://libp2p.io/docs/circuit-relay/) | Start here. [Circuit Relay v2](https://github.com/libp2p/specs/blob/master/relay/circuit-v2.md) defines reservations, duration and data limits. | Can a household run a bounded relay with adequate streaming capacity? Measure the work to integrate discovery, invitations and reconnect. |
| [Iroh](https://docs.rs/iroh/latest/iroh/endpoint/struct.Builder.html) | Supports explicit endpoint addresses, custom relays and removal of default address lookup services. | Can invitations and Garden-operated infrastructure maintain reachability across address changes with public defaults disabled? |
| [Causeway](https://www.netcore.network/causeway) | Potentially packages discovery, authentication and connection management together. | Verify SDK access, independent operation and relay control. A CLI demonstration alone cannot establish product integration rights. |

### Questions for Netcore

1. Which client, SDK, node and relay sources and build instructions are available? What terms allow inclusion in [Crux Garden OS](../../adr/0101-home-platform.md) and standalone Home, including updates and redistribution? The [public EULA](https://www.netcore.network/eula) restricts redistribution. Obtain the applicable SDK terms, pricing and any usage fees.
2. Can fresh devices pair offline and across households using only an invitation and reachable Gardens? Which network services, keys or registrations are mandatory? Can existing identities survive a testnet transition or provider shutdown?
3. Can a household run, choose and limit a relay? How is end-to-end encryption maintained when relaying? What happens if a relay goes away mid-session?
4. Who can observe or retain endpoint addresses, peer relationships and lookup records? The [site privacy policy](https://www.netcore.network/privacy-policy) leaves protocol metadata unclear. Request a threat model, independent assessments, an update policy and measured results across home and mobile networks.

## Three-Garden trial

Use isolated profiles and synthetic media on three devices. **A** hosts the album, a private decoy album and a file with a known checksum. **B** receives the invitation. **C** is a reachable, consenting relay with no album access. Repeat the same scenarios for each candidate. Keep device builds, file sizes, playback bitrate and test duration comparable. Record any infrastructure required outside these three devices.

| Step | Exercise | Evidence required |
| --- | --- | --- |
| 1. Offline LAN | Start fresh A and B on one local network with internet disconnected. Discover, confirm and share. | No cloud registration. No catalog before approval. B sees only the selected items. Expired and reused invitations fail. |
| 2. Separate homes | Move B to a second network. Connect, copy the file and play the video. Repeat with B on a mobile hotspot. | Record direct or relayed path, checksum, time to first frame and stalls. A direct connection on one network does not qualify another. |
| 3. Relay | Use a test network where direct connectivity fails. Enable C, reach its quota, then withdraw consent. | Show encrypted forwarding, actual usage and enforced limits. C cannot read content. With no remaining route, Home explains the interruption and local work continues. |
| 4. Reconnect | Change B’s address, restart A and test sleep and wake. | Reestablish approved access without widening it. Record recovery time and any manual action. |
| 5. Provider unavailable | Keep ordinary internet and C reachable. Disable vendor discovery and relay services. Repeat with existing peers, then fresh profiles and a new invitation. | Verify first contact, transfer and reconnect separately. Record any hidden dependency on cached addresses, accounts, vendor lookup or fallback infrastructure. |
| 6. Revoke | Revoke B during playback. Retry reads, restart B and reconnect through C. | No further authorized reads, browsing or replay of old grants. Previously copied files remain on B. |

## How to decide

For each run record the candidate version, platform, network type, route, attempts and successes, connection and recovery times, throughput, playback stalls, relay bytes, CPU and memory use. Keep failure reasons and sanitized configuration with the results. Exclude secrets, invitation contents and personal addresses. Mark untested cases **unknown**.

A core dependency must support independent first contact and recovery, scoped access and revocation, bounded encrypted relaying, and a maintainable distribution and security update path. A required external operator rules out that candidate for the core. Missing evidence keeps the decision open. Compare integration effort, reliability, cost and resource use among candidates that pass. Record any eventual platform choice and rejected alternatives in an architecture decision.

**Next review.** Check the actual Causeway release and SDK terms after the announced mainnet date. If a prototype is authorized, begin with the offline album test using libp2p and repeat it with Iroh. Include Causeway when access and terms permit. The plan makes no release commitment.
