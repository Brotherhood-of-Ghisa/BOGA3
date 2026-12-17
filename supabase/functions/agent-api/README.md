# BoGa3 agent API v1

Authenticated Virtual Coach boundary. Public deployment prefix:

```text
https://<project>.supabase.co/functions/v1/agent-api
```

Every route validates its bearer live with Supabase Auth and checks matching
active consent using the service-only `public.agent_active_oauth_grant` RPC.
The validated subject determines owner-filtered reads. Read routes accept `GET`;
writes accept `POST` (`PUT` for muscle targets, `PATCH` for plan mutations) and
require current-grant permission, except group predictions. GET bodies and caller identity fields
(`user_id`, `userId`, `owner_user_id`) are rejected.

## Paired deployments

An ordinary installation leaves `BOGA_COACH_ROUTING` unset. For a paired installation, provision both receivers and their database controls before changing the issuer. Keep the issuer on the existing OAuth project. Its JSON configuration specifies role `issuer` and two objects, `atlas` and `frankfurt`, each with an HTTPS `origin` and independent random 32-byte hex `key`. Each receiver gets only its role and matching key. Keep these secrets out of app builds. At cutover require the service-only `app_public.coach_grant` wrapper around the live grant lookup. Revoke direct service-role execution of the old lookup on the issuer so losing routing configuration cannot expose stale data. Restore the old grant ACL only after verified rollback.

The issuer handles session checks and audit locally. For training requests, its service-only `app_public.coach_permissions` must revalidate active consent and return the exact grant’s plan, edit and workout flags before and after forwarding. Frankfurt’s service-only `coach_writer` must confirm the active writer and epoch. The issuer refuses ambiguous results and never retries mutations.

Only signed POST requests reach the internal receiver. The service-only `coach_authorize` must consume each nonce once, check the enrolled owner, current writer lease, epoch and grant flags, and confirm completion within eight seconds. Every dispatch database request carries `x-boga-operation`. Transaction and commit guards must verify its open nonce, tool, current grant, writer epoch and the earlier of proof or token expiry. Preserve existing OAuth and domain checks. Missing controls, expired proofs or a writer change prevent a successful response. A lost response may follow a committed change. Retain the original idempotency key for reconciliation.

Paired provisioning is separate from migrations. When preparing a protected installation, load `supabase/scripts/coach/common.sql` and either `issuer.sql` or both `receiver.sql` and `agent.sql` in that directory. Install transactionally over the deployment's enrollment, writer checks, permission and operation guards. Require the app and service roles to reach the same private lease check. The phone gateway permits POST to `coach_challenge` and `coach_set_control`. Provision independent handoff keys per writer, separate from Edge credentials. Verify all five revocation triggers, every statement and deferred guard and clock health before activation. Exclude projections from both transfer directions.

The writer starts a four-second challenge before the issuer reserves a mutation for five seconds under grant locks. Only a committed reservation permits dispatch. Revocation drains matching reservations. The signed version orders switch snapshots. Revalidate reads before release. A restart, clock step, loss of authority or incomplete guards requires holding traffic until reverified.

For server verification and deployment order, load
[OAuth diagnostics](../../../services/boga-mcp/AUTH-DIAGNOSTICS.md).

Load [workout logging](../../../docs/specs/tech/agent-workout-contract.md) for
active workouts, [health activities](../../../docs/specs/tech/health-activities-contract.md)
for `/activities` and training-status `cardio`, and the
[prediction agent contract](../../../docs/specs/tech/group-predictions-agent-contract.md)
for `/groups`.

Success envelope:

```json
{
  "data": {},
  "meta": { "request_id": "uuid", "api_version": "v1" }
}
```

Error envelope:

```json
{
  "error": {
    "code": "UNAUTHORIZED",
    "message": "Authentication required.",
    "request_id": "uuid"
  }
}
```

All responses are JSON with `Cache-Control: no-store` and `x-request-id`.
Timestamps are ISO 8601, weights kg, load-volume `kg_reps`. A response
is limited to 256 KiB and a validated user/client pair to 120 requests per
minute per function instance.

## Session validation

`GET /v1/agent/session`

```json
{
  "authorized": true,
  "access": "training_read_only",
  "client_id": "oauth-client-id",
  "expires_at": 1785000000,
  "scopes": ["openid", "profile"]
}
```

The MCP server validates every bearer token here; no user or account fields.

## Training profile

`GET /v1/agent/profile`

```json
{
  "units": { "load": "kg", "volume": "kg_reps" },
  "timezone": "Europe/London",
  "active_gyms": [{ "id": "gym-id", "name": "Gym name" }],
  "available_equipment": ["Cable"],
  "training_preferences": {}
}
```

Gyms cap at 50 and derived equipment at bounded history reads; email, username,
billing, auth and account administration are excluded.

## Exercise search

`GET /v1/agent/exercises`

Query parameters:

- `query` — optional, 1–120 trimmed characters.
- `muscle` and `equipment` — optional, 1–80 trimmed characters.
- `limit` — optional integer `1..50`, default `20`.
- `cursor` — optional opaque cursor returned by the previous page.
- `include_deleted` — optional `true`/`false` (default `false`).

```json
{
  "exercises": [{
    "id": "exercise-id",
    "name": "Bench press",
    "load_input_mode": "total_load",
    "split_by_gym": false,
    "rest_timer_sec": null,
    "deleted": false,
    "revision": 1760000000000,
    "muscles": [{"id": "muscle-id", "name": "Chest", "family": "Chest", "weight": 1, "role": "primary"}],
    "equipment": ["Barbell"]
  }],
  "next_cursor": null
}
```

Only owner rows are returned, soft-deleted ones only with `include_deleted`.
Cursor ordering is stable by name then ID. `revision` is the definition's LWW
stamp, quoted by every exercise edit.
`GET /v1/agent/muscles` lists the owner's live muscles (`id`, `name`,
`family`, `report_group`: its combined muscle's key or `null`, and `tracked`)
and `combined_muscles` (`key`, `name`, `family`);
exercise writes must name these ids, never a combined muscle's key.

## Exercise context

`GET /v1/agent/exercises/:exerciseId/context`

`recent_sessions` is optional integer `1..20`, default `5`; `gym_bucket`
names one gym of a [split exercise](#gym-buckets). An exercise owned by another user and a
nonexistent exercise produce the same `404` envelope.

```json
{
  "exercise": {
    "id": "exercise-id",
    "name": "Bench press",
    "load_input_mode": "total_load",
    "muscles": [],
    "equipment": [],
    "split_by_gym": true,
    "rest_timer_sec": 120,
    "gym_usage": {
      "gyms": [{ "gym": { "id": "gym-id", "name": "Home" }, "session_count": 23,
        "last_performed_at": "2026-07-25T18:00:00.000Z" }],
      "no_gym_session_count": 2,
      "complete": true
    },
    "gym_buckets": [
      { "gym": { "id": "gym-id", "name": "Home" },
        "last_performed_at": "2026-07-25T18:00:00.000Z",
        "session_count": 23, "personal_records": {} }
    ]
  },
  "recent_performances": [{
    "session_id": "session-id",
    "gym": { "id": "gym-id", "name": "Home" },
    "started_at": "2026-07-25T17:00:00.000Z",
    "completed_at": "2026-07-25T18:00:00.000Z",
    "duration_seconds": 3600,
    "volume": { "value": 640, "unit": "kg_reps" },
    "estimated_one_rep_max": { "value": 102.14, "unit": "kg" },
    "sets": [{ "id": "set-id", "order_index": 0, "load": { "value": 80, "unit": "kg" }, "reps": 8, "set_type": "rir_2", "performance_status": null, "outcome": "completed" }]
  }],
  "personal_records": { "estimated_one_rep_max": { "value": 102.14, "unit": "kg" }, "top_weight": { "value": 80, "reps": 8, "unit": "kg" }, "max_session_volume": { "value": 640, "unit": "kg_reps" } },
  "volume_series": [{ "completed_at": "2026-07-25T18:00:00.000Z", "value": 640, "unit": "kg_reps" }],
  "last_performed_at": "2026-07-25T18:00:00.000Z",
  "training_notes": [],
  "training_notes_truncated": false,
  "unavailable_fields": ["failed_set_semantics"],
  "history_truncated": false
}
```

Personal-record and volume calculations import the canonical mobile domain
calculation module and read [working sets only](#working-sets-only)
([[set.eligibility]]): a warm-up (`set_type: "warm_up"`) is listed but feeds no figure.
`gym_usage`, on every exercise, counts the sessions holding a working set per
gym (up to 50, most recent first) and with no gym; `complete` is false when the
history read was bounded. BoGa has no failed-set meaning, so that field is
reported unavailable. `training_notes` are the exercise's 20 newest
[notes](#training-notes).

## Exercise history

`GET /v1/agent/exercises/:exerciseId/history`

Keyset-paginated performed set history for one exercise owned by the user,
ordered in reverse chronological completed-session order by
`(session_completed_at, session_id, exercise_order, set_order)`. Query
parameters: `limit` (`1..100`, default `20`), opaque `cursor`, and `gym_bucket`
(see [gym buckets](#gym-buckets)). Paging never partitions by gym: a page is one page of sets
across every gym, and a split exercise's sets each carry their own `gym` (`null`
for a session with no gym), as a workout does — group by it before comparing.
`gym_bucket` filters the stream to one gym, and only then does the cursor pin
it and `exercise.gym` name it.

```json
{
  "sets": [{ "id": "set-id", "session_id": "session-id", "session_completed_at": "2026-07-25T18:00:00.000Z",
    "exercise_id": "exercise-id", "exercise_name": "Bench press", "order_index": 0, "load": { "value": 80, "unit": "kg" },
    "calculated_load": { "value": 80, "unit": "kg" }, "reps": 8, "set_type": "rir_2", "volume": { "value": 640, "unit": "kg_reps" },
    "estimated_one_rep_max": { "value": 102.14, "unit": "kg" }, "gym": { "id": "gym-id", "name": "Home" } }],
  "next_cursor": null
}
```

## Gym buckets

An exercise tracked separately per gym (`split_by_gym: true`) keeps whole-exercise figures and adds one bucket per gym ([[gym.split]]). Unset `gym_bucket` covers the whole exercise; naming a gym id scopes figures or history sets to that gym alone. Non-split exercises, empty values, or foreign gyms reject with `400` or `404`; `none` or no-gym history cursors reject with `400 INVALID_CURSOR`.

`exercise.gym_buckets` lists up to 50 gyms, newest performed first, each with `personal_records` and `session_count` across [working sets only](#working-sets-only); past 50 sets `gym_buckets_truncated: true`. In split exercises, `recent_performances` and `volume_series` points name their `gym`. `exercise.gym` appears only when `gym_bucket` is specified. Filtered history cursors preserve their gym filter.

## Workout detail

`GET /v1/agent/workouts/:sessionId`

Exact completed workout detail including session header, total volume, compact
exercise list, and keyset-paginated sets ordered by `(exercise_order, set_order)`.
Query parameters: `limit` (`1..100`, default `50`) and opaque `cursor`. An
inaccessible or nonexistent session produces a `404` envelope.

```json
{
  "workout": {
    "id": "session-id",
    "started_at": "2026-07-25T17:00:00.000Z",
    "completed_at": "2026-07-25T18:00:00.000Z",
    "duration_seconds": 3600,
    "gym": { "id": "gym-id", "name": "Gym name" },
    "exercise_count": 1,
    "completed_set_count": 2,
    "total_volume": { "value": 1440, "unit": "kg_reps" },
    "exercises": [{ "id": "block-id", "exercise_id": "exercise-id", "name": "Bench press" }],
    "sets": [{ "id": "set-id", "session_id": "session-id", "session_exercise_id": "block-id",
      "exercise_id": "exercise-id", "exercise_name": "Bench press", "order_index": 0, "load": { "value": 80, "unit": "kg" },
      "calculated_load": { "value": 80, "unit": "kg" }, "reps": 8, "set_type": "rir_2", "volume": { "value": 640, "unit": "kg_reps" } }],
    "next_cursor": null
  }
}
```

## Recent workouts

`GET /v1/agent/workouts/recent`

`limit` is optional integer `1..25`, default `10`; `cursor` is opaque.

```json
{
  "workouts": [{
    "id": "session-id",
    "started_at": "2026-07-25T17:00:00.000Z",
    "completed_at": "2026-07-25T18:00:00.000Z",
    "duration_seconds": 3600,
    "gym": { "id": "gym-id", "name": "Gym name" },
    "exercise_count": 1,
    "completed_set_count": 3,
    "total_volume": { "value": 2500, "unit": "kg_reps" },
    "exercises": [{
      "id": "session-exercise-id",
      "exercise_id": "exercise-id",
      "name": "Bench press",
      "equipment": "Barbell",
      "set_count": 3
    }],
    "truncated": false
  }],
  "next_cursor": null
}
```

At most 50 compact exercise blocks are embedded per workout; `truncated` makes
any cap explicit. `exercises` lists every block, while `exercise_count` counts
only blocks with a working set, and `completed_set_count`, `set_count` and every
volume count working sets
([working sets only](#working-sets-only), [[set.eligibility]]).

## Training status

`GET /v1/agent/training-status` takes no inputs and needs no write access. It
returns one bounded object; days and Monday-start weeks are the profile
`time_zone`'s (UTC when unset or unknown).

```json
{
  "metric_revision": "working_sets_v11", "as_of": "2026-10-28T12:00:00.000Z",
  "time_zone": "Europe/London", "today": "2026-10-28", "week_start": "2026-10-26",
  "muscle_setup": "combined", "counts_secondary_sets": true, "volume_primary_only": false,
  "targets": { "mode": "per_muscle", "default_weekly_sets": 8, "uploaded": true, "revision": 1761650000000 },
  "muscles": [{ "id": "cm_chest", "name": "Chest", "family": "Chest", "weekly_target": 12,
    "week_sets": 6.5, "recovery_days": [{ "date": "2026-10-25", "sets": null }],
    "today_sets": null, "last_trained_on": "2026-10-27",
    "weekly_sets_last_4_weeks": [{ "week_start": "2026-09-28", "sets": 10 }] }],
  "favourite_exercises": [{ "exercise_id": "…", "name": "Bench Press", "sessions_28d": 7,
    "last_done_on": "2026-10-26", "best_e1rm_kg": { "last_28d": 102.5, "previous_28d": 98.0 },
    "last_record_on": "2026-10-12", "record_history_complete": true }],
  "complete": true,
  "general_notes": { "from": "2026-09-03", "notes": [], "complete": true }
}
```

`general_notes` holds the 20 newest general [notes](#training-notes) dated
from `from`, the first of the 56 days. `training-status.ts` uses Today's Plan functions with coaching eligibility and
completed workouts. `counts_secondary_sets` controls Sets; `volume_primary_only`
reports the independent Volume choice ([[muscle.secondary-filter]]). Favourites
rank by working-set sessions in 28 days, latest done, then name; the app uses
recency-weighted sorting. `revision` is the settings row's `client_updated_at_ms` (0
with no row); `uploaded: false` shows app defaults. Sets older than 56 days are
not read, except each favourite's own history, which dates its records;
`record_history_complete: false` when it hit the exercise-context cap (500
blocks), so a record may be dated too late. `complete: false` when a 56-day or
muscle read hit its cap: 200 sessions, 1000 rows per chunk, or 500 muscles.

## Muscle targets

`PUT /v1/agent/muscle-targets` needs write access and an `Idempotency-Key`
(own window, 30 per minute). Strict JSON: `expected_revision`
(`targets.revision` above) and at least one of `default_weekly_sets`, `mode`
(`single` | `per_muscle`), `overrides` (`{muscle_id: n | null}`, null clears).
Targets are positive whole numbers, ids muscles the user's setup reports (`400
VALIDATION_ERROR` naming the id; [[muscle.weekly-targets]]); a stale revision
is `409 REVISION_CONFLICT`. `agent_set_muscle_targets` merges into
`muscle_targets` (seeded from the legacy targets the status shows), keeps
other columns, and stamps the row past the wall clock so devices pull it. While `uploaded` is
false it builds on app defaults (first writer wins). It returns `overrides`,
`targets`, `idempotent_replay`.

## Training notes

For note storage changes, load `docs/specs/tech/training-notes-contract.md`.
`GET /v1/agent/notes` lists live notes, newest `noted_on` first, then creation,
then id. Optional exclusive targets: `exercise_id`, `session_id`, `set_id`, or
paired `activity_source`/`activity_external_id`. Omit for all scopes.
`from`/`to` bound `noted_on` inclusively; `limit` is `1..50` (default 20);
`cursor` pages.

`POST /v1/agent/notes` takes `body`, required `author=user|agent`, optional
`noted_on` and target. Under [[notes.agent-access]], add and
`POST /v1/agent/notes/{id}/remove` (`{}`) require Make changes and
`Idempotency-Key` (own 30/min window), including removal of user-authored notes.
Body: 1–1000 trimmed characters. Date: profile-zone today or earlier. Omitted-date
hashes survive midnight retries.
Add returns `note`; remove returns `removed`, `note_id`; both return
`idempotent_replay`. Invalid targets return `400
FOREIGN_RESOURCE_REFERENCE`; deleted exercises return `409 EXERCISE_DELETED`.
Unavailable notes return `404`.

`id`, `body`, `noted_on`, ISO `created_at`,
`source` (channel), `author`, validated `client_id`, all target fields,
`exercise_name`, `target_label` and ISO `target_started_at`. Legacy coach authors/clients are null. Retained targets follow [[notes.definition]].
Workout detail embeds 20 session/current-page-set notes; each activity embeds
20 of its own. `training_notes_truncated` flags more. General status excludes scopes.

## Injuries and physical limitations

Load [injury contract](../../../docs/specs/tech/injury-contract.md) for data model and lifecycle states. `GET /v1/agent/injuries` returns active and recent injuries, newest `started_at` first, then id. Optional `status` (`acute`, `managing`, `monitoring`, `resolved`), `include_resolved` (default false), `limit` (`1..50`, default 20), `cursor`.

```json
{ "injuries": [{ "id": "injury-id", "muscle_group_id": "quads", "muscle_group_name": "Quads",
  "side": "right", "status": "acute", "pain_score": 7, "label": "Patellar irritation",
  "notes": null, "contraindications": "Deep squats", "started_at": "2026-11-10T10:00:00.000Z",
  "resolved_at": null, "created_at": "2026-11-10T10:00:00.000Z", "updated_at": "2026-11-10T10:00:00.000Z" }], "next_cursor": null }
```

`POST /v1/agent/injuries` (`{label, muscle_group_id?, side?, status?, pain_score?, notes?, contraindications?, started_at?}`) and `PATCH /v1/agent/injuries/:id` (`{status?, pain_score?, notes?, contraindications?}`) need write access (`403 INJURY_PERMISSION_REQUIRED`) and an `Idempotency-Key` (own 30/min window). `label` is 1–100 trimmed characters; `muscle_group_id` one of 25 canonical IDs or null (`400 INVALID_ANATOMY_REFERENCE` if invalid); `pain_score` 0–10 or null; `started_at` not in the future. Resolving an injury stamps `resolved_at`. Both return `injury` and `idempotent_replay`. Missing, foreign or deleted injury is `404 INJURY_NOT_FOUND`.

## Working sets only

The API reads the app's own rule for which sets and sessions count
([training-metrics contract](../../../docs/specs/tech/training-metrics-contract.md)
§1–§2), through the shared calculation modules, so coaching and app figures
agree. Coaching uses the fixed group and coaching rule of [[set.eligibility]],
never a device's effort settings.

- Every derived figure reads working sets only: `personal_records`
  (1RM, top weight, max session volume), each performance's `volume` and
  `estimated_one_rep_max`, `volume_series`, a workout's `total_volume` and each
  exercise's `volume`, and their coverage counts (`eligible_set_count` and the
  rest).
- Every count does too: `completed_set_count`, `exercises[].set_count`, and
  `exercise_count` (blocks with at least one working set).
- Confirmed holds retain `recording_mode`, `duration_sec`, load and Effort,
  without reps or derived fields; null Volume follows [[set.row-figures]]. [[set.eligibility]]
  governs counts; nonworking rows remain readable.
- In exercise context, a session where the exercise had no working set has no
  stat footprint: it is absent from `recent_performances` and `volume_series`,
  sets no `last_performed_at`, and is not an excluded-volume session.

`personal_records` follow the app's record rules
([training-metrics contract](../../../docs/specs/tech/training-metrics-contract.md)
§3): `top_weight` is the heaviest Weight and, at that weight, the most reps; a
tie keeps the earliest session; a zero result is never a record
([[1rm.formula]] for a zero 1RM).

`metric_revision: "working_sets_v11"` reports a split exercise as the whole
exercise unless `gym_bucket` names a gym ([gym buckets](#gym-buckets)). For what
an earlier `metric_revision` meant, see the
[revision history](../../../docs/procedures/rule-upgrade.md#revision-history).

## Optional bodyweight calculation response

Exercise-context and workout responses (`metric_revision: "working_sets_v11"`)
carry this contract. Weights are kg; set `load` and `top_weight` are the raw
entered Weight, never including bodyweight. The API reads the owner-synced
private preference first:

- off: ordinary Weight/1RM/Volume math, without `session_body_weight`,
  provenance or contribution fields;
- on, positive contribution: include `bodyweight_contribution` and the latest
  valid reading at/before each session start, which the derived metrics use;
- on, zero contribution: ordinary math, no reading or bodyweight context;
- on, positive contribution, no reading: the personal zero fallback and a
  `missing` context, without blocking metrics.

The service-only `session_weight_contexts` RPC batches already-authorized
sessions; normal app/OAuth clients cannot execute it and it never returns the
owner's timeline. An enabled response may contain:

```json
{
  "session_body_weight": {
    "status": "known",
    "value": 80,
    "unit": "kg",
    "measured_at": "2026-07-25T08:00:00.000Z"
  }
}
```

Missing is `{"status":"missing","value":null,"unit":"kg","measured_at":null}`;
malformed rows are skipped, so an older valid row may apply.

Performed sets keep raw and derived values apart:

```json
{
  "load": { "value": 20, "unit": "kg" },
  "calculated_load": { "value": 100, "unit": "kg" },
  "estimated_one_rep_max": { "value": 47.67141908045373, "unit": "kg" },
  "volume": { "value": 800, "unit": "kg_reps" }
}
```

Parsing, the zero rule and the load, Volume and 1RM formulas are the app's
([training-metrics contract](../../../docs/specs/tech/training-metrics-contract.md)
§4); only confirmed performed rows ([[set.performed]]) that are not deleted
contribute.

Volume coverage stays explicit for invalid/overflow/truncated input; missing
bodyweight under the personal policy is complete zero-fallback input. A null
value is unavailable, never zero; records stay bounded by `history_truncated`.
Reads are owner-filtered and batched; no derived value is persisted.

## Plan permission and write routes

The base OAuth grant is read-only. Upcoming plans, creating plans/programmes,
editing exercises, muscle targets and notes require a current-grant
`public.agent_plan_permissions` row (`plan_access_enabled = true`, matching
`granted_at`); missing or mismatched rows return `403 PLAN_PERMISSION_REQUIRED`
before resource resolution. Mutating plans/programmes (`PATCH`) also requires
`plan_edit_enabled = true` (`403 PLAN_EDIT_PERMISSION_REQUIRED`). Enabled per
client on Connected Agents ([[agents.write-access]]).

### `GET /v1/agent/session-plans` and `GET /v1/agent/programmes/{id}`

`GET /v1/agent/session-plans`: `limit` optional integer `1..50` (default `20`),
`cursor` opaque, `include_unscheduled` boolean (default `false`). Returns the owner's
non-deleted plans ordered by scheduled time then ID. Each plan carries provenance, derived
`progress` (`planned | in_progress | completed`), `next_block_id`, optimistic locking
`version_token`, and bounded exercise/set snapshots.

`GET /v1/agent/programmes/{id}`: returns programme metadata, `version_token`, and child
`plans` (each with `version_token` and bounded exercises/sets). Missing programme produces `404`.

### `POST /v1/agent/session-plans` and `POST /v1/agent/programmes`

Both require `Idempotency-Key` (1..128 characters) and strict JSON body. Plan body:
`{title, gym_id?, scheduled_for?, exercises:[{exercise_definition_id?, name, sets:[{target_reps, target_weight_value?, target_set_type?}]}]}`.
Programme body: `{name, description?, plans:[<plan>...]}` (2..50 plans, 1..30 blocks/plan, 1..30
sets/block). Referenced exercise/gym IDs must be owned (`400 FOREIGN_RESOURCE_REFERENCE`).

Each creates the graph atomically with `provenance = 'agent'` and `pending` blocks;
child failure rolls back all rows. Replaying key and payload returns cached IDs
(`idempotent_replay: true`); differing payload returns `409 IDEMPOTENCY_CONFLICT`.
No performed session/set is created; agents cannot attach, complete, or skip plans.

### `PATCH /v1/agent/session-plans/{id}` and `PATCH /v1/agent/programmes/{id}`

Both require `Idempotency-Key` and `plan_edit_enabled = true` ([[agents.write-access]]).
Replaying key and payload returns the cached receipt; cross-target or differing-payload
reuse returns `409 IDEMPOTENCY_CONFLICT`. All mutations require `base_version`; stale
versions return `409 PLAN_CONCURRENT_MODIFICATION`.

Plan mutations (`PATCH /v1/agent/session-plans/{id}`):
- `update_plan_meta`: `{base_version, patch: {title?, gym_id?, scheduled_for?}}`.
- `insert_plan_block`: `{base_version, block: {name?, exercise_definition_id?, sets}}`.
- `update_plan_block`: `{base_version, exercise_id, block: {name?, exercise_definition_id?, sets?}}`.
  Setting `exercise_definition_id: null` unlinks definition while preserving block. Mutating an active block returns `400 IMMUTABLE_BLOCK_MUTATION`.
- `reorder_plan_blocks`: `{base_version, exercise_ids: ["id", ...]}`.
- `reorder_block_sets`: `{base_version, exercise_id, set_ids: ["id", ...]}`.
- `tombstone_plan_block`: `{base_version, exercise_id}` (or `{deleted: true}`).
- `tombstone_plan`: `{base_version}` (or `{deleted: true}`).

Programme mutations (`PATCH /v1/agent/programmes/{id}`):
- `update_programme_meta`: `{base_version, patch: {name?, description?}}`.
- `reorder_programme_plans`: `{base_version, plan_ids: ["id", ...]}`.
- `detach_programme_plan`: `{base_version, plan_id}` (rejects `400` if <2 plans remain).
- `tombstone_programme`: `{base_version}` (or `{deleted: true}`).

## Exercise editing

Every route requires write access and an `Idempotency-Key`; replay and conflict
behave as for plans. Bodies are strict JSON:

- `POST /v1/agent/exercises` — `{name, muscles, load_input_mode?,
  bodyweight_contribution?, split_by_gym?, rest_timer_sec?}`; defaults
  `total_load`, `0`, `false`, `null`. `rest_timer_sec` is null or whole seconds
  15–600 ([[timer.rest-default]]); null uses the device-local global timer.
- `POST /v1/agent/exercises/{id}` — `{expected_revision, ...fields}`: only the
  fields present change; `muscles` replaces the whole set, and
  `rest_timer_sec: null` clears the exercise's own timer.
- `POST /v1/agent/exercises/{id}/delete` and `/restore` — `{expected_revision}`.
  Soft delete only; logged history keeps its rows.

`muscles` is `[{muscle_id, role}]`: one or more `primary` entries and optional
`secondary` entries; at most 12 distinct muscles. Analytics use
[[muscle.set-count]] (`exercise-edit.ts`). A muscle that is not the owner's live row returns `400
FOREIGN_RESOURCE_REFERENCE`; a missing or foreign exercise `404`; a stale
`expected_revision` `409 REVISION_CONFLICT`; editing a deleted exercise `409
EXERCISE_DELETED`. Exercise writes have their own 30-per-minute window.

Service-role `agent_*_exercise` RPCs stamp touched rows past the wall clock and
exercise stamps for LWW pull. Re-added muscles revive; new ones use
`map_<exercise>__<muscle>`; dropped ones tombstone; `load_input_mode` changes
re-score linked group exercises. Returns the RPC result (`exercise_id`, `revision`,
`idempotent_replay`, `deleted`/`changed`) and updated `exercise`.

## Group technique videos

GET and POST on `/v1/agent/group-technique-videos` use [[agents.technique-videos]].
[Request fields and scope](../../../services/boga-mcp/README.md#technique-video-tools).

## Status contract

- `400` invalid argument, cursor, foreign reference, or active block edit (`IMMUTABLE_BLOCK_MUTATION`).
- `401` missing, invalid, expired, normal-app, or revoked authorization.
- `403` missing, disabled, or stale write access (`PLAN_PERMISSION_REQUIRED`, `PLAN_EDIT_PERMISSION_REQUIRED`).
- `404` unknown route or nonexistent resource, exercise, note or group.
- `405` unsupported method (`GET, POST, PUT, PATCH`).
- `409` idempotency conflict, stale revision/version (`PLAN_CONCURRENT_MODIFICATION`), or deleted exercise.
- `413` request or response exceeds size bound (256 KiB response cap).
- `429` request rate exceeded.
- `500` internal/database failure with no sensitive detail.
- `503` `UPSTREAM_UNAVAILABLE` with `Retry-After`: Supabase Auth unavailable.

`./boga test agent-api` runs the OAuth/RLS contract, `./boga test mcp-smoke` the MCP path.
