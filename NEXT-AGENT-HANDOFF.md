# Start here — current monorepo state

Updated November 28, 2026. Read [AGENTS.md](AGENTS.md), the [documentation index](docs/README.md), then the relevant project/task handoff. Only this repository is required; no sibling clone or conversation is a setup dependency.

## TL;DR

**Gyro native · December 11, 2026** — [Qt Quick study](apps/gyro/native/README.md) on [GitHub branch `codex/gyro-native`](https://github.com/CruxGarden/crux-garden/tree/codex/gyro-native/apps/gyro/native). Source and media verified at `97dfc3f`. The [32-second loop](apps/gyro/native/evidence/orb.mp4) shows the current direction with three nested rings and a small luminous center. The 3D rings now maintain clearance at every orientation. [State reel with chimes](apps/gyro/native/evidence/states.mp4) uses square framing and fixed ring radii across all seven states. [Crux Garden palette](apps/gyro/native/CruxGarden.json) and iridescent glass match the landing page with a quieter botanical backdrop. [Handoff](docs/handoffs/gyro-poc.md) covers the Metal checks and scripted conversation. Physical hardware, live voice and inference remain open. The November web prototype stays available.

The November Gyro web study was published for team review at [the public demo](https://crux-garden-gyro.thesantiagodog.chatgpt.site), from `codex/gyro-poc` (source `9b7da63`, Sites version 4). Start with `npm run gyro`; seven editable states, four visual styles, three presentation contexts, per-ring shades, solid whole-ring color fades and optional state/UI audio with four pad choices are ready for review. All states share the same head-on concentric starting pose; transitions ease back to it before restarting the animation. Per-state starting angles were reverted at the user’s request. A large main view sits beside a scrolling panel with seven collapsible control sections. State is first, followed by Soundscape (both open); all seven headings are single words, with sound enabled by default and playback starting on the first click, tap or keypress. All states now move every ring at independently editable rates. Mute remains effective through further interactions. No live AI or microphone connection. See [Gyro handoff](docs/handoffs/gyro-poc.md) for validation and code availability. GitHub transfer is authorized on `codex/gyro-poc`; the completion receipt records the verified remote SHA. Existing uncommitted Home presentation changes are preserved and excluded.

## Current state

- **Gyro (November 28):** new project in `apps/gyro`, shared Mood tokens, three simple rings, seven editable states, four visual styles, per-ring shade variation and optional local synthesized audio. The earlier core/lattice/particles were removed at the user’s request. Presentation verdict and production integration remain open.

- Repository: `CruxGarden/crux-garden`, shared development branch `codex/migration-foundation`. Main has not been merged or released. Verify the exact pushed SHA in the transfer receipt before taking ownership.
- The user authorized consolidating and committing all relevant Home/Migrate/Lifecycle code and context. **The previously local-only Migrate comparison implementation is included in this checkpoint**, together with its tests and design. It is no longer missing from a clone of this checkpoint.
- Application baseline before comparison was `e4eaaaffa6f8fcdd4554de182cb78f8dfc988a3f`. The documentation foundation was `b0fa6cd9f0c6c90c5bbdd1cbe247f1866340e8cb`. This checkpoint has passing engine/browser/Electron checks but final comparison Tauri/package/visual qualification remains pending; no new preview package or release is claimed.
- Home's earlier migration-focused preview already became Migrate. Current maintained code is in `apps/migration` and shared packages. The broader Home UI and general Lifecycle host manager are still plans. See the [source audit/map](docs/projects/source-map.md), not folder names alone.
- The [ordered Omarchy setup plan](docs/projects/lifecycle/omarchy-setup.md) covers baseline/recovery → backup → SSH → development → routine maintenance → Bluetooth controller → SDR/HDR/VRR → local AI → chosen Home services. Prior machine reports are preserved as unverified context. No Omarchy command or system change has been executed here.
- No agent currently owns implementation on Omarchy. The continuation reminder remains deleted. Transfer/commit authorization does not restart unattended development or approve every system change in the plan.

- Lifecycle correction: hardware sleep/wake operated through a controller or remote, like a console, is the initial purpose. Service management is supporting scope. Read the corrected [Lifecycle plan](docs/projects/lifecycle/README.md); the detailed earlier conversation remains unrecovered.
- The [complete original Home handoff bundle](docs/references/README.md), including three documents, thirteen mockups and its README, is preserved with a SHA-256 manifest; subsequent user-requested terminology edits are recorded there.

- Current names: **Assistant** for the personal agent and **Crux Garden Migrate** (formerly Migration) for the tool. Internal `migration` paths/packages remain unchanged.

## Handoffs

| Task | State | Next action |
| --- | --- | --- |
| [Gyro persona prototype](docs/handoffs/gyro-poc.md) | Native study local, November web demo published | Check the physical display and small avatars |
| [Local file comparison](docs/handoffs/migrate-local-comparison.md) | Code checkpoint available; qualification incomplete | Verify received commit; agree next scoped review/package work |
| [Omarchy setup](docs/handoffs/omarchy-setup.md) | Ordered plan ready; execution unverified | Start with live baseline and recovery/backup inventory within agreed scope |
| Home first journey | Planning | Review [Home project](docs/projects/home/README.md) |
| Lifecycle hardware sleep/wake | Planning | Review [Lifecycle project](docs/projects/lifecycle/README.md); distinct from workstation setup |

## Validation at this checkpoint

`npm run verify`: 205 checks pass. Browser embedding: 18 journeys pass. Electron desktop: 17 journeys pass after removing inherited `ELECTRON_RUN_AS_NODE=1` from the test command; the initial VS Code-environment attempt failed before application launch. No source change was needed for that environment issue. See [verification history](docs/verification.md) and [comparison handoff](docs/handoffs/migrate-local-comparison.md).

Production Photos remains disabled; live account/export, scale and Linux distribution gaps remain as documented. Preserve originals and unrelated work. Toadstool stays stopped. No main merge, release, driver, boot, partition, account or host administration action is included in this consolidation.
