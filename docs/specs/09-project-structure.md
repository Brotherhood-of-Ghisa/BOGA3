# Project Structure (Current + Conventions)

> **Owns:** repo layout, path ownership, placement conventions. **Not here:** worktree environments → `01`/`12`. **Load when:** always (always-load).

## Purpose

Define the canonical repository structure, path ownership, and placement conventions so implementation and test assets land in predictable locations.

## Maintenance rule

- Update this document in the same task/session when significant project-structure changes are made (for example new top-level folders, workspace moves, canonical test-location changes, or path-convention changes).
- Minor file additions within an existing well-defined folder usually do not require updates.

## Current repository structure (verified 2026-09-12)

```text
/
  AGENTS.md
  scripts/                       # Repo-level cross-workspace wrappers (quality gates, orchestration)
  apps/
    agent-auth-web/              # Static Supabase OAuth consent application
    mobile/                      # Expo React Native app (current primary codebase)
      app/                       # Expo Router routes/screens only (no tests: every file is a route)
      __tests__/                 # Jest suites (+ sync/, helpers/, colocated READMEs)
      components/                # UI components
        ui/                      # Canonical UI tokens + primitives foundation
      src/                       # Non-route app code (domain/data/helpers)
        auth/                    # Shared mobile auth client/session/provider modules
        session-insights/        # Pure session muscle-load/PR derivation, adapters, and sharing
      drizzle/                   # Mobile local DB schema/migrations artifacts
      .maestro/                  # Maestro flows + sample config
      scripts/                   # Mobile/maestro helper scripts
      artifacts/maestro/         # Maestro output artifacts, runtime state, and logs
  services/
    recovery-admin/              # Independent review, reachability and alert services
    boga-mcp/                    # Public MCP protocol/API adapter
  supabase/                      # Supabase backend root (local runtime + backend assets)
    config.toml.template         # Checked-in Supabase local config template
    config.toml                  # Generated per-worktree local config (gitignored)
    migrations/                  # Postgres migrations
    seed.sql                     # Deterministic local seed fixtures
    functions/                   # Edge Functions (health + dedicated agent API)
    scripts/                     # Backend local runtime/test wrapper scripts
    tests/                       # Backend-local smoke/integration test entrypoints
  docs/
    specs/                       # Source of truth: product, architecture, testing, and technical specs
      ui/                        # Canonical UI discovery/audit/guardrail docs
      tech/                      # Subsystem-level technical deep-dive docs
    procedures/                  # Step-by-step procedures any agent harness follows
    plans/                       # Optional, ephemeral planning docs (any shape; deleted when shipped)
    brainstorms/                 # Working notes and brainstorming docs
```

## Workspace ownership (current)

- `apps/mobile/`
  - owns the mobile app code, mobile-only tests, mobile SQLite schema artifacts, Maestro flows/config, and mobile test helper scripts.
- `apps/agent-auth-web/`
  - owns the static Supabase OAuth consent and sign-in surface. It may contain
    only public Supabase browser configuration; protocol/token issuance stays
    in Supabase Auth.
- `services/recovery-admin/` owns operator review, monitoring and email.
  The private controller and reverse transfer live in `supabase/scripts/failover/`.
- `services/boga-mcp/`
  - owns the public MCP Streamable HTTP adapter, OAuth protected-resource
    metadata, static tool contracts, and dedicated BoGa agent-API client.
  - must never own database/Supabase data clients, SQL, a database URL, or a
    service-role credential.
- `apps/mobile/components/ui/`
  - owns the canonical mobile UI tokens + primitive components for reuse across route screens and specialized shared components.
- `apps/mobile/src/groups/`
  - owns the non-UI group client: wire types, the typed group RPC client (the only mobile code that calls Supabase for groups), `group_cache` access, the pure stream view model, the group NetInfo hook, and the resource/action hooks screens use (`docs/specs/tech/groups-contract.md`).
  - group screens under `app/**` consume it through `@/src/groups`; group code never runs inside the sync cycle and must not modify `src/sync/**` beyond the `group_cache` delete in the account wipe.
  - `set-facts.ts` is the one implementation of the group set rules, shared with the `group-eval` Edge Function, which loads it by relative path: it may import only by relative `.ts` specifier (never `@/`), and only modules that follow the same rule.
  - `link-compatibility.ts` owns the source-to-target load-mode factor;
    `competition-score.ts` / `competition-evaluation.ts` own protocol-4
    scoring and the worker's evaluation, shared with that worker. Their entire
    import graph follows the same relative `.ts` rule, including type-only
    imports. Competition wire guards own its exact safe reader shapes at the
    API boundary; `competition-session-view-model.ts` owns the public
    shared-session projection and never a private reading context.
- `apps/mobile/src/exercise-core/`
  - owns `ExerciseCore` (`{ name, loadInputMode }`), the load-mode list, and `validateExerciseCore`: the one rule set that personal exercises (`src/data/exercise-catalog.ts`) and group exercises (`src/groups/api.ts`) share. It also owns `exercise-core-vectors.json`, which `groups-contract` runs against the server as well.
  - imports nothing, so an Edge Function can load it by relative path.
  - its editor fields (`ExerciseNameField`, `ExerciseWeightSection`) live in `apps/mobile/components/exercise-core/`, rendered by the personal exercise editor and the group exercise form.
- `apps/mobile/src/exercise-calculations/`
  - owns the fixed effort vocabulary and pure explicit personal eligibility policy (`effort-policy.ts`), and the load calculation kernel (`load-metrics.ts`, `analytics.ts`) and the set rules every reader shares (`set-semantics.ts`: which sets count as performed, the canonical weight for the reps). Persistence (`src/data`), the session recorder, session insights and groups import them; this directory never imports `src/data`, hooks or UI.
  - the `agent-api` and `group-eval` Edge Functions load it by relative path, so its whole import graph uses relative `.ts` specifiers (never `@/`).
- `apps/mobile/src/sprites/`
  - owns the sprite rig, clips and state rules (`mood.ts`, [[sprites.settings]]).
- `apps/mobile/scripts/sprites/` owns sprite authoring and export.
- `apps/mobile/src/rm-curve/`
  - owns the descriptive curve model/repository and refresh hook over `src/data/rm-curve.ts`; the calculation kernel owns projection/inversion. No navigation or inferential runtime.
- `apps/mobile/src/preferences/`
  - owns import-free account-local preference types/defaults, scalar key-value storage,
    retryable legacy browsing migration and the active profile's external store.
  - auth selects its scope; browsing hooks adapt its typed access for screens. It
    never imports the domain database, sync cycle or UI, and never nudges sync.
- `apps/mobile/src/backup/`
  - owns emergency backups: whole-database snapshots under Documents (the
    newest 30; rules in `snapshots.ts`) and share-sheet Export. No permission
    or server; they outlive an account wipe or a bad sync.
- `apps/mobile/src/health-import/`
  - owns native Health reads: workouts (`docs/specs/tech/health-activities-contract.md`)
    and weights (`docs/specs/tech/bodyweight-load-contract.md`). Only its adapter uses HealthKit.
- `apps/mobile/src/auth/`
  - owns shared mobile auth integration modules such as the Supabase client bootstrap, auth storage adapter, session service, and React provider/hook surface.
- `apps/mobile/src/session-planner/`
  - owns the planner domain API: the read models (upcoming/unscheduled queues,
    programme progress, next block), the plan/programme repository (the
    mutation boundary for planner screens), pure contract-limit validation with
    field-addressable errors, the deterministic materialization IDs,
    `startSessionPlan` / `addPlanBlockToSession`, and explicit block resolution
    (`docs/specs/tech/session-planning-contract.md` §4.6).
  - imports `src/data`; `src/data` never imports it back. All plan-table and
    performed-graph SQL stays in `src/data`.
- `apps/mobile/src/session-insights/`
  - owns the shared pure calculations for session muscle load and strict
    exercise PRs, the completed-session repository adapter, and the platform-text
    share payload/action used by the completion presentation.
  - remains derived-only: it owns no schema, durable achievement/share state,
    backend API, or sync envelope.
- `apps/mobile/src/progress-summary/`
  - owns Today's progress read (`loadTodayProgress`): the week and month
    windows of [[comparison.window]], and a completed session's exercises.
    Sessions, working sets and Volume come from the stats
    aggregation (`src/data/stats.ts`), PRs (one per record kind) from the
    exercise session facts;
    every figure places a session by its `completed_at`.
  - derived-only, like `session-insights`: no schema, no sync, no history replay.
  - drawn by Today's You page, `apps/mobile/components/today/`.
- `apps/mobile/src/today-plan/`
  - owns Today's Plan read (`loadTodayPlan`): each muscle's working sets over
    Recovery's selected days and this calendar week
    ([[comparison.allowed-periods]]), the week's trained and planned days, and
    the next planned sessions, from the stats aggregation and
    `src/session-planner`. Derived-only.
- `apps/mobile/.maestro/`
  - owns committed Maestro flow definitions (`flows/`), their `runScript` helpers (`scripts/`, e.g. the scripted counterparty of the two-user groups flow), and the checked-in sample config file (`maestro.env.sample`).
  - the per-worktree file `apps/mobile/.maestro/maestro.env.local` is canonical but remains untracked/local-only.
- `scripts/`
  - owns repo-level cross-workspace wrappers (for example standard local quality-gate commands).
  - owns the BOGA worktree lifecycle scripts (`worktree-create.sh`, `worktree-start.sh`, `worktree-ls.sh`, `worktree-release.sh`, `worktree-doctor.sh`, `worktree-lib.sh`, `boga-config-init.sh`, `pr-wait.sh`).
  - owns cross-workspace MCP/consent test wrappers and the real OAuth-to-MCP
    smoke harness.
- `supabase/functions/agent-api/`
  - owns the authenticated BoGa3 agent HTTP API. This is the only
    service-role data boundary in the Virtual Coach flow; every query derives
    and filters by the validated OAuth subject.
- `supabase/functions/group-eval/`
  - owns the group evaluator: it drains `group_eval_queue` for the pg_net kick and pg_cron sweep, normalizes shared sets with `apps/mobile/src/groups/set-facts.ts`, and writes only through the service-role-only `group_eval_*` RPCs (`docs/specs/tech/groups-contract.md`). It has no client-facing API.
- `apps/mobile/src/notifications/` owns portable delivery decisions shared with
  the Edge worker, the mobile native adapter, account/installation lifecycle,
  preferences and validated taps.
- `apps/mobile/modules/boga-notifications/` owns the local Expo bridge and shared
  Swift decoder, Keychain binding, service extension and themed content extension.
  `apps/mobile/plugins/with-boga-notifications.js` generates their targets,
  entitlements and font resources during prebuild.
- `supabase/functions/notification-worker/` owns service-only encrypted push
  handoff, the deterministic local sink and runtime-native adapter tests.
- `supabase/tests/lib/`
  - owns helpers sourced by more than one backend lane body (for example `groups-fixtures.sh`, shared by the `groups-*` lane bodies); files here are never lane bodies themselves.
- `docs/procedures/`
  - owns step-by-step procedures that any agent harness follows when `AGENTS.md` routes to them (for example `worktree-cleanup.md`). A procedure states when to run it, its rules, and exact commands; the contracts it applies stay in `docs/specs/**`.
- `apps/mobile/artifacts/maestro/`
  - owns generated Maestro runtime artifacts, screenshots, and lifecycle logs (`runtime.env`, `provision.log`, `launch.log`, `teardown.log`, `expo-start.log`, `maestro-junit.xml`).
- `docs/specs/`
  - owns project policy, product, architecture/testing strategy, and technical contracts (the durable source of truth).
- `docs/specs/ui/`
  - owns authoritative UI discovery/audit/guardrail documentation.
- `docs/specs/tech/`
  - owns subsystem-level technical deep-dive docs that complement (but do not replace) top-level architecture/testing docs.
- `docs/plans/`
  - owns optional, ephemeral planning docs. See `docs/plans/README.md`.
  - not source of truth. A planning doc is deleted once its work ships; git history keeps it.
- `docs/brainstorms/`
  - owns non-authoritative ideation notes (helpful context, not source of truth).
- `supabase/`
  - owns local Supabase backend config, migrations, seeds, Edge Functions, and backend-local test/runtime wrappers.
  - `supabase/config.toml.template` is tracked; `supabase/config.toml` is generated per worktree and gitignored.

## Agreed structure conventions

- `docs/specs/ui/`
  - canonical location for authoritative UI discovery/audit/guardrail docs (for example repo discovery baseline, pattern audit, screen map, navigation contract, components catalog, UX rules).
  - keep UI docs under `docs/specs/ui/**` rather than `docs/brainstorms/**` once they become source-of-truth references.
- `docs/specs/tech/`
  - canonical location for subsystem-level technical deep dives (for example client sync engine internals, failure handling, and maintenance contracts).
  - keep deep-dive docs concise, source-linked, and update them in the same task when subsystem behavior materially changes.
- `docs/plans/` lifecycle
  - there is no in-repo archive for plans, milestones, or task cards: delete them in the change that ships or abandons their work (git history keeps them). Durable decisions move into the owning `docs/specs/**` doc in the PR that ships them.
- `apps/mobile/artifacts/maestro/`
  - canonical runtime artifact root for Maestro runs.
  - each run writes task/timestamp-scoped subdirectories plus `runtime.env` and lifecycle logs under that root.
- `apps/mobile/components/ui/`
  - canonical location for mobile UI tokens and primitive components used by shared/screen UI code.
  - keep specialized feature components (for example navigation/session-layout components) in domain folders under `apps/mobile/components/**`; compose primitives from `apps/mobile/components/ui/**`.
- `apps/mobile/src/auth/`
  - keep Supabase auth bootstrap/session/provider code here, never route-local under `app/**`.
- `apps/mobile/src/utils/isDevMode.ts`
  - canonical dev-mode guard for the mobile app.
  - returns `true` for Metro dev bundles (`__DEV__`) **and** for the `com.phano.boga3.dev` EAS build (TestFlight dev), so developer-only UI / escape hatches (e.g. the local-data reset on the Settings screen, the Maestro harness route) stay available on internal builds.
  - The standalone `preview-atlas` profile shares the Dev bundle ID. It disables developer tools, exports, invites, external agents and delivery. Its source-pinned pair, named test run and separate local storage are mandatory. For release steps, see [iOS release](../procedures/ios-release.md).
  - The private iOS `preview-metro` profile shares the same ID. Its native picker starts bundled Atlas or a compatible Metro revision from a pinned Mac or Atlas host. The server chooses Dev or Atlas. Resolve that choice before opening storage. Atlas retains the signed trial configuration and proof flow. Dev uses its own Mac-scoped stores. Both retain Preview restrictions. For deployment see [physical iPhone](../runbook-physical-iphone.md).
  - **Never use `__DEV__` directly** outside this file — production-bundled TestFlight builds set it to `false`, and a `no-restricted-syntax` ESLint rule will reject it. Import `isDevMode` from `@/src/utils/isDevMode` instead.
- `apps/mobile/src/utils/local-time.ts`
  - canonical local calendar and clock labels implementing [[copy.calendar-dates]], plus internal canonical form text and its parser.
  - stored timestamps (ISO strings, epoch ms) are UTC; never slice the clock out of an ISO string for display. Tests that assert a label build the instant from local fields (`new Date(y, m, d, h, min)`) so they hold in every `TZ`.
- `apps/mobile/src/utils/gym-scope-route.ts`
  - canonical **three-state gym scope**, the convention every API that
    optionally filters by gym follows: **unset is every gym**, **`null` is the
    sessions with no gym**, an **id is that gym**. Never a sentinel string, and
    never `null` for "no filter" — conflate those two and a screen silently
    answers for the wrong sessions.
  - **one gym filter per reader.** A second gym parameter means the reader is
    being asked two questions; the other is "which session am I looking at",
    so it takes a session id (`ExerciseBestsScope.inSessionId`). Picking a
    split exercise's bucket from it is
    `tech/training-metrics-contract.md` §3.
  - a route param or an HTTP query carries a value or nothing, so it cannot
    express the third state: those boundaries alone encode the no-gym scope as
    one reserved value (`NO_GYM_ROUTE_PARAM`) and decode it straight back. The
    coaching API has no no-gym scope ([[gym.split]]) and rejects `none`.
- `apps/mobile/src/utils/local-calendar.ts`
  - canonical local calendar windows: Monday-start weeks and Today's fixed periods of whole weeks in the device's time zone, half-open `[start, end)` with both edges on local midnight, so a DST change resizes a window instead of shifting it.
  - Jest runs in `Europe/London` (pinned in `apps/mobile/jest.config.js`, locally and in CI), so calendar tests cover both DST changes.
- `e2e/` (reserved)
  - reserved for cross-stack orchestration/tests that span mobile + backend.
  - strategy may be documented before implementation exists.
- `scripts/` (repo root)
  - canonical location for repo-level cross-workspace wrappers (for example `./scripts/quality-fast.sh`, `./scripts/quality-slow.sh`).
  - keep workspace-specific wrappers in the owning workspace (for example `apps/mobile/scripts/**`, `supabase/scripts/**`).
  - canonical location for worktree setup and diagnostics wrappers.
- `.worktree-slot`
  - canonical gitignored per-worktree slot identity file at repo root; half of the slot lease (`docs/specs/12-worktree-config-and-isolation.md`).
  - written only by `./boga worktree start`.
  - must not be committed.
- `apps/mobile/scripts/`
  - keep Maestro runtime/toolkit wrappers here (`maestro-env.sh`, `maestro-ios-*.sh`) rather than introducing a separate top-level test-runtime folder.
- `apps/mobile/__tests__/`
  - canonical location for mobile Jest suites, shared test helpers (`helpers/`), and per-area coverage policies (`README.md`, `sync/README.md`).
  - never put a test file under `apps/mobile/app/`: Expo Router's typed-routes generator (`expo start` and `scripts/generate-router-types.js`) declares every `.ts`/`.tsx` file there as a route, and enough extra routes make `tsc` fail with TS2590. `__tests__/router-types-generator.test.ts` fails on any test file under `app/`.
  - a small colocated `__tests__/` under `src/**` (`src/<area>/__tests__/`) is allowed; tests import routes as `@/app/...` or by relative path.

## Placement guidance

- Put code near the runtime/workspace that owns it:
  - mobile app code/tests in `apps/mobile/**`
  - Supabase backend assets in `supabase/**`
  - cross-stack orchestration in repo-root `e2e/**` and/or shared `scripts/**` (as documented)
- Prefer one canonical location per test/tool type and document exceptions in `docs/specs/06-testing-strategy.md`.
- If a new folder becomes canonical for a subsystem or test type, update this doc and any impacted templates/playbook references in the same task.

## Import direction (mobile)

Enforced over `apps/mobile/{app,components,src}/**` (tests excluded, type-only
imports included) by `apps/mobile/dependency-cruiser.config.cjs`, lane
`dependencies` (spec 02, "Quality targets"):

- No import cycles. Move the part both modules need into a module both import.
- `src/**` is the non-UI layer: it never imports `app/**` or `components/**`.
- `src/data` is persistence. Besides itself it imports only:
  - import-free rules: `src/exercise-calculations`, `src/exercise-core`, and
    `src/bodyweight/as-of.ts` and `weight-entry.ts`;
  - the write and invalidation signals: `src/sync/write-nudge.ts`,
    `src/exercise-catalog/invalidation.ts`, `src/bodyweight/invalidation.ts`;
  - its startup dependencies: `src/auth/supabase.ts`, `src/logging`,
    `src/utils`, `src/config`.

  Feature logic, hooks and view models import `src/data`, never the reverse.
  The active account's durable personal effort snapshot lives in `src/config/personal-effort.ts`; data adapters pass it explicitly to the pure kernel.
  Read models in `src/data` may call the calculation kernel on what they read.
- `src/exercise-calculations` imports only itself and
  `src/bodyweight/as-of.ts` (see its ownership entry above).

Imports that broke a rule when it landed are grandfathered in
`apps/mobile/dependency-cruiser-known-violations.json`; that list only shrinks.
