# Groups performance measurement

> **Owns:** what the groups performance harness measures, how its counters are
> defined, and how to run and read it. **Not here:** the group rules it
> exercises → `groups-contract.md`; lane registry → `scripts/lanes.tsv`;
> thresholds, matrices and knobs → the code in `apps/mobile/scripts/perf/groups/`.
> **Load when:** measuring or changing the server cost of group evaluation,
> publication, the pg_cron sweeps or any group or
> notification RPC, rewriting one of those RPCs, or running lane
> `groups-perf` / `groups-perf-load`.

## Rules

1. **Portable counters only.** A counter means the same on a laptop and on
   hosted Supabase: shared buffer pages (hit + read), rows inserted, updated
   and deleted per table, WAL bytes, temp bytes, sequential vs index scans,
   write transactions, source-graph bytes and sets scored, Edge runs, claimed
   jobs and evaluations. Wall-clock is recorded and never asserted.
2. **Measure, never optimise, in the harness.** It runs today's SQL and the
   app's own TS (`set-facts.ts`, `competition-evaluation.ts`, the
   notification worker's handler); it changes no production code.
3. **Assertions are report-only** until the operator promotes one: a failed
   scaling assertion prints `WARN` and exits 0. `GROUPS_PERF_STRICT=1` turns
   them into failures. The exception is the read-path set below, which is
   strict always: its failures exit 1 whatever `GROUPS_PERF_STRICT` says.
4. **A lane leaves its stack as it found it.** Tier 1 rolls back. Tier 2
   restores the cron schedules, the notification cutover and the Vault
   entries it set, and deletes its fixture; a cleanup failure fails the lane.

## Headline metrics

- **(a) Work per logged set:** one `sync_push` of one linked working set, plus
  every Edge run its kicks start and every kick those start, summed.
- **(b) Idle cost per hour:** each pg_cron job's tick with nobody training,
  times its schedule's runs per hour.

The **slope** is the ratio per doubling between adjacent sweep points,
`(v2/v1)^(1/log2(x2/x1))`: 1.00× is flat, 2.00× is linear.

## Fixture

Generated in SQL with `generate_series`, every trigger on
(`apps/mobile/scripts/perf/groups/fixture.ts`): M members of one group, H
days of history each, all of it shared, about 3.5 sessions a week of 15–25
sets over eight exercises, three linked (one bodyweight-aware), a weekly
bodyweight reading, and a notification cutover a week old. Steady state is
reached by the real worker sequence before anything is measured.

## Tier 1 — `./boga test groups-perf`

Deterministic SQL counters, each scenario in one transaction that is rolled
back, after a `vacuum (analyze)` and an in-transaction `analyze`. Every RPC
runs as PostgREST would run it (role, claims, headers) inside a savepoint
standing for its own transaction, under a per-call budget that keeps the
run finite, wrapped in `EXPLAIN (ANALYZE, BUFFERS, WAL)` with
`pg_stat_xact_user_tables` diffed around it. pg_net never sends inside the
transaction, so each queued kick is replayed as one Edge run: group-eval
through `group-eval-mirror.ts`, which `__tests__/groups-perf-mirror.test.ts`
holds to `supabase/functions/group-eval/index.ts`. The sync steps record
per-call counters for the legacy idle pages, the idle version match, and a
six-layer fetch from drained cursors. The harness clears transaction
markers before each measured push so it includes a fresh stamp and version
reservation even though all savepoints share the fixture's transaction ID.

It sweeps H with M fixed and M with H fixed. The default matrix is a doubling
series that today's code finishes in one gate run; `GROUPS_PERF_MATRIX=full`
runs the production-scale matrix. A scenario whose steady state or measured
call exceeds the budget is reported incomplete, and the larger points of its
sweep are skipped. The budget is wall-clock, so it is no hosted limit; calls
slower than PostgREST's 8 s statement timeout on the machine that ran them are
listed for information, never asserted.

Fidelity limits, by design:

- the fixture is uncommitted, so no visibility map or hint bits help reads;
- deferred constraint checks run unmeasured (a few index probes per row);
- the sweeps' fixture has no notification installations, so no delivery is
  sent there;
- calls run one at a time on the one connection, even where a worker fans
  out;
- `now()` is the transaction's start, so a delivery's lease is renewed at
  clock time before its send, as a claim made moments earlier holds.

## Read path — strict per-call page budgets

The last part of `./boga test groups-perf` (alone: `cli.ts read-path`,
`apps/mobile/scripts/perf/groups/read-path.ts`). It measures the group read,
evaluator write and notification RPCs listed in `READ_PATH_RPCS` (the Watch
refresh, audience and share-state reads, `notification_register` as an unchanged
foreground calls it and `notification_preferences_get` among them), and only
those: shared pages, temp bytes and sequential scans per call, at M=5 and
H=90 and H=180 days.

Each point starts from a full vacuum: rolled-back runs leave pages behind
that a plain vacuum frees but does not compact, and page counts would grow
with them. Then it builds the Tier 1 fixture, in one rolled-back
transaction, plus planted cases the reads must handle:

- the disclosure rule's cases on one ordinary exercise: one member links it
  to the bodyweight-aware one and another gives it a bodyweight
  contribution, so both hide its kg; a third member's link is tombstoned,
  so theirs shows;
- a voided record: a member's best set edited down after evaluation, inside
  the weeks parity compares;
- last week's finished CoW and this week's live one, their sources
  backdated to when each set was logged;
- a week-long meet for every week of history, every shared session joined:
  the latest ending an hour ago, its results live, and the rest final with
  their snapshots and trophies, so the meet reads face a history of meets;
- a local notification installation per member, so the cascade sends;
- an active shared workout for the owner and for member 2, with the owner's
  Watch lease on member 2's and member 3's on the owner's (the watch and
  audience reads).

The point fails if a planted case is missing after steady state. Reads run
first, as the owner calls them through PostgREST. Week and period arguments
are rolling 7-day windows ending at the fixture's clock, so a run's cost does
not depend on the weekday. Then the owner's workout runs as the app syncs
it: its start, a logged set and its finish, whose evaluation releases the
completion summary, so the finish's cascade builds and sends it. Then the
hourly sweep runs, with a lapsed workout of the owner planted so its worker run
also checks and runs pruning. Each cascade follows every Edge run its kicks
start, each with the request body the kick posted. The four cascades are
measured, and the write RPCs inside them run with the service role, as their
Edge callers run them; the costliest call counts. The notification worker's
queue reads are budgeted with them: `notification_work_pending`,
`notification_claim` and `notification_receipt_claim` on every run,
`notification_prune_due` and `notification_prune` on the sweep's. The report
adds WAL per logged set (headline a).

**Budgets** sit beside each scenario in `READ_PATH_RPCS`. A budget is the
costliest call measured at either point plus about 25%. Every entry is
`budgeted`: the set refuses a `baseline` entry (a recorded cost held to no
ceiling), so a new RPC is measured and budgeted in the change that adds it.
A budgeted entry stays at or under the 5,000-page ceiling unless it carries a
written justification. A screen read is week-, period-, page- or
single-item-scoped, and its growth per doubling of history must stay at or
under 1.2×. It may opt out of that check (`scoped: false`) only with the
operator's agreement and a justification giving the measured slope and its
cause; an unscoped screen read without one fails the set. Evaluator calls
are scoped too: a logged set's comparison job is a delta, so prepare and
publish read the changed member's sets and board, not the exercise's history.

The set fails when a call exceeds its budget, a call fails, or a scoped RPC
grows too fast. A slope is asserted only above 100 pages per call, where a
few pages of noise cannot move it. A change that moves an RPC's cost
re-measures it and updates its entry in the same PR.

No RPC carries an exception: every one the set measures is under the
ceiling and scoped, and `__tests__/groups-perf-read-path.test.ts` pins that,
so adding an exception is a reviewed change. A logged set's comparison
publication is a delta: it costs at most about 2,550 pages and does not grow
with history (at most 0.78× per doubling; prepare: at most about 285, 1.09×).

**Warm reads.** Before any read is measured, each is called once, unmeasured
and rolled back, on the same connection. A connection's first call of a read
also loads the catalog entries and compiled functions it uses, once per
backend: the stream's v5 first page cost 5,240 pages cold and 3,035 warm
(H=90). Pooled PostgREST connections are always warm, and a budget must not
depend on which read the list measures first, so every read is measured warm.

**Parity** (`parity.ts`) proves a rewritten RPC returns the same JSON as the
definition it replaces. Before the rewrite, add a case to `PARITY_CASES`
naming the migration that holds the old definition, plus argument sets that
cover the fixture. The set copies that definition verbatim, installs it as
`pg_temp.<fn>__legacy` and calls old and new for every member as viewer and
every argument set, on the H=90 point. It fails on any JSON difference, by
path. A rewrite that also changes a helper installs the helper's old
definition too (`helpers`). Some definitions were patched in place by a
later migration (`pg_get_functiondef` and replace) and have no verbatim copy
in any one migration. For those, save the live `pg_get_functiondef` text,
before the rewrite, as `apps/mobile/scripts/perf/groups/parity-definitions/<migration>.sql`
(named after the migration whose result it captures) and name it as
`parity-definitions/<migration>.sql`; it is never applied. The
`group_competition_week_summary` case also proves the helper itself: a
planted one-field change must be caught. A paged RPC's case walks every page
(`walk`): old and new each follow their own cursor to the end, so a moved
page boundary is a difference. A case may leave out a clock reading
(`ignoreKeys`).

Internal helpers readers share (item builders, session counts) are compared
the same way in `HELPER_PARITY_CASES`, old against new, as the table owner,
for every argument row the fixture holds. Before parity, after every
measured call, `PARITY_PLANT_STATEMENTS` un-shares the group's latest
completed session, leaves
facts the evaluator has not caught up with (a deleted set, a deleted
exercise, a moved set), and moves a session with records to another member's
start (its records then sort where their events do not say, tied with that
card), so both kinds of case cover them.

An RPC that writes sets `state` (SQL returning the rows it may change, with
generated ids and clock-timed columns left out) and `caller` (its worker's
role). Each call then runs in its own savepoint, old and new start from the
same rows, and the result, a refusal's error and the rows changed are compared.
`calls` lists exact viewer and argument pairs. `observe` names each live outcome and
`requires` lists those that must each occur, so a case whose calls all fail the
same way does not pass. A helper shared by several cases installs once.

**Publish parity** (`publish-parity.ts`) does the same for the comparison
publisher, a write: on its own unmeasured build of the H=90 point (rolled-back
runs leave dead rows), every `group_metric_eval_publish` call, in both
steady-state drains and the workout, first runs the old
definition (with the old helpers it calls) inside a savepoint that is rolled
back, then the live one, from the same state. Their results, rows written per
table, and the group's published rows and queue state must match; new event
ids compare by stream position. A delta job's old run gets the whole graph's
evaluation (its old source graph, scored by the same kernel), and only
completion, published rows and queue state are compared: the delta scores and
writes less by design. The run must compare at least one delta publication
(the workout's are deltas); the board property suite holds every path to the
full rebuild. A planted change to the old publisher must be
caught: its plant changes only a stored row. The old outer publisher is saved
without its calls to the dropped notification capture and digest objects
(the one saved definition that is not verbatim), so the notification rows it
used to write are the only difference.

## Tier 2 — `./boga test groups-perf-load`

A committed fixture, drained by the real `group-eval` Edge function. C
loggers (default 1, 5, 10) each push a set about every 90 s through the real
`sync_push`, so the real kick → group-eval → publish → notification-worker
path runs. Counters are `pg_stat_statements` deltas (the harness's own
statements tagged and excluded), `pg_stat_user_tables`, the WAL position,
pg_net responses and 250 ms `pg_stat_activity` lock-wait samples. It reports
enqueue → published latency (a set's `server_received_at` to its score row's
`evaluated_at`), wasted evaluations (requeued or failed), Edge responses that
outran pg_net's timeout, and retries.

Its idle window points the notification worker's Vault URL at the slot's
Kong, as hosted is configured, runs both sweeps on a 10-second schedule for a
few ticks, and scales them to their real schedules. The projected forced WAL
archives are the 2-minute windows of an hour holding a tick (one 16 MB segment
each under `archive_timeout = 2min`), times the share of ticks that advanced
the WAL position, sampled every 2 s. While pg_cron logs every run, every tick
writes WAL: `cron.log_run` is a server-start setting outside Supabase's
configurable Postgres settings.

## Reading a report

Each run writes `apps/mobile/artifacts/perf/groups/<run>/report.json` and
`summary.md`, and prints the summary. Compare counters, not durations; record
which `main` commit a baseline ran on, since a migration moves every number.
Rows and WAL repeat closely run to run; pages can move by a tenth as the
planner's statistics shift, so read a slope, not a single page count.
