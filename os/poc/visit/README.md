# TV calls on Fedora

## Installed device

For [two TVs on the same network](../../../apps/home-desktop/README.md#two-tvs-on-the-same-network), choose **Visit family → Call directly → Open TV calls**. The Host and Join path needs no operator or setup files. Leave introductions disabled for this test.

### Direct visit

For a [direct visit between homes](../../../apps/home-desktop/README.md#direct-visit-between-homes), keep the operator service off. The host needs a reachable public address on Ethernet or Wi-Fi. The helper prefers native IPv6. The guest needs an address of the same family. Only the host listens for a single TLS exchange on a random high TCP port for up to five minutes. Media still needs a direct UDP path. Home makes no router or firewall changes. Leave the Home API private.

The numeric code contains a public address, port and error check. Do not log or publish it. It is neither a secret nor proof of identity. Compare the independent verification number. The connection ends when the helper closes. To [call again](../../../apps/home-desktop/README.md#return-call-without-a-service), each person can save up to 16 direct contacts, one at a time after comparing numbers. The [native store](TvDirectContact.h) keeps the observed route, a per-pair private key and the other TV’s public key fingerprint in a local owner-only file bound to the Home profile. The web page sees neither the stored address nor the private key. Each side checks the public fingerprint received over the verified WebRTC channel against the actual TLS connection before saving. On return both sides must match the saved keys and addresses before exchanging call descriptions. Each saved contact starts silent. An explicit **Allow ringing** enables a background listener for just that contact while the TV is available in Home. A fresh helper reads the profile after restarting or leaving the call menu. The helper authenticates the route before notifying Home. It opens the prompt only after Home confirms availability. The receiver must still open the visit before the helper sends an offer. Only one caller can take the screen. The portable test maps an invitation to loopback. The Linux lab routes between two isolated networks. Neither establishes residential reachability.

### Optional AWS standby

The [standby template](aws-fallback.yaml) prepares an isolated network, subnet, closed security group and launch template only. There is no instance, gateway, public IP, household allowlist, identity role, DNS record, certificate or traffic. The template alone cannot serve calls. Do not deploy a duplicate or start a server to run a direct test.

Activation needs a separately reviewed change for a bounded private trial with the approved households, budget and end time. Confirm access restrictions, HTTPS and consent before use. Plan cleanup and verify no remaining compute, disks or public addresses. Keep the service optional. Never substitute the service when a direct visit fails.

### TV introductions

Use the [remote walkthrough](../../../apps/home-desktop/README.md#pair-with-the-remote) for two saved TVs or [a saved or temporary group](../../../apps/home-desktop/README.md#meet-on-three-tvs) for three. The following steps are for a service operator. No public endpoint is provisioned by this checkout. The command-line server requires an approved list of network addresses. Anyone sharing one of those public addresses can request an invitation. Use this only for a small, supervised trial.

Use one server for the trial. The clients expect HTTPS on `connect.crux.garden`, address lookup on UDP 3478 and optional TURN over TLS on TCP 5349 at that name. A private test network can resolve the name locally with an appropriate trusted certificate. Never disable certificate checks. Keep the Home API private.

#### One operator command

Use the [pilot launcher](../../../tools/home-runtime/tv-pilot.cjs) on a dedicated unprivileged account with Node 22 and Go. Family members only use the remote. This launcher keeps the same saved contacts as the proxy setup below. Use one setup at a time.

1. Start in the repository root. Choose an absolute private directory owned by that account (0700) outside any web root. In it, save an `addresses` file with one approved household IP per line. Use the addresses the server will actually see. This trial accepts 1–32 exact addresses. Replace the example paths. Keep the interface set to loopback for local testing.
2. Prepare the directory **once**. Keep the existing directory if switching from a proxy. Preserve `tv.key` and `pilot.json` across restarts.

   ```sh
   umask 077
   pilot=/private/path/family
   node tools/home-runtime/tv-connect-server.cjs --prepare-pilot "$pilot" < /private/path/addresses
   (cd tools/home-runtime/visit-relay && go build -mod=readonly -o "$pilot/tv-stun" ./cmd/tv-stun)
   chmod 700 "$pilot/tv-stun"
   ```

3. Install the trusted certificate chain for `connect.crux.garden` as `fullchain.pem` and the matching key as `private.key` in the pilot directory. Both must be regular private files owned by the service account (0600). Keep keys out of source control. Restart after replacing either file or changing the household list.
4. Check the files offline. The check validates the name, certificate dates and key match. It cannot verify trust on a different TV or prove reachability. Start the trial only with operator approval.

   ```sh
   launcher=tools/home-runtime/tv-pilot.cjs
   interface=127.0.0.1
   node "$launcher" --check "$pilot" "$interface"
   node "$launcher" --start "$pilot" "$interface"
   ```

5. For an approved two-network trial, the operator must select a specific reachable interface and arrange DNS and source-preserving TCP forwarding from 443 to 8443. Restrict access to the approved households. Allow UDP 3478 for address lookup. A proxy that replaces the source IP will break admission. The launcher ignores forwarded identity headers. Keep the Home API private.
6. The relay is off by default. To offer it, stop the process and build the additional helper. Allow TCP 5349 for approved households. Both TVs still choose whether to use it for each call.

   ```sh
   (cd tools/home-runtime/visit-relay && go build -mod=readonly -o "$pilot/family-relay" ./cmd/family-relay)
   chmod 700 "$pilot/family-relay"
   node "$launcher" --check "$pilot" "$interface" --relay
   node "$launcher" --start "$pilot" "$interface" --relay
   ```

Stop with Ctrl+C. A failed helper stops the trial. This setup uses one household list for HTTPS, address lookup and the encrypted relay. Follow the [two-TV checks](#check-two-tvs) before inviting families. The [operator test](../../../tools/home-runtime/tv-pilot.test.cjs) uses disposable TLS credentials and two packaged Home services on loopback.

#### Existing proxy setup

1. Build the address service and optional relay from [visit-relay](../../../tools/home-runtime/visit-relay). Use `go build -mod=readonly -o tv-stun ./cmd/tv-stun` and `go build -mod=readonly -o family-relay ./cmd/family-relay`. Give tv-stun a single intended interface with `./tv-stun -listen 127.0.0.1:3478` for loopback. Choose the trial interface for two networks.
2. Use an unprivileged service account. In a private directory owned by that account (mode 0700), save the approved public addresses as seen by the HTTPS proxy in a private file named `addresses`. Use one exact IPv4 or IPv6 address per line, 1–32 distinct addresses. The directory must be outside any web root. Replace `/private/path` below with its absolute path. Run from the repository root.

   ```sh
   broker=tools/home-runtime/tv-connect-server.cjs
   pilot=/private/path/family
   node "$broker" --prepare-pilot "$pilot" < /private/path/addresses
   node "$broker" --check-pilot "$pilot"
   ```

   Preparation creates a **new** directory containing `tv.key`, `pilot.json` and `grants`. It refuses to replace an existing directory. Both commands exit quietly on success and open no network listeners. The check verifies local files and permissions only. Keep both files private (0600). Preserve the key across restarts or everyone must pair again.
3. For direct calls run `node "$broker" --serve-pilot "$pilot"`. It listens on 127.0.0.1 port 8776. If an approved household address changes, update only the `addresses` array in `pilot.json`, rerun the check and restart the broker. Keep the existing `proxyKey`. Reuse the same directory at every restart.
4. For an optional relay, add `--relay` to both the check and serve commands. Run `./family-relay -listen 127.0.0.1:8775 -grants "$pilot/grants"` as the same account and use a TLS TCP proxy for the loopback relay port. All clients in a call must reach the same relay process.
5. Forward HTTPS POST requests for only `/v1/tv` and `/v1/meet` to 127.0.0.1 port 8776. On both routes, discard incoming `X-Crux-TV-Proxy` and `X-Crux-TV-IP` headers. Set the first to the private `proxyKey` and the second to the actual TCP peer address. Never trust a forwarded address chain. Keep these headers out of logs. Preserve the request body, length, authorization and origin headers, reject browser origins, disable redirects and caching, and allow at least 50 seconds for the meeting exchange. Suppress request data and credential logging. Restrict clients and rate-limit at the proxy. Terminate TLS separately on port 5349 for TURN. No other listener needs to be exposed.
6. Before inviting households, test pairing, decline, restart, direct and blocked-direct calls, one-sided relay refusal and hangup on isolated networks. See [the simulation](check_pair.py) with `--contact temporary`, `temporary-relay`, `direct`, `recovery`, `both-blocked`, `preferred`, `fallback`, `blocked`, `one-pass` or `wrong-key` followed by the test binary and the TV asset directory. Relay cases need `CG_TV_RELAY_BIN` pointing at family-relay. These trials use generated identities and synthetic devices.

Use **Call settings → Check connection** to test pilot admission from a TV. The check uses the same restricted HTTPS endpoint as pairing. The only request field is the action. The reply contains server time and whether a relay writer is configured. It cannot establish direct reachability, confirm relay capacity or test microphones or cameras. Deploy the matching broker before using the check.

Update the broker and the TVs together. For a saved group, issue a new setup code and compare the same eight verification digits on all three screens. Only three explicit save decisions issue group tickets. This grants no private call, file access or media permission. Each member can ring the other two. The TVs verify the caller against the saved roster. Both other members must answer within one minute. On a relay call allow 90 seconds for all three TVs to collect passes before the reservation expires. Ending the visit revokes all three. A saved group shares the 32-entry local contact limit. A forgotten group must be set up again with fresh keys.

Temporary groups reuse the same permitted networks, request limits and two endpoints. They use their own one-time invitation and an ordered list of three public keys. Temporary groups never create saved contacts or incoming rings. A normal group code never issues a pass. A separate relay code requires an enabled relay and a fresh relay approval on every screen. This route excludes direct and address lookup. All three participants must confirm before starting. The channel closes on cancellation or five minutes after approval. Active media travels between TVs independently of that channel.

To check three bundled owners in isolation, export `HOME_RUNTIME` pointing at the directory containing the built `home.cjs` and run [the TLS test](../../../tools/home-runtime/tv-installed.test.cjs) with `node --test tools/home-runtime/tv-installed.test.cjs` and OpenSSL on PATH. It pairs, saves a group, restarts a TV and answers a new group ring over loopback. Test actual media separately.

When using an external proxy, apply separate network restrictions to UDP address lookup and TLS relay traffic. That proxy’s HTTP address list covers neither. The optional relay still requires credentials. The broker budgets eight concurrent peer allocations per process. A pair reserves two, a three-TV mesh six. The rolling hourly limit is 16 calls, with four per saved pair or saved group and four for all temporary groups combined. A relay group fails closed when full. Direct codes remain available.

All three TVs must pick up their separate passes within five minutes of final approval. Incomplete groups lose all passes at timeout. After pickup, closing the introduction channel discards the roster. Any TV ending the visit revokes all three passes. A four-hour deadline covers a lost hangup. See the [broker tests](../../../tools/home-runtime/tv-connect-server.test.cjs) for timeout, capacity and cancellation.

The broker sees public pairing keys, IP addresses, invitation timing, the set of relationship tickets checked together and connection information. It can correlate callers. It holds temporary offers in memory. Shutting it down interrupts pending meetings. Each side keeps its own signing key and the verified peer key. The broker issues short-lived relay passes only after every household opts in. Expiry is enforced independently by the relay. Monitor capacity and remove expired grant files after an unclean shutdown. Do not publish this trial without abuse controls, operational review and a separate authorization.

### Existing family profiles

The [device kit](../../../apps/home-desktop/source-kit) builds the [TV call page](../../../apps/home-web/src/tv-call.tsx) with `--tv-call`. The [OS compiler](../compile) enables `VISIT_DEVICE` and installs only `crux-tv-call` and its four fixed assets. Home launches the window on demand. A temporary browser profile has no owner token, access to saved conversations or file picker. The Chromium sandbox stays on. Only the call page can request the microphone or microphone and camera. Each prompt starts on **Cancel**. Press Right and OK for **Allow once**. Back dismisses the prompt. Guide or losing display focus closes the helper.

Use the [TV call checks](../../../tools/home-runtime/peer-tv-call.test.cjs) with two isolated browsers. With `CG_TV_CALL_EXCHANGE` pointing to the test executable `check-exchange`, the two test Homes exchange invitations over loopback TLS. Test real speaker echo, camera and mic input, controller handoff, display focus and two separate TV installations before release.

See [Call from TV](../../../apps/home-desktop/README.md#call-from-tv) for the remote walkthrough. **Host a visit** and **Join a visit** use local IPv4 on one private subnet. The seven-digit shortcut works when both addresses have the same first three octets. It identifies a temporary listener. There is no pre-established identity in the local TLS exchange. Always compare the second, eight-digit number over a trusted channel. Cancel the visit if the numbers differ.

## Another home

This is optional operator setup. An unconfigured TV contacts no introduction service. Keep its Home credentials and any saved personal relay passes out of this setup.

1. On a trusted Mac or Linux computer, create a private directory (0700). From a checkout, create one server file for these two TVs. Substitute an absolute private path and your own HTTPS address.

   ```sh
   node tools/home-runtime/visit-meeting.cjs --create /private/path/family.json https://meet.example.org
   ```

2. To offer **Address lookup**, append `stun:meet.example.org:3478` to the **--create** command above when creating the server file. Use the same host as your family server. This requires a working STUN service. Leave it out for a server without lookup.
3. For calls without a separate phone check, [make the two TV files](#pair-two-tvs) below. For manual comparison on every visit, use the original file on each TV instead.
4. Transfer only the original server file to the family server. Keep it private (0600 in a 0700 directory). Start the service from a checkout on that server.

   ```sh
   node tools/home-runtime/visit-meeting.cjs --serve /private/path/family.json
   ```

5. Serve the loopback listener at 127.0.0.1 port 8774 behind HTTPS at the exact configured origin. Forward POST /v1/meet without redirects, allow long requests and exclude tokens and bodies from logs. The introduction service sees network addresses, timing and call setup information. Media travels between the TVs unless both people choose the family relay.
6. Optionally run a [family relay](../../../tools/home-runtime/visit-relay/cmd/family-relay). Use [family-pass.cjs](../../../tools/home-runtime/family-pass.cjs) with `issue-family` for a separate 90-day pass per TV. Put only that TV's client pass on its drive as `relay.json`. Keep the grant directory on the server. Check both TV clocks before installing.

### Pair two TVs

Use the trusted computer offline. Both households must trust whoever prepares the USB drives. Use a new output directory for each pair.

```sh
node tools/home-runtime/visit-meeting.cjs --pair-tvs /private/path/family.json /private/path/pair
```

Copy `pair/first/family.json` to one private USB drive and `pair/second/family.json` to another. Each drive needs a single FAT32 or exFAT partition with its file named `family.json` at the top level. Give one to each owner. Keep these files off the family server. Every copy lets its holder act as that TV. If a file is lost or copied unexpectedly, disconnect both TVs, issue a new server token with **--create** at a fresh path, replace the server file, restart the service and generate a new pair for both TVs.

Each [native helper](TvPair.h) signs its part of the invitation and connection setup. During a successful paired visit both people choose **Continue visit** without needing a second phone call. Approval still applies to each visit, microphone and camera. A TV cannot tell which person is in front of the other screen.

### Prepare three TVs

For a [three-TV family call](../../../apps/home-desktop/README.md#meet-on-three-tvs), use a dedicated server file and HTTPS address as described in **Another home**, steps 1, 4 and 5. If you operate a STUN service, use step 2 when creating that file. For networks that block direct calls, you can offer a family relay using step 6. Both options are off by default. All three TVs must select the same route and service for each visit.

1. Keep the private pair in place. Give the group its own token, TV keys and optional relay passes. On the trusted computer, create a fresh server file and generate a group in a new directory.

   ```sh
   node tools/home-runtime/visit-meeting.cjs --create /private/path/group.json https://group.example.org
   node tools/home-runtime/visit-meeting.cjs --group-tvs /private/path/group.json /private/path/group
   ```

   Transfer only the server file to the server as in step 4 above. To run both services on one computer, leave the pair on loopback port 8774. Forward the separate group HTTPS address to 127.0.0.1 port 8775 and run this second process there.

   ```sh
   node tools/home-runtime/visit-meeting.cjs --serve /private/path/group.json 8775
   ```

2. Number three separate private USB drives 1, 2 and 3. Use one FAT32 or exFAT partition each. Copy just the file named `family.json` from `group/first`, `group/second` and `group/third` respectively to the top level of the matching drive. Keep the three TV identity files off the server. If using a relay, issue three separate passes and put the matching `relay.json` on each drive.
3. Follow [USB setup](#set-up-a-tv-from-usb) on each TV with its own drive. Use **6** for the group alone or **11** to review the group and its relay pass in one visit to the console. Check the TV number and address before typing `GROUP`. Each TV sends two streams. Losing one pass during a relayed call can end the visit.
4. To leave the group, remove its relay pass with **8** and `REMOVE`, then use **9** and `LEAVE`. The pair stays installed. To replace the group, remove its pass first and use **6** with `REPLACE GROUP`. Revoke unused passes on the relay. If anyone loses a file, rotate that server token, restart the service and issue fresh files for all three TVs.

**Already have a group under option 1?** You can keep using it alone. To add a private pair, first locate this TV’s original group files. Verify the current setup with **3**. End the visit and remove the original group relay with **4** if present, then the old group with **5** and `LEAVE`. Reinstall the same group under **6** and its optional pass under **7**. Now use **1** and **2** for the private pair. Never copy one TV’s identity onto another TV.

After setup, [TV 1 can ring TVs 2 and 3](../../../apps/home-desktop/README.md#meet-on-three-tvs) while both are waiting on the same route. All three households must take part. For a private visit, use a separate two-TV setup. Local code entry remains separate.

The Home listener and answer command bind each guest to its seat and a fingerprint of the ordered public keys. The helper checks those again on launch along with the chosen server and route. A changed group or route needs a fresh wait. TV 1 waits for both signed receipts before requesting either prompt. If the last delivery fails, one TV may still see a prompt. That alone cannot start a call.

### Set up a TV from USB

These steps are for a private server you administer. They require an OS build with [tvfamily](tvfamily), the administrator password and a keyboard. For [pairing with the remote](../../../apps/home-desktop/README.md#pair-with-the-remote) through the introduction service, skip this section. Two TVs on one network can also call without any service.

1. Finish any active visit and stop waiting for calls. In Home, close any open USB volumes. Disconnect other storage drives after safely ejecting them.
2. Press **Ctrl+Alt+F2** and sign in as the administrator. Insert this TV’s private setup drive. Keep the files out of shared storage.
3. Type `tvfamily` and press Enter. Choose the matching option below. Confirm your administrator password when prompted.

   | Files at the top of this TV’s drive | Private | Three TVs |
   | --- | --- | --- |
   | `family.json` only | **1** | **6** |
   | `family.json` and `relay.json` together | **10** | **11** |
   | Add a relay later with `relay.json` | **2** | **7** |

4. Verify the family server address and, for a group, your TV number with the owner. Type `PAIR` for a new pair, `SAVE` for manual digit comparison or `GROUP` for a new group. Press Enter with an empty field to cancel.
5. With **10** or **11**, both files must pass validation before review. Check the relay address, expiry and intended TV separately with the owner. Type `RELAY` to accept or press Enter to keep only the family setup. Repeat with the same files to finish later. These combined options never replace existing files. To add a pass separately with **2** or **7**, follow the confirmation shown on screen. A pass only gives you the option to use that relay. All participating TVs must choose it for a relayed call.
6. To review addresses, run `tvfamily` again and choose **3**. After a successful read the drive has been unmounted. Remove it and keep it private. Type `exit` and press Enter, then **Ctrl+Alt+F1**.
7. Open **Apps → Visit family → Call setup → Check again**. This checks only the settings on this TV. Press Back to return to Visit family, then choose **Call from TV → Another home** for a pair or **Switch to three TVs** for a group.

To disconnect the private pair, end any visit and stop waiting first. In `tvfamily`, choose **4** to remove a relay pass, then **5** to remove the family server. Use `UNPAIR` for a paired TV and `REMOVE` for a relay pass or unpaired profile. To return to manual comparison, unpair first and install the original file on both TVs. Removing a local pass does not revoke a copy on another device. Revoke it on the relay too. Changing the family server also requires removing the old relay pass first.

If the drive cannot be read, check that exactly one eligible USB partition is available and the file is at the top level. If storage permissions fail, the helper leaves the existing files alone. It expects `/etc/crux-garden` owned by root and group greetd with mode 0750. The files `tv-call.json`, `tv-relay.json`, `tv-group.json` and `tv-group-relay.json` use the same ownership and mode 0640. It never automatically fixes unsafe permissions.

### Receive a visit

For a group, follow [Prepare three TVs](#prepare-three-tvs). The steps below apply to two TVs.

For a planned visit, open the panel within 45 seconds of each other. Alternatively, [wait for a visit while browsing Home](../../../apps/home-desktop/README.md#receive-a-visit-while-browsing-home). Choose the same route on both TVs. Direct needs only the family meeting service. Address lookup also requires a working STUN service on the configured host. The meeting service alone cannot answer STUN queries. Update both TVs before using lookup for a ring or a planned visit. Each viewer can also opt into the same family relay if both have valid passes.

The installed helper can report the configured family server, lookup and relay addresses without network access. Choosing **Wait for a call**, **Wait with lookup** or **Wait via relay** starts a separate process without a display or media capture. It checks that same destination for one invitation and exits within 15 minutes. Only a normal empty wait timeout can repeat the request. Stopping, expiration, a changed profile or a network failure ends the wait. The server sees addresses and timing. The invitation itself carries no name, connection offer, chat or device permissions.

The other TV chooses **Ring at Home**. The sender waits up to 45 seconds for the listener. A delivery acknowledgement only tells the caller a TV was waiting. Home offers **Join direct**, **Join with lookup** or **Join via relay** for up to 40 seconds, starting on **Dismiss**. Joining opens a fresh, foreground call screen. The helper checks the approved destinations again and consumes the answer instruction once. Only a matching route can ring. The invitation goes through the family meeting service without a lookup or relay allocation. For lookup, the caller queries the configured STUN service after delivery. The receiver queries it only after joining. The service sees public addresses and carries no media. The call page requests its own local relay pass after delivery on the sending TV and after explicit acceptance on the receiving TV. Unpaired TVs still require a separate number comparison. Both modes require device prompts. A dismissal or missed prompt may appear to the sender as a timeout.

For a [missed group invitation](../../../apps/home-desktop/README.md#meet-on-three-tvs), only TV 1 in the separate group can reopen review. The first helper exits before Home opens another. The second verifies the same group and starts at the connection choice. The owner must correct any revoked or changed setup first.

## Check two TVs

The separate [routed trial](routed_pair.py) gives each offscreen Fedora TV its own network and links them through an offline Linux router. Only the test driver uses the runner's network administration tools inside the new namespaces. No router uplink, port publishing or host network access is required by either TV. Start with a **direct visit** from the welcome guide. The test executable accepts only two synthetic addresses on separate subnets. No meeting server, DNS, address lookup, relay or existing contact is provided. Drop the route while the host is listening. The guest must stop without requesting capture or trying assistance. Restore routing and start a fresh visit. Compare the numbers and decline once. Answer, then refuse the camera while both TVs are reviewing it. Both prompts must close without capture. Start a fresh call and approve both devices separately. Require inbound audio packets and decoded video frames on each TV. Require mutual saving, hang up, restart both Qt menus and call helpers, then place a return video call from the original guest without retyping a code. Each TV gets a separate empty owner profile fixture. The direct pass supplies a disabled-service view to the real welcome guide and menu. It does not start the full OS or the packaged Home owner.

The two **assisted** passes below start from Home. Both TVs use the same loopback port numbers for the [meeting and relay bridges](routed-menu.cjs). The [two Home services](packaged-pair.cjs) run on the runner with separate temporary profiles. Both use the runtime archived for the desktop builds. A temporary TLS listener on loopback carries their contact requests to the local broker. In the first pass the call helpers reach the meeting and TURN services through private sockets. Direct WebRTC traffic must traverse the router.

1. On each offscreen TV, use Down and Select to reach **Visit family** from the welcome guide. Check that opening the menu sent no request and started no call. Pair with the remotes, compare codes and decline a call.
2. Drop traffic between the two networks without editing the call offers. Withhold one participant's relay approval and require a safe return with no media capture or relay attempt.
3. Keep the block. Approve a relay for one call on both TVs. Verify the route, microphone and camera prompts, incoming audio packets and decoded video frames on both sides, then hang up.
4. Restore routing, restart both Home processes and menus and reload the saved contacts. Call back from the original recipient. Require one new ring, a direct connection and fresh media decisions.

The second assisted pass repeats the same four steps behind **two independent NAT gateways**. Both TVs use the same private address on separate networks. Each gateway translates outbound UDP and admits replies to an existing flow. The offline router runs the pilot’s [address lookup helper](../../../tools/home-runtime/visit-relay/cmd/tv-stun) for the two translated addresses only. Both TVs must discover their translated address on each attempt. In this pass, the TVs have no mount containing the meeting or relay sockets. The call helpers must reach the operator at `198.18.2.1` over TCP through their own gateways. The [test operator](routed-menu.cjs) accepts only the two translated addresses. It forwards meeting requests on 8443 and TURN on 5349 to the local services. Dropping all forwarding between homes must leave these services and address lookup available. Restoring forwarding must allow a direct callback without a relay or a manual port mapping.

Test controls, pairing and ring notifications stay local to the runner. The test operator transports synthetic traffic inside the disconnected lab. It does not test public DNS or the [pilot launcher's](../../../tools/home-runtime/tv-pilot.cjs) TLS configuration.

All three passes require a disposable Linux runner. The [workflow](../../../.github/workflows/home-desktop.yml) supplies the compiled helpers in `CG_TV_STUN_BIN` and `CG_TV_RELAY_BIN`. The portable remote tests below simulate blocking in WebRTC. The lab does not establish compatibility with a particular ISP, carrier-grade NAT, a real internet relay, two booted OS images or physical hardware.

The [Home workflow](../../../.github/workflows/home-desktop.yml) starts a disposable network namespace with Docker networking disabled. The Linux runner adds one dummy interface with a private address and a default route that ends at that interface. All simulated TVs and their test relay run inside that namespace with no external link or published ports. Only the offline fixture sets `CG_TV_TEST_ISOLATED=1` to gather numeric candidates without mDNS. Keep it unset on ordinary networks.

The `--contact no-route` trial removes local candidates before the caller can send an offer. It requires local network guidance, a focused **Return Home** and no relay or media requests. The separate blocked-path trial still requires a real signed exchange before the peer connection fails.

The workflow runs the two-TV test and both saved-group tests even if one fails. Any failed scenario fails the job. A negotiation failure reports counts only. Use `offers` for attempts to start a saved connection or send its answer and `receipts` for successful responses. A refusal before negotiation completes needs a different investigation from a call that requested a device or tried an unapproved route.

On timeout, check `peerCount` and `gathered` first. Zero candidates after a peer starts can indicate missing interfaces. The `connected` field reports whether any peer is currently connected. Avoid logging addresses, codes, offers or screen text.

The optional `--contact remote` check drives two offscreen Qt menus and the native call windows with simulated remotes. It enters and compares the codes, restarts both Homes, declines a call and answers twice with lost invitation replies. It checks microphone refusal, separate grants, mute and hangup during camera review. Speakers stay muted. Both menus reject an unexpected relay pass before starting a helper. The next call requires fresh decisions.

Each [Qt menu](RemoteCheck.cpp) starts its own sibling test helper through Home’s contact launch code. The launch profile goes through the private standard input pipe. The parent reports the real exit result for that attempt. The [Python driver](check_pair.py) sends keys and observes the simulated screen over a local control socket inside a temporary private directory. The test uses a loopback introduction service. The installed Fedora executable, Wayland session, separate networks and physical devices still need hardware checks.

For this check, set `KIT` to the assembled kit’s absolute `src` directory containing `tv/Palettes.js`. Use a Qt SDK with WebEngine and Multimedia. From the repository root, run the following in a scratch environment.

```sh
work=$(mktemp -d)
node tools/home-runtime/build-visit.mjs "$KIT" "$work/assets" --tv-call
cmake -S os/poc/visit -B "$work/build" -G Ninja -DVISIT_CHECK=ON -DVISIT_REMOTE_KIT="$KIT"
cmake --build "$work/build" --target check-tv-pair check-tv-remote
python3 -IB os/poc/visit/check_pair.py --contact remote "$work/build/check-tv-pair" "$work/assets"
```

To check one-call relay permission, continue in the same shell with Go installed. The first relay offer gets a direct-only answer. The blocked call must end without any relay passes. A second attempt requires both households to grant permission once. The test checks the relay connection and verifies that the next call is direct again. Only the test page blocks direct candidates. The relay listens on loopback.

```sh
(cd tools/home-runtime/visit-relay && go build -mod=readonly -o "$work/family-relay" ./cmd/family-relay)
CG_TV_RELAY_BIN="$work/family-relay" python3 -IB os/poc/visit/check_pair.py --contact remote-relay "$work/build/check-tv-pair" "$work/assets"
```

To repeat the portable relay check with the bundled Home processes, use a kit built with `--home-service` or `--device` and OpenSSL on the path. This uses the normal Home input and output pipes. The [test launcher](../../../tools/home-runtime/tv-owners.fixture.cjs) redirects the introductions URL to a local TLS listener and trusts its temporary certificate only in the children. The test drops each ring reply and checks that the caller recovers the invitation without ringing twice. Only synthetic devices run. Speaker output stays muted.

```sh
CG_TV_PACKAGED=1 HOME_RUNTIME="$KIT/runtime" CG_TV_RELAY_BIN="$work/family-relay" \
  python3 -IB os/poc/visit/check_pair.py --contact remote-relay "$work/build/check-tv-pair" "$work/assets"
```

To test a [saved family group](../../../apps/home-desktop/README.md#meet-on-three-tvs) in the same build, run both checks. A guest rings after all three owners restart. One household answers and one declines. No helper should start. The guest rings again and both answer. The direct caller returns Home before the remaining pair chooses devices again. The relay case checks one grant per TV, the shared hangup and removal of all grants.

```sh
python3 -IB os/poc/visit/check_pair.py --contact remote-group "$work/build/check-tv-pair" "$work/assets"
CG_TV_RELAY_BIN="$work/family-relay" python3 -IB os/poc/visit/check_pair.py --contact remote-group-relay "$work/build/check-tv-pair" "$work/assets"
```

Keep synthetic calls silent. The test executable mutes Chromium output and the simulated call page. The key driver checks the page mute. Fake microphones still send media to the other test TV. Leave the host volume alone and use isolated fixtures. The fallback scenarios exercise one-call approvals on the remote. Check direct refusal as well as successful relay use. These tests do not check speaker output.

The [saved contact fixture](contact-fixture.cjs) restarts both profiles and drops the first ring reply on direct and saved relay calls. Verify a single invitation and a working answer. The [three-TV browser suite](../../../tools/home-runtime/peer-tv-group.test.cjs) also staggers the two witnesses’ connection failures. Both must confirm the missing TV and choose their devices again. One-sided failure must end safely.

For three TVs, run the [remote checks](check_pair.py) below. The saved direct group checks **Leave call** on TV 2. The temporary direct group terminates the TV 1 process without a hangup. Both remaining TVs must stop playback and capture, focus **Return Home**, request fresh choices and resume muted on the original link. The independently provisioned relay trial also checks a planned departure. Saved and temporary calls with a shared relay lease must hide **Leave call** and end together.

For the three-TV variants, follow [Meet on three TVs](../../../apps/home-desktop/README.md#meet-on-three-tvs) with matching builds on all three. In a mixed audio and video call, mute the audio-only participant and select **Start video** there. Decline first, then approve. Check that both other TVs receive video only after approval and that the original microphone stays muted. Disconnect a camera and use **Reconnect camera**. End the visit from a different TV during a pending approval and check that the prompt closes without activating the camera. The [offscreen checks](check_pair.py) use simulated devices and remote presses.

In a scratch environment with `VISIT_CHECK` enabled, an assembled kit, Go, Playwright Chromium and the Qt dependencies below, run from the repository root. These tests supply simulated capture, use loopback introduction and STUN services and create disposable grants. The Qt pair driver checks a synthetic single-use ticket separately from the browser relay trial.

```sh
work=$(mktemp -d)
node tools/home-runtime/build-visit.mjs "$KIT" "$work/assets" --tv-call
(cd tools/home-runtime/visit-relay && go build -mod=readonly -o "$work/relay" ./cmd/family-relay)
export CG_TV_VISIT="$work/assets" CG_TV_RELAY_BIN="$work/relay"
export CG_TV_CALL_EXCHANGE=/tmp/visit-build/check-exchange
node --test --test-concurrency=1 tools/home-runtime/peer-tv-call.test.cjs tools/home-runtime/peer-tv-group.test.cjs os/poc/visit/ExchangeMeeting.test.cjs
python3 -IB os/poc/visit/check_pair.py /tmp/visit-build/check-tv-pair "$work/assets"
python3 -IB os/poc/visit/check_pair.py --direct /tmp/visit-build/check-tv-pair "$work/assets"
python3 -IB os/poc/visit/check_pair.py --direct-blocked /tmp/visit-build/check-tv-pair "$work/assets"
python3 -IB os/poc/visit/check_pair.py --contact saved /tmp/visit-build/check-tv-pair "$work/assets"
python3 -IB os/poc/visit/check_pair.py --contact saved-relay /tmp/visit-build/check-tv-pair "$work/assets"
python3 -IB os/poc/visit/check_pair.py --contact temporary /tmp/visit-build/check-tv-pair "$work/assets"
python3 -IB os/poc/visit/check_pair.py --contact temporary-relay /tmp/visit-build/check-tv-pair "$work/assets"
python3 -IB os/poc/visit/check_pair.py --group /tmp/visit-build/check-tv-pair "$work/assets"
python3 -IB os/poc/visit/check_pair.py --group-relay /tmp/visit-build/check-tv-pair "$work/assets"
python3 -IB os/poc/visit/check_pair.py --group --ring /tmp/visit-build/check-tv-pair "$work/assets"
python3 -IB os/poc/visit/check_pair.py --group-relay --ring /tmp/visit-build/check-tv-pair "$work/assets"
python3 -IB os/poc/visit/check_pair.py --group --trio /tmp/visit-build/check-tv-pair "$work/assets"
python3 -IB os/poc/visit/check_pair.py --group-relay --ring --trio /tmp/visit-build/check-tv-pair "$work/assets"
python3 -IB os/poc/visit/check_pair.py --group --ring --trio --retry /tmp/visit-build/check-tv-pair "$work/assets"
python3 -IB os/poc/visit/check_pair.py --group-relay --ring --trio --retry /tmp/visit-build/check-tv-pair "$work/assets"
```

On Linux or macOS, run the following with the test exports above to pause only the temporary relay. All three browsers must detect an actual interruption, release every input, recheck the same three connections between TVs and request permission again. Confirm that microphones start muted and all six directions receive fresh audio packets. The test uses synthetic devices on loopback.

```sh
CG_TV_PAUSE_RELAY=1 node --test --test-name-pattern 'actual relay interruption' tools/home-runtime/peer-tv-group.test.cjs
```

The retry trials leave TV 3 out of the first attempt. Confirm that TV 2 receives no partial ring. The driver simulates Home launching a fresh helper after TV 1 selects **Review group again**. Both guests then start fresh waits. Check that no contact or capture begins on the host until the next deliberate action and that a completed call offers no retry.

The final two checks launch the dedicated group review in three simulated TV windows with independent permissions and remote input. They verify that no private call controls appear. The relay test issues three disposable passes and uses a loopback TCP listener. The browser tests additionally check address lookup, all six relayed peer connections, denial and revocation. These checks do not validate NAT traversal, public TLS, real devices or household upload capacity.

## Synthetic Fedora probe

This standalone Qt Quick client exercises the [TV bundle](../../../apps/home-web/src/visit-tv.tsx) on a private Wayland display. It is outside the OS build, owner service and [TV client list](../../../docs/adr/0112-tv-clients.md). It refuses the installed Home session. Use a disposable Fedora 44 environment without host devices, personal data or external networking for the test.

## Run

In a fresh **test environment** install the dependencies before disconnecting its network.

```sh
dnf -y --setopt=install_weak_deps=False --exclude='openh264*' \
  --exclude='mozilla-openh264' --exclude='gstreamer1-plugin-openh264' install \
  noopenh264 nodejs22 qt6-qtwebengine-devel openssl-devel qt6-qtdeclarative-devel qt6-qtwayland \
  cage mesa-dri-drivers gcc-c++ cmake ninja-build
```

From the repository root with the Node tools and an assembled Home kit, prepare the four public static assets. Copy just that output and the sources to the test environment if building separately.

```sh
node tools/home-runtime/build-visit.mjs "$KIT" /tmp/tv-web
```

As an unprivileged user, from the repository root in the isolated environment, run

```sh
cmake -S os/poc/visit -B /tmp/visit-build -G Ninja -DVISIT_CHECK=ON -DVISIT_DEVICE=ON
cmake --build /tmp/visit-build
os/poc/visit/check /tmp/visit-build/check-visit /tmp/tv-web
```

The test checks that the installed binary rejects test asset paths, sandbox overrides and launches outside Home. It runs the loopback handshake test and appends a probe to a temporary copy of the bundle. The check executable uses Qt key events to cancel the first microphone request and then decline the camera after accepting the microphone. Neither refusal can open a stream. Two fresh microphone requests and a video call follow. Native review defaults to Cancel for every device. For a combined request Qt waits for both decisions before granting anything. It requires a permission denial on Cancel, checks that each simulated stream supplies the requested audio or audio and video tracks, and verifies that stopping ends each track. It also checks an Opus/VP8/data channel offer and exit from the panel’s Close button. Qt 6.11 retained a denial within the page until the helper explicitly reset that decision.

For the first Cancel only, Chromium can report `NotAllowedError` and Fedora Qt 6.11.3 can report `AbortError: Invalid state`. [Qt returns an empty device set](https://github.com/qt/qtwebengine/blob/v6.11.3/src/core/media_capture_devices_dispatcher.cpp#L381-L432) on denial and [Blink maps that status to an abort](https://github.com/chromium/chromium/blob/140.0.7339.264/third_party/blink/renderer/modules/mediastream/user_media_request.cc#L955-L963). The native check independently requires one explicit denial followed by exactly three grants. Run `node --test tools/home-runtime/peer-probe.test.cjs` from the repository root to check both outcomes, unexpected access, unrelated errors and failed or incomplete captures before the Fedora run.

For a manual test on an isolated graphical session, use `/tmp/visit-build/crux-visit /tmp/tv-web`. Only the check executable sends keys. Press Right then OK to allow simulated capture once. Cancel starts selected. Back cancels the review. Guide or losing window focus ends the helper. The loopback server serves only the four static files. The browser runs off the record with a temporary home and has no Home access token.

## Limits

The [x86-64 and ARM64 runs](https://github.com/CruxGarden/crux-garden/actions/runs/51374037653) passed on Fedora 44 with headless Cage and software rendering. Each checked one Qt client with simulated media. The TV trial excludes saved history and file access. Test actual controller and remote input, Home handoff, the audio source and echo cancellation, camera access and indicators, relay connectivity and GPU load separately. Only the synthetic clients accept a test asset path and select simulated media. The historical results above cover the probe alone.
