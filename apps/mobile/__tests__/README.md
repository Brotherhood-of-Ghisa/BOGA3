# Mobile test directory — per-feature coverage policies

> Colocated per `AGENTS.md`: editing tests in this tree ⇒ read this first (and
> `sync/README.md` for anything sync). Strategy and the entry-point catalog stay
> in `docs/specs/06-testing-strategy.md`; gates in
> `docs/specs/02-quality-and-test-gates.md`.

## Test shapes (read before adding a test)

- Calculations, formatting and decision rules: pure unit tests, no database,
  no render.
- Screens: render the production route over real data with
  `helpers/local-data.ts` (reference: `stats-screen-local-data.test.tsx`), not
  with `jest.mock('@/src/data')`. Fake the data layer only for states real data
  cannot produce (loading, a failed read, a race), and name that state.
- Rule and rationale: `docs/specs/06-testing-strategy.md`, "Jest test shapes".
- If your test awaits a render (`waitFor`, `findBy*`, an element leaving),
  load `docs/specs/writing-tests.md`, "Async waits": wait on the rendered
  outcome, and use `helpers/wait-for-gone.ts` for absence.

## Sprite suites

- Every suite named `sprite-*` or `sprites-*` here runs in the `sprites` lane
  (`./boga test sprites`), not in `jest-full` or CI; `jest-coverage` runs
  them too. `./boga test for` picks the lane for sprite code, sprite scripts,
  these suites and the screens that show a sprite (`scripts/triggers.tsv`).
- One suite: `npm run test:sprites -- <file>`, or `npm test -- <name>`:
  `npm test` skips them only on a whole run, so any filter (a path, `-t`,
  `--changedSince`, `--watch`) runs like plain `jest`. The release sweep runs
  the lane too.
- Name a new sprite suite that way, or it runs in CI instead. A suite that
  renders a new screen with a sprite also needs that screen's trigger row.
- Costly checks above 1× sample in turns: each distinct frame or clip once
  across the scales, never every one at every scale. A test pins the turns.

## GPS gym-location coverage policy

- Applies to foreground location service and gym-coordinate matching work.
- Required coverage should include:
  - foreground permission/service normalization (granted, denied, unavailable,
    timeout, read failure, unexpected native error, successful read),
  - pure matcher assertions (Haversine distance; missing/invalid/archived/deleted
    coordinate rejection; low-accuracy rejection; no-match; ambiguous tie),
  - no background permission APIs, background tasks, geofencing, or continuous
    background updates for these GPS flows,
  - GPS gym-coordinate sync coverage for `gyms`: local + backend range/shape
    validation, coordinate-bearing upsert payloads, bootstrap fetch/merge/
    convergence, and reinstall restore parity,
  - the gym UI's reads with an injected position reader: the gym sheet's
    nearby suggestion (every located gym within 1 km of any fix, nearest
    first, updating as reading refines the fix; nothing without a fix or with
    no gym in reach; never a preselect) and `Save current location` (accuracy gate, inline
    failures) — `gym-location-reads.test.ts`, `session-view-screen.test.tsx`,
    `gyms-screen.test.tsx`. The simulator cannot fake a location reliably, so
    the suggestion row has no Maestro step.
- Use deterministic Jest coverage for service wrappers and matching logic. Add
  simulator/manual or Maestro evidence when UI permission flows are introduced or
  native permission behavior is being validated.

## Exercise-tag coverage policy

- Applies to exercise-tag schema/sync/read work in the mobile local runtime.
  Tags are read-only in the app since redesign 6b (the tag editor went with the
  old recorder): they arrive by sync, and completed sessions and exercise
  history show them.
- Required coverage should include:
  - schema/migration assertions for `exercise_tag_definitions`,
    `session_exercise_tags`, and durable
    `session_exercises.exercise_definition_id` linkage,
  - the reader (`listSessionExerciseAssignedTags`) hiding tombstoned
    assignments,
  - session-graph rebuilds re-dirtying a preserved assignment and tombstoning
    one whose exercise changed.

## Mobile auth bootstrap coverage policy

- Applies to mobile auth/session-foundation work under `apps/mobile/src/auth/**`
  and root wiring.
- Required coverage should include: launch with no stored session; launch with a
  stored session; session-restore failure falling back to a safe logged-out state
  with inline error; explicit sign-out / session-clear; missing auth config /
  auth-disabled bootstrap path.
- Prefer deterministic Jest coverage, then add real local-Supabase + Maestro proof
  via `test:e2e:ios:auth-profile` once the user-facing flow exists.
- Rule: auth bootstrap must remain non-blocking for local-only tracker routes
  while logged out or when auth config is missing.

## Mobile profile-management coverage policy

- Applies to authenticated profile UI/data work under `apps/mobile/src/auth/**`
  and the profile route.
- Required coverage should include: sign-in success + invalid-credentials/
  validation feedback; profile load when a row exists; lazy profile provisioning
  when `user_profiles` is missing; idempotent provisioning under concurrent
  first-write races; username save success + inline failure; email update
  validation + success vs pending-confirmation; password update success/failure
  with field clearing; backend-unavailable/profile-fetch failure staying inline
  without signing the user out.
- Prefer deterministic Jest coverage for the service wrappers and profile-route
  state transitions, then add local-Supabase + Maestro proof for the full happy
  path with deterministic fixture credentials.

## Design-token coverage policy

- Applies to the one token vocabulary in `apps/mobile/components/ui/tokens.ts`
  (`uiFonts`, `uiGeometry`, `uiSpace`, `uiTypography`, `uiIconSize`,
  `uiBorder`) and the colour roles (`docs/specs/ui/design-language.md` §2–§4).
- `ui-design-tokens.test.ts` asserts, by whole-object equality: the eight ordinary type
  rungs plus the fullscreen timer figure and their line-heights, the colour roles named in §2, the geometry of
  §4 and the embedded faces of §3; and that `record !== accent` and `record`
  clears 4.5:1 on `paper`, `surface` and `record-wash`; and that `tokens.ts`
  exports exactly that vocabulary, with no colour role or mode as a constant
  (a `@ts-expect-error` read fails typecheck if one returns). Change a value there and in the spec
  together — never loosen the test to make an unrelated change pass.
- `ui-theme.test.ts` gates every theme preset
  (`components/ui/theme-presets.ts`): the generator rules for its seeds, plus
  `record` ≥ 4.5:1 on `paper`, `surface` and `record-wash`, `record` ≥ 30° of
  hue from `accent`, and `onAccent` ≥ 4.5:1 on `accent`. A new preset passes
  these or does not ship. It also sweeps every floor over the background ×
  text × accent grid (`components/ui/theme-neutrals.ts`), and checks that an
  untouched background and text draw every preset and custom hue as
  `fixtures/theme-roles-light.json` records, but for the roles re-stepped on
  purpose (grounds, hairlines, `inkFaint`, `accent`, `record`, washes), which its
  calibration pins instead. `ui-theme-launch.test.ts` covers
  the stored choice: the appearance record's parser, the older accent id read
  while no record exists and left in place, the default fallback for an
  unknown id, an invalid record or an unreadable store, and that each
  fallback is logged; each stored mode × phone scheme resolved; and that
  loading or saving the choice pins nothing.
- `ui-mode-literal-guard.test.ts` keeps every surface on the drawn mode: no
  colour literal outside the theme files, no fixed `themeVariant`, status-bar
  style, keyboard or alert style, and no OS-mode read, listener or pin but
  `theme-native.ts`, with self-tests for what it rejects and allows.
- `ui-theme-context.test.tsx` covers the live theme (`components/ui/theme-context.tsx`):
  the provider starting from the stored choice and re-resolving roles and
  mode on each save as one transition, an unchanged save keeping the same
  roles, an unreadable store keeping the theme and logging, native UI pinned
  to each save's mode, System unpinning and following phone changes until a
  fixed mode is saved, and `makeStyles`
  building one sheet per set of roles; a fixture component loaded through the
  React Compiler repaints on a switch. Render a themed component with
  `helpers/theme.tsx` (`renderWithTheme`, `switchTheme`), and take expected
  colours from `rolesFor(...)`, never a module constant.
- `theme-native.test.ts` covers the one phone-mode reader and pinner: unpin
  for System, no pin on web, no OS report heard in the background, a read on
  return; `ui-theme-context.test.tsx` fakes an OS that reports its pin.
- `theme-app-icon-live.test.tsx` proves the launcher icon follows each saved
  theme; `theme-app-icon.test.ts` covers the native boundary and its OS limits.
- `ui-live-theme-primitives.test.tsx` switches the theme through the provider and
  checks each `components/ui` primitive repaints, reading colours from `rolesFor(...)`.
- `live-theme-acceptance.test.tsx` keeps Today, a group page and the exercise
  page mounted behind Appearance and saves a theme there: no light-only colour
  is left in their styles or svg, native UI is pinned to the new mode, and
  nothing remounts (each screen keeps its host views and a typed value).
- `ui-live-theme-guard.test.ts` fails on any code naming the removed launch
  constants (`uiRoles`, `uiMode`, `uiText`, `uiTextTone`, `changeToneColour`)
  in `app/`, `components/` or `src/`.
- `ui-on-colour-guard.test.ts` keeps `surface` a ground: any use in `app/` or
  `components/` other than a `backgroundColor`, a shape's `fill` or a role set
  handed on fails, with self-tests for what it rejects and allows.
- `ui-design-primitives.test.tsx` pins the edge (`components/ui/edge.ts`) and
  that each bordered primitive and the tab pill draws it, tracks a well and
  sheets neither; the `edgeShadow` guardrail rule blocks any other shadow.
- The retired legacy vocabulary (the `uiColors` / `uiRadius` / `uiElevation`
  scales and the `UiText` / `UiSurface` / `UiButton` / `SegmentedChips`
  primitives, removed 2026-09-26) is blocked by the `legacyVocabulary` rule in
  `scripts/check-ui-guardrails.js`, proven by `ui-guardrails-script.test.ts`.


## Dated bodyweight coverage

`bodyweight-as-of.test.ts` must fix exact-instant ordering, binary Unicode ID ties,
DST equivalence, malformed-row skipping, and edit/move/delete/restore intervals.
`bodyweight-data.test.ts` must run populated old-schema upgrades and prove kg
conversion plus retained row IDs, clocks, readings, history and contributions;
superseded storage columns disappear. Reading
mutations must recalculate consumers without modifying sessions or sets. Sync
must cover LWW/reinstall, the private preference and post-commit invalidation.
UI tests (`bodyweight-screen.test.tsx`, over real data) must cover
kg entry/history, validation and failed-write input retention; no session surface
may render a reading, prompt or history action.

## Optional bodyweight calculation coverage

Pure tests must cover explicit `ordinary`, `personal` and `group` policies;
preference off/on; contribution 0/decimal/100; exact seed defaults; kg
total/per-side math; blank/zero; personal missing-reading fallback; strict group
missing-reading omission; invalid/overflow values; Wathan projection; and zero
record/ranking exclusion. No test may infer contribution from an exercise name.

`bodyweight-logging-ui.test.tsx` renders the exercise page and session view over
real data (the `bodyweight-rm-volume` fixture). It must cover one kg Weight field,
numeric-zero display, repeated off/on persistence, silent recalculation when a
reading changes and ordinary Weight/1RM/Volume copy. It must assert absence of unit
selectors, calculation-only fields and session prompts. The editor's conditional
contribution field is covered in `exercise-catalog-screen.test.tsx`.

## Personal bodyweight analytics coverage

`bodyweight-analytics-parity.test.ts` must run preference/contribution/per-side,
missing/invalid and zero vectors through the
logger, rows, records, exercise/muscle/catalogue/weekly projections and session
models. Retain aggregate overflow and independent zero/count distinctions.
`bodyweight-analytics-data.test.ts` must use real migrated SQLite to prove repository
context parity (including malformed-row fallback), later-reading isolation and refresh
after reading/preference/contribution changes.
`bodyweight-analytics-formatting.test.ts` must keep extreme-but-finite volumes from
rendering an infinite or nonsensical percentage, across the stats-history delta, the
completion comparison card and `formatVolume`. Existing History/Stats/heatmap,
completion and share tests must prove Top weight remains raw and missing personal
reading never creates an unavailable state.

## Strict group bodyweight coverage

`groups-competition-contract.test.ts` and
`groups-competition-evaluation.test.ts` must cover independent group preference and
contribution, strict 1RM/Volume, kg total/per-side input, missing or
invalid reading omission, performed eligibility and zero ranking exclusion.
Ordinary single-set Volume is total load; only 1RM converts to the target (the load-factor vectors in
`groups-link-compatibility.test.ts`) and normalized percentages use physical
total load; mode changes rebuild. Off/zero vectors must prove no private-reading lookup; a
reading change never moves a bound group score (backend). Personal
preference/contribution must never affect group results.

`groups-competition-contract.test.ts` must fail closed if any reading
value/date/id/provenance or dependency digest enters a board, its rules, a row,
a performance or a certification.
Cache tests must prove old projections are evicted.
`groups-competition-presentation.test.ts` must prove a session's permitted raw
activity survives an absent derived score.

`groups-comparison-form.test.tsx` must cover admin/member control, off/on persistence
and stale edits. Retained protocol-3 screen assertions preserve historical Weight units. Current
competition screen tests cover Volume/1RM scope switching, rebuilding,
generic absent-score copy, certification invalidation and offline reopen without
private context. These do not replace three-size rendering or two-user device proof.

## Versioned protocol-4 group competition coverage

`groups-competition-contract.test.ts` fixes Volume/1RM mode-specific units,
single-set Volume, effective total-load 1RM normalization with the same dated B,
physical source distribution, ordinary target conversion, missing/invalid/zero
omission, full-precision scores and exact public allowlists. Nested kg/private
fields, dependency digests and unsupported units/versions must fail decoding.
`groups-cache.test.ts` proves group-scoped version-8 session keys and account-only
whole-group-cache eviction across generations. The backend competition fixture
runs the actual negotiation response through the mobile decoder and proves
anonymous/OAuth/outsider/unsupported-protocol denial.
`groups-competition-evaluation.test.ts` covers complete versioned graphs, shared-kernel precision, eligibility and private-context
short-circuiting. `groups-competition-readers.test.ts` covers every exact nested
reader shape, scope coherence, request-local capability headers, normalized kg
rejection and server-normalized write responses.
The backend competition fixture tests both-metric bound reading contexts,
exact witness audit, SQL-seeded protocol-3 history, paired-reader privacy and
publication failure/fence behavior. Current safe UI tests cover explicit units,
normalized details/full sessions (legacy reps-only and opt-in percentages),
account and generation races, unknown disclosure retirement, SQL cleanup failure,
positive/c=0 rule review, decimal name-only saves and saved confirmation guards.
`groups-competition-api-live.test.ts` runs every safe client RPC against the
local protocol-4 server inside `groups-api-live`. Three-size runtime rendering
and integrated human acceptance remain separate evidence requirements.
