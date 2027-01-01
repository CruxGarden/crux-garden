# Crux Garden Home desktop preview

For Fedora 44, see [verified RPM previews](../../docs/projects/linux.md).

Run the [interactive Plasma demo](../../experiments/plasma-daylight/README.md#try-the-demo) directly in Qt Quick. Use `--fullscreen` for a TV. Home scales to fit 16:9 and opens with local light and audio muted. Settings lets you choose the time of day and weather separately. The encounters and media are examples. No account, model or microphone is needed.

| Launch option | Behavior |
| --- | --- |
| `--sound` | Start with audio enabled. |
| `--reduce-motion` | Skip route and pane animation. Home also follows the macOS Reduce Motion setting at startup. |
| `--idle-seconds 90` | After 90 seconds of inactivity in Home, ease the panels away and let Gyro explore. Input brings Home back. |
| `--ambient` | Begin in the forest with the panels hidden. |
| `--dawn`, `--day`, `--twilight`, `--night`, `--midnight` | Hold the light at one point in the day. Use `--local-time` for the local clock. |
| `--rain`, `--storm`, `--snow` | Set a weather layer. Use `--calm` to suppress weather. The separate `--weather` option displays an illustrative forecast. |
| `--light-tour`, `--season-tour`, `--conditions-tour` | Compare a 48-second day, the same day with weather, or weather alone at a fixed hour. Try `--day --conditions-tour`. |
| `--weather-tour` | Preview a day and a passing storm in 24 seconds. Add `--home` to keep Home visible. |
| `--eco` or `--hd` | Cap the forest texture at 800 or 1920 pixels wide. The default is 1280. The UI stays at window resolution. |

## Change the interface

Open **Mood → Interface** to switch between Plasma and Classic. Classic has a still teal desktop. Start opens destinations, the taskbar hides and restores the current window, and **Start → Mood** gets you back. Plasma keeps its own light, weather and icon choices. Changing the interface leaves your projects where they are.

In Plasma, the same [shapes](../../experiments/plasma-daylight/README.md#plasma-icons) identify tools in Apps and Atlas. Only Gyro has a glowing pearl. A wave inside a speech bubble marks Connect. A stack of three layers marks Library. The same shapes appear in the browser and on paired phones. Naming a folder Music keeps the folder symbol.

With a [local template collection](../../tools/home-moods/README.md), choose **Mood → Templates** and open a thumbnail. Arrow keys move between destinations. Enter opens one. Choose **Mood → Interface** to go back to Plasma. The template sets up the Home launcher, artwork, type and surfaces. Deeper workspaces keep their own controls. The choice is local to this installation.

The collection includes six professional designs. Office uses a sidebar. Ledger has number keys 1 through 7. Edition and Boardroom use a numbered index. Blueprint and Research use a grid. All six open the same destinations and can run without external artwork.

## Find your way around Home

Use the globe for **Atlas** or open the Home menu (Alt+Down) to choose a destination. The menu also follows the folders above your current item.

| I want to… | Where to go |
| --- | --- |
| Find something anywhere in Home | Open **Atlas**. Choose **Browse privately** from the menu for a temporary, read-only visit. |
| Create a note, organize folders, import, or recover a deleted item | Open **Library → Organize**. Use **+** to add items and **More actions → Trash** to recover them. |
| Link to something in Home | In **New note** or **Edit note**, choose **Add link**. Enter a name or paste an Atlas address, choose **Find**, select the result and save the note. |
| See the current folder or item in context | Choose **Graph** in Library. **Browse** returns to the same folder. **Meta** shows details. |
| Use a tool | Open **Apps**. **Migrate** imports into Library. **Connect** opens family visits on supported devices. Media tools show matching items from Library. |
| Ask for help or review a proposed change | Choose **Gyro**. Control file access in **Library → More actions → Gyro in Library**. |
| Change the lighting, weather, icon finish or garden sound | Choose **Mood**, or press Shift+M. |
| Customize Home or manage the device | Choose **Settings**. Device tools vary by platform. |

**Library** opens in Atlas. Browse shows the contents of a folder. Choose Graph to explore the connections around it or Meta for details. Open a file from Browse to inspect it, then choose **Open** to use it. In a writable folder, choose **Organize** to add, move or recover items. Back returns to Atlas. The same Library holds your existing files. The browser and paired phones may still call this area Files.

A note shows each link with an icon and the current name of the destination. If two items have the same name, check the folder beside each result. Select the link to visit it and use **Back** to return. To remove a link, edit the note, choose the **×** beside the name and save. The destination stays in place.

Links work within this Home and grant no extra access. A link added through **Add link** follows a renamed or moved item. A link to a saved version stays on that version. A destination in Trash shows as **Unavailable link** until restored.

Choose **Settings → Navigation → Nerd Mode** for URLs in place of names. Choose **Easy Mode** to return to names. The default is Easy Mode.

### Use a saved note on another screen

In the local browser, open the note in **Atlas → Meta**. Choose **Save version**, give it a name and save. Open any saved version and choose **Compare with current**. **View current** returns without changing anything. **Restore this version** asks before replacing the note. If someone else edited it while you were reading, reopen it and compare again.

To do this on a paired phone, first open **Devices** in the local browser. Choose the phone, then **Share note versions → Allow note versions**. This shares earlier text for every visible note, including text you removed. A read-only phone can compare. A phone with edit access can also save and restore. **Stop sharing note versions** blocks further requests. It cannot take back anything already seen or copied.

From a linked Calendar, Smart Home or Connect location, choose the action in Atlas to open the tool. The usual permissions still apply. Closing the tool leaves the location selected.

### Make a small app in the local browser

On a personal Home, choose **Atlas → Apps → New app**. Name it and try the sample counter in the preview. Each line beginning with `#` starts a page. Use `=` for a counter, `[ ]` for a task, and `>` followed by another page’s name for a button that opens it. Other lines are plain text.

Choose **Save in Library**, then **Add to Apps**. You can **Run app** from either location. **Edit app** updates the same Library item. **Remove from Apps** removes the shortcut and keeps the project in Library. A copy received from another person through Connect cannot be added to Apps this way.

## Profiles and Conversations

Create a profile and choose a 6–12 digit PIN. The first profile takes ownership of the existing Library. Home remembers the last profile and asks for its PIN at launch. To switch, open **Conversations** and choose your name. Each person has a private Library, Home name and Mood.

The first profile is Admin. On an existing installation the first Library owner becomes Admin and others become Members. Use an admin PIN to add a profile or change another person's role. Child profiles start with Shared, Home conversations and AI off. Enabling Shared or Home conversations includes older files and messages. For a paired phone, allow Conversations and Edit to change its owner's Home name and Mood.

- Open **Conversations** for the inbox, or use the conversation icon in **Atlas** for the selected item. **+** starts a separate thread. Add the title only when you want to share it.
- Choose the recipients before sending a photo, audio or video file (up to 16 MiB). The original may include embedded location data. Recipients choose when to open it.
- To ask an agent, select the messages and review the recipients. Agents receive the chosen text, including selected captions. Media stays on Home. AI Off leaves human conversations available.
- Use **Visit** to invite someone outside Home. Inviting them leaves Shared and local conversations private. A Visit agent reply stays private until you copy it into a draft and send it.

To connect two profiles, open **Visit → Saved contacts → Add person** on both Homes. Pick local names and exchange cards privately. Save each other's cards within five minutes. For a child, compare the saved card with the other person before entering an admin PIN. Choose one another for the Visit and compare the numbers before talking. This shares no other household members. To stop future visits, revoke the approval or forget the contact. End any open call separately. Paired phones use their own saved connections for adult profiles. Use the Home owner interface for approved child visits.

The PIN controls access within the app. Protect your operating system account and back up the full Home directory, including the profile index and owner marker. There is no PIN reset.

## Get started

A fresh Home offers a short guide after its first local page loads. Press **F1** or use **Settings → Get started** to return. Use the arrow keys and Enter, or a remote and Select. Back dismisses the guide.

- **Explore Home** leaves you in the workspace. The globe opens Atlas.
- **Import files** opens Migrate for review. Keep the originals backed up. For Google Takeout, extract all parts and choose the Drive or Google Photos folder that matches the source. Home warns about archives that would be imported as files and rejects an obvious whole package for a single service.
- **Open Library** lets you create a note or folder offline. Anyone using this profile can see its files and saved chats.
- **Visit family** on Crux Garden OS opens the TV call menu. Opening the menu leaves connections off on a new TV. Choose **Call directly** for [a visit or return call](#direct-visit-between-homes). [Connect TVs](#pair-with-the-remote) is a separate, optional service for saved contacts on approved networks.
- **Meet Gyro** opens the conversation when AI is available. Choose a provider in Connect AI. Ask “Can you only navigate?” to check the local Files permissions. Try “Gyro, open my note Iris” with a note of your own. Review proposed changes before accepting.
- On the device, **Wi-Fi** opens network setup. **Bluetooth** opens [gamepad pairing](../../os/poc/README.md#pair-a-controller). **Play demo** uses sample content and is hidden when motion is paused or reduced.

## Visit family

For help with impersonation or suspicious requests, see [Who runs a Garden?](../../docs/projects/home/trust.md). In a personal Connect visit, **Visit safety** can turn off Builder while keeping chat and calls available. During expanded editing, **Leave visit** stays beside the contact or guest label. The saved label identifies a device. Check who is using it separately.

When you pick a file on your device, review the name, size and recipient. **Offer 1 file** shares the details with that person. They still decide whether to accept. Cancel or remove the file to keep those details private.

In the personal desktop preview choose **Apps → Connect**. This opens the local browser unless you’ve [sent one request to the Home app](#use-the-home-app-for-a-visit-request). In an already open Home browser choose **Visit**. Start with two Homes on the same network.

1. Choose **Create invitation**. Share only that code privately with the other person. Never send the address from the browser bar. Codes can include network addresses.
2. The other person pastes the invitation and chooses **Join visit**. They send back **Your reply**. Paste it and choose **Connect**. Both screens count down from the original invitation. Line breaks added by a messaging app are fine.
3. Compare the eight digits in person or through a trusted channel. If both displays agree, each person selects **Numbers match** before the five minutes run out. Otherwise close the visit.
4. Send text, choose **Audio call** or **Video call**, or [offer a file](#send-a-large-file). The other person chooses whether to accept. When both Homes support delivery receipts, **Sending…** changes to **Delivered** once the other Home confirms receipt. The person may still be away from the screen. If a visit disconnects before confirmation, check before sending the same text again.
5. **Save conversation** keeps a named copy of up to 200 recent text messages. Find it later under **Visit → Saved conversations**. Anyone using the unlocked owner session can read it. These plaintext copies stay outside Home backups. Neither calls nor attachments are saved in the transcript. **Leave visit** clears the live session.

**Using a controller.** In the focused Visit window, use the D-pad to move, the bottom face button to choose a button and the right face button to leave the visit. Release the buttons after switching windows. An incoming video call starts on **Decline**. Move to **Audio only** to answer with both cameras off. You still need a keyboard or paste for codes and messages, and your computer’s file picker to browse local files. Use the personal window only on a private screen.

To share something already in your Library, use **Choose from Files** during the visit. Open folders or search by name or tag. Choose one imported file, check its folder, name and size, then choose **Offer file**. You can also [select several originals](#send-several-files). The other person sees the name and size and can accept a copy. Your folder stays private. If Files changed, choose the file again. For a file elsewhere on your computer, use the regular file chooser.

To keep an incoming file on your Home, open a writable folder in **Library** before starting **Visit**. Choose **Accept file**, then **Save to Files**. Home checks that the folder is still available. Check the name and folder and choose **Save file**. If you’re unsure whether it saved, check Files before importing another copy. Anyone with access to that folder may see the copy. For a browser download instead, choose **Download file**. If the other person disconnects, a completed file stays available until you dismiss it, start over or close the visit. A partial transfer needs a new offer.

If another file arrives while you’re saving the first, you can see its name and size. Save or download the first, choose **Dismiss**, then choose **Accept file** for the next one. You can decline the next offer at any time. Each file needs its own approval.

When both Homes support it, choose **Audio only** on an incoming video call to talk without opening either camera. In the isolated TV test, the remote starts on **Decline**. Press Up once for **Audio only**, twice for **Answer with video**. During video, **Pause video** temporarily hides your picture. **Switch to audio** releases both cameras and keeps each microphone as it was. To use video again, end the call and start a new one.

If a camera disconnects during video and both Homes support switching to audio, the call continues with both cameras off. Muted microphones stay muted. Losing a microphone ends the call.

If you see **Save not confirmed**, leave the conversation open and choose **Save on this Home** again with the same name and messages. Home checks for the first copy. If you reloaded, renamed the conversation or received another message, check **Saved conversations** before making a new copy.

Check the file name and size each time you accept a file. If someone cancels an offer and replaces it, choose again. If the connection breaks in your personal Home browser, **Delivery unknown** means the other Home may have received that message. Copy any **Unsent draft** before closing or choosing **Start over**. Drafts stay out of saved conversations and future visits.

### Call from TV

#### Two TVs on the same network

If a saved TV calls during your visit, finish the current call first. When you return, Home shows a missed call without naming the caller. If the other TV is still ringing, choose **Answer** or **Decline**. Home never calls back automatically.

On both TVs, choose **Apps → Connect → Call directly → Open TV calls**. This works even with saved TV connections turned off. You can also choose **Call directly** after checking the connection. You don't need an introduction service, setup files or a phone.

1. Choose **Host a visit** on one TV. On the other choose **Join a visit** and enter the seven digits within five minutes.
2. Compare the next eight digits on both TVs. If they match, confirm on each screen. If they differ, cancel.
3. Choose audio or video. Each person approves their own microphone and camera. Use **End call** to return.

If the short code doesn't work across your network, try **Network details** and **Use address instead**. For TVs in different homes, try a direct visit.

#### Direct visit between homes

1. On both TVs, choose **Visit family → Call directly → Open TV calls → Direct visit**.
2. Choose **Host directly** on one TV. Privately read the code to the other person. It contains your network address. It expires within five minutes.
3. On the second TV, choose **Enter direct code**. Only use a code from someone you trust. Start with **4** or **6**. If you press another digit first, try again without deleting it. If you mistype a digit after the first one, choose **Fix a digit**, move to the mistake with the remote, press **OK** and choose its replacement. To change the first digit, clear the code. Press **OK** on **Connect** when ready.
4. Compare the new eight digits together. If they differ, exit. If they match, confirm on both screens.
5. Choose **Video call**. The other person chooses **Answer with video**. Each TV asks about the microphone first and the camera second. Press Right, then OK for each device you agree to share. Cancelling either prompt leaves both devices off. To talk without video, choose **Audio call** instead.

6. To call again later, choose **Save this TV** on both screens during the visit. Check that both say the TV is saved. This shares a contact with anyone using this TV. End the call and leave the visit.

#### Return call without a service

1. Open **Apps → Connect → Call directly → Open TV calls → Direct visit**. Choose a TV if several are saved. Use **Rename TV** to give it a name with the remote.
2. On the receiving TV, choose **Allow ringing** and confirm. Return Home. On the calling TV, choose **Connect to saved TV**. The receiver can **Decline** or **Open visit**. Opening a visit leaves both devices off.
3. Choose **Video call** or **Audio call**. The other person answers or declines. Each person chooses microphone and camera permissions again.

**Prefer to wait just once?** Choose **Wait for saved TV** on the original host and **Connect to saved TV** on the other TV within five minutes.

**Manage contacts.** Each Home profile remembers up to 16 direct TVs. Repeat the invitation and number check for each one. Use **Host directly** or **Enter direct code**, or choose **Add another TV** from the list. With all 16 slots full, choose **Visit once** to connect without replacing a saved TV. Press Back to cancel a name change, forget request or ringing approval. New contacts start silent. **Silence ringing** keeps the contact. **Forget saved TV → Forget TV** removes it here. If an address changes, forget the contact on both TVs and use a new invitation.

**When it rings.** Leave Home running. A saved TV with ringing enabled can wake the idle scene. If you’re in another panel, a notice says a call is coming in without naming the caller. Use **Back** to finish what you’re doing and return Home to review the call. Private screens can delay the notice. The caller may hang up or the invitation may expire in the meantime.

On Crux Garden OS, a game or player launched by Home with **Guide** support can stay open while Home comes forward for the call. Review the invitation with your remote. After declining or ending the call, return to Home and press **Guide** to resume the app. If Guide is unavailable, quit the app to return. Calls never answer themselves or enable your microphone or camera. Only one visit can open at a time. Direct visits need reachable network addresses. They never turn on a relay automatically.

**If the direct connection fails.** Choose **Try direct again** on the TV that couldn’t connect. If the other TV is still waiting, choose **Stop and retry** there. Swap who hosts and use a fresh code. The old invitation closes. No service or relay is contacted.

**If neither TV can host.** Choose **Assisted setup** (or **Stop and review options** while waiting), then **Review in Home** on each TV. A first visit shows **Connect TVs** for approval. If already enabled, choose your saved TV or **Pair a TV**. Direct contacts stay separate. With a family service already configured, **Review other routes** shows its name and available choices. Both people must agree to relay use. The optional service must be available.

The first code is 18 digits for IPv4 or 48 for IPv6. Without mutual saving, returning after leaving requires another invitation.

#### Pair with the remote

Share the eight digits privately. The TV shows how much of the five minutes is left, starting when you request the code. If the digits disappear and you see **Code expired**, choose **Cancel** and make a fresh code. For three TVs, check the heading. **Group code** and **Group relay code** are for one call. **Group setup code** lets all three households save the group for repeat calls.

If the name, picture or relay setting changes while you’re choosing, review the details again. An incoming call returns to **Decline**. For an outgoing call, move from the status row back to the action you want.

If the TVs lost power during a call, open the saved person or group and call again. Everyone needs to choose **Answer** again. If Home went to sleep for over a minute while starting a call, press **Call** again when you're ready.

After Wi-Fi comes back, Home automatically checks for incoming calls if you allow them. Choose **Check connection** to check right away. You still need to answer a ringing call. If Home asks you to check Wi-Fi or Ethernet on this TV, choose **Return Home**, reconnect and call again. If a pairing code expired, make a new one.

If you call each other at the same time, the first call stays open. On the other TV, look for the incoming call and choose **Answer**. The remote starts on **Decline**. You still choose whether to answer even if you just pressed **Call** yourself. For a group, both guests must answer. After a call you started, the saved contact stays selected so you can call again when you choose.

If a saved call takes a moment to start, leave the call screen open. Home checks once whether the person or group is already ringing. Press **Back** to cancel.

Give each household a different local name so you know who is calling. If a name is already taken, choose a numbered suggestion or type another name. You can keep the invitation open while correcting it.

For a group call, follow [Meet on three TVs](#meet-on-three-tvs).

This two-TV preview needs the [operator service](../../os/poc/visit/README.md#tv-introductions) running. The operator sets it up once. Nobody at home needs a server address, a USB file or a keyboard. You still need a private way to share a short code and check that you are talking to the right person.

1. On each TV, open **Apps → Connect → Connect TVs**. Review the service and choose **Enable and continue**. If already enabled, choose **Pair a TV**.
2. Choose **Create invitation** on one TV. Share the eight digits privately. On the other TV choose **Enter code**, use the arrows and OK and choose **Continue** within five minutes.
3. Compare the second set of eight digits on both screens. Cancel if they differ or if you cannot verify the other household. If they match, each side chooses **Digits match**, a local name and picture, then **Save TV**.
4. Choose the saved TV and **Call**. The other person selects **Answer** or **Decline**. Both start with the microphone and camera off. Each person can turn on either one, mute, stop video and hang up using the remote.
5. If a direct call fails, choose **Return Home**. On the calling TV, open the saved TV and choose **Try a relay → Allow once and call**. If you already allow a relay, choose **Call**. The other household can choose **Allow relay once**, **Answer direct** or **Decline**. Home tries a direct connection first. If that fails and both sides agree, an available relay can forward the encrypted call. It sees addresses, timing and traffic volume. The choice expires with this call.

To keep allowing a relay when direct calls fail, each home can choose **Call settings → Allow relay**. For a private call that must stay direct, choose **Call direct only** or **Answer direct**. Either household can require a direct connection.

**To check before calling**, choose **Check connection** on **Pair a TV**, a saved TV, a saved group or **Call settings**. After a successful check from **Pair a TV**, choose **Create invitation** on one TV and **Enter code** on the other. Back returns to the previous screen. You must enable TV connections first. The TV contacts the introduction service once. It checks the network restriction and clock, and reports whether the service has a relay configured. It sends no saved TV details, starts no call and grants no relay access. Only a call with another home can test the route between you.

On a private call, both TVs show **Direct** when the TVs connect to each other. If a direct connection fails and both sides allowed a relay, the TVs show when they try it. **Via relay** means the media is going through the relay.

If a call interrupts typing a name or invitation code, declining or missing it returns to the draft. A missed call leaves a single notice in **Visit family** for up to 15 minutes. It contains no name or callback link. Open a saved TV yourself to call back.

If a microphone or camera disconnects, plug it in again. Choose **Unmute** or **Start video** and approve that device again. The other device can stay on during the interruption.

Choose a saved TV → **Edit name or portrait** → **Save changes** to update its label on this TV. If a call fails, **Back to [name]** selects that TV again. Press **Call** to retry or choose **All saved TVs**. After a connection interruption, approve your microphone and camera again if you want to use them. If recovery fails, select **Return Home**.

To pause incoming calls from just one household, select the saved TV and choose **Silence calls from this TV**. You can still call them. Choose **Allow calls from this TV** to resume. If you stopped all incoming calls in **Call settings**, that setting still applies. These choices stay on this TV after restart.

Incoming calls work while Home runs and can show the invitation. **Stop incoming calls** silences them. **Turn off TV connections** hides saved TVs and stops checking. **Forget TV** removes one relationship on this TV, even offline. If a call was interrupted, Home also tries once to close the old room. If the service is unreachable, its temporary passes expire there. Anyone using a shared TV with connections enabled can call its saved contacts. Pairing grants no access to files or appliances.

#### Advanced setup

Choose **Advanced** in Visit family for local codes, computer links, existing family profiles and three-TV groups. The following paths start from that menu.

Use **Apps → Connect → Advanced → Call setup** to check the private pair, group number and any relay passes with your remote. Choose **Setup guide** for [USB instructions](../../os/poc/visit/README.md#set-up-a-tv-from-usb) or **Check again** after a change. This reads local settings without contacting another home. If you are waiting for an invitation, choose **Stop waiting** first. Back returns to the menu without starting a call.

On a Crux Garden OS build with **Call from TV**, use the arrows and OK on each TV. Leave **Link to computer** for visits that use your saved personal contacts or groups.

If your TV also has a [three-TV setup](#meet-on-three-tvs), Home starts on **Private call**. Stay here for a visit with one other TV. **Switch to three TVs** changes who you can call or wait for. You can switch back before you start. If you are already waiting, choose **Stop waiting** first. Anyone near either screen can still see and hear a private call.

1. On both TVs open **Apps → Connect → Advanced → Call from TV**. On the same network choose **Host a visit** on one TV and **Join a visit** on the other. Enter the seven digits within five minutes. If the short code cannot reach the other TV on a larger subnet, use **Network details** and **Use address instead**.
2. For different homes, try [Direct visit](#direct-visit-between-homes) first. If it’s blocked, **Assisted setup** explains how both homes can opt in to introductions. If you already configured a family service, choose **Another home** to use it. Choose the same route on both TVs. Choose **Invite the other TV** on one and **Wait for invitation** on the other within 45 seconds.
3. Check both screens before you continue.
   - **Paired TV verified** means the other TV has the matching [owner-installed setup file](../../os/poc/visit/README.md#pair-two-tvs). Anyone there can answer. If you expect this visit, choose **Continue visit** on both TVs. No phone call is needed.
   - **Compare both screens** means you must check all eight digits with someone you recognize, in person or by phone. Choose **Numbers match** on both TVs only if they agree. Leave if you expected a paired TV or anything looks wrong.
4. Either person can now choose **Audio call** or **Video call**. The other TV rings in the open visit. Decline is selected initially. You can answer video with **Audio only**. Each TV then asks about its own microphone or camera. Move right from **Cancel** to **Allow once** and press OK to share.
5. **Mute** silences your microphone. **End call** stops capture and leaves both TVs available for a callback. **Back** during the call leaves the visit. Back during a device prompt cancels that prompt.

This mode has no access to your private conversations or files. Closing the visit stops incoming calls. For a saved person or group, keep using the linked computer steps below.

### Meet on three TVs

All three TVs need the matching OS build and access to the same [operator service](../../os/poc/visit/README.md#tv-introductions). The operator must enable the three networks. You can set up either kind of visit with the remotes.

**If the call pauses**

During a brief interruption, the TVs turn off their microphones and cameras as they detect the break. Give them up to 30 seconds to reconnect on the same route. If one TV goes offline, the other two may take up to 45 seconds to confirm who stayed. When **All three TVs verified** returns, choose **Audio only** or **Share video** again. Everyone needs to approve their own devices. Select **Unmute** when you’re ready to speak.

**If one person leaves**

- Choose **Leave call** when available to give the other two TVs the option to continue. **Back** and **End for everyone** end the call for everyone.
- If you stay, check which TV remains. Both TVs stop sharing sound and video. Choose **Audio only** or **Share video** again and approve your own devices within 30 seconds. Your microphone starts muted. Choose **Return Home** to decline.
- A direct call can also offer this choice if one TV goes offline, even if it started the call. A shared relay pass ends with the group. If the visit ends, ring the saved group again or make a new one-time code. Home won’t switch to a relay on its own.

**To save a group for repeat calls**

1. On each TV open **Apps → Connect**. If connections are off, choose **Connect TVs → Enable and continue**. Select **Meet on three TVs**.
2. One person chooses **Set up repeat calls → Create setup code**. Share the eight digits privately with the other two households. They choose **Enter group code** within five minutes.
3. Compare the second set of digits with both households over a trusted channel. If all three screens agree, each person chooses **All match · save group**. Cancel if anything differs. This step saves the group without starting a call.
4. Look for **Family group (3 TVs)** in Visit family. Each household can give the group its own name under **Edit name or portrait**. Open it to see your TV number. Any member can choose **Ring both TVs**.
5. The other two households each choose **Answer group** within a minute. Decline is selected first. On all three TVs choose the same connection and **Start together**. Each person chooses **Audio only** or **Share video** and approves device access separately.
6. If a direct call fails, choose the group again and select **Try a relay → Ring both via relay**. Both other TVs must choose **Answer via relay**. The relay sees addresses and timing and carries encrypted traffic. This choice applies to one call.

All three TVs must be present to start. If someone declines after another person answers, the call ends before any microphone or camera starts. When everyone is ready, open the saved group and ring again. This also works after a restart. **Silence group calls** stops incoming rings from this group. **Forget group** removes it from this TV. To rejoin, all three households set up a new group. Private two-TV contacts stay separate.

**For one call without saving contacts**

1. Open **Apps → Connect**. If connections are off, choose **Connect TVs → Enable and continue**. Choose **Meet on three TVs**.
2. One household chooses **Create group code** and shares the eight digits privately with the other two. Both choose **Enter group code** within five minutes.
3. Compare the **second** eight digits with both households using a trusted channel. Choose **All three match** only if every screen agrees. Otherwise cancel.
4. On each TV choose the same connection and select **Start together**. Try **Direct** first. If needed, create a new code and all choose **Address lookup** to help the TVs find each other. Calls still travel directly. Anyone leaving ends the visit. Make a fresh code for another visit.

**If direct calls still fail**, return to **Meet on three TVs**. One household chooses **Try a relay → Create relay code**. The others use **Enter group code** as before. Compare the new verification digits with both households. Choose **All match · use relay** only if the numbers agree and you want to use this relay. Then each TV selects **Start together** and chooses audio or video separately. Cancel if anything looks wrong.

The operator must provide a relay. It forwards encrypted traffic and sees addresses and timing. Your choice applies only to this visit. It leaves your saved two-TV settings alone. A relay code never switches to a direct call. If the service is busy or the code expires, return Home and create a new code later.

**For an independently operated family server**, use the advanced setup below. This path requires [one setup file per TV](../../os/poc/visit/README.md#prepare-three-tvs). All three households take part. Agree on a connection first. Direct is selected each time.

On each TV, open **Apps → Connect → Switch to three TVs**. Check the TV number. This only chooses who to call. It leaves the microphone and camera off.

**To ring the other two TVs**

1. On **TV 2 and TV 3**, choose **Wait direct**, **Wait with lookup** or **Wait via relay**. Each TV waits for one invitation for up to 15 minutes. You can browse Home or choose **Stop waiting**.
2. On **TV 1**, select **Open three-TV call**. Check the family server. Choose the same connection as the other two TVs and select **Ring both TVs**.
3. On each receiving TV, look for **Three-TV call**. Check the TV number, the invitation from TV 1 and the connection. **Dismiss** is selected. Choose **Review direct call**, **Review with lookup** or **Review via relay** within 40 seconds.
4. Check the connection again and choose **Start together** promptly on both receiving TVs. The review closes after 40 seconds and the caller can time out sooner. If anyone misses the call, start a fresh wait on both TVs and try again. No microphone or camera turns on during review.

**If someone misses the invitation**

1. On TVs 2 and 3, open **Visit family**, select the group again and choose **Stop waiting** if needed. Both guests must start a fresh wait on the agreed connection.
2. If TV 1 could not reach both guests, choose **Review group again**. Check the group, select the agreed connection again and press **Ring both TVs**. Returning to review sends nothing.
3. If that button is missing, return Home and start a new group visit. This applies after both invitations were delivered, after a call ends or if the group was set up under the older private menu.

**To start together without ringing**

On each TV, select **Open three-TV call**. Check the TV number and family server. Choose the same connection on all three screens, then **Start together**.

- Try **Direct** first. Each TV needs a working path to the other two.
- If that fails, start a new visit and try **Address lookup**. The listed helper learns your public address. Audio and video still travel directly between TVs.
- If a network blocks the call, start a new visit and choose **Family relay** on all three TVs. The relay forwards encrypted calls and sees connection details. Every TV needs its own valid pass for that relay.

Only connections set up by the owner appear. Nobody changes routes automatically.

**Once everyone joins**

1. Wait for **All three TVs verified**. The check identifies the TVs. Anyone nearby can listen or watch. Choose **Audio only** or **Share video** independently on each TV.
2. Once everyone has chosen, each TV asks permission for its own devices. Press Right and OK for **Allow once**. Cancel ends the attempt for everyone.
3. You can **Mute** or **Stop video**. The other TVs see an audio-only label when your camera stops. **Back**, **Return Home** or **End for everyone** ends this visit. **Leave call**, when available, lets the other two TVs choose whether to continue together. If the connection drops, wait for the TVs to reconnect. Choose devices again and then **Unmute**. If the visit ends, start a fresh visit together.

If a microphone disconnects, plug it back in and select **Reconnect mic**. Approve it, then **Unmute** when ready. If you started with audio or stopped your video, select **Start video**. If the camera disconnected, plug it back in and select **Reconnect camera**. Press Right and OK to allow it once. Everyone still on the call will see you. Your microphone stays as you left it. If you decline, you can keep talking or listening.

**No switch?** An older setup with only a trio uses **Visit family → Call from TV → Family call**. Guests can wait under **Visit family**. Otherwise, check the [group setup](../../os/poc/visit/README.md#prepare-three-tvs) or [use a computer for a group call](#group-calls-on-a-connected-tv).

### Receive a visit while browsing Home

For saved direct contacts, use [Allow ringing](#return-call-without-a-service). For three TVs, use [Ring both TVs](#meet-on-three-tvs). For an assisted two-TV visit, follow these steps.

After [family setup](../../os/poc/visit/README.md#another-home), agree on a route. Try **Direct** first. If the TVs cannot connect, **Address lookup** can help them find each other across two routers. The lookup server learns your public address. Audio and video still travel directly between TVs. If your networks block that connection, both viewers can choose **Family relay** with their own relay passes.

| Route | Receiving TV under **Apps → Connect** | Calling TV under **Apps → Connect → Call from TV → Another home** |
| --- | --- | --- |
| Direct | Wait for a call | Direct → Ring at Home |
| Address lookup | Wait with lookup | Address lookup → Ring at Home |
| Family relay | Wait via relay | Family relay → Ring at Home |

1. On the receiving TV, check the server name before waiting. For lookup or relay calls, check that both TVs show the same helper or relay address. You can browse Home for 15 minutes or choose **Stop waiting** to cancel early.
2. Ring from the calling TV. If the routes differ, the TVs won't meet. Neither TV switches routes automatically.
3. When **Incoming visit** appears, choose **Join direct**, **Join with lookup** or **Join via relay** within 40 seconds. **Dismiss** is selected initially. Another activity can delay the prompt. If time runs out, start a fresh wait.
4. Check the [visit screen](#call-from-tv). Both viewers must continue. Only **Paired TV verified** lets you skip the phone check. Either TV can now start an audio or video call. Each viewer still chooses what to share.

If a private or three-TV invitation times out unanswered, open **Visit family** within 15 minutes to see a one-time note. It disappears after a minute or when you make a choice. Home keeps no caller identity in the note. Answering or dismissing leaves no note.

Each wait accepts one invitation. If **Wait with lookup** is missing, check that both TVs have the updated helper and that the owner configured the same address lookup service on each TV.

### Focus on a call

In a one-to-one call on your personal Home browser, choose **Focus call**. The call fills the window. Check your microphone and camera status at the top. Use the arrow keys and Enter or a controller to mute, pause video, switch to audio or hang up. Choose **Show visit** to return to messages while you keep talking.

This view includes your own camera preview. Your conversation reappears when the call ends. For a shared TV, use the separate window below.

### Show a call on a connected TV

In your computer’s display settings, extend the desktop to the TV. Mirroring would show everything on your computer. Use a clean desktop on the TV because it will be visible again when the call ends.

**Before calling a saved contact**

1. In your personal Home browser, [reconnect with the person](#save-a-contact) and compare the digits. Choose **Call on a TV → Prepare TV call**. Move the new window onto the TV.
2. With that window focused, request audio or video. You can also decline an incoming call or ask for audio only if both Homes support it.
3. On the computer, check the person and the microphone or camera request. Approve within one minute or choose **Continue on computer** to answer privately. If the minute runs out, you can still answer a pending invitation on your computer until that call expires. **Decline call** or closing the TV window during an incoming call turns it down. The TV cannot start capture by itself. Prepare a fresh window for each call.

**During any call** you can also choose **Second screen → Open call window** on the computer. Move the window onto the TV. Choose **Full screen** if available. Select the TV as your computer’s sound output for TV speakers.

Use arrow keys and Enter, or a standard browser gamepad’s D-pad and lower face button. Release the buttons before making another choice. You can mute, switch to audio or end the call. Only the private window can unmute. Closing the window or pressing the right face button ends the call. Escape may leave full screen first.

The second window shows the other person’s video and call controls. Your camera preview, contacts, messages and file offers stay in the original window. It’s still one computer. Keep control of the signed-in browser. The standalone TV session cannot answer a personal call yet.

### Save a contact

On a first visit, compare the numbers and confirm as usual. Each person opens **Save contact**, enters a private name and chooses **Save this contact** within five minutes. Look for **Contact saved on this Home** on both screens. Leaving cancels a pending request.

To exchange codes again, choose the person under **Saved contacts** before creating a new invitation. The recipient can paste the code first, then choose the sender under **Saved contacts** and select **Join visit**. Both Homes need a version that supports signed return visits. Each checks the invitation or reply before trying the addresses in it, then verifies the other Home again over the live connection. Compare the digits again. If verification fails, check the selected names with the other person through a trusted channel. Stop if you can't explain the change.

**Forget** removes this Home's copy. Saved conversations stay separate. Anyone using the unlocked personal Home session can use its contacts. Contact identities stay on this computer outside Home backups. Saving does not allow someone to ring your TV or access your microphone, camera, files or household devices.

### Return after an interrupted visit

With a saved person, choose **Cancel visit** while connecting, comparing numbers or waiting for their confirmation. This stops the attempt on your computer. If your connection drops while comparing numbers, both people can try again. If the numbers differ, close the window and check who you’re contacting before trying again.

If a visit ends unexpectedly, save any messages or files you want to keep and copy your unsent draft. On each personal computer choose **Review a new visit**. Home checks the person is still in Saved contacts and opens their setup screen. This step stays on your computer.

Choose how to connect again. Compare the new numbers before accepting. A call, TV controls, playback, microphone and camera all need fresh approval. A [partly saved file](#continue-an-interrupted-video-or-other-large-file) needs a new offer.

The shortcut also works if **Meet now** fails or you can’t get a route to a saved person. If Home can’t verify their identity, start over and check your contact instead. A one-time relay pass or manually entered relay requires **Start over** and fresh setup. **Direct only** stays on when reviewing, but enter the address helper again if needed. If the contact or their settings changed, check **Saved contacts** before trying again.

### Groups

On your personal Home, open **Visit → Groups → New group** before selecting a person, pasting a code or setting up a relay. Enter a name, choose two to seven saved contacts and select **Save group**.

Choose **Visit** beside one person to prepare a private visit. You still decide how to connect. Saving a group sends no invitations. Group calls are still in testing.

**Remove** deletes just the group. Forgetting a contact removes every group that includes them. Groups stay on this computer and are excluded from backups.

### Visit a saved group from the TV

Use a Crux Garden OS TV on the same private network as your computer. Each household still needs a computer. The TV shows a request, without the group name, contact list, aliases or chat.

1. On your computer, open **Visit → Groups** and choose **Visit from TV** under the group you want. Select **Use a Crux Garden TV**.
2. Choose your computer’s local address. On the TV, open **Apps → Connect**, choose **Link to computer** if offered, enter the address, then type the TV’s eight digits on the computer. Choose **Allow this TV once**. You can also [use a recent TV](#use-a-recent-tv-once).
3. On the TV choose **Ask to visit** within a minute. This asks the person at the computer. Nobody outside your household has been contacted.
4. On the computer check the group name. To use this TV again in direct chat, select **Keep this TV linked through group review**. Choose **Review requested group**, then [review the names](#review-a-group-together) and [enter chat](#chat-as-a-group) together.
5. If you kept the link, you have two minutes from opening review to choose **Allow linked TV group request** in direct chat. On the TV, [request audio or video](#request-a-direct-group-call-from-the-tv). Approve the call on the computer.

If the link expires, finish reviewing the group at your own pace. You can [link the TV again in chat](#control-a-group-call-from-a-crux-garden-tv). Using a relay for chat closes this shortcut.

### Review a group together

Test this with three to eight personal Homes. Each guest and the organizer must already be saved contacts. Check the same list together before choosing whether to [chat as a group](#chat-as-a-group). Chat, calls and sharing files each need a separate choice.

**To review without copying codes**, first set up the same [family meeting server](#meet-now) between the organizer and each guest. It can see connection addresses and timing. Home sends the names and replies privately between the participants.

1. The organizer chooses **Visit → Groups → Review group**, gives everyone a different alias and approves sharing the names. Each guest chooses **Visit → Groups → I have an invitation** and picks the organizer.
2. Everyone checks **Review without copying codes**, verifies the server address and chooses the same route. For a relay, open **Family relay** and choose **Use only our family relay** on every Home. Each person can [use their own pass](#family-passes-for-groups) or enter their relay details.
3. Within 45 seconds, guests choose **Receive private invitation** and the organizer chooses **Start private review**. Keep all windows open.
4. Compare all names, places and the nine digits together over a separate trusted channel. Decline if anything differs. Otherwise each guest confirms the comparison and selects **Approve group**. Home sends the replies automatically. If the review stops, return to Groups and start again.

**To review manually**, leave **Review without copying codes** off. No meeting server is needed.

1. **Organizer** — Choose **Visit → Groups → Review group**. Give everyone a different alias, including yourself. Approve sharing these names and choose **Create invitations**. Send each person only their own code through a private channel. **Anyone who sees a code can read the aliases.**
2. **Guests** — Under **Visit → Groups**, choose **I have an invitation**. Pick the organizer, paste your code and select **Check invitation**.
3. **Everyone** — Compare all names, your assigned places and the nine digits together over a separate trusted channel. If anything differs, decline. Otherwise each guest confirms the comparison and selects **Approve group**.
4. **Guests** — Send the reply code privately to the organizer, including when declining. **Organizer** — Paste each reply and select **Check reply**. A decline ends the review as soon as you check it.

Keep everyone’s window open. You have five minutes from creating invitations to finish the review and connect all participants. Choose **Back to Groups** to stop before connecting. This cannot recall codes you’ve already shared.

### Chat as a group

Use the personal browser on each Home. Start with three people on the same network. The organizer reads and forwards the messages. Each person can keep their own copy.

**Exchange chat codes automatically** if the organizer and all guests have the same [family meeting server](#meet-now) set up for those contacts. First [review the group together](#review-a-group-together) using either method. After approval, everyone checks **Exchange chat codes automatically** and confirms the server address. Host and join within 45 seconds. The server can see connection addresses. You still need a separate relay if a direct connection is unavailable. If setup fails, start a fresh review.

**Check the route before joining.** If you reviewed without copying codes, Home shows the same direct route or family relay address for chat. For a relay, choose your own pass again or enter your own username and password. To switch routes, start a new review. If you reviewed manually, everyone must pick the same route before hosting or joining.

**To exchange chat codes manually**, leave that box unchecked.

1. [Review the group together](#review-a-group-together). After approval, the organizer chooses **Host direct chat**. If you need a relay, use the option below instead.
2. The organizer sends each person their own **Chat invitation** privately. These new codes can reveal network addresses.
3. Guests paste that second code under **Chat invitation**, select **Join direct chat** and send **Your chat reply** privately to the organizer.
4. The organizer pastes each reply under the matching alias and chooses **Connect** for that person. Wait for everyone to connect. Type a message and choose **Send to group**.
5. To keep the last 100 messages and aliases, choose **Save conversation**, give the copy a name and choose **Save on this Home**. Find it later in **Visit → Saved conversations**. Anyone with access to this owner session can read it.
6. **Leave group chat** ends this session for everyone and clears your unsaved text. If someone else leaves or the connection drops, you can still choose **Save conversation** before leaving. Home discards unsent drafts. Start a fresh review to reconnect.

**Across different networks** — If your family runs a TURN server, everyone must agree to use it. Choose **Family relay → Use only our family relay** when you first pick a route. Use [a private pass](#family-passes-for-groups) or enter the exact same TURN address, including transport, with your own credentials. Select **Host via relay** or **Join via relay**. The server can see addresses and timing. Home won’t switch routes automatically. If someone picks the wrong route, start again with new codes.

### Send several files

In a personal Home browser, open a visit. In a group chat, [choose the person first](#share-privately-during-group-chat).

- **From your Library** — Open **Choose from Library → Select several**. Pick files across folders or searches. Select a file again to remove it. Choose **Review** with the file count.
- **From your computer** — Choose **Send file** and select several photos, videos or documents in the file picker.

1. Review the list. Choose **Remove** beside anything you want to leave out. Only you see the list.
2. Choose **Offer** with the file count. The other person sees one name and size at a time. They choose **Accept file** or **Decline file** for each offer.
3. If you’re receiving files, choose **Download file** or **Save to Files** to keep each one. Wait for the save to finish before choosing **Dismiss**. Then accept the next file.

A decline, cancellation or lost connection stops the rest. To continue, select the remaining files again. If the Library changes during selection or delivery, Home may ask you to select the files again. Folder paths stay on your Home.

### Send a large file

Choose a separate destination and leave it alone until the transfer finishes. If Home detects another edit while saving, check the file on disk and choose a fresh name before trying again.

Use the updated Home on both computers. Choose **Send file** for a file on this computer or **Choose from Files** for an original in Home. Home verifies a large original before offering it. The other person sees the name and size. Declining sends no file data.

- For a large video, choose **Keep progress if disconnected → Save with recovery**. If the connection drops, [continue from the saved file](#continue-an-interrupted-video-or-other-large-file).
- **Save directly to disk** saves one copy outside Home and starts over after a disconnect. Both disk options need enough free space and a drive that supports the full file size.
- To review the download before importing, choose **Accept file**. Large files use temporary browser storage. You can **Download file** or use **Save to Files** and confirm the folder. Allow space for temporary and saved copies. Private browsing can run out of storage even when the disk has room.
- During a large transfer, choose **Pause send** or **Pause receipt**. A little data already on its way can still arrive. Choose **Resume send** or **Resume receipt** within 15 minutes. If both of you paused, you each need to resume. The receipt control disappears once the last part can already be on its way.
- Keep both visits open until delivery finishes. If you see **Delivery unconfirmed**, check with the recipient before offering the file again. The default choices restart at the beginning. For a completed temporary download, save it before leaving. A delivery receipt confirms the transfer. It does not mean the other person saved it to their Library.

### Continue an interrupted video or other large file

If either computer sleeps, a transfer can time out after a minute without progress. A deliberate pause or a check of the saved part has a 15-minute limit. After a timeout, keep the unfinished file and ask for a fresh offer. Use **Continue from disk** if you saved with recovery.

Closing the file chooser for **Save with recovery** or **Continue from disk** leaves the offer open while the sender is still offering it. Choose a file again or select **Decline file**.

To finish later, choose **Save with recovery** when you accept the file. Once some data is on disk, choose **Save progress and stop**. Wait for Home to show how many bytes it saved before closing the window. You can stay in the group chat. When you’re ready, follow steps 2 and 3 below. If the last part is already on its way, let the transfer finish.

For files over 16 MiB, both people need the updated Home. The receiving browser must support opening and writing a chosen disk file. Keep the unfinished file private and outside any synced folder. Avoid opening it until Home confirms completion.

1. On the offer, open **Keep progress if disconnected → Save with recovery**. Choose a new empty file. If the connection drops, keep Home open until it shows how many bytes were saved. For a personal visit, **Start over** and any **Review a new visit** option wait for the result. If no progress was saved, check the file on disk before trying again.
2. Reconnect and ask the sender to offer the original again. Select **Keep progress if disconnected → Continue from disk** and choose the unfinished file. Your browser may remember the last folder you used for recovery. If the file moved or its size rules it out, select **Continue from disk** again to choose another while the offer is still open. Allow the browser to write the correct file.
3. Home tells the sender how much is saved. Both sides reread the saved portion locally. If the bytes match, the sender sends the rest. A mismatch leaves the unfinished file alone. Choose a new file to restart instead.
4. Wait for **Saved to disk**. **Cancel receipt** discards progress from this attempt. To remove an earlier partial copy, delete it from your drive.

Recovery keeps complete 256 KiB blocks if the connection drops, even while the last part is waiting to be written. If a personal visit drops during the final save, leave the window open while Home checks the local file. The sender may still need confirmation from you. If no complete block was saved, start again. Allow room for a temporary copy while the browser writes. Avoid editing this file in another app. Home checks the size and modification time before saving. It checks that the file is still readable at the expected size after closing it. A size check alone cannot detect a different file of the same length. If it detects a change, check the file on disk before retrying. Closing the browser, losing power or running out of space can lose progress. This does not automatically restart in the background.

### Share privately during group chat

Use the same build on each Home. Keep group chat open. Only two people share at a time on each Home.

**With the organizer**

1. Choose **Share privately** and select the other person's alias. They have one minute to **Allow sharing** or **Decline sharing**. If you both ask at once, the guest still needs to choose **Allow sharing**. Wait until **Send file** appears.
2. Either person can use **Send file** or **Choose from Files**. The other person sees the name and size, then chooses **Accept file** or **Decline file**. For a [large file](#send-a-large-file), the recipient can also save straight to disk in a supported browser.
3. Download the file or choose **Save to Files**. Check the destination and select **Save file** to keep it on your Home. Other people and apps with access to that folder may see it.
4. Choose **Stop sharing** to continue chatting. If either of you stops, you can still download the completed file. Wait for any save to finish before selecting **Close files**. Leaving chat clears unsaved files.

**Between two guests**

You both need to have saved each other and set up [Meet now](#meet-now) for each other. Do that before joining the group. Otherwise, use a [two-person visit](#visit-family) to exchange files.

1. Each of you chooses **Share privately** and the other person’s group name. Select their name in your own saved contacts.
2. Check the person, meeting server and route. Both choose **Connect for files** within 45 seconds. The organizer doesn’t introduce you or receive a copy. With a direct route, the other guest can see your network address. If the group uses a family relay, your files use it too.
3. Wait for the name of the person you’re sharing with. Choose **Send file** or **Choose from Files** to [offer one or more files](#send-several-files). Each one needs acceptance. Save the files you want before leaving chat.
4. Choose **Stop sharing** to end just this connection. You can still download a completed file. Wait for any save to finish before choosing **Close files** or leaving the group.

### Call the group

Start in [group chat](#chat-as-a-group) in each personal Home browser. Use the same build on all computers. Try three people first. In a regular call each computer sends a separate stream to every other participant, so larger groups need more upload bandwidth. For a file, [share privately](#share-privately-during-group-chat).

Check the route and upload estimate on your private screen. For example, with two other Homes, plan for 0.2 Mbps with your microphone or 5.2 Mbps with your camera too. These are estimates with room for network traffic. If your connection is slow, choose microphone only.

1. The organizer chooses **Invite everyone · Microphone** or **Invite everyone · Mic and camera**. This is the organizer’s own device choice too.
2. Each guest chooses **Decline call**, **Join with microphone**, or, for a video invitation, **Join with mic and camera**. Choosing just the microphone still lets you see other people. Everyone must agree within a minute. A decline leaves the chat open.
3. Keep the page visible. Allow the devices you selected if the browser asks. A device light may turn on while Home checks each connection. Only silence and a blank picture travel until everyone connects. Wait for **Group call connected**. If permission fails, check your browser settings and ask the organizer to invite everyone again.
4. **Mute microphone** and **Unmute microphone** work during the call. **Turn camera off** releases your camera for the rest of this call.
5. Anyone can choose **End group call** to return everyone to text. **Leave group chat** ends both. Save any messages you want before leaving.

The organizer introduces the participants and can see the connection details. Direct calls share network addresses with everyone in the group. If you chose your family relay for chat, the call also uses that relay. Home won't switch to a different route. Only join a group whose organizer and members you trust.

**Plan ahead in a direct chat**

With four or more people, choose someone who has each other guest saved as a contact. On each guest’s private computer, choose **Plan a backup organizer**. Match the nickname to a saved contact. If you’ll be hosting, match each remaining guest. Choose **Keep backup for this visit**. Only your window remembers the choice. You can **Forget backup** at any time outside a call.

If the organizer drops, save any messages you want first. Choose **Review backup** with that person. Home checks your contacts again and opens a fresh review. Everyone compares new digits and chooses their devices again. If the contacts changed, choose the organizer again. Calls still pause during recovery.

**If the organizer goes offline**

When a direct group chat breaks, two guests who already saved each other can meet without the organizer. Save any messages you want to keep first. On each private computer, choose **Visit one person instead**. Pick the other person by their name in your own contacts. A group nickname does not identify a saved contact.

Choose **Review a new visit** to leave the old chat. This opens direct setup without calling anyone. Choose **Meet now** together if you both have the same family meeting server for each other. Otherwise exchange new invitation codes privately. Check the new numbers together. You can send private messages, offer files or ask to call. You each choose your devices again. A deliberate group exit or a relay session does not offer this shortcut.

**If three or more guests are left**

1. Save any messages you want to keep. Agree by phone or another trusted channel who will host. That person and each guest must already have saved each other.
2. On each private computer choose **Choose a new organizer**. Select the same group nickname. Match it to your saved contact. If you’re hosting, match each remaining guest instead.
3. Choose **Review new group**. Check the names carefully before sharing them. Everyone compares the new nine digits and the order of the nicknames. Decline if anything looks wrong.
4. Start direct chat together. If you already use the same family meeting server you can each opt into **Review without copying codes**, then **Exchange chat codes automatically**. Otherwise exchange the codes privately.

This makes a new group for one visit. The old organizer is left out. Messages, files and device permissions stay behind. A relay call or a deliberate exit won't offer this option.

**To meet as a group again**

If Home cannot verify the call route, the call stops. You can still chat if the group is connected. If the group chat breaks, save any messages you want to keep. On the private computer, choose **Review this group again**. Home checks your saved contacts before clearing the chat. The organizer can invite the same people under the same aliases. If their app closed, they can reopen the saved group and enter those aliases again.

Everyone should check the new nine digits and all aliases together before accepting. The previous connection choice stays fixed. Supply fresh credentials if using a relay. Chat, TV controls, microphone, camera and file transfers all require new approval. For a different organizer, group or connection, return to **Groups**. Choosing to leave ends the visit.

### Check possible hosts

In a connected group chat, the organizer can open **Check possible hosts** and choose **Check for audio** or **Check for video**. You can skip this check and call as usual.

1. On your computer, select the Homes you would trust to forward the call. To offer your own, choose **Volunteer this Home** and enter the upload speed you have available in Mbps. For three Homes, the estimate is 0.4 Mbps for voice or 10.4 Mbps with every camera on. If you’re unsure, leave your Home unchecked.
2. Choose **Share choices** or **Allow no hosts**. The organizer sees your choices. Your speed stays on your computer.
3. After everyone answers, the group sees only volunteers who meet the estimate and have everyone’s approval. Anyone can choose **Cancel host check**. The check clears after two minutes or when a call starts.

The list uses the speeds you entered. You can make a regular call without testing a host. If the organizer disconnects, everyone needs to review the group again.

### Test a possible host

1. After [checking possible hosts](#check-possible-hosts), the organizer chooses **Test connection to** beside a name. Everyone should use the same version of Home.
2. Check the name and route on your own computer. With **Direct**, the volunteer and each other Home share network addresses. **Family relay** uses the same relay as chat. The organizer can see connection details.
3. Choose **Allow connection test** or **Decline test**. Everyone must agree, including the organizer. The volunteer sends up to 128 KiB of test data to each other Home. Your files, microphone and camera stay private.
4. **Connection test passed** means the data reached everyone. Video may still need more upload speed. If the test fails, you can continue chatting. To try again, choose **Cancel host check** and start a fresh review.

The test ends when a call starts or the two-minute host check expires. It never moves a call or authorizes anyone to forward it.

### Check upload

1. After **Connection test passed**, the organizer can choose **Check upload**. Skip this on a metered connection if you want to save data.
2. Check the volunteer, route and amount shown on each personal Home. For example, three Homes planning a video call use 7.8 MB of test data in total, 3.9 MB to each of the other two Homes, plus network overhead.
3. Everyone, including the organizer and volunteer, chooses **Allow upload check** or **Decline upload check**. Leave the windows open and in front for six seconds. Anyone can choose **Cancel host check**.
4. **Upload check passed** means the group received the sample on time. Call quality can still change. If you see **Could not verify upload**, you can stay in chat or start a fresh host check for audio.

The test uses generated data. It never shares a file, turns on a camera or microphone, or starts hosting a call. The original two-minute limit still applies.

### Check local service

This optional check is for the person who volunteered to host. You can skip it and use the regular group call.

1. After **Upload check passed**, choose **Check local service** on the volunteer’s computer.
2. Choose **Allow local check** to let Home briefly run LiveKit on this computer. **Cancel local check** stops the check. The other callers cannot join the test or see your result.
3. **Local service check passed** means Home created and removed an empty room, then stopped LiveKit. This tests only your computer. It leaves the call route, microphone and camera unchanged.

If Home says LiveKit isn’t set up, the check is unavailable. LiveKit Server is a separate optional installation. For development, the owner can set `CRUX_HOME_LIVEKIT_SERVER` to the absolute path of a trusted [LiveKit Server 1.14.1 executable](https://github.com/livekit/livekit/releases/tag/v1.14.1) before launching personal Home. Leave the server stopped. Remove the setting and restart Home to disable the check. No router changes are required.

### Family call service

Skip this if you just want to chat or call. To test a private group room, someone in your family must already run a LiveKit server with a valid certificate.

1. On each personal computer, open Home’s private browser and choose **Visit → Groups → Family call service**.
2. Enter the same address on every computer, for example `wss://calls.example.org`. Only the server owner checks **I run this service** and enters the LiveKit API key and secret. Keep both private. Decline any browser offer to save them.
3. Choose **Use until Home quits**. Save other work in this tab, then select **Reload and return to Groups**. Reload other Home tabs before using the new setting. No connection is made by saving.
4. Follow [Check room](#check-room) below. Everyone must approve the test separately.

To remove this setting, finish any check or call, return to **Family call service**, select **Forget service**, confirm and reload. Quitting Home also clears the setting. Closing the tab alone leaves Home running. If startup settings manage the service, use the file instructions below instead.

### Check room

This optional check answers one question. Can everyone in the chat reach the same private call service? You can skip it and make a regular call. It requires a direct group visit and a private service already set up on each computer.

1. After [Check upload](#check-upload) passes, the volunteer chooses **Check room** to share the service address with this group.
2. Read the address on your personal computer. Choose **Allow room check** or **Decline room check**. Everyone must agree, including the volunteer. The service will see your network address. The check uses no microphone or camera.
3. **Room check passed** means everyone connected and the temporary room was removed. Chat stays open. To stop early, choose **Cancel host check**. If the check fails, confirm everyone has the same service address and start a fresh host check.

**Development setup on macOS and Linux.** Use a separate family-operated LiveKit service. On each personal computer, set `CRUX_HOME_CALL_SERVICE_FILE` to the absolute path of a private JSON file before launching Home. Store it outside your Garden, owned by your user and readable only by you (mode `0600`). Use a regular file with no other links. A guest file contains just `{"url":"wss://calls.example.org"}` with your actual server name. Use a valid TLS certificate. Only the volunteer adds the server’s `apiKey` and `secret` fields. Never put those credentials in a chat, URL, screenshot or test log.

Remove the setting and restart Home to disable the check. The service remains under the owner’s control. The separate [local check](#check-local-service) starts a temporary process that other computers cannot join. If someone can’t reach the room, you can keep chatting. If the chat stops responding for five seconds, Home stops the check. Reconnect before trying again. The [automated tests](../../tools/home-runtime/check-room-networks) use private networks on one machine. Off-site setup is still experimental.

### Call through the family service

For a group with limited upload speed, each computer can send a single stream to a family server. **The server operator can hear and see the call.** Use only a service everyone trusts. Each person still needs a private computer and a direct group chat.

1. Set up [Family call service](#family-call-service) and complete [Check room](#check-room). Choose **Check for video** during the host check if you want cameras.
2. After **Room check passed**, the organizer opens **Call through the family service** and chooses **Invite via service · Microphone** or **Invite via service · Mic and camera**.
3. Check the service address before joining. Choose **Join via service · Microphone** to keep your camera off, even on a video call. To share your picture choose **Join via service · Mic and camera**. **Decline call** cancels for everyone.
4. Keep the page visible. Once everyone agrees, allow the requested devices and wait for **Group call connected**. You can mute, stop your camera or [play the call on a TV](#play-a-group-call-on-the-tv). To use a [TV microphone](#talk-to-a-group-from-the-tv) or [TV camera](#share-the-tv-camera-with-a-group), request each separately. The family service operator can hear or see the room when you share it.
5. **End group call** ends it for everyone, even with backup audio ready. If the service goes down without a working backup, use chat to invite everyone again.

### Move a call to another family service

Use this if you want a different person to host while everyone is still on the call. You need two family-operated LiveKit services with different addresses and different hosts. Each caller needs their own computer. Allow one move per call.

1. **Before starting the call**, set up the [first service](#family-call-service). On each computer open **Visit → Groups → More call options → Second family service**. Enter the same second address. Only the second host should enter their own server’s credentials. Choose **Use until Home quits**, then **Reload and return to Groups**.
2. [Call through the first service](#call-through-the-family-service). Keep the group chat connected and the page visible. Return any TV microphone or camera to the computer. Remove any direct audio backup before starting the check.
3. The organizer opens **Check another family host**. Choose **Check for audio** or, on a video call, **Check for video**. A different person volunteers. Everyone reviews the host and selects **Share choices**. The organizer tests the connection and [checks upload](#check-upload). The volunteer chooses **Check room**. Each person decides whether to allow each check. The new server can see your network address during the room check.
4. After **Room check passed**, the organizer chooses **Suggest the second service**. Everyone, including the organizer, reviews the host and address. **The new operator can hear any sound and see any picture you share.** You can keep talking during the checks.
5. Choose **Move my audio** to use just your microphone on the new service. If you already have your camera on and the group checked video, choose **Move my audio and camera** to keep sharing your picture. Anyone can select **Keep this service** to decline the move for everyone.
6. After Home confirms the switch, continue on your computer. TV playback stops. Mute stays as you set it. The original host stays in the chat and on the call. You can still choose **Turn camera off**.

If the replacement room cannot open, keep using the first service. If Home loses contact during final confirmation, the call can end. Reinvite everyone from chat. For an unexpected outage, [prepare backup audio](#prepare-backup-audio) separately.

To clear only the second address, open **Second family service → Forget service** after the call and confirm. For managed setup, use the [same private file rules](#check-room) with `CRUX_HOME_SECOND_CALL_SERVICE_FILE` for the second service. Setting either startup file puts both settings under startup control.

### Prepare backup audio

If your family service stops working, you can keep talking on direct connections. Everyone needs to opt in for this call. Your network addresses will be visible to one another as soon as Home tests those connections.

1. Use a direct group chat and join a call through your family service. Return any TV microphone or camera to your computer first.
2. On the organizer’s computer choose **Change call route → Prepare backup audio**. Each guest can choose **Allow automatic audio** or **Stay on service**. If anyone declines, the call continues as before.
3. Wait for **Backup audio ready**. Keep the call page visible. Home sends silence over the backup while the service is working. Anyone can choose **Remove backup**.
4. If the service fails, keep the page open while Home checks that everyone is still connected. When you see **Backup audio connected**, keep talking on your computer. Cameras and TV playback stop. Anyone muted stays muted.

If the separate connection for call controls stops working, Home ends the call. Start a new visit if chat has also disconnected.

### Move a family call to direct video

Use this while the [family service call](#call-through-the-family-service) and direct group chat are still working. Every computer will send directly to the others. Everyone will see your network address. Check the upload estimate before you agree.

1. Return from any TV microphone or camera. With the organizer’s computer camera already on, choose **Change call route → Suggest direct video**.
2. On each private computer, choose **Agree with microphone only** or **Stay on service**. If you’re already sharing video you can also choose **Agree with mic and camera**. Choosing microphone only leaves your existing picture on the service until the switch. To stop it immediately, choose **Turn camera off**. That cancels the pending vote.
3. Keep the page visible. Everyone can keep talking while Home checks the connections. A refusal or failed check leaves the call on the service. When you see **Direct video connected**, TV playback stops and the service leaves the call. Your chat and mute setting stay the same.

If the final switch is interrupted the call can end. Start a new invitation from the chat. Home won’t start a different route on its own.

### Move a family call to direct audio

Use this while the family service is still working. Each person’s computer will send audio directly to every other computer. Everyone in the group can see your network address. Check the upload estimate before agreeing.

1. Return from any TV microphone or camera first. On the organizer’s computer choose **Change call route → Suggest direct audio**.
2. Each guest chooses **Agree to direct audio** or **Stay on service**. Keep the page visible. No direct link opens until everyone agrees.
3. Keep talking while Home tests the links with silence. A refusal or a failed connection test leaves the service call running. After **Direct audio connected**, the family service, cameras and TV playback stop. The same chat stays open and anyone muted stays muted.

If the service goes away before the group agrees, Home stops the call. If chat still works, the organizer can choose **Invite everyone · Microphone**. Everyone must accept again. If you lose chat too, start a new visit.

### Control a group call from a Crux Garden TV

Use this when the TV runs Crux Garden OS on the same private network. Sound and video start on your computer. For group pictures on an extended display, use the [connected TV window](#group-calls-on-a-connected-tv).

1. In group chat on your computer, choose **Set up TV before call**. If you’re already connected to a call, choose **Use a Crux Garden TV**. Select your local address and keep the page visible.
2. On the TV, open **Apps → Connect**, choose **Link to computer** if offered and enter that address. Type the TV’s eight digits on your computer. If both screens remember each other, use **Use recent TV** and **Use recent computer** instead. You have two minutes to finish setup.
3. Start or join the call on your computer, or [ask from the TV](#request-a-direct-group-call-from-the-tv). Once everyone connects, choose **Allow this TV once** for a new setup or **Allow linked TV controls** if you kept the link. Declining or ending the call clears setup.
4. On the TV, choose **Mute my mic** or **Turn my camera off**. Wait for confirmation. Only your household changes. You can unmute on your computer. A stopped camera stays off for this call.
5. Press **Back** or choose **Disconnect TV** to keep talking on your computer. Each new call needs approval again.

### Request a direct group call from the TV

1. In [group chat](#control-a-group-call-from-a-crux-garden-tv), complete the TV digits or recognize a recent TV. On the organizer’s computer choose **Let TV request a group call**. If someone invited you, choose **Let TV review this group call**. The TV can now decline that invitation.
2. On the TV choose **Request audio** or, if offered, **Request video**. Return to the computer within a minute to approve the invitation or answer. Direct calls share network addresses with the other Homes. Each household chooses whether to join. Your microphone and optional camera start on your computer.
3. To keep using this TV without entering its digits again, check **Keep this TV linked for this call** before approving. Keep the page visible. Once connected, choose **Allow linked TV controls** within a minute of approval. [Playing the call](#play-a-group-call-on-the-tv) and sharing a TV microphone or camera each require a separate choice.

For a relay or family service call, start or join on the computer. You can still link the TV during the call.

### Play a group call on the TV

1. [Link the TV for this call](#control-a-group-call-from-a-crux-garden-tv). On the TV, choose **Play on this TV**.
2. Check who can see and hear the TV. On your computer, choose **Play group call on TV**. Keep the call page visible. If that choice is missing, try the personal Home page in Chromium.
3. You should hear the other participants on the TV and see their shared cameras. The computer’s call audio goes quiet. Your camera preview, names and chat stay on the computer. You can separately [switch the microphone](#talk-to-a-group-from-the-tv) or [switch the camera](#share-the-tv-camera-with-a-group).
4. Press **Back** on the TV or **Stop TV playback** on the computer to disconnect the TV. You should hear the call on the computer again. A new call needs new approval.

### Talk to a group from the TV

1. [Play the group call on the TV](#play-a-group-call-on-the-tv). The TV [reduces speaker echo](#talk-from-the-tv). Use headphones for this preview. Everyone on the call will hear the room.
2. On the TV choose **Request TV mic**. On your computer choose **Allow TV mic once**. Your computer microphone goes quiet.
3. Compare the eight new digits on both screens. Only if they match, choose **Digits match · Start TV mic** on the TV. Wait for **TV mic live**.
4. Press **Back** on the TV or choose **Stop TV mic and disconnect** on the computer. Sound returns to the computer. Choose **Unmute microphone** there when you want to speak again.

If the TV loses its connection, the computer mic stays muted. If Home cannot restore the muted microphone safely, the group returns to text. Start a new call to try again.

### Share the TV camera with a group

This needs a camera connected to the TV’s Crux Garden computer. Join the group with video and [play the call on the TV](#play-a-group-call-on-the-tv). If you joined with audio alone or already turned the camera off, start a new call to use video.

1. On the TV, choose **Request TV camera**.
2. On the private computer, choose **Allow TV camera once**. The computer camera turns off for the rest of this call, even if you cancel.
3. Compare the eight new digits on both screens. If they differ, press **Back**. If they match, choose **Digits match · Preview on TV**. Only people near this TV can see the preview.
4. Check the framing and ask everyone in view before choosing **Share camera with group**. The microphone stays as you set it.
5. Choose **Turn my camera off** to keep listening and talking. **Back** disconnects the TV and returns playback to the computer. A microphone moved to the TV stays muted on the computer until you unmute it.

### Group calls on a connected TV

Use **Extend** in your computer’s display settings. Mirroring would show the private chat on the TV. Keep the personal Home window visible on your computer while connecting.

1. In [group chat](#chat-as-a-group), expand **Second screen** and choose **Open group TV window**. Move just that window to the TV. You can do this before an invitation or while answering one.
2. On the TV, use the arrows and OK to request audio or video. Guests can wait here for an invitation. The organizer can request a new call.
3. On the computer, check the group, the route and the requested devices. Choose **Start** or **Join** for that choice within a minute. If the window expires, open it again. Grant device access on the computer.
4. Other cameras appear on the TV. Sound plays once through your computer’s audio output. Select the TV as the audio output on the computer if needed.
5. On the TV, use **Mute** or **Turn camera off**. Only the private computer can unmute. After approval, **Back** or closing the TV window ends that call for everyone. Chat stays on the computer.

Each call needs a new window and approval. A separate browser linked for visit requests cannot show group video.

### Meet now

After a first visit, two saved contacts can skip copying codes if both personal Homes use the same private [family meeting server](../../tools/parity/README.md#family-meeting-server). You can always exchange codes manually instead.

1. On both computers, open **Visit → Saved contacts** and choose each other.
2. The first time, choose **Set up Meet now** and pick the private JSON file from the person running your family server. Confirm the address with them before choosing **Use this server**. Keep the file private and outside your Garden. If you already see **Meet now**, check the address there.
3. If you need **Family relay**, enable it separately for this visit. Both people choose **Meet now** within 45 seconds. Choose **Cancel meeting** to stop waiting.
4. Compare the eight digits before choosing **Numbers match**. Accept each call or file separately.

If you already pasted an invitation, you can keep it and join by code or choose **Clear invitation to show Meet now**. Clearing it does not contact the server. Saving the server file stores its access key on this Home for that person. A family relay pass is a separate file.

The server can see connection codes, network addresses and when the same pair meets. **Remove Meet now** clears this contact’s server setting on this computer. Forgetting the contact clears it too. Neither action disconnects an established visit or revokes copies of the file. If a computer uses a server configured at launch, ask the operator to change it.

If you don’t see **Meet now**, check that you selected a contact, the invitation field is empty and this Home has a meeting server configured. A meeting server introduces two Homes. You might still need a TURN relay for the connection. For a longer wait, use **Allow one request** below.

### Listen for several people in the browser

On the owner’s Home page choose **Visit → Saved contacts → Listen for several people**. This appears when at least two people have [Meet now](#meet-now) set up. Start with a blank invitation and leave the relay and address helper off.

1. Choose two to four people and check the listed meeting addresses. Choose **Listen for five minutes**. You can **Keep listening in Home** while browsing. Keep that tab open.
2. A caller selects your contact and chooses **Ask to visit**. The first verified request stops every wait. You can **Decline visit** or **Accept visit**. Nobody gets automatic access to the microphone, camera or files.
3. If you accept, compare the eight digits together before confirming. If you decline, clear the selection and start a new wait to hear from someone else. **Stop listening** ends a wait early.

This option uses each contact’s meeting service for the introduction. Each service can observe addresses and timing. The call itself needs a direct route. Use the [single-contact option](#ask-to-visit) to arrange a relay or a separate TV.

### Join an assisted visit from a phone

Direct visits still work without any setup file. If your family already operates a [meeting service](../../os/poc/visit/README.md#another-home), the person running it can make a [pair](../../os/poc/visit/README.md#pair-two-tvs) or [trio](../../os/poc/visit/README.md#prepare-three-tvs). Give each person a different participant file privately. Never share the server configuration.

1. On iPhone choose **Use a visit file…**. On Android choose **Assisted visit → Choose file**. Select your participant’s `family.json`.
2. Check the address with the person who set up the call before tapping **Continue**. Leave **Direct** selected unless everyone agrees to use the optional address lookup.
3. For two people, choose **Invite** on one device and **Wait for invitation** on the other. For three, choose **Start together** on all three. Verify the participants before sharing audio or video.

**Receive an invitation while browsing.** For two people, choose the same route as the caller. On iPhone use **Listen via → Listen for five minutes** and keep Crux Garden open. On Android choose **More → Wait while browsing** for five minutes. On supported Android 14+ devices, **Wait in other apps** lets you switch apps for two minutes with a visible notification. Allow notifications first. Stop waiting to end early. These are temporary waits. A suspended iPhone cannot ring.

**If the direct route fails.** Ask the person running your family relay for a private relay pass. Add the pass on each phone and explicitly choose **Family relay** on each device. This also works for a trio starting together. The relay forwards encrypted traffic and can see addresses and timing. No automatic fallback or answer. Check who is calling before joining. Keep participant files and relay passes private. Approval lasts for one visit.

### Ask to visit

If you’ve [set up Meet now](#meet-now) together, you can take turns instead of clicking at the same time.

1. Both people open **Visit → Saved contacts**, choose each other and check the server address. Choose **Family relay** separately if needed.
2. On the receiving Home, choose **Allow one request**. Choose **Keep listening in Home** to browse during the five-minute wait. Select **Visit · Listening** to return. An incoming request reopens the panel with **Decline visit** focused. **Alert me in the background** optionally shows a silent browser alert if you switch windows. It omits names and messages.
3. On the other Home, choose **Ask to visit**. The recipient has up to 30 seconds to **Accept visit** or **Decline visit**. The request ends when the wait expires. Close the panel to stop waiting.
4. Compare the eight digits on both screens and choose **Numbers match** to start chatting. Accepting a visit leaves the microphone and camera off. Each file or call needs another choice.

Both buttons contact the family server. Its operator can see network addresses and timing. Home only sends connection codes for this request after acceptance. There’s no always-on listener. If the request expires or either browser sleeps, start again.

**To call between two connected TVs**, both households extend their computer desktop to the TV and keep Home on a private screen. The recipient follows [Receive a visit request](#receive-a-visit-request-on-a-connected-tv). The caller selects one person on the private computer, chooses **Ask to visit on TV** and moves the new window to their TV. The TV shows **Ready to visit** without the person’s name.

Use the TV arrows and OK to choose **Ring now** within a minute. Until then, no request goes out. **Cancel request** on either screen stops the attempt. Back or closing the caller’s TV window while waiting for a reply also stops it. The other person may already have seen a request. They cannot connect to a cancelled visit.

Compare numbers privately. Once you both confirm, choose **Request audio** or **Request video** on your TV and approve it on your computer within a minute. The other person can request audio only. Each computer supplies its own microphone and camera. End the call from either TV to close both call windows and keep the private chat open.

### Receive a visit request on a connected TV

Use a TV as an extended display. Keep the personal Home window on your private screen.

1. After choosing **Allow one request**, open **Visit on a TV → Show request on TV**. Move the new window onto your TV. Closing this window while waiting leaves the private request open.
2. When **Incoming visit request** appears, use the arrows and OK to **Decline visit** or **Ask owner**. Only the computer shows who is asking. Accept and compare numbers there.
3. After both people confirm, the same TV window lets you request [one audio or video call](#show-a-call-on-a-connected-tv). The owner has one minute from confirmation to authorize it. Contacts, chat and files stay on the private screen.

This window uses the computer’s browser and devices. For a separate Crux Garden OS computer, [link its remote](#link-a-crux-garden-tv-on-your-network).

### Use the Home app for a visit request

On a personal computer with Home running, you can use the remote to ring someone or respond to a request. Start in your private Home browser with a saved person and a configured family meeting server.

1. To call, choose **Use another screen → Use Home app**. To receive, choose **Allow one request → Visit on a TV → Use Home app** before the other person rings.
2. Leave the browser open. You don’t need a TV link. If you already made one, choosing **Use Home app** replaces the unused link.
3. In the desktop app open **Apps → Connect**. Use the arrows to choose an action and press OK.
   - To call, choose **Ring now** within a minute. Back cancels while you wait for a reply.
   - To receive, choose **Decline visit** or **Ask owner**. Back hides the panel and leaves the decision with the owner.
4. Return to the private browser to accept, compare numbers and choose whether to share your microphone or camera. **Stop using Home app** revokes the remote while you wait.

Home shows the request without names or messages. The remote loses access when the visit decision is made.

### Request a call from the Home app

Once you and a saved person have verified your visit, you can use a remote or the arrow keys to choose a call on your personal computer. Sound and video stay in the browser.

1. In your private browser, choose **Call from Home → Allow one call request**.
2. In **Apps → Connect**, choose **Request audio** or **Request video**. Press **Back** to withdraw.
3. Check the choice in your browser and select **Start audio call** or **Start video call** within one minute. Only then will the other person receive an invitation.

When someone calls you, choose **Review in Home → Allow Home to review** in the browser. The app can then decline this invitation or ask you to answer. To keep both cameras off when someone requests video, choose **Request audio** if offered and **Approve audio answer** in your browser. **Back** closes the controls and leaves you free to answer in the browser.

### Control a call from the Home app

For a one-to-one call with a saved person on a personal computer, keep the call open in the browser. Sound and video stay there. Use a [connected TV window](#show-a-call-on-a-connected-tv) to see the picture on an extended display.

1. After the call connects, choose **Home app controls → Allow Home controls** in your browser. If you’re in Focus call, choose **Show visit** first.
2. In the desktop app, open **Apps → Connect**. Use the arrows and OK to **Mute**, **Switch to audio** if available, or **End call**. Switching to audio stops both cameras for this call. Only the private browser can unmute you.
3. **Back** and **Close controls** leave the call running. You can also choose **Disconnect Home controls** in your browser. If the remote loses contact, check the browser to see whether the call is still active.

If the request changes while you’re pressing a button, release it and choose again. This keeps a click intended for an earlier visit from affecting the next one. You can press **Back** as soon as the panel starts opening.

Give permission again for each call.

### Link a Crux Garden TV on your network

**Preview on the development branch.** Use a TV running Crux Garden OS as a remote for a saved person on your personal Home computer. For a [group call](#control-a-group-call-from-a-crux-garden-tv), use the separate group instructions. Keep both devices on the same private network. Sound and video start on the computer. You can [play the call on the TV](#play-a-call-on-the-tv) after a second approval. You can [use the TV microphone](#talk-from-the-tv) or [share a TV camera](#share-the-tv-camera). Each needs separate permission. To see the call on an extended display, use the [TV window](#show-a-call-on-a-connected-tv).

1. In your personal Home browser, choose a saved person and the action you want.
   - To ring someone, open **Use another screen**. To receive a request, choose **Allow one request → Visit on a TV**. Both require a [family meeting server](#ask-to-visit).
   - After verifying the visit privately, open **Call from Home** or **Review in Home**.
   - During a call, open **Home app controls**.
2. To [keep the TV linked after ringing](#keep-the-tv-linked-after-ringing), first check **Keep TV linked for this visit**. Select **Use a Crux Garden TV**. Choose the computer’s address on your home network. Keep the page visible. The countdown on the computer includes the time you spend entering the address.
3. On the TV open **Apps → Connect**. If **Start with** matches the start of the address on the computer, choose it and enter the rest. Otherwise type the whole address, including the colon and port. Check that the numbers match and choose **Connect**.
4. Enter the eight digits shown **on your own TV** into the computer and choose **Allow this TV once**. Cancel if your TV shows no digits. A wrong number or the end of the countdown stops setup. Seeing the digits does not reset the clock.
5. Use the TV remote. You can ring or decline, ask the owner to answer, request audio or video, or control a live call. By default the link ends after this step. The private owner still accepts visits, checks the other person’s numbers, approves each call and controls unmuting.

If time runs out or you enter the wrong digits, choose **Restart TV setup** next to the same address on the computer. If the TV still shows the old number after the colon, choose **Change port**. Enter the new number after the colon and choose **Connect**. Check the fresh eight digits before approving. If the part before the colon changed, choose **Clear** and enter the whole address. Back clears the address too.

Press **Back** to stop using the remote. A call already in progress continues on the computer. If setup fails, check both devices are on the same home network and start over with the new address. No router changes are needed for this local remote.

### Use a recent TV once

If you expect another call soon, you can skip entering the address and pairing digits **once within 30 minutes**. For a guest, use the ordinary **Connect** and **Allow this TV once** choices above.

1. During the [first link](#link-a-crux-garden-tv-on-your-network), enter the address on the TV and choose **Connect and remember for 30 minutes**. If a computer is already saved, first choose **Enter an address**, then **Connect and replace recent computer**.
2. On the computer, enter the eight digits from your TV and choose **Remember TV for one return**. This approves the current link too. Keep Home running on both devices.
3. Next time, start on the computer. Choose **Use a Crux Garden TV → Use recent TV** and keep that page visible. You have up to two minutes to approve. Near the end of the 30 minutes the timer shows only the time left.
4. Within two minutes, on the TV choose **Apps → Connect → Use recent computer**. On the computer, choose **Allow this TV once** only if you just requested the link. Approve playback and check fresh numbers for any microphone or camera you choose to use.

An attempt uses the shortcut even if setup fails. To connect a guest without replacing the shortcut, choose **Enter an address** and then **Connect**. If the network changes, either service restarts or time runs out, use the ordinary address and digits again. **Forget TV** on the computer or **Forget on this TV** clears that device’s shortcut. The other screen may still show its option, but it cannot reconnect with it.

### Keep the TV linked after ringing

1. Before linking, check **Keep TV linked for this visit** on your computer. Each household chooses independently. Keep the page visible.
2. Ring the saved person from your TV. If you’re receiving the request, choose **Ask owner** on the TV and accept privately on your computer.
3. Compare the visit numbers together on the computers. Confirm only if they match. Your contact’s name and the visit numbers stay on the computers.
4. Once connected, choose **Allow linked TV call request** on your computer within two minutes of acceptance. You can now request audio or video from the remote. You still approve the call on the computer.

Choose **Disconnect TV** or press **Back** on the TV to continue privately. If you skipped this option or it expired, use **Call from Home** to link again. A new visit always starts without TV access.

### Keep the TV linked for one call

1. Request audio or video with the TV remote. On the computer, check **Keep this TV linked for this call** before starting or answering. Leave it unchecked to disconnect the TV after your decision.
2. Keep the page visible. When the call connects, choose **Allow linked TV controls** on the computer within one minute of your first approval. You can skip typing the address and digits again. This lets the TV mute you, switch to audio or hang up.
3. To keep the call on the computer, choose **Disconnect TV** while waiting. You can also press **Back** on the TV. If the link expires, the call can continue. You can link again during the call.

TV playback, the microphone and the camera each need separate choices. A new call always needs a new link.

### Play a call on the TV

**Development preview for a call with one saved person.** Use a compatible Chromium browser on your personal Home computer. Anyone in the room will be able to hear the other person and see their video. Check with them first.

1. If you already [allowed linked TV controls](#keep-the-tv-linked-for-one-call), go to step 2. Otherwise, during a call on the computer, open **Home app controls** and [link the TV](#link-a-crux-garden-tv-on-your-network).
2. On the TV select **Play on this TV**. The TV waits for permission.
3. On the computer choose **Play call on TV**. Keep the browser tab visible. The other person’s sound moves to the TV and their video appears there during a video call. The computer’s microphone stays in use until you explicitly switch. The TV receives no view of your desktop or messages.
4. Press **Back** on the remote or choose **Stop TV playback** on the computer, even in **Focus call**. Sound returns to the computer and the TV disconnects. **End call** hangs up for both of you.

If you hide the tab, lose the TV connection or switch from video to audio during playback, check the call on your computer. To play it on the TV again, link and approve it again. If the browser reports that playback is unavailable, keep the call on the computer.

### Talk from the TV

**Development preview for one-to-one calls.** Start with [playback on the TV](#play-a-call-on-the-tv). You need a microphone connected to the computer running Crux Garden OS. Use headphones on that device to prevent echo. The camera stays on the personal computer unless you [switch it separately](#share-the-tv-camera).

Crux Garden OS uses the sound playing through the TV to reduce the echo other callers hear. This runs locally only while the TV microphone is live. If someone hears their voice coming back, lower the speaker volume or use headphones. The standalone computer app does not include this OS filter.

1. On the TV select **Request TV mic**. The microphone is still off.
2. On the personal computer choose **Allow TV mic once**. This mutes the computer’s microphone. To refuse, choose **Decline and disconnect TV**.
3. Compare the new eight digits on both screens. If they differ, press **Back** on the TV. If they match and everyone nearby agrees, select **Digits match · Start TV mic** within 45 seconds of the request. The TV shows **TV mic live** while the room can be heard.
4. Press **Back** on the TV or choose **Stop TV mic** on the computer. The TV disconnects. The call continues on the computer with its microphone muted. Select **Unmute** there when you’re ready to speak.

If the microphone disconnects, check it and link the TV again. Reconnecting never turns a microphone back on. Speakerphone echo cancellation and physical input compatibility still need testing.

### Share the TV camera

**Development preview for a video call with one saved person.** Connect a camera to the computer running Crux Garden OS. Start [playback on the TV](#play-a-call-on-the-tv) and leave the personal browser tab visible. Audio calls keep the camera off.

1. On the TV choose **Request TV camera**. This leaves the TV camera off.
2. On the personal computer choose **Allow TV camera once**. This pauses your computer camera. To refuse, choose **Decline and disconnect TV**.
3. Compare the new eight digits on the two screens. If they differ, press **Back**. If they match, select **Digits match · Preview on TV**. Check the picture. Only people in the room can see this preview. A live microphone can still pick up sound.
4. If everyone in view agrees, select **Share TV camera** within 45 seconds of the request. The other person can now see the room. The **TV camera live** message stays visible while you share.
5. Press **Back** or choose **Stop TV camera** on the computer. This disconnects the TV, including its microphone. Your call continues on the computer with its camera paused. Choose **Resume video** there to show yourself again.

If the picture freezes or the camera disconnects, check the call on the computer. Link again to try another camera. The TV never selects a replacement during a call. Physical cameras still need testing.

### Let a separate browser review one request

For a TV running a **different browser profile on this same computer**, you can keep the personal browser entirely off the TV. This option ends at the visit decision. Use the [connected TV window](#receive-a-visit-request-on-a-connected-tv) for calls.

**To ring someone**

1. Choose a saved person privately. Select **Use another screen → Create outgoing TV link**.
2. Paste the **One-time TV link** into a private window in a different browser profile on this computer. Keep both windows open. Do not send the link to anyone else.
3. On the TV, choose **Ring now** within a minute. Nothing goes to the family meeting server until that press. The TV shows **Waiting for a reply** without the person’s name.
4. **Cancel request** on either screen stops the pending request. If the TV loses contact, Home cancels after eight seconds. The other person may have already seen the request. Once they reply, continue privately on the computer.

**To receive a request**

1. Choose a saved person, then **Allow one request → Visit on a TV → Create TV link**.
2. Copy the **One-time TV link** into a fresh private window of the other browser on this computer. Keep the personal window open. The link works once. Do not share your personal Home address or send either link to another person.
3. The TV shows only that someone is asking. Use the arrows and OK to choose **Decline visit** or **Ask owner**. Only the private window can accept, compare numbers and authorize media.
4. **Revoke TV link** disconnects just the display. While still waiting you can issue a new link. **Cancel request** stops the whole wait. An expired link, a reload or the owner’s decision ends TV access.

### Check a connection

Open **Apps → Connect → Connection health** on a personal Home. In the local browser choose **Visit → Connection health**.

- **Check this device** sends test data between two connections in this browser. It uses no outside server, files, microphone or camera. It cannot check another household.
- **Direct only for this visit** skips even a remembered relay. Choose it on both Homes. On the same local network, leave the address helper blank and exchange codes privately. An internet connection is unnecessary if the devices can communicate locally and you can exchange the codes offline. Guest Wi-Fi may isolate devices.
- On different networks you can enter a trusted STUN server such as `stun:family.example.org:3478` in **Address helper**. Replace the example with a working address. That server learns your internet address when you start the visit. It suggests an address for the other person to try. It carries no call, chat or files. Leave it blank to skip this step. Both Homes still need to exchange codes and compare the digits.
- **Connected · Direct** confirms those two Homes have a direct path right now. **Via relay** tells you which path the visit is using. To compare, try a fresh direct-only visit. **Use normal settings** restores the usual options. Switching modes keeps any saved pass.

**Can my home host a relay?** If you already run one, give a trusted person on a different network a [short pass](../../tools/parity/README.md#family-relay-trial). Have them choose **Use a family pass → Use for this visit → Connection health → Test family relay**. The test sends a small message through your server and checks for a reply. A pass on their network shows they can use your relay from there. A pass on your Wi-Fi alone leaves outside access unknown. A failure could mean an expired pass, server trouble or a network restriction. Home never opens a router port or starts a relay during a check.

### Use a family pass

You can [check the connection](#check-a-connection) with a pass before you call.

If your family has set up a relay, you can use it for a visit between two personal Homes without typing a server address, username or password. A relay is a computer that forwards encrypted traffic if the two Homes cannot talk directly. Each person needs a different private pass from the [same family relay](../../tools/parity/README.md#family-relay-trial).

1. Open **Visit**. If you have already saved the person, choose them under **Saved contacts**.
2. Choose **Use a family pass**. Open your private pass file. Compare the displayed address with your family before continuing. Keep the file private and outside Files.
3. Choose **Use for this visit** or **Remember for** the selected person. When both Homes have set up [Meet now](#meet-now), choose that person and **Meet now** on each computer. Otherwise exchange the usual private invitation and reply. Compare the digits either way.
4. After confirmation, look for **Direct** or **Via relay**. You still decide whether to answer a call, turn on a camera or accept a file.

Enabling a pass contacts that server when you start connecting, even if the direct route works. The operator can observe network addresses and timing. Select **Connection details** to see the expiry or remove the saved setting. Forgetting a contact also removes their setting on your Home. For a lost file, ask the person running the relay to revoke your pass. Removing a local setting alone leaves the pass usable elsewhere.

Both Homes must be active for this to work. The relay does not ring an unattended TV.

### Family passes for groups

In each personal Home browser, use your own pass from the same family relay. Keep the pass out of invitations and chat. Home won’t use a saved contact’s pass for a group.

1. When choosing a route for [private group review](#review-a-group-together) or [group chat](#chat-as-a-group), open **Family relay** and check **Use only our family relay**. With a private review, Home already has the address for chat.
2. Choose **Use a family pass**, open the file and compare the address with your family. Check the expiry and choose **Use for this visit**. This step alone doesn’t connect.
3. Start the review or join the chat as usual. After a private review, select the file again for chat. A pass for a different relay won’t work. To change the route, start a new review.
4. To [share photos, videos or documents](#share-privately-during-group-chat), choose one person in the group. Two guests need to have each other saved with Meet now. The recipient can accept or decline each file. The names of the files stay out of group chat.

Group traffic stays on the chosen relay. The operator can see addresses and timing. If it stops working, Home stops the connection.

### Try two different networks

Use two computers running the personal Home preview. For example, put one on home Wi-Fi and the other on a phone hotspot with Wi-Fi disconnected on the phone. Use a test file and agree on a private way to exchange the codes. This is a manual trial. A saved person must allow a request in advance. A closed Home or standalone TV cannot receive it.

1. Choose **Direct only for this visit** on both Homes. Use the [connection check](#check-a-connection) first if needed. If both screens show **Connected · Direct**, check messages, a small file and a call. This can fail when routers block a direct path.
2. If you have a reachable TURN server that your family runs or trusts, open **Family relay** on each computer before creating or joining a fresh invitation. Enable it for this visit. Each person enters their own server address, user and password locally. Never send a Home address bar, relay password or screenshot of a code to a public channel.
3. A plain `turn:` address without a transport tries UDP and TCP on the same server. An explicit `?transport=udp` or `?transport=tcp` limits that choice. Home uses a `turns:` address as entered. If the server supplies no route, the code may still work directly. **Start over** closes this attempt and clears the relay fields.
4. Allow up to 30 seconds after **Connect**. Compare the digits again. Check **Direct** or **Via relay** on both screens. Send a message each way, decline one file, accept another and try both audio and video. End the call and leave the visit.
5. Save one another during a confirmed visit. Leave, restart both Homes and put one computer on a different network. Select each other in **Saved contacts**. Exchange new codes or choose **Meet now** on both computers, then compare again. Check that both screens show **Saved contact verified** with the right local name. Confirm that a new message arrives and that neither microphone nor camera starts on its own.

Home has no default relay or public directory. If neither path works, you need another reachable network or a working family relay. The shared TV session does not open the private owner browser.

## Smart Home

Open **Apps → Smart Home** in the Qt app, or **Smart Home** in the local browser. Use a Home Assistant server you trust.

1. Enter its local address with scheme and port, such as `https://192.168.1.10:8123`. Use a numeric private address or localhost. Prefer HTTPS with a trusted certificate. HTTP carries the token in clear text.
2. Enter a Home Assistant access token in the password field and select **Check lights and thermostats**. Keep tokens out of chat. Each client holds its own connection in the Home service until **Disconnect** or Home shuts down. Closing a browser tab alone leaves the browser connection available to the same Home profile.
3. Use each light's switch or select up to 16 lamps and run **Evening**. Compatible lamps use 35% brightness and warm white. Home checks the resulting states. **Retry failed lights** targets just those that failed the scene. Home skips renamed and unavailable lights. Choose **Refresh** and check the names before trying again.
4. For a thermostat, compare the measured temperature with its target. In Qt use **−** or **+**, then **Set**. If the reading is between steps, choose the lower or higher setting before pressing **Set**. On the web enter a target, then select **Set**. Only single-target heating or cooling is supported. The thermostat must report usable limits. Home checks the temperature unit and re-reads the result. A verified target means the thermostat accepted the setting. The room can take time to reach it.

**On a phone.** [Pair a personal phone](#pair-a-personal-phone), then share selected devices from the local browser. Open **Home options → Smart Home** on iOS or Android. Switch a lamp, select lights for **Evening**, or adjust a thermostat and press **Set**. Check the result before retrying. Use **Refresh** for a new reading from Home Assistant. After a partial Evening scene, Retry is available when all failed lamps are still shared and reachable. If sharing expires during a change, check the devices before repeating it.

On iPhone, use **+** or **−** for one step. For a larger change, choose **Enter target**, type a temperature in the displayed unit and check the number on **Set**. A target outside the device’s range or between steps cannot be sent. **Cancel** returns to your earlier adjustment. **Refresh Smart Home** discards unsent changes.

**Ask for a light.** In **Message Gyro** on desktop or TV, or **Smart Home → Ask Gyro** on a paired phone or in the local browser, try “Gyro, turn on the Study light”. Use the name of one connected light. Review its name and the proposed action, then confirm or cancel. If two names match, use the manual switch. Typing works with AI off. The offline Linux recognizer knows a short list of common rooms, so type unusual names.

**Ask Gyro on a phone.** In Smart Home, select **Ask Gyro** and enter “Gyro, set the temperature to 70 degrees”. If several thermostats are shared, name one, for example “Set the Hall thermostat to 70°F”. Tap **Review**. Check the room, target and scale, then confirm or cancel. You can still use the manual controls without microphone access.

**Through Gyro.** In the Qt conversation, type or use system dictation in **Message Gyro**, then send “Gyro, set the temperature to 70 degrees”. A named request such as “Set the Hall thermostat to 21°C” also works. Review the device and unit and press **Set** for the intended thermostat. An unspecified unit uses the displayed device scale. A mismatched explicit scale or invalid target blocks the change. Back cancels. Home interprets the request locally even with AI off. There is no always-listening wake word. For push-to-talk controls on supported systems, see [Gyro timers and voice](#gyro-timers-and-voice).

**In the local browser**, connect Smart Home and expand **Ask Gyro about Smart Home**. Type a request, or select **Speak** and allow the microphone. Speak needs a browser with [on-device speech recognition](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition/processLocally) and English (US) already available. Home never switches to online recognition. Stop listening, close the panel or hide the page to cancel. Listening ends after 15 seconds at most while the page is active. Check the transcript, choose **Review** and confirm the displayed light action or thermostat target and unit. Cancel to leave it unchanged. Refresh and review again if another browser tab changed the devices. The ordinary switches and thermostat controls work without speech.

## Gyro timers and voice

From **Atlas → Home → Gyro → Meta** in the Home browser or a paired phone, choose **Ask about a timer** or **Ask about Smart Home**. The request opens in Calendar or Smart Home. Type or choose **Speak**, review the action and confirm. Opening a link leaves the microphone off. Each panel still needs its own access. Personal Gyro conversations stay on the host.

In **Message Gyro**, send “Gyro, set a one-hour timer” and confirm **Start timer · 1 hour**. In the local browser, open **Calendar → Ask Gyro to set a timer**, enter the request, choose **Review** and confirm. Use a single whole number of seconds, minutes or hours, from one second to 24 hours. This works with AI off.

Home saves the deadline when you confirm. Retrying the same confirmation after a delay keeps the original timer. To set a different duration, start a new timer. Check the countdown or stop it in [Calendar](#calendar). By default, keep Home running and the computer awake for alerts. Reopening it restores the countdown or shows the missed reminder.

If you enable **Notify after quit**, Home schedules up to 32 upcoming timer and reminder times, including repeats and alerts that come due while it closes. A weekday reminder can cover Friday and Monday even if you leave Home closed all weekend. Reminders already marked due wait for you to dismiss or snooze them. Reopen Home to change the schedule or refresh the 32 alerts before your next quit. You may hear one alert a few seconds later for several nearby deadlines. Earlier missed items stay in Calendar.

**On a Mac** open **Calendar → Agenda → Notify after quit** and allow macOS notifications. This applies to your next normal quit only. Select the control again to turn it off. Home sends macOS the next 32 distinct timer and reminder times, rounded up to the next second. Alerts hide names and stay silent when Home is muted. On reopening, Home waits until Calendar reads your schedule before cancelling pending macOS alerts. If startup fails, the alerts remain scheduled through Retry. A silent launch cancels them once your profile opens. Power loss, a crash, very short countdowns, sleep, Focus and system notification settings can prevent or delay delivery. Test with an unimportant reminder first.

**On Fedora 44** the installed Home RPM offers the same **Notify after quit** choice. Stay signed in and keep the computer awake. Home schedules up to 32 generic alerts in your desktop session. It needs the user timer service and desktop notifications. The next successful Calendar read cancels the pending alerts. Missed alerts stay in Calendar. Keep Home open on the TV.

**On Windows** the test build offers **Calendar → Agenda → Notify after quit**. This leaves a small process in the Windows notification area for up to 32 pending timer and reminder times. Files, the Home API and the web app still close. Stay signed in and keep the PC awake. Windows can suppress notifications. Open the tray icon and choose **Stop Crux Garden reminders** to end the session early, including before upgrading or uninstalling. Reopening Home and loading Calendar also stops the tray reminders. Nothing starts at login. Delivery on a real Windows desktop still needs testing.

- With sound on, desktop and TV can chime for a timer or reminder while Home is minimized or behind a game. You keep focus and no title appears over the game. Tasks and events stay visual. A timer and reminder due at the same instant share one chime, even when desktop and browser each see only one. Both stay in Calendar. Muted or overdue alerts do not replay.
- Home must see the pending item before it comes due and confirm its delivery within 15 seconds. When a phone or browser saves a change, Home immediately requests the latest schedule. It also checks every 15 seconds. Home keeps checking other known deadlines while a Calendar change is saving. If a deadline check gets no reply, Home makes one more read after five seconds. For very short timers, use the device running Home.
- In the local browser, choose **Calendar → Alert sound** for timers and reminders, including while another tab is active. One tab at a time can play alerts for this Home in the same browser profile. Turn sound off there before enabling it in another tab. Reloading or closing the tab turns it off. The desktop has its own sound setting. When both are enabled, the first to confirm a due timer or reminder plays the sound. The other view still shows it. For time-critical alerts keep Home running on the device, since a browser can suspend background tabs or audio.
- On a [paired phone](#pair-a-personal-phone) with Calendar access, open Calendar. Choose **New timer** on iOS or **Timer** on Android, set the duration and press **Start timer**. Stop it early or dismiss it when due. Phone alerts are visual. Keep Home running and the phone connected. To see a count while browsing Files and Atlas, turn on **Show due count in Files** in Calendar. This lasts for one visit. No phone alarm runs while the app is closed.

**Ask Gyro on a phone.** Open **Calendar → Ask Gyro** and enter “Gyro, set a one-hour timer”. Choose **Review**, check the duration and confirm to start. Cancelling the preview leaves the schedule unchanged. A new review requires its own confirmation, even for an identical request. Text already sent to Home for review cannot be recalled. Calendar and Smart Home [require separate grants](#pair-a-personal-phone).

In either phone view, type or choose **Speak** if the phone has on-device English recognition. Allow access when prompted, then tap **Speak** again to start. Check or edit the words. Only **Review** sends text to the paired Home. Home parses the request locally without using an AI provider. The app sends no microphone recording to Home. If local recognition is unavailable, type instead.

For voice in the Qt conversation, open the microphone control or press **Ctrl+Shift+M**. Choose **Speak** and grant access when prompted. Ask for a timer, a light or a thermostat change in English. Check the transcript before confirming. Stop listening or leave the conversation to cancel.

- macOS uses on-device US English recognition when available. The OS image uses a small offline PocketSphinx vocabulary. Standalone Linux needs the matching executable and English model installed.
- If local recognition is unavailable, including on Windows, type the request. The [local browser](#smart-home) has its own speech support.

On Mac and Fedora, a reminder due just as you quit may arrive a couple of seconds later. Alerts in that same second share a notification. Reopening Home immediately can cancel that notification. Check Calendar for missed items.

## Calendar

If you lose the connection while saving from Month, reconnect and check for the entry. **Retry save** sends the same request, so you can confirm a save without creating a second copy. On a paired phone the confirmed entry opens on the day Home scheduled it.

If you schedule a daily task for Sunday and choose **Weekdays**, Month takes you to Monday, even when that starts a new month. When the clocks go back, the paired phone apps let you choose **First** or **Second** for a time that occurs twice. The UTC offset helps tell them apart.

Choose **Snooze 10 min** on a due item. Home counts from the moment it processes your request, even if your phone’s clock is off. Calendar shows the new time and the original scheduled time. In **Month**, the selection follows the new date if it changes. Renaming keeps the snooze. Changing the time replaces it. Check the series warning before editing future occurrences or cancelling a repeat. History shows when you acted and which occurrence it affected.

Use **Apps → Calendar → New** or **Calendar → New reminder, task or event** in the local browser. Enter a title and local date and time. Select a reminder, task or event. Choose once, daily or weekly, optionally restricted to weekdays or weekends. Select what to do after downtime before saving.

- In **Agenda** (**Upcoming** on Android), choose **Show due** to see just the reminders, timers, tasks and events due now. Home supplies the count. A snoozed item returns when its new time arrives. **Show all** restores the full list, even after you clear the last due item.
- Choose **Month** and select a day to see its scheduled items. **Today** returns to the current date. Dates reflect the device’s local time, including snoozes. Only the next occurrence of each repeat appears. On TV, use the arrows to move by day or week. **New** starts with the selected date. If the suggested time would fall tomorrow, Today offers 11:59 p.m. Choose a later date if that minute has passed. An unchanged time on an existing item preserves its exact delivery, including a snooze. When clocks go back, accepting the suggested time keeps the intended occurrence of the repeated hour.
- To change an active reminder, task or event, choose **Edit**. You can rename it, change its next time, repeat schedule, day condition or missed occurrence setting. If another client has already changed it, refresh and review the new version.
- Open **Activity** on desktop, TV, the local browser or iOS. On Android open **History**. Choose **Show skipped** to see recent missed dates that Home skipped. **View in Month** shows the current delivery date for due and snoozed items. For completed, dismissed or skipped items it opens the next occurrence when one exists. This leaves the schedule unchanged.
- **Show latest** brings forward one missed occurrence. **Skip** skips an occurrence more than one minute late. **Snooze** defers it by ten minutes while preserving the original cadence.
- Home checks for due items while the UI is running. The count appears on Home or the browser Calendar control. Use **Complete** for tasks, **Dismiss** for a due reminder or event, or cancel a series. **Activity** shows the latest state of each retained occurrence.
- If a save loses its reply, refresh Calendar before entering another item. Home recognizes a retry of the same draft while it still has the item or its activity record. Starting a new draft deliberately creates another item, even with the same title and time.
- On a paired phone, stay in Calendar and select **Refresh** after an unconfirmed save. If you already see your new item, choose **Clear retry**. If it’s missing, **Retry save** sends the original draft again. Leaving Calendar, switching apps, losing access or submitting another change clears this option. Edits require a fresh review.
- If Gyro gets no reply after you start a timer, stay in Calendar. Desktop and TV check again automatically after a timeout. On the web choose **Refresh Calendar**, or on a paired phone choose **Refresh**. Check the timers before starting another one. If it’s there, choose **Clear retry**. Otherwise **Retry timer** repeats the same request. If Home received it, the original deadline stands while Home retains the receipt. If Home missed it, the countdown starts now. Leaving Calendar clears this option.
- The local profile stores up to 256 active schedules and 200 recent occurrences. Schedules survive restart. Delivery is in the app. No background push, arbitrary scripts or unattended device changes are enabled.
- The Qt and local browser clients share this profile. [Pair a personal phone](#pair-a-personal-phone) and grant Calendar separately to use the same schedules. Times are displayed locally on the phone. Repeating schedules and day conditions follow the Home computer’s clock.

## One Home installation

The upper left shows where you are. **Library › Observatory** becomes **Observatory › First light** when you open that note. Select the left name to go up one level. Select the frosted name or press **Alt+Down** to jump to Home, Library, Apps or a folder higher in the path. Back and Forward retrace visits independently of the current path. If your mouse has Back and Forward buttons, use them to follow the same history as the keyboard. Back closes an open Files filter first. During the idle animation the first press only wakes Home. Modified clicks and presses while dragging keep their usual behavior.

You start at Home. Atlas is how you navigate. Select the **globe** beside the path or press **B** to see your current location in the graph. Select a pearl or a connection, then **Open**. **Close** returns without changing destinations.

Inside Atlas, use **‹** and **›** to retrace a branch or search. Back and Forward remember the focused result, its position in the sidebar and your graph view while Atlas stays open. If the result has moved to a different page, Atlas looks for its ID in the current results. If the result is gone, Atlas tries the next and then the previous neighbor recorded on that page. Closing Atlas ends this trail. The [desktop navigation plan](../../ROADMAP.md#atlas-navigation-mvp) tracks returns across Files and other screens.

### Private Atlas

Open the current location menu at the top left and choose **Browse privately**. Start from Home, search, follow connections and compare two panes. **Inspect** shows Meta. **Show on graph** locates the item without leaving the private view.

Choose **End private** in either pane to close both. Your previous Home screen and its Back and Forward entries remain in place. Private visits, typed searches and previews stay out of those entries. Use ordinary Atlas to save, edit, copy an address, open a destination or show it in Files.

This is a read-only view of the same library under the same profile. Anyone looking at the screen can see it. Ending the view leaves saved content and existing device permissions alone. It does not sign you out, erase the system clipboard or remove OS-level traces.

### Meta in Atlas

Choose **Meta** beside **Graph** to see details and a preview. Select a sidebar row or use the arrow keys. **Browse** steps into a Garden within Atlas. **Open** visits the selected destination. Choose **Read version** to compare a saved version. Choose **Graph** to resume the same view, including your **2D** or **3D** choice. Choosing a different Garden with **Browse** changes the branch.

In the browser and on paired phones, **Meta** shows up to three levels of folders. Choose a folder to open its graph. **Back** returns to the previous item. For a file, **Modified** refers to the original file. **Created** and **Updated** describe the item in Home. Dates use your device’s time zone. Expand **Contents** in a browser for up to five titles. These details do not download the original.

In the local browser, select an imported file in **Files** or **Atlas → Meta** to preview it. Text and code show up to 4,096 UTF-16 units. HTML appears as plain text. PNG and JPEG previews require a file up to 128 KiB, no side over 4,096 pixels and at most 4,194,304 pixels. See [file reading options](#read-files-and-save-copies) for browser playback, document text and phone permissions. Use the desktop app for larger images.

To inspect access, select the built-in **Settings** item in Meta and choose **Paired devices**. Each entry shows the name and library permissions granted to a personal device. The list describes access even if the phone is asleep or offline. **Hide devices** closes it. On your personal computer choose **Manage in browser** to pair or revoke. Opening the panel grants no permissions.

Choose **Show in folder** on a current file or note to see it on its Files shelf. From a highlighted attachment in Meta, press Right twice and Select to do this with directional controls. **Back** from that folder returns to the attachment. If Files was open under Atlas, closing Atlas returns to that original shelf. **Up** follows the parent and **Home** returns to the root.

A collection or folder shows its item count and the first five entries. Apps have their own artwork or symbol and a short description. Notes, saved versions and readable text files show plain text. Location, tags, dates and size appear when available. Only the selected identity requests content from the local service. Map and search results carry no file bodies.

**Excerpt** marks a shortened preview. For larger text and code files such as Markdown, TypeScript and Python, Meta shows up to 4,096 UTF-16 units from the first 16 KiB. Markup stays literal. Binary data, unsupported encodings and older copies without a verified prefix keep their file details. For an older copy, try **Check copies** on a linked source or export a verified copy. Neither action requires reimporting the original. The limits for Open and content search stay the same.

Meta shows a thumbnail and the source pixel dimensions for supported small PNG and JPEG files. The [owner](garden-view/atlas-image.cjs) checks the file structure before sending an image to Qt. A thumbnail requires an original within 128 KiB, 4,096 pixels per side and 4,194,304 pixels total. For larger PNG and JPEG files, **Pixels** shows the dimensions declared in a verified header within the first 16 KiB. Long JPEG metadata can put the frame outside that range. Other file details remain available. The original stays unchanged. A single step starts on the next tick. Scrolling rapidly lets the last selection settle before another image is requested.

### Tools on a paired phone

#### Talk to Gyro

On a personal Home, connect a model in Gyro. In the Home browser, go to **Devices → Share Gyro** for the intended phone. Read the warning before allowing access. Someone using that phone can read and continue **all personal Gyro conversations** and use your connected model, including paid cloud requests. The phone never needs your provider key. Only share with someone you trust. **Turn off Gyro** ends the grant.

In the Home browser or on the approved phone, open **Atlas → Home → Gyro → Talk to Gyro**. **History** lists saved conversations even when the model has disconnected, as long as AI access is enabled. Choose a conversation or **New chat**. **Send** asks the active model. For a cloud model, review sharing the message and recent history before each send. If Home switched models, reopen Gyro. If a response was interrupted, check History before sending again.

With the message box empty, choose **Save reply as note** to review the latest answer. **Confirm change** creates a note called **Gyro reply** in Library. Anyone who can read that Library can read the note. The question and chat title stay in Gyro. Choose **Open in Atlas** after saving to go straight to that note, even if an earlier reply has the same name. You can rename it in Library. Replies must fit the 12,000 character note limit. This uses the same permissions as other changes in **Files & navigation**.

Choose **Files & navigation** for direct instructions. Try “Open Library”, “Create a note called Picnic: Bring apples.” or “Show Picnic in Atlas”. Review and confirm changes on the same device within a minute. Library changes need the owner's file permissions and a phone paired with **Organize**. File commands are interpreted on Home. Replies from a model cannot authorize a change. If the connection drops during confirmation, check Library before trying again.

#### Search Wikipedia

With an indexed Wikipedia edition running in Kiwix Serve on Home, use **Offline Wikipedia** under Gyro or Books. Choose **Share Wikipedia** in Devices to enable this separately for a phone. Enter a search, choose an edition if needed, and select an article for a text view. Use **Next page** and **Previous page** to read a long article. **Back to results** keeps the search. If a page fails to load, try again from the same page. If Home replaces the edition, the old article and results disappear. Check the search text and choose **Search** again. A sharing refusal clears the search too. Home checks sharing on every page.

#### Import and find favorites

For an editing phone, choose **Devices → Enable imports → Allow imports** on Home. Choose a writable Library folder on the phone, select **Import files** and pick files with known sizes. Imports copy to Home. Keep the app open until the transfer finishes. One batch accepts up to 500 files and 4 GiB. Use smaller batches for long filenames. If a file changes size, select the files again. Review the destination before retrying an interrupted import.

Choose **Favorite** on an editable Library item to mark it across clients. Open **Favorites** to browse the same items in Library or Atlas. **Unfavorite** removes the mark and keeps the item.

#### Visit and build together

Two compatible phones can paste a direct or local invitation, connect and agree to work together in Builder. Blocking Builder leaves the call and messages open. On a phone, choose **Keep messages** or **Keep draft**, review the copy, name it, then choose **Save on this device**. Open **Saved visits** on that device to read or delete it. Copies stay on this device. Anyone using the app there can see them. Each device can keep 50 copies. The review shows up to 200 recent messages within the 48,000-byte limit. Your sent messages appear in saved copies only after delivery is confirmed. If the other device cannot send receipts, you can still keep received messages. Use a separate copy for a draft.

In the personal Home browser, review a Library copy before saving it. If the other person leaves while you are naming the copy or waiting for a save, the chosen version stays in this visit. For **Save unconfirmed**, check your Library before retrying. **Keep the last Builder draft** lets you review later changes separately. Closing the visit discards any unsaved review.

To continue in another visit, choose **Build together → Saved drafts**. Select a copy, check the draft and the recipient, then choose **Send invitation**. The other person sees the project type first. The draft is shared when they join. Your saved copy stays unchanged. To keep the next revision, save a new copy.

If the other person leaves or the connection drops while you’re reviewing a draft, your chosen version and private copy name stay on screen. Save or cancel that review first. Then open **Last shared draft** to check any later edits before closing. Copy any **Unsent draft** you want to keep. **Delivery unknown** means the other person might have received the message. Neither kind of message goes into a saved conversation. Closing the visit clears unsaved work.

Keep Home open on the phone to receive a saved direct call. Android also offers a short notification-backed wait. Do not rely on ringing with the app closed or the phone locked.

#### Use Builder

From **Apps**, open **Migrate** and choose **Browse Library** to find files already imported by Home. In **Builder**, choose **Browse Apps** to run a saved app added to Apps. Installed games run on the Home computer.

To make an app on an iPhone or Android phone, pair it with a personal Home with editing enabled. In the Home browser, go to **Devices**, find the phone and choose **Share Builder → Allow Builder**. This lets anyone using that phone create and edit personal app projects and manage their Apps shortcuts. Each phone needs its own permission. **Turn off Builder** withdraws it while leaving file access intact.

Open **Library** in Atlas on the phone, choose **New app**, name it and change the starter pages. Use **Add line** for a page, counter, task or page link. **Preview** tries the draft without saving. **Save to Library** opens the saved app. Use **Edit app** to change it or **Add to Apps** to create a shortcut. **Remove from Apps** leaves your original in Library. Opening a link only shows details until you choose **Run app**. The desktop editor also supports other kinds of projects.

### Browse media in Library

In the Home browser or a paired phone, go to **Atlas → Apps**, select **Photos**, **Music**, **Films** or **Books** and choose **Meta → Browse in Library**. This finds original files across folders using their filename extensions. In the browser, use the search field above the results. On a phone choose **Find** or **Search**. Enter a name or tag to narrow just that category. For example, searching for “Lake” in Music leaves out the movie Lake.mp4.

Select a result for its usual preview options. **Back** returns to your filtered results. **Clear filter** shows the whole Library. A matching extension does not guarantee playback support. Phones need separate approval to preview small PNG or JPEG images and plain text. For playback, PDF reading, full photos and supported Office text on a phone, first [share originals](#pair-a-personal-phone) and then choose **Open original**.

### Find in Atlas

In the Home browser, open **Atlas → Find in Atlas**. On a paired phone, choose **Home options → Find in Atlas** or **Go to → Find in Atlas**. Type a name and choose **Find**. Use **Next** and **Previous** for longer lists. An icon shows the type and the names beside the result show where it lives. For example, **Calendar · Apps** is the installed tool. **Calendar · Library** might be your own note.

Choose a result to see it in Atlas. Opening the tool takes a separate step. If someone moved an item after your search, go back and search again. **Search Files** and searches within Photos, Music, Films and Books keep their own scope.

### Browse by tag

In the Home browser or on a paired phone, open **Meta** for a tagged note, folder or file. Select a tag such as **#mist**. The graph puts the tag in the middle and shows up to six matching items at once. Page through the matches, or choose one to explore its connections. **Back** returns to where you came from. Selecting a tag in Files keeps the list view.

### Show in folder

In Atlas, select a current file or note and choose **Show in folder**. In the Home browser and on paired phones, Home opens the containing folder on the right page and highlights the item. Select **Back** to return to the same Atlas view. If you started from filtered results, go back once more to see those results.

**Open in Files** opens the item itself. **Up** takes you to its parent. For a saved version, choose **View current** first. If someone moved or removed the item, search again before opening its folder.

### Local Atlas addresses

In the local browser, choose **Address → Copy address**. If the browser blocks copying, select the displayed address and copy it manually. On a paired phone, use **Go to → Copy address**.

To open a copied address, choose **Address** in the browser or **Go to → Open address** in Graph or Meta on a paired phone. Paste the path and choose **Open**. Check the destination before choosing **Run app** or taking another action. Back and Forward remember the version or shortcut. If the address is unavailable, find the item again in Atlas and copy its current address.

To include the same destination in a note, choose **Add link** and paste the address. This local path identifies the current item, including a selected version or Apps shortcut. It gives the recipient no additional access.

In Easy Mode the location shows names. For example, select **Trip** in **Trip › Birch.jpg** to open the folder, then **Library** to go up again. **Back** retraces the places you visited, even when you arrived directly from a link.

Open **Calendar** from the Apps graph. The breadcrumb reads **Apps › Calendar**. Use **Back** to uncover the same view with the same zoom. Select **Apps** to move up to the Apps graph, or the **globe** to see Calendar in 3D. **Alt+Up** (Option+Up on Mac) follows the parent even if you arrived from a different place. Try the same thing with a saved Builder project. Its parent is the Library folder where it lives. Save unfinished work before leaving the editor.

In Nerd Mode the location shows the URL instead. Select or scroll the field to read a long link. From Home or the Atlas pane, **⌘L** on Mac or **Ctrl+L** elsewhere focuses search. In Nerd Mode it fills an empty search field with the current location. Paste a local link and press **Enter** or choose **Go**. Atlas selects the item. Opening it is a separate action. **Copy link** in Meta copies the selected item's address. That local address helps you find it again. Use **Invite to build** to bring someone into a Builder project.

- Home uses `/garden/<homeId>`.
- Every other address uses `/garden/<gardenId>/crux/<cruxId>`. Renaming an item keeps its address. A move changes its containing folder and invalidates the old location.
- Append only the relevant context in the order `?gate=<originId>&graft=<relatedId>&growth=<versionId>`. A version retains its original item in the path. All IDs identify Cruxes, including those in the query.

The [address rules](../../docs/adr/0115-atlas-locations.md) apply inside this Home. A link grants no access. Invalid links, removed items and unavailable relationships produce **Link unavailable**. Pasted addresses stay out of search history. Private browsing hides the address field and disables copying.

### Atlas views

Start at Home. Open Library and try **Graph → 3D**. The nearby shapes are the same items you see in Contents. Zoom closer with the zoom control or pinch around a point. Select **Browse** to gather them into a grid, then **List** for rows. Choose **Grid** to go back. In Home and folders, **Orbit** sits beside Graph, Meta and Browse. Drag, scroll or use the arrow keys to turn through up to five items at a time. Names use the space between nearby icons and the edge of the pane. Turn a long name to the front to give it the full row. Click the front item or press Enter to go inside. A folder continues in Orbit. An individual item opens in **Meta**. Back brings the same item to the front if it is still available. Classic keeps a static grid or list instead.

Switching views keeps your place and Back history. The 3D graph gives nearby Cruxes distinct shapes and leaves more distant items as small points. A shape is a visual cue. Select an item to see its name and use Open to enter it. Reduced motion skips the layout animation.

### Builder

When saving shared text, a quiz or a website from a personal Connect visit, **Check the copy** shows the snapshot you are saving. Later edits by the other person do not change that snapshot. The desktop editor labels a shared copy **From Connect** when you reopen it.

1. In **Apps → Builder**, choose **Write**, **Website**, **Quiz**, **Pixel art**, **Music** or **App**. You can also choose **Open answer in Builder** on a Gyro reply to start a draft.
2. Make something and try **Preview** or **Play**. Choose **Save to Library** when ready. A saved project has a normal Library address. **Show in Atlas** takes you to it. Open it again in Builder and use **Save changes** to keep that address.
3. Text and website projects can also be exported on desktop. Website preview uses built-in formatting. Export creates a local HTML file. Publishing is a separate step outside this tool.

#### Make an app and add it to Apps

1. Choose **Apps → Builder → App**. Name the starter scoreboard, then choose **Run** to try it. Use **Edit** to change the layout. Wide screens show the result alongside the source.
2. **Save to Library** gives the project a permanent address. **Add to Apps** puts a shortcut on the Apps shelf. If you started in the shelf, choose **Show in Apps** to jump to the new icon. When there are more than three, use **All apps** to browse the full set in Atlas.
3. Open the shortcut. **Back** returns to where you launched it. **Edit in Builder** changes the original, so the shortcut always opens the latest saved design. **Remove from Apps** leaves your Library project and its history alone.

Each line defines one part of the app. Start a page with `# Name`. Use `= Label` for a counter, `[ ] Label` for a task and `> Name` to go to another page. Other lines appear as plain text. For example, try a packing list with two pages.

```text
# Day trip
[ ] Fill water bottles
[ ] Pack lunch
> Camera bag

# Camera bag
[ ] Charge battery
[ ] Insert memory card
> Day trip
```

Counters and check marks last for the current run. Relaunching or editing the design resets them. This first app type uses built-in controls only. It cannot run scripts, access other projects or connect to the network. In a personal Connect session, two people can edit the design together. Each person can try it independently. Only the design travels between Homes. Each guest copy stays in Library and cannot be pinned to Apps.

In the browser, open **Atlas → Apps** and choose a shortcut. On a paired phone, open **Graph** or **Meta**, choose **Go to → Apps**, then choose the app in **Go to**. **Run app** plays the saved design. **Via Apps** tells you where you entered. Use **Up** on a phone to return to the containing Library folder, or use **Back** to retrace your steps. Desktop Home owns shortcut changes.

#### Build together from Atlas

Use two personal desktop Homes running this version. Keep Home open while you work in the browser.

1. From Home in Atlas, choose **New Crux** to create in Library. You can also start in a writable Library folder. Choose a project type, name it, make a first edit and save. Atlas selects the saved Crux.
2. With the project selected, choose **Invite to build**. Personal Connect opens in your browser. Keep the browser address private. Use Connect’s visit invitation or a saved contact to reach the other person. Check that your numbers match.
3. Choose **Review Crux from Atlas** within 15 minutes. Check the recipient and the contents. Choose **Send invitation**. Your guest chooses **Join Builder** or **Join music**. They can decline. If the selection expires, return to Atlas to invite again.
4. Type at the same time in Write, Website, App or Quiz, or draw together in Pixel art. If you paint the same square simultaneously, the inviter’s color wins. In Music each person plays their own part. Both people can keep what they receive. Keep private information out of the draft.
5. Wait for edits to finish sending. Before leaving, the inviter can choose **Review changes → Save changes**. Check the snapshot. This updates the contents of the original Crux under its existing name. Edits made after review stay in the live draft. For music you keep only your own part.
6. Either person can instead save a separate copy to their own Library. Use this if the original changed elsewhere or the visit’s save permission expired. If a save is unconfirmed, check Library first. The review keeps the copy and its private name while the live draft changes. Retry only if you still need to save it. To work together again, start a new invitation.

Only the chosen project is shared. The guest cannot browse your folders or write to the original. **Visit safety** lets either person stop Builder and continue talking. Save important changes before closing the tab. A live draft is temporary and a dropped connection may leave the two people with different last edits.

You can also start a blank project from **Build together** during a two-person Connect visit. To bring in a desktop music project directly from Builder, start sharing in Builder, open personal Connect, choose **Build together → Music → Use desktop project** and approve the invitation.

### Two Atlas panes

Use **+** beside Graph and Meta to open the selected Crux in a second pane. Each pane has its own selection, search, camera, preview and Back and Forward history. Both use the same Home and see the same edits. Try following a link on one side while keeping the original photo in Meta on the other.

- Choose a numbered title to work in that pane. **Tabs** and **Split** switch layouts. Below 1180 × 630 logical pixels Atlas switches to tabs automatically and keeps both places.
- **Open** takes you into the selected item. **Back** from there restores the pair. **×** closes the second pane. **Close** leaves Atlas.
- The shortcuts are Ctrl+T to add the second pane, Ctrl+Tab to change panes and Ctrl+W to close the active second pane. Qt maps Ctrl to Command on macOS. These visits last for the current session.

### Graph controls

In Atlas, open **Graph** to find the dimension switch at the upper right. In both Atlas and Files, choose **3D** to explore depth or **2D** to trace connections on a plane. Switch views to follow the same selection. Drag a pearl to pull on its connections and release it to let them settle. This changes the view only. Use Files to change where a Crux lives.

Drag the background to orbit in 3D or pan in 2D. Slide two fingers, right-drag or Shift-drag to pan in either view. Pinch or roll the wheel to zoom around the pointer. Twist to orbit in 3D. Choose **Fit** or double-click the background to bring the visible neighborhood back into frame. The sidebar scrolls independently. Panels follow the lighting and weather you choose in Settings.

For controls without dragging, choose the four-arrow button or press **G** from the Atlas sidebar or Files grid while the graph is visible. Move focus with the arrow keys and press Enter or Select to use a control. The arrows pan. Toggle **Turn** in 3D to rotate instead. Use **+** and **−** to zoom, or **Fit** to recenter. Back or Escape closes the controls without changing your place. Typing in search still edits text.

The selected pearl has the strongest glow. Its direct children and their connecting lines light up with it. The rest of the graph stays faint and clickable. Hover a pearl to identify it without moving the selection. While searching, matches take the place of the highlighted children.

Try **Expand**, **Split**, **Map only** and **Swap sides** in Files. Switch direction during a move to reverse it. On a narrow window, **Map** and **Browse** switch between full-width views. See [route motion](../../docs/projects/home/design/motion.md#route-motion) for the shared timing and verification steps.

- **Up** leads to the containing location. **Contents** lists what is inside. The API keeps the Gate and Garden relationship types.
- **Versions** shows marked versions of a personal note. To try it locally on desktop or Crux Garden OS, follow the steps below.
- **Related** shows connections to Cruxes in other branches.

Home is the installation's root Garden. The API supplies identities for Library, Apps, Gyro, Settings and the app tiles. Built-ins are protected. Library accepts new work. A personal Crux named Files never acquires the built-in Files action. The map and Library follow the same placements as Files. Press **Cmd+F** or **Ctrl+F** on a shelf to find a destination by title. In Files the same shortcut searches visible titles and note text. Use **More actions → Show in Garden** to return to the selected Crux by ID. Photos, Music, Films and Books open Files collections filtered by filename extension. [Calendar](#calendar) opens the shared schedule. Use **Open** on a supported original for the [local reader](#opening-media). Open [Games](#games-and-local-libraries) for GOG and installed launchers. Use [Smart Home](#smart-home) to connect to Home Assistant. Gyro starts with examples until you [connect a local model](#local-gyro-chat). The local browser includes personal Files, Calendar and Smart Home.

Try a note without an account or another device.

1. Open **Library → + → New note**. Give it a name, write a note and choose **Create**. To organize several Cruxes, use **+ → New folder**.
2. Open the note’s **… → Versions → Mark version**. Give the version a name and save it. Close the map, then use the note’s **… → Edit note** to make a change.
3. Return to **Versions**, select the named version and choose **Read version**. Switch between **View current** and **View saved**. Choose **Restore → Restore note** to replace the text in the same Crux. If someone edits the note in the meantime, reopen the version and review the changes first.
4. In Files, **More actions → Undo** reverses the restore during this session. The note and its marked versions survive restarts. Keep a separate backup of important work.

In web Atlas, select a note and open **Meta → Versions**. Choose a saved version to see its name, location and save time. **Back** returns to the same page of versions. **View current** takes you to the current note. Use desktop or Crux Garden OS to read, compare or restore the saved text.

Use **More actions (…) → Open in browser** to work in the same Garden from this computer. The desktop shortcut is **Cmd+Shift+B** on Mac or **Ctrl+Shift+B** elsewhere. Keep Home running. Reopen the browser from Home after a restart.

Create a Garden in Qt and open it in the browser. Save a note in that Garden. It should appear in Files. Edit it on the desktop and the browser should refresh within a few seconds. A conflict leaves your draft available to copy. Back up important material separately.

In the local browser choose **Atlas**. Select a pearl to explore connections, switch to **Meta** to inspect the current item, then choose **Open in Files**. Use **Tags** on a personal item and search for `#dawn` after adding the tag `dawn`. Large folders load in pages of up to 96 entries. Switch the browser graph between **2D** and **3D**. **Reset** restores its starting view. The browser shows a small neighborhood around the selected item.

In the browser, search titles and note text, create Gardens, write notes, rename personal items or move them to another Garden. Back and Forward follow your visits. Open **Trash** to restore a deleted item, even after a reload. Restore a deleted parent before restoring items inside it.

In the local browser, open **Atlas → Apps → Migrate → Open Library to import**. Choose a writable folder, then **Import files** or drop files into it. Check the count and folder name before confirming. You can organize imported files in the browser. Open the desktop app to export a verified copy or connect cloud accounts. For large or interrupted transfers, use the [desktop workflow](#migrate-on-desktop).

The rest of the Home tour still uses examples. The personal profile lives in the app's local data directory under `Home-v1`. A new Library starts empty. Existing top-level work stays in place and remains accessible through the map and Files. The [installation decision](../../docs/adr/0104-home-installation.md) explains the local API and client permissions.

## Back up and restore Home

Personal desktop preview only. Keep an independent copy during testing. Use a drive you control and save the recovery phrase somewhere separate. A lost phrase cannot be reset by signing in.

If Home can’t read some backup dates, it shows how many it skipped. Try an available date and keep the original drive intact. If no dates are readable, keep the drive for recovery and use a different drive for new backups.

1. Plug in a drive and wait for it to mount. In **Library → More actions → Choose backup folder**, pick the drive or use **Browse folders…**. Use **Refresh drives** if you just plugged it in. Home creates a **Crux Garden Backups** folder inside the location you select.
2. The local Account panel opens. Choose **Drive**, enter and repeat a long, unique phrase and select **Back up to drive**. Optional **Repeat daily** runs while Home stays open. **Sync now** adds another snapshot. Deleted files stay in earlier copies. Closing the panel lets the transfer continue. Quitting Home ends the schedule and forgets the phrase.
3. For cloud storage, open **Library → More actions → Account and backups**. Choose **Sign in**, enter the emailed code, then choose **Cloud** and **Back up to crux.garden**. This needs the updated server. **Usage** shows the effective plan, renewal or cancellation details when available, storage shared by backups and published sites, transfer this billing period and both AI allowance windows. If uploads are paused, you can still recover saved copies. Use **Refresh usage** after a plan change. Interrupted transfers may use storage. Retry with the same phrase to reuse accepted pieces.
4. To recover, select the original backup folder again or sign in to the same cloud account. For another destination first use **Library → More actions → Choose restore folder**. In Account select the source, **Restore**, the saved copy and its recovery phrase. Confirm where to put the new folder and choose **Restore a copy**. Allow space for the whole library. The recovered files are readable on that drive.
5. Home restores the Library into a separate `Recovered-…/Home-v1`. To check it, use a fresh operating system account with Home closed. Copy the recovered `Home-v1` into the empty app data directory before the first launch. On Mac the directory is `~/Library/Application Support/Crux Garden Home/`. Create a profile, check a known file and review Gyro access before pairing devices again. Never replace another person’s Library. A Library backup excludes Shared, household conversations and the profile index.

**Crux Garden AI** is optional. Sign in, check **Account → Usage** and select it in Gyro on a cloud-enabled personal desktop. Review what will be shared. This uses the account's included chat allowance. Drive backups need no subscription. Local models and AI-off remain available.

### Review a subscription

One subscription covers Home. The first successful admin sign-in links the account. Other admins use the same account. Switching profiles or signing out ends the session and keeps the link. On your personal desktop, sign in as an Admin under **Library → More actions → Account and backups** and select **Plans**. Home checks the account, current prices and whether the backup and AI services respond. Check any availability warning before picking a monthly or yearly price. The provider opens in a new tab for review and payment. If you close that tab, you can resume or cancel the unfinished checkout.

Return to **Plans → Check for changes** to confirm activation. **Usage** shows the current limits. Open **Invoices** to review recent charges. Use **Upgrade or change plan**, **Payment methods** or **Cancel subscription** to review and confirm the change with Stripe. **Manage billing** opens the full portal. A plan change doesn’t enable AI or start a backup. Keep your recovery phrase somewhere safe. Billing and recovery stay on the owner’s computer.

With online AI enabled, a Member or AI-enabled Child can open **Backups → Use Home plan**. Have the linked account holder sign in for the session, then choose Included AI in Gyro. This uses Home's allowance. Only Admins can view billing details or manage cloud backups.

For the [backup decision](../../docs/adr/0113-home-backups.md) and tests, build the Home service kit first. Run `tools/home-runtime/check-removable` with `HOME_RUNTIME` set to its absolute runtime directory on macOS. It mounts a disposable exFAT image, removes synthetic originals and reopens the recovered profile. The CMake `check-companions` target tests the chooser with simulated mounts.

## Undo changes in the local browser

In Files, choose **Undo** or **Redo** next to the action name. You can reverse creating an item, editing a note, renaming, tagging, moving, sending to Trash and restoring. Use ⌘Z on Mac or Ctrl+Z on Windows and Linux. Hold Shift with the same shortcut for Redo. In a text field these shortcuts edit the text.

You can step back through up to 50 consecutive changes from this tab. Reloading or a change in another tab, on a phone or in the desktop app ends that sequence. If a connection drops, check Files before repeating the action. You can still open **Trash** to recover an item after reloading.

## Undo changes on a paired phone

When you [pair a phone](#pair-a-personal-phone), allow edits and **Allow rename, move, Trash and restore**. In Files, save an edit to a note. Choose **Undo note edit** in the Files controls on iOS or in **⋯ → Home options** on Android. Choose **Redo note edit** to put it back.

You can step through consecutive changes from this phone. Closing the app, losing the connection or making a change on another device can end the sequence. Check the saved item before repeating a change if the connection drops. Removing phone access ends its ability to undo changes.

## Pair a personal phone

In the desktop Library choose **More actions → Open in browser**. Home serves this React app and the real local API from the installed bundle. There is no web development server to launch. Keep Home running.

1. On a trusted private network, open **Library → More actions → Manage devices** on your personal computer. This opens **Devices** in the local browser. The TV has no such shortcut. Name your own device, select the computer's Wi-Fi address and choose access. Read-only is the default. Allow edits to create folders, write Notes and assign tags. Separately check **Allow rename, move, Trash and restore** to organize the library. Previously paired devices need a new invitation for this permission. Select **Create pairing code**.
2. In the native phone preview, choose **… → Connect to Home**. Privately transfer and paste the whole code within two minutes. It works once. Anyone who receives it before you do could redeem it. Allow local network access when prompted.
3. Browse Files, Graph or Meta. With edit permission, create a Note or open one and choose **Edit note**. Save and look for the same text on desktop. Return to the phone, refresh and check the result. Changes require a live connection. If a save conflicts, copy your draft before cancelling, refresh and review the newer text.
4. For optional Calendar access, open **Devices** in the local browser after pairing. Choose **Share Calendar** next to that phone and confirm **Allow Calendar**. This allows reading and changing every schedule and timer and reading the history, even with read-only Files. It gives no control over lights or thermostats. On iOS use the calendar button. On Android choose **Home options → Calendar**. Refresh if the Calendar was already open.
5. Use **Stop sharing Calendar** to remove just that permission. The phone loses access on the next request. An open Calendar checks about every 15 seconds. Refresh to check whether a save went through if the connection drops.
6. To share lights or thermostats, connect [Smart Home](#smart-home) in the local browser first. The Qt connection is separate. In **Devices**, choose **Share appliances** next to the phone. Select up to 16 lights and thermostats, choose **Review**, check the names and select **Allow for 1 hour**. Neither Files nor Calendar gives this access.
7. Choose **Stop sharing appliances** to withdraw just those controls. To change the selection, stop sharing and approve a new list. Disconnecting or replacing the browser’s Home Assistant connection or restarting Home ends access early. Closing the browser tab alone keeps it active. Home checks permission before sending a change. A command already sent may still take effect.
8. Close and reopen the phone app to reconnect. **Forget on this phone** removes the local credential. In desktop **Devices**, use **Revoke device** to invalidate a lost device or **Disconnect all** to stop sharing. Re-pair after changing address. Keep the pairing file out of restored profiles.

These are owner-only previews for iPhone Simulator and Android test devices. Each device can see personal filenames, Note contents and tags across the owner's library. A phone displays up to six results at a time in Graph. A parent pearl provides context without taking up a result. Use the arrows to browse or tap the range to jump to another group. Select a pearl and switch to Meta to see its location and details. Open in Files to work there. Search across folders by name, Note content, `#tag`, `type:pdf` or `text:words`. Tap a tag and choose Graph to view matches together. Pages keep large libraries off the phone. Choose **Move**, browse from the root, then **Move here**. **Trash → Restore** returns items to the original folder, including after restarting Home. Restore a deleted parent first. The browser also has a persistent Trash view. For saved Note text, the owner can choose **Devices → Share note versions → Allow note versions**. Editing still needs its own grant. Access to arbitrary originals, full desktop graph controls and offline edits remain outside the linked UI. The bundled exploration sample is still separate. See [the pairing decision](../../docs/adr/0106-home-pairing.md).

**After an upgrade or restore.** If Devices asks you to pair again, Home could not match the saved pairings to both this Home and its owner. This includes pairings made before the profile check was introduced. Sharing stays off until you create a new invitation. On each phone, forget the old connection or choose **Pair again**, then use a fresh code. The first successful pairing replaces the old list.

Revoking a phone also blocks an Atlas preview that Home is still preparing for it. Revocation cannot erase data already delivered or undo an edit already accepted. The phone may continue showing the current screen until it checks in again.

### Read files and save copies

- **Web navigation.** In Files or Atlas, use **Back** and **Forward** to return to a search, a location or the selected Meta view. Choosing a different destination after going back starts a new branch. The browser tab keeps up to 50 locations. Reloading clears this trail.
- **Paired phones.** In the local browser open **Devices**, find the phone, then choose **Share previews → Allow previews**. This grants that phone access to small previews across your Files. Other phones keep their own settings. Select the file on the phone in **Files** or **Atlas → Meta** and choose **Preview**. Switching views closes the old preview. Home shares plain text excerpts and small PNG or JPEG images. **Stop sharing previews** ends this permission without removing Files access. An open preview clears on the next failed check or when its short permission expires. Previously delivered information cannot be recalled.
- **Full photos, PDFs and playback on a phone.** In **Devices**, choose **Share originals → Allow originals** for that phone. Then choose **Open original** on the selected item. This separate permission covers supported photos, PDFs, audio, video and extracted document text throughout your Library. A person with this access can keep copies, including location information stored in photos. **Stop sharing originals** ends new reads. The phone checks permission every eight seconds while viewing and clears the reader when the check fails, you close it or the app goes into the background.
- **Local browser.** In Files or Atlas use **View full photo**, **Load PDF → Open PDF**, **Read document text**, **Load audio** or **Load video**. Press Play when ready. Large media streams as you listen or watch. Closing the player ends its temporary access. Refresh the Library and reopen the item if it changes during playback.
- **Resume in this session.** When you close a song or video partway through, the browser tab or paired app remembers up to 32 positions in memory. Reopen the same item with permission and press Play to continue, or choose **Start over**. Finishing clears its position. A change to the Library revision can reset positions. They stay on that client and disappear when the tab or app session ends. Desktop keeps its own playback history.
- **Supported readers.** Browser and phone readers accept JPEG, PNG and still WebP up to 32 MiB, 20 megapixels and 8,192 pixels per side, PDFs up to 64 MiB and DOCX, XLSX, PPTX, ODT, ODS or ODP up to 8 MiB. Office documents show up to 60,000 characters without formatting. Audio and video playback depends on the device’s codecs. The desktop preview size limit does not apply to streaming.
- **Notes.** Use **Save a copy** on a saved Note in the browser or on iPhone. On Android choose **Save text copy…**. Home checks the saved content before export. Save pending edits first. A copy you keep outside Home is independent of future edits and permission changes.

### If Home disconnects

- **Home unavailable**. Check the connection and reopen Home on the computer. Choose **Retry connection** on the phone to reload your last Files or Atlas view. When the last grant is removed the sharing service stops, so the phone may also report Home unavailable. If access ended, choose **Forget on this phone** and ask for a fresh code.
- **Access revoked**. The phone hides the library when a request is refused. Choose **Pair again** to clear the local pairing and use a new code. Forgetting a phone locally leaves its old grant in **Devices** until you revoke it there.
- **Save unconfirmed**. Copy the draft before dismissing it. Check the current Note in Home before deciding whether to save again. Retry only reads the current view. Keep the app open because unsaved edits can disappear if the phone stops the app.
- **Browser**. Retry a failed read in the affected panel. If the session expires, open a new page from desktop Files. Keep private browser links on the computer running Home.

## Drop files into Home

- **Desktop** — Open Library and drop either files from one directory or one folder onto the current folder view. Check the destination and review the import before copying. Normal migration limits and recovery apply.
- **Local browser** — Open the destination in Files. Choose **Import files** to select individual files, or drop files or a folder. Confirm the count and destination name. Keep the tab open. Empty folders are skipped. The browser checks for duplicate paths, files that collide with a folder and unreadable or hidden items before upload. Rename conflicting items or drop them separately. If Home cannot confirm an import, check Files before retrying. The browser never resends the selection on its own.
- **Larger jobs** — Use desktop review and resume. Web drops stage bytes locally and need additional free space. Per drop the browser accepts up to 500 files, 4 GiB total, a 64 KiB manifest and a five-minute HTTP request. No cloud account is involved.

## Shared device build

[Crux Garden OS](../../docs/projects/os/README.md#shared-native-home) compiles this same CMake target from the [device source archive](../../os/poc/README.md#rebuild-the-source-kit) with `HOME_DEVICE=ON`. Shared scene changes belong here or in [Plasma Garden](../../experiments/plasma-garden/README.md). Keep system power and session hooks in the device build. Its executable retains the name `gyro` for the update health service.

## Build

Start in the repository root with Node from .nvmrc, Python 3, Git, Bash, tar and patch. Use a clean scratch directory and Qt 6.8 or later with Quick Controls, OpenGL, Multimedia and Shader Tools. The build uses the pinned Plasma Native module and the [OS](../../os/poc/README.md) source kit as a base. Desktop assembly adds the forest and synthesizes both sound layers once for all platforms. Use Python 3.11 or 3.12 for the kit.

```sh
npm ci
out=$(mktemp -d)
python3 -m venv "$out/tools"
"$out/tools/bin/pip" install numpy==2.2.6
PATH="$out/tools/bin:$PATH" apps/home-desktop/source-kit "$out/kit" --home-service
cmake -G Ninja -S apps/home-desktop -B "$out/build" -DKIT="$out/kit/src" -DCMAKE_BUILD_TYPE=Release
cmake --build "$out/build" --target crux-home --parallel 4
```

The service kit uses the separate lockfile in [tools/home-runtime](../../tools/home-runtime/package.json). The packaging workflow includes this kit, as does `--device`. Omitting both options builds a scene-only kit for experiments. Mac and Windows use a bundled Node executable. Fedora uses nodejs22. Each installation receives one SQLite addon matching the target.

Run the following checks against an isolated service. The installed executable also takes `--check-home-service` without a display and `--home-files-check` with Qt graphics. Add `--check-home-navigation` to exercise the installed map and Back path. All three use temporary profiles.

```sh
export HOME_RUNTIME="$out/kit/src/runtime"
node tools/home-runtime/node_modules/playwright/cli.js install --only-shell chromium
node --test tools/home-runtime/{home,browser}.test.cjs
FILES_API="$HOME_RUNTIME" node --test apps/home-desktop/garden-view/*.test.cjs
```

Mac and Windows packaging uses Python 3.11+ and [pinned Qt sources and notices](../../experiments/home-audit/sources/README.md#packaged-notices-and-sources). Set `CRUX_QT_ARCHIVES` for an offline build.

- **macOS** · Set CMAKE_PREFIX_PATH to the Qt macos directory and add its bin folder to PATH. Use a native Node build. On Apple silicon, specify `-DCMAKE_OSX_ARCHITECTURES=arm64` when configuring if CMake runs under Rosetta. Home targets macOS 12.0 by default on fresh builds. For an older build directory, pass `-DCMAKE_OSX_DEPLOYMENT_TARGET=12.0` when reconfiguring. Packaging checks that the UI, Plasma and SQLite support the bundled Node architecture. The [mounted check](check-mac) checks the minimum OS of each native component. Test on the intended OS and hardware separately. With Xcode tools run `apps/home-desktop/package-mac "$out/build" "$out/installer"`. For a local development build copy Crux Garden Home into a scratch directory. The local build is ad hoc signed.
  - For the separate Intel test DMG use a clean build directory, the universal Qt 6.9.3 SDK and the x64 Node 22.19.0 distribution on PATH. Set `-DCMAKE_OSX_ARCHITECTURES=x86_64 -DCMAKE_OSX_DEPLOYMENT_TARGET=12.0`. Otherwise newer SDKs can produce a valid x86-64 executable requiring a newer OS than the intended computers run. Check the minimum OS in Info.plist and all Mach-O files, then test the installed disk image. From the repository root, set `HOME_VERSION` to the value in the build directory’s `VERSION` file and `HOME_CHANNEL` to `internal`. With an empty output directory, run [the mounted checks](check-mac) as `apps/home-desktop/check-mac "$out/installer" "$out/results" x86_64`. Leave port 1234 free for the isolated chat test. Rosetta checks cannot establish graphics performance on an Intel Mac.
- **Fedora 44** · Install rpm-build, then run `(cd "$out/build" && cpack -G RPM)`. Install the RPM with DNF. The package uses system Qt. Launch Crux Garden Home from the desktop menu or run `crux-home`.
- **Windows x64** · Use the Linux-generated source kit with MSVC, Ninja, Qt and Inno Setup as shown in the [packaging workflow](../../.github/workflows/home-desktop.yml). The setup targets the current user. It installs the x64 Visual C++ release runtime DLLs [alongside the executable](https://learn.microsoft.com/en-us/cpp/windows/choosing-a-deployment-method). Rebuild and redistribute Home to update these private DLLs. Include them in the dependency review. Verify on Windows with OpenGL 3.3 support before sharing.

Use `--check-scene` to check embedded resources without a display. On an installed build run the executable with `--smoke-test` to exercise Home, conversation and return on a real graphics context. Add `--screenshots` in a writable scratch directory to save Home.png and Gyro.png. An exit code of zero means the interaction and Plasma checks passed. The test needs a display and working graphics drivers.

These are internal test packages. Public desktop distribution still needs signing, platform testing and a [dependency and source review](../../ROADMAP.md#qt-distribution-review).

## Standalone installer checks

The [build workflow](../../.github/workflows/home-desktop.yml) builds four release targets from a shared source kit. Internal runs also build a separate Intel Mac test image. Choose the artifact for your machine. GitHub sign-in is required and the files expire after seven days.

On both Mac architectures the [mounted check](check-mac) starts the bundled API from the read-only disk image. It writes a note in a temporary profile, restarts the service and reads the same note before running the interface checks.

| Actions artifact | Package and automated checks |
| --- | --- |
| Home-preview-macos-15 (check CHANNEL for internal or signed preview) | Apple Silicon DMG. Mount read-only and verify the ad hoc signature, architecture, macOS 12 deployment target and Plasma plugin. |
| Home-test-macOS-x86_64 | Intel Mac test DMG. Check the macOS 12 minimum across the bundle, then run the mounted app on a separate Intel Mac runner. Excluded from release assembly and updates. |
| Home-preview-windows-2025 | Windows x64 setup. Build 0.1.0 and the candidate from the same revision with different executable versions. Install, upgrade, roll back and uninstall. Each install must match its setup version, registry entry and compiled executable hash. The [Windows check](check-windows.ps1) verifies the Start menu shortcut, its target and the running app all identify Home correctly. On each install it checks the scene and tests the [Calendar export](tests/QuitPlanCheck.cpp) with a temporary profile. It checks shortcut removal on uninstall. A separate job installs the candidate again and runs Home → Gyro → Home with [Mesa software OpenGL](check-graphics.ps1). The test driver stays on that runner. The app needs a working OpenGL 3.3 driver. The test samples the bright nucleus at both positions and checks the darker backdrop. Physical graphics drivers need separate testing. |
| Home-preview-ubuntu-24.04 | Fedora 44 x86-64 RPM built inside a Fedora container. Check architecture, install version 0.1.0, upgrade, then downgrade. Exercise the installed application under Xvfb at each step. |
| Home-preview-ubuntu-24.04-arm | The same installed test on native ARM64 for Fedora 44 aarch64. |

Windows setup uses the [imported x64 runtime DLLs](../../experiments/home-audit/windows_runtime.py) from Visual Studio. The package job checks every staged file against its installed copy. It records the runtime source, file version, size, SHA-256, signature status and signer in `windows-runtime.csv`. The OpenGL preview excludes DirectX compiler DLLs and Qt QML debugger plugins. Verify audio and graphics on a clean PC without development tools before releasing.

The platform artifacts include `payload.txt` for dependency review. It lists files in the mounted Mac bundle, the upgraded Windows installation or the Fedora RPM. Fedora also records the RPM requirements in `requires.txt`. Mac and Windows use Qt’s native platform plugins for the two synthesized WAV files and exclude the FFmpeg plugin and libraries. Each job produces `qt-inventory.csv` from its own [Qt SDK records](../../experiments/home-audit/README.md). These lists do not establish licensing or source completeness.

Each package archive includes the source commit in `SOURCE` and the installer checksum in `SHA256SUMS`. After extraction, run `shasum -a 256 -c SHA256SUMS` on macOS or `sha256sum -c SHA256SUMS` on Fedora. In Windows PowerShell compare `Get-FileHash *.exe` to `Get-Content SHA256SUMS`. The hashes detect corruption. They do not authenticate a public release. Do not disable platform security to install these builds.

The combined Home-release artifact contains the prepared app source, checksums, Home.json and four installers. The Intel Mac test image is available separately on internal runs. Each CI run has a distinct 0.1.N version. Missing packages, mismatched revisions, different release channels and altered package bytes stop assembly. Run `python3 -B -m unittest discover -s apps/home-desktop` with Python 3.11 or later for the offline tests.

## Installing a published preview

These instructions apply once a **home-v0.1.N** prerelease is available on [GitHub](https://github.com/CruxGarden/crux-garden/releases). OS downloads are separate. Close Home before updating. Keep the previous installer.

- **Apple Silicon** — Open the notarized DMG and copy Crux Garden Home to Applications. Use your own `~/Applications` folder if testing the operator updater. Replace the previous copy at the same location.
- **Windows x64** — Open the signed Setup file and run the per-user installer again to upgrade. Use Windows Installed apps to remove it.
- **Fedora 44** — Choose x86_64 or aarch64 to match `uname -m`. Verify the package as below, then use `sudo dnf install ./filename.rpm` with the downloaded file. For a previous verified version use `sudo dnf downgrade ./filename.rpm`. These local RPMs use GitHub attestations. There is no DNF update repository.

## Operator update and recovery test

From a trusted checkout use Python 3.11+ with an authenticated [GitHub CLI](https://cli.github.com/manual/gh_attestation_verify). On Windows, use `py -3` in place of `python3`. Run as the desktop user. The Fedora install step asks for sudo. Avoid running two updates at once.

```sh
python3 apps/home-desktop/home_update.py download
python3 apps/home-desktop/home_update.py check
python3 apps/home-desktop/home_update.py update
python3 apps/home-desktop/home_update.py rollback
```

Choose one operation. Download writes the newest verified installer to the current directory for an initial installation. Check reports whether a later release exists. Update installs the newest release above the installed version. Rollback selects the nearest earlier published release. Both require network access. The utility verifies the manifest and installer against the designated main workflow, release commit, target, size and SHA-256. Before running Setup, the Windows utility checks its embedded version and Authenticode status. It also compares the installed program version with the registry. Fedora checks the RPM name, version and architecture before invoking DNF. A system-wide Mac installation must be updated manually. Automatic background updates and rollback after a later crash are still open work.

### Interrupted Mac update

Close Home before using the operator utility. It verifies the previous and requested versions and both apps’ signatures and Gatekeeper assessments. It then exchanges the two directory names atomically under `~/Applications`. The previous copy stays available until the launch test and installed version check pass. If either fails, the tool attempts to put the previous copy back. Unsupported filesystems fail without moving the working app.

If an interruption leaves `.crux-home-pending`, close Home and run this command from the trusted checkout.

```sh
python3 apps/home-desktop/home_update.py recover
```

This command checks the original bundle, restores it if the exchange happened and prints the location of the interrupted files retained for inspection. It does not download or install another version. It only applies to an unfinished exchange in this utility. If either directory was replaced or the trust check fails, keep both copies for review. Use `rollback` to select an earlier published release after a completed update.

The macOS workflow exercises the filesystem exchange and an abrupt child-process exit in temporary folders. Bundle fixtures simulate trust checks and app launch. Signed and notarized release-to-release recovery still needs testing on a separate Mac.

## Enabling publication

Keep `HOME_RELEASE_ENABLED` unset until [ADR 0103](../../docs/adr/0103-home-desktop-distribution.md) is satisfied. Configure a main-only `home-release` GitHub environment. For Apple, supply `MAC_CERT_P12` (base64), `MAC_CERT_PASSWORD`, `APPLE_ID`, `APPLE_TEAM_ID` and `APPLE_APP_SPECIFIC_PASSWORD`. For an exportable Windows publisher identity use `HOME_WINDOWS_PFX` (base64) and `HOME_WINDOWS_PASSWORD`. Never commit these values. For a hardware-backed key, integrate its signing service first.

After review, setting the repository variable `HOME_RELEASE_ENABLED` to `true` allows eligible pushes to main to publish attested GitHub prereleases. The switch does not start a build by itself. Dispatches and feature branches stay internal. Verify a pair of published previews on clean systems before promising update support.

## Local Garden navigation

This development build runs the existing Home scene against an isolated local API. Use the API checkout on `codex/garden-navigation` at `849c39a` and Node 22.19.0. The example assumes sibling checkouts, macOS with Qt 6.9.3 including Qt Test, and the Build prerequisites above. Run it from the monorepo root.

```sh
api=$(cd ../api && pwd)
(cd "$api" && npm ci && npm run build:local && npm run verify:local)
npm ci
out=$(mktemp -d)
python3.12 -m venv "$out/tools"
"$out/tools/bin/pip" install numpy==2.2.6
PATH="$out/tools/bin:$PATH" apps/home-desktop/source-kit "$out/kit" --device
kit="$out/kit/src"
cmake -G Ninja -S "$kit/apps/home-desktop" -B "$out/build" \
  -DKIT="$kit" -DCMAKE_BUILD_TYPE=Release -DCMAKE_PREFIX_PATH="$CMAKE_PREFIX_PATH" \
  -DHOME_LOCAL_API="$api/build/local-runtime"
cmake --build "$out/build" --target crux-home --parallel 4
export QML_IMPORT_PATH="$out/build/plasma/qml"
home="$out/build/Crux Garden Home.app/Contents/MacOS/Crux Garden Home"
"$home" --check-navigation --silent --calm
"$home" --garden-demo "$out/profile" --day --silent --calm
```

Keep the kit, Node installation and API build in place. Use a fresh absolute directory. Reopening that directory resumes the example. Home takes an exclusive lock, and the Node child refuses an unmarked nonempty directory. Do not point it at a desktop profile. This build uses private pipes and runs offline. Release builds omit the adapter by default.

1. From Home, press Right, Down and Return to open Library → Films. Return opens *Across the Stillwater*. Escape returns to Films.
2. Choose New folder or F6, enter **Family films**, then open it. F7 moves the sample film into the current Garden. On a Mac, hold Fn if needed.
3. Select Home, then F5 to open the original film link. Check the new breadcrumb. Escape goes back to Home. Alt+Right goes forward. Alt+Up follows the current placement. Back and Up can lead to different places.
4. Use Browse or B on Home and Apps to see their contents. Use Next for more than four entries. Space opens Gyro from Home. F9 runs the independent sample tour.

The controller keeps focus and history locally, sends IDs to the owner and changes the model when the outgoing shelf is hidden. The local API resolves the current path, including stale links and ambiguous parents. Only the sample records receive built-in artwork. The commands cover creating Gardens and moving the sample film. Playback, household access control, shared network storage and packaged distribution are outside this test.

`--check-navigation` creates a disposable profile and checks the dialog, nesting, move, history, owner restart, rapid requests, paging and pointer input. Add `--screenshots` from a writable scratch directory for evidence. `--navigation-tour` writes 900 fixed-step RGBA frames at 1280×720 to stdout for a 60 Hz preview. Measure live performance separately.

## Garden View preview

The separate development build with `HOME_GARDEN_VIEW=ON` and a scene-only kit uses a separate local profile. On first launch it
seeds 27 sample items including the root. The five collections, artwork, short
descriptions and reference links are examples. Notes and imported files use
the local API, SQLite and a content-addressed Blob Store. They persist between
launches. Keep a separate backup of every original.

### Try it

Launch the local preview and choose **Library**. The shortcut is
Command-Shift-F on macOS, Ctrl-Shift-F on other desktop platforms.
Back at the root returns to Home. Use `--files` to open Files directly.
Try typing `open files`, `find Estuary`, `create note Studio` or
`create garden Sound` in Gyro. These are local text shortcuts. Creation
opens a draft at the root and waits for confirmation. No model runs.

1. Open Films and select Across the Stillwater. Follow a gold line to the score.
   Use Back to return. Try finding Estuary through search and through Music.
2. From **+**, create a Crux with a short note. Open it, edit it via **•••**
   and choose **Allow contents**. Move another Crux inside. Open the first note
   again. Its contents and identity stay intact. Quit and reopen to verify.
3. Pick Grid, List or Gallery for each folder, or use [Columns](#columns-in-files).
   Drag to order siblings, or use
   Move earlier and Move later. Drop onto an existing Garden to move inside.
   Right-click, long press or choose **•••** for alternate actions. Use the
   top menu for Favorites, sorting, Trash, Undo, Paste and Swap sides.
4. Slide two fingers to pan, pinch to zoom and twist to orbit. Try Pause,
   Reset, Map only and Expand. Below 910 logical pixels use Map and Browse.
   The [large Garden trial](#large-garden-trial) uses lighter points for distant files.
   Search and browsing still reach the whole collection.
5. Use the system shortcuts for New, Find, Copy, Cut, Paste, Undo and history.
   Arrow keys navigate the grid. Space previews a Crux. F2 renames it.
   Escape closes the reader or moves up. Copy a whole Garden to include
   its visible descendants. Links inside the copy follow the new identities.
6. Choose **••• → Select**, use Command-click or Ctrl-click, or select all.
   Shift-click selects a range. Move, Copy or Trash the selected siblings.
   Undo and Redo apply to the group. Each grouped change commits as one
   database transaction. After a crash, reopen Files to see which changes
   committed. The session's Undo and Redo history ends when the app exits.
7. Choose **Export copy** on a note, edit that copy in another application
   and choose **Load edited copy**. Review the text and Save or Cancel.
   The preview never writes back into that external file.

### Columns in Files

Use the fourth view button to browse across folders. Select a file to inspect it. Double-click it or choose **Open** to enter it. With the list focused, Up and Down change the selection, Right enters a folder and Left goes up or exits a filter. Choose **Atlas** from the inspector to see connections.

The list stays visible at all widths. At 540 logical pixels the folder path and sibling folders fit alongside it. At 930 the inspector also fits. Use **Expand** to give Files more room. The preview shares Atlas’s authorized lookup for small images and text. Changing the selection clears the earlier preview. Large media still has metadata and generic artwork.

Columns lasts for the browsing session. Choosing Grid, List or Gallery again sets the current folder’s preference. Each switch keeps the file and its vertical position where space allows. If a tall tile has to move to the top, switching back recovers the preferred position. After scrolling the focused item away, the first fully visible row becomes the anchor.

### Recover a conversation

Open Gyro and choose **Saved chats** while disconnected. On TV, press **Right** outside the text field. Choose a title with Up, Down and Select. **Back** returns to the titles, then closes the reader. You can read completed messages without starting a model, signing in or sharing the conversation. Anyone using this Home profile can read its saved chats. **AI Off** also disables access to saved chats.

With a model connected, **Right** opens **History** instead. Selecting a conversation reads it locally. On a TV with a connected OpenAI project, you still decide whether to share recent messages before sending a question.

A named conversation has a private Crux identity under Gyro. With a model selected, open its menu for **Conversation Trash**. Restore keeps the same conversation and turns. Approve history sharing again before continuing with a cloud model. Separately saved files keep their own history and Trash.

This build retains trashed conversations until restored. There is no permanent erase control yet. When Home first opens existing history, it moves this profile’s conversations into the new private storage in a single transaction. Earlier builds cannot read migrated conversations. A conversation permanently deleted in an earlier build cannot be recovered.

### Local Gyro chat

On a fresh Crux Garden OS installation, [set up local AI in Gyro](#prepare-local-ai-on-a-fresh-fedora-device). If you already use an external local server on this computer, follow these steps instead.

1. Run a trusted local server with a model installed on this computer. Home connects to Ollama on `127.0.0.1:11434` or an LM Studio compatible server on `127.0.0.1:1234`. It does not install a model or start the server. For offline use, check that the server itself runs the model locally.
2. Open Gyro, choose **Connect AI**, choose a server and select a model. Chat and Focus use that model until you disconnect or leave Home. The example conversations stay separate. Use **Stop response** to interrupt a generation.
3. Use **History** to reopen a conversation. Edit the title with the pencil. Choose the connected model’s name for **Move to Trash…** or **Conversation Trash**. Choose **Restore** beside a title to return it to History. This works locally without sending a message. You can also [read saved chats offline](#recover-a-conversation).
4. Choose **Find in Files**, or type “Could you open my note called Orchid?” and check the title Gyro picked out. Choose **Search**. Use Up and Down to check each title and folder, then press OK to open the right copy. If the labels still look identical, Gyro asks you to choose in Files. **Back** returns to this conversation. For private searches, use the button. Only recognized phrases open the search dialog. Other questions go to the selected model.
5. To classify one imported original, enable **Search and drafts** in [Gyro in Library](#gyro-in-files). Choose **Tags → Suggest tags with Gyro** on the file. The model receives its filename and saved tags only. Edit up to five suggestions and choose **Save** before searching Atlas with `#tag`. Cancel to leave the file unchanged.

**Find in Files** requires **Search only** or **Search and drafts**. Search for 3–120 characters of a title. Home shows up to six matching notes and imported files. Refine the title for more specific results. If a minute passes or Files changes, search again. This dialog keeps the search, results and contents out of model requests and chat history. It leaves the current Atlas views in place. The [media limits](#opening-media) also apply here.

Use `--ai-off` to block model discovery, chat access and suggestions for the session. Gyro can propose content, but cannot run commands on Home or write to your Library on its own. The Files permission controls lookup, shortcuts, drafts, reviewed saves and tag suggestions. Automatic import rules and Crux Garden hosted inference remain planned.

To check a development install with **synthetic replies**, run `python3 apps/home-desktop/tests/local-chat.py "/path/to/executable"` on a machine with the Ollama port free. Use `--lmstudio` for the other protocol or `--reduce-motion` to check reduced motion. The fixture must bind first. The installed check also creates an isolated note and imports a generated photo, opens each through Gyro and checks Back and cleanup. Only the two chat questions should reach the model. Wait for previous test connections to close before repeating. For an **opt-in real inference check** with an already running trusted offline server, run the executable with `--check-home-navigation --check-local-chat --check-local-model=EXACT_MODEL_ID --silent`. Add `--check-lmstudio` for the compatible endpoint on port 1234. It uses a temporary profile and two synthetic questions about a blue iris and a pond. A model can answer differently. Check the transcript if the expected words are missing.

#### Prepare local AI on a fresh Fedora device

Use the [unsigned OS test installer](../../README.md#unsigned-test-installers) for this feature. The older signed preview lacks the built-in model installer. Open **Gyro → Connect AI → Set up local AI**. On a remote, leave the text field and close History, then press **Left** in Focus or Chat to open the model menu. Setup needs internet for the initial download. No terminal, account or API key is required.

1. Check storage and choose **Qwen2.5 0.5B Instruct** (491 MB) for a smaller download or **Qwen2.5 1.5B Instruct** (1.12 GB) for the larger model. Home reserves another 256 MiB of free space.
2. Choose **Download and use**. Home retrieves the selected model from Hugging Face, checks the file and starts it locally. Use **Back** to cancel setup. If the connection drops, retry the download. Home discards incomplete files.
3. Ask Gyro a question. A local conversation stays on this device. Anyone using this Home profile can see its history. Disconnect to stop the model.
4. On the next visit choose **Use installed model** and open **History**. Home checks the saved bytes again and can run offline. If verification fails, review the download again.

**Test image startup issue.** After setting up a model, restarting with the network disconnected can leave Home at **Garden disconnected**. On ARM64, reconnecting to the network and choosing **Retry** restored access. Both models and the chat were still there. Once Home opens, you can disconnect the network and use **Use installed model**. You do not need to reinstall.

If Home disconnects during setup, press **OK** on **Retry**, then reopen setup. If the download finished before Home stopped, choose **Verify saved download**. Home checks and installs it offline, even when there is no room for a second copy. A corrupt download needs fresh approval to download again. Partial downloads start over. If Gyro reaches the reply limit, ask for a shorter answer in the same conversation. Home saves only completed exchanges.

If an installed model fails verification, choose **Retry**. When a replacement will not fit and there is no saved download to try, choose **Remove damaged copy…**. Review the model name. **Keep copy** or **Back** leaves it alone. Confirming removal makes Home check the same file again before removing it. Only **Download and use** starts a replacement download. If storage is still low, free up space and choose **Check again**.

**AI Off** disables setup. **Local only** allows an explicit model download and keeps inference local. Cloud models require a separate decision. Ollama and LM Studio remain optional for owners who already use them.

For maintainers, the [OS recipe](../../os/poc/Containerfile.deps) installs [Fedora’s llama-cpp package](https://packages.fedoraproject.org/pkgs/llama-cpp/llama-cpp/fedora-44.html). The [model catalogue](garden-view/gyro-weights.cjs) pins the [smaller](https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF) and [larger](https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF) Q4_K_M files by revision, length and SHA-256. Test actual download, inference and a cold reboot on both target architectures before making availability claims.

To check recovery offline, configure a separate disposable Release build with the bundled Home service, no provider registrations and `-DHOME_DEVICE=ON -DHOME_SERVICE=ON -DHOME_SETUP_CHECK=ON`. Keep the checkout available. Run the installed executable outside any TV session with `--check-home-navigation --check-setup-recovery --ai-local-only --silent`, then repeat with `--reduce-motion`. The [remote check](tests/SetupRecoveryCheck.inc) expects both `local-setup-repair-v1` and `local-setup-recovery-v1`. Its [test service](tests/setup-owner.cjs) uses tiny generated bytes, simulated disk space and a simulated model. It exercises cancellation, both ways to keep a damaged copy, explicit removal, a separate download and two service restarts in a temporary profile. Never distribute this build.

### Manage Files through Gyro

Connect a model. In **Library → More actions → Gyro in Library**, choose **Search and drafts** to allow changes. With a local model, ask “What can you do with my files?” Home answers from the current permission and saves the answer with the conversation. Local chat gets the current capabilities, with no file list, titles or file contents added to the prompt. Search matches titles. Opening a match shows you the item without sending it to the model.

Try these requests one at a time.

- “Open Atlas”, “Open Migrate” or “Show Pond in Atlas”. A named jump opens a private view.
- “New folder Pond”, “New note Iris: Look for the first flowers.” or “Edit note Iris: Two flowers opened.”
- “Move Iris to Pond”, “Copy Iris to Archive”, “Rename Iris to Water lily” or “Star Iris”.
- “Tag Iris with #spring”, “Remove tag #spring from Iris”, “Trash Iris” or “Restore Iris”.

New items start in Library. Use an exact title and quote unusual names. Editing replaces the whole Note, including a Note retained inside a converted folder. Confirm or cancel in the local review. After one minute or a change to the target, ask again. Gyro interprets these commands locally. An ordinary chat message can still reach the selected provider. Model replies cannot run commands.

If two to six items share a title, choose by folder. When two folders have the same name, Gyro can show one more level, such as **East › Work** and **West › Work**. Use the arrows and OK or click a row. A move or copy may ask twice, first for the item and then for the destination. Choosing an item for Atlas opens it privately. Edits still need your separate confirmation. Use Files if the list is too large or the folders still look alike.

To work with **two to six files together**, use exact double-quoted names and commas in the regular chat box. For example, try `Move "Iris", "Rose" to "Pond"`, `Copy "Iris", "Rose" to "Pond"` or `Trash "Iris", "Rose"`. Use files from one folder with unique titles. A folder, ambiguous name or unavailable item stops the whole request. Check the entire list and destination before you confirm. Copy adds “ copy” to each name. Undo moves those new copies to Trash and leaves the originals in place.

After saving, Gyro shows how many items Atlas verified. If the change was saved but could not be verified, inspect Files before trying again. Repeating a copy could create another set.

With a local model connected, open the model menu and choose **Plan a change**. Try “Could you put Iris inside Pond for me?” Only the instructions and this request go to your local model. Home checks the names and action, then asks you to review the exact change. You can move, copy, rename, tag, remove a tag, change favorites or create a folder or Note. Use direct commands for replacing text, Trash and restore.

For the last change made through Gyro, type “Undo” or choose **Undo Gyro change**. Check the reversal and confirm. Switching connections, restarting or changing Files can retire this option. Check **Undo** and **Redo** in Files for other edits.

Use the installed chat fixture above with `--lmstudio --actions` for synthetic commands, a reviewed local suggestion, grouped changes, duplicate selection and Undo on a disposable profile. The device check also imports two generated folders, removes the originals and starts a fresh Home service. It uses remote keys to open the matching copies through Gyro and Atlas and checks which file changed after tagging and Undo. Keep the chosen port free.

### Connect Gyro to OpenAI

On a TV, press **Left** in Gyro outside the text field and History. Use Down to reach **Use OpenAI project key** and press Select. Up and Down move between the key field, connection button and Cancel. Back clears an unfinished key and closes the panel. When models appear, the first one has focus. Move through the list and press Select to connect. Moving down past the last model reaches Cancel. Connecting a project opens a blank conversation. History lists titles. Choose one to read its messages locally.

**Device trial.** In Gyro choose **Connect AI → Use OpenAI project key**. Only use a separate project key intended for this device. The prefix check cannot verify who owns the project. Anyone at the screen can use that connection while it is active. Project usage can incur charges. Approve each message and review whether to include recent history. Leaving Gyro or five minutes of inactivity ends the connection. The key stays in memory. Conversations remain in the current Home profile. Device mode excludes personal ChatGPT sign-in and hosted file tools. A keyboard is useful for setup. Real provider and household trials remain outstanding.

The device starts each sharing prompt on **Cancel**. Use Up to choose **Share recent messages and send** or **Send as new conversation**. The latter sends just the new question. Press **Back** to dismiss the prompt without sending. During a reply, Back stops it and restores the last complete message. From Chat, Back returns to Focus. Leaving Gyro disconnects the project. If access expires during a reply, Home clears the screen. Reconnect and choose the saved conversation again. Sharing history needs fresh approval.

Moving a conversation to Trash returns the shared screen to a blank chat. At 100 active conversations, Home asks you to make room before sending a new conversation to the model. You can continue an existing conversation.

**Offline device check for developers**

Use a separate build directory, disposable install prefix and the normal Home service kit. Configure Qt Release with `-DHOME_DEVICE=ON -DHOME_SERVICE=ON -DHOME_PROJECT_CHECK=ON` using the repository sources without provider registrations. Keep the checkout available. This dedicated executable accepts only the isolated chat check outside a TV session. Never distribute it or reuse its build directory for a release.

Block external traffic and leave loopback available. From an empty working directory, run `python3 /path/to/apps/home-desktop/tests/local-chat.py "/path/to/test-executable" --lmstudio` with port 1234 free. Repeat with `--reduce-motion` after the port clears. Require the final message about restarting Home offline and recovering the exact conversation. A normal local chat pass alone does not cover this check.

The [project fixture](tests/project-provider.cjs) replaces HTTPS in memory before the packaged service loads. The [Qt check](tests/ProjectChatCheck.inc) uses remote key events and the private service connection. It covers leaving setup, a rejected key, Stop, sending just one question, moving a conversation to Trash and leaving Gyro. It advances the test service clock during a reply and checks that reconnecting restores only the last complete exchange. It then stops the service mid-reply and reopens the chat offline. Both providers are simulated. Real account approval, connectivity and hardware remain separate tests.

**Desktop sign-in**

Use a private desktop profile. The device session, paired devices and browser do not receive your personal desktop connection. The account choices are available in the free open-source desktop build with the Home service. Use `--ai-local-only` to hide and block online models, or `--ai-off` to disable all models.

1. Open **Gyro → Connect AI**. Choose **ChatGPT plan** to use an [eligible ChatGPT plan](https://developers.openai.com/siwc/token-sharing-open-source). Choose a saved registration or add an account, then **Continue with ChatGPT**. Approve plan use in the system browser, return to Home and choose a model. Account sign-in alone cannot authorize inference. **Manage usage** opens ChatGPT settings.
2. Alternatively choose **OpenAI API key** and enter your personal key into the masked field. API charges are separate. The list filters likely text models and the API decides which support chat. Home never switches accounts, providers or billing methods after an error.
3. Start a new conversation. For an existing topic, either **Send as new conversation** or **Share recent messages and send**. The second choice authorizes recent context from that topic for this connection. Each request includes Gyro’s instructions, your message and up to 12 recent exchanges within 24,000 bytes. The app sends these directly to OpenAI with Responses storage disabled. ChatGPT conversations are not imported. Local search results, files, tags and transfer receipts stay out of model requests. Anything you type or paste into chat can be sent.
4. Choose the active provider and **Disconnect account** to end access. ChatGPT disconnect attempts remote revocation. If that cannot be confirmed, remove access in ChatGPT settings. Closing Home clears temporary credentials. Sign in again or re-enter a key next time.

This preview remembers registration IDs, verified identity and a label including the verified email when available in this profile. Conversations remain in local Home history after disconnect. Anyone using the same computer profile could see them. Access tokens, refresh tokens and API keys stay in memory. ChatGPT renewal happens only when you deliberately send another message. Automatic tagging and background jobs cannot spend this connection.

### Save an answer in Library

1. In **Library → Options → Gyro in Library**, allow **Search and drafts**. Finish any active import.
2. In Gyro, open a conversation with a completed answer and select the active model. Under **Save answer as**, choose **Note**, **PDF** or **PowerPoint**. Review and create the Note in Files, or enter a short name and choose **Save to Library** for a document.
3. Find the result in Library. Export the original from Files to use it elsewhere. Each save creates a separate item. Later conversation changes leave that copy alone.

Home formats the last answer locally with no further model call. This works with local and cloud answers up to 12,000 UTF-16 units. Short Markdown headings help organize sections. PDFs are limited to 2 MiB and editable PowerPoint decks to 128 slides.

**Optional OpenAI files.** With an API key on a private desktop, select **Allow files for next message** to authorize [hosted Code Interpreter](https://developers.openai.com/api/docs/guides/tools-code-interpreter) for one turn. Extra charges may apply. Review the returned names and choose **Save to Library** individually before sending again, changing topics or disconnecting. Unsaved offers expire. A provider may return no usable files. [ChatGPT plan access](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations) does not enable this tool.

Home accepts up to eight file references with simple names and a single supported extension. PNG, JPEG, WebP, MP4, MOV, WebM, PDF, PPTX, DOCX and XLSX originals are limited to 128 MiB each. Saving a format does not guarantee that a model can generate it or that Home has a player or editor for it. Treat downloaded documents as untrusted.

For an offline rehearsal, run `python3 /absolute/path/to/apps/home-desktop/tests/local-chat.py "/absolute/path/to/executable" --lmstudio --reply-files --screenshots` in an empty disposable directory with port 1234 free. The synthetic chat supplies one answer. The installed application saves and exports `Crux Garden.pdf` and `Crux Garden.pptx`. Never reuse an occupied model endpoint.

### Test a TV remote

For the G20S Pro Plus trial, plug the supplied 2.4 GHz receiver into the
computer. Start with the air mouse off. Verify arrows move focus, OK opens
the selection and Back returns to it in Atlas and Files. Check that the
first press after idle only wakes Home. Then try pointer mode and clicks.
Record which buttons the desktop or TV session intercepts before considering
a device mapping. Avoid testing Power until the session is safe to shut down.

With audio or video open, check Play/Pause and, where present, separate
Play, Pause and Stop buttons. Stop should leave the reader open. Left and
Right or dedicated Rewind and Fast Forward keys seek ten seconds on seekable
files. Press Down from Play to focus the timeline. OK pauses or resumes
without moving focus. Check that Back restores the selection.

Voice is unverified. On a Linux test desktop compare the audio input list
before and after plugging in the receiver and while holding the mic button.
Check the input meter locally and verify release stops capture before any
Gyro integration. A voice key alone does not establish a usable microphone.
Do not enable background listening.

### Reading imported documents

After Migrate copies an original, select it in **Files** and choose **Open**. Reading works offline with AI off. **Back** returns to the selection. No edits are made to the original. If the preview is incomplete or unavailable, choose **Export copy** to use another reader.

- **PDF on macOS and Fedora.** Use **Left** and **Right** to change pages. Press **Down** to fit the page to the width of the screen, then **Down** or **Up** to scroll. Press **Up** at the top to see the whole page again. **Back** returns to the selected file or Gyro conversation. Encrypted files, extreme page shapes and files over 32 MiB are unsupported. Windows PDF viewing is pending.
- **Word, Excel and PowerPoint** (.docx, .xlsx, .pptx) and **OpenDocument** (.odt, .ods, .odp). The preview extracts readable text and saved cell values. Layout, images, charts and recalculation are outside its scope. Old .doc, .xls and .ppt files need another reader. The limit is 8 MiB per package with additional limits on expanded content. Long previews are marked as shortened.
- **Plain text, Markdown, CSV and source code.** Read UTF-8 files up to 128 KiB as plain text.

In a text preview in Files or Gyro, use **Up** and **Down** to scroll. A keyboard also supports **Page Up**, **Page Down**, **Home** and **End**. **Back** or **Escape** closes the preview, including an error message. Each file opens at the top. If the shelf changes while you read, reopen the file to check access again.

For a cloud-native document, first export a supported file such as PDF or DOCX. A shortcut alone contains no document to preview.

### Opening media

The [offline reader check](../../os/poc/README.md#check-the-installed-runtime) exercises import, source removal, photo display, audio decoding and Back in an isolated Home. The [muted playback suite](tests/tst_homemedia.qml) also checks seek, pause, resume, error recovery and video on the selected Qt backend. Generated samples passed on macOS arm64 with Qt 6.9.3 and the FFmpeg backend. Fedora and hardware playback still need verification.

In Files, choose **Open** on an imported original. Use **Play**, pause or jump ten seconds with **Left** or **Right**. Use **Page Up** or **Page Down** to jump one minute backward or forward without changing the play state. Remote **Back** or **Escape** returns to the selected file, even when a photo or video fails to open. The local service checks the original and prepares a private temporary copy. Allow free space for that copy. Closing the reader releases it.

| Original | Preview limits |
| --- | --- |
| JPEG, PNG and still WebP (WebP checked on macOS and packaged for Fedora) | 16 MiB, 20 million pixels, at most 8,192 pixels per side |
| Still HEIC and HEIF on macOS | 16 MiB, 50 million pixels, at most 8,192 pixels per side |
| MP3, AAC, M4A, FLAC, WAV, Opus and Ogg audio (.ogg or .oga with Vorbis or Opus) | 128 MiB |
| MP4, MOV, WebM and MKV | 128 MiB |

These limits apply to preview. An imported video over 128 MiB can still be stored and exported. If the player finds sound without a picture, Home tells you that only audio is available. Use **Export copy** for an external player when the source is too large or unsupported.

The Qt FFmpeg backend on Mac decoded both generated VP9 WebM and H.264 MP4 after source removal. The native Mac backend rejected the test MKV and WebM files. Check the actual device and codec separately. Large movies still need a separate playback check.

If a video contains subtitles, press **Up** from Play and move **Right** to **Subtitles** (or **CC** on a small screen). The first step right from Back still reaches the subtitles when paused. **Start over** comes after subtitles. Press **Select** on the subtitle control to cycle through tracks and Off. Press **Down** to return to Play. Each video starts with subtitles off. Home uses the tracks inside the video. The player does not fetch subtitles or open separate subtitle files.

Reopening a seekable audio or video file restores the saved position and waits for **Resume**. **Start over**, Stop and reaching the end clear the position. Home keeps up to 128 positions locally per profile, keyed to the item and verified version. During playback it saves about every 15 seconds and flushes on pause or close. Private Atlas skips playback history.

For an isolated playback check on a development Mac, set `QT_HOST` to the Qt installation, install FFmpeg with x264, VP9, MP3, Opus and Vorbis encoders and run [check-playback](tests/check-playback) with the output directory of `apps/home-desktop/source-kit`. It creates short silent videos and two subtitle tracks in a temporary directory and runs the Qt tests under Basic and Fusion.

### Games and local libraries

This is branch work. The current team downloads predate these controls.

- Open **Apps → Games**. Choose **GOG Store** to browse or **My GOG games** for your purchases. On desktop select **Open in browser**. On TV scan the QR code with your phone. If the code is cut off, press Right or OK to see the whole code. Down shows the address. Left returns to the launcher. These are public web addresses. Sign in to GOG on your own device. To keep a game, [download the offline installer](https://support.gog.com/hc/en-us/articles/360003934757-How-to-download-the-backup-installers-or-bonus-content-for-my-GOG-games) on a compatible computer. Keep all its parts together.
- On desktop, choose **Heroic** for GOG games, **Steam** for your Steam library or **RetroArch** for your own games and emulator cores. Home looks in standard installation locations. If missing, visit the launcher's website, then use **Try again** after installing. Custom locations, portable copies and per-user Flatpaks may go undetected. Sign-in, installation and compatibility belong to the launcher. Home does not run an imported installer.
- On desktop, open **Films** or **Music** and choose **Jellyfin**, or **Books** and choose **Kiwix**. Start the matching server on this computer first. Home checks Jellyfin on port 8096 and Kiwix Serve on 8080 at the default paths. Choose **Open in browser** to use the server's own library. Opening the server shares no Garden files. Switch back to Home and press **Back** to return to the collection.
- With Gyro configured, “Open GOG” and “Open games” bring up Games. Only you can open a site or launcher from there. When Home has focus on Crux Garden OS, navigate with the D-pad or left stick on a supported Linux gamepad. Return the stick to center between moves. The bottom face button confirms, the right face button goes back, and Start or Guide returns from Games to Home. Test these bindings on your controller. Only Guide also works when a supported TV client has focus.

#### From the couch

If you press **Back** while Steam or Heroic is refreshing, open Games and scan again. Home remembers which game you were viewing. If the game is gone, choose another title.

If Files becomes unavailable while **Back up installers** is selected in GOG, the remote moves to the status row. You can leave the panel or wait for Files to return and select **Back up installers** again.

If Home loses access while you review an installation, the review closes. Once the connection returns, select the app again, check the download details and choose **Install** if you still want it.

If Steam or Heroic is still finding your games, you can browse another launcher and come back. Home reselects the game you left when it appears. If it stays missing, choose a game before pressing Play.

To leave the Games panel with a TV remote, move to **Back**, press Left to select **Home**, then press OK. This drops an unconfirmed request. An installation already underway or a running game can continue. Once the game itself has focus, use the **Guide** button or exit the game and launcher.

If the app finishes installing while you are reviewing the request, Home shows the result. Press Down to choose **Open** or **Check again**, then OK. Pressing OK again on the result alone does nothing.

If Steam or Heroic needs repair or reinstallation, you can use the remote to return Home while you wait. Afterward, open Games, check the launcher again and scan for games. Home looks for the game you selected by ID, even if two titles have the same name. If it’s gone, select another game before pressing OK. Each install still needs owner approval and confirmation.

On a short screen, check the app name and countdown above **Cancel** after owner approval. Wait for **Down for Install**. Press Down, check the selected app, then press OK to install it. Approval alone leaves **Cancel** selected.

This is a TV trial. To set up a gamepad on the OS, open **Settings → Bluetooth** with a remote, keyboard or USB controller. Put the new controller in pairing mode, select **Scan**, choose its name and confirm **Pair**. For the standalone app, use your computer’s Bluetooth settings.

Before playing, choose **Test buttons** on the Bluetooth screen. A check mark shows each button Home recognizes. You can test a USB controller here too. Test Guide before relying on it to get back from a game. Press Back twice on the controller to finish.

If the app is missing, move down from **Check again** to **Owner setup**. With a keyboard, press **Ctrl+Alt+F2** and sign in as administrator. Type **tvsetup** and follow the [owner instructions](../../os/poc/README.md#optional-game-and-media-clients-on-tv). Verify the client independently. If the shortcut is missing, use `sudo crux-approve-client` and remember to sign out. Press **Ctrl+Alt+F1** to return to the TV. Return to the guide with **Check approval** focused. Home looks for the owner’s approval automatically for up to three minutes while the guide is active. Look beside **Check approval** for the result. If automatic checks end, select **Check approval** for a manual check. Choose **Install** and confirm with the D-pad and OK before the countdown ends. Checking again never adds time. If time runs out, ask the owner for a fresh approval. Back leaves an accepted install running. You can use another installed launcher while you wait. If the launcher disappears or is incomplete during a scan or launch, the old games list clears. Choose **Check again** or go back. Only a missing launcher offers **Owner setup**. The next time you open the Games list, Home returns to the installing launcher if it is still listed and checks its status, even if you browsed another row before leaving. Resuming a running game preserves that return point. Select **Open** to launch or **Check again** if installation could not be confirmed.

After returning from a running game, try **Resume** directly from Home. Exit the game and open **Games** again. Check that the same launcher and title return. If the title disappeared, choose another game explicitly.

Games, accounts and server libraries are separate from the OS. The TV account is shared. Anyone using this TV may be able to use a signed-in account. Use purchase controls in the provider and sign out when appropriate.

- **GOG.** Choose **Apps → Games → Heroic → Open Heroic**. Sign in to GOG in Heroic and install a compatible game there. Quit Heroic completely. Choose **Show installed games**, highlight the title and press **OK**. Buying a game or backing up its installer does not install it. The GOG QR codes are optional shortcuts for shopping on a phone.
- **Steam and RetroArch.** Choose a launcher in Games. Steam opens in controller mode. **Show installed games** checks its default library. For RetroArch, choose a core and load a game already available to that app. Use games you have permission to play.
- **Films and Music.** In the Jellyfin panel, **Back** returns to the shelf and **Home** leaves the shelf. Open an imported item to play it directly. For a Jellyfin library, press **Up** from the first row, choose **Jellyfin** and connect to your server inside that app. This does not share any Home files.
- **Books.** Press **Up** from the first row, then choose **Kiwix**. With an [offline Wikipedia server](#offline-wikipedia) already running, press **OK** in the empty field for letters, use the D-pad and OK to type, then **Back** and **OK** to search. Back returns from the article to results, then to Books.

Inside Home, use the D-pad to navigate, OK to select and Back to return. In the installed games list, use the left or right shoulder button to move up or down three games at a time. Press **OK** to play the highlighted game. In Home’s audio and video player, the same buttons jump back or forward one minute. [Test the buttons](../../os/poc/README.md#pair-a-controller) in Settings. Inside an external app, use that app’s controls.

After returning, you can move up to **Back** while the client or library is still responding. If the game exits before you press OK, **Back** stays selected.

**To come back without quitting** on the test OS, press the gamepad’s **Guide** button while playing. Choose **Resume** to switch back, or **Back** to browse Home. On the Home screen, press Guide when the Resume button is visible. You can also reopen Games, Films or Music and choose Resume. Quit the first launcher completely before starting another.

Switching windows does not save or pause your game. Some launchers may also react to Guide or require a keyboard for setup. If Guide is unavailable, save and fully quit the game and launcher to return. A TV remote’s Home button may control the TV itself. These controls still need tests with real games and TVs.

#### Game libraries and backups

**Keep a GOG game.** Choose **My GOG games → Back up installers** or **Migrate → GOG installers**. Select a folder containing one Windows installer with any matching numbered parts (for example `setup.exe`, `setup-1.bin`, `setup-2.bin`), or a single `.sh`, `.pkg` or `.dmg`. Keep extras in separate folders. The limit is 128 files per set. Compare the count against GOG before confirming. Home can detect a gap in numbered parts but cannot know if the last part is missing. To recover the files, open the backup folder's menu in **Library → Restore GOG backup** and choose a destination. Home creates a new folder and verifies each copy against the stored hashes. This checks preservation. It cannot establish publisher authenticity or compatibility.

**Use your Heroic library on desktop.** Refresh your GOG library in Heroic, then open **Games → Heroic → Show my GOG games**. Find a title and choose **Install in Heroic** or **Play in Heroic**. Heroic handles the request. The list comes from Heroic's local cache and can be out of date. Installed games and installer backups are independent.

**Play an installed Steam game on desktop.** Choose **Games → Steam → Show installed games**. Search for a title, choose it and press **Play in Steam**. Home checks the installation again before handing the numeric ID to Steam. This list covers complete installations in the default Steam library and can include utilities. Open Steam for additional drives or downloads.

**Make a separate copy only when needed.** For ongoing access use [live media libraries](#live-media-libraries). In Files, select original audio or video files and choose **Copy for Jellyfin**. You can copy up to 128 files at once, including subtitles. Pick a destination with room for a second copy. Add the new Music and Videos subfolders to Jellyfin as Music and Home Videos and Photos, respectively. Check server read permissions, who can see each library and whether metadata lookups are enabled. Only the selected files are copied. Future imports, edits and deletions do not carry over.

**Include subtitles.** Select the video and the subtitle files together in the same folder. For `Glade.mp4`, examples include `Glade.srt`, `Glade.eng.srt` and `Glade.fr.forced.vtt`. Use UTF-8 SRT or WebVTT up to 4 MiB per track. A language code of two or three letters and a forced or SDH label are optional. If two videos could match, copy each video with its tracks separately. Selecting a video alone leaves its separate subtitles behind.

#### Offline Wikipedia

**Look up an article offline.** On desktop, install Kiwix Serve separately. In **Gyro → Wikipedia → Set up**, choose a local indexed ZIM file or select a mounted archive on macOS, then **Start archive**. Home looks for an installed executable in [known locations](garden-view/KiwixServe.h). It starts the server only for this session on a local port. Other users on the same computer could read the archive. Stop it or close Wikipedia to end the process Home started.

**On Crux Garden OS.** After the owner [adds an edition](../../os/poc/README.md#offline-wikipedia-on-the-tv), open **Books → Kiwix → Set up** with the remote. Pick the edition and confirm **Start archive**. Home serves just that edition on this TV. Closing Wikipedia stops the server Home started.

**Existing server.** Start Kiwix Serve locally with an indexed Wikipedia archive, for example `kiwix-serve -i 127.0.0.1 -p 8080 --blockexternal path/to/wikipedia.zim`. In Gyro choose **Wikipedia** or enter “Gyro, search Wikipedia for bioluminescence.” Search works with AI off. The query goes to the local service and results stay outside the conversation. Select a result to read the text in Home on desktop or TV. Back returns to the same result. The reader skips illustrations and tables and limits input to 2 MiB and output to 512 text blocks. Desktop also offers **Open in browser**. Supply your own archive and server.

When Kiwix lists several indexed Wikipedia archives, choose **Editions** after a search to run the same words against a different language or topic. The dialog remembers your choice while open. Editing clears the old results without sending keystrokes. Closing the dialog resets the choice. Home considers the first 24 catalog entries for Wikipedia and starts with the most recent indexed English edition when present. If the chosen archive disappears, Home asks you to search again.

#### Live media libraries

**Preview matches** checks the selected types before you grant access. Cancel the check at any time. A preview neither shares the files nor starts a player. Use **Check shared files** to see current counts after granting access. Jellyfin needs its own scheduled or manual library scan to refresh the catalog.

1. Open the folder you want to share in **Library → More actions → Library access**. Choose a destination and the types you want it to see, then confirm. Jellyfin and Other player accept Music and Videos. For Jellyfin you can also select **Subtitles** after selecting Videos. Home includes UTF-8 SRT and WebVTT tracks up to 1 MiB that match just one video in the same folder. This includes subfolders and future imports. Each destination gets one independent folder. For a more selective library, start with an empty folder.
2. For Jellyfin, Kiwix or RetroArch on macOS, choose **Mount folder** and copy the folder path. Home remembers the mount for the next launch. On other desktop systems use a read-only WebDAV mount with the private address on the same computer. A compatible player can also read its own WebDAV address directly.
3. Give the Jellyfin server access to the mounted Music and Videos subfolders. Choose **Music** and **Home Videos and Photos** respectively. Check viewer access, disable third-party lookups for personal footage and enable scheduled scans. Keep Home open while scanning or playing. [Jellyfin storage guidance](https://jellyfin.org/docs/general/administration/storage/) explains why scanning an unavailable mount can remove entries.
4. Choose **Import files here**, drop files into that folder, or move existing originals there. The virtual library updates automatically. Run a Jellyfin scan to see changes immediately. Moving items out or using Trash removes access. Restore brings them back. **Stop sharing** disconnects that destination without deleting originals.

**Kiwix** shares single-file ZIM editions in **Archives**. Open an edition in Kiwix or supply its mounted path to Kiwix Serve for Gyro searches. Load newly added editions in the server when ready.

**RetroArch** shares uncompressed iNES 1.0, Game Boy and Game Boy Color files in **Games**. On macOS, mount the Games folder, open **Games → RetroArch**, choose a supported game and installed core, then confirm **Play in RetroArch**. You can also choose **Load Content** in RetroArch and use a compatible core on any supported desktop. Rescan to update playlists. Home checks header fields and sizes. It does not install cores, provide games or guarantee compatibility.

The private address grants read access to anyone who has it on this computer. Keep it out of chat and screenshots. Player caches, thumbnails and transcodes can still use disk space. The [type registry](garden-view/media-types.cjs) covers WAV, MP3, AAC, M4A, FLAC, Ogg audio, Opus, MP4, MOV, MKV and WebM. Artwork and unmatched subtitles stay private. The desktop trial does not install Jellyfin or enable a TV or network share.

**Repeat the integration check on a Mac.** Use a built Home runtime with Node 22, FFmpeg with libx264 and Docker Desktop. Preload the test image, then run from the repository root.

```sh
docker pull jellyfin/jellyfin@sha256:fea863d0cd9ec445985d9c75fc6ed64e38a1d2766cf0c250a33d553f4fc1b771
HOME_RUNTIME=/absolute/path/to/kit/runtime node apps/home-desktop/tests/jellyfin-live.cjs
```

The [test](tests/jellyfin-live.cjs) generates its own media, mounts a temporary profile, restarts Home and runs a disposable local server with external networking disabled. It needs no account or personal library.

To exercise the [live archive check](tests/kiwix-live.cjs) on macOS, set `HOME_RUNTIME` to the built runtime, `KIWIX_SERVE` to the absolute path to Kiwix Serve and `KIWIX_ARCHIVE` to the indexed English Wikipedia Knots ZIM. Run `node apps/home-desktop/tests/kiwix-live.cjs`. It searches for Bowline from the mounted edition and checks bytes on an independent Games mount using synthetic data.

For a local service build, run `cmake --build build --target check-companions` to exercise desktop discovery and local protocol fixtures. Run the Home executable with `--check-home-navigation --check-companions --ai-off --silent` to check the installed scene in a temporary profile. The check suppresses external launches and discovery. On Linux device builds, the [scene check](tests/CompanionCheck.inc) sends synthetic controller events through the active window, including the GOG review confirmation. The [OS build](../../os/poc/compile) runs it with a temporary profile. Physical controller discovery and input permissions still need a hardware check. Add `--screenshots` to capture the current version in a scratch directory.

### Gyro in Library

Choose **••• → Gyro in Library** in the Files toolbar. **Off** disables
Gyro shortcuts, closes Gyro’s file preview and cancels pending opens.
The conversation stays open. After restoring access, search again to open
a file. **Search only** permits searches and read-only previews.
**Search and drafts** also opens a form for a new note or Garden. This is
the default for the single-owner preview. Review the title and contents,
then choose **Create** to save at the root. Cancel discards the draft.
Your choice persists in this Files profile. Direct use of Files stays available.

Launch with `--ai-off` or `--gyro-files-read-only` to limit the Files
service for that session. The service uses the more restrictive of the
launch limit and saved preference. The shortcut handler accepts text only
and returns a UI action or a refusal without any file listing or contents.
A draft requires a separate confirmation from the trusted desktop. The
owner checks the permission again and consumes the proposal once. The
private desktop protocol also carries manual operations and must stay
inaccessible to models and remote clients. This tests the Files boundary
in a local demo. Household identity and system-wide AI controls remain open.

### Recovery in the Files preview

Move, Trash, restore and subtree copy run through the existing local API
transaction. Copied Cruxes get new identities and independent content heads.
The source and copy can share immutable bytes. Initial layout is captured
with each new record so an interrupted copy cannot leave half a tree or
lose layout between writes. Undo and Redo use the same transaction boundary.

If you see **Home is still opening**, give it time to finish checking your
files. **Retry** waits for the same service. If that service exits, press
**Retry** again to reopen Home. Use Select on a TV remote or Return on a keyboard.

If the Files service stops in desktop Home, keep the app open. Go back and
choose **Retry**. If you were writing a Note, check the original first.
In the folder where you want a copy, choose **Add → Recover note**.
Review the text and choose **Save a copy** or confirm **Discard draft**.
Recovery needs access to the original Note or folder. If the library changes
during review, the editor closes and keeps your edits in memory. Choose
**Recover note** again to check access. If someone moved the original to
Trash, restore it first. A second service interruption also keeps your edits
as long as you leave Home open. Quitting or restarting the app loses them.

For other actions, check the destination and Trash before trying again. The database
may have committed the entire group before Home got the reply. Home reads
the saved state and never automatically resends the operation. A fresh
session rejects requests from an earlier snapshot. A new Copy after
reopening is an intentional new operation and can create another copy.
Undo and Redo are limited to the current session.

The owner tests interrupt a disposable child process during Move, Trash,
Undo and Copy, then reopen the database and compare all rows. They also
terminate the owner immediately after committing a grouped copy, move or
trash operation. The tests reopen the profile, replay the original request
and export a binary file after removing its source. A separate test damages
a source blob in a disposable profile and checks that a failed copy adds
nothing to the Garden or Trash. Unreferenced immutable objects
can remain on disk after rollback. Physical power loss, storage exhaustion
and collection of unused objects still require testing. Migrate uses the
separate checkpoints described below.

### Search in Atlas and Files

In desktop Atlas, type to preview results. **Enter** adds one search to the current trail and moves focus to the first result. Open a result separately. Back and Forward restore the request, scope and focused row when available. Typed fragments stay out of the trail.

Use **All** to switch to **Here**, or choose the named location in the filter menu. **Here** searches inside the current container and its descendants. From a file it starts in the containing folder. Links to other places do not expand this scope. **All** means everywhere the current profile can access on this Home, including items outside the loaded graph. The rail groups results by match reason and location.

Choose **Meta** on a result to see **Matched**. For example, `1986 type:png` shows **Title + type**. A file named `Summer.png` modified that year can match `year:1986 type:png` instead, with **Modified + type**. **Contents** means the phrase was found in the text, which can extend beyond the visible excerpt. Selecting something outside the current results clears the explanation.

In Files, a date search such as `year:2002` can show the first 96 items while the pager says **Counting…**. Next is available as soon as the owner confirms another match. Change the filter at any time. The total appears without moving the selected item. This applies to global date ranges in the default order. Back still checks the saved item against the complete result.

Use the filter button beside the search field. The same text can combine several filters. Use `#field-notes` by itself in Atlas to explore a tag as a graph.

- `type:folder`, `type:note`, `type:file` or an extension such as `type:csv` narrows the results.
- `1986` searches titles. In filters, choose **Modified in 1986** for `year:1986` or **Captured in 1986** for `captured:1986`. Choose **Title contains 1986** to switch back.
- `captured:2021 year:2023` finds photos and videos taken in 2021 and modified in 2023. Capture uses the recorded date shown in **Meta**, in local time. Home can recover this date from a matching Google Photos export metadata file. Items without a recorded capture date stay out of the results. The search works offline after you remove the export.
- `after:2026-01-01 before:2026-02-01` covers January in local time. The first date is inclusive. The second is exclusive. Use the imported modification date when available and the record update otherwise.
- `type:md #field-notes text:garden` searches inside tagged Markdown files. Put `text:` last. Everything after it is one literal phrase, ignoring case.

Content search covers notes and readable UTF-8 originals up to 128 KiB. The first scan reads verified content in short batches. Narrow the search first for faster results. A session cache holds up to 32 MiB of derived text and checks each current content root on reuse. Clearing the field stops requesting new batches. Files can select a page of siblings and move or copy them to a folder outside the page. In large libraries Back and Forward use the focused file ID to return to the right page in the current sort and filter. The previous offset is a fallback when the file and its recorded neighbors are gone.

### Review imported files with Gyro

In a configured Home, connect a trusted local model in Gyro and allow
draft suggestions in Files. Import files in the native app.
After the copy finishes, open **Migrate → Transfer history**, choose the
verified batch, then **Organize with Gyro**. This works with local imports
and reviewed cloud copies. AI Off still allows the import.

If you stopped a local import, choose **Organize verified copies** in its
receipt. This also works for downloaded exports after you unplug the drive.
Only files Home verified before closing the transfer are eligible. Stopping
a transfer never sends filenames to a model.

Larger transfers have pages of up to eight files. **Previous** and **Next**
change pages without contacting the model. Counts and undo apply to the
page you are viewing. Return to a page to continue reviewing it.

1. Check the displayed filename. **Skip this file** records a decision
   without contacting the model. **Suggest tags** sends the filename to
   the selected local server. The server sees no folder path, file bytes,
   existing labels or previous conversation.
   To preview several files instead, choose **Review filenames together**.
   Check the exact names on this page and confirm the displayed count.
   Home sends one filename per request to your local server, up to eight.
   **Cancel** stops further requests. Nothing is tagged during the preview.
2. Review up to five new tags. Choose **Add tags to this file** or **Skip
   this file**. Each file needs a separate approval. Existing labels stay
   in place. **Discard suggestions** drops the remaining proposals without
   skipping those files. Use the normal tag editor for corrections.
3. Find the file by tag in Atlas. To undo an addition, reopen the transfer
   and check the last tagged filename. **Undo last tag addition** removes
   only that file’s unchanged additions. Later manual tag edits take priority.
4. When two or more files on the page qualify, choose **Review undo for
   this page** (or **Review undo for all files** on a single page). Check
   each filename and the exact tags to remove. **Keep tags** goes back.
   Confirm the file count to remove all listed additions together. A failed
   write leaves them all in place. Completed, skipped and undone decisions
   persist across restarts.

This first review is optional. It skips changed or inaccessible originals.
If a review expires, reopen the transfer and check the displayed filename
again. Leaving the review discards unused approvals. Lowering Files access
cancels pending model requests. The latest 100 receipts are retained.
Older receipts without an index, uncertain transfers, stopped provider
downloads and web uploads have no review control.
If Home cannot save its optional review index, the copy still completes.
Saved receipt JSON omits the private file bindings.
This review never moves files or calls a cloud model.

For a disposable installed check, add `--review-import` to the
[local chat fixture](#local-gyro-chat). It uses a generated Moonrise.png,
two synthetic chat turns and one separate filename request. The test
navigates the native transfer review, applies tags and undoes them.
Use `--review-pages` to import nine files, navigate forward, back and
preview eight names together, apply two, skip one and discard the rest.
Use remote keys to keep both sets of tags, reopen the list and undo both.
Then review Moonrise.png on page two, apply tags and undo that addition.
Add `--review-stopped` to either check to remove a final source file after
review, stop the import, remove the source folder and repeat the journey
using only the verified copies.

### Suggest tags for future OneDrive imports

Available only in builds with the experimental personal OneDrive source.
The default is off. Connect a local model and allow **Search and drafts**
in Files. Approve an import from the **Crux Garden** folder in OneDrive.

1. In **Migrate → Transfer history**, open **Organize with Gyro** for
   the verified copy. Choose **Suggest tags** and review the sample.
2. Choose **Future OneDrive imports**. Check the account code, the folder
   and the local model before choosing **Suggest on future imports**.
3. After a new approved import, open **Organize with Gyro** for that copy.
   An eligible page sends up to eight new filenames to that local model,
   one at a time. Review each suggestion before adding tags.
4. Choose **Stop tag suggestions** in Migrate to forget the rule, even
   offline with AI Off. Existing tags remain editable.

Only direct files count. The rule starts with the next transfer. It never
schedules a download or sends file contents. After restart, reconnect the
same source and model and verify the folder again. Cancelled or failed
pages require a manual retry. Changes and conflicts stay under manual review.

On a mixed page, Gyro suggests tags for new files first. Updated copies
and files whose tags you edited wait for **Suggest tags**, even if you
cleared their tags. If a copy conflicts or an original cannot be verified,
Home keeps the page manual. You can still review available copies individually.

### Bring an export to Home

In **Apps → Migrate**, use a folder already accessible on this computer. Extract any delivery archives first. Review the proposed copy and check **Transfer history** after importing. Source folders stay untouched.

On the experimental OS build, use a trusted FAT or exFAT USB drive dedicated to your exports. Keep the originals elsewhere until you verify the copy.

1. Choose **Find USB drive** in Migrate. Check the label and size, then select **Open read-only**. This makes the volume available to the TV session.
2. Go **Back to Migrate**. Choose a source below, then select the drive and folder. An already accessible folder also works through **This computer**. If a drive disappears, reconnect it and refresh.
3. Review the batch and approve the copy. If it pauses, **Reconnect USB drive** can open the original volume read-only. Go **Back to review** and choose **Resume**. If Home can’t verify the same folder after reconnecting, keep the completed copies and review the remaining originals in a new import.
4. Check **Transfer history**. When finished, return to **Find USB drive** and choose **Disconnect** on each volume you opened. Wait for confirmation before unplugging. If the session refuses access or cannot verify the volume, stop and check storage.

This flow still needs a physical Fedora test. System disks, encrypted volumes and drives requiring administrative approval are outside this preview.

Use **Up** and **Down** to select a folder, **Right** to enter it and **Left** to go up. **OK** reviews the selected folder. **Back** cancels. Check the proposed copy before importing.

| Choice | Select |
| --- | --- |
| Google Drive export | The extracted Drive folder inside Takeout. Export Google documents to real files first. |
| Google Photos Takeout | The extracted Google Photos folder with originals and any sidecars. |
| Dropbox | A downloaded folder. If Dropbox delivered a ZIP, extract it first. |
| OneDrive | A downloaded folder. Make cloud-only files available offline before copying the folder to a drive. |
| iCloud Drive | A fully downloaded folder. Wait for outstanding downloads before starting. |
| iCloud Photos | Exported originals in an ordinary folder outside the Photos library package. |

All six choices under **Downloaded folders** work with AI Off and without provider registrations. They make one-time copies. Check **Transfer history** for the source and verified count. For repeated checks of a locally synchronized folder, start with **Check for changes** instead. Home only sees the files that have reached that folder.

A downloaded folder does not sign in or watch an account. For **Choose split export**, extract each archive into a separate subfolder under one parent. Compare the number of parts with your delivery before continuing. Migrate can’t detect an archive you left out. Finish downloads, replace Drive shortcuts with exported documents and use original photos or videos. If a source disappears, restore the original folder before resuming. Check storage and folder visibility on the target OS before relying on removable media.

If a connected account signs out or expires, Home hides private review details and closes **Pending exports**. A copy can pause even after every file has downloaded.

If the progress bar filled just before sign-in ended, the last step may still be pending. Look for the completed transfer in **Transfer history**. If Home offers **Resume**, use it to check the saved files and finish the transfer.

- Choose **Resume later** to leave Files without losing progress. Reopen Files or Migrate when you’re ready. Sign back into the original account and folder, then choose **Resume**.
- To end the import offline, choose **Keep completed copies** and confirm **Stop import**. Open **Transfer history** to see how many remain. **Check local copies** reads the originals already in your Library. Keep your source if any are unreadable. The next review skips unchanged files.

If Home closes during a connected download, **Resume** rechecks finished originals and restarts the unfinished file from the beginning. Google documents converted for download may transfer again. If Home reports a damaged download, choose **Resume** again to fetch a fresh copy. Your files already in the Garden stay in place.

If Home runs out of space, free some space on this computer. Choose **Resume** if the download had started. If Home couldn't save your approval, review the files and approve the download again. You can also choose **Keep completed copies** while offline. Only files already verified in your Library count as completed.

### Dropbox on TV

Registered test builds use the public Dropbox application key supplied through `HOME_DROPBOX_APP_KEY` at compile time. No key hides this option. Use a developer registration for personal files with read-only account, metadata and content scopes. Never ship a user token or app secret.

1. In **Migrate**, choose **Connect Dropbox**. Scan the QR code with a phone, check the Dropbox domain and review permissions. This permits reads across the personal Dropbox account.
2. Enter the returned code on Home within five minutes. Cancel to discard the attempt.
3. **Review Dropbox**, check the proposed batch and approve before downloading. When finished, disconnect. Reconnect the same account to resume a paused copy after quitting.

The device session has no refresh grant or automatic checks. Tests used a simulated account. Production registration and physical scanning remain outstanding.

### Personal OneDrive on TV and desktop

This experimental source is hidden by default. A build with the Home service
can set `-DHOME_ONEDRIVE_CLIENT_ID=<public-application-uuid>`. The OS
[compile step](../../os/poc/compile) reads the same environment variable.
Use a public client registered for personal Microsoft accounts and
[device sign-in](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-device-code).
Never supply a secret or a user's grant at build time.

1. Place the files directly in a folder named **Crux Garden** at the top
   of a personal OneDrive. Subfolders are skipped.
2. In **Migrate → Personal OneDrive**, read the permission and choose
   **Connect OneDrive**. Microsoft grants read access to all your files
   through `Files.Read`. Home limits this import to that one folder.
   On your phone or computer, open the Microsoft address shown on the TV
   and enter the short code. Keep it private. Leaving the sign-in screen
   cancels a pending request. After you connect, choose **Disconnect OneDrive**
   to end the session.
3. Choose **Review OneDrive**. Check the file names, download size,
   available space and any pending exports. Approve the batch to download.
   Repeat for further pages. Files without a provider SHA-1 digest and
   unsupported entries may need a separate export. Microsoft documents
   [which hashes are available](https://learn.microsoft.com/en-us/graph/api/resources/hashes?view=graph-rest-1.0).
4. Reopen the local copy offline or review the folder again for new files.
   Reconnect to the same account after expiry or restart. Disconnect ends
   this Home session. Copies remain in Library. Home hides the filenames
   in an unfinished review until it verifies the original account and folder.
   If the folder has been replaced, cancel and review the new folder.

The preview requires manual review. It runs with AI Off and never writes
back to OneDrive. [Owner tests](garden-view/onedrive-home.test.cjs) use an
[in-memory provider](../../tools/home-runtime/onedrive-fixture.cjs).
Microsoft accounts, real download hosts and TV hardware still need testing.
See [the review decision](../../docs/adr/0107-home-cloud-review.md#personal-onedrive-on-tv-and-desktop).

### Check TV sign-in offline

Use the repository sources, the normal Home service kit, a fresh Qt Release
build directory and a disposable install prefix. Set `-DHOME_DEVICE=ON`,
`-DHOME_SERVICE=ON` and `-DHOME_MIGRATE_CHECK=ON`. Leave both provider IDs
unset. Keep the checkout available and block external traffic while allowing
loopback. Never distribute this test build.

Run the installed executable with
`--check-home-navigation --check-migrate-connections --ai-off --silent`.
Repeat with `--reduce-motion`. Expect separate Dropbox and OneDrive success
messages. The [Qt check](tests/MigrateConnectionCheck.inc) uses the packaged
service and [simulated replies](tests/migrate-provider.cjs). It leaves a
sign-in during a pending request, checks that private codes disappear and
tries a different account on a locked OneDrive review.

Each provider starts with one generated file. After approval, the check stops the
service when eight bytes have reached disk. The new service must hide the
name and disable Resume until the original account reconnects. It also
leaves with **Resume later**, reopens Files and tries a different OneDrive
account. Holding OK must leave the transfer
paused. Pressing OK again on Resume downloads a fresh copy. A second scan
must keep its ID and download nothing. After disconnect, the check restarts
the service again, refuses all provider requests and reads both files from
Home. Back clears the text. Verify real phone approval and QR scanning
separately with registered test builds.

The Dropbox test also interrupts a second batch of 40 files after some
copies are verified. With the provider offline, the test presses Back,
Down and OK to stop. It checks the receipt for private details, verifies the local
copies, then reconnects and reviews the same batch. Only the missing files
should download. Each earlier copy must keep its original ID.

After the last file is saved, the test advances the service clock by five
hours. The expired Dropbox session must hide names and disable Resume before
the service saves a receipt. Signing into a different account on the same
screen must leave that review locked. The original account restores the
review and focuses Resume without starting it. After a restart, reconnect
and choose Resume.
The next review must count 40 unchanged files, with the same IDs and no
additional downloads.

### Migrate on desktop

Open **Apps → Migrate**. Choose a downloaded folder or unpack your export
first. Migrate reads your files locally and leaves the originals alone.

- **Choose export folder** for one extracted folder.
- **Choose split export** for several parts of one export. Unpack each
  part into its own folder, such as `01` and `02`, inside one empty parent
  folder. Select that parent. Include only folders from this export.
- **Check for changes** to revisit the same local folder. Make every file
  available offline first. The first check offers to copy everything,
  even files you imported another way. Select the same folder again to
  review additions and changes. Confirm to keep them in a separate
  numbered folder in Library. Your edits and earlier copies stay put.
  Missing files stay in Library. Files in Trash stay there.

When a file changes on a repeat folder check or in a connected account,
use **Previous** and **Next** to compare it with its most recent Library
copy. You'll see the current folder, filename and size. Files edited on
both sides appear first. Keeping both versions saves the incoming file in
a separate updates folder. Your local copy stays where you put it. If it
changes during review, cancel and check again.

Open **Source checks** in Migrate to see the last successful manual
review of a watched folder or connected account. After an interruption
or failure, **Check status** shows when it happened and how to retry.
Reconnect the same account to see its status after a restart. Reviewing
a source does not copy its files.

Open **Transfer history** in Migrate to review the last 100 batches on
this Home, including web drops and transfers you stopped. **Older** and
**Newer** move between receipts. **Save receipt** writes a summary to a
new JSON file without filenames, account details or sign-in information.
The counts describe what Home verified at the time. Keep your originals
until you’ve checked missing items and tested a restore.

For a completed export, the receipt also lists any dates without a matching
photo or video, conflicting date matches, unmatched playlist entries and
unreadable metadata files. You can check those counts after you unplug the
drive and restart Home. A photo can have more than one date file. These
counts describe the files that supplied the dates. Older receipts and
stopped transfers omit this summary.

To check a folder, Drive or Dropbox after disconnecting, open a recent
receipt and choose **Check local copies**. Home reads the linked versions
in Library, including earlier batches. It lists local edits, unreadable
copies, missing links and pending exports separately. **Stop check**
leaves everything untouched. Keep the original source and a separate
backup. This local check cannot tell you what you never imported.

Select a result group to review one copy at a time. **Show in Library**
selects that version in its current folder, even when other copies have
the same name. It leaves the file closed. If a result expires, reopen
Transfer history and run the check again.

Check the file and part counts against the download before you confirm.
Migrate can't detect a missing archive. It merges matching folders and
adds part numbers to clashing filenames, keeping even identical copies
separate. Part numbers follow folder name order. Atlas Meta shows the
part number for each file.

Google Photos exports can include a small JSON file with the date a photo
or video was taken. Migrate reports how many of these files have no matching
original and how many have conflicting matches. It counts playlist entries
separately. If a part is missing, choose **Cancel**, extract it into its own
folder alongside the others, then choose **Choose split export** again.
If you continue, Migrate keeps all the files and applies only dates with
one clear match. A warning alone cannot tell you which archive to download.

For single and split exports, if relative filenames and bytes match a Migrate
import in the same mode, choose **Done**. No second copy is added. Local
renames, moves and Trash stay intact. This checks a receipt, so use
**Export copy** to test an actual restore.

**A changed export copies the whole set again** if you confirm. Renaming
the part folders counts as a change. Published builds use downloaded
folders. The [Dropbox sign-in trial](../../docs/projects/home/import-readiness.md#dropbox-change-pages-in-an-isolated-home)
is opt-in for configured desktop builds. The [device trial](#dropbox-on-tv) has separate sign-in. It requires approval for each
batch and reconnecting after quitting. Use **Previous** and **Next** to
review affected paths. A moved file keeps its local name. If you put its
folder in Trash, Migrate also skips replacements at its new Dropbox path.
If documents need a separate export, **Cancel** leaves the batch pending.
Choose **Defer** to save their names locally and continue with the other
files. Reconnect to the same account and open **Pending exports** in
Migrate to review them. Check each export yourself before leaving Dropbox.
Home cannot yet match a manually exported document to its original.

For Google Drive, use **Choose export folder** with a downloaded,
extracted export. In the [configured desktop trial](../../docs/projects/home/import-readiness.md#google-drive-changes-in-an-isolated-home),
choose **Connect Google Drive**, finish in your browser and select
**Review Google Drive**. Check the export formats and size before approving
a batch. **Pending Drive exports** lists items that need separate attention.
Reopen Home and reconnect to the same account to resume. Verification used
simulated Google replies.

If Drive reports that a converted document exceeds 10 MB, review its
name. You can save it to **Pending Drive exports** and copy the rest,
or cancel the batch. Home waits for your choice before adding any files.
If an earlier copy is in Trash and more pages are coming, check any new
names carefully. The next page may reveal a move.

After the last page, select **Check Drive every 15 min** or **Check
Dropbox every 15 min** to watch for changes during this session.
Migrate shows when there’s something to review. You choose when to
copy. Stop checks at any time outside a review. Quitting or disconnecting
turns them off.

For local folders, **Check for changes** reads every file on each check. It skips previously
copied versions, including renames on the same drive. Replacing a file or
moving to a new drive may give it a new identity and create another copy.
Use a one-time import if the drive cannot identify files reliably.

To keep checking one folder, choose **Copy and watch**, or **Watch folder**
if there is nothing to copy. Home remembers the folder on this device. It
checks file metadata at startup and every 15 minutes while running. Checks
can wait during a transfer. By default you approve every batch.

#### Automatic copies from a trusted folder

After the first successful review, open **Migrate → Set up automatic copies**.
Check the folder name and choose **Turn on automatic copies**. Anyone who
can write to that folder can now add files to Library. This choice survives
restart. Use a dedicated, fully downloaded folder you trust.

Home waits for two matching checks, usually 15–30 minutes after a change.
It checks content and available space before copying, then verifies the
stored bytes. Each batch can add at most 100 files totaling 1 GiB. Larger
batches, conflicting local changes, missing originals and changed versions
need manual review. A file larger than 1 GiB anywhere in the folder, a hard
link or a nested drive also requires manual review. A partial download or a
disconnected drive keeps the check waiting. Home leaves the source alone.
It never mirrors deletions or adds tags automatically. Starting a copy
clears Files Undo and Redo.

Choose **Turn off automatic copies** to keep checking without copying,
even with the source unplugged. Check that Home confirms the change.
If interrupted, choose **Resume** or stop the batch and keep completed
copies. Review again before enabling future automatic copies. This option
does not connect to a cloud account or keep a provider signed in.

An incomplete download can trigger **Review changes** even when the only new item is a hidden placeholder. Finish downloading the source, then review again. If a reviewed original goes offline, restore the original before choosing **Resume**. Detection based on allocated blocks is best effort and unavailable on Windows.

Open **Migrate → Review changes** for a fresh content check and confirm
the copies you want to bring in as a batch. If the folder was replaced,
reconnect the original. **Stop watching** forgets the location and leaves
your files and import history in Library. No account sign-in is required.

For a different destination or a deliberate second copy, open a folder
in Files, then choose **+ → Import files** or **Import folder**. You can
also drop regular files from one folder into Files.
Review the destination and counts, then choose **Copy and verify**. Keep
the source connected. Folders containing files become Gardens. Files become
Cruxes with the original bytes. Checkpoints reserve identities and verify the
stored bytes before advancing. Starting the copy clears session Undo and Redo.
Nothing permanently empties Trash here.

Review and transfer run in the background. Browse Files and Atlas, search,
or preview an existing item. Choose the actions button on an existing Note
to edit it. A stale save is rejected. Wait for completion before changing
placement, adding items or reorganizing the library. The new
items appear after a pause, failure or completion. Reopen Files to see a
review or pause control after navigating away.

Choose **Pause** to stop during a long copy or at the next entry boundary.
Verification of an already published file can still finish.
Choose **Resume** to continue. If Home cannot find a reviewed original,
the paused transfer shows its relative name when available. Reconnect
the original folder and try again.

For a paused local import, choose **Remaining files** to see which originals
still need verification. Names and sizes come from the original review, so
you can check them while the drive is disconnected. A file may already be
in Files if the copy finished just before an interruption. **Back to review**
returns without changing progress.

**Keep completed copies** opens a
confirmation. **Back to review** preserves progress. **Stop import**
ends this job, keeps the copies in Files and clears private staging.
Back on a paused transfer opens the same choice. Back again returns
without stopping. Check **Transfer history** for verified and outstanding
counts. If the last copy could not be confirmed, keep its original and
check Files before trying another import.

After an interruption, reopen Files and choose **Resume**. The owner verifies
previous copies against their original location, identity and content, including
a copy saved just before the interruption. Only the remaining files need the
source. If storage fills, make room and retry.

If the source moved, restore the original folder at the original location
and choose **Resume**. Files checks each containing folder and the file
contents. A different folder with the same name can’t take its place.
Restoring the original bytes and modification time lets a rejected file
retry without overwriting anything. If the drive’s identity changed, the
original is unavailable, or a transfer started in an older preview without
folder checks, choose **Keep completed copies**. Review the destination,
then select only the remaining files for a new job. Starting a new job
reserves new identities.

Use test copies. Choose **Import folder** or drop one local folder. Review
the total and space estimate once. Home automatically groups the copies
into batches of up to 250,000 files and folders or 1 TiB, whichever comes
first. Each file can be up to 256 GiB. Keep the drive attached and leave
room for indexes and backups. Resume verifies earlier copies and reuses
matching blocks. After a space warning, free some space and retry the
same transfer.

**Import files** accepts up to 500 individual files from one directory
within 1 TiB. The existing limits still apply to exports, checked updates,
web uploads and recursive copies. Empty
folders, links, attributes, resource forks and permissions are outside this
preview. Folder import skips dot-prefixed entries before descending into them.
A skipped folder counts once. Individual files can be selected explicitly. Use a local
filesystem supporting hard links. Export refuses to overwrite. Open supports
[documents](#reading-imported-documents) and [media](#opening-media). Other imports retain their metadata. No project
execution, automatic editor integration, live folder watching, account sync or device transfer.
Notes are limited to 12,000 characters.

### Build and check

Use the [Home toolchain](../../tools/parity/README.md) on Apple silicon, Node
22.19.0, and the local API checkout at revision `849c39a` in `../api` with its
dependencies installed. From the monorepo root run

```sh
npm ci
npm run verify
(cd ../api && npm run build:local)
node --test apps/home-desktop/garden-view/file-owner.test.cjs
node apps/home-desktop/garden-view/check-owner.cjs ../api/build/local-runtime
out="$(mktemp -d)/view"
GARDEN_BUILD_OUTPUT="$out" npm run build:garden
export CMAKE_PREFIX_PATH="$QT_HOST"
apps/home-desktop/package-mac "$out/native" "$out/base"
apps/home-desktop/garden-view/package-files-mac   "$out/base/stage/Crux Garden Home.app" ../api/build/local-runtime "$out/preview"
open "$out/preview/Crux Garden Files.app"
```

The base package alone lacks the owner. Use the final local bundle only.
The helper includes Node, its license, the API and runtime dependencies, then
ad hoc signs and runs `--files-check` and `--home-files-check` with temporary
profiles. Add `--save-check` to capture the last verified view in scratch. Local testing
only. Dependency provenance, source delivery and notarization remain open.
For development without packaging set `-DHOME_GARDEN_VIEW=ON` and
`-DHOME_FILES_API=/absolute/path/to/api/build/local-runtime` when configuring
a separate build. Set `QML_IMPORT_PATH` to its `plasma/qml` directory.

The normal profile lives under Qt's app-local data path in `GardenFiles-v1`.
The separate graphical checks use a fixed, disposable sample. In scratch,
`--view-check --files` saves eight PNGs. Add `--compact-check` for 390 × 740.
`--view-tour --files` streams 900 silent 1440 × 900 RGBA frames for 60 fps
encoding. Omit `--files` to exercise the earlier tree demonstration. Keep
generated media outside Git. Service builds enable Garden View automatically.

## Large Garden trial

Use a separate desktop build directory and the service kit from the build instructions. Run from the monorepo root with Node 22.19 and Qt on the path. Keep the directory the [seed script](tests/seed-garden.cjs) prints. It creates a new private trial every time. The generated text files contain no personal content.

```sh
FILES_API="$out/kit/src/runtime" node apps/home-desktop/tests/seed-garden.cjs "$out"
# Set trial to the printed absolute Garden-Trial-… directory.
cmake -S apps/home-desktop -B "$out/atlas" -G Ninja -DKIT="$out/kit/src" \
  -DCMAKE_BUILD_TYPE=Release -DHOME_GARDEN_TRIAL="$trial"
cmake --build "$out/atlas" --target crux-home --parallel 4
cmake --install "$out/atlas" --prefix "$out/atlas/installed"
```

Run the installed executable with the Qt libraries available. The test build pins the local directory at compile time. Keep it out of release packages. Press **B**, choose **Library → Field recordings → Aurora**, then **Fit**. Switch between 2D and 3D, pan, pinch and drag individual dots. Search for **First light** to find the same filename in 90 different folders. Try **Library** to preview a text file. Changes in this profile persist between launches.

The script imports ten folders through the desktop migration service, closes the owner, reopens it and verifies 900 files, 100 Gardens, map identities and one file preview. Each file has a Crux, with its bytes stored as content. Directories on imported paths become Garden Cruxes. Empty directories are skipped. Home adds 13 protected destinations. A filter can refer to existing identities.

### Saved in Atlas

Open Atlas and choose the bookmark beside the rail title. **Save** remembers the current Graph destination or the record shown in Meta. A tag hub is a temporary view. From a tag, use Meta to save a member. Escape or Back closes the sheet first. Select a saved row to navigate there within Atlas. **Back** retraces that visit. To remove a reference, visit the destination, open the bookmark and choose **Unsave**. This preserves the original, its memberships and its Files favorite.

[Saved in Atlas](garden-view/AtlasSaved.qml) uses the [local owner](garden-view/file-owner.cjs) over the desktop pipe. It stores an ordered list of IDs in the local API’s SQLite settings for the active Home and author. Each page resolves up to 24 current names and parent labels through the same [reachable set](garden-view/atlas-pages.cjs) as search. Unreachable items disappear from both the page and count. Restoring the original identity makes the reference usable again. Reusing a title never transfers a bookmark. The bookmark list stays local to this profile. There is no sharing, browser endpoint or automatic history recording.

Choose **Collections** from the same bookmark sheet. Select **New collection**, give it a name, then choose **Add** beside the current item. Open a collection from another item to add it too. Type part of a title in **Find in collection** and press Enter. Clear the field and press Enter to show all members. Choose **Grid** for tiles or **List** for rows. Use **−** and **+** to resize tiles. Press **Added** to cycle from oldest first through **Newest** and **Name**. The order applies across pages. Open an item, then use **Back** to recover the filter, layout, zoom, order and focus within this session. From the sheet, Back moves up one level. **Close** dismisses all levels.

**Remove** takes the current item out of this set. **Delete** asks before removing the whole set. Both leave the originals, their tags, bookmarks and other collections alone. The [local collection store](../../docs/adr/0108-atlas-collections.md) resolves up to 24 visible items per page, initially in the order added. These are private selections. There is no automatic rule, sharing or browser endpoint.

### Return to a photo from Atlas

In Library’s organizer, open a tile’s menu and choose **Show in Atlas**, or focus the tile and press **B**. Follow links in Graph or inspect an item in Meta. **Back** retraces each Atlas visit and then returns to the Library grid. **Close** leaves Atlas in one step. If the item disappears, Files tries its next neighbor and then its previous one.

To reproduce the [desktop check](tests/AtlasPhotos.h), substitute the following [seed](tests/atlas-photos.cjs) for the one above. Use the last printed path as `trial` with a fresh build directory. Run the installed executable from a writable directory with `--check-atlas-photos --atlas-grabs --midnight --calm --silent`. Leave the window visible. Omit `--atlas-grabs` to skip screenshots.

```sh
FILES_API="$out/kit/src/runtime" node apps/home-desktop/tests/atlas-photos.cjs "$out"
```

For the [large text journey](../../docs/projects/home/import-readiness.md#large-text-in-meta), add `--with-excerpts` to the seed command. Pin a fresh Release build to that trial. Run the installed executable with `--check-atlas-photos --atlas-excerpts --ai-off --midnight --calm --silent` and repeat with `--reduce-motion` on a separate closed copy. To sample memory on macOS use `--atlas-excerpts` in place of `--atlas-preview-frames` below. The test checks a TypeScript excerpt, a binary file with a text extension, a delayed reply after selection changes and the dimensions of a large PNG.

For [preview timing](../../docs/projects/home/import-readiness.md#time-to-an-atlas-photo-preview) on macOS, use a fresh marked photo fixture and its pinned Release build. Install the executable under `$build/installed` and run from a separate writable results directory. Set `tests` to the absolute path of `apps/home-desktop/tests`. The app needs the display and loopback, and the monitor needs permission to sample processes with `ps`.

```sh
python3 "$tests/atlas-monitor.py" "$build" "$trial" 2000 --atlas-preview-frames --atlas-trace-frames
```

The fixture imports 2,000 small generated PNGs into Camera, tags them `#vacation` and links photo 437 to two test records, Mira and Planning the trip. It exercises the following actions.

- Inspect 20 photos in Meta using Down without changing the route or adding visits. Ignore a delayed error and an older image.
- Open one of the previews. Use Back to recover Meta and its selection, Forward to reopen the same item, then Back again. Verify that one Open added just one visit.
- Open the linked conversation and come back to Graph. Also open from page two of the vacation tag and recover the same result and scroll offset.
- Save 437 in Atlas and revisit it from a different record after renaming it. Unsave the reference and retrace the detour with Back.
- Remove the photo while Saved and Meta are open. Inject the delayed bookmark reply, check that the title and count stay hidden, then Undo and resolve the same ID again.
- Favorite photo 437, rename it and give 438 its former name. From Favorites, enter Atlas and inspect the renamed photo in Meta. Check its ID and title and return to the favorite. Undo the changes.
- Enter Atlas from Camera and from the tag results. Follow the links and use Back three times. Check identity, keyboard focus, vertical position and the next Down key.
- Repeat while duplicating ten earlier images in name order and while moving the original to Trash. Check that photo 438 takes its place after removal. The test undoes the changes, leaving the duplicate records in Trash. Use a fresh trial after interruption.
- Open a linked record, move the originating photo to Trash while outside Atlas, then go Back. Verify that the old graph and preview stay closed. Undo the removal.

Run the same photo check separately with the following options.

- Add `--files-views` for a separate pointer and keyboard check that follows photo 437 across layouts, inspects 438, and resizes the window. Use `--atlas-grabs` for comparison images.
- Repeat each of these three checks with `--reduce-motion` and verify the log contains no QML binding loops. The Files check also verifies that the shelf is opaque immediately after switching layouts and that only Columns populates the folder rail.
- Add `--atlas-history` to isolate the last privacy check. Back must discard the unavailable visit’s scoped query and ignore a late preview. Forward should still work. While filters are open, Back closes the popup without moving. A changed revision must dismiss the popup and remove its folder label.
- Add `--graph-controls` to a separate offscreen keyboard run. Check 2D and 3D in Atlas and Files, including directional focus, Select, zoom, Fit, Turn, Back, Escape and text input. Repeat with `--reduce-motion`.
- Run `--atlas-folder --atlas-keys --ai-off` on a disposable copy with the offscreen setup below. Repeat with `--reduce-motion`. From a filtered Columns shelf, open Atlas and inspect a linked photo in the second pane. Check **Show in folder**, rename, reuse of the old name, directional activation, Back, Up, Home, moving the original and removal from the conversation after trash. Narrow the window during the visit. Check the second tab on return, restore split panes and verify the original shelf and offset. The test makes four real changes and undoes them on success. With `--ai-off`, the photo checks require both the service limit and current Gyro access to be off. A network restriction must be applied separately to test without an external connection.
- Add `--atlas-collections` in a separate run. The check creates a collection, filters by title, follows a result, returns and removes membership. It then adds the 2,000 photo IDs in bounded batches through the Home API. It navigates from page 19 through photo 437, Mira and the conversation. Three Back actions must recover the same row and offset with immediate Down input. Switch to Grid, enlarge the tiles and sort by Newest. Repeat from page 66. Verify the offset, focus and next grid row, then sort by Name to recover page 19. Deleting the collection must leave both photos reachable. Run once with motion and once with `--reduce-motion`.
- Add `--atlas-panes` in a separate run for two independent visits, two previews, Open and Back, split and narrow layouts, and removal while the other tab is hidden. Include `--atlas-grabs` for images or use the offscreen keyboard setup below to test switching tabs.
- For [mouse history coverage](navigation/HomeJourney.h), run the installed Home app with `--check-home-navigation --ai-off --silent` and again with `--reduce-motion`. Expect "Mouse history buttons passed" in the log. The check sends side button events to the window and exercises waking, shell visits, Atlas camera and selection, a double-click notification, modifiers, a held button and a Files popup. Confirm physical button mapping separately on each target. On macOS a background Cocoa window can miss the Forward shortcut. For an ad hoc build, run this check with `QT_QPA_PLATFORM=offscreen QT_QUICK_BACKEND=software` and set `QT_QPA_PLATFORM_PLUGIN_PATH` to the matching Qt SDK’s `plugins/platforms` directory. Keep the scene and chat checks on Cocoa.
- For keyboard coverage, set `QT_QPA_PLATFORM=offscreen QT_QUICK_BACKEND=software` and add `--atlas-keys`. Qt Test sends Back, Forward and Alt+Left to the window. Run the visible check without this option to exercise the onscreen controls. A physical remote still needs testing.
- For [frame timings](../../docs/projects/home/import-readiness.md#files-graph-labels), keep the window visible, omit `--atlas-grabs` and add `--atlas-photo-frames`. This replaces the navigation test with five seconds of 3D movement in Camera. Record the pixel size, row and visible node counts with the results. Compare the same viewport and refresh rate. The output counts window swaps and intervals above 1/60 second.

The separate [100,000-file check](tests/AtlasImport.h) exercises the same Files to Atlas return with paged, filtered results. These are navigation checks. The grid uses generic artwork and Meta previews the small original image.

### Atlas with 10,000 Cruxes

Append `10000` to the seed command to import 9,000 files and 1,000 Gardens. Use the new printed path in a separate trial build. The profile also contains 13 built-ins. Open **Atlas → Library**, try **Field recordings 2017 → Aurora**, and search **First light**. Expect 891 hits with their containing folders. **Specimen 99** takes you to a different branch. **Research library 2026** contains 99 files directly. **Workshops 2026** adds another level.

For profiles above 1,024 personal rows, Atlas asks the local service for a branch by identity. The [index](garden-view/map-window.cjs) retains the path back, nearby branches and counts. A halo of small dots represents unopened contents. Select the parent pearl to explore them. The rail pages through 24 connections or search hits at a time. The parent appears separately under Up. Turning a page keeps the camera fixed when all the siblings fit.

On the GPU, nearby pearls use individual controls. A shared mesh draws distant points. The simulation runs on hubs. Smaller profiles keep their full graph in Atlas. Software rendering and very complex layouts fall back to a smaller neighborhood.

### Check a wide folder

Use a new empty test directory with at least 8 GiB free. This [review trial](tests/atlas-import.cjs) generates **250,001** six-byte files under one folder, checks the default batch count, totals and estimate, then cancels before copying. It leaves the generated sources in the test directory. Remove only that disposable directory after the process exits.

```sh
wide=$(mktemp -d "${TMPDIR:-/tmp}/Garden-Trial-XXXXXXXX")
FILES_API="$out/kit/src/runtime" node apps/home-desktop/tests/atlas-import.cjs "$wide" wide-review
```

For a [copy and restore trial](tests/atlas-wide.cjs), use a separate empty directory. The pilot lowers the batch limit to 1,000 entries for 1,001 files. To check the production limit, repeat with a new directory and replace `--pilot` with `--full`. Allow more than 20 GiB free and several hours for that run. The harness generates small, distinct files. It checks ten reads during transfer, pauses after the first batch and reopens Home. It checks each percentage from 0 through 100 and reads the paused shelf at every tenth percentage point before copying the final two files. The `rechecking` events separate time spent validating existing entries from preparation and new writes. It then disconnects the source path, reads each file through the API and repeats that check on a restored copy.

```sh
trial=$(mktemp -d "${TMPDIR:-/tmp}/Garden-Trial-XXXXXXXX")
node_modules/.bin/esbuild apps/home-desktop/tests/atlas-wide.cjs --bundle --platform=node --outfile="$trial.cjs"
FILES_API="$out/kit/src/runtime" node --jitless --max-old-space-size=256 "$trial.cjs" "$trial" --pilot
```

Require exit code zero and a final `restored` event. The JSON lines report elapsed and CPU milliseconds and peak process RSS in MiB. Use `complete` for time through transfer. Later events include verification and backup. This [same-volume restore](../../docs/projects/home/import-readiness.md#checking-membership-during-a-wide-import) tests recovery with a closed profile. Keep the test directory and sibling bundle separate from real data and remove them after inspection.

When you resume a paused transfer, **Rechecking copies** shows the percentage of previously saved entries that Home has checked again. A large folder can take [several minutes](../../docs/projects/home/import-readiness.md#checking-membership-during-a-wide-import). Reaching 100% finishes the recheck. Home then continues copying any remaining files. You can pause during either step.

To test the status in an installed desktop build with the Home service, use `--check-home-navigation --check-transfer-resume --ai-off --silent`. Repeat with `--reduce-motion`. The [Qt check](navigation/HomeJourney.h) uses a temporary profile and a generated 256-file folder. It pauses during copy and replay, disconnects the generated folder, retries, backs out of Stop and restores the same folder before verifying all 256 files. A second check removes one of two originals and explicitly stops with one verified copy. Expect `"resume-check":true`, `"keep-completed":true` and exit status zero. For visual checks, add `--screenshots` in an isolated working directory on the actual graphics backend. Confirm the forest appears behind Atlas, Files and Migrate. The full-screen reader uses a solid background. Offscreen software runs can check controls but omit shader layers.

### Atlas with 100,000 files

Use an isolated directory on a drive with several GiB free. From the repository root with the kit above, run the [real import trial](tests/atlas-import.cjs). It generates small text, Markdown and CSV files, including repeated content. It stops after 1,000 entries, closes the owner, resumes, then [checks the paths and reads each original through its Crux](../../docs/projects/home/import-readiness.md#verifying-restored-files) after another restart. Keep the generated sources with the profile for this check. The optional last step labels four sample Cruxes and checks that the topics survive reopening.

```sh
export FILES_API="$out/kit/src/runtime"
trial=$(mktemp -d "$HOME/Downloads/Garden-Trial-XXXXXX")
for step in generate import verify tags; do
  node apps/home-desktop/tests/atlas-import.cjs "$trial" "$step" || break
done
```

Use the same CMake steps above with this new trial path, in a fresh build directory. Launch with `--check-atlas-import --atlas-grabs --atlas-tags --midnight --calm --silent` from a writable output directory. Omit `--atlas-tags` if you skipped the tags step. The [native check](tests/AtlasImport.h) measures frame swaps separately from captures. Allow the window to stay visible. Press **B → Library → Expeditions** for normal exploration. Try **Research library 2026** for 10,000 siblings or search **First light** for 9,000 hits.

Run `--check-atlas-import --atlas-panes --atlas-grabs --midnight --calm --silent` separately to [measure two panes](../../docs/projects/home/import-readiness.md#two-atlas-panes). This path moves both cameras, first with two 3D graphs and then with one in 2D. It also alternates the broad and single-result searches between panes and advances the broad results to page two.

Add `--files-views` to the ordinary 100K run to check the second page of CSV results through List, Gallery, Columns and Grid. The test checks focus, identity, position, query, history and camera zoom, then takes an Atlas detour and returns. It also opens a sibling folder in Columns and checks that Back restores the original filter.

Set `QT_QPA_PLATFORM=offscreen QT_QUICK_BACKEND=software` and add `--files-history` to `--check-atlas-import` for a separate keyboard check on the pinned 100K trial. It replaces the previous visit’s address in memory with an unknown ID, without deleting any files. The search field must remain empty before and after Back. The owner should return the first unfiltered page with an unavailable notice. Forward should reach the file again. A Back key should close filters before a second Back navigates.

The same check starts from page two of sorted CSV results and uses Atlas to find `Specimen 9999.txt`. Show in folder must select it on the final unfiltered page. Back must restore Meta, and closing Atlas must recover the same CSV row, sort and offset. Run `--atlas-folder-cold` separately in place of `--files-history` to start from Atlas before Files has ever opened in this session. The second visit injects the service failure signal. Back should reveal the Home retry control and keep Atlas closed while disconnected.

For a real process exit, close the fixture before copying it. Build against a separate disposable 100K copy and run `--check-atlas-import --atlas-folder-cold --atlas-owner-exit --ai-off` offscreen. Repeat with `--reduce-motion`. This stops the trial’s own API process while browsing. Back then Return must reopen the same Home with AI Off, fresh panes and empty session history. The last-page file should still open and Back should still work. Retry does not replay any unconfirmed operation.

To test [recovery across a profile change](../../docs/adr/0104-home-installation.md#retry-in-the-same-desktop-session), run this from the repository root with the closed, tagged 100K fixture, a current service kit and Qt on the path. The [driver](tests/atlas-retry.py) builds a temporary desktop executable and checks both motion settings offscreen with AI Off. On macOS use a writable build location where Qt plugins can load, and allow loopback traffic only.

```sh
python3 apps/home-desktop/tests/atlas-retry.py "$trial" "$out/kit/src"
```

The driver uses separate disposable copies. It suppresses the acknowledgement of a rename, stops that copy’s owner and substitutes a different Home while Qt holds the lock. Retry must discard the old Files and Atlas views, history and labels, reject the replacement and offer no browser link. After the original copy returns, Retry must show the revised title on the same file ID and send only one rename across the entire test.

The [Note checks](tests/AtlasNotes.h) cover an open unsent draft, Save on a disconnected pipe, a committed edit with a lost reply and a competing edit through the local browser API. The driver also interrupts a second edit during recovery and moves the original to Trash from the browser. One case holds back the notification until Save so the service must reject the stale copy. Check that both editor fields clear, recovery stays unavailable until restoration and only an explicit copy creates a Note. Each case checks the substituted profile, original, editor, clipboard and write count. The driver uses independent fixtures for both motion settings.

Swap reports include whether the window was active throughout the measured interval. Keep runs that lost focus separate from focused measurements. Offscreen checks exercise input and state only.

Use `--atlas-filter-frames` in a separate run to alternate between all files and CSV matches. The scale monitor accepts the same option. Use `--atlas-search-frames` instead for broad and single title matches. Run `--atlas-compound-frames` separately to combine each title with `type:file` and check the **Title + type** explanation. The first broad edit in both title runs reports separate swaps for the first 24 results and the exact total. The broad summary still includes the time to the exact total. The all-files filter already knows its total. See [populated filter timings](../../docs/projects/home/import-readiness.md#populated-filters-at-one-million-files). The test needs an exposed Qt window with frame swaps.

Add `--atlas-search-frames` to measure the time from setting the search field to a window swap with the first matching row visible. This replaces the later navigation checks, so also run the regular check. It alternates 20 broad and 20 single-result searches with exact counts. A separate new query checks that 24 results appear before the count. The test sends Down while the total is pending and checks the same delegate, focus and position when the count arrives. It times key dispatch separately from rendering. A second query advances two pages and returns before the total, then switches to a single match. The test checks the range label and replacement query. The monitor accepts `--atlas-search-delay` with all three search modes. For the separate split-view run, pass `--atlas-panes` instead of a search or filter mode. Add `--atlas-trace-frames` to record approximate UTC milliseconds for the measured interval and gaps longer than 1/60 second. It writes the trace after sampling. See [the timing comparison](../../docs/projects/home/import-readiness.md#paging-while-counting-and-tracing-frame-gaps). Add `--atlas-search-delay` for a separate run with a 35-second wait in the same branch before testing. Compare activity, exposure and swap cadence alongside the query timings. See the [100K measurements](../../docs/projects/home/import-readiness.md#time-to-the-first-search-result).

The harness pins a disposable profile and adds measurement commands. It uses the same storage limits and packaged local service as ordinary Home. Above 10,000 personal rows the owner reuses a valid [persistent Atlas index](../../docs/adr/0109-atlas-index.md). Home, Apps and Library can show their direct children before the index is available. A first graph or Files request can still wait for construction. Qt requests 24 Atlas results or 96 Files entries plus context. Move and copy destinations page separately. Common edits refresh affected entries. Complex changes can rebuild the projection. Copying a tree still loads that subtree.

To test incremental copies on a disposable 100,000-file trial, run
`node apps/home-desktop/tests/atlas-import.cjs "$trial" incoming` after
verification. This last step adds 1,000 files and two updates, reopening the
owner between checks. It enables folder monitoring, checks that an edit
is detected and disconnects after a clean final review. The original exact-count verifier expects the earlier
state. Use a separate trial for bulk changes.

After verification, optionally run `node apps/home-desktop/tests/atlas-import.cjs "$trial" bulk` on a disposable fixture. It moves, duplicates and trashes 96 files, undoes the operations and reopens the database. The duplicate records remain in Trash. The Home build applies a [small API extension](../../tools/home-runtime/batch-trash.patch) to verified private copies of two pinned modules. It checks protected references together before grouped Trash writes in the same owner transaction. The original package remains untouched. Retire the patch when the upstream API supplies a batch command.

On macOS a regular profile lives in `~/Library/Application Support/Crux Garden Home/Home-v1/`. `files.db` stores the library and its content references. New objects up to 64 KiB go into `objects.db`. Larger objects and existing loose data live in `objects/`. Files over 1 MiB stream in 1 MiB chunks. **Back up the closed profile before trying this build.** Its first new packed write upgrades an existing profile to version 2. Older builds cannot open that profile. Existing objects stay in place. See [storage and recovery](../../docs/adr/0105-home-storage.md). Import copies originals. Use **Export copy** to retrieve named files. Close Home and back up the whole profile together. Editing or deleting individual objects can break multiple files or versions.

### Scaling Atlas navigation

Use the closed, tagged 100K trial above before running incoming or bulk changes. This test grows a separate database in place. It bypasses admission limits for measurement only. Each tree adds 100,000 file identities and 1,022 folders with new membership edges, sharing the original immutable file contents. The measurement cannot certify an import at that scale. See the [navigation results](../../docs/projects/home/import-readiness.md#atlas-navigation-at-scale).

On macOS with the same service kit, Node 22, Python 3 with SQLite JSON support and Qt libraries available, run from the monorepo root. Keep the window visible and awake. The monitor samples the installed process and its direct children using macOS `ps`. Allow several GiB of free space for SQLite and builds.

```sh
export FILES_API="$out/kit/src/runtime"
tests="$PWD/apps/home-desktop/tests"
scratch=$(mktemp -d)
copy=$(python3 "$tests/scale-atlas.py" "$trial" --create-in "$scratch")
build="$scratch/build"
cmake -S apps/home-desktop -B "$build" -G Ninja -DKIT="$out/kit/src" \
  -DCMAKE_BUILD_TYPE=Release -DHOME_GARDEN_TRIAL="$copy"
cmake --build "$build" --target crux-home --parallel 4
cmake --install "$build" --prefix "$build/installed"
node_modules/.bin/esbuild "$tests/atlas-scale.cjs" --bundle --platform=node --outfile="$scratch/bench.cjs"
(
  set -e
  cd "$scratch"
  for count in 100000 200000 400000 800000 1000000 1600000; do
    python3 "$tests/scale-atlas.py" "$copy" --files "$count"
    python3 "$tests/atlas-monitor.py" "$build" "$copy" "$count" --atlas-after-startup
    node --jitless bench.cjs "$copy" "$count" > "$count-api.log"
  done
)
```

For extended stress checks, continue in ascending order with 3200000, 6400000 and 10000000. Leave ample space for the database, index, journal and builds. Stop before free space reaches 12 GB. Measure the first service open, Home route and Atlas branch after growing the fixture separately from subsequent opens. Use `node --jitless bench.cjs "$copy" "$count" --type-pages` twice **before** the Qt run to capture both. Add `--first-rows` to check the [first title and CSV pages](../../docs/projects/home/import-readiness.md#home-before-atlas-is-ready) before requesting exact totals. Add `--count-steps` to alternate two new queries in separate panes with Home requests between count steps. It includes `--first-rows`, checks both panes through pages 1 → 2 → 3 → 2 → 1 before counting, compares every page with the exact results and reports the longest step and Home call. See [wide Library and count timings](../../docs/projects/home/import-readiness.md#wide-library-and-pending-counts). To measure a cold Qt rebuild, use a separate freshly grown copy. Use `--append-trial` only on a separate, closed disposable copy after all measurements. That test adds 1,000 generated documents through the importer and verifies concurrent reads, pause, restart, resume and a second reopen. It changes the expected counts. To repeat on another fresh copy with six batches, use `--append-trial --split-batches`. The test injects a 167-entry allowance into the owner and pauses at the end of batch three. See [local folder batches](../../docs/projects/home/import-readiness.md#local-folder-batches).

During preparation, the private Qt pipe can still open Home, Apps and Library while the [owner](../../docs/adr/0110-atlas-preparation.md) removes old indexes or sorts IDs. Rebuild the service kit and reinstall the application together so the packaged runtime includes `atlas-worker.cjs`. The installed `--check-home-service` probe checks for this file even with an empty profile. Wait for a complete branch before inspecting Atlas or editing.

To [measure Home, Apps and Library during preparation](../../docs/projects/home/import-readiness.md#cold-rebuild-with-live-shell-requests) on macOS or Linux, run from the repository root with a closed, fully indexed scale trial. The probe uses AI Off and rebuilds a disposable copy. Keep room for the copy and journal above the 12 GB reserve. Use the same kit and Node version as the scale test.

```sh
python3 "$tests/atlas-rebuild.py" "$copy" "$out/kit/src"
python3 "$tests/atlas-rebuild.py" "$copy" "$out/kit/src" --empty
python3 "$tests/atlas-rebuild.py" "$copy" "$out/kit/src" --interrupt
```

The first run times replacement of an invalidated index. The second starts without the derived tables. The third kills only the test owner after it has projected a file, revokes that membership on the disposable copy and times recovery. It checks the new count and that the file is absent. Compare [the slowest route reply and p95](../../docs/projects/home/import-readiness.md#shell-navigation-during-index-removal-and-sorting) alongside branch time, CPU and peak memory.

The optional `--atlas-after-startup` logs a missed opening deadline and keeps checking for recovery. A successful exit in that mode only says the later interactions completed. Omit it to fail on the initial deadline. The standard check begins after 1.8 seconds of display warmup. The normal 10-second navigation timeout extends to five minutes only during an explicit index preparation signal from the local owner. The trial logs the time to the notice and the time to a usable branch separately. Exits 115 and 116 can indicate an obscured window with no frame swaps. Check the log and rerun that size before expanding.

Add `--compound-search` for [title and type together](../../docs/projects/home/import-readiness.md#title-and-type-together). It compares the first 24 IDs across Atlas and Files, times the count steps separately, verifies the last Files page after both panes change searches and checks a result within the original research folder. Compare with [Qt timings](../../docs/projects/home/import-readiness.md#paging-title-and-type-matches) for first rows, focus, paging, cancellation and exact totals.

For [calendar checks](../../docs/projects/home/import-readiness.md#global-modification-dates) use the December 2026 Expeditions seed. Regenerate older scale copies. The scale tool now copies the imported tree and leaves the single Migrate destination under Apps. Run the owner probe with `--first-rows --date-pages` at 100K, 1M and 1.6M on unmodified date samples. It times the common year, a missing year in pane two, the exact total and the final Files page. The installed Release monitor accepts `--atlas-date-frames` with `--atlas-after-startup` to measure the first visible result, the total and the confirmed miss separately. Keep the app closed before each probe. For a multi-year sample, use the separate rare fixture below instead. The [mixed archive](../../docs/projects/home/import-readiness.md#mixed-archive-dates) includes 33 late files from 1999, two clusters of 605 files from 2008 and 900 files from 2014 per 100K tree. It leaves 2000 and 2020 empty. The latter falls between the minimum and maximum of nearly every block, exercising the second interval. The owner probe compares middle pages and return by identity across panes and Files. Regenerate the rare fixture before running the updated checks.

For [Files title and type timing](../../docs/projects/home/import-readiness.md#files-title-and-type-timing), use `--compound-search --first-rows` with the owner probe. It checks the first 96, a stale count, both Atlas panes, Next, Previous, replacement, the final total and a return anchor. Use `atlas-monitor.py` with `--files-compound-frames --atlas-trace-frames` on a separate closed indexed copy of the ordinary scale trial. Check the first swap and exact pager separately, then the return after a single match. The last edit cancels a new count. Compare with and without warming the database as for dates.

For [Files before Atlas](../../docs/projects/home/import-readiness.md#files-before-atlas), make another disposable copy of the closed December Expeditions trial. Grow it first. Run `python3 "$tests/scale-atlas.py" "$copy" --continuous` once on that copy, separately from `--rare`. It changes the synthetic modification times. Use UTC, New York or Kathmandu for the empty day check. Run the owner probe with `--continuous-dates --first-rows` alone, once before and once after the initial build. It opens Files first, changes the year during the count, checks two pages and a late anchor against Atlas, then compares with a read-only scan of the Crux records. Use `--files-date-frames` with the pinned Qt build and `atlas-monitor.py` on a closed indexed copy. It checks replacement, the selected delegate, field focus and the empty day. Compare the logged total with `mixedMatches` from the owner probe. Keep the owner and installed app runs separate.

For [Files shelf timing](../../docs/projects/home/import-readiness.md#files-shelf-timing), add `--atlas-trace-frames`. The trial compares the native graph warmup with the bundled JavaScript solver before timing. Each `Files shelf` line gives cumulative milliseconds from the edit through the first request, last page response, first matching model at the animation boundary and frame swap. The exact count for 2002 runs from the replacement edit. Repeat in a new process on another closed clone after reading its database sequentially to approximate warm filesystem pages. Record window activity, peak simultaneous RSS and CPU time. A fresh clone can share cached disk pages.

For [sparse title and extension checks](../../docs/projects/home/import-readiness.md#sparse-title-and-extension-searches), start from a separate closed copy made by `scale-atlas.py --create-in`. After growing it to the intended size, run `python3 "$tests/scale-atlas.py" "$copy" --rare` once. This changes display names and modification dates on disposable test records. Add `--sparse-search --first-rows` to the owner probe. For the installed Qt trial, pin a Release build to this same marked fixture and run the monitor with `--atlas-sparse-frames`. Use 100K, 1M and 1.6M. At 1M and above, check replacement before the first result. Measure a common title with a mismatched type, an unseen term, a shared prefix, the late PDF and both the first page and final total for `After rain type:txt`. Compare [title and type timings](../../docs/projects/home/import-readiness.md#title-and-type-counts) with `--atlas-compound-frames` on a separate ordinary indexed copy. Add `--atlas-trace-frames` for swap gaps. Select another closed copy for append, recovery or cold startup tests.

Add `--scope-search` to the `node --jitless` command to compare title, CSV type and modification year across the whole collection and inside the original 10K research folder. Each of ten samples starts after an unrelated query clears the last result. Timing excludes that reset. This exercises the authorized owner with warm indexes. Keep the [first visible result measurement](../../docs/projects/home/import-readiness.md#time-to-the-first-search-result) separate.

Use `--type-pages` on a separate probe run to measure last-page and identity-based return costs for global `type:file` and `type:csv` searches. This exercises the second Atlas pane. Use the same file count as the pinned fixture. The probe times service calls only.

The API probe reports fresh process startup, then 100 distinct Atlas and Files page requests each. Times are in milliseconds. The repeated search samples include cached results. Use the Qt logs for search latency including debounce. Save the logs and sample CSVs you need, then remove only the generated scratch directory after the owner exits.

### Testing mixed media

See the [import readiness report](../../docs/projects/home/import-readiness.md). The [media exercise](../../tools/home-runtime/library-load.cjs) measures reads through the bundled service while importing. Use a small generated fixture with visible regular files and enough free space for copies and one additional export. The first mode exports and hashes every file after reopening. The second copies the closed, packed 100K fixture from the previous section into temporary storage, imports media and checks the new folder. Both modes remove their temporary profiles. Use the built runtime with the [streaming patch](../../tools/home-runtime/stream-import.patch).

```sh
export HOME_RUNTIME="$out/kit/src/runtime"
node --jitless tools/home-runtime/library-load.cjs "$media"
node --jitless tools/home-runtime/library-load.cjs "$media" "$trial"
```

### Navigate by tag

In Files, open a personal Crux’s **••• → Tags**, enter comma-separated labels such as `field-notes, light`, and save. Clear the field to remove all tags. Each label accepts 1–50 lowercase ASCII letters, digits or hyphens. Input also accepts capitals and an optional leading #. Tags live on the Crux in `meta.tags`. Editing them locally does not publish anything.

In Atlas choose **Tags** to browse topics and counts. Pick a topic to center its tag in 2D or 3D. The surrounding pearls are the matching Cruxes from all visible folders. Select a pearl or a list entry to navigate to the Crux in its normal surroundings. Choose **Back** or clear the search to return to your previous branch. No files move and no Grafts are created.

The heading counts every match. The list shows 24 at a time. Up to six list pages share one graph, so paging highlights different Cruxes without rearranging the layout. For a tag with more than 144 matches, continuing through the list brings the next group into view. The existing software renderer can show a smaller neighborhood.

A tagged Crux also lists its topics above its neighbors. Search `#light` in Atlas or Files for the exact label. In Files, `#` finds every tagged item. Hidden subtrees stay out of results. Built-in destinations and Growth snapshots are read-only.
