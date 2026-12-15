# Groups Contract

> **Owns:** the group domain's rules — share ledger, stream, evaluator, boards,
> certification, comparisons, RPC conventions, mobile client boundary.
> **Not here:** what the code states (columns, SQL, wire shapes, messages,
> tests). **Load when:** changing group tables, triggers or RPCs,
> `supabase/functions/group-eval/`, or `apps/mobile/src/groups/`.

| If you need… | Source |
| --- | --- |
| Tables, constraints, grants, function bodies | the group migrations in `supabase/migrations/` |
| Wire shapes | `apps/mobile/src/groups/types.ts`, `competition-wire.ts` |
| Protocol-4 metrics, units, disclosure, history (changing competition scoring or readers) | [group-competition-contract.md](group-competition-contract.md) |
| CoW intake, publication and readers (changing CoW) | [group-cow-contract.md](group-cow-contract.md) |
| Meet storage, linking, scoring and readers (changing meets) | [group-meet-contract.md](group-meet-contract.md) |
| Prediction market rules and agent bets (changing predictions) | [group-predictions-contract.md](group-predictions-contract.md) |
| Agent prediction reads and the AI-scheduled CoW (changing those) | [group-predictions-agent-contract.md](group-predictions-agent-contract.md) |
| Bodyweight policy and privacy (changing group bodyweight scoring) | [bodyweight-load-contract.md](bodyweight-load-contract.md) |
| Authorization baseline | `docs/specs/10-api-authn-authz-guidelines.md` rules 15–19 |
| Routes, screens, wording (changing group UI) | `docs/specs/ui/group-screens.md`, `docs/product/copy.md`, the group components (`apps/mobile/components/groups/`) |
| Performed / working / parsing rules | [training-metrics-contract.md](training-metrics-contract.md) |
| Diagnostics triage and repair | `RUNBOOK.md` |
| Lanes and what they prove | spec `06`; the `supabase/tests/groups-*.sh` and flow headers |

## Design

The group record is a server-side **share ledger**, `group_session_shares`,
written by a trigger on `app_public.sessions` when a member's session arrives
through `sync_push`. Nothing is copied (the one accepted exception, meet
snapshots, is in [group-meet-contract.md](group-meet-contract.md)): group reads
read through to the member's own live Sync v2 rows. So the group owns a permanent record that
nothing recomputes from membership; sessions update until complete; edits,
deletes and undeletes flow through; membership at logging time decides; and
personal sync never changes (no second push path; triggers failure-isolated).

The stream is one persistent table, `group_events`. All access goes through
`SECURITY DEFINER` RPCs. Devices pull into a disposable cache; there is no
Realtime. `group-eval` normalizes shared sets with the app's
TS and materializes the boards.

Rejected: per-group session copies or client-pushed projections (duplicated
state), membership-window reads (no durable share), synced group rows
(per-owner LWW), an Edge API (authorization belongs in the database).

## Server rules

1. **No `owner_user_id` column**: the drift checker treats any `app_public`
   table with one as a Sync v2 entity.
2. **No FK into Sync v2 tables**: readers inner-join live rows, so rows left by
   a hard delete (`dev_wipe_my_data`, account deletion) are invisible.
3. RLS on, no policies, nothing granted to `anon`/`authenticated`.
4. CHECKs are allowed (the server is the only writer). Group timestamps are
   `timestamptz`; session times stay epoch-ms `bigint`.

Membership is **periods**: at most one active per person and one active owner;
a rejoin inserts a new `member` period; ended periods never reopen. An invite
is one multi-use, non-expiring code per group; regenerating replaces it.

**Failure isolation.** Every group trigger on Sync v2 tables and each certification
enqueue runs in its own `begin … exception` block. A failure writes one sanitized `public.app_logs` row (ids
and `sqlstate`, never `SQLERRM`, which echoes row values) and returns
normally: `sync_push` always commits.

**Incognito.** [[exercise.incognito]] preserves session sharing. For evaluator,
projection and cache changes, load section 2 of
[group-competition-contract.md](group-competition-contract.md). All group
calculations start from ordinary blocks, including independent CoW receipts,
meet snapshots and notification comparisons.

**Share rule.** A member's session belongs to group G iff its `started_at`
falls inside one of the member's periods of G (`joined_at <= started <
coalesce(ended_at, ∞)`) and G is not soft-deleted. A session logged offline
before joining is never shared; one started as a member but synced after
leaving is.

- Shares are additive: leaving, a `started_at` edit or a tombstone never
  deletes one; reads skip tombstones.
- The trigger fires on every accepted write (not an LWW no-op), so a missed
  share appears on the next one; a failure on a session's last write never
  self-heals.
- `started_at` is client-authored: a member steers only their own sessions
  into groups they belong or belonged to. Accepted.

**Stream.** One `group_events` row per item, written once and never deleted
(except provisional retraction, under Boards). `lead_change` rows are board
history, never stream items. Session items come from a trigger that runs after
the share trigger (same-event triggers fire in name order); card content,
position (live `started_at`) and visibility are read live. Membership items
commit with the period change (not isolated) at a fixed position: a writer that
edits `joined_at` or reopens a period must move the item.
`group_events_backfill()` inserts missing session/membership items.
CoW lifecycle uses a dedicated Stream family; load
[group-cow-contract.md](group-cow-contract.md) when changing its capture/readers.
Meet items (kind `meet`) are owned by
[group-meet-contract.md](group-meet-contract.md); load it when changing them.

**Exercise libraries.** [[library.exercise-scope]] owns adoption and scoring
eligibility. Shared snapshots emit `shared_exercise` Stream events. The
legacy projection masks the comparison ID. The library reader exposes the
related comparison and uses the fact’s permissions for soft-deleted entries.
Links remain the member's Sync v2 entity
`exercise_group_links`.

**Votes and clips.** [[library.exercise-vote]] and [[library.technique-videos]]
own the user-facing rules. Each library uses scoped membership tallies and
the same disposable cache model. Clip targets have separate foreign keys for
Group and Shared exercises.

## Authorization

Spec 10 rules 15–19 own the model. Also: execute is granted to `anon` so
the function raises `AUTH_REQUIRED` instead of PostgREST's 42501; every
mutating RPC locks the `groups` row `FOR UPDATE` before role checks,
serializing role changes, transfers, removals and leaves; publishers take `FOR
NO KEY UPDATE` and reads `KEY SHARE`: reads wait for mutating RPCs, not publishers,
and see a mid-read publication in later statements only. Create and join need a username (`USERNAME_REQUIRED`); the owner cannot
leave (`OWNER_MUST_TRANSFER`) and becomes admin on transfer. Admins invite, edit, manage group exercises,
remove members and cancel certifications.

## RPC conventions

`POST /rest/v1/rpc/<name>`, `Content-Profile: app_public`, `p_*` args, `jsonb`
result. Errors: `raise exception '<TOKEN>: <message>' using errcode =
'P0001'`; the client matches the prefix. Tokens: `AUTH_REQUIRED`,
`AGENT_FORBIDDEN`, `NOT_FOUND` (non-member ≡ nonexistent, byte-identical
bodies), `FORBIDDEN` (role), `VALIDATION`, `USERNAME_REQUIRED`,
`INVITE_INVALID`, `OWNER_MUST_TRANSFER`, `DUPLICATE` (that item already
exists), `CONFLICT` (state moved: refresh and
retry), `UPDATE_REQUIRED` (client contract too old). Client-only: `NETWORK`,
`INTERNAL`.

- **Check order:** auth, agent, membership, role, input, target. A non-member
  sending bad input gets `NOT_FOUND`.
- **Cursors** are keyset, sent back verbatim (`next_cursor`); malformed is
  `VALIDATION`, JSON `null` is none. Keys compare in `"C"` collation, the same
  in SQL and TS.
- **Raw sets:** shared session reads keep synced set shapes. For another
  member's active workout, only an uncached Watch lease returns sets and
  provisional record detail ([[notifications.workout-watch]]). Ordinary
  leaderboard reads retain ranked evidence.
- **Stream** order: `sort_at_ms desc, kind, key desc`. A late sync sorts at
  its `started_at`; a record sorts at its session's start, just above the card.
  The All stream (`p_group_id` null) is server-only; the app reads one group.

Membership and settings RPCs, and protocol 4
(`group_competition_*`, owned by the competition contract) for everything
competitive. Every group RPC requires the `x-boga-group-contract: 4` header
(`UPDATE_REQUIRED` otherwise). The legacy kg and protocol-3 RPCs are gone; their
stored rows remain history.

**Week summary and period totals.** Windows are client-local; the server never guesses a zone.
Both count, over completed, untombstoned
sessions shared to the group by current members and started in a window,
their performed, live, working facts whose rows still exist (trailing the
evaluator; [[set.eligibility]]) and non-voided group records, one per board
taken; no session count or volume. The week summary (≤ 8 days) ranks every
current member, zeros included, on `(working_sets desc, group_records desc)`;
training now is an active session written within 2 h (latest
`server_received_at` of any row); latest completed is any time. Period
totals (At a glance): 1–12 windows of ≤ 32 days, in order, unranked.

**Competitive readers** (stream, records, history) are owned
by [group-competition-contract.md](group-competition-contract.md) §4; load it
when changing them.

## Device-computed card metrics

Session cards and the friend view count on the viewing device
(`buildCompetitionSession`,
`apps/mobile/src/groups/competition-session-view-model.ts`) with the session
screens' TS. Counts come only from permitted set context: `Sets` as
[[set.count-display]], `exercises` those holding a working set. Normalized
figures follow `group-competition-contract.md` §2 (load it to change
them); ordinary Volume
uses [[set.eligibility]]. The device uses the source entry factor for total
load, independently of target mode. No set rules are mirrored in SQL; each
co-member's device receives permitted live sets and safe published projections,
never a personal preference, contribution or reading.

## Evaluator

**Queues.** `group_eval_queue` holds session jobs (re-normalize, re-apply
targets) and target jobs (enqueue one comparison); `group_metric_eval_queue`
holds comparisons. A re-enqueue coalesces on the natural key, merges `causes`,
bumps `generation` and is available now; completion writes only if
`generation` is unchanged. Failures back off (2 s … 5 min) and
park at `group_eval_max_attempts()`.

**Deltas.** A comparison job carries what changed in
`group_metric_eval_delta`: set keys (a session job's sets, including a
share change, or a certified set) or a member's whole reach (link, unlink,
membership; a null set id).
Coalescing unions keys; a member's reach absorbs its keys; more than 1,000
keys becomes a full rebuild. A delta arriving while a job is claimed bumps the
generation, so the claimed run publishes nothing and the job runs again with
the union.

**Delta path.** A job not marked `full_rebuild` on a published revision
prepares a partial graph (`group_metric_eval_partial_graph`): the delta's
sets, each changed member's held sets (active certifications, unvoided
records, entries), whole-reach members' reached sets, and members with a
provisional record here. Rows equal the whole graph's for those keys, and the
worker scores them with the same kernel. Publication rebuilds the partial
graph under the locks; a changed fingerprint or source-mode generation changes
its token and releases the job. It diffs scores for those sets (a whole member
as the whole graph would), applies only the graph's members, binds bodyweight
for those sets only, and finds lead changes from #1 before and after each
apply. Each apply settles its records' rescore baselines (a provisional
record's follow its in-place values), and every
publication drops the scores of sets its members no longer reach, so stored
state never depends on which path ran.

**Full rebuild.** `group_metric_eval_rebuild` rescores the whole source graph
and rebuilds scores, entries (All and Certified, every metric, with previous
best), Certified scope and events. Jobs whose causes change every set's score
(`rules`, from rules edits and the bodyweight toggle; a member's `load_mode`;
`compatibility`), jobs without a member (unarchive, witness merges) and a
revision's first publication take it; coalescing keeps the mark. The delta
path must match it, publication by publication (`groups-board-properties`).

**Notifications.** Publication writes no notification rows; completion
summaries read current boards when sent. If changing workout notifications, load
[notification-delivery-contract.md](notification-delivery-contract.md).

**Enqueue.** Isolated triggers on sessions, session exercises, sets,
`load_input_mode` changes and links, plus catch-up on unarchive and a
membership period's start or end. Set and session-exercise writes queue their definitions;
session inserts, status/start/deletion changes, recreated shares and rules
drains queue the whole session. A session job re-applies
only targets they reach: a live link, board state linked to one, or an active
certification or record on their sets. No `DELETE` triggers: the next
evaluation drops hard-delete leftovers. Non-uuid, unknown or foreign links
enqueue nothing. The evaluator never writes links: a bad server-written link
stalls the member's pull.

**Invocation.** A `pg_net` kick (one per transaction, after commit) starts work
in seconds. An hourly `pg_cron` sweep is the backstop (slow: each run forces a
hosted WAL archive). URL and secret live in Vault; without a URL the queue waits. Postgres calls it (shared
secret, no JWT), never clients.

**Facts.** `group_set_facts` has one row per set of every shared session,
linked or not, so a new link is a re-apply. `apps/mobile/src/groups/set-facts.ts`
is the one implementation of the group set rules; device session cards use
the same kernel.
`fingerprint` hashes raw synced values and interprets nothing. `working` is
the fixed group rule of [[set.eligibility]] (`isWorkingSetType` with no
policy); readers read it as `working is not false`. A set-rule or kernel change bumps
`GROUP_EVAL_RULES_VERSION`, and drains re-queue older facts silently as
`rules` recomputes, a bounded batch per run. Runs record their version
(`group_eval_rules_state`); the sweep finishes bumps without member activity.
Comparisons are not stamped; a migration queues `rules` evaluations once the new worker is live.

**Live target:** the member is active in a non-deleted group owning the unarchived
exercise; any other board is frozen.

## Boards

`group_metric_board_entries` holds each member's best counting set per group
exercise × rules revision × metric (`volume`, `e1rm`, `seconds`) × scope (All,
Certified). Legacy `group_board_entries` rows are frozen history.

Each entry also stores `previous_value`: the member's best counting score in
that scope from sets whose session started before the entry's session started
(null when none). The apply recomputes it from stored scores, so a second
improvement in the same session keeps it. Completion summaries compare
against it ([[notifications.achievements]]).

- **Counting set:** performed, working, live, its set row present, in a session
  shared into the group, under an exercise with a live link to the target.
  Zero never ranks.
- **Scores, best and rank** (units, load-mode conversion, full-precision
  values, tie order): the competition contract §1. Former members stay
  ranked, marked, frozen.
- **Rules apply forward only.** Stored entries, records and certifications are
  never re-evaluated because a rule changed; at its next apply a target's best
  that no longer counts falls silently (`rules`), and a stored record stands
  while its value does.

**The apply** (`group_metric_apply_member`, once per graph member when
`group_metric_eval_publish` publishes a comparison, under the publisher's
group, advisory and queue locks; a delta publication applies only its
graph's members, and a member's best and `previous_value` come from stored
scores, so the others' entries stand):

1. Snapshot old entries, #1s and links; recompute.
2. **Provisional records** (session `active`): one that still counts and
   beats its baseline updates in place; otherwise it is deleted with its lead
   changes (no void) and its `previous_value_kg` is the baseline again. These
   are the only stream deletes.
3. **Voids:** fact missing or not live → `deleted`; unperformed or a listed
   value changed (weight, reps, load mode) → `edited`. Unlinking never voids.
4. **Attribution**, old winner O vs new N: N newly linked with its set created
   before the link → `link`; O unlinked → `unlink`; N beats the baseline or
   none exists → `record`; O dropped by a rule → `rules` (silent); else `void`.
5. Write entries, then events: voids with current leaders; one `record` per
   new-best set listing boards beaten (`group_record` when #1); one
   `link`/`unlink` item (never a record); one `lead_change` per All board
   whose #1 moved. `causes = {rules}` alone writes no events.

**Certified boards**, same apply: void certifications whose set no longer
stands as pinned; recompute from sets with an active certification pinned to
the fact; write `lead_change{certification}` when the target's certification
ids changed, else the All attribution. Reads count a Certified entry only
while its certification is active and pinned, so withdraw and cancel apply at
once.

**Known limits.** Silent recomputes have no history. Link attribution compares
device clocks. Only the latest provisional lead change rolls back. Frozen
targets await catch-up. Racing withdraw/void can deadlock; one aborts, state
converges.

## Certification

Implements [[groups.certification]]: attests the raw synced values of a
record set (a current All entry or a non-voided record) on an unarchived
exercise, stored as a row per current score under one public id. Certify takes
any score's token and checks every score's live fingerprint (`CONFLICT`); a
repeat returns it. Ending any row ends them all. Only the
certifier withdraws; owners and admins cancel; both are idempotent. Ended rows
never reopen, and undelete revives nothing. RPCs and apply write certificates;
the failure-isolated source-mode trigger implements [[groups.certification]].

## Comparisons (bodyweight-aware)

- Preference and contribution writes carry the expected rules revision; stale
  is `CONFLICT`, and the form keeps its input.
- A contribution or target load-mode change bumps the revision and rebuilds the
  comparison. A preference toggle rebuilds only positive-contribution
  comparisons; at zero it is a no-op (same revision, scores, witnesses).
- The source graph holds only reached sets: the session-job reach above,
  plus entries and counting scores, by set id; a delta job's partial graph
  holds that subset for its delta (Evaluator). The worker scores either with
  the TS kernel's strict `group` policy; SQL does no bodyweight or Wathan
  math. Non-working scores store `counting = false`.
- **Coherent publication:** a claim carries generation, claim id and lease;
  publishing rechecks them, the revision and the source hash of the graph it
  rebuilds (whole or partial) under group, advisory, queue and projection
  locks. A stale result writes nothing; readers see `rebuilding`, never mixed
  revisions.
- Certify checks the pinned set's live fingerprints and source-mode
  generation from that one set's partial graph under the group lock, never
  the whole graph.
- Witness corrections follow [[groups.certification]] and the competition
  contract's generation checks.
- `competition-wire-guards.ts` rejects private fields, mixed revisions and
  wrong units before the cache.

## Mobile client

- `apps/mobile/src/groups/api.ts` is the only Supabase caller. A `<TOKEN>`
  message prefix maps to the token; status 0 or a throw to `NETWORK`; anything
  else to `INTERNAL`.
- Group code never runs in the sync cycle; it only wipes on
  `apps/mobile/src/sync/account-wipe.ts` and arms a timer on
  `apps/mobile/src/sync/push-signal.ts`.
- **Reads** are cache-first (`useGroupResource`): focus, 30 s while focused,
  and pull-to-refresh. Results readers opt into a refresh after pushes (3 s
  evaluation delay, at most once per resource per 30 s). Metadata, technique,
  meet lists and prediction settings skip it. Reads skip offline or hidden;
  concurrent refreshes share a request; stale responses are dropped. Full
  boards and history are never cached. Entries seen this run draw on first
  render, never behind a loader.
- **Writes** (`useGroupAction`) are refused offline, never queued or cached;
  success refreshes.
- **Linking** is a local synced write and works offline; only cached,
  live exercises are offered. Unlink keeps past activity and certifications
  and checks the expected group exercise in its transaction: a moved mapping
  is left alone and the screen refreshes.
- **Offline:** cached data stays visible. Focused read failures feed the
  shared connection card (spec `08`, pattern 7). Retry checks the device
  connection and reruns those reads. Recent diagnostic events live in memory
  for the current account and carry error codes without request data.
- An invite link opened signed out loses its code at sign-in.

**Cache** (`group_cache`, `apps/mobile/src/data/schema/group-cache.ts`): a
disposable copy of server data, out of sync scope. Rows carry `user_id`;
another user reads null. Streams cache the first page only. A group
`NOT_FOUND` evicts the group's and session entries, never synced links. A
payload or calculation change bumps the versioned keys (`cache.ts`).

## Not built

Live follow (needs membership RLS, spec 10 rule 16, or a broadcast channel);
history PR highlights on cards (needs unshared history); group gyms,
time-windowed boards, member proposals, disputes, native notification
integration.

## Rule IDs


| ID | Rule |
| --- | --- |
| P1, D8 | Owners/admins add, rename, archive group exercises; archive keeps links read-only |
| P2, P4, D17 | Sets count only through a link (one per exercise per group); links are retroactive, offline, inactive while away |
| P3, D9, D13 | Group exercises only in picker search, the Link screen and the group's Exercise library |
| P5, D10, D14 | Group page: settings and membership; Groups screen: group activity, comparisons and Exercises |
| P6–P9, D11, D12 | Metric × Certified/All boards ([[groups.certification]], [[groups.hold-ranking]]); one row per member; history logs new bests |
| P10–P13, D3–D5 | Certification lifecycle: [[groups.certification]] |
| P14–P17, D1, D2, D15, D16 | Records (first set too, provisional while active), one card per set; links make none; a voided GR shows once, at withdrawal (`· GR withdrawn`) |
| P18 | Certify and admin actions need a connection |
| D6 | Ordinary 1RM converts across load modes; Volume stays total (competition contract §1) |
| E0–E0.4 | Linking: picker search, pick sheet, Link screen, group-page link/unlink |
| E1–E1.3 | Podiums, full board with toggles, history |
| E2, E3 | Row detail sheet; stream record card (`GroupMetricStreamCard`) |
| T1–T8 | Separate exercise store; links in Sync v2; `group-eval`; kick + sweep; one stream table; history-only lead changes; diffed boards; provisional records |
| R1 | New best: `record`, `lead_change{record}` if #1 moves |
| R2 | Record set edited down, unperformed or deleted: void, fall back to next best |
| R3 | Record set edited up: void, then a new `record` |
| R4 | Session delete / undelete: voids / fresh records |
| R5 | Link, unlink, retarget: link item, `lead_change{link}`, no records |
| R6 | Certification given or ended: Certified `lead_change` |
| R7 | Load-mode change: treated as an edit |
| R8, R9 | Leave, archive: entries frozen |
| R10 | Rules version bump: silent recompute |
