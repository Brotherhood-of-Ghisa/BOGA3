# Challenge of the Week contract

> **Owns:** CoW intake, cutoff, aggregation and publication boundaries.
> **Status:** aggregation, intake, publication, typed readers and mobile flows implemented. **Load when:** changing CoW.

Product rules belong to [[groups.cow-metrics]], [[groups.cow-baseline]],
[[groups.cow-calendar]], [[groups.cow-participation]],
[[groups.cow-submissions]] and [[groups.cow-finality]]. This contract specifies
their implementation boundary, not new product choices.

## Existing boundaries

`apps/mobile/src/groups/cow-scoring.ts` aggregates authorized per-set group
projections. It imports only the competition representation; raw parsing,
load conversion, effort and 1RM stay in the existing scorer/kernel
([[set.performed]], [[set.eligibility]], [[1rm.formula]]).
If changing those, load [group-competition-contract.md](group-competition-contract.md).
Lifetime boards aggregate single sets under [[groups.medals]]. The existing
group worker also runs `cow-evaluation.ts`;
private Sync v2 payloads remain unchanged.

If changing lifecycle or endpoints, load [groups-contract.md](groups-contract.md)
for server-only group storage, role checks, OAuth denial, protocol-4 negotiation,
non-member/nonexistent equivalence and current disclosure. New RPCs use exact
allowlists rather than extending old exact response shapes. Group storage has
no owner column, direct client grants or FK into synced rows. No new sync
entity, service, certification action or notification is needed.

## Authoritative acceptance fence

The existing sync `server_received_at` is a pull-cursor timestamp:
`touch_server_received_at()` in
`supabase/migrations/20260525120000_sync_v2_clean_room.sql` uses transaction-start
`now()`. Queue generation, source tokens and published score tokens prove
freshness, not timely acceptance. None is a CoW receipt.

Use a **transaction-end intake seal**, taken after all accepted writes and
required deferred validations, using a fresh database wall clock. This is the
logical acceptance point, not request start, first row arrival, worker time
or an assumed commit timestamp. The seal and intake records commit with the
source transaction; rollback/rejection creates no receipt. If more relevant
writes occur after a seal, invalidate it and reseal after the last validation.
Never backdate receipt to an earlier dependency or transaction timestamp.

Serialize seals, membership/context captures and start/close barriers on
`pg_advisory_xact_lock(hashtextextended('group-cow:'||group_id,0))`, retained
through commit. Management takes its existing group row lock first, then this
fence before touching CoW rows. Seals take only the advisory fence, then CoW
rows in UUID order; they never wait on a group row. Barriers needing a group
row lock take it before the advisory too, never afterwards. Lifetime publication and
notification locks must remain compatible with private source commits. A barrier
waits for earlier holders; writes obtaining their final seal after the edge
cannot enter it. Closing records an immutable intake high-water mark, after
observing committed pre-edge holders. A transaction straddling the edge is
eligible only if its final validated seal precedes it; rejected transactions
and incomplete dependencies supply nothing. Failure-isolated capture must
persist an uncertainty marker if intake fails: retry or Finalizing, never
quietly publish an incomplete result. Personal sync must still commit.

Acceptance tests against Postgres must prove the seal/rollback/lock ordering,
including a request begun before end whose final dependency or lock acquisition
crosses end. The pure tests exercise the receipt contract only; they do not
prove transaction semantics, authorization or scheduler behavior.

## Retained input and version identity

Capture a minimal service-only per-source intake envelope, not a copy of a
workout graph: group/target, member/set identity, membership period, session
start/completion/eligibility, pinned comparison/scorer context, dependency
identity and authoritative receipt. Retain the scoring inputs needed by the
existing scorer until a fenced evaluation produces the coherent projection.
Private reading inputs stay within its existing private boundary and never
become CoW public payloads or caches.

An intake version changes only when a scoring/eligibility dependency changes:
set inputs/effort/state, session start/completion/deletion, source distribution,
share or link eligibility. Include the receipt at which completion or another
dependency makes the full contribution eligible. A numeric score equality
does not imply an identical version. Retries of the same dependency identity
retain the original version and receipt; unrelated writes create none.
Use an immutable positive safe-integer sequence to order versions sharing a
receipt. Duplicated input versions must have identical contents; conflicts
fail closed. Member/set identity deduplicates repeated blocks or links.

Retain the latest pre-start state per source **including non-counting
states**, then every relevant in-week source revision through finalization.
Never keep only positive winners. Worker coalescing may merge wakeups, not
erase additions, revisions or removals: the reducer derives Volume priority
from those transitions, including a removed set's previous counting state.
Retention is scoped to pending/active CoWs, not lifetime version history;
no intermediate aggregate-score history is needed. Do not compact in-week
transitions before final publication: the reducer accepts no saved aggregate
receipt checkpoint. After immutable final publication, transient intake can
be discarded under the audit policy. Later mutations cannot overwrite a
sealed boundary, even when scoring has not yet run.

## Server lifecycle and intake

`supabase/migrations/20261029204606_group_cow_lifecycle.sql` owns definitions,
calendar validation and RPCs. `group_create` has one defaulted zone argument:
old calls create an unset calendar; the typed client supplies its creator's
device zone. Existing summary payloads remain exact. Legacy calendars require
an explicit manager choice through the separate calendar RPCs. A zone is valid
when `pg_timezone_names` lists it outside `posix/` and `right/` and it is
`UTC` or `Area/Location`-shaped; the names the database listed when the
migration ran are recognised without reading that view, which only a name
outside them reaches; a name the tz data later drops stays recognised until a
migration regenerates the list.

Calendar, create, edit and cancel serialize on the existing group lock. Create
uses a caller-held UUID and immutable request identity; an identical authorized
retry resolves that identity before recalculating next week, including after
cancellation, rollover or a zone change. Edit/cancel retain the last successful
mutation identity and expected revision. Retries cannot undo a superseding
admin write. The same lock checks both local-week identity and UTC overlap.
A member's connected AI may also schedule an empty next-week CoW
([[agents.group-predictions]]), without the manager check and with its user as
creator; if changing that, load
[group-predictions-agent-contract.md](group-predictions-agent-contract.md).
Each local midnight is converted separately by `group_cow_bounds`.

`supabase/migrations/20261029205006_group_cow_intake.sql` owns capture. Source
triggers queue membership/admission groups without resolving child parents or
requiring a visible CoW. The seal takes the group-scoped advisory fence, then discovers its CoWs in a
fresh snapshot, including concurrent first definitions. It retains late receipts
for ended but unfinalized CoWs; the worker still applies each cutoff. The final pending event
follows the relevant `RI_` FK events; `sync_push`'s existing constraint drain
therefore closes dependencies before capture. An early forced drain is safe:
another relevant write deletes that transaction's earlier intake and reseals,
even after end. Other transactions' sealed versions remain untouched. A
definition transaction must finish its validated intake before start; failure
rolls back the admin mutation. Internal capture errors are sanitized before
returning to an admin: PostgreSQL row-error details may contain private source
inputs. Source-only capture failures remain isolated.

The source envelope's `eligible` means live source/link/definition only.
The worker must apply the existing performed/working scorer rules before
mapping it to `CoWSetVersion.eligible`; SQL mirrors no effort or load formula.
Share-ledger inserts/deletes are dependencies too: a repaired share gets its
own timely receipt even when a session's other change is only duration.

An active CoW reuses its matching, eligible completed source's stored private
reading context first, including an explicit missing context. First intake
reuses an existing group binding or captures the as-of context. A later
ordinary evaluator binding cannot change the CoW input or receipt while its
raw binding key stands. Before start the baseline candidates can still
refresh. Zero contribution canonicalizes the effective switch to Off, so an
irrelevant group toggle creates no scoring-context change.

Admission receipts retain candidate periods independently of mutable membership
timestamps. A first end and same-transaction source revisions share the final
seal instant; a new period never reopens the old one. Context versions retain
comparison/scorer/unit availability separately. Capture failures persist
SQLSTATE, transaction identity and known group/member scope without an FK or
group-lock acquisition. The worker must check CoW-specific, group/member and
applicable unscoped failure markers;
later successful input cannot reconstruct lost intermediate priority or
silently clear uncertainty.

Publication migrations `supabase/migrations/20261030062725_group_cow_publication.sql`
and `supabase/migrations/20261030064514_group_cow_readers.sql` extend the existing
worker. Claim freezes the roster, latest pre-start context and source checkpoint;
close records the source high-water mark. Prepare/publish both take the intake
fence. Publication checks claim, generation, exact source token and uncertainty,
then stores every metric atomically. An expired claim retries; failures retain
sanitized SQLSTATE and bounded backoff. Lost intermediate intake remains
Finalizing until an explicit evidence-based recovery; later success cannot repair it.
Final rows reject updates. The existing kick and sweep discover work without reads.

`cow-evaluation.ts` pins scorer 7 through `projectCompetitionRepetitionV7` and
`calculateRepetitionMetricCandidates`, independently of lifetime rebuilds. Before changing its arithmetic imports, retain a callable implementation
for every unfinished pinned version (load `docs/procedures/rule-upgrade.md`).
Original set/definition references remain service-only. A kg CoW hides every
figure while its group exercise counts bodyweight; otherwise disclosure asks
[[groups.kg-disclosure]] about a reference's definition, and an empty
identity hides nothing. Legacy receipts lacking definition identity keep their
versions and priority. Metadata enrichment alone never revises a receipt.

`apps/mobile/src/groups/cow-wire.ts` owns exact public result/calendar shapes;
`api.ts` remains the sole group RPC caller. Full metric pages stay online, with
opaque cursors bound to group, CoW/revision, metric and publication. Disclosure
keeps original places and supplies unavailable rows without unsafe values.
Apply tie disclosure under [[groups.cow-finality]].
`x-boga-group-shared-places: 1` opts into repeated places, all places 1–3 in
summaries and all winners in Stream. CoW cursors bind the projection mode.
Older clients read ordinal places and their original row limits.
The summary supplies all enabled metric podiums, displayed identity,
dates, units and finality. `group_cow_summary` selects the current UTC window,
including empty or unavailable; otherwise exactly the previous group week's
stored ready final, including valid empty, else explicit absence. Upcoming,
older, finalizing and terminal-unavailable outcomes cannot supply the fallback. Its cache pins account,
group, calendar week/revision, CoW/revision, publication and current policy.
It participates in account-wide disclosure retirement and expires at the server's
next selection edge, including offline; a rollover triggers a fresh read.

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

## Pure reducer

`scoreCoW` consumes the fixed roster, its first membership ends, immutable UTC
bounds, an exclusive live read fence and retained authorized set versions.
All time fields are exact epoch microseconds represented as safe integers;
convert PostgreSQL timestamps without a millisecond `Date` round-trip. Equal
microseconds fall back to canonical member UUID ordering, matching SQL `C`.
The IANA calendar is resolved by the server; this helper never guesses the
viewer zone or adds a fixed 168-hour duration. DST vectors supply 167/169-hour
Monday windows. Calendar validation and scheduling remain server work.

Each input state includes the already resolved `shared`, `completed`, `eligible`
flags and unit-tagged projections from `scoreCompetitionPerformance` or its
coherently published equivalent. `eligible` includes live source/link,
fixed group effort and applicable bound-context requirements. Missing metric
projections are omitted, not replaced with zero. This trusted service adapter
is responsible for dependency closure and access checks; boolean inputs cannot
establish either. It scores baseline inputs under the context bound at start,
not historical rules. Mixed contexts or units are errors.

For each member the reducer resolves latest baseline states strictly before
start and latest weekly states strictly before the earlier of read fence,
end or membership end. It then applies eligibility. Weekly receipts must also
be at/after start; pre-start uploads of future-dated performances cannot enter.
Rows after the member's cutoff are ignored before context validation. Start
baseline state remains frozen even when its source changes during the week.

The reducer selects best 1RM, sums Volume and computes
`(weekly / baseline - 1) × 100` under [[groups.cow-baseline]]. It never rounds.
Winning-set receipt orders equal 1RM/improvement scores in the worker output.
A counting Volume addition, revision or removal advances its aggregate receipt.
The publisher assigns shared places under [[groups.cow-submissions]] after
validating that output. The migration opts in weeks whose start is still ahead;
each CoW stores its ranking rule independently of its pinned scorer. Zero/nonpositive attained scores are omitted; invalid per-set metrics,
overflowing sums or percentages mark only that member/metric unavailable.
Its output is service-only: the public encoder must separately apply current
disclosure, units and allowlists. Do not expose receipt, dependency or private
scoring context just because the reducer carries it.

## Start, closure and reads

The start barrier binds the eligible comparison revision, scorer version and
unit context, the actual starting roster and the baseline source checkpoint.
A delayed worker uses sealed start state, never today's membership or rules.
An archive or scoring-context change accepted inside the stored weekly bounds
sets terminal unavailability, even if later reversed. A change at/after end
does not affect that outcome. Record the first such change, not merely the
latest revision. Source corrections remain intake changes, not rules changes.

The existing group evaluator's kick/sweep discovers starts and ends without
app activity. Closing seals all participants and metrics together. Drain every
accepted dependency version up to the close high-water mark under the pinned
scorer; fence generation/context, then atomically insert the immutable final
outcome, including empty or unavailable. A crash or stale claim retries; it
cannot replace an existing final. Processing failure is retryable Finalizing,
distinct from terminal context unavailability. Read paths must not finalize
from mutable workouts or expose a partial evaluator pass as final.

Final readers use stored results under [[groups.cow-finality]], checking
current access and disclosure on each read. Suppression never renumbers or
promotes a new winner. API/cache history stores only allowlisted safe figures;
paired endpoint tests must prevent reconstruction of suppressed kg values
from totals, baselines or other sessions. Do not reinterpret stored finals
through this reducer under later rules.

## Stream lifecycle

The CoW after-write trigger appends to `group_events` on scheduling, meaningful
edits, cancellation, start, cutoff and final publication in the same transaction
as the transition. Cutoff emits a Finalizing card, and publication emits a
separate outcome ([[groups.cow-finality]]). Source-only generation updates emit
nothing. Payloads hold published definition snapshots,
edit before-values and a final publication reference; no scores, receipts or
private context. A partial unique index pins challenge/event/revision.
Emitting workers lock the group FK row before the intake fence, matching
management and avoiding event-insert lock inversion.

Capture is forward-only: existing scheduled definitions can produce their next
edit, cancellation or worker barrier; already sealed barriers/finals gain no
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

`apps/mobile/__tests__/groups-cow-scoring.test.ts` proves aggregation, signed
improvement, latest-state selection, inclusive start/exclusive cutoff,
membership crossing, normalized units, duplicate retries, corrected equal
scores, removal receipts, precision, finite-result isolation and supplied DST
windows. It deliberately asserts no server authorization or durable-finality
claim. Backend lifecycle/publication tests must separately prove actual
calendar computation, roster capture, intake sealing/uncertainty, worker
backlog/crash recovery, immutable snapshots and current disclosure.
