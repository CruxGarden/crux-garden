# Hardware Lab — static import and Crux publication

Updated: December 4, 2026
Status: in-progress
Owner: MacBook / Codex
Receiver: unassigned
Branch: codex/hardware-lab
Base: 0599c9c
Authorization: Import the user-supplied static lab into the monorepo and publish a new Crux using the existing account, like Launchpad. No physical experiments or host configuration requested.

## State

New project at `apps/hardware-lab`, with source provenance, local preview, browser tests and a separate publisher/deployment record. See [project documentation](../projects/hardware-lab/README.md). Original source styling/content/local notebook preserved except two nonexistent repository links redirected to maintained project documentation. The user was asked whether to add cross-device saving; pending any different choice, this first publication preserves the requested static page's local saving.

Work is isolated on its own worktree/branch. Original checkout's uncommitted Home docs/design files remain untouched. No main merge is requested.

## Verification

- Full monorepo `npm run verify` under Node 22.19.0: passed, including typecheck, boundaries, builds and 205 engine tests on macOS.
- Focused lab suite: 12/12 checks passed across Chromium and WebKit; calculations, independent trial slots, invalid-trial rejection, refresh persistence, CSV, print selection, navigation and 390/1440px layout. Desktop/mobile screenshots inspected. The original test incorrectly used `check()` on a deliberately rejected checkbox; corrected to `click()` and reran. Firefox stalled at browser startup and was stopped; Firefox remains unverified.
- Publisher dry-run passed. Live delivery checks await publisher email code.
- No physical thermal, sensor, material, safety or Linux/native validation claimed.

## Next steps

Finish browser checks and publisher authentication, create/publish the new Crux, verify exact live HTML and synthetic notebook behavior, then commit and push this task branch. Update this handoff and deployment metadata with observed results. No credentials or learner data belong in these records.
