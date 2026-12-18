# Running Parity against Home

[Parity](https://github.com/CruxGarden/parity) is a standalone CLI. This repo
uses it as a development dependency. A single `npm ci` installs a pinned commit
from the public project and verifies the lockfile integrity hash. No additional
checkout, AI account or npm publication is required. Keep the CLI implementation
upstream and the Home requirements, adapters and SDK setup here.

From the repository root, use Node from .nvmrc and Python 3.12.

```sh
npm ci
npm run verify
npm run parity -- plan
npm run parity -- tasks --feature weather --role qt
npm run --silent parity -- dispatch --feature weather
```

Root verification includes CLI integration tests, adapter checks, and a React server render.
It does not require Qt. Use `npm run verify:home` to run the actual desktop
checks on a Mac with the tools below. Use `npm run parity -- check` for the
whole project. Every registered test runs against a fresh build. A planned
case has no result. A missing required case or a failed test blocks the check.

## Taking a task

1. Agree on the feature spec in [parity/features](../../parity/features) and
   observe the missing or failing case. Record the contract in a clean commit.
2. Run `npm run --silent parity -- dispatch --feature weather --role qt`.
   The JSON lists the base commit, dependencies, allowed paths, checks and
   acceptance criteria. Give it to an agent or open the same role with
   `tasks`. Dispatch does not launch workers.
3. Run the verification command in the task using the local CLI. For example,
   `npm run parity -- check --feature weather --target desktop --strict`.
   Use `npm run parity -- review --feature weather --role qt --base FULL_SHA`
   to compare changed paths with the contract commit. Check the diff too.
4. After integrating the clients, rerun the whole check. Keep the JSON from
   that revision. Do not infer full parity from one target or a passed gate.

## Test environments

- **Qt desktop** uses the actual [Home](../../apps/home-desktop/README.md)
  sources. On macOS, install Qt 6.9.3 including Quick, Test, Multimedia and
  Shader Tools, CMake, Ninja, NumPy and Git. Set QT_HOST to the macOS Qt
  prefix. Building the kit fetches a pinned Plasma revision. Only the temporary
  kit substitutes the [test harness](probes/home.h) for the demo check.
  QTest sends mouse clicks to the offscreen Settings controls. The probe reads
  the selected label, lighting inputs and panel tint or weather inputs. This
  measures UI behavior, not GPU output or frame timing.
- **React web** uses esbuild and server-rendered options in Node. This checks
  an initial component independently of the public website.
- **Swift iOS** typechecks against the iPhoneOS SDK with Xcode. The model runs
  on macOS. **Kotlin Android** runs the model on the JVM. Install a JDK and
  kotlinc or set KOTLINC to Android Studio's compiler shell script.
- Mobile clients still need screens and device tests. [Messaging](../../parity/features/messages.json)
  is planned. Use synthetic accounts for its delivery and privacy tests.

## Garden navigation on phones

The [Swift](../../apps/home-ios/GardenNavigation.swift) and
[Kotlin](../../apps/home-android/GardenNavigation.kt) models use a local
snapshot. The [adapter](garden.py) converts the Qt [sample](../../apps/home-desktop/garden-view/sample.json)
to opaque IDs. Both probes reverse the input order and check that cycles and
duplicate identities are rejected. The CLI compares their observations to
the same six [logic criteria](../../parity/features/garden-view.json) as Qt.

```sh
npm run parity -- check --feature garden-view --level logic --target ios --strict
npm run parity -- check --feature garden-view --level logic --target android --strict
```

The test opens Across the Stillwater, dismisses its preview, follows the score,
returns to the film, tries a cyclic move, moves and undoes the film, then finds
Estuary with its ancestors. Moves and Undo touch only the synthetic snapshot.
The actions run on macOS and the JVM during normal checks. A separate local
trial ran the [Swift probe](probes/garden/main.swift) with the iOS Simulator
SDK and the [Kotlin probe](probes/garden/Garden.kt) as DEX on an Android
emulator. These observations cover model state. Keep both UI criteria planned
until there is real interaction with each client.

## CI and reports

[Home feature parity](../../.github/workflows/parity.yml) checks relevant pull
requests and main. It uploads the result and shows planned gaps. It has read
access and performs no release steps. Reproduce the report locally with

```sh
npm run --silent parity -- check --json > /tmp/home-parity.json
python3 tools/parity/summary.py /tmp/home-parity.json
```

Run `npm run parity -- check --strict` to require every planned case as well.
It should fail until every target has evidence.

## Crux Garden Build

The local Crux Garden Build alpha adds a `crux-build` executable to the
standalone Parity project. The published Git pin still provides the original
`parity` executable. Normal CI and `npm run build:garden` use that pin directly.
The [Garden View instructions](../../apps/home-desktop/README.md#garden-view-preview)
explain how to retain and launch the Qt build.

For cross-project runs use the standalone Build checkout at a2fd955 and set
BUILD_CLI to its absolute bin/crux-build.js path. Run from this repo with Node
22.19, npm ci, Qt and a sibling API checkout at ../api with its dependencies
installed. The local navigation work uses API revision 849c39a.

```sh
node "$BUILD_CLI" plan garden-owner
node "$BUILD_CLI" dispatch garden-owner
node "$BUILD_CLI" run garden-owner --json
```

The manifest connects workspace verification, the desktop tests, the Qt
sample build, the sibling API runtime and a disposable placement check.
The optional `remote-task` target adds the [isolated remote access tests](../../experiments/remote-task/README.md#stored-draft-integration)
with Rust and Node. It reuses `local-runtime` and `files` without requiring Qt.
The separate clients job also requires the other Home SDKs. Check the
reported revisions and dirty flags before distributing assignments.
Dispatch only exports job information. Path scopes are advisory.
Run only trusted manifests, and keep reports private.

The eventual in-app Build view should let a user inspect prerequisites,
choose a target, run a reviewed job, see failures and replay a failing test
or give it to an agent. Opening or previewing a Crux must never start a job.
The interactive Build view and worker scheduling are still proposals.
