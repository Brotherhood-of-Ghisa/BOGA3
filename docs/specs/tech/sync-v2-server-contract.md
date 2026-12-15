# Sync v2 Server Contract

> **Owns:** the Sync v2 server schema rules (Part A) and the `sync_push` /
> `sync_pull` protocol (Part B). **Not here:** sync scope, entity list, local
> bookkeeping columns, the account wipe and the client schema drift rule →
> `docs/specs/05-data-model.md`; the OAuth agent boundary →
> `docs/specs/10-api-authn-authz-guidelines.md`. **Load when:** changing the
> server sync schema, the sync RPCs, or `apps/mobile/src/sync/**`.

Invariants and reasons live here; the code is the how (fix the doc on
disagreement):
`supabase/migrations/20260525120000_sync_v2_clean_room.sql`, the sync RPC
migrations, `apps/mobile/src/sync/` and
`apps/mobile/scripts/check-sync-schema-drift.ts`.

Authenticated app push and pull require the header `x-boga-sync-protocol: 8`
(see `sync_push`, "Update-required cutoff").

---

# Part A — Server schema

The server mirrors typed entities. For protected revisions, selective push outcomes,
sequence discovery and atomic merge/recovery RPCs, load
[`exercise-merge-contract.md`](exercise-merge-contract.md).

## Ground rules

- **Composite PK `(owner_user_id, id)`, owner first,** so the canonical pull
  query (by owner, then `server_received_at`) leads with the PK column.
- **Composite FKs only.** Every cross-entity FK references the parent's
  `(owner_user_id, id)`, so cross-owner references cannot exist.
- **Timestamps are `bigint` epoch ms.** The only `timestamptz` is the
  server-set `server_received_at`, the pull cursor axis.
- **Minimal sync validation.** App sync payloads mirror the client schema.
  Dedicated agent operations validate their own inputs separately; when changing
  workout writes, load [their contract](agent-workout-contract.md).
  - Allowed CHECKs mirror the client's.
  - Domain columns are nullable wherever the client may write NULL; only the
    PK, `owner_user_id` and `client_updated_at_ms` are NOT NULL.
  - Provenance guards and merge revision fences add to structural triggers; group triggers: "Out of scope".
  - No uniqueness beyond the PK, except planning provenance and Routine slot guards (see
    "Per-entity rules"). Slot and pair uniqueness is otherwise client-enforced
    (see "Client-enforced constraints") with non-unique btree indexes for speed only.
- **Typed columns only.** No `extras jsonb` blob anywhere: schema, wire or
  drift checker.
- **Tombstones keep the full row.** A delete sets `deleted_at` and clears
  nothing else. `deleted_at IS NOT NULL` is the only tombstone marker.
- **Future-clock clamp.** `sync_push` stores
  `least(client_updated_at_ms, now_ms + 5 min)`, so a fast-clock client cannot
  write an unbeatable LWW value. The clamp is silent: an NTP glitch is no
  error.

### LWW and undelete

Last-writer-wins on `client_updated_at_ms` is the conflict rule for every
entity, with the row as the unit. For an incoming write `T_in` against stored
`T_db`: `T_in <= T_db` is a row-level no-op (the push still acks it);
`T_in > T_db` overwrites every column in the payload, `deleted_at` included.
Deletion is `deleted_at` going non-null; undelete is the same id with
`deleted_at` back to null, under the same rule. There is no special path.

- **Stale undelete loses.** An undelete stamped earlier than a stored tombstone
  is a no-op; the next pull tells the device the row is deleted (the cost of
  trusting client clocks).
- **Newer undelete restores.** Re-emitting the original id with a fresh
  timestamp and a full payload restores the row losslessly; it is the only
  undelete path (relink, a future restore UI).

### Migration-in-flight contract

Normal migrations are additive, new entities included. Other changes need a
coordinated `UPDATE_REQUIRED` cutover with the operator ("Adding an entity").

## Universal columns, index and triggers

Every entity table carries these server-only columns, which no client schema
declares:

| Column | Type | Purpose |
| --- | --- | --- |
| `owner_user_id` | `uuid` not null, default `auth.uid()` | Row owner; leads the PK; cascades from `auth.users`. |
| `client_updated_at_ms` | `bigint` not null | The LWW key. |
| `server_received_at` | `timestamptz` not null, default `now()` | Set on insert/update in per-owner commit order; the pull cursor axis. |

Every table also has the index `<table>_owner_received_idx` on
`(owner_user_id, server_received_at)` and two structural triggers:
`<table>_touch_server_received_at` (BEFORE UPDATE when the row changed) and
`<table>_owner_user_id_immutable` (see "RLS and owner immutability"). Drift checks assert these objects.

## Per-entity rules

Drizzle and migrations own columns; drift checks enforce parity. Additional rules:

- Health reading identity, inclusion and source clocks: `bodyweight-load-contract.md`.

- **`training_notes`** metadata compatibility: when changing note sync, load
  [`training-notes-contract.md`](training-notes-contract.md).

- **`session_exercise_tags`** has no client `updated_at`; it still carries the
  universal server columns.
- **`muscle_groups.report_group` and `tracked`, and
  `exercise_definitions.rest_timer_sec` and `sprite_animation`,** keep their
  value when a push, or a pull on the client, omits the key (`split_by_gym`
  does on push). An explicit null clears either exercise column.
- **`user_settings`** is a singleton whose client id is `settings`. The
  client enforces the singleton; the server mirrors LWW. Its muscle
  targets, combined muscles and Sets/Volume choices keep their value when a
  push or pull omits or nulls them; their `jsonb` columns travel as JSON text.
- **`exercise_group_links`** is the member's own data, not a group table. Only
  the member's client writes it; server code (the group evaluator included)
  only reads it. Its id must stay `<group_id>:<exercise_definition_id>`: a local
  CHECK enforces that form, so a pulled row that breaks it fails the layer-1
  page apply with `INTERNAL` and pull cannot advance past it.
- **`session_meet_links`** (layer 4) is likewise the member's own data: its id
  stays `<meet_id>:<session_id>` (local CHECK), its only FK is to `sessions`
  (`on delete cascade`), and `meet_id` is plain text. Whether a link counts is
  read by the meet's SQL helpers, never stored, so a link that does not count
  never fails `sync_push`; load [`group-meet-contract.md`](group-meet-contract.md)
  when changing that rule.
- **Session planning** adds `training_programmes`, `session_plans`,
  `session_plan_exercises`, `session_plan_sets`, `session_plan_uses`, and performed-domain
  provenance columns (`sessions.source_plan_id`,
  `session_exercises.source_plan_exercise_id`,
  `exercise_sets.source_plan_set_id`). The columns, wire shapes and lifecycle
  are owned by `docs/specs/tech/session-planning-contract.md`; this doc adds:
  ordinary and use-scoped partial uniqueness, immutable action identity, and deferred triggers
  rejecting a source-derived set whose `source_plan_set_id` is not under its
  card's source block, or a parent block change that would strand one.
  `source_plan_use_id` must match its parent chain and workout use;
  `is_routine` and source-use links preserve omitted keys. Live use slots
  arbitrate with `BLOCK_ALREADY_ATTACHED`; clients pull, preserve losing
  actuals as ordinary work, then re-push.

## Deferrable foreign keys

All twenty-five cross-entity FKs
are `DEFERRABLE INITIALLY DEFERRED`, so checks run at COMMIT. A push may
write a child before its parent in one transaction, and any unsatisfied FK at
COMMIT rolls back the whole batch. The `supabase/tests/sync-v2-*` scripts check names, targets and delete actions.

A missing parent is a client batching bug; COMMIT fails the batch.

## RLS and owner immutability

Every entity table has RLS enabled with four permissive owner policies
(`<table>_owner_select|insert|update|delete`, all `owner_user_id = auth.uid()`
for `authenticated`). It also has one restrictive policy,
`<table>_direct_app_only`, that requires the JWT `client_id` to be null. The
restrictive policy keeps OAuth agent tokens out of both the tables and the
sync RPCs (rule 13 of `docs/specs/10-api-authn-authz-guidelines.md`).

The `security invoker` sync RPCs fall under these policies too; `service_role`
bypasses RLS and stays in server API/ops code.

`owner_user_id` is immutable: a BEFORE UPDATE trigger
(`app_public.enforce_owner_user_id_immutable()`) refuses any change to it and
refuses a NULL `auth.uid()` (`IS DISTINCT FROM`, so NULL cannot slip through).
It is an authorization boundary, not validation.

The drift checker hashes each policy body and immutable-owner trigger against
`apps/mobile/scripts/check-sync-schema-drift.fixtures.json`, so a loosened
policy fails the backend gate.

## Topological layers

Push batching and pull draining both use the layering in
`apps/mobile/src/sync/topo-order.ts`. Any order within a layer is safe because no
FK joins two tables in one layer and every FK points to a strictly earlier layer
(or is a self-edge). The drift checker asserts both against the live FK graph,
and that every entity sits in exactly one layer. Adding an entity or FK means
updating `topo-order.ts` and the `sync_pull` layer mapping together.

**Adding an entity** ships server-first with no protocol bump ("Unknown
types"): in an existing layer, which upgraded builds re-pull once, or a new last
layer. Keep it out of `exercise_merge_snapshot` until every supported build
skips them (`exercise-merge-contract.md`). An `UPDATE_REQUIRED` cutover is still needed to rename or remove a
column, move a table between layers (protocol 6;
`docs/specs/tech/session-planning-contract.md`), add an FK old builds' rows
would violate, or send values old builds misread.

## Drift checker

`apps/mobile/scripts/check-sync-schema-drift.ts` (`npm run check:sync-drift`,
run by the backend gate with `--strict`) resets the local Postgres, replays the
Drizzle schema into in-memory SQLite, and diffs the live catalogs (algorithm,
flags and exit codes: its header). It guarantees:

- Every client column maps to a typed server column of a compatible type.
- Unexempted server-only columns warn, and fail under `--strict`.
- The ground rules and universal objects above hold per table.
- The topological layers match the FK graph.

Exemptions live in `apps/mobile/src/data/schema/sync-extras.json`.

---

# Part B — Push/pull RPC protocol

| RPC | Purpose |
| --- | --- |
| `app_public.sync_push` (`POST /rest/v1/rpc/sync_push`) | Upload a batch of dirty rows; LWW upsert in one transaction. |
| `app_public.sync_pull` (`POST /rest/v1/rpc/sync_pull`) | Download one layer's rows newer than its cursor. |
| `app_public.sync_pull_layers` (`POST /rest/v1/rpc/sync_pull_layers`) | Check the account version and fetch requested layers in one snapshot. |

The sync RPCs are `security invoker`, so `owner_user_id` comes from `auth.uid()`
and never crosses the wire. There is no snapshot RPC (a snapshot is a pull
with a null cursor), no event log, and no device, sequence or batch ids: the
data is the event. `bigint` values cross the wire as JSON integers (epoch ms
fits below 2^53).

## Wire envelope

Push requests and pull responses carry rows in one shape:

- `type` is an entity table name (unknown ones: "Unknown types").
- `id` is client-assigned (a ULID, or a seed slug), stable forever.
- `client_updated_at_ms` comes from the monotonic clock guard.
- `fields` holds every typed column of the entity, keyed by its snake_case
  server column name, with JSON null for null values. `deleted_at` is an
  ordinary LWW field.

No `owner_user_id`, no `extras` and no top-level `deleted` flag appear.

## Errors

| Token | Cause | Client behaviour |
| --- | --- | --- |
| `AUTH_REQUIRED` | No or expired JWT, or RLS denies the row. | Refresh the token. If that fails, keep dirty bits and surface "Sign in again". |
| `FK_VIOLATION` | A deferred FK failed at COMMIT. Structural bug. | Non-retriable. Log it, keep dirty bits, surface the error; the fix ships in an app update. |
| `UPDATE_REQUIRED` | The server's minimum sync protocol is above this build's. | Keep dirty rows and cursors; show "Update BoGa to continue syncing". Setup offers no retry. |
| `INTERNAL` | Anything else (transport, 5xx, malformed payload). | End the cycle with an error, keep dirty bits, and let the next scheduler tick retry. No backoff. |

`sync_pull` returns `{"error":{"code","message"}}`; `sync_push` raises
SQLSTATE `P0001` with the token as message prefix (any FK failure becomes
`FK_VIOLATION:`). The client matches on the token.

## `sync_push`

**Request:** `{"entities": Entity[]}`, with 1 to 200 entities. Longer dirty
streams go up in sequential batches. `anon` may execute it only so an
unauthenticated call gets `AUTH_REQUIRED`, not PostgREST's 42501.

**Atomicity.** Entities may arrive in any order, but the batch must be closed
under FKs: every parent is in the batch or already on the server. The RPC runs
in one transaction with deferred constraints, forces the FK check before it
returns (so it can raise `FK_VIOLATION`), and commits or rolls back the whole
batch.

**`fields`.** Writers send typed columns; unknown/local-only keys are not stored.
LWW stays per row. Recording mode and nullable seconds travel on saved sets and
plan targets; definitions default to Reps. The protocol-8 cutover prevents older
clients interpreting nullable hold targets as repetitions.

**Update-required cutoff.** A normal authenticated call whose
`x-boga-sync-protocol` is missing, old or malformed fails with `P0001`
`UPDATE_REQUIRED: …` before it touches any row. Auth and OAuth denial remain unchanged. App and import writers send protocol 8;
activation is coordinated with release, separately from code integration.

**Batch building.** The client takes dirty rows layer by layer up to the cap,
so no child ships without its parent: each FK target of a batched row is in an
earlier layer of the same batch, clean (so on the server), or dirty in a layer
not yet reached, in which case the row is not batched either.

**Ack:** One per batch, retaining `ok`, `server_received_at` (transaction
start, for observability), and selective outcomes. The additive
`version_before` and `version_after` are decimal strings captured under the
owner lock. `version_needs_pull` flags writes from nested triggers.

**Incognito capability.** A batch containing an Incognito block uses
`sync_push_incognito(entities)`. This invoker wrapper delegates to the same
owner-checked push. An unavailable endpoint fails the batch and retains local
edits. Never retry through a legacy endpoint. Parent-first ordering protects
split uploads. Pending private parents use the guarded
`exercise_merge_save_incognito_conflict` endpoint as well. An account with
private blocks requires `x-boga-incognito-sync: 1` on pull and merge snapshots.
An older device gets UPDATE_REQUIRED before it can discard a flag and reuse
that history in ordinary Repeat last. Only the initial insert chooses
`exclude_from_groups` and `share_incognito_name`. Missing name permission
defaults to false, including saved conflicts. Pull and merge snapshots
include both flags. Devices with Incognito history replay layer 4 on upgrade
to recover permissions skipped by older readers, preserving pending edits.
Deploy the migration and compatible
worker before enabling creation on clients.

## `sync_pull`

**Request:** `{"layer": 0..5, "cursor": null | {server_received_at,
owner_user_id, type, id}, "limit": 1..200}`. `limit` defaults to 200. A null
cursor is a snapshot of that layer. The cursor is opaque: send back what the
server returned. Anything else is `INTERNAL`.

**Response:** `{"entities": Entity[], "next_cursor": …, "has_more": bool}`.
`entities` are the layer's rows whose `(server_received_at, owner_user_id,
type, id)` row value is greater than the cursor, in that order, so pages never
repeat or skip a row within a stable snapshot. `next_cursor` is always present
(it echoes the input on an empty page, null on an empty snapshot).

**Commit order.** Every synced table reserves its stamp while holding the
owner's private counter row lock until commit. The stamp is newer than the
owner's last reservation, including the legacy maximum on first use. The
first actual change in the transaction bumps the counter. Both changes
commit with the rows. A stale upsert alone leaves the version unchanged.
App writes, merges and agent mutation RPCs take the shared owner advisory
lock before entity or graph locks. Upgraded clients replay legacy cursors once because pre-migration transactions could commit out of stamp
order. Old clients keep the same timestamp cursor format.

**Drain and apply.** The cycle drains layers 0 to 5 in order, so when a layer-K
page applies, layers 0 to K-1 are already local and every FK resolves without
deferral. Each page applies in one SQLite transaction with this per-row rule:

- **Row absent:** insert it.
- **Incoming `client_updated_at_ms` > local `local_updated_at_ms`:** overwrite
  every field.
- In both of those cases, set `local_dirty = 0` and `local_updated_at_ms` to
  the incoming value.
- **Otherwise:** no-op, and the dirty bit stays set because the local write is
  newer.

The page transaction holds the connection, so a concurrent local edit resolves
correctly in either order. A per-row FK failure rolls back the page and leaves
the cursor where it was.

**Cursors.** One per layer (`sync_runtime_state.pull_cursor`), each moving
only after its page commits, so an aborted drain resumes where it stopped; push
never moves one.

**Unknown types.** Builds skip unknown entity types on every RPC that returns
entities; pull skips types its layer lacks and still advances the cursor. Beside each cursor it stores the
types it applies there (`layer_types`; none stored means the frozen list in
`apps/mobile/src/sync/pull-layer-types.ts`). A signed-in cycle first drops each
cursor whose list lacks a type the build applies; only that layer re-pulls,
and LWW keeps held rows clean.

## `sync_pull_layers`

Ships server-first under protocol 8. The request supplies `cursors` keyed by
layer, with a nullable cursor and the same per-layer `limit`. The response
returns `version`, `pages` keyed by layer, and the merge sequence and conflict
count. All are read in one statement snapshot. With matching `known_version`,
`unchanged: true` replaces the pages. Subsequent page requests include
`expected_version`; a mismatch returns `restart: true` with no pages.
The client discards unread pages and rebuilds the drain from committed cursors.

## First sign-in

The first cycle is an ordinary one: null cursors pull everything, dirty rows
push, LWW reconciles; no modal.
`bootstrap_completed_at` is set the first time all six layers drain to
`has_more = false` in one cycle. It gates cold-start UX only; the protocol
never branches on it. Only the signed-in account's rows may be local (the wipe:
`docs/specs/05-data-model.md`, "Sign-out / account-switch wipe").

## The client cycle, dirty bits and clock

The cycle (PULL → PUSH → PULL until quiet), the dirty-bit lifecycle and the
monotonic clock guard are in [sync-client-cycle.md](sync-client-cycle.md); load
it when changing `apps/mobile/src/sync/cycle.ts`, dirty-bit writes or the clock.

## Client-enforced constraints

Beyond the constraints above, these invariants belong to the client; a
duplicate reaching the server is a client bug it does not reject.

1. Active `session_exercises` never share `(session_id, order_index)`.
2. Active `exercise_sets` never share `(session_exercise_id, order_index)`.
3. `exercise_muscle_mappings` has no duplicate
   `(exercise_definition_id, muscle_group_id)`; new links take the id
   `map_<exercise>__<muscle>`.
4. Active `exercise_tag_definitions` has no duplicate
   `(exercise_definition_id, normalized_name)`.
5. `session_exercise_tags` has no duplicate
   `(session_exercise_id, exercise_tag_definition_id)`.
6. No orphan-child push (the topological batch builder).
7. `exercise_group_links` has at most one row per
   `(group_id, exercise_definition_id)`, and `session_meet_links` per
   `(meet_id, session_id)`, through their deterministic ids; relink reuses it.

## Out of scope

- Server-side retention or GC of tombstones; they stay ordinary rows.
- The group domain (`docs/specs/tech/groups-contract.md`). Its triggers on Sync
  v2 tables (session share, stream events, evaluator enqueue) must meet four
  rules:
  - be failure-isolated, so they can never abort `sync_push`;
  - never write a Sync v2 table;
  - never fire on DELETE;
  - leave the wire contract, RLS and the two structural triggers unchanged.
