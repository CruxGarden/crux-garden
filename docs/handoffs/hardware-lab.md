# Hardware Lab — static import and Crux publication

Updated: December 4, 2026
Status: complete
Owner: MacBook / Codex
Receiver: unassigned
Branch: codex/hardware-lab
Base: 0599c9c
Authorization: Import the user-supplied static lab into the monorepo and publish a new Crux using the existing account, like Launchpad. No physical experiments or host configuration requested.

## State

Published version 3 at https://crux.garden/willstepp/hardware-lab. All 24 main session steps now have original embedded SVG references, with four construction diagrams and six shared protocol diagrams (34 unique / 64 placed instances). See the [accuracy audit](../projects/hardware-lab/diagram-review.md) for the requested step-by-step review, technical references and corrections. The generator is `apps/hardware-lab/build-visuals.cjs`; rerunning it is byte-stable.

The supplied teaching content and browser-local notebooks remain. No cloud Store synchronization was added. Original checkout and main are untouched; work stays on `codex/hardware-lab`.

## Verification

- `npm run verify` on macOS / Node 22.19.0 passed: typecheck, boundaries, builds and 205 engine tests.
- `npm run test:hardware-lab -- --project=chromium --project=webkit`: 16/16 passed locally and on the published origin. Includes notebook math, trial isolation, CSV, navigation, print selection and checkboxes surviving refresh. New checks cover text/diagram overlap and clipping for all six sessions at 390px and 1440px.
- All 34 diagram designs inspected and checked against the instructions and configuration labels. Corrected fixed block placement, Session 5 A/B naming, surface-probe contact, fan mounting opening, closed unused outlet and the guide path. No measured airflow or thermal ranking is invented.
- `node apps/hardware-lab/print-preview.cjs`: complete Letter/A4 guides are 53/52 pages; Session 2 is 8 pages in each format. All complete-guide page sheets inspected, diagrams kept with captions, and all PDF page text remained at least 34.2pt from paper edges. Published PDFs reproduced page counts and passed margin checks.
- Exact published HTML verified. Canonical Garden iframe opened and illustrated Session 5 rendered; live screenshot reviewed. Isolated synthetic notebooks only, no personal data or secrets retained.
- Firefox launch previously stalled before page load and remains unverified. No physical thermal, sensor, material, safety or Linux/native qualification is claimed.

## Next steps

Use the published lab or `npm run hardware-lab` locally. For updates follow the project notes and reuse the recorded Crux ID. Main remains unchanged; merge the task branch when desired. The diagrams are schematic references, not dimensioned cutting templates or validated airflow simulations.
