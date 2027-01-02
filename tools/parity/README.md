# Running Parity against Home

[Parity](https://github.com/CruxGarden/parity) is a standalone CLI. A single
`npm ci` installs [@cruxgarden/parity](https://www.npmjs.com/package/@cruxgarden/parity)
from npm at the exact version in package.json and checks the lockfile integrity
hash. It includes both `parity` and `crux-build`. Keep the CLI implementation
upstream and the Home requirements, adapters and SDK setup here.

### Conversation locations

[Panel checks](../../parity/features/conversation-locations.json) compare the four names resolved by the desktop owner with the Swift and Kotlin panel parsers. The owner checks the private context, creator, message placement and sender Dimensions on eight panel sends. It reopens the scoped rooms with AI Off and checks phone access before, during and after a grant. The browser check counts sends and distinct scopes in Chromium, including a rejected location and a change of panel. Only synthetic titles and counts appear in the observations.

Use a freshly built `HOME_RUNTIME` from this checkout or leave it unset to build the desktop fixture. Run the assigned levels independently. The phone checks run on the host.

```sh
npm run --silent parity -- check --feature conversation-locations --level logic --target desktop --target ios --target android --strict
npm run --silent parity -- check --feature conversation-locations --level ui --target web --strict
```

### Builder apps across clients

The **atlas-apps** checks use a disposable Home with a simulated local model. Each phone sends a question, reopens the answer from History, reviews it and saves it as a note. **Open in Atlas** must reach that note and **Back** must return to Gyro. Home checks the transcript and verifies the Library copy contains only the answer. Web also returns from Atlas to run a file command. Paired HTTPS checks distinguish two notes with the same title by ID and verify upload, favorites and Gyro permissions.

Web and both phones search a synthetic local Wikipedia edition, turn a page forward and back, return to the same search and reopen the article. Replace the test edition while the article is open. A page turn must clear the previous article and results, keep the query and wait for another search. Open the new result. Each phone then loses its Wikipedia grant before the next page. The phone must clear the article, results and query, and Home must refuse the request before reading the source. The web trial simulates that refusal. Paired HTTPS checks show that read-only access works with AI off and that granting access again requires a fresh search. Home reconstructs over 100,000 UTF-16 units of text, including emoji, and rejects invalid pages, a different device and withdrawn permission during reading. Home reads at most 4 MiB of source per request and serves up to 12,000 UTF-16 units per page. Selections expire after ten minutes of inactivity or eviction from the 256-entry list. These fixtures leave real inference, speech, codecs and physical device performance unverified.

AC-atlas-apps-17 uses two personal Homes in Chromium for reviewed edits to an original, a guest copy, private play and shared music. The [lost save check](../../apps/home-web/tests/builder.test.cjs) interrupts a copy request, continues the live edit and checks that only an explicit retry sends the frozen text and private name. The [two-peer check](../home-runtime/atlas-builder.test.cjs) holds a save reply, disconnects the peer and confirms that the private name and reviewed version survive. It also checks that the last shared draft remains available separately. AC-atlas-apps-18 exercises the isolated phone visit page with two Chromium peers and a simulated device archive. Hold the greeting back until a chat and a Builder invitation have arrived. The recipient sees both after negotiation and still chooses whether to join. With receipts disabled, only the recipient can save that message. Start a draft review, enter a private name and have the peer change the text and leave. Confirm that the earlier version saves only after approval. Check the later edit under Last shared draft, then cancel without another save. Both are web assignments. Swift and Android archive checks and the native transport tests cover separate layers. Neither web result certifies a phone call on hardware.

Use the SDK and Home runtime setup below. Each check uses temporary Homes. The WebRTC exercise needs Chromium and the paired tests need the corresponding simulator or emulator.

```sh
npm run --silent parity -- check --feature home-navigation --target desktop --strict
npm run --silent parity -- check --feature atlas-apps --target web --strict
npm run --silent parity -- check --feature atlas-apps --target 'ios->desktop' --strict
npm run --silent parity -- check --feature atlas-apps --target 'android->desktop' --strict
```

For reader recovery without starting a phone, compile [the Swift check](../../apps/home-ios/tests/OfflineReaderCheck.swift) with `trial/OfflineReader.swift` or [the Kotlin check](../../apps/home-android/tests/OfflineReaderCheck.kt) with `trial/OfflineReader.kt`. Both check that a failed page turn preserves the current article, switching search or edition drops old hits, and an access refusal clears even the query. Paired failures report a test source line when available. Keep raw simulator logs and pairing data local.

For a focused run with screenshots, use `GARDEN_APPS_TRIAL=1` alongside the normal paired runtime and output settings. Both phones tap **#mist** in Meta and check that the graph shows Dewdrop and Observatory without Night sky. After restoring the note, **Show in folder** must select Dewdrop, and Back must return to Meta. The web trial holds a tag request while a 101-item Library is open to check that unrelated neighbors never appear. A separate trial finds file 102 in its folder and returns to a filtered graph.

Both phones find Gyro by name from Settings and return by Back and Forward before testing the address and the app player. Home observes the ID and exact path on both visits. Web checks paging, duplicate names in different folders, a move during selection, and the difference between a note named Calendar and the installed tool. Home must see its Gate and Graft again on Forward. The paired fixture checks that the original is unchanged after play. It grants Builder separately. Each phone previews a new app, saves it to Library, edits a task, opens the shortcut in Apps and removes it. Home checks that exactly one app with that name remains, the task is intact and the shortcut is gone. The paired trial captures the editor in `app-author.png`. The browser checks the grant, cancellation and immediate revocation. Web also checks an invalid address, manual app launch and the exact Growth address across views and history. It explicitly grants note versions after pairing, saves the current text as Morning, restores Early light and inserts a Settings link through the phone picker. The owner verifies the saved text and the link by ID. The paired clients open Gyro from Home with separate grants for Calendar and a single simulated light. They cancel a blank timer request, review a typed request to turn on Study, cancel and return to Gyro. The owner checks for zero light writes. The web checks include the standalone Builder editor and its shortcut, note linking and restore, both Gyro prompts, and four media views across a nested import. Those files exercise category membership and navigation only. Playback uses separate fixtures. The browser also opens Migrate, chooses a folder, rejects a hidden file, cancels a visible selection and chooses the same file again. Only the approved import may reach Home. Back returns to Migrate.

### Environment

From the repository root, use Node from .nvmrc and Python 3.12.

```sh
npm ci
npm run verify
npm run parity -- plan
npm run parity -- tasks --feature weather --role qt
npm run --silent parity -- dispatch --feature weather
```

Root verification includes CLI integration tests, adapter checks, and a React server render.
It does not require Qt. Use `npm run verify:home` to run the actual desktop
checks on a Mac with the tools below. Use `npm run parity -- check` for the
whole project, including [paired phone trials](#connected-native-checks) on a prepared Apple silicon host. Every registered test runs against a fresh build. A planned
case has no result. A missing required case or a failed test blocks the check.

## Check Smart Home and Calendar

Run the two native Smart Home review models without devices. The [adapter](appliances.py) compiles the Swift and Kotlin receipt suites. It reports the reviewed lamp, Evening retry label, thermostat label and whether a second matching lamp was accepted. Requires Swift on macOS for iOS, and Kotlin and Java for Android. The paired UI checks still require their platform runtimes.

```sh
npm run --silent parity -- check --feature household-controls --target ios --level logic --strict
npm run --silent parity -- check --feature household-controls --target android --level logic --strict
```

The [owner check](probes/owner/CMakeLists.txt) builds FileSession with its visit headers for both the Qt panel and browser handoff. Keep Qt’s automatic meta-object generation enabled for these headers even in Calendar tests. A missing visit vtable here prevents the owner from launching.

AC-calendar-alerts-7 delays a pending reply until a short remote timer has expired. A hidden Home that was listening at the deadline must wait for a fresh due response, make one claim and play one chime. Reopening Home after the deadline must stay quiet.

AC-calendar-alerts-6 starts a timer on a second client while a cancellation reply is held and Home is hidden. Observe the pending cancellation at chime time, one cancellation request, one matching delivery claim and one chime. A late response must not replay the sound or the request.

AC-calendar-12 checks the two occurrences of 1:30 a.m. on November 3, 2024 in Los Angeles. The desktop and web controls each save the default one-hour suggestion twice with different start times. Check that Home receives distinct timestamps one hour apart. The phone Calendar logic tests separately check the original time of a snoozed item, including seconds, after reselecting the same local minute.

The desktop and web Calendar checks follow skipped dates into Month by schedule identity after a rename. For calendar-alerts, hide Home with a stalled Calendar list and an armed reminder. Expect one deadline check, one simulated chime and zero schedule writes. The late list must leave the due count intact. This covers a running app or an opted-in browser tab. Test closed-app delivery separately.

Install the Home runtime dependencies and Chromium first. The web check prepares a fresh source kit and runs the bundled client on loopback. It uses a synthetic phone, simulated speech and test appliances. It needs no accounts or real microphone.

```sh
npm ci --prefix tools/home-runtime --ignore-scripts --no-bin-links
node tools/home-runtime/node_modules/playwright/cli.js install --only-shell chromium
npm run --silent parity -- check --feature household --target desktop --level logic --strict
npm run --silent parity -- check --feature calendar-owner --level ui --target desktop --target web --strict
npm run --silent parity -- check --feature household-controls --target desktop --target web --level ui --strict
npm run --silent parity -- check --feature calendar --target desktop --target web --level ui --strict
npm run --silent parity -- check --feature calendar-alerts --target desktop --target web --level ui --strict
npm run --silent parity -- check --feature calendar --level logic --strict
npm run --silent parity -- check --feature household --target desktop --target web --level ui --strict
```

For the desktop checks, set `QT_HOST` to the desktop Qt SDK as below. The [Qt adapter](household_qt.py) drives the real panel offscreen. Both Qt and Chromium must report the counts on three selected dates and return to Today. The logic check also needs Swift and Kotlin. It groups the instants on either side of two local midnights around a 23-hour day on all four clients. The paired household trials separately cover finding a task by date, changing months, returning and completing the task.

AC-household-22 uses the [desktop owner](probes/household.cjs) with a controlled clock. Arm a timer and reminder for the same time. Claim just one, check the optional shutdown handoff, then claim the other. Expect one chime, no repeated slot and two history entries.

AC-calendar-alerts-5 holds a cancellation while a different reminder comes due. Qt and Chromium must request delivery of the other reminder once, leave the cancellation pending and refresh after the reply. The delayed item must stay silent. This exercises a running Home with sound enabled.

[Calendar alerts](../../parity/features/calendar-alerts.json) covers an external save and cancellation overlapping a poll and a lost deadline read followed by one chime. A second client that loses the playback claim must stay quiet. The Qt check hides Calendar and also tests a slow appliance request. The Chromium checks simulate the Page Visibility change, drop a real read, hold a stale reply and verify the handoff between two tabs using a simulated audio output. Check actual browser throttling and audio separately. The [packaged pipe test](../home-runtime/home.test.cjs) separately checks that a browser save sends only one anonymous wake. The [hidden-window test](../../apps/home-desktop/tests/CalendarAlertsCheck.cpp) runs the native clock without an exposed window or audio output.

[Household controls](../../parity/features/household-controls.json) groups the three common UI journeys previously covered by AC-household-5, 6 and 17. Qt drives the real panels with scripted replies. Chromium checks the bundled app against a disposable owner. Both cancel a voice request before confirming a fresh one and check the lamp, 70 degree target and Evening controls. The [owner probe](probes/household.cjs) verifies which devices actually receive a retry.

[Calendar on Home](../../parity/features/calendar-owner.json) carries the former AC-household-4, 10, 13 and 20 into a shared desktop and web check. Keep the same numbered cases under AC-calendar-owner. Both clients must pass all four. The three household UI cases now run twice. For the web target Chromium uses an in-process Home. For the desktop target the [Qt fixture](probes/owner/handoff.cpp) starts the packaged FileSession in a temporary profile on macOS with AI off. A [private pipe](probes/owner/handoff.cjs) takes the URLs from Open in browser and Manage devices to Chromium. These are desktop actions that deliberately use local browser controls. The test invokes FileSession directly and does not drive the Files menu or the system browser.

AC-household-8 and 9 verify separate Calendar and appliance permissions, withdrawal and continued Files access. Only the temporary test bundle restricts phone pairing to loopback. AC-household-21 sends a reminder through FileSession, holds Chromium in the background, drops a deadline read and verifies one simulated chime across two tabs. All three checks require a Qt launch on the desktop target. Keep launch fragments and invitation codes out of test reports. The TV has no permission-management shortcut.

On macOS, the [Qt test](probes/owner/tst_owner.qml) uses the same Qt SDK, CMake, Ninja and runtime dependencies as the desktop build. It starts the packaged Home service through [FileSession](../../apps/home-desktop/garden-view/FileSession.h) under a temporary profile. It drops the first successful save reply, retries via the remote control path, snoozes the reminder, cancels an edit and saves the next one. The test reopens the same profile in a new owner process to check Activity and the event time. A live timer expires with Calendar closed. The test samples the stereo waveform in memory at 48 kHz and checks for silence on reopen and on a second muted timer. It never starts an audio device.

On a [prepared phone test host](#connected-native-checks), run the focused Calendar checks one at a time. These use a disposable owner and a fresh simulated phone. The fixture grants Calendar separately from Files.

```sh
npm run --silent parity -- check --feature calendar --level pair --target 'ios->desktop' --strict
npm run --silent parity -- check --feature calendar --level pair --target 'android->desktop' --strict
```

AC-calendar-11 checks an optional due count while browsing Files and Atlas. After observing two due items in both places, withdraw only Calendar on Home. The number must disappear. Restore the grant, reopen Calendar and check that the option stays off. Home checks that the schedules and their history did not change. The Swift and Kotlin tests in the [Parity workflow](../../.github/workflows/parity.yml) separately exercise stalled reads and expiry without a device.

AC-calendar-8 on paired phones and AC-calendar-9 on desktop and web check the same three counts. Show due keeps both due titles, hides the future event and Show all restores the event once. The owner verifies the schedule and activity are unchanged. A separate snooze or external update empties the filtered list and leaves a way back. Only timers and reminders can request a chime. A phone deadline prompts a read while Calendar is open.

AC-calendar-6 filters two skipped occurrences on each phone. Only one still has a later occurrence on Home. The trial opens its new date after a rename, verifies one item there and checks that the owner's agenda is unchanged.

AC-calendar-3 follows the same steps as AC-calendar-1. Each phone selects a date with two items, follows one in the next month, checks an empty date and returns to Today. AC-calendar-5 snoozes a daily task and renames it. The owner checks exactly 600,000 milliseconds from receipt to the snoozed time, the original occurrence in completion history and the next local day. AC-calendar-4 then removes the seeded items and drops two successful save replies on the disposable owner. Each phone refreshes and explicitly retries the first save. The owner checks the original packet, revokes Calendar after the second save and expects two items from three submissions. The phone must hide the retry and all entries when access ends. Report these results as paired checks. The hosted single-client workflow has no phone simulators and the standalone phone UI checks remain planned.

The [browser adapter](household_web.py) reports observed state from [Chromium](../home-runtime/browser.test.cjs). The UI checks cover save retries, due and skipped items, schedule history and editing, observed controls, light and thermostat speech review, Calendar access, appliance sharing and opt-in timer and reminder sound. The audio test inspects the samples without playing them. CI also runs [Swift cancellation](../../apps/home-ios/tests/GyroReviewCheck.swift) and [Android delayed upload](../../apps/home-android/tests/ReviewUploadCheck.kt) checks without live services. Five desktop logic checks include a duplicate timer confirmation, restart and a single alert after advancing the test clock one hour. The installed Qt companion check also enters the timer request through Message Gyro and confirms the deadline. Never report simulated speech as a hardware pass. The [connected native checks](#connected-native-checks) exercise the iOS and Android interfaces against a disposable owner. Run those checks through Parity with the pair commands below.

## Open the dashboard

Download the `parity-<commit>` artifact from a [Home feature parity run](https://github.com/CruxGarden/crux-garden/actions/workflows/parity.yml).
Extract it and open `parity.html` offline. The accompanying `parity.json` records
the same checks. A planned check still needs evidence. Select a result to see
what the client actually did.

To generate the same report locally with the toolchains below, keep the files
outside the checkout so they do not affect the Git status.

```sh
npm run --silent parity -- check --target desktop --target web --target ios --target android --json > ../checks.json
npm run --silent parity -- dashboard --report ../checks.json --name "Crux Garden" --out ../parity.html
```

For editing, run `npm run parity -- dashboard --serve` in a trusted checkout.
Keep the loopback URL private. Feature creation writes to `parity/features`.
Client launches and screenshots require [local configuration](https://github.com/CruxGarden/parity#work-locally).
Stop the server with Ctrl+C.

## Taking a task

1. Agree on the feature spec in [parity/features](../../parity/features) and
   observe the missing or failing case. Record the contract in a clean commit.
2. Run `npm run --silent parity -- dispatch --feature weather --role qt`.
   The JSON lists the base commit, dependencies, allowed paths, checks and
   acceptance criteria. Give it to an agent or open the same role with
   `tasks`. Dispatch does not launch workers.
3. Run the verification command in the task using the local CLI. For example,
   `npm run parity -- check --feature weather --target desktop --level ui --strict`.
   Use `npm run parity -- review --feature weather --role qt --base FULL_SHA`
   to compare changed paths with the contract commit. Check the diff too.
4. After integrating the clients, rerun the whole check. Keep the JSON from
   that revision. Do not infer full parity from one target or a passed gate.

## Check manual weather

Run the [weather contract](../../parity/features/weather.json) with the published CLI.

```sh
npm run --silent parity -- check --feature weather --level ui --target desktop --target web --strict
npm run --silent parity -- check --feature weather --level logic --target ios --target android --strict
npm run --silent parity -- check --feature weather --json > ../weather.json
npm run --silent parity -- dashboard --report ../weather.json --name "Crux Garden" --out ../weather.html
```

The [desktop runner](probes/home.h) reads the live Settings controls. The [browser test](../home-runtime/browser.test.cjs) observes the WebGL 2 uniforms and samples rendered pixels after Clear, Rain, Storm, Snow and Clear. It checks an interrupted transition, reduced motion, Atlas and reload. The [mobile runner](weather_mobile.py) checks the actual Swift and Kotlin interpolation and final inputs. It does not drive a phone.

For the separate paired UI trials, choose **Weather** beside Lighting. Check the scene through Snow, relaunch the paired client, check that Snow remains selected, then return to Clear. Review the [iOS](probes/files/PairedTests.swift) and [Android](android-trial.py) screenshots for visible precipitation. The web preference lasts for the tab. Phones retain their own choice locally. No location, forecast service or household permission is involved.

## Test environments

- **Qt desktop** uses the actual [Home](../../apps/home-desktop/README.md)
  sources. On macOS, install Qt 6.9.3 including Quick, Test, Multimedia and
  Shader Tools, CMake, Ninja, NumPy and Git. Set QT_HOST to the macOS Qt
  prefix. Building the kit fetches a pinned Plasma revision. Only the temporary
  kit substitutes the [test harness](probes/home.h) for the demo check.
  QTest sends mouse clicks to the offscreen Settings controls. The probe reads
  the selected label, lighting inputs and panel tint or weather inputs. This
  measures UI behavior, not GPU output or frame timing.
- **React web** uses esbuild and server-rendered options in Node. This checks
  an initial component independently of the public website. The Calendar,
  household and weather UI checks also use the bundled app in Chromium.
- **Swift iOS** typechecks against the iPhoneOS SDK with Xcode. The model runs
  on macOS. **Kotlin Android** runs the model on the JVM. Install a JDK and
  kotlinc or set KOTLINC to Android Studio's compiler shell script.
- Paired UI trials exercise the SwiftUI and Android screens with disposable Homes.
  [Conversations](../../parity/features/messages.json) persist between local profiles.
  Run `npm run --silent parity -- check --feature messages --level ui --target web --strict`
  for the bundled browser, explicit attachment downloads, revoked device grants and
  two addressed synthetic models. The installed desktop check uses `--check-profiles
  --ai-off --silent` to verify the PIN picker, Atlas, full workspace rendering and compact return.
  Connect uses live invitations and explicitly saved local copies. It has no account
  inbox with automatic thread storage or replay across visits.

## Guided setup

Run `npm run parity -- check --feature guided-setup --strict` with the built
Home runtime, Playwright Chromium, Swift, a JDK and Kotlin. Set
`ANDROID_JSON_JAR` to the host JSON jar pinned in
[parity.yml](../../.github/workflows/parity.yml) or use the copy CI puts in
`RUNNER_TEMP`. The adapter checks its SHA-256 before use.

The browser saves a private note and returns to it in Atlas. Swift and Kotlin
test guide progression and permission loss. The separate `files-access` paired
journeys use Learn more, Next, Back, pause and resume after a real pairing on
the simulator and emulator. Desktop runs the installed profile journey in
`home-navigation` with AI off. No physical call is covered here.

## Garden navigation on phones

The [Swift](../../apps/home-ios/GardenNavigation.swift) and
[Kotlin](../../apps/home-android/GardenNavigation.kt) models use a local
snapshot. The [adapter](garden.py) converts the Qt [sample](../../apps/home-desktop/garden-view/sample.json)
to opaque IDs. Both probes reverse the input order and check that cycles and
duplicate identities are rejected. The CLI compares their observations to
the same six [logic criteria](../../parity/features/garden-view.json) as Qt.

```sh
npm run parity -- check --feature garden-view --level logic --target ios --strict
npm run parity -- check --feature garden-view --level logic --target android --strict
```

The test opens Across the Stillwater, dismisses its preview, follows the score,
returns to the film, tries a cyclic move, moves and undoes the film, then finds
Estuary with its ancestors. Moves and Undo touch only the synthetic snapshot.
The actions run on macOS and the JVM during normal checks. A separate local
trial ran the [Swift probe](probes/garden/main.swift) with the iOS Simulator
SDK and the [Kotlin probe](probes/garden/Garden.kt) as DEX on an Android
emulator. These observations cover model state.

### Compact Android trial

The optional [Android trial](../../apps/home-android/trial/GardenTrial.kt)
uses native controls and draws a projected one-hop map with straight lines
and tappable pearls. Navigation tests use the bundled sample. The APK has
the internet permission for opt-in [personal phone pairing](../../apps/home-desktop/README.md#pair-a-personal-phone) and a temporary signing key. Each build has a new
identity for signing. Use a disposable emulator and keep this out of releases.

On an Apple silicon Mac, set ANDROID_HOME and JAVA_HOME. Install Android
platform 35, Build Tools 36.0.0, platform tools, the emulator and the arm64
Google Play API 35 image. Use Kotlin 2.1.21, or point KOTLINC to Android
Studio’s compiler script. Reserve port 5582 and at least 8 GiB for the
temporary device. After `npm ci`, run

```sh
export GARDEN_ANDROID_OUTPUT="$(mktemp -d)/trial"
npm run --silent crux-build -- run android-trial --json
```

The [check](android-trial.py) builds the APK, starts an isolated virtual
device, verifies its identity and sends Android input events to controls
located through the accessibility hierarchy. It checks the selected film,
preview, Atlas, score, system Back, moving, Trash, restore and tags. Results include screenshots and
`build/GardenTrial.apk` under GARDEN_ANDROID_OUTPUT. Omit the variable to
discard the trial after testing. The emulator is removed either way.

The separate trial does not count as a required Android UI runner. It needs
a local SDK and covers part of the navigation contract. Promotion to a
Garden, resizing, full 3D interactions, hardware performance, system file
access and testing on household hardware remain open. The [paired trial](#connected-native-checks) exercises a disposable Home owner.

### Compact iOS trial

The [SwiftUI trial](../../apps/home-ios/trial/GardenTrial.swift) runs on
iPhone Simulator. It reads the same sample directly from its app bundle
and uses the [Swift navigation model](../../apps/home-ios/GardenNavigation.swift).
Browse a film, open its illustrated preview, go back, switch to Atlas, tap
the Tidal Forms pearl and open the score. Back twice restores the film
in Atlas. Browse keeps that selection. The images are generated cover art.
The sample stays offline. The separate Connect to Home view can use a personal phone grant.

Use an Apple silicon Mac with Xcode, the iPhone 17 device type and the
iOS 26.5 Simulator runtime installed. Run `npm ci` and supply
a new output directory outside the checkout. Run from the repository root.

```sh
export GARDEN_IOS_OUTPUT="$(mktemp -d)/trial"
npm run --silent crux-build -- run ios-trial --json
```

The [runner](ios-trial.py) creates a fresh simulator, runs the
[UI test](../../apps/home-ios/trial/NavigationTests.swift) and removes
that simulator on success or failure. It checks for screenshots,
including `map.png`, `meta.png` and `tagged.png`. The output also contains
`build.log`, `trial.xcresult` and the simulator app under
`derived/Build/Products/Debug-iphonesimulator/`. For manual exploration,
open the GardenTrial Xcode project in apps/home-ios/trial and run the
shared GardenTrial scheme on an iPhone simulator.

This job covers a portrait workflow with a static night palette and
projected neighbors. It leaves the two full UI criteria planned. No
physical phone build, filesystem edits, real media playback or 3D
performance measurements are included.

## CI and reports

[Home feature parity](../../.github/workflows/parity.yml) checks relevant pull
requests and main. It runs single-client checks and uploads the result. The hosted runner lacks the paired test devices. The separate pair checks need fresh results on the Mac test host. It has read
access and performs no release steps. Reproduce the report locally with

```sh
npm run --silent parity -- check --target desktop --target web --target ios --target android --json > /tmp/home-parity.json
python3 tools/parity/summary.py /tmp/home-parity.json
```

Run `npm run parity -- check --strict` to require every planned case as well.
It should fail until every target has evidence.

## Crux Garden Build

Use `npm run --silent crux-build -- plan clients` after `npm ci` to inspect
the [job manifest](../../crux-build.json). The `clients` job runs workspace
verification and shared checks with the Home SDKs. The
[Garden View instructions](../../apps/home-desktop/README.md#garden-view-preview)
explain how to retain and launch the Qt build.

The `garden-owner` job also needs the [local API checkout](https://github.com/CruxGarden/api/commit/849c39a)
at `../api` with its dependencies installed. Use Node 22.19.0 and Qt.

```sh
npm run --silent crux-build -- plan garden-owner
npm run --silent crux-build -- dispatch garden-owner
npm run --silent crux-build -- run garden-owner --json
```

The manifest connects workspace verification, the desktop tests, the Qt
sample build, the sibling API runtime and a disposable placement check.
The optional `remote-task` target adds the [isolated remote access tests](../../experiments/remote-task/README.md#stored-draft-integration)
with Rust and Node. It reuses `local-runtime` and `files` without requiring Qt.
Check the
reported revisions and dirty flags before distributing assignments.
Dispatch only exports job information. Path scopes are advisory.
Run only trusted manifests, and keep reports private.

The eventual in-app Build view should let a user inspect prerequisites,
choose a target, run a reviewed job, see failures and replay a failing test
or give it to an agent. Opening or previewing a Crux must never start a job.
The interactive Build view and worker scheduling are still proposals.

## Home as a Garden

`npm run --silent parity -- check --feature home-navigation` installs a fresh
service kit on macOS and opens an isolated Garden. The Qt probe reads Home's
members from the map, visits Apps, returns to the same note and opens it in
Files. It also navigates to Migrate in the second row, reviews a temporary
export, confirms the copy and recognizes the same export on the next review.
It then combines two part folders whose River.txt files have different
contents and checks the collision count before confirming. Finally, it
checks a local folder, compares River.txt to its five-byte unedited
Library copy, copies the changed file into a second batch and
verifies that the next review finds nothing new. The watch check opts in,
temporarily moves the synthetic source out of reach, checks the failure
and previous success in **Check status**, then restores the folder,
reviews an edit and stops watching it. The transfer
history check opens the latest receipt, verifies the file and byte counts,
checks all three local versions of one original after disconnecting,
visits an older unchanged batch and returns. The checked copy test opens
the results again, advances past a same-name copy and verifies that
**Show in Library** selects the second Crux ID. It waits for each dialog to
finish opening and resolves changes to the layout before pointer input. The separate
[service tests](../home-runtime/home.test.cjs) exercise the timer,
relaunch, lost access and the HTTP boundary. The required
target is Qt desktop. The browser Files client and mobile
trials do not yet implement this complete journey. Keep the outstanding observations
planned until there is a runner on each client. The older `garden-view` checks
exercise the sample and separate mobile logic.

## Start on one client

A feature can start on any client. Implement a complete journey there and
test it against a disposable Garden. Then specify the user outcome and data
invariants. Keep layout, gestures and platform conventions with each client.

For [personal Files](../../parity/features/personal-files.json), the reference
is the [installed Qt journey](../../apps/home-desktop/navigation/HomeJourney.h).
It finds a note by its contents, moves it and returns it to its parent, then
hides and restores it with the same identity. The desktop uses undo. The
browser uses a destination picker, history and a restore action. A phone can
use a native menu and sheet. All clients must preserve placement and identity.
Switch between Graph and Meta without losing selection. Assign two tags
and find the same item once by a case-insensitive tag query. The shared
checks cover these five outcomes. They leave gesture design and rendering
to each client.

The web UI checks also exercise original previews and local Undo and Redo. AC-personal-files-7 verifies the note text in both directions, its identity after undoing creation and the disappearance of replay controls after a desktop change. The [owner checks](../home-runtime/home.test.cjs) reject stale, cross-tab and cross-device replay attempts.

For AC-personal-files-8, run the commands below separately on a prepared simulator or emulator host. Each test uses a disposable Home and a fresh pairing. A conflicting draft must survive. Save the edit, undo it, redo it and restart the phone app. The phone checks the controls and visible text. The owner independently checks the four responses (409, 200, 200, 200), stable note identity, location and final text. No ticket or note contents belong in the report.

```sh
npm run --silent parity -- check --feature personal-files --level pair --target 'ios->desktop' --strict
npm run --silent parity -- check --feature personal-files --level pair --target 'android->desktop' --strict
```

The [Files access trial](../../parity/features/files-access.json) checks the final permission changes independently of the long household tour. The phone keeps a denied local draft, hides editing for a reader and clears content and navigation on withdrawal during Meta and Back. The owner separately checks the three denials and unchanged note. Run each command on its own simulator or emulator host.

```sh
npm run --silent parity -- check --feature files-access --level pair --target 'ios->desktop' --strict
npm run --silent parity -- check --feature files-access --level pair --target 'android->desktop' --strict
```

**Atlas Meta** shows dates in local time, a media type when known and a
folder trail of up to three levels. The [browser check](../../tools/home-runtime/browser.test.cjs)
contrasts a WAV and a note named like one, checks a five-title preview and
expires the session. The paired [iOS](probes/files/PairedTests.swift) and
[Android](android-trial.py) trials follow the parent from Meta, check the
count and return to the original item. Run those separately from the
model checks. The Files adapters build a fresh owner per client from
the installed runtime dependencies. The desktop source kit runs the full
owner suite. Avoid overlapping dependency installs in the same checkout.

1. Commit the contract, probes and allowed paths. Require each intended target.
   Before adding a runner, confirm its strict check reports the missing case.
2. Run `npm run --silent parity -- dispatch --feature personal-files --json`.
   Give each role its own checkout at the returned base. Keep the API and
   cross-client contract changes separate from individual client changes.
3. Run the task's strict check. Review **each role before integration** with
   `npm run parity -- review --feature personal-files --role ios --base FULL_SHA`.
   Reviewing a combined branch as a single role correctly flags unrelated files.
4. Run a fresh check after integrating. On the Mac test host prepare Chromium
   once for the pinned Playwright version.

```sh
npm ci --prefix tools/home-runtime --ignore-scripts --no-bin-links
node tools/home-runtime/node_modules/playwright/cli.js install --only-shell chromium
npm run parity -- check --feature personal-files --level logic --strict
npm run parity -- check --feature phone-files --target ios --target android --level logic --strict
npm run parity -- check --feature personal-files --level ui --target web --strict
npm run --silent parity -- check --target desktop --target web --target ios --target android --json > /tmp/home-parity.json
```

The web runner drives Chromium at phone width. The Swift and Kotlin probes
receive disposable Home snapshots through a local test harness. The harness
submits their placement proposals to the actual loopback API and reads back
the results. No session grant is passed to either phone model. This checks
logic. The separate compact trials use local sample state that resets on app
restart. Their file menus support search, tags, move, Trash and restore. They never pair during these sample checks.
Test the connected view separately against a disposable owner. Use an
editable device grant to save a Note, force-stop the app, reopen it and
verify both the phone text and the desktop copy. Revoke the grant and
confirm that a subsequent refresh fails. Never put a pairing code in a
screenshot, test fixture, commit or log. Use the optional simulator jobs
above to exercise the native controls. Leave complete map and device checks
open until they run at those levels.


### Connected native checks

Use the same Xcode, Android SDK and Java setup as the sample trials. Install Home runtime dependencies as above. [The adapter](household_pair.py) builds a fresh Home service and boots a disposable phone. Run the two checks in sequence on the Mac test host. Allow up to 20 minutes
for the full iPhone tour and 27 for Android, including device cleanup.
The published CLI limits each runner to 15 minutes. The longer budgets above apply when running the native scripts directly. The Android household check selects Daylight, exercises Calendar and Smart Home, then edits and reopens a note after both grants have been withdrawn. Home verifies the saved content. This check leaves the complete lighting cycle, Atlas traversal and file organization to their own tests and the full native tour.

```sh
npm run --silent parity -- check --feature household --level pair --target 'ios->desktop' --strict
npm run --silent parity -- check --feature household --level pair --target 'android->desktop' --strict
```

Run permission withdrawal separately so it has its own fresh phone and time budget. The fixture holds valid Gyro replies for a timer and a light, backgrounds the phone, withdraws each grant and then releases the reply after the phone sees the denial. No appliance or Calendar control should return. Files must stay available. Only counts and the Files result enter the report.

```sh
npm run --silent parity -- check --feature household-controls --level pair --target 'ios->desktop' --strict
npm run --silent parity -- check --feature household-controls --level pair --target 'android->desktop' --strict
```

The Android withdrawal trial opens the notification shade over a typed Gyro draft and again over an enabled confirmation. Android keeps the activity resumed while focus moves to the shade. Dismiss the draft, the two-hour timer confirmation and the Study light confirmation on loss of focus. Require fresh requests for the withdrawal check. After pressing Home, wait for the launcher to take focus before withdrawing the grant and reopening the app. The owner must see zero commands and Files must remain usable. The [Android focus fixture](../../apps/home-android/tests/CalendarFocusCheck.py) also checks a delayed refusal after a manual refresh and a device change during a Gyro light review.

On a prepared Mac, test iPhone access withdrawal with the actual SwiftUI panels and a simulated owner. The fixture holds a timer review, a task completion, a light review and a switch command in turn. Each denial must clear the controls even if the original request never finishes. It also checks that writes are never replayed. If a light changes during a Gyro review while access is still valid, the review expires and the user can refresh without pairing again. A separate case follows a snoozed timer across the end of the month. The [deadline cases](../../apps/home-ios/tests/PendingAccessTests.swift) drop the first read and check the next answer for due, removed, denied or unavailable. On Android the [Calendar checks](../../apps/home-android/tests/AgendaMonthCheck.kt) also exercise the deadline window and error classes. The running phone may retry one lost deadline read and cannot claim a chime. These checks do not cover alerts after closing Calendar. This test needs no pairing code or speech permission.

The same iPhone fixture includes `testManualTemperature`. It checks a 0.01 °F adjustment, a rejected off-step entry, Cancel, Refresh and explicit confirmation of a decimal-comma target. The synthetic owner must observe only the confirmed change. The [web tests](../home-runtime/household-access.test.cjs) also delay a chime approval until after the hidden Calendar has changed. Check both a single cancelled reminder and an unaffected reminder in the same batch.

```sh
work=$(mktemp -d)
GARDEN_PENDING_ACCESS_TRIAL=1 GARDEN_IOS_OUTPUT="$work/held" python3 -B tools/parity/ios-trial.py
```

Run the longer household tours separately.

```sh
npm run --silent parity -- check --feature household --level pair --target 'ios->desktop' --strict
npm run --silent parity -- check --feature household --level pair --target 'android->desktop' --strict
```

Each check pauses on all three Gyro previews to confirm that no timer has started and no light or thermostat write has occurred before its confirmation. It reads actual task and timer history, grant status, the final thermostat and light readings, and the order of writes from the [test owner](probes/files/linked.cjs). A test must also finish the Files and Atlas journey. The report excludes invitations, logs and screenshots. These are simulated appliances and phones.

For local diagnosis with screenshots, use a freshly built Home runtime with its target SQLite addon installed. Choose new output directories each time.

```sh
export GARDEN_PAIRED_RUNTIME="$HOME_RUNTIME"
GARDEN_IOS_OUTPUT="$out/paired-ios" python3 -B tools/parity/ios-trial.py
GARDEN_ANDROID_OUTPUT="$out/paired-android" python3 -B tools/parity/android-trial.py
unset GARDEN_PAIRED_RUNTIME
```

Each run creates an empty owner, a synthetic Note, an Observatory folder and
single-use loopback invitations. The iPhone UI test builds in a temporary
checkout. Android routes one port into a new emulator. The app pairs, edits,
relaunches, visits Graph and Meta, moves the Note in both directions,
trashes and restores it, assigns a tag and views the matching graph.
The test owner also revokes a read-only phone while preparing a Meta response, then revokes a second read-only session just before Back. Each phone must hide the Note, its contents and history controls. A separate draft test preserves unsent input for manual recovery. These checks use a second active grant so the phone receives an explicit refusal. Removing the last grant can instead look like an offline Home.

The owner independently checks the final ID, parent, text and tags.
Keep build products and test logs private. Never supply a real device
invitation. This does not test Wi-Fi discovery, physical devices or store
signing. Leave the variable unset to exercise the separate sample.

### Check the connected Plasma scene

The bundled Home browser, SwiftUI trial and Kotlin trial use a [compact
scene](../../apps/home-scene/plasma.frag) derived from the Qt Understory
and Gyro studies. Orbit adds a blur pass to the forest. The foreground uses three rotating
tubes and an occluding sphere. The garden layers folded flowers over haze.
Qt remains the reference for material and motion. Keep these checks separate
from the Files logic results.

1. Pair a disposable phone, reopen Files and switch to Graph. The pearl
   network needs the space occupied by Gyro in Files. Check a Note, a
   tag and its matches. Look for clipped labels and motion behind text.
2. In the upper menu choose **Lighting** and then **Dawn**. Compare the
   flowers and panel color with Home in a browser. Switch to Night and
   Midnight. The sky and panels should become neutral. Check that the
   flowers, Gyro and Plasma icons still show soft color. Check all eight
   app marks in the native capture. Select **Local time** to follow the device clock, then
   relaunch the phone app to check that your selection persists.
3. Check reduced motion on the host. Rotate a phone, bring up the keyboard,
   scroll and return from the background. Verify no display work continues
   in a hidden page. Measure the device's frame times and energy use before
   choosing the effects budget. Emulator captures establish appearance only.

4. Check **Graph → Orbit → Next → Browse → Orbit → Graph** with animations
   disabled. Look for the darker, softer forest behind sharp icons and
   captions. Turning should keep the lighting steady. Browse and Graph
   restore the original light. In Qt, put Orbit beside Graph, narrow
   the window to tabs and check each background again.

On a Metal Mac, check the iPhone blur and brightness against the shipped
shader in portrait and landscape without pairing a phone. From the repo root run

```sh
xcrun swiftc -O -swift-version 5 apps/home-ios/trial/OrbitForest.swift apps/home-ios/tests/OrbitForestCheck.swift -o "$TMPDIR/orbit-check"
"$TMPDIR/orbit-check"
```

For a dropped first Calendar read on Android, run
`python3 -B apps/home-android/tests/CalendarFocusCheck.py` in the same SDK environment.
The disposable APK has no network permission. It drops one list response, then
checks a persistent outage, access refusal and certificate failure. A first
read may retry once after a transport interruption. No save is repeated.
The separate deadline tests cover reminders becoming due while the panel is open.

The two connected test scripts save the Note, tag graph, Library and Dawn
screens. The default Android runner uses software rendering. Where supported,
set `GARDEN_AVD_HOST_GPU=1` to use the host GPU. A separate disposable AVD
can select another unused even port with `GARDEN_AVD_PORT`. On a Mac where
software rendering stalls, run the affected pair on the host GPU. Keep
both reports under the tested revision and identify the rerun in the review.

The [Android paired runner](android-trial.py) waits for Home’s own controls
after startup. It reads the display again only until the requested control
appears. When a test already checked a frame, it uses that frame for the tap.
Each pairing must show Library and Dewdrop together within 35 seconds.
A delayed response never triggers a second tap or a second submission.
On a busy Mac, let the other simulator finish before repeating a timed-out
lighting run. Both platforms still check all 24 lighting and weather pairs.

```sh
GARDEN_AVD_HOST_GPU=1 npm run --silent parity -- check --level pair \
  --target 'android->desktop' --feature lighting --json > /tmp/home-android-lighting.json
```

When a paired check stops, the public report can include a source line and
a fixed error category. Local diagnostic output stays private. A slow save
may delay the next screen, so wait for its title and content in one fresh
accessibility tree. Never repeat the tap to make the assertion pass.

### Keep the Home palette in sync

Desktop and OS Home define the colors in the source kit's `tv/Palettes.js`.
The [Qt probe](probes/PanelColors.qml) samples ten sRGB colors for every
combination of the six lights and four weather conditions. The browser
and paired phones read those values from the [lighting table](../../apps/home-scene/lighting.json).
The installer calls the same Qt function for Night and Daylight. The
browser and both paired phone trials interpolate between presets on the
[Qt schedule](../../apps/home-scene/solar.json). On a phone, use **Home options →
Lighting → Local time**. The first launch still uses Night. A manual selection
stays fixed. Local time follows the phone clock while active and refreshes on
return. Android also updates open Home dialogs and menus. System date and time
pickers keep their platform styling.

Run each phone trial on a prepared Mac. Leave the emulator port free.
Xcode starts its own SwiftUI macro sandbox. An extra sandbox around the
iOS command can prevent compilation before any screen is checked.
Use the disposable simulator and loopback fixture built into the trial.

```sh
npm run --silent parity -- check --feature lighting --level pair --target 'ios->desktop' --strict
npm run --silent parity -- check --feature lighting --level pair --target 'android->desktop' --strict
```

AC-lighting-7 checks the paired Library on a disposable iPhone simulator and
Android emulator against all 20 Qt combinations. It samples the panel, field,
resting control, selected control and text in each screenshot. The iPhone
check honors the embedded color profile before comparing sRGB channels.
On Android the trial also changes the emulator time zone in Local time while
a search draft and then the Home menu are open. Both controls must update
without losing the draft, focus or menu choices. The host clock and personal
devices stay untouched.

AC-lighting-8 opens Calendar on those same two phones for each of the 24 combinations. The disposable Home grants Calendar access separately after pairing. Check the heading and its backdrop within Calendar and sample the selected Agenda tab separately. A match elsewhere in the Library must not count. Require a complete set of samples from this run and an empty schedule and history afterward.

AC-lighting-9 checks Smart Home on those same visits. Confirm that granting Calendar left appliance access off, then grant just the simulated Study light. Capture the heading, lamp name and unpressed switch separately. Require all 24 sets of colors on each phone and zero commands to the simulated appliance. The [owner fixture](probes/files/linked.cjs) listens only on loopback.

AC-calendar-10 uses the [Calendar UI command](#check-smart-home-and-calendar)
to check the open Calendar panel and selected Agenda tab under those same
20 conditions. The Qt fixture also checks the focused control at TV scale.
The browser trial opens the dialog in Chromium to check the colors in its
top layer alongside the Files panel.

AC-household-controls-5 checks Smart Home setup under every light and weather combination. The desktop and TV fixtures move focus between the address, token and action. A field using the brighter focus fill must use the corresponding dark text for both input and placeholder. The browser keeps its editing outline and tests the focused button with Tab. The trial never submits credentials.

The phone Calendar logic checks use two fixed instants on November 3, 2024 in Los Angeles. At 07:30 and 08:30 UTC, Month suggests the next elapsed hour. Both suggestions display 01:30 and must save an hour apart. The tests exercise [Swift](../../apps/home-ios/tests/AgendaMonthCheck.swift) and [Kotlin](../../apps/home-android/tests/AgendaMonthCheck.kt) date logic. The desktop and browser exercise the full save through AC-calendar-12. Keep the mobile UI case open until paired trials can verify the picker and outbound request across both instants.

The shorter Calendar-only phone checks sample the panel, text and selected tab on each phone in clear Daylight. Restrict the sample to the Calendar heading and its controls so a match in the underlying Library cannot hide a regression. The desktop and browser Month tests exercise an owner-confirmed snooze across dates. The browser check sets its own clock twenty minutes behind Home and verifies the ten-minute delay and keyboard focus on the saved date.

The [lighting checks](../../parity/features/lighting.json) compare eight points
on the curve, including the slow start of dawn and the approach to midnight.
The Qt probe compares the interpolated table to the live desktop every 15 minutes
for all ten roles in clear weather, rain, storm and snow. Rounding can shift a
channel by one step out of 255. Snow can make the brightest text two steps
brighter in Qt because Qt clips to white after blending. Presets must match exactly.
Swift and Kotlin also test sRGB rounding and the six inputs to the scene.
The browser regression moves the clock while a manual preset is held and
checks that returning to Local time skips the old hour.

After changing the desktop colors, set `QT_HOST` as above and regenerate
both JSON files from a fresh kit. Commit the generated files with the change.

```sh
work=$(mktemp -d)
apps/home-desktop/source-kit "$work/kit"
python3 -B tools/parity/palette.py "$work/kit/src" --write
npm run --silent parity -- check --feature lighting --level logic --strict
```

The desktop logic check compares the files against a fresh export without
writing them. The browser test checks computed colors, including local time,
and the paired trials check pixels on the Library screen. Native system menus
and pickers follow platform appearance.

The table's six independent shader inputs per light are daylight, signed
warmth, canopy red, green, blue and night phase (0 green, 1 blue, 2 silver).
WebGL 2 and Android GLES 3 consume the fragment shader directly. Run
`apps/home-scene/metal` with Qt 6.9.3 qsb on PATH to regenerate
[Metal source](../../apps/home-ios/trial/Plasma.msl) for Xcode. Commit
both sources. The iOS app compiles that source with Metal on device.
`npm run verify` checks the source digest and the control contrast against
the solid palette values. Check the actual composited colors visually too.

### Exercise Atlas camera controls

The [bundled browser](../../apps/home-web/src/Neighborhood.tsx), [iPhone
trial](../../apps/home-ios/trial/GardenTrial.swift) and [Android
trial](../../apps/home-android/trial/GardenTrial.kt) draw a small
neighborhood around the current Crux or search. The focused pearl stays
on the same item while you move the camera. Use the group buttons to
see more matches. The phone trials retain the dimension preference locally.

- In Graph, drag to orbit in **3D** or pan in **2D**. Pinch or use the
  zoom buttons. Reset restores the framing in the selected dimension.
- In the browser, Shift-drag pans in either dimension. Use a precision
  trackpad to pan, pinch to zoom, or use a mouse wheel to zoom. With a
  pearl focused use arrow keys, Shift and arrows, +, − and 0.
- Follow a pearl, then use Meta to inspect the result. Test with a tag whose
  matches have similar names. The text labels can shorten names, while the
  accessible names keep the original titles.

The connected trials check the zoomed and reset positions on a tag. The
sample trials check dragging a pearl without opening it and tapping after
reset. The [browser interaction test](../home-runtime/browser.test.cjs)
uses a disposable Home profile and Chromium input events. Run these
separately from the five shared Files logic checks. The projection uses a
tilted ring of neighbors. Qt still has the larger force layout. On devices
check two-finger gestures, page scrolling outside the graph, large type
and rotation before claiming touch or frame-rate parity.

### Check Atlas return navigation

Use the connected trials above with a disposable owner. Open Observatory,
choose Graph, go to the next group, select Trail 7 and open Meta. Choose
Open in Files, follow #mist and choose Graph. The range counts all 98
matches. Tap the range and choose Last group. Expect Wind 98, then Wind 96
after Previous group, then Wind 98 after Next group. Back twice should
restore Meta. The next Back should show Trail 7 in its original group.
Another Back returns to Library.
After tagging Dewdrop, follow its pearl from #dawn and open Meta, then
Files. Going back twice should restore Meta and then the tag graph.

Paired iOS and Android Files show paths from the current owner snapshot. In search results use **Folders** to jump to an ancestor. Back should restore the query, page and Atlas group. A missing or cyclic chain must never lead to a guessed destination. The [iOS probe](probes/files/PairedTests.swift) and [Android trial](android-trial.py) visit Observatory from the second page of #mist, go back to Wind 98, then check Graph. Browser search and Atlas Meta also offer clickable ancestors supplied by Home.

The [browser test](../home-runtime/browser.test.cjs) follows a 108-item
search across the 96-item boundary in both directions, returns to the same
group after inspecting an item and shrinks a search while Files is open. Returning should show current results. Searches stay
in memory and disappear on reload. The browser can retain the Files ID.
The [large Qt trial](../../apps/home-desktop/tests/AtlasImport.h) follows a
tag member, goes back and forward, and checks the first identity on a
later page after leaving Atlas search or a filtered Files shelf. Use
`--atlas-tags` with the tagged test garden only.

### Check concurrent edits

Run the [paired trials](#connected-native-checks) with the loopback owner.
After the first read of Dewdrop, the fixture changes Silver to Golden
through the desktop interface. The phone must keep the unsaved draft
visible after Save fails. Cancel, refresh, check Golden and make a new
edit. The fixture verifies the final text after relaunch, move and recovery.

Run the [browser tests](../home-runtime/browser.test.cjs) and the installed
Qt app with `--check-home-navigation` in separate disposable profiles.
Chromium must keep the draft through two rejected saves. In Qt the probe
edits tags through the browser while the desktop form is open. After
two Save attempts, the desktop draft must still say morning and the
owner’s current tag must still say dusk. This checks retry behavior when
the first rejection returns a fresh revision.

### Check connection recovery

Run the [connected native checks](#connected-native-checks) with new
output directories. The [test owner](probes/files/linked.cjs) grants the
test runner a temporary loopback control port. It accepts one sequence of
authorized requests. Only the test runner receives the control key. Keep
that key, codes, build output and diagnostic logs private. The control
server is absent from the app.

Before testing Files recovery, open Calendar with Files alone. Expect a refusal. Grant Calendar from the fixture, complete Water herbs and create a reminder. Rename it, check the new name and cancel it. Type “Gyro, set a one-hour timer” in Ask Gyro. Review it and check that the owner still has no timer. Confirm, then stop it. Start a short timer manually, let it expire and dismiss it. Check history. Revoke Calendar with the history visible and refresh. The entries and controls must disappear. Files must remain usable.

Then open Smart Home and confirm refusal. The loopback owner shares Study, Den and Hall. Type “Gyro, turn on the Study light”. Review and verify that the lamp stays off until confirmation, then verify a single write turns it on. Type “Gyro, set the temperature to 70 degrees”. Pause at the proposal and check that Hall is still set to 68°F. Confirm and verify the 70°F target. Both tests use typed input and leave microphone access untested. Run Evening on both lamps. Den initially stays off despite an HTTP success. Retry only Den. The fixture checks for exactly five writes and no change to the private lamp. Only the disposable owner advances its clock to the grant deadline. Check that Refresh removes the controls, grant access again, then withdraw it manually. Continue the Files recovery test. Use only the disposable Home profile and simulated appliances.

1. Background the phone with an unsaved Note, return and confirm the
   draft survives in the same process. Complete the conflict and tag checks.
2. Stop Home while the phone is showing the filtered Files list. Refresh,
   check **Home unavailable**, restart the same owner and retry. Expect
   the same tag and Note.
3. Forget the local pairing. Keep the first grant on the owner so sharing
   remains available while revoking a second grant. Revoke that second
   grant during an edit. Check that the rejected draft can still be copied
   and the phone cannot submit it again. Dismiss the draft.
4. Pair again with a read-only code. Check that the old trail and edit
   controls are gone. The owner independently checks the grants and the
   unchanged Note text, identity, tags and parent.

The [browser check](../home-runtime/browser.test.cjs) interrupts reads of
Atlas, Move, Devices and Trash. Recover manually and via an online event.
The retry must never submit the Move form or send another write. Return an
expired response to the shelf and check that the library disappears.
OS termination during an edit, physical Wi-Fi loss and device performance
require separate checks.

## Repeated hour on paired phones

AC-calendar-13 checks that Month suggests the right occurrence of 1:30 a.m. on both sides of the fall time change. Home must persist the two distinct instants. Use a disposable phone setup as above and run `python3 -B tools/parity/household_pair.py --calendar-hour ios` or the same command ending in `android`. This is a phone-to-Home test, separate from the standalone desktop and browser AC-calendar-12 test.

## Family meeting server

Optional administrator setup for two personal Home previews. A reachable server must be under family control. An operator can see connection codes, addresses and repeated visits. This service does not replace TURN. The default trial needs no server or credential.

1. On the trusted host, prepare an owner-only directory outside the checkout, Garden, web root and backups. Use mode 0700 on Unix. With Node 22 in this checkout, substitute your private absolute path and exact HTTPS origin (no trailing slash) in both commands.

   ```sh
   node tools/home-runtime/visit-meeting.cjs --create /private/path/family.json https://meet.example.org
   node tools/home-runtime/visit-meeting.cjs --serve /private/path/family.json
   ```

   Create generates a random credential once and refuses to overwrite a file. Serve binds only to `127.0.0.1:8774`. Keep the file private (0600 on Unix).
2. Put a trusted HTTPS reverse proxy in front. Forward only POST `/v1/meet`, including authorization and content length. Allow a minute for a response and propagate disconnects. Keep request bodies, authorization and identifying metadata out of logs. Never publish a Home API port. The server drops unmatched codes after 45 seconds and holds up to 32 waiting requests.
3. Transfer the file privately to both trusted owners. Follow [Meet now](../../apps/home-desktop/README.md#meet-now) for each saved contact. To withdraw a computer’s access, issue a new file, restart the server with it, and replace the setup on the remaining computers. Removing a local setting alone leaves copies of the credential valid.
4. Existing operators can still use `CRUX_MEETING_TOKEN` with no flags. The JSON fields are `origin` and `token`. A valid `CRUX_FAMILY_MEETING_FILE` absolute path in the Home launcher takes precedence across all contacts. Removing it and restarting reveals any previously saved individual settings. Plain HTTP on 127.0.0.1 is reserved for local fixtures.

## Family relay trial

### Multi-gigabyte video recovery

With a fresh `HOME_RUNTIME`, Playwright Chromium, FFmpeg with libx264, Go and 20 GiB free in the temporary directory, run `CG_VISIT_VIDEO=both node --test tools/home-runtime/peer-video.test.cjs`. Use `direct` or `relay` to select one case. Allow several minutes. The [video test](../home-runtime/peer-video.test.cjs) creates two independent Homes and synthetic silent 1080p videos. The direct case closes the sender’s WebRTC connection after 1 and 4 GiB of a MOV. The other case filters out direct candidates, verifies both ends use the loopback family relay and stops that process after 1 GiB of an MP4. Every retry starts new browser processes, compares a fresh invitation, reoffers the source and chooses the same partial file. Check the saved-byte message, SHA-256 of each prefix and the completed file, and the exact payload count after resuming. File pickers use disposable Chromium storage. This does not exercise a physical drive picker, a WAN or loss of power.

**Interrupted large files.** Run `node --test --test-name-pattern "a fresh visit checks" tools/home-runtime/peer-disk.test.cjs` with the Visit browser dependencies. This [desktop workflow test](../../.github/workflows/home-desktop.yml) drops two direct WebRTC sessions, checks a changed source and a cancelled retry, counts the final payload and verifies the completed digest. The disk pickers point to an isolated browser filesystem. Native picker prompts and power loss are outside this test.

**Check access from another network.** After configuring the TLS service below, use `issue-short` in place of `issue-family` to give a trusted tester a ten-minute pass. It grants normal relay access for that time. Keep the revocation ID. Have them follow [Check a connection](../../apps/home-desktop/README.md#check-a-connection) from a different network. Revoke the pass when done. A successful test verifies a return trip between two relay allocations from the tester’s browser. It cannot certify available bandwidth, all provider combinations or future availability.

This is an operator tool in the source tree. Home does not install a public service. It covers a two-Home visit and [group connections](../../apps/home-desktop/README.md#family-passes-for-groups). [Meet now](#family-meeting-server) handles introductions separately. The [room trial](../home-runtime/family-room/README.md) forwards group media in a different process.

**Isolated verification.** On macOS or Linux, use Node 22, Go, the freshly built Home runtime and Chromium from the Visit checks below. Set `HOME_RUNTIME` to the kit’s runtime folder. Run `tools/home-runtime/check-family-relay` from the repository root. It builds a private loopback server, issues three individual passes and checks group review, chat, calls and private file transfers over TCP. The group must reject a different address after review. It also runs a two-Home visit with direct candidates suppressed and verifies a saved connection after restart. It deletes the temporary grants and stops the server on exit.

**How the operator runs a private trial.** Start with a dedicated owner-only directory outside the checkout, Home data, shared storage and backups. Use absolute paths and mode 0700. Replace the example path and address. The example domain is not a live server.

```sh
node tools/home-runtime/family-pass.cjs issue-family /private/family/grants turns:relay.example.org:443 /private/family/first.family-relay
node tools/home-runtime/family-pass.cjs issue-family /private/family/grants turns:relay.example.org:443 /private/family/second.family-relay
node tools/home-runtime/family-pass.cjs issue-family /private/family/grants turns:relay.example.org:443 /private/family/third.family-relay
(cd tools/home-runtime/visit-relay && go run -mod=readonly ./cmd/family-relay --grants /private/family/grants)
```

- The [issuer](../home-runtime/family-pass.cjs) creates the final grants directory if needed. Each command prints only a revocation ID. Keep the IDs and give each person only their own [pass](../../apps/home-desktop/README.md#use-a-family-pass) through a trusted private channel. Use `issue` for 24 hours or `issue-family` for 90 days. Files have mode 0600. Never share the grants directory.
- Use `node tools/home-runtime/family-pass.cjs revoke /private/family/grants ID` with the printed ID. The running relay checks grants every second and closes revoked sessions. Replacement needs a fresh file, approval and removal of the old local setting.
- The server listens only at `127.0.0.1:8775`. An internet trial needs a reachable, separately managed TLS TCP proxy with a trusted certificate for the name in the passes. Forward the decrypted TURN stream to this listener only. An HTTP meeting proxy alone cannot do this. Never expose the Home API. No TLS proxy or router change is performed here.
- One relay process serves one family. It allows up to 16 allocations per pass and 128 simultaneous connections including pending authentication. It routes only between its own virtual ports. There is no bandwidth cap or pass renewal service. Test actual remote reachability, certificate handling, slow connections, overload and revocation before considering deployment. No public hosting has been provisioned.

## Check Garden visits

### Files and previews

The CLI runs every check with an expected result for the same feature, level and client, even when only another client requires it. Keep the five shared Files checks in `personal-files`. The `phone-files` runners exercise only the two native models and need no Home service.

AC-personal-files-9 reopens a 17 MiB silent WAV at its last position in the local browser with a fresh stream URL. It verifies paused playback, Start over, completion and stream cleanup. [AC-phone-files-1](../../parity/features/phone-files.json) runs the position model used by each phone reader. Check that the same item resumes at 12 seconds, a new revision starts at zero, completion clears the entry and access withdrawal invalidates a late close. These logic checks do not exercise the device decoder.

AC-phone-files-2 checks the bytes prepared for an authorized Library import. The [iPhone staging check](../../apps/home-ios/tests/ImportBatchCheck.swift) and [Android stream check](../../apps/home-android/tests/ImportBatchCheck.kt) accept empty and multi-buffer inputs. Both reject a file that grows or shrinks, including a changed final empty file. Android also withholds the final byte on bad provider reads or close failures. A device picker and a large real import still need physical testing.

```sh
npm run --silent parity -- check --feature personal-files --level logic --target web --target ios --target android --strict
npm run --silent parity -- check --feature phone-files --level logic --target ios --target android --strict
```

Run `npm run parity -- check --feature personal-files --target web --level ui --strict` to cover saved Note copies and on-demand Office text and silent media through the local browser. Run `npm run parity -- check --feature files-preview --target 'ios->desktop' --level pair --strict` on a simulator host or substitute `'android->desktop'` for the emulator. Use one mobile trial at a time. The phone must show the refusal, display approved text and image content, and clear the preview after withdrawal. From Apps, the phone opens Music, Films, Books and Photos separately. Searching Music for a movie title must return no matches. Back and Forward must restore the filtered list and the tool. The movie and book filenames exercise discovery only. The text and PNG exercise actual preview access.

In Music, preview permission alone must leave the original unavailable. After Home grants access to originals, the phone plays or seeks in a minute of synthetic silence. Reopening must show a paused player with Start over available. Withdrawal must remove the controls. The disposable owner checks the initial refusal, two separate authorized opens, a byte range and a refused recheck without logging contents or credentials.

### Direct contacts and ringing

The [mobile browser checks](../home-runtime/peer-mobile.test.cjs) exercise explicit approval, invitation review, a private relay and three-person route selection with synthetic media. Set `CG_TV_RELAY_BIN` to the built family relay for the loopback TURN check. A temporary phone listener needs a separate device check for app suspension and notification behavior.

AC-garden-visits-22 observes contact counts before and after per-contact permission changes in Qt, Swift and Kotlin. Set `QT_HOST` to Qt 6 with its OpenSSL backend. On macOS the meeting checks pass the OpenSSL 3 prefix through the shell to the Qt child process. Set `OPENSSL_ROOT_DIR` if it differs from `/opt/homebrew/opt/openssl@3`. Use a JDK with `JAVA_HOME` and Kotlin on PATH or point `KOTLINC` to its script. Install the pinned Home runtime dependencies and Playwright Chromium as in the browser checks.

```sh
npm run --silent parity -- check --feature garden-visits --level logic --target desktop --target ios --target android --strict
npm run --silent parity -- check --feature garden-visits --level pair --target 'ios->android'
npm run --silent parity -- check --feature assisted-visits --level pair --target 'ios->desktop' --strict
node --test tools/home-runtime/peer-mobile.test.cjs
node apps/home-ios/tests/visit-page-check.mjs
```

AC-garden-visits-23 uses temporary identities and local sockets with each native phone transport hosting once. The separate internet case stays planned. The [remote test](../home-runtime/peer-tv-call.test.cjs) exercises all 16 slots, private defaults and decline. The [phone tests](../home-runtime/peer-mobile.test.cjs) use real peer channels in isolated browser pages and simulated device bridges. For Android, run `node apps/home-android/tests/VisitScreenCheck.mjs <build>/assets` after building the trial. The [CI workflow](../../.github/workflows/parity.yml) runs both phone renderers without real device access.

The mobile trial clients keep contacts on each device. Open **Visit family** for direct or local visits. Ringing requires the app to remain visible. Chat and files appear only after both peers announce support. A browser owner can wait for one request from up to four chosen people for five minutes using their configured meeting services. Its browser tab cannot listen on a direct TV socket.

AC-garden-visits-24 uses the [owner browser](../home-runtime/peer-contacts.test.cjs) to decline a caller, answer someone else after a fresh wait, compare numbers and send a message without capture. The same suite checks conflicting arrivals, cancellation and stale decisions.

AC-garden-visits-25 checks signed pair and trio signaling separately on Qt, Swift and Kotlin. Android uses the pinned Tink Android jar. Set `TINK_ANDROID_JAR` to use a local copy with the same hash. The [optional device test](../../apps/home-android/tests/check-meeting.py) can also join the Android APK, a Swift process and a Qt process using synthetic profiles. It substitutes local signaling transport for Android HTTPS. The [mobile browser test](../home-runtime/peer-mobile.test.cjs) separately exercises consent and simulated media. Neither proves a call across two household networks.

AC-assisted-visits-1 joins a Swift exchange or an Android APK to the Qt helper using isolated profiles. On the Android test host, use the same command with `--target 'android->desktop'` and the disposable API 35 emulator. The two [client pages](../../apps/home-ios/tests/visit-meeting.test.cjs) use real WebRTC with muted, simulated inputs. Both must receive audio and decode video. Hanging up on the phone must stop every capture track on both sides. The Swift check runs on macOS with the same Qt and browser dependencies as the other checks.

### Other visit checks

AC-home-visits-1 starts two isolated Qt Homes with Direct only. Cancel while waiting for a match, then simulate a route failure during the next comparison. Both owners must be able to review again. Check that old numbers and TV controls are gone, no microphone or camera was requested, and the fresh connections still have no relay or address helper. AC-garden-visits-4 exercises the failure with two separate TV services kept linked during comparison. Neither can carry its approval into a fresh visit.

AC-garden-visits-4 checks the [return to a saved person](../../apps/home-desktop/README.md#return-after-an-interrupted-visit) after an unavailable meeting and after a call drops during TV playback. The synthetic receiver holds the disk write open. The check requires the review and restart actions to wait, the partial file to survive a new visit and all 17 MiB plus 91 bytes to match after explicit resumption. The separate family pass check simulates a failed direct route and verifies that reviewing preserves Direct only without fetching relay credentials.

To test AC-garden-visits-20 over TLS, use a freshly built `HOME_RUNTIME`, Docker, OpenSSL and the pinned Linux LiveKit executable for the Docker engine’s architecture. On Linux x86-64 use [the CI helper](../home-runtime/family-room/ci-server). Run this from the repository root.

```sh
CG_LINUX_LIVEKIT="$RUNNER_TEMP/livekit-server" tools/home-runtime/check-room-networks
```

[The network test](../home-runtime/check-room-networks) creates a disposable certificate, a private service and three browsers with synthetic devices. The browsers share one chat network. The server can only reach their three separate room networks. The owner process connects over a local pipe with certificate verification. Use the personal **Family call service** form on all three Homes. Check five cases without media. Everyone reaches the room, one guest declines, a guest stops answering before startup, a guest stops answering after verification, and one route to the room is missing. Check for no device requests, preserved messages and draft, and an empty service after each run. These are local scenarios, separate from physical TV and internet acceptance.

The [three-Home test](../home-runtime/peer-contacts.test.cjs) also runs in desktop CI with CG_ROOM_MEDIA=handoff, handoff-guest, handoff-video and handoff-cameras. Two disposable services take turns hosting. For video, check both a single camera and two cameras, independent approvals, a muted sender, decoded frames on the new connections and camera withdrawal. A microphone-only caller must never be offered a new camera. Check a refusal, failed room creation and a unanimous audio move to the organizer or another guest. Verify mute, chat, no new capture, retirement of the original room, renewal and shutdown after hangup or control loss. These synthetic checks supplement the published Parity checks. Physical TVs and independent household networks still need testing.

The [desktop workflow](../../.github/workflows/home-desktop.yml) separately exercises CG_ROOM_MEDIA=backup, backup-end and backup-control with synthetic devices. Check a server crash followed by a silent chat link, a deliberate hangup and simultaneous loss of service and control. Verify no standby microphone activates during a hangup or failed control check. These checks extend the standard visit suite. They do not qualify physical devices or native mobile calling.

The [three-Home browser test](../home-runtime/peer-contacts.test.cjs) also runs with CG_ROOM_MEDIA=audio, CG_ROOM_MEDIA=loss and CG_ROOM_MEDIA=video-move against the local test server in the desktop workflow. Audio checks refusal, a failed direct test, a successful move, mute continuity and received audio after unmute. Loss removes the disposable room during a pending TV camera replacement, checks that no new route opens and requires a fresh direct invitation. The video move checks withdrawal during a vote, a successful second proposal and decoded frames on both direct receivers. These scenarios run separately from the six network cases and strict web Parity checks.

A sixth case starts a separate [family service call](../../apps/home-desktop/README.md#call-through-the-family-service) with three synthetic microphones and two cameras. Verify inbound pictures, mute and camera stop, then drop one direction of chat. Expect all tracks released, the draft intact and the service empty. For separate loopback runs of the three personal Homes fixture use `CG_TEST_ROOM_SERVER` and `CG_TEST_VISIT_FORWARDER` with the trusted server executable. Set `CG_ROOM_MEDIA` to `1` for mixed video, `decline` to decline before capture, or `audio` to cross six renewals with microphones alone. These checks supplement the room consent criterion. Keep the default web Parity run independent of service configuration.

The [desktop workflow](../../.github/workflows/home-desktop.yml) repeats the check locally with no media, refusal, voice and video. In the voice case check that both remote receivers hear the simulated TV mic and that the restored computer mic is muted. In the video case check that the preview is black to both peers, both receive the test picture after sharing and the original camera stays off on return. Each Home has just one sender per approved source on the family service route. Use [the hardware walkthrough](../../os/poc/README.md#link-a-remote-for-a-family-visit) separately.

AC-garden-visits-20 protects the room consent step. The default strict web run verifies no room action or start without a configured service. The configured CI run additionally proves all three connected, the volunteer alone started a room after the final approval, chat survived and no device was requested. Set `HOME_RUNTIME` and `LIVEKIT_SERVER` as below. Use a disposable test executable, never a household service.

```sh
node --jitless --test tools/home-runtime/visit-forwarder.test.cjs tools/home-runtime/visit-service.test.cjs
node --test --test-concurrency=1 tools/home-runtime/visit-service.test.cjs tools/home-runtime/peer-room-check.test.cjs tools/home-runtime/peer-service-review.test.cjs
CG_TEST_ROOM_SERVER="$LIVEKIT_SERVER" CG_TEST_VISIT_FORWARDER="$LIVEKIT_SERVER" node --test --test-name-pattern 'three personal Homes' tools/home-runtime/peer-contacts.test.cjs
```

The jitless run skips the Playwright case because its HTTP client requires WebAssembly. The second run must include it. Look for `VISIT_ROOM_CHECK` with three Homes and zero device requests in the last run. Keep raw browser traces private. The room test uses loopback only.

AC-garden-visits-19 checks that only the selected volunteer sees availability, the group receives no result and nothing starts automatically. With no executable available the volunteer sees setup guidance. To also exercise the configured path, point `HOME_RUNTIME` at the freshly built service and `LIVEKIT_SERVER` at a trusted, stopped [trial executable](../home-runtime/family-room/README.md#run-on-a-development-machine). Run these from the repository root.

```sh
node --jitless --test tools/home-runtime/visit-forwarder.test.cjs
CG_TEST_VISIT_FORWARDER="$LIVEKIT_SERVER" node --test --test-name-pattern 'three personal Homes' tools/home-runtime/peer-contacts.test.cjs
```

Confirm all six service tests ran without skips and the browser reported `VISIT_LOCAL_FORWARDER` with one check and zero device requests. The loopback room cannot establish another caller’s route.

AC-garden-visits-18 covers [Check upload](../../apps/home-desktop/README.md#check-upload). In the strict web check, three Homes plan video and a guest volunteers. Verify the separate vote, no early traffic, 3,900,000 test bytes to each other Home, closed connections and zero device requests. The family relay run declines the second check. The probe and review suites also exercise late votes, interrupted transfers, route changes and timeouts. A browser pass does not prove a forwarding server works.

AC-garden-visits-17 adds a separate test after the volunteer list. Run `node --test tools/home-runtime/peer-host-review.test.cjs tools/home-runtime/peer-host-probe.test.cjs`. Confirm a delayed launch cannot override a local refusal. Test two different hosts with eight seats. Hold back a receipt, interrupt a transfer and check teardown. In the [three-Home run](../home-runtime/peer-contacts.test.cjs), decline once, then choose a guest on a fresh review and hold the organizer’s approval until last. Check four temporary peer connections, no media and the same route as chat. Repeat with the local family relays. This covers the bundled browser only.

For AC-garden-visits-16 run the web check below and `node --test tools/home-runtime/peer-host-review.test.cjs`. In [three personal Homes](../home-runtime/peer-contacts.test.cjs), confirm that a video volunteer just below the upload estimate drops out, a volunteer at the estimate qualifies and a single refusal leaves no common audio host. Cancel from a guest and preserve the unsent draft. Expect zero media requests and no new connection attempts during review. The separate [forwarding trial](../home-runtime/family-room/README.md#choose-a-forwarder) does not count toward installed platform coverage.

For AC-garden-visits-9 and AC-garden-visits-14 use the [three-Home browser fixture](../home-runtime/peer-contacts.test.cjs). Check the route and upload estimates before any permission request and keep them off the TV. The direct run interrupts the organizer’s chat links during live video with a pending guest file offer. Verify that all devices and links close, unsent text stays out of history and a fresh review does not reopen devices. Then leave deliberately. The relay runs check a deliberate exit with a pending file.

Run `node --test tools/home-runtime/peer-group-{mesh,size}.test.cjs` in Bash. Hold back the last acknowledgment with four mixed participants and eight audio participants. All tracks must be disabled until release. The simulated path checks also cover missing stats, a mixed pair, a mid-call route discrepancy, stalled checks and a late response.

Run `node --test tools/home-runtime/peer-meeting-setup.test.cjs` with the Visit browser dependencies. The private [Meet now](../../apps/home-desktop/README.md#meet-now) check uses mocked operations and blocks network requests. It tries a relay pass, saves a server file, preserves an existing invitation and clears it with the keyboard. A repeated Enter must not start a connection.

The [OS compile step](../../os/poc/compile) builds and runs `home-visit-echo-check` with `HOME_TV_ECHO=ON` and Fedora’s `speexdsp-devel`. The [native check](../../apps/home-desktop/tests/VisitEchoCheck.cpp) passes numerical blocks through the production filter without devices or recordings. On a development kit with SpeexDSP and pkg-config, also build `home-visit-playback-check` in a Home service build with that option. Check the speaker queue, microphone payload, mute and device loss using the simulated inputs. The living-room device criterion still needs the [physical walkthrough](../../os/poc/README.md#link-a-remote-for-a-family-visit).

Run the [personal desktop visit](visit_desktop.py) on a Mac with Node 22, Python 3, Ninja, CMake and Qt 6.9.3 including Multimedia and Shader Tools. Set `QT_HOST` or `CMAKE_PREFIX_PATH` to the Qt installation. From the repository root run

```sh
npm ci
npm ci --prefix tools/home-runtime --ignore-scripts --no-bin-links
node tools/home-runtime/node_modules/playwright/cli.js install --only-shell chromium
npm run --silent parity -- check --feature home-visits --target desktop --level ui --strict
```

By default the runner prepares a Home source kit. To reuse the current build, set `HOME_VISIT_KIT` to its extracted source directory containing `runtime/home.cjs`. Use a fresh runtime from the revision under test. The runner builds a separate offscreen Release executable, checks that installation and ordinary launch fail, and removes its scratch directory on exit. Keep browser and Node debug logging off.

AC-home-visits-1 checks [call requests](../../apps/home-desktop/README.md#request-a-call-from-the-home-app) from the remote. Withdraw on each screen, distinguish leaving from declining, and complete three calls. Verify fresh inbound samples and release of all local tracks. Each browser should request the camera exactly once across video, audio and an audio-only answer to a video invitation. On macOS the test explicitly matches Qt, Plasma and SQLite to the Node CPU, even under an Intel CMake.

This check runs two personal Qt apps with independent local Home services, two isolated Chromium profiles with synthetic microphones and cameras and a loopback meeting service. The fixture saves test contacts through each owner's API. Qt sends the request and asks for acceptance. Owners compare numbers and control capture in their browsers. Check fresh incoming media, remote mute, camera release, revocation, Back and hang-up. A second call must have no inherited remote. Decline then receive a document, compare its download, save it to Files separately and find it again. Only one Home saves and reopens the transcript. The report contains counts only. The shared TV and internet criteria remain separate in `garden-visits`.

AC-garden-visits-4 also exercises [Home call controls](../../apps/home-desktop/README.md#control-a-call-from-the-home-app) in one synthetic video call between two Homes, using the same native command interface as Qt. Check explicit opt-in, mute with video still playing, owner revocation, both cameras stopping on downgrade, mute retention, private unmute, loss of the remote and hang-up without leaving chat. AC-garden-visits-5 requires a direct request shortcut on both sides with no browser link creation. Run the Release navigation check for Qt focus, owner acknowledgements and returning to Apps. The native fixture substitutes owner replies for media. The browser pair uses synthetic devices.

AC-garden-visits-5 also checks handing unused links to the personal desktop in both directions with simulated native endpoints. Test stale links, HTTP attempts at native actions, an explicit ring and decline. Run `node --jitless --test apps/home-desktop/garden-view/visit-transport.test.cjs` from the repository root for the installed owner's meeting transport. Use `check-companions` for the native session and the packaged personal Home with `--check-home-navigation --check-companions --ai-off --silent` for the [desktop request](../../apps/home-desktop/README.md#use-the-home-app-for-a-visit-request) against an isolated meeting fixture. AC-garden-visits-2 remains open for the shared TV.

AC-garden-visits-4 checks [return visits from two TVs](../../apps/home-desktop/README.md#keep-the-tv-linked-after-ringing). Link each TV once. Verify both owners must confirm the numbers before the call request option appears. Check waitingCall on both TVs. Disconnect one, grant one request on the other and check the second opt-in is off. Accept an audio call, allow controls, mute and disconnect the original TV. Both computers should still be in the call. Run the [signed receipt tests](../../apps/home-desktop/garden-view/visit-transport.test.cjs) with Node 22 and the installed runtime’s --jitless policy.

AC-garden-visits-4 also exercises [shared TV controls](../../apps/home-desktop/README.md#link-a-crux-garden-tv-on-your-network). Link independent disposable TV services from the two private browsers. Observe both ends of a declined visit, then request video and [keep the same TV linked](../../apps/home-desktop/README.md#keep-the-tv-linked-for-one-call) during a verified visit. Check the default is off. Observe waitingControls before and after connection, then liveVideo only after private permission without a second address entry. Mute with the same remote. Inspect the TV stages from each service. With HOME_RUNTIME set to the assembled runtime, run `node --test tools/home-runtime/visit-lan.test.cjs` for wrong codes, disconnect, expiry and revocation. These checks substitute loopback at the service boundary. The [Qt remote tests](../../apps/home-desktop/tests/tst_visitlink.qml) separately cover the address keypad, focus and handoff to the controls. Request playback from the TV and verify silence until the owner agrees. Check nonzero audio samples and JPEG frames, then stop TV playback from Focus call. Reconnect for audio only, check that no picture reaches the TV and leave from the TV. Both exits should restore sound to the private screen without ending the call.

The separate [native playback check](../../apps/home-desktop/tests/VisitPlaybackCheck.cpp) in `check-companions` exercises the real Qt panel with synthetic pictures and a memory audio output. Verify pixels appear and clear on Back. The same check uses a memory microphone to test the actual on-screen request, separate comparison, explicit start, delivery and Back. An expired approval cannot authorize a replacement session. The [capture check](../../apps/home-desktop/tests/VisitMicrophoneCheck.cpp) exercises unavailable inputs, device changes, blocked reads, timing gaps and release without enumerating hardware.

AC-garden-visits-4 checks [TV camera handoff](../../apps/home-desktop/README.md#share-the-tv-camera) between two disposable Homes. Match the comparison digits, verify the muted computer mic is unchanged and check for the synthetic picture in decoded video at the other Home. Stop the TV camera and verify that the computer camera remains paused. Run the native `check-companions` target for the separate D-pad, preview, camera and transport checks. These tests use simulated devices.

AC-garden-visits-4 also covers [TV speech](../../apps/home-desktop/README.md#talk-from-the-tv). Check the old track stays muted before approval, both screens derive matching digits and the simulated input reaches the sender and increases received audio energy at the other Home. Stop from Focus call. On a new audio-only grant interrupt the link during a held press and check that releasing it cannot unmute the computer. Physical OS calls, echo, speaker output and separate networks remain unverified.

AC-garden-visits-4 covers [two connected TVs](../../apps/home-desktop/README.md#ask-to-visit). Block the caller’s pop-up. Revoke and expire an unused choice. Check that only **Ring now** sends a request. Press Back during a held request, then supply a late reply. Remove the TV document during another reply. Neither can start a peer. Decline a fresh visit from the receiving TV and check both windows close. Open a fresh pair, compare numbers privately and request video from the caller’s display. Answer with audio only after both owners approve. Check only generic status appears on either display and both close on hang-up. The separate-network fixture retains the browser-only path. These checks do not clear the installed living-room requirement.

In the [personal pair test](../home-runtime/peer-contacts.test.cjs), interrupt a live audio call during TV playback by closing its messaging channel. Require the TV to close and both computers to release media. [Review the next visit](../../apps/home-desktop/README.md#return-after-an-interrupted-visit) on both computers. Check the meeting server receives nothing, the prior peer stays closed and no draft crosses into the new session. Link both TVs afresh and require a new comparison and explicit consent. Forget a contact on the second Home and verify that its old selection cannot be reused. Run the relay fixtures too. Manual relay settings must never be silently discarded by the shortcut.

AC-garden-visits-1 enters [Focus call](../../apps/home-desktop/README.md#focus-on-a-call) on a personal Home. Check that arrows reach End call and Mute, messages disappear, and the same media element keeps playing on return. The separate [TV test](../home-runtime/peer-tv.test.cjs) uses two isolated browsers with simulated devices. Set `CG_TV_VISIT` to the output directory of `node tools/home-runtime/build-visit.mjs <kit> <output>`, then run `node --test tools/home-runtime/peer-tv.test.cjs`. The trial automatically focuses the call and checks picture and controller placement at 1280 × 720 and 960 × 540. Shared OS session calling remains open.

AC-garden-visits-1 also holds the first disk write on the direct path. Pause on both screens, release the write and resume just the sender. Check that the recipient still controls its pause, then resume there and compare every byte. [File checks](../home-runtime/peer-files.test.cjs) use a controlled channel for pending reads, bounded credit and the pause deadline. The relay case still transfers a small file.

AC-garden-visits-1 sends a large file, returns it individually, then returns two saved originals selected across separate searches. Check that the owner reads only the current original until its receipt arrives. The adapter reports the two downloaded sizes after byte comparison. No paths or names enter the report. Test small files over the relay too. The [file controls](../home-runtime/peer-files.test.cjs) cover slow disk writes, cancellation during selection, overflow and write failures. Run `CG_VISIT_LARGE_FILE=1 node --test tools/home-runtime/peer-disk.test.cjs` from the root with Playwright Chromium and at least 12 GiB free for the [optional disk test](../home-runtime/peer-disk.test.cjs). It sends 4 GiB plus seven bytes over real WebRTC in a disposable browser profile. A private file handle replaces the OS picker. Check length and sample bytes across the 2 and 4 GiB boundaries. With `HOME_RUNTIME` pointing to a fresh runtime and at least 18 GiB free, the same command also imports an equally large generated stream into a temporary Home, streams it back, verifies the full checksum and rejects a second use of the same ticket. These tests do not exercise a physical drive picker or separate networks.

AC-garden-visits-15 holds the local open event on live Chromium data channels. Check that an expired approval stays expired and two simultaneous sharing requests still require the guest to approve. Before local open, keep file controls, private comparison and chat unavailable. Afterward verify all 65,541 bytes and no file channel at the third Home. The [browser fixture](../home-runtime/peer-contacts.test.cjs) reports channel labels and counts only for this check.

AC-garden-visits-21 starts [four independent Homes](../home-runtime/peer-contacts.test.cjs) on loopback. Close the organizer’s window and service during a direct audio call. Require capture to stop. Have three guests choose a new organizer, cancel a delayed contact check and reject an invitation with switched seats. Check the local meeting server receives nothing before explicit review. Verify a new comparison, empty chat, separate audio and video choices and no saved group. A deliberate exit must end this visit. This uses synthetic Chromium devices. The TV walkthrough and tests across unrelated networks are separate.

AC-garden-visits-14 keeps the private review route through [group chat](../../apps/home-desktop/README.md#chat-as-a-group). Check a guest leaving, a broken transport and the organizer leaving separately. Confirm that only one guest saves and reopens a local copy without an unsent draft. The strict web check disconnects the organizer, rejects a changed contact order, changed aliases and a repeated comparison number, then exchanges a new message after fresh approval. No chat link opens during the new manual review. In the direct outage trial, two guests also choose each other privately. Reject a missing contact. Verify that review opens no connection, Meet now exchanges fresh proofs and only those two Homes can send private text and approve a new audio call. Run check-visit-relay separately for the fixed relay address, blank credentials and blocked connection until reentry.

AC-garden-visits-13 runs [private review](../../apps/home-desktop/README.md#review-a-group-together) with three isolated personal Homes. Exercise withdrawal, decline, a fresh unanimous comparison and separate chat approval. Require the VISIT_PRIVATE_REVIEW result, zero pasted codes, no media and delivery of group text. Check the signed meeting descriptions for accidental alias disclosure. Run the separate relay checks before claiming relay coverage.

AC-garden-visits-11 and 12 repeat the [three-Home review](../home-runtime/peer-contacts.test.cjs) using a temporary loopback meeting server. Expect no requests before opt-in. Verify four signed descriptions and a message at every Home. Expire and decline requests, decline a file and transfer 65,541 bytes between one guest and the organizer. Check the third Home gets no private channel. Cancel a save, then confirm only the recipient uploads. Download after sharing stops and verify chat still works. The two guests then use their own saved relationship to send 65,553 bytes. Decline once, reject a competing organizer request, compare the download after the sender stops, and check that leaving ends a fresh connection with an offer pending. Separate checks reject matching names from different group reviews before applying the remote description. The relay scripts repeat the three-Home transfer with the chosen TURN route. No production service or real media is involved.

AC-garden-visits-10 checks [group calls on a connected TV](../../apps/home-desktop/README.md#group-calls-on-a-connected-tv) in the direct three-Home browser test. Exercise expired approval, cancellation while waiting for a device and two extended displays with different media choices. Check the absence of session credentials, aliases, text, comparison codes, local previews and audio tracks in the TV windows. Mute with the simulated controller, stop both cameras and press Back to end the call. Confirm that chat and all three private sessions survive. Keep the physical two-TV device criterion open.

In that same call, the third Home [links a separate OS TV](../../apps/home-desktop/README.md#play-a-group-call-on-the-tv) over loopback. Require both screens to approve before receiving sound or pictures. Check both original players go quiet, remote video survives a local camera stop, the last remote frame clears and Back restores computer audio. Require one bundled transport per media pair. Approve the TV camera separately and verify the original camera ends before a fresh digit check. Inspect the shared synthetic picture at both other receivers. Check that muting keeps video live and camera withdrawal preserves playback. Request a microphone separately. Check the comparison, muted computer and both audio receivers. Press Back and verify both senders return to the disabled computer microphone. Require new approval for the audio-only call, drop the TV link while speaking, check everyone stays connected, then link again and release on departure. The split-network run skips the loopback TV. [LAN checks](../home-runtime/visit-lan.test.cjs) cover stale grants, personal and group separation, camera denial, revocation with frames in flight and fresh microphone consent. [Gallery checks](../home-runtime/peer-group-mesh.test.cjs) decode two distinct color tiles and test withdrawal. [Qt playback](../../apps/home-desktop/tests/VisitPlaybackCheck.cpp) uses a simulated speaker and synthetic images.

Before requesting a group, shorten just the first TV setup reply in the [three-Home test](../home-runtime/peer-contacts.test.cjs). Wait for the computer to clear its address and countdown. Restart on the selected address. Enter a wrong code. Require the TV to report failure with no controls. Start again with an empty code field. Check all three setup IDs differ and the timer stays visible at comparison and disappears on approval. The [LAN test](../home-runtime/visit-lan.test.cjs) also advances the service clock until a recent TV has only seconds left. Check it cannot get two more minutes or approve after expiry.

Require `tvReview` after requesting a saved group from a separate TV. Recheck the selected list privately, opt into keeping the TV, verify repeated waiting polls across the comparison and chat setup, then grant one audio request in direct chat. Cancel privately before ringing anyone.

Require `tvRequests` in the same direct trial. Ask for video from the organizer’s OS TV, verify no invitation or capture before confirmation, then decline. On a later incoming audio invitation, request audio from a guest’s recent TV and retain the link. Check there is no video choice and no control until a fresh click after connection.

Require `preparedBeforeCall` after entering the eight digits in chat, declining, confirming the code clears and preparing again. Even a recognized TV waits for private approval during the live call. The group TV result must report `oneReturn` only after the same TV has reconnected for an audio call. Choose [one return](../../apps/home-desktop/README.md#use-a-recent-tv-once) on both screens during video setup. After Back, check that the new link requires owner approval without the address and digits, and sends no controls before approval. Grant playback and microphone again. Require ordinary setup on the following attempt. [Service cases](../home-runtime/visit-lan.test.cjs) cover expiry, forgetting, a different device at the same address and a second household.

AC-garden-visits-9 continues the [three-Home browser check](../home-runtime/peer-contacts.test.cjs) with synthetic devices. Decline, expire approval on wake, cancel a pending prompt, join with two cameras and three microphones, inspect the selected media routes, mute and release one camera. End the call, send text resembling signaling and join a fresh audio call. Leaving clears every track and connection. The strict web adapter runs direct. The relay fixtures repeat the journey separately. The [mesh checks](../home-runtime/peer-group-mesh.test.cjs) cover setup failures. Run `node --test tools/home-runtime/peer-group-size.test.cjs` separately for [four mixed participants and eight on audio](../home-runtime/peer-group-size.test.cjs). These share one browser tab and bypass admission. Keep physical TV and different-household criteria open.

AC-garden-visits-8 continues the review on [three personal Homes](../home-runtime/peer-contacts.test.cjs) with explicit group chat consent. Wait for every guest, exchange text in both directions, treat an attempted author label as text, save a transcript on just one Home, reopen it and delete it. Reject a swapped invitation before discovery and stop all links on departure. Report counts only. The strict web gate uses direct channels. The [relay fixture](../home-runtime/check-visit-relay) repeats this over UDP and [isolated networks](../home-runtime/check-visit-networks) use TCP. Check the selected route on every connection and refuse a relay invitation when the guest chose direct. Keep physical TV and internet acceptance separate.

AC-garden-visits-7 runs [group review](../../apps/home-desktop/README.md#review-a-group-together) in three personal Homes. It checks the wrong recipient, two approvals, a duplicate reply, decline, cancellation, hidden codes after expiry and no media or peer connection during review. The dashboard receives counts, a decline flag and the stale request status. Exclude aliases, codes, digits and contact identifiers. The independent TV and internet checks remain open.

AC-garden-visits-6 uses three temporary Homes and a narrow personal browser. It saves [a private group](../../apps/home-desktop/README.md#groups), restarts, rejects a stale selection and chooses a single person by controller. Check that the connection count stays zero, group removal keeps contacts and forgetting a member removes the group. Only counts reach the dashboard. This check covers the address book. Group calling still runs in the isolated trial.

AC-garden-visits-5 checks both directions on the [separate display](../../apps/home-web/src/visit-display.tsx). On the caller’s side, cancel once with Back and prepare again. Verify zero meeting requests until **Ring now**, decline at the other Home and check the link closes. The [service tests](../home-runtime/peer-contacts.test.cjs) reject reused links, a second press and commands from the wrong direction. Stop on owner revocation, TV cancellation and a silent display.

The receiving side opens the [one-time TV link](../../apps/home-desktop/README.md#let-a-separate-browser-review-one-request) in an independent browser profile on loopback. Check successful claim, rejected replay, explicit revocation, a new claim and private review with no background alert or owner API access from the TV. The [runner](garden-visits.cjs) executes the direct and saved-contact test files in sequence. Both Homes still run concurrently inside each test. On a failed comparison report only fixed stage names, connection states and counts. Keep private codes and network details out of the log.

The strict web check covers the first visit and a [saved return on an extended display](../../apps/home-desktop/README.md#receive-a-visit-request-on-a-connected-tv). AC-garden-visits-4 observes the secondary window’s session isolation, one opted-in alert, a muted audio-only answer and closure. A browser popup on the same computer does not complete the independent TV or different-network checks. Set `HOME_RUNTIME` to the built kit’s `src/runtime` before running locally. The Parity workflow now builds that runtime before collecting the dashboard.

[Ask to visit](../../apps/home-desktop/README.md#ask-to-visit) uses the same server and credentials as Meet now. Test a full wait across a normal server timeout, then decline, approve, dismiss, remove setup and forget. Verify a late or reused decision fails, only the opted-in browser receives a generic alert and WebRTC starts only after approval. The two-Home fixture simulates the notification center and checks text after the second visit, including the selected TURN transport on relay runs.

The two personal Homes test now reopens the same profiles with [Meet now](../../apps/home-desktop/README.md#meet-now). A temporary family meeting server matches the two owners. Check that it receives nothing before a click, drops cancelled waits, matches just the two sides and sees no further requests during text, synthetic audio and video calls or a byte-checked file transfer. Continue to check the selected media route. For the split test, the two browsers use separate networks while the owner services and test signaling server share loopback. This does not test a remote public endpoint.

[Return visits](../home-runtime/peer-contacts.test.cjs) wrap both codes and paste the invitation before choosing a sender. Check that no peer starts early and that the relay selection survives. The [expiry cases](../home-runtime/peer-recovery.test.cjs) share the original deadline. The [two-Home test](../home-runtime/peer-visit.test.cjs) pauses Files polling across the first import, then checks a second save after disconnection. [File review](../home-runtime/peer-files.test.cjs) rejects stale destinations and duplicate submissions. At teardown stop new requests and drain forwarded owner requests before closing Playwright contexts.

The [personal contact checks](../home-runtime/peer-contacts.test.cjs) use two temporary Home profiles. Both owners must choose to save a contact. Restart both profiles, reject an edited invitation before applying remote addresses, reject a reply tied to a different offer and reject a changed live proof before comparing digits. Verify a fresh connection, exchange text, then forget one side. Both [loopback](../home-runtime/check-visit-relay) and [separate networks](../home-runtime/check-visit-networks) also exercise a direct first visit followed by a restart and a return over the private relay. Check the selected protocol at each end. Only the loopback case filters direct candidates at the test boundary. This covers local identity continuity. Test independent networks and address changes separately.

The [separate networks check](../home-runtime/check-visit-networks) runs the bundled two-Home flow using one Chromium container on each of two internal Docker networks. Docker downloads the pinned Playwright image on first use. Allow about 3 GB for the image. The group chat check adds a third independent browser network. Only the disposable TCP relay connects to all three networks. It permits loopback allocations to reach one another and publishes no port. The test driver forwards each browser's HTTP requests to its own local Home. It passes the real visit codes unchanged. Check the UDP-only warning, restart, then require TCP relay selection on both sides from WebRTC statistics. The test uses synthetic media and no physical routers. Keep AC-garden-visits-3 open until the [two-household trial](../../apps/home-desktop/README.md#try-two-different-networks) also covers saved contacts and address changes.

Run `node --test ring.test.mjs` from the configured [family room trial](../home-runtime/family-room/README.md#ring-a-saved-group) to exercise a saved group across restarts with simulated TV controls. This covers synthetic media on one machine. Keep installed-client and separate-network checks open.

The [family room trial](../home-runtime/family-room/README.md) exercises group routing in separate Chromium contexts. Keep its results separate from installed Home Parity. Run the existing two-Home flow below too.

Use Node 22, a fresh Home source kit with the service, Playwright Chromium and a working local network interface. The relay fixture requires Go 1.21 or later. In `tools/home-runtime/visit-relay`, run `go list -mod=readonly -deps .` and `go mod verify` to check dependencies before the browser trial. From the repo root run the following with `HOME_RUNTIME` set to an absolute kit runtime directory.

```sh
npm run --silent parity -- check --feature garden-visits --target web --level ui --strict
node --test tools/home-runtime/peer-{probe,call,files,recovery,contacts}.test.cjs
tools/home-runtime/check-visit-relay
# Requires a local Linux Docker engine, including Docker Desktop
tools/home-runtime/check-visit-networks
export CG_TV_VISIT="$(mktemp -d)"
node tools/home-runtime/build-visit.mjs "$(dirname "$HOME_RUNTIME")" "$CG_TV_VISIT"
node --test tools/home-runtime/peer-tv.test.cjs
```

Two browser profiles connect two independent temporary owners. One starts from the desktop Visit fragment. Compare both numbers. Hold one receipt, confirm text stays pending, then release it. Check delivery in both directions, a lost receipt at disconnect and a clean start on the next visit. Verify synthetic playback, inbound audio and video codecs, downloaded bytes and local history across a restart. Cancel a file save, then approve and export the copy. Compare the bytes and require zero copies on the sending Home and one on the receiver. On the receiver, search Files. Cancel the offer before any original is read, then choose the saved copy and send it back. Verify 17,825,799 identical bytes directly and 1,048,583 over the relay without another import. Separately, save another completed file after losing the connection. The separate Go fixture uses [Pion TURN](https://github.com/pion/turn) on loopback with a temporary password. Withhold direct routes and require a relay result. The TV bundle has no owner API or history. Start on Audio call, decline incoming video with OK and verify neither side captured anything. Use the D-pad to answer a video request with audio only and check neither camera opened even briefly. Accept video on a new call. Check the remote lands on Mute and both videos decode. Pause, mute one side and switch to audio from the other. Both cameras must stop, sound must continue with the same mute settings and Back must release every track. The browser interaction fixtures reduce software drawing resolution while keeping the CSS viewport and media dimensions unchanged. The [device test](../../parity/features/garden-visits.json) still requires real TVs, separate networks and independent consent. The messaging contract covers durable conversations and remains separate.

## Maintain the Home baseline

[Required checks by client](BASELINE.md) are generated from the published Parity CLI.
The desktop and web clients can operate Home as its owner. Phones use revocable
grants. Keep private owner actions such as backup recovery and billing off paired
phones. Test the same outcomes using each platform's controls.

1. Change the appropriate feature contract and its probes together. Cover both phone platforms for shared behavior. Explain intentional differences in the feature contract.
2. Run `npm run parity:baseline`. Review the diff for removed coverage, new proposals and changes in scope. After review, use `npm run parity:baseline -- --write` and include the resulting table in the change. This records assignments only.
3. Run `npm run verify`. The same baseline check runs on pull requests. On the configured Mac host, use a clean commit and keep these reports outside the checkout.

```sh
npm run --silent parity -- check --target desktop --target web --target ios --target android --json > /tmp/home-clients.json
npm run parity:baseline -- --clients /tmp/home-clients.json
npm run --silent parity -- check --level pair --json > /tmp/home-pairs.json
npm run parity:baseline -- --pairs /tmp/home-pairs.json
```

When paired trials run separately, pass all their JSON files together after `--pairs`. Include one result per required assignment from the same clean commit. Separate reports can omit unassigned proposals. No omitted row counts as a pass. Keep failed attempts for diagnosis outside that selection. The audit rejects duplicates, gaps and mixed revisions.

CI uses `--automated` with the same complete client report. The hosted Mac cannot operate two physical TVs. The only missing result allowed in that audit is AC-garden-visits-2. Its row must still be present. A failed TV trial or any other missing required check fails CI. The dashboard and `--clients` keep reporting the outstanding trial until there is evidence.

The audits reject missing results, duplicate rows, changed requirements, dirty checkouts and evidence from another revision. Optional rows may remain planned. The independent-network TV check remains required. Never convert a missing device result into a pass. The paired suite requires both mobile toolchains and emulators.
