# Crux Garden roadmap

## TL;DR

**Media ownership · December 12, 2026.** [MVP proposal](#media-ownership) — Aim for one verified way to buy and keep a local copy in each supported media category. Use existing sellers. Where no suitable source exists, keep local import available and defer purchasing.

**Plasma and Gyro · December 12, 2026** — Plasma is the default Mood. [Offering one customizable Mood at launch](#plasma-mood) is the current proposal. Keep movies and animated previews local. The [Gyro mark](docs/projects/gyro/README.md#plasma-and-the-crux-garden-mark) is a candidate to succeed the circled plus. [Logo studies](apps/gyro/native/README.md#crux-garden-logo) · [Native handoff](docs/handoffs/gyro-poc.md).

## Plasma Mood

**Decision · December 12, 2026.** Plasma is the default Mood for Crux Garden. Use the [Gyro mark and motion](docs/projects/gyro/README.md#plasma-and-the-crux-garden-mark) and [Pearl panel study](https://github.com/CruxGarden/plasma-ui/blob/09ecfb73c589634b108802287496139591a5b886/plasma-native/README.md#pearl-rim-study) as visual references. Preserve a recognizable identity from the smallest avatar to a full display.

**MVP proposal.** Ship one customizable Plasma Mood. Let people tune a small set of controls while keeping the experience coherent. Candidates include palette and iridescence, background detail, glass finish, motion and Gyro appearance or pace. The launch scope and exact controls remain open.

**Later.** Let people design, save and share their own Moods through deeper editing in the Mood Builder. Keep the shared Theme Tokens and Mood package model intact. A simpler launch surface should preserve the existing ability to edit, export and import those values. Keep legibility, focus and reduced motion available in every configuration.

## Gyro — interactive persona study

December 11 · Native visual prototype implemented. Shared appearance values, optional sound, local state and speech-level input, display and small avatar views. Review on a target screen and measure power and frame pacing before choosing deployment hardware.

**Earlier web study · November 28.** `apps/gyro` is a registered workspace with `npm run gyro`, typecheck/build in the verification gate, and shared Mood JSON editing/export/import. The web study uses three simple rings; the earlier core, lattice, engravings and particles were explicitly removed. Glow, Metal, Flat and Cartoon styles share seven editable states: blue Idle, green Listening, purple Thinking, gold Speaking, whole-ring color-cycling Delighted, amber Uncertain and red Error/danger. Each state owns color, speed, size, glow strength/spread, electrical flow, pulse, color cycling and RGB split; the rings use deeper/base/lighter shades. Optional local Web Audio includes crossfading state pads with Warm/Airy/Analog/Deep choices, transition cues and button sounds with independent toggles. All styles use head-on framing with centered, mirrored axis motion. Every state uses the same head-on concentric starting pose. State changes ease back to it, then restart animation phase. Rapid changes retarget the current pose. Reset view restores the shared pose and phase. Per-state angles were reverted; the proposed tilted resting pose was rejected. Each ring uses one solid color that fades over time; the spatial rainbow material was rejected. Introductory hero copy and the invented brand icon were removed while preserving state controls. Three development presentation contexts remain available. WebGL 2 is the renderer, with no real model or microphone connection. Demo version 4 is published publicly through Sites from monorepo source `9b7da63`; the isolated static publishing source is `29060191af578c42c30d44995c84af524a7a71ea`. Sidebar labels are State, Soundscape, Playback, Style, Settings, Effects and Mood. Daniel authorized pushing the completed Gyro feature branch to GitHub; no main merge is included. Final production integration and device qualification are open. See [project](docs/projects/gyro/README.md) and [validation handoff](docs/handoffs/gyro-poc.md).

## Media ownership

**MVP proposal · December 12, 2026.** Give people a way to grow a collection that remains usable if a store closes. Aim for one working purchase path per supported entertainment category. Start with a small selection of verified titles and expand as availability permits. A missing source should not hold up the category or the release.

**One shared flow.** In each category, offer “Find more” alongside “Import”. Explain what the buyer receives before sending them to the seller’s own checkout. Let them select the downloaded files for import. Retain the original, show where it is stored and open it from the appropriate library. Keep game installation an explicit action. A purchase receipt, subscription or offline cache inside a provider app is insufficient to mark a title as saved locally.

| Category | Candidate for the first end-to-end test |
| --- | --- |
| Games | [GOG offline installers](https://support.gog.com/hc/en-us/articles/213148105-How-do-I-download-my-purchased-items) for a game tested on the box. Preserve every installer part and verify offline installation and launch. |
| Music | A [Bandcamp album in FLAC](https://get.bandcamp.help/en/articles/15263234-in-which-formats-can-i-download-my-purchases) or a [Qobuz download](https://help.qobuz.com/en/articles/10171-do-you-need-a-subscription-to-be-able-to-download-albums-tracks). |
| Movies | A [RiffTrax video download](https://www.rifftrax.com/before-i-say-goodbye) that includes the film, or a [Vimeo On Demand film](https://help.vimeo.com/hc/en-us/articles/22089479757841-How-to-download-On-Demand-videos) with downloads confirmed before checkout. |
| Shows | A downloadable [Mystery Science Theater 3000 episode](https://www.rifftrax.com/mst3k-laserblast). Check episode identification and resume after restart. |
| Podcasts | Add [purchased Hardcore History MP3s](https://www.dancarlin.com/faq/) alongside ordinary RSS subscriptions and episode downloads. |
| Ebooks, if included | Select a [Kobo title explicitly marked DRM-free](https://help.kobo.com/hc/en-us/articles/360019527954-Download-books-from-your-Kobo-account-to-export-to-another-device-or-app). Import the EPUB or PDF into Library. |
| Audiobooks, if included | [Libro.fm](https://support.libro.fm/support/solutions/articles/48000695426-how-do-i-download-audiobook-files-to-listen-on-my-computer-) provides DRM-free M4B and MP3 files. Check resume and chapter navigation. |

**Offline reference material.** [Kiwix ZIM downloads](https://get.kiwix.org/en/faq/) provide a free acquisition path. Leave personal photos and documents on the ordinary import path.

**Before listing a purchase option**, confirm availability in the launch region, portable format and device compatibility. Test offline use after restart and restore from a second copy without signing back into the seller. Check each video title individually. If portability cannot be confirmed, leave it out of the purchase selection. Defer missing catalogs, provider account sync, integrated checkout and any new distribution service until after MVP. These are candidates for testing, with no provider agreements implied.
