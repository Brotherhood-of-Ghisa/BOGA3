# Group competition representation

> **Status:** implemented and live. Protocol 4 is the only group
> representation: hosted activation ran on 2026-10-05, and the pending
> protocol-3 server, its readers and the activation step are removed. A fresh
> installation is protocol 4.

Owns competitive metric meanings, the protocol-4 public boundary and the
history the protocol-3 era left. Authorization,
queues, coherent publication and current certification storage remain in
[groups-contract.md](groups-contract.md), private kg arithmetic in
[training-metrics-contract.md](training-metrics-contract.md) and dated readings in
[bodyweight-load-contract.md](bodyweight-load-contract.md).

## 1. Metric meaning

Positive **group** contribution identifies a bodyweight exercise. Names,
personal preferences and personal contributions do not. Only group On plus
positive contribution selects normalized competition; Off or zero is ordinary
and never resolves private readings.

The human accepted effective estimated 1RM divided by dated B, retained the
group switch and chose ordinary Volume/1RM Off. The executing agent selected
best single-set Volume under the user's standing autonomous instruction, recorded
on 2026-10-05. This is a delegated decision, not a new explicit human answer.
A session-total ranking was rejected because it would require a different
witness/aggregation window; personal session Volume records keep their contract.

| Metric key | Ordinary unit / value | Normalized unit / value |
| --- | --- | --- |
| `volume` | `kg_reps`: physical total external load × reps, independent of target mode | `percent_bw_reps`: 100 × effective physical total-load set volume / B |
| `e1rm` (default) | `kg`: ordinary source 1RM converted to group target mode | `percent_bw`: 100 × effective physical total-load estimated 1RM / B |
| `seconds` | `seconds`: confirmed Hold duration | Same duration; no bodyweight dependency |

[[groups.hold-ranking]] governs Hold comparisons. A Seconds default selects
the timed domain; crossing into or out of it retires the current revision and
rebuilds, while Volume/1RM default changes keep their revision. No private reading
is resolved or bound for Seconds. Weight remains subject to current disclosure.
Rollout: support SQL, deploy `group-eval` rules 9 and `notification-worker`, kick
evaluation, apply recompute SQL, then release the app.

New comparisons default to 1RM. The cutover turned a legacy Weight default
into Volume on a new revision; an existing 1RM default stayed 1RM. Retired
rule defaults and their historic Weight values stay unchanged.

Public labels are Volume / 1RM; unit labels follow [[copy.no-weight-unit]]. There is no
raw Weight, reps board or absolute bodyweight alternative in protocol 4. Raw
workout values stay kg; percentages never replace them or occupy a kg field.
The normalized numerator uses `estimatedTotalOneRepMaxKg`, not the personal
added-load display `estimatedOneRepMaxKg` after subtracting the bodyweight part.
Stored scores and ordering retain that numerator. Public 1RM display follows
[[1rm.added-load-display]] through the opt-in reader projection below.

`scoreCompetitionPerformance` uses the existing parser/load/Wathan kernel.
For repetition scores, source per-side external kg is doubled once; normalized
scoring then adds c×B. Both metrics divide by the same valid as-of B used in that addition.
The physical total-load representation makes target distribution cancel: an
alternative target-per-side numerator and B/2 would give the same percentage.
Changing source mode can change physical load; changing only the target mode
changes ordinary 1RM units, never total Volume or normalized percentages. Never divide a per-side
numerator by whole-body B. Missing/invalid applicable B omits both normalized
metrics, with no zero or kg fallback. Unweighted performed sets with positive
contribution can rank; zero ordinary projections do not.

Each member's board entry is their best qualifying **single set**, independently
for each metric and Certified/All. Qualifying means live shared/linked/performed,
valid parsed measurement and Weight, working under the shared group effort rule, eligible
under that scope and positive finite score. The pure scorer also computes
nonworking performed projections for audit validation; the publisher applies
working/counting. A Volume witness covers that set's performance, never
other sets or a session total.

If changing weekly aggregates, load [group-cow-contract.md](group-cow-contract.md):
[[groups.cow-metrics]] leaves these lifetime boards unchanged. A kg CoW hides every figure
while its group exercise counts bodyweight; otherwise a row asks the §2 rule
about its stored source definition.

Keep finite unrounded kernel values through publication/ranking. Display
rounding is presentation only; values are never quantized for ranking.
Per-member ties use achieved instant, exercise order, set order, set-created
instant and binary set ID. With `x-boga-group-shared-places: 1`, board reads use
[[groups.medals]] for places and retain achieved instant then member UUID for
stable row ordering and pagination. Older clients receive ordinal places.
Record and lead-change attribution use the existing achieved order. History
retains original metric/unit/revision; old kg
Weight values are historical Weight, never relabeled Volume or percentage.

## 2. Public boundary

Protocol-4 score identity is a discriminated `(metric, value, unit)`; unit must
match the current group rules. Board envelopes bind rules revision, metric,
scope, state and cursor. Rebuilding is empty, without old/new mixed rows.
`competition-wire.ts` and its exact allowlist guards own the concrete board,
performed-set and certification shapes. Unknown nested fields fail decoding.

**Incognito blocks.** Both session builders exclude private sources before
joining sets. With `x-boga-group-incognito: 1`, the current builder merges
published cards by block order for Watch, detail and stream. Cards have
`visibility` (incognito), `size` (short, medium or tall) and `variant`
(integer 0–255). Only with `x-boga-group-incognito-names: 1` and
`share_incognito_name` can the builder add `name` from the session exercise.
Reject any other field. Membership and the active Watch lease still govern
reads. Pre-Incognito readers omit the blocks. Session and stream cache keys
use `incognito-v2`. Skip cards in disclosure tracking and never cache live Watch.

Only the evaluator receives separate private sizing rows. Use the confirmed
performance rule from [[exercise.incognito]]. Publish bands atomically with
the matching job generation into `group_incognito_blocks`, inaccessible to
clients. Draw a variant only for first publication. Retain it at zero with
a null size and suppress deleted blocks immediately. Keep the last published
band while work is pending. Never derive a fallback from raw rows.

Normalized performed-set context contains source/session/set identity, reps,
performed state, source distribution, achieved instant and ordering. Opt-in
`x-boga-group-set-metrics: 1` responses add an exact nullable
`normalized_metrics` object, shown as `%BW` for load, 1RM and Volume
and never mixed into absolute totals; absent capability
keeps legacy shapes. Updated clients accept both exact shapes and evict prior
cache generations. Its fields are `added_load_percent_bw`, `e1rm_percent_bw` and
`volume_percent_bw_reps`, nullable finite nonnegative numbers. The private display
helper reads current published per-set scores, including nonworking projections;
it neither resolves readings nor changes scores, rules versions or audits.
Additional load is normalized Volume / reps minus the group's contribution
percentage, floored at zero for floating-point cancellation. Queued rebuilds,
source mismatches and ambiguous multi-group session projections return null;
old event performances never receive a changed source's projection. It has no
raw added-load kg, kg volume, effective absolute 1RM, private reading ID/date/kg/
provenance, dependency digest or original absolute audit. Ordinary context may
include logged Weight. Public certification state retains ID, witness, time,
observed revision and generic terminal state; immutable observed values and
private pins stay server-side. A score's `write_token` is random, server-issued
and fenced by revision/source generation, never the reading-dependent hash.
Old fingerprint fields cannot be renamed into this token without changing their
origin. Cursor/token expiry or mismatch must reject a stale write.

`x-boga-group-added-load: 1` adds nullable `added_e1rm_percent_bw` to normalized
1RM board rows, historical values, set metrics and CoW rows. It subtracts the
original rules revision's contribution (a holder's own revision where present),
or CoW's frozen start contribution, without rewriting scores, rankings or audits.
Legacy requests keep their exact shapes. Updated readers accept both and show
unavailable when this projection is absent; zero remains numeric. Disposable
cache generation 8 retires earlier displays.

Duration-aware session detail v2 and stream v6 expose set mode, seconds and a
current performed fact. Earlier endpoints retain exact legacy shapes. A hidden-kg
hold displays only seconds, validated by a matching rules-8 set fingerprint;
pending evaluation fails closed. [[groups.hold-ranking]] enables Seconds scores
and certification. Cache generation 10 retires earlier group projections.
`x-boga-group-seconds: 1` opts into timed competitive shapes. After membership
checks, clients without it receive `UPDATE_REQUIRED` for groups with any retained
Seconds revision, including after archive or switching back to repetitions.
CoWs read the shared repetition scores under their pinned comparison and
scorer context. Timed sets remain ineligible for CoW.

Group repetition session rows implement [[set.row-figures]] with public added-load Weight
and the added 1RM projection; Volume remains total work. Unit labels follow
[[copy.no-weight-unit]].

**Disclosure** is [[groups.kg-disclosure]], decided per member exercise in
one group by `group_competition_redacts_exercise`. The same answer hides a
member's absolute scores, events and CoW rows on an ordinary board. Every group route applies
the rule on each read, including old history, retired/archived revisions and
View full session; historic Off rules never bypass it. Suppress session/week
absolute totals if they would recover a hidden contribution by subtracting
remaining sets. Counts, dates, reps,
duration and permitted ordinary exercise context stay public. A protocol-4
full-session read/cache binds one authorized group.
No cross-endpoint join in the same enabled group may recover an absolute
counterpart the current setup hides. Frozen former-member/archived entries with an incompatible unit or
disallowed absolute score are omitted from the current board with generic
unavailable state; preserve their server audit and authorized safe history. Do
not rescore an inactive source merely to invent a display value or mix units. Owner-private workouts/coaching keep their authorized kg access.

Ordinary Off/zero sharing remains intentional. Previously seen Off kg, equivalent
scores in another group or external plate knowledge can be correlated with a
later percentage to infer B, as can a kept percentage beside the kg a
member's own re-point or set move shows. This contract promises private reading
non-disclosure and safe enabled responses, not protection from cross-mode,
cross-group or external inference. Cache eviction cannot erase values seen.

## 3. Witness migration and corrections

A witness attests the logged performance; a score is a current projection.
Rule changes, including metric/unit migration, preserve unchanged-set IDs,
witness/time and immutable original audit. Temporary rules-only ineligibility
keeps an active witness without a Certified entry; eligibility restores it.

For the source-entry boundary in [[groups.certification]], existing witnesses
start at private generation zero. Accepted source-mode writes advance a private
generation and eagerly end affected witnesses, including inactive comparisons.
Readers and reconciliation enforce that binding if eager termination fails.
Score publication binds the trusted graph generation; certify locks the source
row and rejects a score from an older generation. These markers never enter
public payloads or alter arithmetic, record fingerprints or original audits.

A set's reading context is bound when an enabled positive comparison first
scores it: the valid reading selected as of its session start, or none. The
binding stands while the set's raw values and session start are unchanged:
adding, editing, deleting or restoring a reading queues no evaluation and never
rescores a published set, moves a record or ends a witness. An edit of the set
or its session start binds again at its next score; a set bound with no
applicable reading has no normalized score until then. Off/zero comparisons
never resolve or bind a reading. A witness is the set's
([[groups.certification]]): ending any of its projections ends it.

A certificate made ineligible solely by rules (no reading bound to its set)
stays active and counts again if the rules return. Public state/copy
is generic “Certification ended”/“Score unavailable”, never a private reason.
Raw set corrections/deletions and manual withdrawal/cancellation keep their
existing terminal lifecycle.

Protocol-3 witnesses stay history. An active 1RM witness kept its public ID as
a 1RM projection with its original kg audit. A raw Weight witness supplies a
Volume projection only after the publisher validates the same observed raw
set, kg, reps, status and source identities: single-set Volume derives from
exactly that witnessed performance. That projection is a distinct row aliased
to the original public witness ID, never an overwrite or relabel of its Weight
audit, with a server-side provenance link to the original witness. A dependent
Volume projection binds B on its first applicable activation without asserting
the witness verified it. Ended witnesses supply no active projection; pending
corrections are never blessed with today's reading. A legacy kg certification is
imported the same way while its comparison is live and its member active;
archived and departed ones wait for unarchive or rejoin.

Several witnesses of one set were merged as [[groups.certification]] records
(ended ones keep their audit), and every surviving witness gained a
projection on each current score it lacked. Preserve original raw legacy rows and ended audit
throughout. Certifications are metric projections of a witnessed single set,
not aggregate attestations.

## 4. Server surface

Every competitive read and write is a `group_competition_*` RPC decoded by the
client's exact guards; the membership and settings RPCs are the only others.
Every group RPC requires the exact `x-boga-group-contract: 4` header before
source data access: missing, malformed or other versions get `UPDATE_REQUIRED`.
The header is version negotiation, never authorization or an exemption from
server redaction. Outsider, nonexistent and deleted groups stay
indistinguishable; anonymous callers have no execute grant on competition
RPCs. Private helpers have no client or service execute grants.

`group_competition_contract(group)` checks app user, OAuth denial and active
membership and returns protocol/unit/cache metadata. Its `activation_state` is
always `active`; the shape is frozen, though no client reads it. Minimum
client capability is contract 4 plus cache generation 5; private Sync v2
protocols are separate. No bodyweight or performance read, Sync v2 entity,
snapshot, reading schema or stored achievement belongs to it.

The worker evaluates protocol-4 graphs with the shared competition scorer
(`competition-evaluation.ts`): the whole source graph, or a job's partial
graph of the sets its delta changed (groups contract, Evaluator), scored set
by set exactly as the whole graph scores them. SQL checks the evaluation
contract, claim/generation, revision and the source token of the graph it
rebuilds under the locks before publishing unrounded scores in one
transaction, and applies only the members that graph holds; it writes no notification rows (completion
summaries read current boards when sent: load
[notification-delivery-contract.md](notification-delivery-contract.md) if changing them). Previous ordinary winners are rescored
by the same kernel using current source modes, as comparison baselines only;
their raw snapshots and immutable audits stay intact. Group reads take no lock on the `groups` row,
a deliberate performance choice: a read waits for no publisher, rule change or management call, and none waits for it.
The cost: a read of several statements may mix board rows from either side of a concurrent publication, or
authorization and disclosure from either side of a policy change; every statement still reads one rules
revision, and the next read agrees. Mutating RPCs keep their locks. Publication writes
only the score rows whose values changed (disk IO): a random score token changes
when its score does and an unchanged score keeps it; certify also refreshes the
live source fingerprint.

Readers apply the §2 rule per row. It reads only the group, the live link and
the two contributions (key lookups), so no reader keeps an answer cache.
Unrelated ordinary session context keeps its logged kg. Historical values
preserve original units and carry `unavailable` with null value when current
disclosure suppresses them. Full-session and week totals contain no absolute
volume field that could recover a hidden contribution.

The stream page takes, per kind, the first `limit + 1` items after the
cursor and merges them. Session cards are selected by their item's
`sort_at_ms`, the session trigger's copy of `started_at`; their position is
the live `started_at`. A failed trigger leaves the copy stale, and paging can
then skip that card on every page until the session's next accepted write. Records sort at their
session's live start, which their item does not hold, so they are ranked
whole.

`group_competition_records_history` is a board's records log, newest first by
event sequence, over every protocol-4 revision (protocol-3 history stays with
`group_competition_history`): All lists non-voided `record` events naming the
board's metric, each with its stream record and the member's previous best on
that metric, plus All lead changes a link, unlink or void made (no record explains
them); Certified lists Certified lead changes that have a leader. Both
include rules changes. The cursor binds group, exercise, metric and scope;
disclosure is the stream's own helpers.

Record stream (`group_competition_stream_v2`) gives each record its `record`: its
set, and per board the previous #1 (holder and set, or own prior value). `_v4`
adds the boards taken #1 (`GR`) and the rest PRs (client rules in
`apps/mobile/src/groups/record-boards.ts`); `_v5` gives each withdrawal its
voided record (`withdrawn`, or null). Session records
(`group_competition_session_records`, beside the session detail; exact readers
reject new keys) return one shared session's non-voided records as stream
events, each with the All board's current leader (`leads` while its own set
holds #1; none for an earlier revision). The app shows them once the session
completes; there is no Volume board.

Kernel upgrades rescore live comparisons silently, preserving immutable record
and certification audits and advancing private record baselines. Personal facts,
evaluator rules and coaching revisions must advance; device cache generation 7
evicts old projections. When deploying the total-load upgrade, follow the
[rule-upgrade procedure](../../procedures/rule-upgrade.md): apply rule-refresh SQL,
deploy the updated evaluator and coaching functions, kick the evaluator once,
then apply recompute-only SQL before the app release. Live comparisons reject
that migration until evaluator rules 7 have run.

First binding requires a valid selected reading. Volume aliases carry null
observed Volume audit and an explicit witness reference; original audit stays
at the root. Terminal aliases are never imported again. Frozen 1RM entries the
cutover preserved keep exact saved values and their original membership
period; incompatible units or dependency states were omitted, never
rescored.

## 5. Hosted changes

A hosted deploy of competition SQL or the worker needs the operator's explicit
authority. Preserve Vault secrets, queued jobs and immutable audit. Repair
forward on failure; never restore a removed reader or relabel history. Local
gates do not authorize hosted deployment or substitute for human flow
acceptance.
