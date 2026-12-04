# Hardware Lab — static import and Crux publication

Updated: December 4, 2026
Status: complete
Owner: MacBook / Codex
Receiver: unassigned
Branch: codex/hardware-lab
Base: 0599c9c
Authorization: Import the user-supplied static lab into the monorepo and publish a new Crux using the existing account, like Launchpad. No physical experiments or host configuration requested.

## State

New project at `apps/hardware-lab`, with source provenance, local preview, browser tests and a separate publisher/deployment record. See [project documentation](../projects/hardware-lab/README.md). Original source styling/content/local notebook preserved except two nonexistent repository links redirected to maintained project documentation. This first publication preserves the requested static page's browser-local saving. No account/Store synchronization was requested or added.

Work is isolated on its own worktree/branch. Original checkout's uncommitted Home docs/design files remain untouched. No main merge is requested.

## Verification

- Full monorepo `npm run verify` under Node 22.19.0: passed, including typecheck, boundaries, builds and 205 engine tests on macOS.
- Focused lab suite: 12/12 checks passed across Chromium and WebKit; calculations, independent trial slots, invalid-trial rejection, refresh persistence, CSV, print selection, navigation and 390/1440px layout. Desktop/mobile screenshots inspected. The original test incorrectly used `check()` on a deliberately rejected checkbox; corrected to `click()` and reran. Firefox stalled at browser startup and was stopped; Firefox remains unverified.
- Published version 1 under willstepp at https://crux.garden/willstepp/hardware-lab. Exact live HTML matched the source, and the Garden page rendered the expected published iframe. All 12 Chromium/WebKit checks also passed against the real published origin using isolated synthetic notebooks.
- Deployment and verification records contain public identifiers/results only; no authentication code or real notebook data was retained.
- No physical thermal, sensor, material, safety or Linux/native validation claimed.

## Next steps

Use the published lab or `npm run hardware-lab` locally. For updates, follow the project publishing notes and reuse the recorded Crux ID. Main remains unchanged; merge this task branch when desired. Firefox startup remains unqualified on this machine. The task branch contains all source and documentation; the original monorepo checkout remains on its existing branch.
