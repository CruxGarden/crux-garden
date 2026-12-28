# Crux Garden OS · Home POC

[Installation and controls](INSTALL.md) · [OS plan](../../docs/projects/os/README.md) · [Home](../../docs/projects/home/README.md)

A Fedora 44 bootc experiment for OS-13. For tagged public previews see [OS releases](../release/README.md). See [ARM64 and Try Crux Garden](#arm64-and-try-crux-garden) for the second installer and previews. Anaconda installs an embedded OCI directory offline. On startup greetd opens a single Cage Wayland session on VT1 as an unprivileged user. The owner uses a separate console on VT2. SSH and the stock bootc update timer are masked. Signed OS previews use the [Crux update service](../../docs/adr/0102-os-preview-trust.md). Verify the installer before use.

The device builds [native Home](../../apps/home-desktop/README.md) with `HOME_DEVICE=ON`. Both distribution paths use the same entry point, 960 × 540 scaled composition, Plasma plugin, forest, Gyro, weather and synthesized sound. The device session starts fullscreen with audio muted. Press M for sound. F8 toggles performance stats. F12 or Q opens the system menu. See the [interactive demo controls](../../experiments/plasma-daylight/README.md#try-the-demo). The encounter is scripted.

Open **Settings → System** on the TV to see the running OS preview number. After [the updater](update/crux_update.py) verifies the staged image, it publishes the new build number in a root-owned file in `/run` until reboot. The System menu refreshes while open and shows **Restart to apply** with the new number. Save work and back up first. Choose **Restart** and confirm, then check the running number again. A missing notice alone cannot tell you whether there is a newer release. See the [update instructions](../../docs/projects/os/preview.md#already-running-home-on-a-tv) for diagnosis and recovery.

## Set up calls between TVs

Use [Call from TV](../../apps/home-desktop/README.md#call-from-tv) on the same network with just the remotes. For different networks, see [the two setup options](../../docs/projects/os/first-install.md#optional-tv-calls). Remote setup needs an operator who has enabled all participating networks. The separate family server setup needs a keyboard and private USB drive once per TV.

## Pair a controller

On an OS build with **Bluetooth** in Settings, use a remote, keyboard or USB controller for setup.

1. Open **Settings → Bluetooth** or **F12 → Bluetooth**. Choose **Turn on Bluetooth** if offered.
2. Put one controller into Bluetooth pairing mode and select **Scan**. Wait about eight seconds. If identical names appear, take the others out of pairing mode before trying again.
3. Choose your controller, select **Pair** and confirm. Wait for **Connected**, then return to the controller list and choose **Test buttons**.
4. To reconnect, wake the controller, choose **Refresh**, select the paired controller and choose **Connect**. Keep another input device handy before **Disconnect**. To remove a saved pairing, disconnect first and confirm **Forget controller**.

**Check buttons before playing.** Use **Test buttons** for a USB or Bluetooth controller, even if the TV has no Bluetooth adapter. Try the four D-pad directions, bottom face button (OK) and right face button (Back). Each recognized input gets a check mark. Try the left stick and Guide separately. The optional shoulder buttons appear as **L1 / LB** and **R1 / RB**. While the test is open, they only light up the indicators. Guide stays in the test while Home is in focus. Switching controllers or reconnecting starts a fresh check on the next press. Press Back twice on the controller or OK or Back on the remote to finish. The test closes after one minute. It checks what Home can read, not how each game maps the buttons.

Bluetooth pairing needs a working Bluetooth adapter, a controller recognized by Linux and a supported gamepad layout. It filters for controllers and supports pairing without a PIN. Some gamepads need their own USB receiver, updated firmware or a USB data cable. If a controller pairs but the buttons do nothing, check Home and the game separately. A Bluetooth connection alone does not verify input support, rumble, voice or the Guide button. The standalone app uses host system pairing.

The [console panel](BluetoothPanel.qml) uses [BlueZ](https://bluez.github.io/) through the [unprivileged helper](bluetooth.py). Its temporary pairing agent accepts only the selected device and the current BlueZ service. No default agent, blanket trust, stored passcodes or remote pairing endpoint. Pairing belongs to the shared machine. Opening the panel reads state. Scanning and changes require local actions. [Fedora package checks](../release/check-fedora-home) exercise [a private test bus](tests/bluetooth/check) with simulated controller events. Check real hardware on cold boot, wake, reconnect, controller removal, repeated Guide presses and a return from a running game.

Both OS architectures install [Intel Bluetooth firmware](https://packages.fedoraproject.org/pkgs/linux-firmware/iwlbluetooth-firmware/) explicitly because weak dependencies are off. The [bootable image check](Containerfile) verifies BlueZ is enabled, the active seat can receive joystick access through udev, representative Intel, Realtek and MediaTek firmware files exist and the target kernel has Bluetooth and controller drivers. These checks cannot confirm a particular radio or button mapping.

If the panel cannot find an adapter, check that Bluetooth is enabled in the machine’s firmware. For an internal PCIe Wi-Fi card, check whether its Bluetooth radio needs a separate USB connection. For a controller with a proprietary wireless receiver, plug in that receiver and try the D-pad directly.

## Link a remote for a family visit

While two TVs are in a local visit, have a saved group call one of them. End the local visit. If the group is still ringing, verify the calling TV and the route. **Decline** should have focus. If they already hung up, check for one anonymous notice. Repeat with the group silenced and verify that no ring or notice appears.

Try [linking with the D-pad](../../apps/home-desktop/README.md#link-a-crux-garden-tv-on-your-network). If **Start with** matches the computer’s first three numbers, select it. Check the TV inserts only those numbers, then enter the rest and connect. Check that the timer on the computer keeps counting down when the digits appear. Let it expire. Check that the digits disappear and no new address opens until you restart on the computer. On a short display check the number stays visible while moving around the keypad. On the computer choose **Restart TV setup**. If the address before the colon still matches, enter only the new port on the TV. Try a wrong code. Check the TV has no controls. Start again and verify the new digits. Also try an expired address before reaching the digits. On the TV choose **Change port**. Confirm the address stays and the old port disappears. Back should clear both.

On two private computers choose **Direct only** in **Connection health**. Link the TVs for a visit with saved contacts. Ring and accept privately. Confirm matching digits on just one computer, then choose **Cancel visit** there. Check that the digits clear and neither TV can request a call. Review the saved person on both computers. Check that Direct only is still on. Link both TVs again before ringing.

On two private computers, start a call with a saved person and approve TV playback. Interrupt the connection long enough to end the visit. Confirm that TV playback stops. [Review a new visit](../../apps/home-desktop/README.md#return-after-an-interrupted-visit) and check that neither computer starts ringing or capturing audio. Connect again. The old remote must not have working controls until you approve them again.

Repeat while sending a disposable test video with [Save with recovery](../../apps/home-desktop/README.md#continue-an-interrupted-video-or-other-large-file). Leave the receiving window open. Confirm the option to review returns after the disk result. Reconnect, offer the same file and choose **Continue from disk**. Verify the completed copy against the original.

Try [returning to a saved group](../../apps/home-desktop/README.md#visit-a-saved-group-from-the-tv). Choose the group privately. With the remote, select **Ask to visit** and check that no names appear and nobody rings. Hold Down while the computer approves the next step. Check that pressing OK does nothing until you navigate again. Finish a direct group review with the TV linked. Allow one call request, ask for audio from the TV and cancel it on the computer. Repeat and let the link expire. Confirm chat still works.

Try [a direct group request](../../apps/home-desktop/README.md#request-a-direct-group-call-from-the-tv) with three private computers. Request video from the organizer’s TV and verify nobody rings before computer approval. Decline on a guest. Try an audio invitation and review it on a guest’s recent TV. Keep the link when joining. Check that the TV waits for separate control approval and cannot start playback or a camera. Press Back and check the computer call continues.

A group can [move a voice or video call to a second family service](../../apps/home-desktop/README.md#move-a-call-to-another-family-service) from the callers’ private computers. Return any TV camera or microphone first. Each caller decides separately whether to continue sharing an active camera. The TV stops playing the call on a successful switch. Continue on the computer.

To [prepare backup audio](../../apps/home-desktop/README.md#prepare-backup-audio), return TV capture to the computer first. Everyone must approve on their own computer. If the family service fails and the call continues on direct audio, listen on the computer. TV playback and cameras stop. Ending the call from the TV must never trigger recovery.

Try [moving to direct video](../../apps/home-desktop/README.md#move-a-family-call-to-direct-video) in a three-Home family service call. Return from TV capture. With two people on camera, have the guest sharing video agree with camera, then turn it off before the other guest answers. The service call should continue with just the organizer on camera. Propose again. Neither guest should see a camera option. Mute one guest, agree on both computers and check that both see the organizer on the direct call. Verify mute and the chat draft survived. Stop the organizer’s picture and check all screens.

After returning from TV capture, [suggest direct audio](../../apps/home-desktop/README.md#move-a-family-call-to-direct-audio). Decline once and keep talking through the service. Try again, mute one guest and have everyone agree. Check that video and TV playback end, the muted person stays quiet and the chat draft survives. Unmute and verify both other Homes hear that person. In a separate test interrupt the family service during TV camera setup. Check all cameras are off and nobody connects directly without a fresh invitation.

Try a [family service call](../../apps/home-desktop/README.md#call-through-the-family-service) with three private computers. Use just a microphone on one and share cameras on the other two. Wait for the call to connect. Approve [TV playback](../../apps/home-desktop/README.md#play-a-group-call-on-the-tv) on one computer. Verify the other Homes appear and sound returns to the computer after Back. In an audio call, [request the TV mic](../../apps/home-desktop/README.md#talk-to-a-group-from-the-tv) and compare digits. Both other Homes should hear it after confirmation. Back should return a muted computer microphone. In a video call, [request the TV camera](../../apps/home-desktop/README.md#share-the-tv-camera-with-a-group) from a Home already sharing video. Confirm the computer camera stops and the TV preview stays private until shared. Back should remove that picture without restarting the computer camera. Interrupt the chat connection and check the call stops on all screens. Repeat with one person declining before any devices open.

In a private desktop browser open [Family call service](../../apps/home-desktop/README.md#family-call-service). Verify the shared TV cannot open setup or see any credentials. When the recipient declines a visit while both TVs are linked, the caller should still see **Visit declined** after the last TV response arrives.

With an unsent message on the private computer, repeat the room check in an isolated test where one guest cannot reach the call service. Confirm the check fails and chat still shows the message draft. No call, camera or microphone should start. Keep the failure and service details off the TV.

For a direct group visit, follow [Check room](../../apps/home-desktop/README.md#check-room) on separately configured personal computers. Decline once and verify chat continues. Repeat with everyone’s approval. The shared TV must never show a service address, room credentials or approval buttons. Confirm that a subsequent call still asks for its own permissions.

On a configured personal computer, follow [Check local service](../../apps/home-desktop/README.md#check-local-service). Cancel once, then approve on that computer. Confirm that no availability message, approval prompt, room or result appears on the TV. Verify the TV can still join the normal call through its existing controls.

After the short connection test passes, try [Check upload](../../apps/home-desktop/README.md#check-upload) on the personal computers. Decline on the volunteer’s computer. The chat should remain usable. Repeat with fresh approval from everyone. Keep the private details off the TV and confirm that neither attempt starts a call, camera or microphone.

For the optional [connection test](../../apps/home-desktop/README.md#test-a-possible-host), keep the volunteer name, route and approvals on the private computers. First decline, then try again with everyone’s approval. Neither attempt should open TV playback, the camera or microphone. Start the actual call separately.

Before the call, try [Check possible hosts](../../apps/home-desktop/README.md#check-possible-hosts) on the private computers. Confirm the TV shows no host choices or upload details. Cancel from a guest computer and check that the chat is intact, the TV is still private and no device has started. The TV cannot volunteer a Home.

For a [group call](../../apps/home-desktop/README.md#call-the-group), check the connection choice and estimated upload on the private computer. Confirm these details stay off the shared display. While connecting, check that the TV does not announce a live camera or offer a microphone control. After **Group call connected**, test mute and camera withdrawal separately. If the organizer loses the chat connection, start a fresh review on the computer.

**Development builds only.** Open **Apps → Visit family** on the TV and follow the [private computer and TV steps](../../apps/home-desktop/README.md#link-a-crux-garden-tv-on-your-network). The computer approves one step at a time. Keep both devices on the same private network. For one-to-one visits, the TV can ring, decline or request a call. During that call it can mute, switch to audio or hang up. You can also [play the other person’s voice and video on the TV](../../apps/home-desktop/README.md#play-a-call-on-the-tv) after approval on both screens. [Talking from the TV](../../apps/home-desktop/README.md#talk-from-the-tv) and [sharing its camera](../../apps/home-desktop/README.md#share-the-tv-camera) each require separate approval and matching digits.

Try [one quick return](../../apps/home-desktop/README.md#use-a-recent-tv-once) with the remote. Remember on both screens, then press Back. Start a second call. Select **Use recent TV** on the computer, then **Use recent computer** on the TV. Confirm no address or pairing digits are needed and nothing plays or transmits before new approval. Repeat with a cancelled attempt, forgetting on either screen and a wait beyond 30 minutes. Each should require manual setup again. Check that a guest using ordinary **Connect** gets no new shortcut.

For a [group call](../../apps/home-desktop/README.md#play-a-group-call-on-the-tv), choose **Set up TV before call** on one guest’s computer. Enter the TV code and decline an invitation. Confirm the code clears. Repeat and join the call. Verify the TV has no controls until everyone connects and the guest approves. Try a remembered TV on the next call and check it still needs a new approval. Check the TV stays silent with no pictures until both screens approve. Confirm that other voices play once, the remote cameras appear and no local preview, name or message reaches the TV. Mute this guest and turn off their camera. Other cameras should stay visible. Turn off the last remote camera and verify the picture clears while audio continues. Check for echo. Press Back and confirm sound returns to the computer. Repeat with a dropped TV link. Start a new audio call and verify a fresh approval is required. The TV must offer no computer unmute, computer camera start or group hang-up.

[Request the TV microphone](../../apps/home-desktop/README.md#talk-to-a-group-from-the-tv) during group playback. Cancel before approval and check that nobody heard the room. Repeat with approval. Confirm the computer mic is muted before checking digits. Start from the TV and ask both other participants whether they can hear you once. Verify **Mute and disconnect TV**, Back, a lost connection and a new call. Each time the old TV must stop sending. The previous call must never reactivate a computer microphone. Check echo separately with speakers and headphones.

[Switch to the TV camera](../../apps/home-desktop/README.md#share-the-tv-camera-with-a-group) on a video call. Have both other households confirm the computer picture disappears before preview and that they see the room only after Share. Try Back during preview and unplug the camera during a fresh preview. Both should release capture. Repeat with a separately approved TV microphone. Turn the camera off, keep talking and verify that no other person’s picture disappears. Check that an audio-only participant cannot request a camera.

For a saved contact, try [keeping the TV linked after ringing](../../apps/home-desktop/README.md#keep-the-tv-linked-after-ringing). Test both sides. Decline once and check the TV disconnects. Accept a new request and verify that neither TV can request a call until both computers confirm the visit and its owner permits a request. Disconnect one TV. Request a call from the other.

Try a [call without repeating setup](../../apps/home-desktop/README.md#keep-the-tv-linked-for-one-call). First leave the checkbox clear and confirm the TV disconnects. On a new request, keep the link. Press Back before granting controls and confirm the call continues on the computer. Repeat and approve controls. Check that mute works, the TV is silent and no camera starts on the TV. Try a new call and confirm it cannot inherit controls.

For an installation check, try Back while entering the address and while the digits are visible. Try an incorrect code, start over and link. Verify the shared screen shows no contact names, messages or files. Disconnect the TV during a pending request and check the owner cannot approve the stale choice. During a live call, choose **Play on this TV**. Check that nothing plays until the owner selects **Play call on TV**. Confirm the sound moves to the TV, the picture updates and an audio call shows no video. Press Back. The TV should go quiet, clear the picture and release the controls while the call continues on the computer. Repeat with the TV disconnected during playback. Check sound returns to the computer and the TV clears the last frame.

With a consenting test partner, connect a headset to the OS computer. Request the TV microphone and decline once. Nobody should hear the room through the headset. Link again and approve on the personal computer. Verify the room stays silent until someone checks the digits and starts the TV mic locally. Check the live indicator, voice clarity and echo. Press Back. Verify the TV mic stops immediately, the call continues and the computer stays muted. Repeat with the microphone unplugged and with the TV link interrupted. Confirm that no other input takes over.

Then repeat on a fresh call with the TV speakers at a low volume. Ask the other person to speak while your room is quiet, then talk at the same time. Check whether they hear their own voice and whether they can still hear you clearly. Repeat with a third person and after a new permission grant. Mute and press Back. Confirm nobody hears the room and the computer microphone stays muted. If there is echo, switch back to headphones. Note the TV, audio path and delay without recording the call.

For a camera check, connect a webcam to the OS computer. An audio call must offer no TV camera. On a video call, request the camera. Verify that approval on the private computer pauses its picture and that the TV camera waits for local confirmation. Start the private preview. Check with the other person that they still cannot see the room. Press Back once to cancel. Link again and try sharing. Check the live indicator while scrolling, switch to audio and verify both cameras stop. Repeat with the camera unplugged during sharing. No other camera should start.

## Optional game and media clients on TV

### Offline Wikipedia on the TV

The image includes [Fedora’s Kiwix Tools](https://packages.fedoraproject.org/pkgs/kiwix-tools/kiwix-tools/fedora-44.html). Home starts [Kiwix Serve](https://kiwix-tools.readthedocs.io/en/latest/kiwix-serve.html) on demand. No encyclopedia comes with the OS.

**Owner setup once per edition.** Choose a trusted single-file Wikipedia ZIM with a full-text index. Only add public material. Everyone on this computer can read these files. From the administrator console, substitute the path to the downloaded file and use a new destination name for each edition. The following example installs one copy on the internal drive. Check free space first.

```sh
sudo install -d -o root -g root -m 0755 /var/lib/crux-wikipedia
sudo install -o root -g root -m 0644 /path/to/wikipedia.zim /var/lib/crux-wikipedia/Wikipedia.zim
```

**With the remote.** Open **Books → Kiwix** or **Gyro → Wikipedia**. Press Up and Left to reach **Set up**, then OK. Move down to an edition, press OK and confirm **Start archive**. In the search box press OK to type with the remote. Choose a result and press Back to return to the list. **Stop** or close Wikipedia to end this local server. Try again with networking and AI turned off.

Home reads in place. It lists up to 128 files in that folder only. Keep the directory and files root-owned without group or other write access. Links, hidden files and split archives are unsupported. After changing editions on disk, close Wikipedia and reopen setup.

### Installing other TV apps

During an installation review, let owner approval expire before pressing **Install**. Check that **Up** still reaches **Back**. If the app was installed elsewhere, verify that pressing OK on the new status leaves it closed. Move to **Open** to start it. If a different approval is waiting, review it separately.

Before installing another app, open a short test video with two embedded subtitle tracks in Files. Press **Up** from Play and move **Right** to **Subtitles**. Cycle through both tracks and Off with Select. Check each language on the TV, including after pausing and resuming. An extra Right at the last control should leave the playback position intact. Down returns to Play. Reopen the video and check that Resume still works and captions start off.

Install one client at a time. If another installation is in progress in this Home session, use **View installation** in Games or follow the message to the other shelf. You can still open installed apps. When the installation finishes or fails, **Owner setup** returns for the next app.

The [image recipe](Containerfile.deps) includes Flatpak and checks the host tools and user services. It adds no Flatpak remotes, games, storefronts or media clients. The owner chooses trusted system installations and reviews their permissions from VT2. Use `flatpak list --system --app` to check them. An installation private to the owner's account is invisible to Home. Check client availability for the CPU separately, especially on ARM.

[The session](session) keeps Home running as the unprivileged TV account. [Cage](https://github.com/cage-kiosk/cage/blob/v0.3.1/cage.1.scd) displays one app at a time. Wayland clients use its native display and X11 clients use its on-demand Xwayland display. Fedora’s Cage builds for [x86_64](https://kojipkgs.fedoraproject.org/packages/cage/0.3.1/1.fc44/data/logs/x86_64/build.log) and [aarch64](https://kojipkgs.fedoraproject.org/packages/cage/0.3.1/1.fc44/data/logs/aarch64/build.log) enable Xwayland. The launcher passes display settings to the TV user’s D-Bus and systemd services, selects the [GTK portal](https://flatpak.github.io/xdg-desktop-portal/docs/portals.conf.html) for Crux Garden and requests PipeWire, PulseAudio compatibility and WirePlumber. Failures leave Home usable. Keep clients separate from the owner console and retain the private TV profile.

**Approve one installation for the TV**

1. In Home, choose Heroic for GOG, Steam, RetroArch or Jellyfin. If the app is missing, move down from **Check again** to **Owner setup**. On a short screen, use Up and Down to read each step. Note the app name and number.
2. The owner uses a keyboard. Press Ctrl+Alt+F2 and sign in with the administrator account. Type `tvsetup` by itself and press Enter. This shortcut is offered in an interactive Bash login on the second console for members of the administrator group. Confirm the password if asked. If the shortcut is missing, use `sudo crux-approve-client`. Choose an app with Up or Down, or type 1 for Heroic (GOG), 2 for Steam, 3 for RetroArch or 4 for Jellyfin Desktop. Check the name independently. The menu starts on Cancel.

   Press **Right** to review with a remote that sends arrow and Enter keys. Press **Enter** instead for typed confirmation. Keep the keyboard handy to switch screens.
   If setup reports an existing installation, return to the TV with **Ctrl+Alt+F1** after signing out of any remaining shell. Select **Check again** in Home before trying to install anything else.
3. If Flathub is absent, review the [source and signing key](https://docs.flatpak.org/en/latest/using-flatpak.html#add-a-remote). If the warning does not fit or the console shrinks, enlarge it and run setup again. Only if you trust this source system-wide, press Down to select **ADD FLATHUB** and OK to confirm, or type the phrase in keyboard mode. The source stays configured even if the app installation is cancelled. For an existing source only, run the helper with a name such as `sudo crux-approve-client heroic` instead of opening the menu. The named form also accepts `--setup`.
4. Review the app, permissions, sizes and dependencies. On the remote, use Right for the next page and Left to go back. On the keyboard, use Enter for the next page, P to go back or Q to cancel. If the console shrinks and the review stops, start again. The estimates include new runtimes. Compare them with available space and leave room for temporary files. Game downloads are separate. On the last page, press Down to select the **INSTALL** action for the app number you verified, then press OK. Both approvals start on **Cancel**. In keyboard mode type the requested phrase, such as `INSTALL 1` for Heroic in the menu or `INSTALL heroic` in the named form. Leave the command running. Press Ctrl+Alt+F1. Stay at the TV while signed in. Anyone on this TV can accept this exact offer for three minutes, including time asleep. Ctrl+C on the owner console withdraws an unaccepted offer.
5. Return to Home. With **Check approval** focused, the guide checks automatically for up to three minutes. Select it for an immediate check. If you see **No approval yet**, leave the focus there for the remaining automatic checks, or check again when the owner is ready. Choose **Install** and confirm with the D-pad and OK before the countdown ends. The three minutes start at owner approval. Checking again does not restart the clock. If time runs out, the owner must approve again. While waiting for a check, installation or Resume, press Up to reach **Back**. Leaving an accepted installation keeps it running. Reopen the same panel for its result. In Games the D-pad returns to the installing launcher on the next visit if it is still listed.
   On narrow screens, press Right or OK on the installing Games row to read progress. Left returns to the row. If the app finishes while you read, press Down to choose **Open**. To read a clipped retry or Resume message, press Up.
   On a short screen, confirmation starts on **Cancel**. Press Up to read the app name and who can use it. Move down to the install button only when ready.
   If the owner stops the helper or replaces the approval, confirmation closes on the next check. Choose **Check again** or **Owner setup** and review the new offer. Returning to Home also triggers a check.
6. After completion or cancellation, press Ctrl+Alt+F2. The shortcut replaces the console shell and normally signs out when the helper finishes. If you see a command prompt, sign out with `exit`. This is particularly important when using the fallback command. Press Ctrl+Alt+F1 to return to Home. Choose **Open** separately. If installation failed, recheck before requesting fresh approval.

In Heroic or Steam with several installed games, page down twice with the right shoulder button. The whole selected title should stay visible even on a short display. Return with Guide, check Resume and exit the game normally. Check that the previous title stays visible when focus returns to the list.

On a short screen, press Up from **Open** to read the return shortcut and first-launch instructions. Use Up and Down to scroll these steps. OK on the instructions will not open the app. Press Left to return to the launcher list or Back.

Try **Open** and then press **Back** during **Preparing to open**. Stay in Home and check that no player or game appears later. Repeat after selecting a title in Steam or Heroic. Once the client has started, use the Guide shortcut to return to Home and **Resume** to switch back. Back in Home leaves the client running.

Also try leaving the original panel open after Guide. Highlight **Resume** and let the game or player exit before pressing OK. Home should show the result and stay there when you press OK. Press Down to return to your selected title, **Open** or **Try again**. Repeat on a short screen and check that the result is readable.

Check the return path with a disposable game session. After Guide, close the panel and reopen Games while Steam is running. If Steam exits while **Resume** has focus, OK should leave you on its row or the installation you were tracking. Repeat with Films or Music open. Focus should return to Back. OK must never open Jellyfin or start installation without a fresh selection. On a short screen, scroll the instructions about returning to the game. If the game closes or Resume appears while you read, verify that OK neither reopens the app nor switches windows.

The helper only handles fresh stable installs from the signed system Flathub source. If the client requires other changes, review them separately on the owner console. An unavailable CPU build still requires a compatible client.

**Manual installation on the owner console**

Run only the commands for the apps you want. Review each install prompt. Return to Home on Ctrl+Alt+F1. The owner guide looks for the installed app while **Check approval** has focus. You can also choose **Check again** on the app. From the success message, press Down to reach **Open**. Never install clients as the TV user from a privileged shell.

```sh
sudo flatpak install --system flathub com.heroicgameslauncher.hgl
sudo flatpak install --system flathub com.valvesoftware.Steam
sudo flatpak install --system flathub org.libretro.RetroArch
sudo flatpak install --system flathub org.jellyfin.JellyfinDesktop
```

Check [the TV controls](../../apps/home-desktop/README.md#from-the-couch) and [client permissions](../../docs/adr/0112-tv-clients.md). A PC game can require an x86 processor, a compatibility layer, a controller or other hardware even if the launcher is available. Keep game data in the client’s own storage. Removing the application’s data may remove installed games or saves.

Run `os/poc/check` to exercise the launcher with a simulated bus, including missing sockets and service timeouts. To test window switching, use an unprivileged Fedora 44 test container with a named user, Cage, xorg-x11-server-Xwayland, libxcb-devel, CMake, GCC, G++, pkgconf, wayland-devel, wayland-protocols-devel, qt6-qtbase-devel, qt6-qtwayland and Python 3. Run [the headless check](tests/tv-focus/check) from the source tree. Supply the installed helper path as its only argument or omit it to build the helper. The check uses private software-rendered displays, temporary Wayland and X11 clients and simulated Guide presses. It also checks that a hidden client stays responsive and that closing it removes Resume.

On a test TV, verify Home boots with no clients installed. With an approved client installed, check focus, remote and controller input, HDMI audio and permission dialogs. Start a game, use Guide to return, browse Home and resume twice. Check for duplicate input, unwanted overlays, lost audio or a restarted game. Repeat with Jellyfin during playback. Save and fully quit the client and verify Home restores the selection. Repeat after reboot. Test clients that hide a window or keep running separately.

## Check Home before making an installer

Both architectures use [compile](compile) to require the packaged Home service and run the installed app against fresh temporary data. A failed interrupted import, offline folder review, document read, local model setup screen or Wi-Fi navigation check stops packaging. The setup check leaves the model catalogue untouched. The [image check](check-image) then runs as `greetd` with external networking disabled. It starts the packaged API and checks that a local browser write reaches the native Files session. These checks still need a real boot to verify storage across restarts, device permissions and live accounts.

### Check the installed runtime

The finished image must run three setup checks with external networking disabled. Each uses `--check-home-navigation` and `--silent`. The checks refuse an active console session.

| Additional flags | Required result |
| --- | --- |
| `--check-wifi --ai-off` | Open Wi-Fi and Bluetooth from Settings and the system menu. Verify one action per OK press, simulated controller input and a clean exit without touching a radio or controller. |
| `--check-local-setup --ai-off` | The local setup control stays hidden and the service request is refused. |
| `--check-local-setup --ai-local-only` | Left opens the model menu. Select reaches the choices and memory capacity. Back exits without starting a model. |

Each result has its own marker. A missing result stops the image check even if Home exits successfully. The first successful TV open records the library fingerprint in `/var/lib/greetd/.crux-home-profile` with mode `0600`. Keep it with the [closed library backup](../../docs/projects/os/preview.md#protect-the-library). The [service](../../apps/home-desktop/garden-view/tv-profile.cjs) refuses to send a page or browser address if that library is missing or has different IDs. Qt can still create an empty directory for its lock. The first upgrade from an older build can only record the library it actually finds. Verify the original files before upgrading.

The [profile check](check_profile.py) also verifies the session launcher, Home executable and Wi-Fi, Bluetooth and USB helper files. It checks Python syntax and the system bus library without opening a connection. Verify the actual radio, authentication, mounted drive and model speed on hardware.

The [payload check](check) compares the installed API, workers, browser files and notices with the build inputs. The [image check](check_profile.py) reads the architecture and resolves shared libraries for Home, the Plasma plugin and the SQLite module. It checks the local model launch options without starting a model. A failed library check, a missing flag or an extra SQLite module stops both installer paths.

As the console user, the profile check also writes a tiny test file, reopens it read-only, renames it and flushes both directories. It checks that the local worker can reopen an anonymous file through Linux procfs and bind a private Unix socket. It removes the temporary files without listening for connections or downloading a model. The [separate recovery test](../../apps/home-desktop/README.md#prepare-local-ai-on-a-fresh-fedora-device) simulates the model and must stay out of the image.

Run the following outside a live TV session using the installed executable.

```sh
gyro --check-home-navigation --check-transfer-resume --check-document-reader --check-media-reader --ai-off --silent
```

The [reader check](../../apps/home-desktop/navigation/MediaCheck.h) generates PNG, JPEG and PCM WAV files, plus still WebP on Linux. It imports them through Files, removes the source directory, opens each verified copy, decodes one second of audio in memory and checks that the remote Back key removes the private reader copy.

Both [image checks](check-image) also require a silent VP9 WebM. The builder generates the clip outside the image and sends it over standard input. The player must decode both red and blue frames. Back during playback must stop the player, remove the private copy and preserve the selection. Run this from the checkout with FFmpeg and its VP9 encoder available.

```sh
os/poc/video-sample webm | gyro --check-home-navigation --check-media-reader --check-video-reader --ai-off --silent
```

Use only the [generated sample](video-sample) in an isolated session. Repeat with `mp4` on a test host with libx264 to check H.264 separately. The Fedora image excludes OpenH264. A WebM pass gives no assurance that H.264 will play. Check sound output, TV controls and hardware decoding on the actual device.

In `--check-transfer-resume`, the 256-file resume can take up to 90 seconds. After 30 seconds without a higher recheck percentage or an increase in copied items beyond the checkpoint, the check fails. The final receipt must still account for all 256 files. For exit 240, look for the step, elapsed milliseconds and progress in the navigation warning. Progress 1–100 tracks rechecking. Higher values mean 100 plus the completed item count, which includes folders. This limit applies only to the test.

Using `--check-transfer-resume` and `--check-media-reader` together on device Home tests six downloaded folders covering five services, plus a split photo export. It repeats each folder scan, checks that Copy stays hidden for duplicates and uses the arrow keys to read warnings on a short screen. After removing the sources, it stops only the disposable API process. In private Atlas, the remote must switch a title search to **Captured in 2001** and find exactly the photo from the split export. Closing private Atlas must clear the search and preserve the route and history length. Ordinary Atlas then finds all seven photos by name, opens the same IDs and displays the exact original bytes. The saved split receipt must still match its earlier counts and omit filenames. The [image check](check-image) requires all three results. This tests local exports and a service restart. Account sign-in, removable drives and a full reboot need separate checks.

The [interruption check](../../apps/home-desktop/tests/ImportRecoveryCheck.h) also stops the disposable service partway through an 80-file import and during the Stop confirmation. Back must leave Files and Retry must reopen the same profile. Open Files again to review the paused job. Resume requires the original folder and file contents. After the original returns, check that previously copied files retain their IDs and the receipt counts each file once.

### Choose the right file with Gyro

Run the local chat fixture separately with `--lmstudio --review-stopped`. It removes the source photos after stopping an incomplete import. The test must find the verified copy through Gyro and wait for Qt to load the matching photo at a visible size before pressing Back. Check that the temporary preview disappears and the same conversation remains open. The plain `--lmstudio --reduce-motion` run also revokes permission while a preview is visible and while another is opening.

The image must also report `gyro-project-controls-v1`. The [navigation check](../../apps/home-desktop/navigation/HomeJourney.h) uses Left, Down and Select to open the TV project form. It rejects personal sign-in and checks that Back clears an unfinished entry. It never submits a key. The [separate expiry test](../../apps/home-desktop/README.md#connect-gyro-to-openai) runs only in a disposable test build.

Both image recipes run the [local chat fixture](../../apps/home-desktop/tests/local-chat.py) through standard input as `greetd`. It binds port 1234 inside a fresh container with external networking disabled. No model or credentials are required. To repeat the check outside a live session, use an isolated test machine with that port free and the installed device executable.

```sh
python3 -IB apps/home-desktop/tests/local-chat.py /usr/libexec/crux-home/gyro --lmstudio --actions --reduce-motion --image-check
```

The [device test](../../apps/home-desktop/tests/DuplicateReaderCheck.inc) starts a new service after removing two generated export folders. It checks remote selection of two files named `Brief.txt`, refusal of an ambiguous pair, loss of permissions, tagging and Undo. Atlas must show both folders and reopen the selected original. The PDF test revokes access while page two is pending. After restoring permission it opens a new preview and goes back to the same conversation. The image check requires both `gyro-offline-copies-v1` and `gyro-offline-pdf-v1` and a successful exit. The fixture counts model requests to catch any extra calls during private file operations. Actual inference, TV input and provider access need separate testing.

The same run must report `gyro-offline-topic-v1`. The first Home process restores and renames a generated conversation, then exits. The runner waits for the service lock to clear and moves only the disposable profile to the second process. With the model unavailable, Right opens [Saved chats](../../apps/home-desktop/README.md#recover-a-conversation). Select must recover the original identity, revision, name and four messages. Back must clear the messages and then the titles. Any model request during recovery fails the check. This exercises a complete application restart within one container. Reboot the actual OS separately.

### Check first boot on a direct disk

Only direct disks carry `crux.owner`. The [setup service](update/crux-owner.service) must finish successfully before the TV session starts. The interactive USB installer still creates its own administrator. In both builds [check](check) compares the installed setup and update programs, units, public key and release number with the source kit.

Use a disposable VM on each architecture. Interrupt the first password prompt, reboot and confirm you can finish setup for the same account. Interrupt it again after the password is saved but before setup records completion. On the next boot there should be no password prompt. Verify the original password still works on the owner console. Repeat with a normal reboot. The [offline tests](test_owner.py) simulate these interruptions without touching system accounts.

If the account cannot be identified or its status is unclear, setup stops. Inspect the log for `crux-owner.service` from a maintenance environment. Keep the account and the files in `/var/lib/crux-os` intact. A cut during account creation itself can leave an unrecognized locked account that needs manual recovery.

### Check the TV profile

The launcher checks for mode `0700` before opening the TV account's home. If an upgrade leaves it readable by other users, inspect the boot log and the installed directory rules. The launcher will leave the directory and saved files untouched.

The [upgrade check](check_readiness.py) runs only under `check-image` with disposable memory-backed directories. It puts one private file in a simulated older home with mode `0755` and applies the image's combined startup rules. After switching to the TV account, it verifies mode `0700` on the home and checks the saved file's identity, owner, permissions and bytes. Both architectures must report `home-tv-upgrade-v1`. Compare numeric account IDs between actual releases in the VM test.

The console uses its existing home at `/var/lib/greetd`. The [directory rules](update/crux-os.conf) give only that user access. The [session](session) starts Home with a private file creation mask. It expects the library at `/var/lib/greetd/.local/share/Crux Garden Home/Home-v1`. A conflicting home or data location, a redirected directory, or a directory the TV account cannot own and use stops startup. Inspect the login environment and numeric ownership before retrying. Preserve the old library intact.

The [profile check](check_profile.py) runs inside a disposable image layer as the console user. It requires a private directory owned by that user and refuses an existing Home profile. It runs `session --check-tv-profile` through the installed launcher without starting the display. Qt must resolve the same fresh data directory before the test creates a temporary child. The browser writes one note. Native Home reads it and stops the service. The test moves that library aside and requires a new owner to fail without initializing a database. After restoring the library, a third process must return the same ID, title and text. Both builds require the exact line `home-tv-profile-v2`. Run this through `check-image` only in a fresh build. A full reboot and an upgrade with existing data still need separate tests.

### Check update recovery

Interrupt an update download before the last layer finishes. The [updater](update/crux_update.py) removes a failed transfer immediately when possible. After a power loss, the next eligible staging attempt clears abandoned layer downloads before checking for 6 GiB of free space. A check alone leaves them in place. Verify that the retry reuses completed layers, downloads the incomplete layer again and stops if there is still too little space. Leave pending deployments and the saved update history intact.

On a disposable VM, start a status check while the first boot is being confirmed. The health service retries a busy updater lock for up to 30 seconds and then reads the latest state. A longer conflict stops the check without changing the pending version. Inspect the service log and retry confirmation after the other command exits. While a version is pending, check and stage skip the network. Test the same saved item before and after a real upgrade and rollback.

The [image check](check-image) requires the exact line `home-startup-recovery-v3` on both architectures. The Linux probe finds the Qt platform plugin that advertises Wayland and loads its dependencies even when running offscreen. The [profile check](check_profile.py) also verifies the architecture and linked libraries of Cage, the compositor that opens Home on the TV. These checks still need a real Wayland session to confirm display output.

Run `--check-home-navigation --check-startup --ai-off --silent` outside a console session. The [startup check](HomeStartup.h) creates a note in a temporary profile. It simulates an incomplete profile before the first page opens, restores the test fixture and presses Select on Retry. Then it interrupts its own service and presses Return. Both failures must show Retry without reporting success to the updater. Each recovery must show a real API page, paint a frame, reopen the same note and keep AI off. The check uses an isolated marker directory. It never repairs a user's profile.

The test advances the opening deadline twice before the service can reply. Each time, Retry must keep the original request alive. On the last restart the check also leaves the opening notice visible until the service answers without another key press. Both this probe and the [media recovery check](../../apps/home-desktop/navigation/HomeJourney.h) allow the first reply to arrive within the existing 30-second wait. A disconnect or a failed route still ends the recovery attempt. Only one reply and one reset of the navigation panes may occur per service launch. It also delays creation of the temporary readiness directory. Home must wait for another valid page and frame before reporting success. A second interruption after a frame checks that restoring the directory cannot confirm a stopped service. A service that never answers cannot confirm the update.

The [directory check](check_readiness.py) runs in a separate disposable container with a private, empty `/run`. It applies the installed startup rules, drops to the TV account and checks that the account can create and remove its own empty readiness file. Both architectures must report `home-ready-directory-v1`. The host's runtime directory stays outside the test.

The [updater tests](../release/test_preview.py) simulate another system change during a download and during the first boot, plus a user booting the previous version while the new one still needs testing. They use temporary files and mocked system commands.

When testing an approved candidate, use a disposable installed VM to verify the real console account can reopen a saved item after reboot. On a separate VM copy, simulate a failed service at startup after staging. Confirm the forest alone cannot confirm the update and that rollback selects the recorded previous system. Test the prior reader against a disposable copy. If it cannot read the newer profile, verify that it leaves the profile intact and follow [the recovery steps](../../docs/projects/os/preview.md#protect-the-library) with a compatible build.

Run the [closed profile test](../../tools/home-runtime/home.test.cjs) with `HOME_RUNTIME` pointing at the packaged service and `node --test --test-name-pattern="closed profile copy" tools/home-runtime/home.test.cjs` from the repository root. It creates a synthetic conversation and two files, exits the writer, copies the whole profile, removes the generated sources and original test profile, then checks the conversation and exported bytes offline.

For Atlas cache versions 6 and 7, set `PREVIOUS_HOME_RUNTIME` and `HOME_RUNTIME` to absolute paths to the respective trusted, unpacked runtime directories on a Unix host. Run `node --test tools/home-runtime/atlas-rollback.test.cjs`. The [test](../../tools/home-runtime/atlas-rollback.test.cjs) uses generated data, interrupts publication with a SQLite trigger and reopens each service in turn. It checks the same chat, imported photo, TV identity, original bytes and privacy after rollback and a second upgrade. Test a real system rollback separately.

## Qualify Wi-Fi after installation

In an installed OS session, **Settings → Wi-Fi** and **F12 → Wi-Fi** use the same [panel](WifiPanel.qml) and [NetworkManager helper](wifi.py). The system manages saved credentials. Use one enabled adapter and a visible personal or open network. The list shows up to 32 networks. Use the [administrator console](../../docs/projects/os/preview.md#connect-and-update) for other profiles or advanced setup. Desktop uses its host settings. The read-only USB runner keeps NetworkManager masked.

For a new personal network, press OK in the empty password field, or move down to **On-screen keyboard**. Use the D-pad and OK to enter characters. The field is masked, but people nearby can see which keys you select. The bottom row switches case, opens symbols, inserts a space, erases the last character or continues to review. Choose **Next**, check the network name and select **Connect**. Back clears the draft. A physical keyboard still works, including for characters outside printable ASCII.

Run `os/poc/check` for simulated devices. Run `--check-home-navigation --check-wifi --ai-off` outside the installed OS session for both entry points and Back. Neither test uses a real adapter. Before hardware sign-off, verify the following on a spare machine with SELinux enforcing and the stock seat policy.

1. Start offline. Check that Home works, open Wi-Fi and verify scanning with a supported adapter and firmware. Check the unavailable state without an adapter.
2. On a test access point, try a wrong password and retry. Check WPA2 and WPA3 personal separately. Reboot and verify reconnection. Check that open networks require confirmation and stay manual.
3. Disconnect, switch and forget. Change the test password, forget and rejoin. Check that another administrator’s profiles and wired connection are untouched. Confirm no password in logs or process arguments.
4. Verify Back, remote navigation, keyboard entry, loss of the adapter and denial of access. Record any policy failure before proposing a change to system permissions.
5. Change the test router from WPA2 to WPA3 or introduce a second access point with the same name and different security. Home should block joining. For a single saved Home profile, confirm Disconnect if connected, then Forget. After the conflict is resolved, rejoin with fresh approval. A duplicate or another user's profile must remain untouched.

## Register the TV import clients

Set the two public GitHub Actions **variables** for the [official preview workflow](../../.github/workflows/os-build.yml). The same names work as environment variables when assembling a local source kit.

| Variable | Public value |
| --- | --- |
| `HOME_DROPBOX_APP_KEY` | [Dropbox app key](../../apps/home-desktop/README.md#dropbox-on-tv) |
| `HOME_ONEDRIVE_CLIENT_ID` | [Microsoft public client application ID](../../apps/home-desktop/README.md#personal-onedrive-on-tv-and-desktop) |

Both values are published in the source archive and compiled into Home. Never supply a secret, personal token, account grant or inference key. The official main build requires both registrations before assembling the kit. Test builds can omit either to hide that connector. Rebuild the source kit after changing a value. An unpacked kit carries its own settings into the Fedora guest and ARM build environment.

Run `os/poc/check` for the offline input checks. The installed service probe checks availability in an empty profile without contacting providers. A real owner must still verify sign-in, permitted scope, download, revocation and recovery.

### Check downloads without app registrations

An isolated Home build with both client IDs empty can exercise [downloaded folders](../../apps/home-desktop/README.md#bring-an-export-to-home). Run the installed device executable with `--check-home-navigation --check-transfer-resume --ai-off --silent`. Repeat with `--reduce-motion`. The [navigation check](../../apps/home-desktop/navigation/HomeJourney.h) passes six generated folders through the native picker’s review callback, removes the sources and checks the latest receipt after each transfer. Look for `"offline-cloud-folders":true`. The [owner check](../../apps/home-desktop/garden-view/export-atlas.test.cjs) separately verifies offline Atlas and Files reads after restart. These checks require no accounts. They do not test sign-in, the physical drive picker or automatic provider sync. The official build requirements above remain unchanged.

## Qualify the document reader

The [text check](../../apps/home-desktop/tests/TextReaderCheck.inc) in `--check-document-reader` imports [small generated packages](../../tools/home-runtime/reader-samples.mjs) for Word, Excel, PowerPoint and the three OpenDocument formats, plus text, code and a damaged Word file. It removes the sources before checking the displayed text, remote scrolling, Back, Escape and clearing the reader on a simulated shelf change. Both image checks require all nine results in `text-readers`. Repeat with documents from an actual export on each target. These samples cover text extraction only.

Fedora Home uses the system poppler-utils package for PDF and the Qt image formats plugin for WebP. Run the installed gyro executable with `--check-home-navigation --check-document-reader --ai-off --silent` in an isolated test session on each target architecture. The [PDF check](../../apps/home-desktop/navigation/DocumentCheck.h) imports a generated two-page PDF and removes the source. It sends directional keys to change pages, enlarge, scroll and return to the first page. A repeated Back event must leave the reader open. Pressing Back once must return to the same file and retire the preview. Look for `document-remote` in the report.

Repeat with the remote and an offline test folder containing [common documents](../../apps/home-desktop/README.md#reading-imported-documents) and photos. Check the selection after Back, rejection of unreadable samples and export of the unchanged original. Use an ordinary session without extra privileges. Test x86_64 natively because the translated Rosetta process exceeded the PDF worker address-space limit.

## Qualify USB imports

The [USB helper](usb.py) runs as the unprivileged TV user. The [image dependencies](Containerfile.deps) include UDisks2, PolicyKit and the Python D-Bus bindings. Run `os/poc/check` for synthetic tests without a drive. The remaining checks belong in an isolated installed system once an image is authorized.

1. Keep SELinux enforcing. Use one spare, dedicated virtual USB data disk with an exFAT or FAT volume and generated export files. Leave the boot disk alone. Start with the data disk disconnected.
2. In **Apps → Migrate → Find USB drive**, confirm no internal volume is offered. Attach the data disk, refresh, then swap it before choosing the stale result. Home must require fresh selection.
3. Follow the [TV instructions](../../apps/home-desktop/README.md#bring-an-export-to-home). Verify the mount is readable by the TV session under `/run/media/greetd/` with `ro,nosuid,nodev,noexec`. Check folder navigation, Back, approval, interrupted recovery, a repeat scan, receipt and offline opening in Atlas.
4. Pause mid-copy. Reboot the test session with the drive absent and check **Remaining files** offline. Reattach and use **Reconnect USB drive** from the paused review. Check that this page offers no disconnect action and never resumes on its own. Go back, choose **Resume** and check the final receipt. If the mount or folder identity changed, expect refusal and start a fresh review after keeping completed copies. Repeat with a replacement drive using the same label and different contents. No replacement bytes should enter the old transfer.
5. Confirm only the volume opened by Home offers **Disconnect**. Test a busy volume, retry after it is idle and check removal. Repeat on physical hardware. Record service or policy denials. Keep the ordinary session permissions intact.

## Rebuild the source kit

Start in the monorepo root with Node 22, Python 3.11 or 3.12, Git and GNU patch. The kit builder fetches a pinned Plasma UI commit. CI supplies the sequence for the signed update channel. A local build is for testing only.

```bash
set -euo pipefail
npm ci
scratch=$(mktemp -d)
python3 -m venv "$scratch/tools"
"$scratch/tools/bin/pip" install numpy==2.2.6
PATH="$scratch/tools/bin:$PATH" os/release/source-kit "$scratch/kit"
```

## Build in a disposable Fedora 44 x86-64 VM

Transfer only `Home-sources.tar.gz` to the VM. Start a root Bash shell in its directory. Use a fresh builder with curl, working network, loop devices and enough storage. The reference VM used a 100 GiB sparse disk. The installer ISO and runtime image are built inside the guest.

```bash
set -euo pipefail
dnf install -y podman skopeo lorax
dnf install -y --setopt=install_weak_deps=False qt6-qtbase-devel qt6-qtdeclarative-devel qt6-qtwebengine-devel openssl-devel speexdsp-devel \
  wayland-devel pkgconf-pkg-config rpm qt6-qtwayland-devel qt6-qtmultimedia-devel qt6-qtshadertools-devel qt6-qttools-devel poppler-utils \
  ffmpeg-free woff2-tools nodejs22 gcc-c++ cmake ninja-build git patch
w=$(mktemp -d /var/tmp/crux.XXXXXX)
tar xzf Home-sources.tar.gz -C "$w"
cd "$w"
os/poc/compile "$w"
os/poc/check "$w"
curl -fL --retry 3 -o everything.iso \
  https://download.fedoraproject.org/pub/fedora/linux/releases/44/Everything/x86_64/iso/Fedora-Everything-netinst-x86_64-44-1.7.iso
mkdir -p deps image
cp os/poc/Containerfile.deps deps/Containerfile
podman pull "$(awk '/^FROM / {print $2}' deps/Containerfile)"
podman build --network=host --pull=never -t localhost/crux-deps:44 deps
cp -a payload os/poc/{Containerfile,session,greetd.toml,home.ks} image/
os/poc/make-iso "$w/image" "$w/everything.iso"
cd image
sha256sum -c SHA256SUMS
```

Keep the ISO, `packages.txt` and `SHA256SUMS` together outside Git. The base digest and installer checksum are pinned. Fedora package updates and timestamps can change the resulting digest. The scene smoke test catches early QML load failures. Always test the graphical session from an actual installed disk too.

## VM check

Use QEMU/KVM on x86-64 Linux. Set `OVMF_CODE` and `OVMF_VARS` to the matching 4 MiB UEFI firmware and variables template files. Use a new directory with only the ISO. The example opens a window for keyboard interaction. The recorded run used the same virtual hardware headless with QMP screenshots and key events.

```bash
set -eu
test ! -e test.qcow2 && test ! -e nvram.fd || exit 1
qemu-img create -f qcow2 test.qcow2 40G
cp "$OVMF_VARS" nvram.fd
machine=(qemu-system-x86_64 -machine q35,accel=kvm -cpu host -smp 8 -m 10240
  -nodefaults -nic none -device virtio-vga,xres=1280,yres=720 -device virtio-rng-pci
  -drive file="$OVMF_CODE",if=pflash,format=raw,unit=0,readonly=on
  -drive file=nvram.fd,if=pflash,format=raw,unit=1
  -drive file=test.qcow2,id=disk,if=none,format=qcow2,discard=unmap
  -device virtio-blk-pci,drive=disk,bootindex=1)
"${machine[@]}" -no-reboot -serial file:install.log \
  -drive file=Crux-Garden-OS-x86_64.iso,if=none,id=cd,media=cdrom,readonly=on,format=raw \
  -device ide-cd,drive=cd,bootindex=2
qemu-img check test.qcow2
"${machine[@]}" -serial file:boot.log
```

Follow [the interactive steps](INSTALL.md) during the first run. Stop if installation fails. In the second run verify Home automatically appears. Press Space, wait for the scripted exchange and press Esc. From the owner console run `sudo bootc status`, `getenforce` and `systemctl --failed`. Reboot and repeat the Home check.

## Reference run · December 12, 2026

- ISO SHA-256 `c99b261b4ded63015d32472e35b7dfd6f6edf38880ff9fd3e70c176531499bd5` (2,591,162,368 bytes).
- Installed OCI digest `sha256:d51515c2cc5b216fe2d808eb29429e37ad7ad56ab0b492ddf7e2f6d9507039fa`.
- Linux 7.2.15 host, QEMU 11.1.2, Fedora builder kernel 6.19.10, Podman 5.8.1, Lorax 44.7. Installed kernel 7.3.8, Qt 6.11.3, Cage 0.3.1, greetd 0.10.3.
- Media check, disconnected install, separate disk boot, Home → scripted Gyro → Home, owner login, matching bootc digest and reboot to Home passed. SELinux enforcing, zero failed system units. The serial console and virtual display can show boot diagnostics. Running bootc status logged an invalid test label and an fstab reload advisory. Investigate before deployment testing.
- The original bootc Kickstart command required a network adapter. Use the local ostreecontainer path here. The file-based QML scene needs Gestures.qml even though a copy is embedded for a different entry point. The reference ISO contains an extra unused copy of the Plasma module in a nested qml directory from a repeat compile. The current staging script prevents that duplication and passed a clean source-kit build.
- Proceed with private VM demonstrations. Hardware qualification, graphics performance, signed distribution, package and source obligations, update and rollback with persistent data, and recovery remain open. OS-13 is partial.

## ARM64 and Try Crux Garden

[Preview guide](TRY.md) · [Mac](try-mac/README.md) · [Windows](try-windows/README.md) · [Browser](try-web/README.md)

Run [build-arm](build-arm) in a new x86-64 Fedora 44 VM as root with two absolute arguments. Supply a freshly unpacked source kit from this checkout and Fedora-Everything-netinst-aarch64-44-1.7.iso from the [Fedora release tree](https://download.fedoraproject.org/pub/fedora/linux/releases/44/Everything/aarch64/iso/). The script checks the input, uses native DNF to assemble an ARM build root, compiles under QEMU user emulation, builds the ARM runtime with Podman and produces an offline ISO in arm-image. CPU emulation stays inside the disposable builder. Verify the resulting image using the interactive installation steps and the matching firmware. Keep build kits separate from generated outputs.

[make-runner](make-runner) accepts a local Podman image tag, a directory containing the matching read-only installer mount, and a new absolute .img output path. Run inside the same disposable builder after producing the corresponding ISO. Use a current Fedora 44 builder with systemd, dosfstools, mtools, util-linux, squashfs-tools, policycoreutils, selinux-policy-targeted, passt-selinux and greetd-selinux. Before relabeling, ensure the builder knows all SELinux types of the guest. The test builder needed the matching passt, passt-repair, pasta and pesto policy modules from the Fedora guest packages. A mismatch fails the build. Preserve enforcing mode.

The runner uses a GPT disk, a FAT EFI partition containing the matching bootloader, kernel and initramfs, and a read-only SquashFS root selected by partition UUID. The initramfs overlays writable state in memory. There is no installer, persistent storage or owner credential in the runner. Boot with only the read-only runner attached for the first test. Re-run the gesture and shutdown checks separately from installer testing.

### Test record

- Omarchy x86-64 hosted a separate Fedora 44 builder. Both native executables reported AArch64. The ARM64 ISO passed checkisomd5. The embedded ARM OCI manifest digest was `sha256:f7ef95a50c32c3d9fd67a134803bb9456868c24ca16b4b792f68bf35aa5b282a`.
- A Parallels 27 Linux ARM VM on M3 Pro installed offline to an empty 40 GiB disk. The lab VM skipped the optional owner account. A blank screen and OpenGL initialization error on the first installed boot cleared after turning 3D acceleration off for this VM. Boot with the optical drive removed reached Home and accepted Space and Esc. The headless lab VM required a forced stop. Check clean power management before daily use.
- The ARM runner reached Home on M3 Pro in the ad hoc signed Swift app installed from the verified DMG. QEMU/KVM x86-64 booted the other runner over read-only USB without an internal drive or NIC. Home and the Gyro transition worked. The Windows CPU and memory configuration also booted on KVM. The cross-compiled Windows launcher passed extraction, corruption and path tests. Native WHPX and SDL operation still need a Windows x64 trial.
- Chromium displayed the entrance, live Home and Gyro via noVNC. Ending the session discarded the guest. The server is private, local and single-session. Public deployment, physical hardware performance, signed distribution and update support remain open. No OS binaries or recordings belong in Git.
