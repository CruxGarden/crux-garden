# Crux Garden Hardware Lab

A standalone, offline-capable guide for case-design experiments. Imported from the supplied HTML on December 4, 2026. Six sessions cover assembly, passive/active cooling, airflow layouts, ventilation panels, obstructions and compact enclosures. Readings are entered manually; this is not a sensor logger or thermal simulator.

## Run and test

From the monorepo root, use Node from `.nvmrc` and install dependencies with `npm run setup`.

```sh
npm run hardware-lab
npm run test:hardware-lab -- --project=chromium --project=webkit
npm run verify
node apps/hardware-lab/print-preview.cjs
```

Preview opens at `http://127.0.0.1:4191`. The page also opens directly from [index.html](../../../apps/hardware-lab/index.html). The supplied teaching content and browser-local notebook are retained, with print improvements and original diagrams beside every main step. [Source provenance](../../../apps/hardware-lab/source.json) records the supplied file hash, repaired links, print adjustments and diagram additions.

Notes, checklists and trials save in browser localStorage under `crux-hardware-lab-v2`. They are specific to that browser and origin. CSV exports contain trial readings, not a full backup of completion/checklists/session notes. Clearing browser data loses local work. Opening the offline file, preview URL and published URL creates separate notebooks. No Crux account login or cloud Store synchronization is added in this first static publication.

Print previews are written to ignored `test-results/hardware-print` as Letter and A4 PDFs, for the complete guide and Session 2. The print layout uses page margins plus inner gutters so embedded/browser printing also keeps content away from the paper edges. Set `HARDWARE_LAB_URL` to render the published page instead of the local file.

## Edit diagrams

Edit `apps/hardware-lab/build-visuals.cjs`, then run `node apps/hardware-lab/build-visuals.cjs` to regenerate the embedded SVGs. The generator is repeatable; no external image files or runtime dependencies are required. Review all affected drawings on screen and in print. [Diagram accuracy review](diagram-review.md) records the checks, technical references, corrections and limits.

## Publish and update

The page is published under the existing `willstepp` account as a separate Crux, **Crux Garden Hardware Lab**, slug `hardware-lab`. The canonical link is https://crux.garden/willstepp/hardware-lab (version 3, published and verified December 4, 2026).

```sh
node apps/hardware-lab/publish.cjs --dry-run
npm run publish:hardware-lab
```

The helper requests an email publisher code and accepts it through hidden terminal input. It verifies the account, creates the Crux once, records its ID before upload, and publishes only `index.html`. It refuses to adopt a same-slug Crux without a recorded ID. Keep [deployment.json](../../../apps/hardware-lab/crux/deployment.json): future updates reuse its Crux ID. Credentials remain in memory; never commit codes/tokens. The helper does not modify Launchpad.

Crux API calls: `/auth/code`, `/auth/login`, `/auth/profile` authenticate the publisher; `/auth/token` refreshes if needed; `/cruxes` creates the project; `/cruxes/:id/publish` uploads the HTML as multipart artifact data. Delivery is compared byte-for-byte after removing Crux's injected SDK; the helper tolerates the router's five-minute cache. `--verify-only` repeats public delivery checks without requesting a code or republishing. `--hold` authenticates but waits for `publish` before creating/uploading.

Publication uses `discoverable:false`; the API serves the published page publicly to anyone with its URL. The page's notebook data stays in each visitor's browser. No server-side Store records or Functions are created. Publishing does not run the physical experiments or validate hardware, electrical safety, component specifications or the reference material.

For browser verification against the direct published URL recorded in deployment.json:

```sh
HARDWARE_LAB_URL=https://CRUX_ID.publish.crux.garden npm run test:hardware-lab
```

Those checks use isolated synthetic browser notebooks, not a user's stored data. See the [task handoff](../../handoffs/hardware-lab.md) for actual verification and release status.
