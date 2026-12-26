# Family room trial

One call can start with two people, grow to eight test participants and move between a direct WebRTC mesh and two independent [LiveKit](https://github.com/livekit/livekit/releases/tag/v1.14.1) servers. Each participant runs in an isolated Chromium context. Playwright launches the browsers and sends single-use invitations. The controller and both servers run on one computer. Use only disposable test files. The trial uses synthetic media and temporary identities. It has no connection to a real Home account or external relay.

## Run on a development machine

Use Node 22.23.4 for this trial. A transitive client dependency requires 22.22 or newer. Put the LiveKit 1.14.1 server executable for your platform on your PATH. Leave it stopped. From the repository root run

```sh
npm ci
cd tools/home-runtime/family-room
npm ci --ignore-scripts
node node_modules/playwright/cli.js install chromium
export LIVEKIT_SERVER="$(command -v livekit-server)"
npm test
npm start -- 4
```

The trial pins its own browser driver and certificate tools. It requires no Home API package. Browser output stays muted even in the visible trial. The full Chromium download is for the visible trial. CI needs only the headless shell. Use an absolute path for LIVEKIT_SERVER. Run the demo on a Mac or Linux desktop with a display.

1. Open the Rowan and Birch windows. Turn **Test mic** on in Rowan only. Choose **Join with video** in each. Birch starts muted. Each starts on **Decline**. Arrows follow the visible rows and stop at the edges. Enter or Select activates a button once per press. Back or Escape leaves. If a selected guest leaves, focus returns to **Manage people**.
2. Choose **Audio only** in Willow. Join Fern with video. In Auto the two-person direct path gives way to an eligible forwarding Garden. Colored lights are synthetic live video. Test audio goes through the actual media stack with local speaker output muted.
3. In Rowan, mute and choose **Pause video**, then choose the other Garden under **Move call**. Pausing keeps your camera track open and sends black frames. Verify that audio stays muted and video stays paused until you choose **Resume video**. Leaving releases the tracks. Everyone must receive all expected streams before switching. Check the same tile order, microphone choice and audio-only participant. Try **Manage people** to remove a guest.
4. Repeat with someone choosing **Direct** before joining. A request to forward through a server must fail. **Hosted** restricts that participant to the two designated servers. Incompatible choices prevent admission.
5. Close the windows or press Ctrl+C in the terminal. The [automated trial](visit.test.mjs) also kills the selected forwarding process and checks delivery to the survivors. Elapsed times include test and rendering work. They do not measure gaps in audible speech.

## Scope

### Choose a forwarder

In **Auto** or **Hosted**, choose **Either Home**, **Birch only** or **Willow only** before joining. **Auto** also permits a direct call. **Direct** never forwards through either server. Allowing the standby control connection is a separate decision. A handoff requires every remaining person to approve standby control and a route available there, either direct for everyone or Willow for everyone.

Try the [three-person failure check](visit.test.mjs). One guest leaves **Auto** on and chooses **Willow only**. A manual move to Birch fails. Stopping Willow moves the group to direct with mute preserved. A deliberately incorrect instruction to use Birch closes the guest’s devices. Both servers are local test processes. The [Home app](../../../apps/home-desktop/README.md#check-possible-hosts) only plans potential hosts.

### Ring a saved group

While other owners are deciding, **Cancel** keeps keyboard focus after **Save group**. Escape, closing, reloading or navigating away from a pending owner review cancels setup for everyone. Repeat the review in all private windows to start again.

Run `npm start -- 3 --ring` in this directory. Add `--standby` to offer an optional backup. Keep the whole trial on this machine.

1. Compare the names and all nine digits in the three private owner windows. Each owner chooses **Save group** within two minutes. A TV alone cannot grant permission. This lets Rowan ring this exact group during the trial. It grants no media access. The test Homes and their browser windows restart.
2. On the Rowan TV choose **Ring group**. The other TVs initially show only their own name. Each Home verifies the caller directly before displaying **Rowan is calling**. The first selected action is **Decline**.
3. Compare the new code on every screen. The invitation gateways and call keys have changed. Choose **Codes match** everywhere within 30 seconds of ringing and before the two-minute introduction expires. A decline or missed ring ends this attempt for everyone.
4. Choose a route and whether to join on each screen. The microphone starts off. Allowing a backup, joining with video and opening chat each require a separate choice. Try **Forget group** to withdraw this Home's permission.

Before everyone answers, try **Stop ringing** in one owner window. This cancels the call for everyone, including TVs that already answered, and revokes that owner's permission for future rings. Their saved contacts stay intact. The trial supplies separate owner windows in place of real owner authentication.

The [ring checks](ring.test.mjs) use disposable identities and exercise a restart, timeout, decline, an accepted call and withdrawal. A private directory per simulated Home retains its test identity, contact fingerprints and approved group between restarts. Normal CLI exit removes the directories. A forced shutdown may leave temporary files. There is no background listener on a real TV.

### Chat during a paired call

Run `npm start -- 3 --pair --standby` with the setup above. Match the codes, approve Willow as standby on all three screens and join with **Audio only**. Use test text only. The family gateway can read the messages, even when the audio goes directly between Homes.

1. Choose **Open chat** on two screens. Check the names next to **To**, type a message and press **Send**.
2. Open chat on the third screen. It starts empty. Changing the audience also clears unfinished drafts. On a TV remote choose **Hello** or **Sound check**, then **Send**.
3. Press Back to close chat and stay in the call. Moving the call to a new route also closes chat. Each person can reopen it once connected.

Each open screen keeps at most 50 lines in memory. Each message can contain up to 512 characters. There is no saved group transcript or replay. Run `node --test chat.test.mjs` to [check the audience and recovery](chat.test.mjs) with simulated participants, including a host failure. This trial is separate from the personal browser visit.

### Share a file with one person

1. Run `npm start -- 3 --pair`. Check the names and nine digits together, then choose **Codes match** on each screen. Choose **Direct** and **Audio only** on all three.
2. On Rowan choose **Share files with Birch**. Birch has 30 seconds to allow or decline. This opens a private exchange in the call. It gives neither person access to the other's folders.
3. On Rowan choose **Send file** and select a disposable file. Birch sees the name and size. Choose **Decline file** once. Offer the file again, then choose **Accept file** and **Download file** on Birch. Willow should see neither the offer nor the contents.
4. Choose **Close sharing** before leaving. Save the download first. A connection change ends the exchange and discards unsaved downloads. Hosted calls cannot transfer files. Moving back to Direct requires a new exchange.

Use a keyboard or pointer for the system file picker. A standard controller can move with the D-pad, select buttons with the bottom face button and go back with the right face button. Release held buttons after changing windows. Back closes sharing or chat before leaving a call.

Run `node --test files.test.mjs tv.test.mjs` for the [three-browser transfer checks](files.test.mjs) and [controller checks](tv.test.mjs). This group trial has no access to the personal Home file store. Use test data only.

### Come back to a group call

[Reconnect tests](reconnect.test.mjs) simulate losing a camera during a move between hosts and losing a microphone just before control resumes. The affected Home must show **Capture ended** and stop every copy of its tracks. The other two Homes must reconnect without the departed participant. These tests use synthetic tracks on loopback.

Changing hosts cancels votes and approved device choices tied to the previous host. A new return request during the switch shows **Waiting for the call to reconnect**. If the move fails but the original host stays connected, everyone there can still vote. The 30 seconds include time spent waiting for the route. The returning person can cancel throughout.

Run `npm start -- 3 --pair --standby` from this directory. Compare the codes on all three screens and join via **Hosted**. In Rowan, choose **Leave**. The others stay in the call. Within a minute, use an arrow and Select on **Ask to return**. Both remaining callers must choose **Allow Rowan** within 30 seconds. Rowan then has 30 seconds to choose a connection and join. The test microphone and standby both start off. No camera starts without a new choice.

Repeat with one person declining. The request ends while the remaining call continues. Removing a guest or forgetting the group prevents return. A brief control interruption still follows the existing reconnect policy. This [exercise](return.test.mjs) requires the original page, Home process and primary gateway. It does not cover restarting a lost Home into a live room.

Run `node --test restart.test.mjs` here with the dependencies above to test a lost organizer. Three disposable Homes use a hosted call with a standby. The organizer process exits with an unfinished profile write. Check that its media stops, both guests stay on Birch and neither inherits organizer controls. The next trial reuses the profiles, requires a fresh invitation and comparison, and starts with no media or standby selected. It then connects over direct audio. This tests a new session after closing the old one. Rejoining the running call after a Home process restart remains separate work.

### Who can use the invitation

The harness provisions a different temporary [contact key](contacts.mjs) for each simulated Home. Each browser can request a proof from its own fixture for a known gateway. The gateway must verify both the one-use invitation and a fresh signature from the intended contact before showing the join controls. Reconnecting and transferring to Willow each require a new proof. The [contact checks](contact.test.mjs) try a forwarded invitation, another key under the same name, an old challenge and a proof intended for a different gateway.

### Compare a group code

Run `npm start -- 3 --pair --standby` from this directory. In each window check the names and compare all nine digits with the others. Choose **Codes match** on every screen within two minutes. Cancel has initial focus. Back, a mismatch or a closed screen during review cancels the whole introduction. Each person then chooses whether to join and which routes and media to allow.

Follow the standby exercise below. After recovery, choose **Forget group** in one window. **Keep** has initial focus. **Forget and leave** withdraws this Home's invitations and stops its signing process. The other two stay connected. In a pair, both leave. Start a fresh run to reconnect.

Each [test Home](contact-home.mjs) creates its own temporary keys in a separate process. The harness supplies a directory of certificates and loopback ports. Each Home reads every other Home's public call key over a [mutually authenticated TLS connection](contact-link.mjs). After confirmation each Home asks the others again and checks that everyone approved the same full group and gateway details. The nine digits are for people to compare. The contacts check the full digest. With neither `--pair` nor `--ring`, contacts are prearranged.

[Restart tests](contact-link.test.mjs) give each service a temporary private directory for a test identity and known certificate fingerprints. Even a known contact must confirm again. The [process restart exercise](introduction.test.mjs) replaces a contact's service and checks that a changed identity stops the next visit until the local owner forgets the group. Forgetting on one Home leaves everyone else's contacts alone. Cancellation while the gateway registers the group invalidates a late approval.

With `--pair`, the comparison covers both the address and certificate of each invitation gateway. Each browser talks to [its own Home](gateway-link.mjs) over a private loopback WebSocket. Its Home verifies the gateway certificate over TLS 1.3 before opening that socket. The gateway checks a fresh signed challenge for each connection. [Connection checks](gateway-link.test.mjs) cover a different certificate, wrong browser origin, plaintext access through the page server and reconnect.

Only `--ring` saves temporary contact profiles during an interactive run. Keep the entire trial on loopback. The harness still controls the directory and browser. The browser link, LiveKit signaling and prearranged trial still use local plaintext WebSockets. Room control TLS alone provides no end-to-end media protection.

### Rehearse a whole gateway failure

To test a planned move first, run `npm start -- 3 --pair --standby`. Match codes and join the same call. Everyone selects **Allow Willow to take over**. The organizer chooses **Ask to switch control to Willow**. Choose **Keep Birch** once and verify the call stays put. Ask again and have everyone choose **Switch control** within 30 seconds. Approval can be withdrawn while waiting.

A decline, a changed route or group, a lost control link or a timeout voids the vote. After approval, Birch retires and Willow must acquire the original port and validate the individual tickets. If takeover fails, the call ends. Check mute and camera choices after the move. Start a fresh chat or sharing session. Return is unavailable after takeover. Restart the trial for an unexpected outage. Both gateways still need the same network namespace.

The [restart tests](restart.test.mjs) also remove an entire organizer Home without forwarding a revocation from the harness. Three guests agree on the remaining roster and exchange text before the primary gateway and forwarder stop. On both Direct and Hosted routes, two receivers sample the muted audio and black video frames. Resuming video leaves audio muted. No guest inherits organizer controls. If the primary freezes before the new roster is confirmed, the remaining participants stop capture. The standby requires exclusive ownership of the primary’s loopback port before accepting tickets. Recovery across separate household networks remains unverified.

From this directory run `npm start -- 3 --standby` with the same LiveKit environment. In all three windows select **Hosted**, opt in to **Allow Willow to take over** and join with your preferred test tracks. Enable the test mic in one window and mute that guest after joining. Once all three show **Willow ready**, press Enter in the terminal. Birch's invitation process dies and its forwarding server shuts down. After a pause the same three participants should reconnect through Willow. Mute and video choices stay in place. Try again with one guest leaving the option off. Nobody should transfer.

The [standby trial](standby.test.mjs) runs separate invitation gateways on loopback. The [standby](standby.mjs) observes the checkpoint channel directly. After disconnect it freezes the roster and must bind the primary’s old signaling port exclusively. This depends on a shared network namespace and on the primary holding that listener for its serving lifetime. A frozen process or another standby holding the port prevents takeover. A network timeout alone cannot prove that a distant Garden stopped. This trial requires all participants to answer within five seconds, including the organizer if still present. One absent person ends the attempt. Willow cannot accept fresh invitations after taking over. [Ticket checks](standby-policy.test.mjs) cover stale membership, missing replies and replay.

### How the trial works

[Policy](policy.mjs) ranks consenting reachable servers using fixture upload, load, delay and loss. Its initial thresholds need field measurements. [Room control](coordinator.mjs) holds one membership and issues room-scoped media grants for each route attempt. Only the invited organizer can request a move or removal. A failed elective move preserves a working connection. A forced departure clears the old route before survivors get fresh grants. The old room cannot grant entry to the replacement. [Browser sessions](session.js) keep one source per participant and stage incoming tracks separately. [Direct](mesh.js) and [forwarded](media.js) routes check incoming RTP before reporting ready.

The [server](server.mjs) and [launchers](host.mjs) are local test infrastructure. They must never be exposed to the internet. The [gateway supervisor](supervisor.mjs) keeps the WebSockets, confirmed roster and current route in memory while the [routing process](controller.mjs) handles moves, checks readiness and issues short-lived media grants. The gateway restarts that process at most twice. It asks for a response every two seconds to detect a freeze. In the default trial, losing the gateway ends the call.

The [recovery checks](recovery.test.mjs) kill the routing process during a three-person call. Check that the remote player receives a fresh frame on the same stream, a prohibited move is rejected, an authorized move works and a forwarding process can subsequently fail. A second test freezes the routing process during an offer, removes a participant, then checks that an old reply cannot commit. These tests require macOS or Linux.

The [reconnection tests](reconnect.test.mjs) interrupt one of three control sockets. The browser pauses audio and video, keeps the mute choice and tries the same gateway for up to five seconds. A single-use credential from the original admission stays in memory. No new invitation, device selection or route permission is inferred. The trial checks loss of a forwarding server during that interruption, removal before the reply, replay, expiry and an unresponsive connection. The gateway sends a check every two seconds. The browser closes the call after 6.5 seconds without a confirmed round trip and the gateway revokes an unresponsive session after at least eight seconds. These are test timings. The visible pause is intentional.

[Split tests](split.test.mjs) keep a direct three-person call running while losing only one direction of room control. A ping arriving alone cannot keep the camera open. When a removal is lost, the organizer tries a second connection to the same gateway after 800 ms. A fresh proof covers the guest, current session and call revision. That connection can only withdraw access. The test then kills the primary and checks that the remaining pair stays direct. Losing every path to a distant gateway can still prevent confirmation.

The paired trial also freezes the whole primary gateway. If removal is still pending after 1.7 seconds with no replacement roster in preparation, the organizer's Home contacts the guest's Home directly over the reviewed mutual TLS channel. The guest accepts only the organizer for that exact visit and closes its local connections to both gateways. This preserves saved contacts. The remaining participants stop on the normal timeout without activating standby. An unreachable or uncooperative guest may never receive or honor the request. No participant should treat this signal as proof of a new roster. The last split test drops that request as well and kills the primary. Even with their previous tickets, the other guests cannot resume the stale group without the organizer.

Real deployments need authenticated household contacts, independent recovery of membership and control, encrypted signaling, end-to-end media encryption with membership changes, network failure detection, NAT traversal and bandwidth tests. Call state is in memory. No credentials or SDKs ship in Home from this directory. The existing [two-Home visit](../../../docs/adr/0114-garden-visits.md) remains separate. Do not claim TV, real speech, mobile or internet support on these results.
