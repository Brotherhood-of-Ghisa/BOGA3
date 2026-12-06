# Health activities contract

> **Owns:** imported health-app activities: the server table, the app's write
> RPC, the strength-overlap rule, the coach's reads and the phone import. **Not here:** what the
> coach may read → [[agents.health-activities]]; agent auth and envelopes →
> `supabase/functions/agent-api/README.md`. **Load when:** changing
> `app_public.health_activities`, `health_activities_apply`, the activities
> route, training-status `cardio` or the phone's health import.

## Boundary

The phone is the bridge: the health store (Apple Health) has no cloud API, so
the app reads its workouts and writes summaries to the server; the coach reads
server state only. The table is owner-private, out of sync scope (no local
SQLite table, no Sync v2 entity: the health store is the device copy), and
outside every training and group figure ([[agents.health-activities]]).

| Path | Who | Authority |
| --- | --- | --- |
| `app_public.health_activities_apply` | owner app session | `SECURITY DEFINER`; derives the owner from `auth.uid()`; rejects an OAuth `client_id` (`AGENT_FORBIDDEN`) |
| `SELECT` on `app_public.health_activities` | owner app session | RLS: `user_id = auth.uid()`, and a restrictive policy requires no `client_id`; no client insert, update or delete privilege |
| `GET /v1/agent/activities`, training-status `cardio` | coach (OAuth) | the agent API's base read grant; service role, owner-filtered |

## Table

One row per `(user_id, source, external_id)`. The owner column is `user_id` on
purpose: the sync drift checker treats every `app_public` table with
`owner_user_id` as a Sync v2 entity. `source` names the store
(`apple_health`; another store adds a value to the check), `external_id` is the
store's workout UUID. Summary columns only: `activity_type`, `started_at`,
`ended_at`, `duration_sec`, `distance_m`, `active_energy_kcal`,
`avg_heart_rate_bpm`, `max_heart_rate_bpm`, `elevation_gain_m`, `source_name`,
`device_name`. No routes, no per-sample series. Ranges and nullability are the
migration's checks (`supabase/migrations/20261110213906_health_activities.sql`).

`activity_type` is snake_case text (`running`, `cycling`, `walking`,
`traditional_strength_training`, …); the importer maps the store's enum to it,
and the server checks only its form, so a new store type needs no migration.

## Write RPC

`health_activities_apply(p_source, p_upserts, p_deletes, p_complete_since, p_complete_ids)`
applies one batch of the store's change feed in one transaction, serialized
per owner and source:

1. `p_deletes` (≤ 1000 external ids) are deleted: the store reported them gone.
2. `p_upserts` (≤ 1000 objects with exactly the table's summary fields) are
   inserted or updated in place, so a re-import is idempotent.
3. A fresh backfill may take several batches. Its closing call passes
   `p_complete_since` with `p_complete_ids` (≤ 20000): every external id the
   store still has from that instant on. Rows in that window outside the list
   and this call's upserts are pruned. One without the other is rejected.

Any unknown field, wrong type, zone-less timestamp, out-of-range figure,
duplicate id, or id both upserted and deleted fails the whole batch with
`INVALID_ARGUMENT: <reason>`; nothing is clamped or skipped. It returns
`{upserted, deleted, pruned}`.

## Strength overlap

This implements the overlap decision of [[agents.health-activities]]. An activity of type `traditional_strength_training`,
`functional_strength_training`, `core_training` or `cross_training` overlaps a
session when their half-open spans share any time; the session is an owner's
non-deleted completed one, or an active one running until now but at most 12
hours, so a session left open cannot swallow later workouts. The row is kept
and flagged (`overlaps_logged_session`, `overlapping_session_id`: the
earliest such session). Other types are never flagged: a run during a gym visit
is cardio. The rule is `overlappingSessionId` in
`supabase/functions/agent-api/activities.ts`.

## Coach reads

`GET /v1/agent/activities` (tool `get_recent_activities`): optional `from`
(inclusive) and `to` (exclusive) on the start, ISO 8601 instants with a zone;
`limit` `1..50` (default 20); opaque `cursor`. Newest start first, then source
and external id. Each row has the summary fields (`duration_seconds`; null =
not recorded) and the overlap flag; `overlap_complete: false` when the session
read (one window per strength activity, merged under a day apart) hit its cap
(500).

Training status `cardio` (tool `get_training_status`): `this_week` and
`last_4_weeks` (oldest first) on the profile's Monday-start weeks, each with
`activities`, `duration_seconds`, `distance_m`, `active_energy_kcal` (rounded
sums; a null figure adds 0) and `by_type` (longest first). Flagged strength
activities are left out and counted in `overlapping_excluded`; unflagged ones,
watch-only strength included, count. `last_activity_on` is the latest counted
start's local day. `complete: false` when the 500-activity or session read hit
its cap.

## Tests

`apps/mobile/__tests__/agent-api-activities.test.ts` proves the overlap rule,
range and cursor parsing and the weekly buckets. `./boga test agent-api` proves
the RPC (idempotency, rejection, delete, prune), RLS, OAuth denial, ownership,
ordering, paging and `cardio`; `./boga test mcp-smoke` the MCP-to-API path.

## Phone import

Bodyweight uses the separate flow in `bodyweight-load-contract.md` (Apple Health readings).

iOS reads Apple Health through `@kingstinct/react-native-healthkit` (config
plugin in `apps/mobile/app.config.ts`: both usage strings for SDK validation,
read-only authorization, no background-delivery entitlement). `src/health-import/native-adapter.ts` is
the only code that touches it; Android and web report the store unsupported.

- **Switch.** Data & sync's `Apple Health` row is the account's choice on this
  phone. Turning it on shows the permission sheet, then imports. iOS never says
  whether reading was allowed, so the row shows the choice, never a verified
  connection. Turning it off stops imports and keeps imported rows.
- **When.** Once after turning on, and on every app foreground while on.
  Background delivery is not used.
- **Anchor.** The store's change-feed anchor and the backfill start are kept
  device-local for one account (`src/health-import/storage.ts`). Without one
  the import backfills 90 days and closes with `p_complete_ids`. A backfill
  that read nothing prunes nothing and keeps no anchor (iOS reports denied
  access as no workouts), so the next import backfills again; with one it
  sends only changes: deletions, then upserts, in batches of 500. The anchor
  advances only after every call succeeded, so a failure re-sends the same
  changes next time. Signing out, switching account or turning the switch off
  discards it, so the next import is a fresh backfill.
- **Status.** While on, the row's muted line gives the last import's time and
  outcome (workouts sent, or failed) and the newest workout ever imported (type and
  start). It is kept device-local per account beside the anchor and discarded
  with it; an import that sends nothing keeps the newest workout.
- **Failures** throw from the importer and stay on the row as a `Notice` with
  Retry until an import succeeds; a workout in an unknown unit stops the batch
  rather than being guessed or dropped.

Jest covers the mapping, importer, storage, lifecycle and adapter with the
store faked (`apps/mobile/__tests__/health-import-*.test.ts`). The simulator
holds no watch workouts: real Apple Health reads are verified on a device.
