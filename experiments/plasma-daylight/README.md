# Plasma · daylight study

This branch promotes the [Plasma Garden](../plasma-garden/README.md) study into the shared evaluation kit. The [OS session](../../os/poc/README.md), [desktop](../../apps/home-desktop/README.md) and [Installer](../../apps/os-installer/README.md) all consume this kit. Installed Home runs the interactive scene directly. Installer shares the live backdrop, Gyro, typography, frost and lighting with its own image selection and verification controls. It still downloads the current signed release. A candidate build does not advance that channel.

## Try the demo

Start with a keyboard and pointer. Use invented information on shared screens. This is a scripted demo with no microphone capture, model calls or personal media. Layout, display and icon choices persist in the desktop study profile. The OS uses session choices. A restart clears the sample conversation session by default.

1. Pick the sliders at the top or press **U**. Each row shows its current value. Open Layout for a miniature preview or Icons for swatches. Use the arrows and Return, or click. Escape backs out one level. Try **D** for day or night, **C** to toggle the Home display or cycle icon colors in Apps, **S** to swap sides, **N** to advance the carousel, **M** for sound and **W** for rain. Close settings before trying the shortcuts.
2. Move left and right across the tabs. In Library or Apps, use Down to browse, arrows to move, Return to open a preview and Escape to go back. Click any card directly. Left and Right browse the examples. Choose **Open sample chat** for the related conversation. These twelve previews illustrate content and do not launch software or play media.
3. Click Gyro, use the search icon or press Space. Switch Focus and Chat with Tab outside a field. Press Return to focus the input and Return again to submit. Ask about flowers or game night. In Chat, choose History or press Ctrl+H outside a field. Use arrows and Return, or search and click a title. Ctrl+N creates a thread on Linux and Windows. Use Command+N on Mac.
4. Escape steps back. **H** hides or restores Home. Use **F8** on either build for performance. On the OS, **F12** opens system controls. The desktop accepts **Q** to quit. These letter shortcuts are inactive while typing.

### Compare screens

From Home open **Settings → Play demo** or press **F9**. The 48-second loop drives the live Qt scene through sunrise, Today, Library, Apps, Focus, Chat, History and Gyro exploring the forest. It uses sample topics even if the session already contains messages. Press Escape or click to stop and return to the prior view. Starting the loop is disabled when motion is paused or reduced. On desktop press **F11** for fullscreen. The OS already starts fullscreen.

Press **F8** before or during playback. The overlay reports the renderer, window pixels, frame swaps per second and the 95th percentile frame interval over about two seconds. A 60 Hz screen has a 16.7 ms frame budget. The panel measures Qt swaps. It cannot establish display latency or GPU utilization. Record cold startup separately. On desktop you can start in the same scene with `--fullscreen --showcase --stats`. Compare the default against `--eco` on slow systems. Use the same display mode and close other GPU workloads. Do not enable sound on shared displays without checking the volume.

For each screen record resolution, scaling, GPU, input, text readability, frame pacing, panel contrast and clipping during transitions. Test quick reversals, idle wake and returning from a sample with a draft. Use the OS stats overlay while moving between screens. Keep the same lighting and forest quality for comparisons.

### 4K Library timing

The native tour lasts 48 seconds. Use `--showcase --silent --uhd --benchmark --frame-times` on a Release build to sample 2,880 steps. For the shareable film add `--fps60` to `--showcase --hd --film --silent` and read the raw RGBA stream at 60 fps. Omitting the switch records at 30 fps. Do not encode a film while benchmarking.

On December 13 the M3 Pro with Qt 6.9.3 spent most of its slow frames drawing the animated lake and three sample covers. Above 1080p, render those illustrations at two pixels per 960 × 540 stage unit and filter them into the full-size composition. Gyro, icon shapes, controls and labels retain their resolution.

| 4K comparison on the same Mac | Original | Limited illustration resolution |
| --- | ---: | ---: |
| Library at 10–13.5 seconds, p95 | 18.28 ms | 15.29 ms |
| Library samples over 16.67 ms | 203 of 210 | 1 of 210 |
| Whole tour, p95 | 17.93 ms | 15.78 ms |

These consecutive runs include synchronous readback. A separate trial with the encoder active improved Library but worsened overall timing. Recheck p95 with F8 during live TV playback and inspect fine lines on the covers before promotion.

## Art direction

**Idle shadows.** Keep the intimate vignette. At `--ambient --midnight --rain --still 17.25`, look for rain and layers of mist to the left of the large flower. A close stalk used to block even the nearest rain as the camera moved. The remaining bank recedes gently as the panels fade. Check the full trip into and out of the flowers with `--idle-tour`.

Keep the viewer **inside** the forest. Leave the horizon hidden. Let yellow-green light penetrate the upper mist, hold deep jade between the stems and allow the more distant flowers to disappear into haze. A few suspended particles give the eye a depth reference. The earlier regular fern shapes at the frame edges looked artificial and were removed.

Gyro and the flowers share the same iridescent film. Preserve narrow gold and violet edges against the greener light. A gentle camera move follows the transition between Home and exploration. The upper flowers, near bloom and background move at different rates. Keep that depth when simplifying the shader.

Use muted, translucent sage for the daylight panels and pale lettering throughout the cycle. Keep the brightest highlights on Gyro and the petals. Adjust the study's named glass values in the generated `tv/Palettes.js` under `daylight`. Before integration expose them through the Mood editor and verify contrast during weather changes and across the full animation.

## Home layout

One open row holds the tabs at left and soundscape, clock, settings and search at right. Only the active tab has a frosted surface. The canopy darkens gently behind the row. Preserve the open space below it.

**When Home has nothing to show, put Gyro in the center.** Center its pearl horizontally, just below the screen midpoint, and keep its size constant as content comes and goes. With content present, divide the usable width into two equal columns. Their centers sit at 256 and 704 on the 960 by 540 stage. Put the content on the left by default and let the viewer swap sides. A greeting can sit directly on the landscape. Independent artwork or an event can occupy one bounded display panel. The study lets the viewer choose the layout and the content independently.

The camera reframes the nearest flowers to leave room for the rings, and the lighter opening in the canopy follows the occupied side. Gyro still lights the scene from its actual position. Lower the contrast of luminous petals and soften the folds while the header is present. Restore their detail as Gyro approaches during idle. Keep the flower and ring material related.

### Which tab would you pick?

Try three destinations on TV. These labels are a proposal. The old Files, Media and Library tabs could all plausibly lead to the same video.

| Tab | What the viewer wants | Study example |
| --- | --- | --- |
| Home | Spend time with Gyro or glance at a chosen display | A quiet center, one panel or a carousel |
| Library | Find something saved or pick up where they left off | A wide film with its playback position, then three covers |
| Apps | Open a tool or start an activity | A two-row grid of eight tools and activities |

A family video belongs in Library. Opening Files to rename the original or Photos to make an album starts in Apps. Keep the existing offline reading collection available within Library. Later, test pinning frequently used destinations without expanding the default row. Validate the wording with people trying to find a video, resume a book and schedule an event from the couch.

### Gyro in the header

Give Library and Apps the full width between the side margins. Move the same Gyro to the center of the top row, between the tabs and player. Preserve the ring phases, live light source and conversation target. Keep a minimum stroke and a trace of pearl light in the glass so the small rings remain visible.

From Home the move takes 1.22 seconds. Start the shelves after the outer ring clears their top edge. Switching between Library and Apps keeps Gyro in place. Fade and lower the outgoing panels before bringing the next set in. Follow the most recent selection, including a quick reversal. Clear the shelves before the descent. Back restores the previous Home layout and carousel position. Reduced motion switches directly and stops automatic paging.

The study uses the same animated landscape for the feature and Home picture. Three original shader illustrations represent music, film and reading. Test whether the small rotating mark is legible from a couch and whether it distracts from browsing.

### Apps in the garden

Keep the forest visible between eight illustrated objects. Give the silhouettes the same dense frost as the panels. Each SVG supplies a relief mask, inset details and a rim. The shader combines them with the panel tint and a pigment for each app. A soft shadow grounds each shape. Keep the brightest reflections on Gyro. Only the focused app gets a frosted label. The label and change in size keep focus visible without relying on hue.

Open **Apps → Settings → Icons** or press **C** while viewing Apps. **Bloom** is the default. It mixes rose, apricot, blue, violet, green and gold with the panel tint. **Mist** draws the icons closer to the panel color. **Prism** uses the strongest pigmentation. The Plasma Mood owns the pigments and blend strengths in `daylight.icons`. Check all three on the same screen at night and in daylight. Use `--apps` with `--mist` or `--prism` for repeatable comparisons. Use `--app-tour` to move across the eight apps during a sunrise recording.

In Apps, press Down or Return to move from the tabs into the grid, then use the arrows. Up from the first row or Escape returns to the header. Pointer movement focuses an icon. Click or press Return on a focused item to open its example. Space and the live Gyro still start the scripted conversation. These are examples with related sample conversations.

### Plasma icons

Daniel wants icons to belong to each Mood. In the prepared study, `tv/Palettes.js` builds `daylight.icons` as serializable data. The eight apps request roles like `photos` or `smartHome`. An unknown role uses the generic mark. The same Mood supplies sixteen control paths, including Focus, Chat, microphone and Send, plus the app focus treatment. Changing label text or reordering a list must leave its artwork intact. Use this contract in the Mood Builder when integrating. Preserve accessible names, focus and reduced motion across Moods. The study has no external pack importer.

### Conversations with Gyro

**Focus and Chat are layouts.** Both use the same text field and an independent voice preview, off by default. Switching views keeps the input mode, topic, draft and ring phases. Do not activate audio capture on entry. The prototype records nothing, contacts no provider and uses scripted replies.

In Focus, center the pearl at 50% across and 43% down. Reduce Gyro’s diameter by about one fifth relative to Chat. The reply can use two lines above the input. Longer text ends in an ellipsis and remains available in Chat. Keep the input stationary as lines wrap. On the 960 × 540 stage it has 39 units clear below it.

Opening Chat brings the same Gyro to full size at 23% across and halfway down. The lamp follows the pearl. Use the same 1.08 second easing for position and scale so reversing halfway remains continuous. Skip the transition for reduced motion. Leave space around the outer ring. Place the title, transcript, history and input within a single frosted panel opposite. Keep the panel and Gyro in place while browsing history. In dark mode use a muted green fill and a fine outline for selections. Preserve the light palette.

- Open Gyro and select Chat, or press Tab outside an input. Type in either view and press Return. The microphone button toggles a labeled demonstration. Changing layout never starts it.
- Open History to search titles and messages or select an earlier conversation. Use + to start a topic and the pencil to rename it. Return commits a name. The first message can supply an untitled topic’s name.
- Scroll by wheel, drag or Up and Down outside a field. Each topic keeps its draft and reading position for this session. Escape steps out of the field, History, Chat and the conversation in turn.
- Start directly with `--focus`, `--chat` or `--history`. Use `--voice` only for the scripted microphone state. Record with `--film --conversation-tour --night --calm --silent --hd` or replace `--night` with `--sunrise`.

History is temporary by default. A normal desktop study launch with `--remember-chats` stores names, text and the active topic in **unencrypted** `plasma-chat-study.ini` under Qt's application configuration directory. Use invented data. Drafts and scroll positions stay in memory. Captures, conversation previews, device sessions and smoke tests ignore the saved notebook. The test notebook is separate from real project history. Before product use, define profile ownership, privacy on a shared screen, deletion, export and the relationship to a Crux. Connect real voice and text to the same authorized session.

### People, avatars and video

Daniel's future direction is to use this same space for a conversation with another person. Keep their chosen avatar or live video in the place occupied by Gyro. In Focus, typing should work even with both camera and microphone off. In Chat, keep the person visible while reading the transcript. Preserve their framing and aspect ratio. Give camera-off and connection loss distinct states and fall back to the chosen avatar.

Identify the participant, distinguish a person from an AI, and show clearly when camera or microphone input is live. Switching layouts must never grant permissions, transmit history, start recording or bring Gyro into a private conversation. Decide how shared-screen privacy, invitations, captions, consent and retention work before enabling calls. This is a design note. There is no calling or streaming implementation.

### Desktop study options

Click the settings icon or press U. Use Up and Down to choose a row and Left and Right to change its value. Return opens a row or confirms a choice. Escape returns to the list or closes it. A click opens a row or selects an option. The normal desktop study remembers layout, display and icon finish in `plasma-home-study.ini` in Qt’s application configuration directory. Captures, smoke tests and explicit layout previews ignore these choices and leave them alone.

| Preview | How to see it |
| --- | --- |
| Home | First launch centers Gyro. C toggles the panel, S swaps sides. |
| Display | Choose Picture, Today, Weather or Greeting, or use `--picture`, `--tasks`, `--weather` or `--greeting`. |
| Carousel | `--carousel` cycles through artwork, daily tasks and weather every 12 seconds. Click the panel or press N to advance. |
| Sample event | `--event` shows Family game night. Add `--swap` to start with content at right. |
| Layout chooser | `--customize` opens a temporary preview with the chooser visible. |
| Tabs | Press Left or Right, or click a tab. Escape from the header returns Home. Use `--library` or `--apps` to start there. |
| Return to a panel | `--tab-tour --tasks --swap` starts and ends with Today on the right. |
| Film | Use one of `--layout-tour`, `--carousel-tour` or `--tab-tour` at a time. The carousel film shortens each page to 6.3 seconds. |

All panel content is illustrative. The lake is drawn procedurally. The study reads no personal photos, calendar, weather or playback history. The playback card demonstrates transitions only. Search opens the scripted Gyro interaction. The player toggles the soundscape. Typed search independent of AI, actual destinations, a Mood picker and pinning still need design and implementation.

## Frosted panels

Home follows the local civil clock by default. In **Settings → Light**, choose Local time or hold Dawn, Daylight, Twilight, Night or Midnight. All choices are session settings. The fixed schedule uses no location data. Rose enters from the left, the brightest opening travels across the green canopy, and amber recedes to the right. Night is deep eucalyptus. Midnight is a darker muted blue.

The panel surface, selection, focus and ink follow the same light as the forest. Keep pale text throughout the cycle to avoid a mid-fade reversal. The clock wraps smoothly through midnight. A manual change follows the shorter arc over eight seconds. Selecting again starts from the intermediate light. Reduced motion skips manual fades.

### Soundscape

**One beat for the whole chord.** Resonance’s Warp Core preset combined F♯3, A♯3 and B3 with independent 8, 13 and 1 Hz differences between ears. Daniel liked the chord. Keeping independent beats behind Gyro made the first comparison too busy and fast. For this study lower B by an octave, keep A♯ faint and let only the leading note follow the rings. Quiet Core leads on F♯3 and Deep Core leads on B2. The two supporting notes are shared across the ears. The phased harmonics are softer than in the single tone study. Compare at ordinary constant speed with the [native controls](../../apps/home-desktop/README.md#garden-audio). No original recordings or external preset files are needed.

**Gyro’s voice and distance.** Daniel wants a steady drone with a binaural beat. The gaps between chirps broke the sense of a living machine. The continuous tone gives Gyro a stable presence. A small amount of filtered air and moving overtones gives the optional phased voice an organic texture. Compare pure and textured waves at D3 and F♯3. Keep Gyro’s pitch independent of speed and its gain tied to visible size and position. A hidden Gyro fades to silence. The forest stays in place. Conversation retains its separate volume reduction. See the [listening controls](../../apps/home-desktop/README.md#garden-audio).

**Timing.** Keep six unevenly spaced beats per revolution. The relative phase of the two headphone channels advances smoothly through one cycle between successive passes over the pearl. Each ear holds its level. The speakers use gentle shared amplitude modulation. The timing assumes the counter-rotating shafts in the `fixedLogo` branch of `gyro.frag`. Keep the two inner offsets and the phase mapping aligned if the geometry changes.

Start with the isolated voice. The first garden mix masked it, so leave Vesper out and lower the forest about 14 dB for the weather comparison. Vesper remains available alone. Verify the first diagonal, vertical and opposite diagonal passes around 2.82, 5.87 and 7.70 seconds in the 24-second tour. Check timing on a TV and headphones before choosing a default.

Let the listener settle into a place. Keep it mostly familiar with a hint of something strange under the water. Leave time to daydream. Listen to the irregular patter on individual leaves above the diffuse rain. Leave the distant thunder soft, even in Storm. Keep the natural motion of a drop or a gust while the larger changes unfold over minutes.

[GardenSound.h](../../apps/home-desktop/GardenSound.h) synthesizes the entire stereo mix. Nine fronds catch small groups of drops. A slower attack, quieter impacts and a longer rustle spread the rain across the leaves. Leave out the pitched knock and the low thump that made it sound like rain on a roof. Wind crosses the two banks with the moving canopy. Snow absorbs the high end. The original drone is deferred. Foliage, distant calls or water can emerge one at a time, separated by two to four minutes of quiet. The eight reflection paths keep their tails across changes. Conversation lowers the whole field. The inputs are synthesized locally. There are no external recordings, microphone or online services.

**Vesper · current hum study.** Try `--hum`. The intended feeling is peaceful anticipation, as if something ancient is waking. Hold one open harmony. Keep its bass centered and let higher voices surface slowly at different times. Four filtered reflections move at independent rates around the listener. Listen for a gentle swirl and a sense of light without an obvious beat or melodic cue. Compare it with rain, then with clear air. The default stays free of a tonal bed.

**Earlier granular studies.** For comparison, `--grain-air` explores another way to make a hum. It captures 125 ms of synthesized air at a time and overlaps short fragments with smooth fades. The spacing of those fragments creates pitch. The weather study `--grain-rain` uses the same approach on nearby leaf impacts with shorter trails. Keep the treatments separate while listening and leave them disabled in the default mix. Compare texture first, then revisit timing.

In [native Home](../../apps/home-desktop/README.md#garden-audio), try **M** with **Settings → Weather → Rain** and leave it for several minutes. Check on headphones, small speakers and a TV. A short capture only demonstrates how the weather changes. The evolving ambience should never restart at the 24-second visual seam.

### Weather

**Settings → Weather** offers Passing showers, Clear, Rain, Storm and Snow. Passing showers schedules a six-minute weather event. W and the weather tour keep a 24-second audition. The three fixed effects transition over seven seconds when chosen manually. All are independent of the sample forecast card. The same light reaches Gyro, the flowers, the forest, the panels and the app icons. Preserve readable text and focus contrast.

| Condition | Light and motion |
| --- | --- |
| Rain | Cool blue, slightly desaturated. Vertical drops fall through four depths, with the clearest rain just behind the nearby blooms. |
| Storm | Muted dark gray. Stronger vertical rain and a slow response in the foliage. |
| Snow | Soft gray. Flakes drift between the flowers and the viewer. |

Wind follows the weather automatically. Clear keeps the quiet baseline. Snow brings a light drift, rain a breeze and storms the strongest gusts. One pressure front crosses from left to right over 1.6 seconds. The mist moves first. Petals turn, stems bend above their roots and the heavier canopy takes longer to settle. The camera, Gyro and controls stay steady. Snow drifts with the air. Rain remains vertical for readability.

The shared `tv/Palettes.js` in the generated kit stores the wind strengths, crossing time and spring parameters in `atmosphere.wind`. It solves damped motion for the three plant responses once, then interpolates samples on the 24-second clock. Check the strongest gust around seconds 9–15 of `--storm --day`. Use `--day --conditions-tour` for the calmer transitions. System reduced motion skips the wind.

For Rain and Storm, place the drops in the same space as the plants. Distant rain softens behind the stems. Drops in the middle distance pick up the light through the canopy and disappear behind the nearest petals. Two closer layers spread their glints into softer streaks as they cross in front. Even the blurred drops have elongated tails to distinguish them from flakes. Keep the paths vertical and let camera movement produce parallax. Each layer repeats after 24 seconds.

To check depth, run `--day --rain` and watch the left bloom. Try `--twilight --storm`, then hide Home with **H** and follow the change in perspective. Keep the drops quiet around the pearl and keep text clear.

Use light to suggest cold and wetness. Leave the surfaces free of simulated ice, snow accumulation or water. The native study draws the weather behind Gyro, then grades the combined image in the existing Gyro pass. The Installer retains its own light switch and receives a neutral weather transform.

For matched comparisons use `--day --tasks --still 1.17` with one of `--calm`, `--rain`, `--storm` or `--snow`. Use `--film --fps60` with one of the following options to write a silent 48-second sequence of raw RGBA frames to stdout. Each tour runs at normal Gyro speed.

- `--light-tour --tasks` runs the clock at two seconds per hour.
- `--season-tour --tasks` repeats that clock with rain, storm and snow.
- `--day --conditions-tour` holds the time of day while the weather changes.

The accelerated clock is for comparison. Normal use spreads changes across hours. Reproduce the native tests from the [Home workflow](../../.github/workflows/home-desktop.yml). The controls test samples six weather combinations at five-minute intervals and checks every time boundary.

The first night trial used a lighter green that gave the panels too much visual weight. In matched 1080p snapshots of the original glass and the deeper frost, the brightest pixel along the central search rim fell from 0.327 to 0.068 in relative luminance. The previous search label had about 8:1 contrast in that frame, estimated from peak label and median panel luminance. These measurements predate the compact search icon. This is a visual study. Check other frames and the change of text color on a real TV before adopting it.

## Sunrise

Pass `--sunrise` to start in the dark and reach daylight once. After 1.5 seconds a rose opening rises through the mist, the tips of the flowers catch the sun, then the light settles into green by 21 seconds. Gyro keeps moving throughout. The lighting changes within the same scene. Reduced motion starts in daylight. Use `--night` for a matched night view. Capture uses Night unless another light is requested. The sunrise recording overrides the light setting.

Render the far stems and flowers at one quarter of the width and height. Gather 36 samples over a circular aperture in the foreground pass before drawing the nearer stems, flowers, Gyro and glass. Check for fine detail surviving on the closest petals while the background recedes. The panel tint changes continuously. Text and icons keep their polarity. Check contrast on a TV before integration.

## Reproduce on Apple Silicon

Use the [native prerequisites](../plasma-garden/README.md#run-on-apple-silicon). From the checkout root, prepare a fresh desktop kit in a scratch directory outside Git. The source builder applies the [patch](scene.patch) automatically. Use a fresh kit from this revision. Earlier public archives have an older composition.

```sh
set -eu
root=$PWD
work=$(mktemp -d)
kit="$work/kit"
apps/home-desktop/source-kit "$work/input"
mkdir "$kit"
tar -xzf "$work/input/Home-sources.tar.gz" -C "$kit"
cmake -G Ninja -S "$kit/apps/home-desktop" -B "$work/build" -DKIT="$kit" -DCMAKE_BUILD_TYPE=Release
cmake --build "$work/build" --target crux-home --parallel 4
export QML_IMPORT_PATH="$work/build/plasma/qml"
app="$work/build/Crux Garden Home.app/Contents/MacOS/Crux Garden Home"
cd "$work"
"$app" --check-scene
QT_QUICK_BACKEND=software "$app" --check-demo
"$app" --smoke-test --screenshots --silent
"$app" --sunrise --idle-tour --hd --silent
```

The [patch](scene.patch) applies only to the prepared scene. If the baseline changes, review the differences in both opal functions before refreshing it. Keep video outside Git. To export a silent 24-second demonstration with the native fixed-step capture, use a local FFmpeg with libx264.

```sh
"$app" --film --sunrise --calm --idle-tour --hd --silent | ffmpeg -f rawvideo -pix_fmt rgba -s 1920x1080 -r 30 -i - \
  -vf 'scale=out_color_matrix=bt709,format=yuv420p' -colorspace bt709 -c:v libx264 \
  -crf 16 -maxrate 2850k -bufsize 3800k -preset fast -an -movflags +faststart Sunrise.mp4
```

Remove `--idle-tour` to keep the header visible throughout sunrise. Substitute `--layout-tour` for the column comparison or `--tab-tour` for the navigation study. Use separate output names.

Tested December 13 on an Apple M3 Pro with Qt 6.9.3. The embedded scene and Home → Gyro → Home checks passed. The preview uses the existing accelerated idle tour and leaves the device timeout unchanged. Check real TV readability and low-end GPU cost before adopting the additional shader work.

## Conversation frame times

On December 13 the M3 Pro ran a Qt 6.9.3 Release build with OpenGL. Each run advanced 24 seconds in 1,440 fixed steps after 12 warmups. Timing includes Qt event processing, rendering and reading the full frame back to the CPU. These are frame costs. The test does not wait for refresh or measure display delivery. A 60 Hz display allows about 16.67 ms per frame.

| Output and lighting | Forest width | Median ms | p95 ms | View change p95 ms | Frames over budget |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1080p night | 1920 | 14.06 | 14.73 | 14.59 | 0 |
| 1080p sunrise | 1920 | 14.05 | 14.75 | 14.74 | 0 |
| 4K sunrise | 1280 | 15.25 | 15.88 | 15.89 | 3 |
| 4K sunrise, eco | 800 | 13.17 | 13.84 | 13.52 | 1 |

The full timeline includes typing, a scripted response, both layout changes, scrolling, history and switching topics. View changes cover samples 312–377 and 1200–1265. The table uses nearest-rank percentiles of the sample lines. The built-in summary uses a zero-based index and can differ by a few microseconds. The 4K runs use a frameless window because the first decorated window returned 3840 × 2104. That run failed the size check and is excluded.

Build from the patched kit above to include the study-only timing option. Keep the 1280-wide forest as the starting point for 4K. Gyro and text stay at output resolution. Compare the 800-wide forest on modest hardware before reducing animation cadence.

```sh
"$app" --benchmark --frame-times --silent --calm --conversation-tour --night --hd 2>night.times
"$app" --benchmark --frame-times --silent --calm --conversation-tour --sunrise --hd 2>morning.times
"$app" --benchmark --frame-times --silent --calm --conversation-tour --sunrise --uhd 2>uhd.times
"$app" --benchmark --frame-times --silent --calm --conversation-tour --sunrise --uhd --eco 2>eco.times
```

### Real-time conversation

A separate run used the [Home profiler](../home-profile/profile.h) in a scratch copy with the basic Qt render loop, default 1280-wide forest, `--home --conversation-tour --sunrise --calm --silent` and no pixel readback. Measure for 22.2 seconds instead of 12 after the 1.5 second warmup so the return to Focus is included. Both runs reached the final scene. Times are between Qt afterRendering callbacks. Approximate view changes use 5.1–6.5 and 19.9–21.3 seconds from the first callback.

| Window | Mean frames/s | CPU, % of one core | p95 interval | p99 interval | View change p95 | Intervals over 16.67 ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1080p | 115.87 | 37.05 | 12.82 ms | 19.92 ms | 13.07 ms | 92 of 2573 |
| 4K | 116.00 | 36.75 | 13.12 ms | 20.27 ms | 12.60 ms | 88 of 2576 |

The layout changes showed no sustained slowdown here. The longer intervals still matter. The Mac was locked. This test cannot establish visible smoothness or count missed TV refreshes. Repeat on an awake 60 Hz TV with integrated graphics, including playback and local model activity. Validate longer conversations and video separately. This scene uses short scripted topics.

For a 60 fps preview add `--fps60` to `--film` and set the FFmpeg raw input rate to 60. This advances the native scene in 1,440 steps. The resulting video shows the intended motion independently of real-time performance.
