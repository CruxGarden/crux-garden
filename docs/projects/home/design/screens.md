# Home screen inventory

[Design guide](README.md) · [Gyro motion](motion.md)

The 124 concepts include alternate states, permission prompts and recovery paths. Each numbered entry corresponds to a view in the original review order, excluding its contents page. Linked names open the selected stills. The other entries describe coverage for later design work. A view may be a dialog or a state of a shared screen.

## Home

These earlier mockups show the original controls. The [current Home study](../../../../experiments/plasma-daylight/README.md#home-layout) groups controls at the top. Gyro is centered with no content and shares two reversible columns with an optional display. The study proposes Home, Library and Apps for the top row. The sections below group features for review and do not prescribe tabs.

- 001 · [Home](screens/home.jpg)
- 002 · [Apps](screens/apps.jpg)
- 003 · [Search](screens/search.jpg)

## First use

Reach a useful local Home without a cloud account. Let the household choose storage, privacy, AI and input devices. Guests see selected shared content only.

- 004 · [Welcome](screens/welcome.jpg)
- 005 · Network
- 006 · Choose a storage drive
- 007 · Household setup
- 008 · [AI preference at setup](screens/ai.jpg)
- 009 · Remote
- 010 · Switch profile
- 011 · Unlock a private profile
- 012 · [Guest Home](screens/guest.jpg)

### Guided first use

Implemented after the January 1 API checks. Desktop and TV use [Quick Start](../../../../apps/home-desktop/garden-view/QuickStart.qml). The web guide begins after profile unlock. Paired phones start at the access they received and offer replay in Home options. The first success is making something private and finding it again. Gyro points to one real control at a time, with an icon, a short label and one optional sentence. Keep each step in the same scene. Start with “I’m Gyro. Let’s set up your Home.”

**A wizard you can step through.** Show one step at a time. Keep Back and Next in the same place throughout. Skip moves past an optional step. Learn more opens a short explanation or demonstration and returns to the same step with entries intact. Done returns to the person’s Home. Let people leave and resume or replay from Settings. A skipped step cannot grant access, bypass a required PIN or change a system setting.

| Moment | What the person does | Gyro’s cue |
| --- | --- | --- |
| First profile | Choose a name and set a PIN. Identify the first person as Admin and explain any existing Library claim before confirmation. | “Your PIN opens your private space.” |
| Make it yours | Name Home and try a Mood. Both choices belong to this profile. | “What should we call your Home?” |
| Get connected | On a Home device with network permission, show the current connection. If offline, offer Wi-Fi, retry or **Later**. Skip the prompt on a working connection. | “You can keep going offline.” |
| First note | Open Library and choose **New note**. Let the person write something or skip. Never create a sample in their Library automatically. | “Your notes and files live here.” |
| Find it again | Go Home. Open Atlas on the left and return to the same note. | “Atlas helps you find your way back.” |
| Talk or share | Open Conversations on the right. Show the current location and audience before any message. Introduce Shared only where allowed. | “Opening a chat keeps your note private.” |

**Teach the rest where it happens.** Introduce folders when organizing a note, Apps when opening one, and versions when marking a point to return to. When someone asks what Gyro can do, show available help and clearly distinguish optional AI chat from the local guide. When someone chooses Shared, identify the local people who can see it. A connected person needs a specific invitation. Use everyday labels throughout.

**Different ways in.** On an existing Home, an Admin adds a person. Each new profile gets its own introduction. Returning people unlock the last selected profile or switch. On web, iPhone and Android, guide people through the applicable connection, pairing and approved access steps. Use the available panel or compact view. Keep system Wi-Fi and household setup on the device that controls them. Respect [role and child restrictions](../../../adr/0119-profile-connections.md).

**Controls and privacy.** Use built-in local cues even offline and with AI Off. Offer explanations on demand. Never enable a model, microphone, cloud account, import or sharing as part of the tour. Show permission requests separately when someone chooses the action. Resume an interrupted walkthrough after unlock without repeating a completed action or retaining a PIN or network password in progress data.

**Verification for implementation.** Use the [API addresses](../../../adr/0120-home-graph.md) for destinations. Test fresh setup offline, a failed Wi-Fi join, interruption and resume, profile switching, a restricted Child and pairing with limited grants. Reopen the same note by identity and confirm no unintended message, share or AI request. Check remote, keyboard, touch, accessible names and reduced motion.

## Gyro & Plasma

Keep the conversation in the same environment. Make the destination of a request, hardware mute, cancellation, failure and the effect of a proposed action explicit.

- 013 · [Listening](screens/listen.jpg)
- 014 · [Thinking](screens/think.jpg)
- 015 · [Speaking](screens/speak.jpg)
- 016 · [Text conversation](screens/chat.jpg) · [Focus, Chat and named history study](../../../../experiments/plasma-daylight/README.md#conversations-with-gyro)
- 017 · [One-time action approval](screens/allow.jpg)
- 018 · Declined action
- 019 · [Physical mute](screens/mute.jpg)
- 020 · Model unavailable
- 021 · [Plasma settings](screens/mood.jpg)
- 022 · [Gyro settings](screens/persona.jpg)
- 023 · [Idle and Delighted](screens/joy.jpg)

## Files & Migrate

Keep originals intact. Show the destination, progress, what was verified and how to resume. Separate normal file operations from deliberate sharing and deletion.

- 024 · [Files](screens/files.jpg)
- 025 · Browse a folder
- 026 · New folder
- 027 · File actions
- 028 · Rename file
- 029 · Move a file
- 030 · [Document editor](screens/edit.jpg)
- 031 · PDF preview
- 032 · Spreadsheet preview
- 033 · [Photos](screens/photos.jpg)
- 034 · Photo viewer
- 035 · Trash
- 036 · File restored
- 037 · Choose an import source
- 038 · [Choose files](screens/select.jpg)
- 039 · [Import progress](screens/progress.jpg)
- 040 · [Interrupted import](screens/paused.jpg)
- 041 · Verified import
- 042 · Copy file
- 043 · Empty folder

## Media & games

Let cover art and playback take over the frame. Retain the queue and position. A game needs an obvious way to save and return. Seller selection and supported formats remain open.

- 044 · [Film shelf](screens/media.jpg)
- 045 · Shows
- 046 · Film details
- 047 · [Video player](screens/watch.jpg)
- 048 · Music
- 049 · [Now playing](screens/player.jpg)
- 050 · Up next
- 051 · Podcasts
- 052 · Podcast episodes
- 053 · Podcast subscription
- 054 · [Games](screens/games.jpg)
- 055 · Game overlay
- 056 · Saved games
- 057 · Add media
- 058 · Unsupported format
- 059 · Adding media

## Offline Library

Support offline discovery and reading. Preserve source, edition, position and bookmarks across updates. Ebook support is a scope choice.

- 060 · [Library](screens/library.jpg)
- 061 · Search the Library
- 062 · [Offline article](screens/read.jpg)
- 063 · Book reader
- 064 · Bookmarks
- 065 · Collections
- 066 · Add collection
- 067 · Repair collection

## Smart Home & events

Show observed device states. Provide individual switches. If one light fails, identify it and retry just that light. Show current temperature, target, unit and mode together. Require confirmation for a Gyro target and keep the manual controls available with AI off. Show the trigger, optional condition, actions and missed-event behavior before saving.

- 068 · [Smart Home](screens/lights.jpg)
- 069 · Connect Home Assistant
- 070 · Lighting control
- 071 · [Partial scene failure](screens/scene.jpg)
- 072 · Events overview
- 073 · Monthly calendar
- 074 · [Edit an automation](screens/rule.jpg)
- 075 · Choose trigger
- 076 · Activity
- 077 · Missed event
- 078 · Reminder

## Garden Network

Confirm both peers, then choose exactly what they share. Separate streaming from copying. Explain relay consent and what remains after revocation.

- 079 · [Gardens](screens/gardens.jpg)
- 080 · Find nearby
- 081 · Invite a Garden
- 082 · Join a Garden
- 083 · Approve a Garden
- 084 · [Choose what to share](screens/share.jpg)
- 085 · Browse a connected Garden
- 086 · Copy from a Garden
- 087 · Shared access
- 088 · Revoke access
- 089 · Offline Garden
- 090 · Relay settings
- 091 · Private folder

## System & privacy

Give AI Off equal standing. Keep ordinary navigation, search and device controls usable. Confirm requests that leave the Garden and never fall back to cloud silently.

- 092 · [System](screens/system.jpg)
- 093 · Accessibility
- 094 · AI & privacy
- 095 · Cloud permission
- 096 · [Home with AI off](screens/off.jpg)
- 097 · Network & access
- 098 · Pair a phone
- 099 · Paired devices
- 100 · Sound & displays
- 101 · Notifications
- 102 · Review cloud request

## Care & recovery

Protect originals and retained state. Surface a safe next action after interruptions. Explain which services keep running when the screen turns off and what pauses during full sleep.

- 103 · Storage usage
- 104 · Low storage
- 105 · Service health
- 106 · Restart service
- 107 · [Backup & restore](screens/backup.jpg)
- 108 · Backup progress
- 109 · Restore a Garden
- 110 · Confirm restore
- 111 · Restore complete
- 112 · Software update
- 113 · Update recovery
- 114 · [Power options](screens/power.jpg)
- 115 · Full sleep
- 116 · Shut down
- 117 · Restarting
- 118 · Standby clock

## Hardware & access

Adapt to remote focus and couch distance, a smaller built-in screen, a local browser and one-handed phone use. These compositions illustrate intent. Measure the real displays before fixing breakpoints.

- 119 · [TV and controller focus](screens/tv.jpg)
- 120 · [Phone Home](screens/phone.jpg)
- 121 · Phone lights
- 122 · Phone playback
- 123 · [Built-in screen](screens/device.jpg)
- 124 · [Local browser](screens/browser.jpg)
