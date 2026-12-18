# Parity

One product, several independently built clients. Parity turns each feature into
a list of checks per client. People and coding agents can divide the work, run
the same checks, and see exactly which behaviors still need evidence.

For example, a message composer can pass on both phones while sending a message
from one to the other remains untested. Parity tracks those separately.

## Try the local alpha

Use Node 22 or newer. From the monorepo root run `npm ci`, `npm test -w @cruxgarden/parity`
and `npm pack -w @cruxgarden/parity`. In a new directory, install the resulting
tarball and try the bundled example.

```sh
npm install --no-save /absolute/path/to/cruxgarden-parity-0.1.0-alpha.1.tgz
npx --no-install parity init
npx --no-install parity plan
npx --no-install parity tasks --feature drafts --role phone
npx --no-install parity check --strict
```

Change the phone implementation in `phone/probe.mjs` to remove line breaks.
Repeat the last command. Only the phone's multiline check should fail.
No AI service, login, mobile SDK, or Git repository is needed for the example.

## Bring a project

Run from the project root. See [the example configuration](example/parity.json)
and [feature](example/parity/features/drafts.json). After a local install, prefix
the commands below with `npx --no-install` or put `node_modules/.bin` on PATH.

- Define clients and their owners in `parity.json`. Use one owner for shared
  sources. End directory scopes with a slash. Keep write scopes disjoint.
- Describe a feature in `parity/features/<name>.json`. Give each criterion an
  ID like `AC-drafts-1`, a test key, a human expectation and, when available,
  an independent non-null JSON value in `expected`.
- Set `require` to `"all"`, a list of required targets, or `[]` for planned work.
  Levels are `logic`, `ui`, `device` and `pair`. Pair checks cover each ordered
  pair of distinct clients. Quote directions in the shell, e.g. `'phone->desktop'`.
- Register a command per feature, level and target. Each command runs once per
  check invocation with the project root as its working directory. It receives
  JSON on stdin with `feature`, `level`, `target` and `tests`. Write a single JSON
  object of test keys to observed values to stdout, with logs on stderr.
  Exit zero for valid observations. Only run checks in trusted projects.
- `parity check --target phone --level logic --json` runs a subset.
  A missing required test, bad result, runner failure or zero passes fails
  the check. Planned gaps are visible and fail under `--strict`. A filtered
  result covers only the selected checks. Exit codes are 0 for success,
  1 for a failed check or scope violation and 2 for configuration or usage errors.

## Coordinate people and agents

`parity tasks --feature drafts` shows the work in dependency order.
`parity dispatch --feature drafts` prints the same assignments as JSON.
Dispatch hands off data to your chosen orchestrator. It never launches agents.
Each task includes allowed paths, a verification command, dependencies and a
Git base when available. Start from a clean commit, agree on expectations first,
then regenerate tasks at the agreed revision before parallel client work.

Run `parity review --feature drafts --role phone --base FULL_COMMIT_SHA` from
the Git root to compare changed paths with the original scope. This checks
tracked and non-ignored untracked paths. It does not sandbox workers or assess
the quality of changes. Review the diff and rerun the full checks after integration.

The test adapters decide what evidence they actually exercise. A logic probe
cannot prove a screen works or a device is supported. Review adapter code and
expectations alongside the results.
