# Challenge of the Week contract

> **Owns:** CoW cutoff, aggregation, publication and reader boundaries.
> **Load when:** changing CoW.

Product rules belong to [[groups.cow-metrics]], [[groups.cow-baseline]],
[[groups.cow-calendar]], [[groups.cow-participation]], [[groups.cow-submissions]]
and [[groups.cow-finality]]. For group access and protocol rules, load
[groups-contract.md](groups-contract.md). For scorer changes, load
[group-competition-contract.md](group-competition-contract.md).

## Upload cutoff and retained inputs

The server assigns `server_received_at` when it reserves the account's write
stamp. The CoW window includes start and excludes end. An upload waiting for
the account lock can miss the window. The upload must commit and the set
must belong to a completed session that started in the same window. The
session, block, share and link must qualify by the end of the window or the
member's first membership end, whichever comes first. Future-dated sets
uploaded before the start cannot enter. Worker and device clocks assign no
submission priority.

The ordinary group evaluator publishes the only per-set scores. Both full
rebuilds and delta publications retain scorer provenance and sparse arithmetic
exceptions for the rows they replace. The CoW joins
those scores to the current source identity, receipt, working-set fact and
share. Incognito, stale and noncounting scores cannot enter. The live query
uses the comparison, revision and session-start index range for the week.
The upload transaction does no CoW work.

The projection is replaceable until final publication. A later edit can
supersede a timely contribution before the close job reads it. A replacement
uploaded after cutoff cannot itself count. A published final is immutable.
Earlier ordinal weeks order equal scores using the retained winning or counting
receipts and member UUID. Shared-place weeks give equal scores the same place.

## Start and close jobs

The existing group-eval kick and sweep advance due CoWs and Meets after
publishing comparison scores. The start job fixes the roster using membership
periods at the stored start instant. It pins the most recent pre-start
comparison, scorer and units and freezes the best available qualifying
pre-week 1RM per member, with its disclosure references. A later historical
upload or correction cannot add to that baseline. The baseline scan runs once.

Group management records effective context changes at its deferred commit
check. A global history records shared scorer activations and lets scheduling
and a rollout run concurrently. An unavailable start context or a context
change inside the window makes the outcome unavailable even after reversal.
Changes from the end instant onward have no effect on context finality.
Group calculations happen in the common scorer under the pinned revision.
CoW sums Volume, picks the best 1RM and calculates improvement from the
frozen baseline under [[groups.cow-metrics]] and [[groups.cow-baseline]].
Finalization uses available publications of the pinned revision, including the
published-score limits in [[groups.cow-participation]] and [[groups.cow-finality]].

After end, reads show Finalizing until the worker stores a result. In-flight
owner uploads and queued score work defer a ready outcome. Each worker call takes the
group lock and processes one due event. Failure rolls its work back and backs
off. A ready final stores every enabled metric, source disclosure references
and one publication ID atomically. Empty ready, unavailable and retryable
Finalizing states are distinct.

The shared-score migration switches unfinished weeks on deployment, reusing
an existing pinned context and roster and recomputing from the shared scores.
Finalized CoWs keep their stored payloads and references. When changing the
shared scorer, load [rule-upgrade.md](../../procedures/rule-upgrade.md). Apply the migration
and redeploy `group-eval` in the same hosted rollout.

## Readers and disclosure

`apps/mobile/src/groups/cow-wire.ts` owns the exact result and calendar shapes.
The app reads them through `api.ts`. Each live read calculates a publication ID
from its result projection. Full metric page cursors bind group, CoW, revision,
metric and publication. Final reads use the stored publication ID.

Readers apply current disclosure to the original source identities. They
preserve places when hiding unsafe figures, including tied figures that would
reveal them. No receipt, private context, or reference enters the wire. See
[[groups.kg-disclosure]] and [[groups.cow-finality]].

`group_cow_summary` selects the current window, including empty or unavailable.
Its fallback is exactly the previous week's stored ready final, including a
valid empty final. Other outcomes return absence. The bounded summary cache
binds account, group, calendar, CoW, publication and disclosure policy and
expires at the next server selection edge, including offline.

## Mobile reads and writes

The Groups tab's CoWs page shows independent metric podiums; group management
shows none. Today uses `components/today/group-cow-summary.tsx`: one CoW
card under the week board with `‹ ›` around the dates to step between this
week and last week, including weeks that show `No CoW`. A challenge shows its
exercise link and, when ready, its 1RM podium (else its first metric's).
The separate `group_cow_previous_summary`
reader selects exactly the previous group week, retaining finalizing/unavailable
states; only ready finals supply winners. Suppressed rank one never promotes
another member. Both views have separate scoped, expiring summary cache aliases;
Today hides a previous read from a different week/calendar revision.
Loading and errors remain explicit. The CoWs tab and standalone browser share `components/groups/group-cows-page.tsx`.
The browser refreshes its online list/calendar at summary selection edges.
Full standings/history use online pages; only the bounded summary is cached.
Unavailable/unranked rows never infer participation or baseline reasons absent
from the wire. Final labels require server finality, never elapsed device time.

`use-cow-editor.ts` retains choices across refresh/return paths, validates active
comparisons, pins edit revisions and refuses offline writes. Creation retains one
request UUID. An uncertain outcome disables another publish until an exact-ID
status read and authoritative slot/calendar refresh resolve it. Existing group
Edit owns IANA-zone setup, entered from group management under
[[groups.cow-calendar]]. Management reads the current calendar on focus; CoW
previews retain their published zone. Scheduling shows an unset state without
a setup action and cannot publish until the calendar is set; it has no date picker.

## Stream lifecycle

The CoW after-write trigger appends to `group_events` on scheduling, meaningful
edits, cancellation, start, cutoff and final publication in the same transaction
as the transition. Cutoff emits a Finalizing card, and publication emits a
separate outcome ([[groups.cow-finality]]). Payloads hold published definition snapshots,
edit before-values and a final publication reference; no scores, receipts or
private context. A partial unique index pins challenge/event/revision.
Workers lock the group row before the CoW row, matching management.

Capture is forward-only: existing scheduled definitions can produce their next
edit, cancellation or worker barrier; completed transitions and finals gain no
invented history. Started/Ended use stored boundaries, finals their publication
time. CoW keys are twenty-digit padded ledger sequences, preserving causal
order inside a display millisecond under the existing SQL/client sort.

The app opts into `group_competition_stream_v5` (v3 plus each record's #1
boards and each withdrawal's record, `groups-contract.md`); older readers stay unchanged.
Its opaque cursor has a distinct binding. The new page projects final winners
through the existing CoW reader, checking current disclosure every time.
Stream cache keys add a reader suffix (`withdrawn-records-v1`); nested results observe current policy
and participate in account-wide projection retirement. Cards link the exact
challenge, including cancelled definitions, rather than the current summary.

## Verification ownership

The real local evaluator and database fixtures cover upload cutoff, calendar,
roster, scoring parity, publication, authorization and disclosure.
The `groups-perf` read-path fixture plants an active challenge and checks the
live results and summary against page and history-growth budgets.
