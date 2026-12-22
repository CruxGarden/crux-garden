# Crux Garden Home

[Linux compatibility and downloads](../linux.md)

Home is the interface people use on a household Garden. The first goal is a useful local computer that works without a cloud account, including when AI is off.

The [standalone Qt preview](../../../apps/home-desktop/README.md) integrates the [living Plasma forest](../../../experiments/plasma-garden/README.md). OS builds from this revision include the same garden with automatic exploration after 90 seconds on Home.

**Start here** · [Platform decision](../../adr/0101-home-platform.md) · [OS plan](../os/README.md) · [Visual guide](design/README.md) · [40 mockups and 124 views](design/screens.md) · [Motion](design/motion.md)

See the [Atlas navigation MVP](../../../ROADMAP.md#atlas-navigation-mvp) for the desktop journey, acceptance tests and order of work across clients.

## What exists in this checkout

| Evidence | What it demonstrates |
| --- | --- |
| [Local Garden navigation](../../../apps/home-desktop/README.md#local-garden-navigation) | Optional Qt build using the local API. Nested shelves, breadcrumbs, sample move, link repair, Back, Forward and Up. Isolated development profile only. |
| [Qt Quick Gyro](../../../apps/gyro/native/README.md) and [WebGL reference](../../../apps/gyro/README.md) | A runnable visual prototype with simulated events. No live assistant or mic integration. |
| [Botanical Plasma handoff](../../handoffs/home-plasma.md) | Concept images, visual decisions and review order. Sample data and controls illustrate intended behavior. |
| [Discovery notes](../../crux-garden-home-discovery.md) and [reproducible lab](../../../experiments/home-lab/README.md) | Earlier experiments on Omarchy. The lab does not define the shipping OS, integrations or supported hardware. |

The [offline OS installer POC](../../../os/poc/README.md) boots a native Botanical Plasma Home scene with scripted Gyro interaction. Production Home, OS servicing and qualified hardware remain open.

## How the pieces fit

- **Crux Garden OS** boots a Wayland session and supervises local services independently of the visible shell. System Management handles setup, service health, backup, updates, recovery controls and power. Turning the display off should leave household services available. Explain what stops during full sleep.
- **Home** uses Qt Quick, QML and C++ on the built-in display and HDMI TV. Provide ordinary controls for touch, keyboard, remote and controller. Plan separate localhost and phone-friendly LAN browser clients against the same services. Keep the device UI independent of browser availability.
- **Local services** own household identities, storage and permissions. Enforce private, shared and guest boundaries for each action regardless of client. A request from Gyro or an automation has the same limits as a manual action by that person. Keep credentials out of UI state.
- **Gyro** is the persona for voice and text. Honor the physical mic mute. Make local inference optional, require opt-in for cloud use and enforce AI Off in the service layer. Preserve manual operation offline and on model failure. Never silently send a local request to the cloud.
- **Plasma** is the default Mood, a verdant alien landscape defined by the [Understory study](../../../experiments/plasma-garden/README.md). Keep appearance and motion in reusable Theme Tokens. One customizable Mood is the launch proposal. Follow the [design guide](design/README.md) for the icon-only header, botanical field, glass panels and Gyro states.

## MVP stories to prove

| Area | A household can… |
| --- | --- |
| Setup and recovery | Start locally, set profiles and permissions, choose AI settings, back up and restore files, recover after a failed update and understand sleep versus standby. |
| Files & Documents | Copy selected content through Migrate, verify it, retry interruptions and leave originals intact. Find, preview, edit supported formats and restore deleted items. |
| Media | Play and resume local music, podcasts, movies and shows. Launch a supported game, use a controller, retain saves after restart and return to Home. |
| Smart Home | Control individual lights and thermostat targets in Home. Review a temperature request through Gyro. Run an evening scene through Home Assistant and retry just the lights that failed. |
| Library | Search and read an offline collection. Kiwix is a candidate. Ebook formats and providers remain open. |
| Garden Network | Share selected files or services between two authenticated Gardens over LAN and internet, then revoke access. Allow encrypted relay through a consenting peer without requiring a central broker. |
| Events & Automation | Schedule reminders, tasks and events with a trigger, optional condition and permitted action. Inspect history, handle missed events and prevent duplicate actions. |

Desktop and the served web client share the [Calendar](../../../apps/home-desktop/README.md#calendar) and [Smart Home](../../../apps/home-desktop/README.md#smart-home) owner services. Full web, iOS and Android parity is in MVP scope. Preserve the household outcome on each platform using its own controls. Track missing client checks in [Parity](../../../parity/features/household.json).

These stories guide scope. Confirm specific media formats, devices, models, providers and performance targets before promising support.

## First implementation

1. Use synthetic data to build [Home](design/screens/home.jpg) and [AI Off](design/screens/off.jpg) in Qt Quick. Keep navigation and geometry stable. Confirm keyboard focus, remote selection, touch and readable labels.
2. Animate into [Listening](design/screens/listen.jpg), interrupt it and return to the original selection. Follow [the choreography](design/motion.md) for panels, Gyro, reduced motion and [Delighted](design/screens/joy.jpg). Test mic mute and refusal of AI requests with AI Off.
3. Measure visible frames on Wayland on an integrated GPU and NVIDIA hardware. Record resolution, refresh, driver, graphics backend, idle and active CPU/GPU load, memory, power, missed frames and median and p95 frame times. Repeat during playback and local inference. Separate measurements from targets.
4. In parallel, continue the [OS-13 VM proof](../os/README.md#development-image). Integrate the shell and supervised services at OS-2. Verify that a shell restart preserves service state.
