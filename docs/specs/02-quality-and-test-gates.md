# Quality & Test Gates (Always-Load Quickref)

> **Owns:** the gate ladder, the (generated) lane matrix, path→gate triggers, CI posture. **Not here:** per-test purpose and policies → `06`; durations → `./boga timings`. **Load when:** always (always-load).

For runtime-ownership failures, load `12-worktree-config-and-isolation.md`.

## Run the gates (`./boga`, from anywhere in the repo)

```bash
./boga test static       # seconds: lint, types, UI guardrails, complexity, imports, docs
./boga test fast         # static first (stops on its failure), then Jest + meta + consent/MCP unit + backend smoke
./boga test backend      # local Supabase auth/agent/sync contracts + real MCP smoke
./boga test frontend     # iOS sim: every Maestro lane
./boga test frontend-ui  # iOS sim: only the lanes needing no backend
./boga test <lane>       # one lane by name (e.g. sync-push-contract)
./boga test for [--diff <range>] [paths…]   # a diff's default lanes + the rule behind each
./boga test --list       # every lane: name, gate, infra, CI?, command
./boga sweep [--ref <ref>]   # every lane on a ref, in its own worktree
./boga doctor            # can THIS machine run every lane?
./boga timings [lane]    # measured durations — never quote an unmeasured one
```

`scripts/lanes.tsv` is the lane registry; its names are the canonical lane names
everywhere (this doc, the timing records, `boga`). Legacy
`./scripts/quality-{fast,slow}.sh` forward here. Each lane `cd`s into the right
workspace and installs deps itself, so never invoke the raw `npm run …` scripts. Worktree
lifecycle and the slot lease every lane requires:
`01-worktree-and-environment.md`.

### Optional Mac gate records

For a coordinated capture, run `sh <build-skill-dir>/capture.sh ./boga test fast`
(or another lane). The helper sets a fresh `ENGINE_GATE_CAPTURE` ID, then calls
`engine gate record --capture <id>` once after exit, including failures.
Keep the worktree free until that finishes. Use `engine gate check` to
inspect the latest reports. CI, Android, ordinary shells and
`BOGA_LANE_TIMING=0` skip capture. Local timings remain authoritative.

The first executed lane locks capture per worktree and invalidates the
previous summary. Jest adds JUnit, coverage reuses LCOV with repository-relative
sources and iOS copies native flow JUnit into `.boga-reports`.
Other lanes report seconds only. The dispatcher atomically publishes
`.test-ai-results/summary.md` at exit. Missing detail or a busy lock warns
without changing the verdict. After a hard kill, remove `.boga-capture.lock`
only after confirming the writer has stopped. Tests and docs need no Engine.

## Why a lane sits where it does

**A lane's *infrastructure dependency* decides everything — how fast it is, which
gate it sits in, and whether CI can run it.** "Fast/slow" and "frontend/backend"
are labels that track that one axis; when they seem to disagree, infra wins.

- **No infra (pure Node/jest)** → CI-safe. The only lanes CI runs today.
- **Local Supabase + Docker** → CI-*able*, kept local **by choice** (Docker boot
  cost). A regression here lands on `main` green until a human runs the backend gate.
- **iOS simulator / Android emulator + Metro** → can **never** run on CI's Linux
  runners. Local-only by necessity; each runs on its host platform (iOS on macOS, Android on Linux).

"Fast" does not imply "in CI": the backend fast smoke needs Docker.

In `fast` and `all`, the static lanes run first and the first failure stops
the gate: a docs or complexity failure costs seconds, not a Jest run and a
Supabase boot.
`AGENTS.md` sets the order across gates and review.

### Lane matrix (what runs where)

**Generated** from `scripts/lanes.tsv` and the measured timing records: edit
those, run `./boga docs gen`; `docs-check` fails if this table drifts.

<!-- boga:gen:lane-matrix — generated from scripts/lanes.tsv + timings records; edit those, then run ./boga docs gen -->
| Lane | Run via | In which gate | CI? | Measured median† |
| --- | --- | --- | :--: | --- |
| *Infra: none — CI runs these* | | | | |
| lint | `./boga test lint` | `boga test static` (first in `fast`) | ✅ | ~1.1s |
| typecheck | `./boga test typecheck` | `boga test static` (first in `fast`) | ✅ | ~10s |
| ui-guardrails | `./boga test ui-guardrails` | `boga test static` (first in `fast`) | ✅ | ~0.6s |
| complexity | `./boga test complexity` | `boga test static` (first in `fast`) | ❌ | ~14s |
| dependencies | `./boga test dependencies` | `boga test static` (first in `fast`) | ❌ | ~1.1s |
| docs-check | `./boga test docs-check` | `boga test static` (first in `fast`) | ✅ | ~1.6s |
| jest-full | `./boga test jest-full` | `boga test fast` (frontend stage) | ✅ | ~33s |
| meta-tests | `./boga test meta-tests` | `boga test fast` (repo stage) | ✅ | ~1.9m |
| agent-auth-web | `./boga test agent-auth-web` | `boga test fast` (repo stage) | ✅ | ~2.7s |
| mcp-unit | `./boga test mcp-unit` | `boga test fast` (repo stage) | ✅ | ~5.4s |
| handles | `./boga test handles` | — (run by name) | ❌ | ~2.0m |
| jest-sync | `./boga test jest-sync` | — (run by name) | ❌ | ~3.6s |
| sprites | `./boga test sprites` | — (run by name) | ❌ | ~24s |
| jest-coverage | `./boga test jest-coverage` | — (run by name) | ❌ | ~1.0m |
| *Infra: local Supabase + Docker — CI-able, local-only today* | | | | |
| backend-fast | `./boga test backend-fast` | `boga test fast` (backend stage) | ❌ | ~32s |
| auth-authz | `./boga test auth-authz` | `boga test backend` | ❌ | ~23s |
| groups-leaderboards | `./boga test groups-leaderboards` | `boga test backend` | ❌ | ~1.3m |
| groups-contract | `./boga test groups-contract` | `boga test backend` | ❌ | ~52s |
| groups-competitions | `./boga test groups-competitions` | `boga test backend` | ❌ | ~1.2m |
| groups-api-live | `./boga test groups-api-live` | `boga test backend` | ❌ | ~20s |
| groups-board-properties | `./boga test groups-board-properties` | `boga test backend` | ❌ | ~28s |
| groups-cutover | `./boga test groups-cutover` | `boga test backend` | ❌ | ~21s |
| agent-api | `./boga test agent-api` | `boga test backend` | ❌ | ~6.0m |
| sync-v2-schema | `./boga test sync-v2-schema` | `boga test backend` | ❌ | ~7.2s |
| sync-push-contract | `./boga test sync-push-contract` | `boga test backend` | ❌ | ~11s |
| sync-pull-contract | `./boga test sync-pull-contract` | `boga test backend` | ❌ | ~4.2s |
| dev-wipe-my-data | `./boga test dev-wipe-my-data` | `boga test backend` | ❌ | ~2.5s |
| sync-drift | `./boga test sync-drift` | `boga test backend` | ❌ | ~29s |
| sync-v2-e2e | `./boga test sync-v2-e2e` | `boga test backend` | ❌ | ~32s |
| sync-infra | `./boga test sync-infra` | `boga test backend` | ❌ | ~28s |
| mcp-smoke | `./boga test mcp-smoke` | `boga test backend` | ❌ | ~15s |
| groups-perf | `./boga test groups-perf` | — (run by name) | ❌ | ~2.3m |
| groups-perf-load | `./boga test groups-perf-load` | — (run by name) | ❌ | ~7.0m |
| *Infra: iOS simulator + Metro — never CI-able (+ local Supabase where noted)* | | | | |
| ios-smoke | `./boga test ios-smoke` | `boga test frontend` + `frontend-ui` | ❌ | ~1.2m |
| ios-data-smoke | `./boga test ios-data-smoke` | `boga test frontend` + `frontend-ui` | ❌ | ~10.7m |
| ios-exercise-page | `./boga test ios-exercise-page` | `boga test frontend` + `frontend-ui` | ❌ | ~3.2m |
| ios-rm-curve | `./boga test ios-rm-curve` | `boga test frontend` + `frontend-ui` | ❌ | ~1.5m |
| ios-session-view | `./boga test ios-session-view` | `boga test frontend` + `frontend-ui` | ❌ | ~2.7m |
| ios-gates | `./boga test ios-gates` | — (run by name) | ❌ | ~2.2m |
| ios-combined-progress | `./boga test ios-combined-progress` | — (run by name) | ❌ | ~5.1m |
| ios-auth-profile *(+ local Supabase)* | `./boga test ios-auth-profile` | `boga test frontend` | ❌ | ~2.4m |
| ios-sync-e2e *(+ local Supabase)* | `./boga test ios-sync-e2e` | `boga test frontend` | ❌ | ~3.7m |
| ios-groups-e2e *(+ local Supabase)* | `./boga test ios-groups-e2e` | `boga test frontend` | ❌ | ~5.4m |
| *Infra: Android emulator + Metro — never CI-able* | | | | |
| android-smoke | `./boga test android-smoke` | `boga test frontend-android` | ❌ | N/A |
| android-data-smoke | `./boga test android-data-smoke` | `boga test frontend-android` | ❌ | N/A |

† Median of each lane's 5 newest green runs (all machines, by `recorded_at`) in the generating machine's timing store (`~/.config/boga/timings/records/`); `./boga docs gen` keeps a committed figure until that median moves more than 20% from it. `N/A` = no measured data yet, **not** "instant" — run the lane to record it. Per-machine numbers over a time window: `./boga timings`.
<!-- /boga:gen:lane-matrix -->

Two traps:

- **`extra` lanes run by name, outside gates and CI.**
  `handles` is an optional `--detectOpenHandles` diagnostic. `sprites` runs
  the `sprite*` suites `jest-full` skips, for sprite changes.
- **`sync-infra` and `ios-sync-e2e` both cross the FE/BE line, and they are NOT
  interchangeable.** `sync-infra` (a jest body at the end of `boga test backend`)
  drives the real cycle against real Supabase with emulated storage and no UI;
  UI gating, NetInfo, session handoff and trigger-wiring bugs surface only in
  `ios-sync-e2e`.

## Choosing lanes

Lane choice is **judgement**: paths give defaults, not requirements. A restyle
and a logic rewrite can match the same paths; select by risk.

1. **Jest is always required**, and is the one gate that is never negotiable:
   every code change adds or updates the Jest coverage for the behaviour it
   changes and runs `./boga test fast` to green.
2. **Start from the default.** `./boga test for` prints the default lanes for
   your diff and the rule that selected each, out of the path-trigger registry
   `scripts/triggers.tsv` (`AGENTS.md` carries the short human summary).
3. **Settle the set.** Before running any lane beyond `./boga test fast`,
   settle a lane set as your build protocol says: the default, lowered or
   raised by judgement, one line of reason per change. Lowering categories:
   - `cosmetic` — colours, fonts, spacing, icons, styling that do not change what
     renders, when it renders, or where an interactive element sits. Not
     cosmetic: conditional rendering, `testID`s, layout that can push a control
     off-screen or under the keyboard, list/scroll structure. Its evidence is a
     screenshot against the design target (`ui/ai-design-policy.md`), not a
     Maestro run.
   - `copy-only` — user-visible text, no logic change.
   - `test-only` — only Jest tests or test helpers changed.
   - `docs-only` — only documentation changed.
   - `covered-by-jest` — the changed behaviour has no device-only aspect (spec
     `06`, "Maestro scope policy") and the Jest tests in the diff prove it.

   Raise the default when the change carries risk its paths do not show (a
   shared hook, a boot-time effect, a native call). The dev-client rebuild
   below is not a lane choice and is never lowered.
4. **Run the smallest Maestro set** for your platform (iOS on macOS, Android on
   Linux; required only on their relevant platform) — lanes whose flows exercise
   the change. Some areas have no Maestro lane at all (bodyweight: Jest over
   real data plus `ios-sync-e2e` covers it); adding a flow needs a written
   justification first (spec `06`, "Maestro scope policy").
5. **Run the chosen lanes to green before opening the PR.** Record each result,
   evidence (command output or Maestro artifact path), and protocol-required
   agreement in the PR.

Focused development checks can guide unfinished work. Begin the final agreed
gate pass only when runtime assets and configuration are complete. Repeat
affected checks when code, base or native inputs change, or failures invalidate
their results; reuse still-valid results.

**One client per slot database.** The runtime guard already refuses repo
commands while a lane holds the slot (spec `12`, "Runtime ownership"); it
cannot see psql, Studio or ad-hoc scripts. Their queries lock or change data
under the lane and fail it. Wait for the lane or stop it; after stopping one mid-run, `./boga db reset` first.

**Why the UI default is `frontend-ui`, not `frontend`:** the three
Supabase-backed e2e lanes (`ios-auth-profile`, `ios-sync-e2e`, `ios-groups-e2e`)
prove server round-trips a restyle rarely touches and are the slowest lanes, so
they run only for their own screens and for the sync / auth / groups / migration
triggers. The one thing a UI change *can* break in them — renaming an element id
a flow taps — is caught by `maestro-testids` inside `meta-tests` (so in the fast
gate and CI): every Maestro `id:` selector must still exist in app source, except
generic `${prefix}-${value}` joins, which are only loosely checked.

### Native dev-client rebuild (never lowered)

A new or changed **native** dependency — an iOS pod, a native Expo module, or an
iOS- or Android-affecting native field / config plugin in `app.config.ts` — needs
a forced rebuild **before** the Maestro lanes: `./boga ios build-client --force` (iOS),
`./scripts/maestro-android-dev-client-build.sh --force` (Android). Pure-JS and
config-only changes never need it (Metro bundles them at runtime). Cache rules:
spec `11`.

Complete native inputs before that rebuild, then run the relevant native gates.

### Full sweep

For production releases, load `docs/runbook-hosted-operations.md` for the required
hosted migration and verification gate alongside the sweep.

`./boga sweep [--ref <ref>]` (`scripts/full-sweep.sh`) runs every gate lane for
the host platform, plus `sprites`, on `origin/main` or a pushed
branch in its own long-lived worktree and slot, writing a summary under
`~/.config/boga/sweep/latest/`. It is never scheduled.

- **Required** on the `main` commit you ship as a release build
  (TestFlight / App Store), before building
  (`apps/mobile/README-LOCAL-DEV-BUILD.md`, `RUNBOOK.md`).
- **Otherwise a suggestion.** `./boga test for` prints a
  *SUGGEST TO THE OPERATOR* sweep line when a diff touches shared UI chrome or
  many screens; pass it on, the operator decides.
- A RED sweep means the ref has a regression the PR gates did not select —
  bisect with `./boga test <lane>`. A lid-closed Mac pauses Docker.

## Quality targets

Three lanes hold the mobile app to its quality targets. `complexity` and
`dependencies` run in `boga test static`, the first stage of `boga test fast`.
`jest-coverage` is an `extra` lane: run it before review and list it green in
the PR's Tests table. None is in CI. `AGENTS.md` states the thresholds; this is
where they live.

| Lane | Target | Enforced in |
| --- | --- | --- |
| `jest-coverage` | Whole-suite branch + line floor over `app/**`, `components/**`, `src/**` (tests excluded); branches is the tight one | `coverageThreshold` in `apps/mobile/jest.config.js` |
| `complexity` | Per function, same source: cognitive complexity (`sonarjs` — not ESLint's cyclomatic `complexity`, which counts every `?.`/`&&` as a path and flags flat guards; do not swap it back), length (blanks/comments excluded), nesting depth, parameter count | `apps/mobile/eslint.complexity.config.js` |
| `dependencies` | Import direction, same source (dependency-cruiser, type-only included): no cycles, only the layers spec `09` ("Import direction") allows | `apps/mobile/dependency-cruiser.config.cjs` |

- **Grandfathered offenders, shrink-only.** Pre-existing offenders are baselined
  in `apps/mobile/eslint-complexity-suppressions.json` (per file and rule) and
  `apps/mobile/dependency-cruiser-known-violations.json`. A new offender fails the
  lane — and so does a *stale* entry after you fix one, until you prune it:
  `npm run lint:complexity -- --prune-suppressions` / `npm run lint:deps:prune`
  (from `apps/mobile/`), then commit the smaller file.
- **The fix is the code, never the target.** Add tests, split the function, or
  move the code to the layer a rule allows. Lowering a threshold, relaxing a
  rule, or adding a baseline entry needs the operator's agreement, stated in the
  PR's Deviations section.
- **Coverage is global, so run the whole suite.** A scoped
  `npm run test:coverage -- <path>` counts every other file as 0% and always
  fails the floor; scope it only to read the per-file report
  (`coverage/lcov-report/index.html`).

## What CI runs

Code CI (`.github/workflows/ci.yml`) runs the `CI? ✅` lanes above, installing each
workspace from its lockfile. Compatible runs reuse Jest's transform cache.
Docs-only PRs run `docs-check` alone (`06`, "CI posture"). **Other lanes run
locally** — backend/sync and `sprites` by choice, Maestro by host requirements — so CI cannot
catch their regressions. Run your area's gates before the PR.

Updates: [workflow](../../.github/workflows/daily-development-log.yml).

## Maintenance

Changing a gate or lane means updating the registries in the same change:
`scripts/lanes.tsv` (lanes, gate membership, CI flag — then `./boga docs gen`)
and `scripts/triggers.tsv` (path defaults; moving a flow between lanes means
moving its row, which `scripts/tests/test-for.test.sh` enforces). If a fact here
disagrees with the registries or the scripts, **they win — fix the doc.** This
doc owns the lane matrix and CI membership; `06-testing-strategy.md` owns each
test's purpose; `./boga timings` owns durations.

## Deeper docs (load when relevant)

- Adding/changing a lane, or writing an unfamiliar kind of test:
  `06-testing-strategy.md` (per-entry-point catalog, coverage policies).
- Writing or debugging a Maestro flow: `11-maestro-runtime-and-testing-conventions.md`.
- A slot-lease or isolation failure: `12-worktree-config-and-isolation.md`.
- Measured durations, or Jest timeouts under load: `docs/testing/local-test-timings.md`.
