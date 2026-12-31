# Gyro · motion for Home

[Visual guide](README.md) · [Screen inventory](screens.md) · [Native Gyro prototype](../../../../apps/gyro/native/README.md)

## Motion behind content

Keep attention on Gyro and the current task. Anchor the camera and flower roots when controls are visible. Let petal tips flex and light drift through the mist like a gentle underwater current. Keep the right flower visible through its whole arc, with no closer stem or flower crossing it. Preserve deliberate moves between layouts.

Home eases into the full camera movement as the interface recedes for idle exploration. The Installer and homepage keep the quiet composition. Check a whole turn in daylight and at night, including the return from idle. Reduced motion still takes precedence.

## Route motion

### Adding a destination

Resolve the location through Home before exposing its actions. Keep the live scene mounted and change the content in its route host. Name each action once, using the object people see. Use a short label on selection, focus or hover. Never hide consequences, permission scope or recovery behind a glyph.

| Client | Surface | Action |
| --- | --- | --- |
| Qt | [RouteLoader](../../../../apps/home-desktop/navigation/RouteLoader.qml) and RouteMotion | [RouteButton](../../../../apps/home-desktop/garden-view/RouteButton.qml) |
| Web | [changeRoute](../../../../apps/home-web/src/routeMotion.ts) in [navigation](../../../../apps/home-web/src/navigation.ts) | [ToolIcon](../../../../apps/home-web/src/ToolIcon.tsx) inside a native control |
| iPhone | [RouteMotion](../../../../apps/home-ios/trial/GardenTrial.swift) keyed by page | ToolbarIcon |
| Android | [RouteMotion](../../../../apps/home-android/trial/RouteMotion.kt) mounted by page | toolbarIcon |

On the web, use `changeRoute` to replace a page. For a live control such as the graph camera, use `useRouteProgress` to interpolate the existing view. The graph must receive a drag immediately, even on the first frame after switching mode. Both paths read `--route-ms` from [route motion](../../../../apps/home-web/src/routeMotion.css) and honor reduced motion.

Keep typing, scrolling, selecting and live refreshes immediate. Hand input to the destination only. Clear private views on revocation. In Qt, use `authorized` for permission changes. A lost connection leaves the local Files recovery screen in charge of Back so the user can reach Retry. Check Back midway through travel, a second visit to the same page, reduced motion and permission loss.

### Finding your place in the Garden

Start with a readable 3D angle. When someone selects a Crux, keep the orientation, move toward the selection and leave the branch and its way back in view. **Fit** brings the visible neighborhood into frame without changing the selected Crux. On the first switch to 2D, seed the planar layout from the projection. Keep the two simulations independent afterwards. A pearl drag adjusts the visualization only. Preserve the actual placement, selection and navigation history.

[Garden View](../../../../apps/home-desktop/garden-view/GardenView.qml) adapts [3d-force-graph](https://github.com/vasturiano/3d-force-graph) and [force-graph](https://github.com/vasturiano/force-graph) for Qt Quick. The [solver](../../../../apps/home-desktop/garden-view/Map.js) uses the D3 link, charge and center forces with a 60 Hz simulation clock. Weaken Graft springs so placement remains legible. Sum charges directly for small neighborhoods. In a [large Garden](../../../../apps/home-desktop/README.md#large-garden-trial), solve the branches together and let terminal files follow their parents. Draw the context in one batch, then promote the selection and its neighbors to full pearls. Keep the parent available through the sidebar when fitting it would crowd the selected branch. Stop the solver after cooling. Keep the native Plasma shaders and retain the complete list. See the [pinned sources and licenses](../../../../apps/home-desktop/licenses/ForceGraph.txt).

### Light and transitions

In Atlas and Files, let the light follow the selected Crux. Give the selected pearl a soft halo and bring up its immediate children and the lines to them over the Plasma transition interval. Keep ancestors and other branches dim enough to read as context. Let hover reveal one more pearl without moving the camera. Search highlights matches. Reserve room for the selected label first, then hover and child labels. When space runs out, preserve the sidebar as a complete list.

Carry the weather clock and cloud light from Home into both graphs. Rain, wind and flower motion should continue through a route change. Pausing the graph should leave the weather alone. Reduced motion holds the forest still.

Scroll the sidebar under the pointer without moving the graph or lighting up each Crux in passing. In Files, let folders move between the split and expanded grid positions. Reversing the transition should bring the same folders back along their paths.

Give each navigation change a departure and an arrival. Respond to input on the next available frame. Keep the place the person came from recognizable as the new view arrives. Leave the background steady. Direct gestures, dividers, focus and typing should track input immediately.

Use [RouteMotion](../../../../apps/home-desktop/navigation/RouteMotion.qml) in Qt Home. Choose the kind by what stays on screen. Durations, curves and lift are defined together using the Plasma palette. These are implementation choices that can change without changing API routes or navigation history.

| Kind | Use | Handoff |
| --- | --- | --- |
| Page | Home, Library, Apps, a different Crux on the same shelf | Use the Home frame clock. Withdraw the outgoing content, accept the staged API result at zero visibility, then enter once Gyro clears the shelf. Keep the existing stagger and flight. |
| Overlay | Atlas, Files, settings, previews and dialogs | Present immediately, let the outgoing controls recede and keep the outgoing view alive through its exit. Disable it for input as soon as it leaves. Use [RouteTransition](../../../../apps/home-desktop/navigation/RouteTransition.qml) for Qt Popup hooks. |
| Pane | Expand, split, swap sides and map-only layouts | Animate the split, side and graph visibility from their current values. Use the same progress for the graph center, lighting and controls. Keep the selected Crux and camera independent of layout. |

For a new set of neighbors inside a persistent sidebar, replay only the contents. Keep the search field stable. Refreshing the current data in place should leave the current route alone. The conversation camera, idle exploration and background lighting retain their own continuous motion.

Run `--check-home-navigation` on a Home service build, then repeat with `--reduce-motion`. The [installed journey](../../../../apps/home-desktop/navigation/HomeJourney.h) uses temporary data and exercises settings, back and forward, map entry and exit, expansion reversal, swapped sides, map-only and compact navigation. Add `--screenshots` in a scratch directory to review the composition.

## Recognition and depth

![Idle beside Delighted, with the same white pearl and a more colorful glass edge](screens/joy.jpg)

- Keep the small luminous pearl centered. The rings carry the silhouette. For the static pose, pause the real rings with the outer rim face-on. The different spans of the inner rings follow from their different radii. The [Botanical mark](gyro-mark.png) records an earlier symmetric study.
- Give each ring one fixed axis through the center. The outer axis is vertical. The two inner axes are mirrored at ±45° to vertical. The inner rings turn in opposite directions, independently of the outer ring. The pearl’s surface turns opposite the outer ring about the same vertical axis.
- Use slow continuous full rotations. All three rings pass in front of and behind the pearl. Check depth order at crossings, including edge-on poses. Keep translucent sweeps faint. Avoid oscillation, unexpected pauses and phase resets.
- Use the [same spacing in Home, the OS and the Installer](../../../../experiments/plasma-daylight/scene.patch). Hold the outer radius at 1.042 and step inward by 0.116 twice, giving 0.926 and 0.810. Equal tube widths give both neighboring pairs equal minimum clearance in 3D. Let the projected gaps vary naturally throughout the turn. Check the face-on pose at header size and above the wordmark.
- Keep the camera still during listening, thinking and speaking. A deliberate change between Home and conversation is the reason to move it. Audio level may affect a subtle light response, never the camera or apparent size. Keep the baseline silent. Sound effects are optional and no backing track is required.

The fixed axes and three crossings describe the later Home study. The earlier [native Orbit and logo presets](../../gyro/README.md) have different defaults. Their names and controls describe that prototype.

## Open curiosity

Daniel describes Gyro’s personality as **open curiosity**. In the [optional idle study](../../../../experiments/plasma-garden/README.md#optional-idle-study), the panels recede and he drifts toward a flower. Let his light trace a fold as he slows beside it. Give the viewer a moment to notice what caught his attention. When someone returns, he should turn his attention back to them promptly. Keep his rings revolving throughout.

## Expression

| State | Visual cue and behavior |
| --- | --- |
| [Idle](screens/home.jpg) | Pearl `#9FE8D0`, highlight `#EFF4EC`, dark glass `#102321`. Grade reflections from lilac `#B995CD` through jade `#48C69B` to straw `#E9D6A0`. |
| [Listening](screens/listen.jpg) | Mint response, clear capture indicator, destination and stop control. Keep text entry available. |
| [Thinking](screens/think.jpg) | Cooler violet reflection, visible status and cancellation. Keep the rotation continuous. |
| [Speaking](screens/speak.jpg) | Warm reflected light, legible response and a way to interrupt. [Review consequential actions](screens/allow.jpg) separately. |
| [Delighted](screens/joy.jpg) | Intensify Idle’s rim colors, hold briefly, then settle back. Keep the pearl, silhouette and angular motion. Retire the earlier whole-ring rainbow cycle for this direction. |
| [Muted](screens/mute.jpg) or unavailable | Suppress capture when physically muted. Explain the state in words and offer text or ordinary search where available. |

The local eight-second Metal Delighted study used a smooth 1.32 s rise beginning at 1.15 s, then a 1.75 s return beginning at 5.25 s. At peak it increased the bevel’s iridescent mix input from 0.21 to 0.53, scaled the ring color’s distance from luminance by 1.92 and its brightness by 1.08. Those values describe one shader and a comparison clip. Normalize for the chosen renderer and use the still to judge restraint.

## Reversible conversation transition

A tap on Gyro or the microphone, or Space in the Qt study, starts entry. Move toward a close view along a shallow arc with a fixed lens. Let the world stay continuous. Keep one progress value from 0 to 1 and advance or reverse it from its current value. The local Deep Space prototype used 2.32 s for full travel and quintic easing `6t⁵ − 15t⁴ + 10t³` on each clamped interval. Use these as starting measurements.

| Progress during entry | Movement |
| --- | --- |
| 0–100% | Move the projected center from (73.6%, 41.3%) to (50%, 37.5%). The native study interpolated inverse camera distance from 1/6.60 to 1/3.54. |
| 1–42% | Clock, mark and top controls lift above the frame. |
| 1–52% | Mood, navigation and player descend in staggered order. Glass, artwork and controls move together. |
| 4–59% | Date, greeting and search travel left in sequence. |
| 59–65% | Retire the Home glass layer once its visible contents clear the frame. |
| 55–96% | Bring in Back and the listening cue. Reveal the conversation overlay from 61–90%. |

On Home or Escape, reverse the same path. Return focus to the initiating control. Disable hidden controls during travel. Test reversal near both ends and midway. Reduced motion uses a short dissolve with no camera travel or displaced panels. A capture indicator must remain visible whenever input is live, even during transitions. The demo conversation was scripted.

For compact progress feedback, keep the outer progress ring at the normal footprint and shrink only the inner assembly. Preserve a clear gap. Treat this as a component experiment.

## Performance reference

The local Qt 6.9.3 OpenGL Deep Space study on a 12-core CPU / 18-core GPU M3 Pro measured these mean GPU times per new scene frame. The scenes included Home, camera travel and a scripted conversation.

| Render size | Home | Travel | Close-up | 95th percentile update gap |
| --- | ---: | ---: | ---: | ---: |
| 1920 × 1200 | 5.88 ms | 5.63 ms | 6.65 ms | 23.8 ms |
| 2880 × 1800 | 6.11 ms | 6.34 ms | 7.59 ms | 23.5 ms |

During seconds 1–24 the app averaged 62.5 distinct updates/s with roughly 38–39% of one CPU core. Device-wide GPU activity was about 63% and 73% respectively. Duplicate Qt callbacks measured zero GPU draw time. The Mac was locked, longer runs slowed after about 30 s, and actual display presentation was unverified. No live inference ran. These results apply only to that scene and machine.

Aim for evenly spaced 60 fps during interaction. Evaluate a 30 fps idle option and adaptive sampling on modest hardware. Before setting requirements, measure foreground display intervals, GPU time, CPU load, power and sustained behavior on real targets with inference and playback running. Validate the complete renderer separately from the Metal expression study.
