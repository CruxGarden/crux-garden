# Home · Plasma

**Plasma is a verdant alien landscape.** The [Understory native study](../../../../experiments/plasma-garden/README.md) defines the default Mood. The viewer stands among strange, translucent growths. Dense stems disappear into green-black haze. Deep pockets of darkness make each small change of light visible.

Gyro carries the light. When it approaches a flower, the folds catch the same shifting colors as its rings. Let the forest continue moving as the glass panels arrive and recede. Keep the soundscape quiet enough to hear the change as a bloom opens. With sound or motion off, preserve the sense of depth and the contrast around the controls.

Let daylight filter through the canopy without opening up a horizon. A gust bends the flowers before rain arrives. Keep storm light diffuse and thunder distant. Let Gyro catch individual drops in its light, and keep the brightest movement away from the greeting and controls.

[124-view inventory](screens.md) · [Gyro motion and transitions](motion.md) · [Transparent mark](gyro-mark.png) · [Build handoff](../../../handoffs/home-plasma.md)

![Home with a greeting and search on the left, Gyro on the right, and playback, navigation and Mood controls along the bottom](screens/home.jpg)

**Use the [native study](../../../../experiments/plasma-daylight/README.md#home-layout) for the current Home layout.** The image above records an earlier arrangement. Follow Understory for the forest, lighting and motion. Plasma is the name shown to users.

The 40 selected images are HTML/CSS design mockups using native Gyro artwork and illustrative content. They show the intended visual hierarchy. The [existing Qt prototype](../../../../apps/gyro/native/README.md) demonstrates the persona. Home and the pictured integrations still need implementation.

## Decisions to carry forward

- **Files and Atlas.** Use familiar file and folder language for managing documents. Keep Convert to Garden as an explicit action. Atlas retains Graph and Meta. Keep filters discoverable beside search in both places, with a visible editable query and one way to clear it. Preserve the current folder and page through navigation. Let the query use the full width on a narrow Files shelf.

- **A quiet place.** Keep the camera close to the growths, with soft foreground shapes, a few sharply resolved petals and no visible horizon. Leave room for text and Gyro. Keep leaves off the rings. Omit clouds, rays and stars.
- **One Gyro.** The animated Gyro is the only mark on Home. Keep the clock, settings and search together at upper right. Omit the additional mark and wordmark in that group. Reserve the Cormorant Garamond wordmark for brand lockups. Replacing the installed app icon is a separate decision.
- **Atlas.** The round globe is a global overlay button. Keep it visually separate from the current location. Keep the sidebar stable when switching between Graph and Meta. Only Graph shows the 2D and 3D switch. Preserve that choice when returning from Meta. Meta shows details and a preview when available.
- **Atlas pearls.** Use the [desktop pearl](../../../../apps/home-desktop/garden-view/bloom.frag) as the reference. The soft moving fold and rim light connect each pearl to Gyro. Use branch colors in the scene light, depth falloff and a distinct focus halo. Preserve contrast under reduced motion. Compare the same selected branch on each client at its actual display size. A smaller neighborhood and larger hit targets are appropriate for phones.
- **Typography.** Use Outfit for the full interface, including headings, filenames, dialogs and Gyro replies. Reserve Cormorant Garamond for the Crux Garden wordmark. Use the shared Plasma type sizes to distinguish headings from controls. Check the narrow Atlas sidebar and the Installer at display scale.
- **Buttons and focus.** Use the [shared frosted controls](../../../../apps/home-desktop/ControlFrost.qml) in Home, the OS menu and the Installer. A brighter fill marks what Enter or remote Select will activate. Pair it with dark lettering and icons. Keep hover and saved choices muted. Avoid outlines and underlines on these actions. Preserve checkmarks for saved options and the separate cues on text inputs and seek controls. Light the selected Library artwork behind its labels. Test [text contrast](../../../../apps/home-desktop/tests/tst_controlfrost.qml) at 4.5 to 1 or better and the active fill at 3 to 1 against surrounding Home controls through the daily and weather cycles.
- **Labels.** Write “OS Preview” as one phrase. Avoid decorative separators. Use a pipe instead of a slash when separating distinct navigation levels or shortcut groups.

- **Home.** Group tabs at upper left. Put the soundscape player beside the clock, settings and search at upper right. Only the active tab has a frosted background. Keep the full row legible over the garden. Mood selection is proposed for Settings.
- **One optional display.** Center Gyro when Home is empty. With a visual, greeting or panel, split the space into two equal columns. Default to content on the left and Gyro on the right, with an option to swap them. Let the forest reframe around the two subjects and settle back when the content clears.
- **Location trial.** In API-connected Qt Home, keep the globe fixed beside a short path. Show one name for Home, Library and Apps. For deeper routes show only the containing Garden and the current Garden or Crux. The parent navigates up. The frosted current name opens a menu with the three top-level destinations and further ancestors. Evaluate whether first-time visitors find the hidden destinations as easily as the old tabs. Keep the scripted tour as a comparison.
- **Navigation proposal.** Test Home for the personal display, Library to find or resume saved items and Apps to open tools. Include Files as a tool and offline reading in Library. Keep the top row steady as panels leave and enter. Try favorite shortcuts later.
- **Browsing study.** Move the live Gyro to the middle of the header when opening Library or Apps. Let the content span both columns. Keep Gyro there as the panels change. A tap still starts conversation. On return to Home, restore the original side or bring Gyro back to center.
- **Apps.** Use [individual frosted icons](../../../../experiments/plasma-daylight/README.md#apps-in-the-garden) over the canopy. Mix a distinct pigment for each app into the same frost as the panels. Offer Mist, Bloom and Prism in Plasma, starting with Bloom. Give the focused app a slight lift and a frosted label. Leave the other labels directly on the garden. Preserve a cue beyond color when motion is off.
- **Mood icons.** A Mood owns its app artwork, control paths and focus appearance. The shell supplies roles, accessible labels, input behavior and reduced motion. [Plasma icons](../../../../experiments/plasma-daylight/README.md#plasma-icons) share a silhouette from the Apps shelf to Atlas on desktop, web and paired phones. At list size, preserve open gaps. Reserve the glowing pearl for Gyro. Check each outline without the label before adding the rim and reflections.
- **One conversation.** [Focus and Chat](../../../../experiments/plasma-daylight/README.md#conversations-with-gyro) both allow typing with voice off. In Focus, keep Gyro smaller and slightly higher to leave space for two lines and the input. In Chat, enlarge Gyro and center it vertically beside the transcript. Place the transcript, title, input and searchable history in one panel on the right. Keep the speaker visible while looking up a conversation. Use subtle eucalyptus selections at night. Preserve the draft and reading position per topic.
- **Future calls.** Reserve that same space for [another person’s avatar or live video](../../../../experiments/plasma-daylight/README.md#people-avatars-and-video). Make identity, audience and live microphone and camera state explicit. Keep the same layout choices without disclosing private history.
- **Home preferences.** Let people choose a single picture, their day, weather, a greeting or a rotating selection. Pause automatic changes for reduced motion. Keep manual paging available.
- **Light and focus.** The flowers share Gyro’s iridescence. At Home, keep them softer and dimmer than the rings. Restore petal detail as Gyro explores them in idle. Use deep eucalyptus frost by night and muted sage by day.
- **Content leads.** Let art take over for viewing and playback. Give reading and editing generous measures and steady surfaces. Keep remote focus distinct from the persistent selection, and pair state color with a label or icon.
- **Gyro is optional.** With AI off, preserve navigation, typed search, media, device control and events. Remove capture affordances and keep model work off. A hardware mute still allows text when AI is on. Make local and cloud destinations visible and review the scope of actions before executing them.

## Plasma ambience

### Six times of day

**Midnight.** A charcoal sky and neutral panels frame softly colored flowers, Gyro and Plasma icons. Keep color in the glass even at midnight. Apply this lighting to the scene and icon artwork only. Photos and other user content keep their original colors.

**Home [#16](https://github.com/CruxGarden/crux-garden/pull/16).** The six lighting choices and natural layers are implemented. Local time blends between them. Profile settings include still motion, softer detail, a slower Gyro, Pearl finish, rare calls and independent Air, Water, Leaves, Rain and Wildlife levels. Desktop also offers idle exploration. Music, choir and Story stay outside Home. The listening studies below document the earlier design exploration.

The first listening test is whether closing your eyes tells you the time while you can still recognize the same garden. Start with air in the canopy, an occasional close leaf and water somewhere well behind the listener. Preserve that distance and the slow underwater sway all day. A faint, sustained human hum lends the place a sense of life. Give each hour one thing to listen for, then leave plenty of room.

| Light | What you hear | What changes in the hum |
| --- | --- | --- |
| Dawn · rose | A single bead of water drops from a leaf. A distant, unfamiliar bird answers much later. | One upper voice gradually emerges from Hush. Keep the sound soft even at its brightest. |
| Daylight · green | A broad breeze moves through several layers of foliage. The stream comes into focus. | Let air carry most of the sound. Leave a thin trace of Afterglow underneath. |
| Twilight · amber | The breeze settles. A far-off, glassy insect call hangs in the space it leaves. | Afterglow is warmest here. Let an upper vowel slowly open and recede. |
| Evening · forest green | The canopy draws close. Soft, uneven rustles give a sense of shelter. | The vowels close to a low, gentle “mmm.” Keep the tone continuous. |
| Night · blue | Very distant water and an occasional reply from somewhere high in the trees. | Thin the voices to a floating pair. Leave long stretches with no foreground event. |
| Midnight · charcoal and pearl | Near stillness. You can just make out the air crossing the leaves. | Keep the quietest Hush audible. One faint high overtone catches the last color in Gyro’s rings. |

**Mix and behavior.** Start from original [Afterglow](../../../../tools/ambience/choir.py), [Hush](../../../../tools/ambience/hush.py) and the [Midnight study](../../../../tools/ambience/midnight.py). Keep the mix continuous across midnight. Local time moves the balance over hours. Changing the light manually starts a gentle crossfade immediately from the current mix, including on rapid changes. Keep the same underlying voices running. No transition chimes or regularly repeating wildlife. Try gaps of several minutes between distinct calls.

Weather has its own layer. During rain, pull back the stream and the wildlife so the soft patter on leaves becomes the focus. Wind follows the same gusts as the plants. Snow softens distant sounds. Let Gyro alone carry a pulse tied to its rings. Keep mono playback pleasant on a TV. Offer separate ambience, hum, weather and Gyro levels, including silence. Preserve mute and lower ambience behind dialogue, calls and media without sudden volume jumps.

**First listening round.** Compare four uninterrupted minutes each of Midnight and Dawn at matched playback gain, followed by a continuous Midnight → Night → Evening → Dawn morning transition study. The green pass before sunrise should be brief and subtle. Try a second pass with only the weather changed. After those work, fill in Daylight and Twilight and make a complete day. Listen on TV speakers and headphones. Check for audible loop points, an intrusive beat, sharp sounds, fatigue over 30 minutes, muted restarts, and whether speech stays intelligible during a call. Keep these as listening studies until reviewed.

Daniel picked the **choral pad** in Retrocausal Memories’ [Winter Ambient Music LIVESTREAM](https://www.youtube.com/watch?v=gUx-We2CTNI) for Crux Garden ambience. The stream changes. In Daniel’s 31-second December 18 clip, listen from 0:12 to 0:18. A high, wordless vowel emerges from the lower voices and dissolves back into them. The harmony barely shifts. Strong pitches recur near G2, B2, D3 and G3 (98, 124, 147 and 196 Hz), with a quieter A adding some tension. Use the pitches as listening cues.

For an original Garden sound, let the lower voices hold while upper voices swell at different times. Keep the edges soft enough that it is hard to tell where a breath begins. Leave space for rain. Gyro’s rotation can have its own pulse while the Garden remains independent of it. The clip is reference material only.

### Listen to the studies

**Plasma listening room · December 25.** Build a standalone instrument with [Node](../../../../tools/ambience/build-room.mjs). Open the resulting HTML in a browser and press **Listen**. It starts silent and makes no network requests. All sources are synthesized. The [live instrument](../../../../tools/ambience/garden_synth.js) and the higher voice count offline studies share [six balances](../../../../tools/ambience/garden_mixes.json). Expect different performances. This is a listening experiment outside Home.

```sh
sound=$(mktemp -d)
node tools/ambience/build-room.mjs "$sound/Plasma.html"
echo "$sound/Plasma.html"
```

- Start with stereo speakers at a comfortable level. Move off center and check the choir is still present. **Stereo width** changes the difference between the channels while keeping the low voices centered. Try zero to check a single speaker. Gyro has a steady foundation on speakers. The binaural detail is easiest to judge with headphones.
- Choose a time or let **Auto** follow the local clock. Switch again partway through a transition to hear it start from the current balance. **Play 3 min** compresses a full day into six stops. Pausing suspends the instrument. Browser background throttling may affect event timing.
- The eight faders trim each layer across all times. **Rain** starts at zero. Raising it also draws the stream, leaves and wildlife back. **Solo** isolates a layer. Wildlife is intermittent and silent at Midnight. **FX** gives each layer its own reverb and chorus sends and warmth filter. This first rack has a fixed order. Mix, mute, effects, width and time settings persist when the browser permits local storage. Solo and playback never resume on reload.
- The choir combines filtered triangle oscillators with slowly drifting voices. FM gives the upper voices and wildlife a different color. The forest uses moving filters, noise and shaped droplets. The stereo reverb tail is synthesized. No microphone, recordings or sample packs are used.

For the studio renders, use [nature](../../../../tools/ambience/garden_nature.py), [voices](../../../../tools/ambience/garden_hum.py) and [the mixer](../../../../tools/ambience/garden_listen.py) with uv and FFmpeg. All intermediate WAVs are generated. **Room** takes 18 minutes with 90-second transitions. **Cycle** and **Rain** each take three minutes. **Dawn** and **Midnight** each hold for four minutes with the same master gain. These files fade in and out for listening.

```sh
sound=$(mktemp -d)
uv run tools/ambience/garden_nature.py "$sound/stems"
uv run tools/ambience/garden_hum.py "$sound/stems"
uv run tools/ambience/garden_listen.py "$sound/stems" "$sound/prints" --rain
uv run tools/ambience/garden_listen.py "$sound/stems" "$sound/prints" --room
```

The [browser check](../../../../tools/ambience/room.test.cjs) needs the Home runtime's Playwright with Chromium. Run `node --test tools/ambience/room.test.cjs`. Before shipping, review on actual speakers and integrate continuous synthesis with Home's clock, weather, Gyro speed and audio focus. Voice calls and media must take priority.

#### Earlier voice studies

**Afterglow** is a soft suspended pad. **Hush** places a small closed-mouth ensemble in front of it. Lower the upper voices gradually toward Midnight. Keep the hum steady enough to disappear into the leaves. In the product, change the balance over hours without restarting a voice or competing with conversation. Never normalize the two mixes independently at playback.

To render outside the checkout, install FFmpeg and uv, then run from the repository root. Use a fresh directory because each run replaces the generated audio beside its script.

```sh
sound=$(mktemp -d)
cp tools/ambience/*.py "$sound/"
(cd "$sound" && uv run choir.py && uv run hush.py && uv run midnight.py)
```

[Afterglow](../../../../tools/ambience/choir.py) produces the first loop. [Hush](../../../../tools/ambience/hush.py) uses it to make two synchronized 78-second 24-bit stereo loops and listening copies with fades. In Hush-Rain, rain enters at 9 seconds and the voices shift from Dawn to Midnight between 25 and 45 seconds. The rain recedes at 61 seconds. [Midnight Canopy](../../../../tools/ambience/midnight.py) holds Midnight for four minutes with overlapping, independently generated rain. Only the WAV files are loop sources. These are offline auditions.

## One place, coordinated views

The sidebar and the large view answer different questions. The sidebar identifies the current scope and gives a precise way to select something by name. The large view shows connections in Graph, appearance in Grid or details in Meta. Both refer to one selection and one visit. A graph can show surrounding context, but an item outside the selected collection must be distinguishable from a member.

| Action | Effect on the journey |
| --- | --- |
| Point to an item or move focus | Highlight its counterpart without opening it. Keep keyboard focus distinct from selection. |
| Select a name or a pearl | Show the same selected Crux in both views. If it falls outside the graph window, show a route to it. Keep the camera steady as focus moves. |
| Rotate the graph, pan or zoom | Change only the camera. The list stays put. |
| Choose Orbit | Center the visible icons and captions as a group. Show full names wherever they fit. [Soften and darken the forest](../../../../experiments/plasma-daylight/README.md#plasma-icons) behind this pane. |
| Switch representation or collapse the sidebar | Keep scope, sort, filters, selection and the anchor. Do not push history. |
| Open a different place or follow a relationship | Record one visit. Back returns to the previous place and view. |
| Open a second independent pane | Start a separate history. Navigating in that pane leaves the first alone. |

Qt starts with one coordinated sidebar and main view. [Opening a second pane](../../../../apps/home-desktop/README.md#two-atlas-panes) creates a separate visit. Each pane keeps its own sidebar and can show Graph, Meta, Browse or Orbit. Narrow windows show one pane at a time. The optional split is useful for comparison. In [Files Columns](../../../../apps/home-desktop/README.md#columns-in-files), the path and adjacent folders, file list and inspector share one location. The inspector and path yield space to the list as width decreases. People and Timeline remain outside the first release.

## Compare the key states

| Home with AI off | Listening |
| --- | --- |
| [![Search and an upcoming event without microphone controls](screens/off.jpg)](screens/off.jpg) | [![Gyro centered above the live cue and transcript](screens/listen.jpg)](screens/listen.jpg) |
| **Files** | **Media** |
| [![Folder navigation and quiet file rows](screens/files.jpg)](screens/files.jpg) | [![Featured artwork and playback options](screens/media.jpg)](screens/media.jpg) |
| **TV focus** | **Built-in screen** |
| [![Large featured title with a separate focus outline](screens/tv.jpg)](screens/tv.jpg) | [![Compact clock, hardware mute, Gyro and player](screens/device.jpg)](screens/device.jpg) |

For the remaining views, use the [screen inventory](screens.md). It includes first use, Migrate, games, offline reading, lighting, events, Garden sharing, privacy, recovery, phone and browser examples.

## Measurements for the first build

These values describe the earlier 1280 × 800 layout study. Its field colors are starting values for the forest. Use them to calibrate editable semantic Mood tokens. Adapt layout to content, input method, safe areas and text scale. Use the shared [font assets](../../../../packages/garden-ui/fonts) and verify any new token through save, export and import.

| Element | Reference treatment |
| --- | --- |
| Field | Base `#040E0D`, diffuse upper-left `#0F4237`, lower-right `#145448`. Keep detail near the margins. |
| Surface | `#122626B3` over the field, hairline `#B5EBD826`, roughly 25 px backdrop blur and 30 px panel corners. Round the ends of dock controls. |
| Pearl rim | Around 1.35 px on key controls, 2 px selected. Thin mint, straw and lilac reflections, with a small bright catch. Test on light and dark content. |
| Text | Warm white `#F3F6ED`, secondary `#A5BDB7`, mint `#A5F4DC`, amber attention `#F6D796`. Primary action fill `#B0F1DC` with `#092A23` text. |
| Type | The earlier mockups used serif headings. Follow the current typography decision above when implementing these views. |
| Geometry | Side margins 64–84 px. Header 32 px from top, 52 px mark. Home search 435 px wide. Hero Gyro in a 375 px square, center near 73% across and 42% down. Dock 42 px from bottom. |
| Controls | Approximately 50 px high in this study. Check actual hit areas and focus order with touch, keyboard, remote and controller. |

**MVP proposal.** Start with one customizable [Plasma Mood](../../../../ROADMAP.md#plasma-mood). The [Mood study](screens/mood.jpg) shows palette, iridescence, background detail, glass and motion. [Gyro settings](screens/persona.jpg) separate voice, personality, speed and expression previews. Exact controls and deeper user-authored Moods remain open.

## First review

1. Recreate [Home](screens/home.jpg) and [AI off](screens/off.jpg) using synthetic data. Compare at the reference size, then test longer names, large text, no active media and reduced motion.
2. Activate Gyro, interrupt the transition halfway and return. Check the [motion guide](motion.md) for ring direction, panel timing, focus and privacy.
3. Compare a [dense list](screens/files.jpg), [full-screen playback](screens/watch.jpg), [partial failure](screens/scene.jpg) and [phone](screens/phone.jpg). Document deliberate differences and verify frame pacing on the target device with concurrent workloads.

## Reference provenance

The stills are unmodified JPEGs from the reviewed study. The 1024 × 1024 transparent mark is the PNG used in those compositions. Fonts are bundled in this repository. See the [Lucide and Feather notice](lucide-LICENSE.txt) for the line icons. Artwork, household examples, provider choices, services and numbers are illustrative. Qualify production assets separately. Keep original review movies, animation exports and build folders outside Git.
