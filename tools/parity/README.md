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
