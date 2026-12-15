# Rule upgrade

Load when a change alters a figure the app or server stores or publishes (a
calculation, eligibility or record rule), or the sync protocol.

## Bump

- Personal stored figures (session facts, PR flags):
  `EXERCISE_SESSION_FACTS_RULES_VERSION`. One rebuild per device on first read.
- Group set facts (`apps/mobile/src/groups/set-facts.ts` or the kernel it
  calls): `GROUP_EVAL_RULES_VERSION`. Ships with `group-eval`.
- Group comparisons and competition boards: not stamped by the rules version.
  Add a migration that enqueues a `rules` evaluation of every live comparison
  (pattern: `supabase/migrations/20261004204709_group_certification_observations.sql`).
- Coaching figures: `METRIC_REVISION` in
  `supabase/functions/agent-api/training-metrics.ts`, and its pins
  (`git grep` the old value).
- Re-check `main` right before merge: two PRs have claimed the same revision.
- Forward-only (no bump) is the operator's call, never the default.

## Unfinished weekly challenges

Before changing a shared scorer/kernel dependency, retain callable pinned CoW
implementations and their arithmetic imports for every unfinished version.
`apps/mobile/src/groups/cow-evaluation.ts` pins its supported scorer separately
from lifetime rebuilds. A new lifetime version must not strand ended challenges
or rescore their retained inputs under new mathematics. In-week context changes
follow [[groups.cow-finality]]; post-cutoff upgrades still finish the old version.
Test delayed publication across the upgrade before deploying it.

## Roll out

- Order: migrations → `group-eval` and `agent-api` redeployed in the same
  sitting → app release. A stale `group-eval` against newer SQL failed group
  jobs for ~21 h (#507).
- Exception: a migration that only enqueues recomputes goes after the new
  `group-eval` is live, or the old function does the work with the old rule.
- A `GROUP_EVAL_RULES_VERSION` bump starts at the new `group-eval`'s first
  run: kick it once (`select app_public.group_eval_kick();`); the sweep
  finishes the rest.
- Verify each deployed function's files byte-match the merge commit, and
  record every hosted migration in `supabase_migrations.schema_migrations`.
- Every environment: hosted, BOGA-dev, dev-lan. Skipped activation and kick
  config left dev-lan groups returning `UPDATE_REQUIRED` (#544).
- Hosted steps: `docs/runbook-hosted-operations.md`.

## Sync protocol

- The server accepts exactly one protocol version: whichever of app or
  backend ships first, the other stops syncing (#370, #408, #518).
- Plan it as a cutover with the operator; allow for TestFlight review lag.
  Contract: `docs/specs/tech/sync-v2-server-contract.md`.

## Verify

- `group_eval_queue` and `group_metric_eval_queue` drain to empty; no
  parked jobs.
- A change to how boards are published: the board cutover compare reports 0
  differences (`docs/runbook-hosted-operations.md`, "Group board cutover").
- All `group_set_facts` reach the new `rules_version`.
- `agent-api` returns the new `metric_revision`.
- On a device: history, records and PR markers show the new figures.

## Local gates

- Never stop a Supabase lane mid-run and then `./boga db down`: the backup
  saves a half-reset database. Fix:
  `bash -lc 'source supabase/scripts/_common.sh && run_supabase stop --no-backup'`.

## Revision history

Agent API `metric_revision` values, newest first.

- `working_sets_v11` counts confirmed timed holds, retaining seconds and load
  without strength metrics ([[set.eligibility]]).
- `working_sets_v10` separates muscle Sets credit from Volume allocation and
  publishes independent counting choices ([[muscle.set-count]], [[muscle.secondary-filter]]).
- `working_sets_v9` gives each Secondary mapping ½ ([[muscle.set-count]])
  instead of sharing one ½ pool across an exercise's Secondaries.
- `working_sets_v8` allocated muscle work using co-primary and
  shared-secondary pools, before hiding or merging mappings.
- `working_sets_v7` reports a split exercise as the whole exercise unless
  `gym_bucket` names a gym.
- `working_sets_v6` reported it one bucket at a time, defaulting to the most
  recently performed and counting no-gym sessions as their own bucket.
- `working_sets_v5` applied the source entry factor to total Volume for every
  exercise, retaining entered Weight and displayed 1RM units.
- `working_sets_v4` omitted the factor from ordinary exercise Volume.
- `working_sets_v3` estimated a single's 1RM.
- `working_sets_v2` counted technique and cooldown sets as working sets.
- `working_sets_v1` let a zero 1RM, Weight or Volume stand as a record.
- `bodyweight_optional_v1` (earlier) counted warm-ups in every figure.
