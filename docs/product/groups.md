# Groups

### groups.medals · calculation · accepted

Medals count current podium ownership across unarchived exercises' default-metric
All boards, including former holders. Equal full-precision scores on an exercise
board share a place. The next place skips past everyone in the tie (1, 1, 3).
Everyone in places 1–3 gets that place's medal. Rank members by gold, silver,
bronze; equal tuples share a place, ordered by name then ID. Zero-medal members
remain unranked. Search never narrows the tally; rebuilding withholds it.
Corrections, overtakes, archival and metric changes can redistribute medals.
CoWs confer none; there is no award ledger.

Why: compare podium breadth.
Code: `apps/mobile/src/groups/medal-view-model.ts` and `supabase/migrations/20261210173813_group_competition_shared_places.sql`.

### groups.certification · definition · accepted

Another current member, never the lifter, certifies a **set** holding a board
entry or record on a live group exercise. One certification per set covers
every eligible Certified board:

| Case | Decision |
| --- | --- |
| Repeat | First witness stands |
| Withdrawal, cancellation, set edit/deletion | Ends it on every board |
| Member exercise's per-side/total entry mode changes | Ends affected certifications; switching back restores none |
| Group target-mode, formula or bodyweight preference/contribution/reading changes | Preserve unchanged witnesses |
| Ended | Requires a new certification |
| Default scope | All; Certified is a toggle |

Why: one witness attests one performance.
Code: `supabase/migrations/20261008160000_group_competition_set_certification.sql`; `apps/mobile/src/groups/competition-session-records-view-model.ts`; `DEFAULT_BOARD_SCOPE` in `apps/mobile/src/groups/board-view-model.ts`.

### groups.hold-ranking · calculation · accepted

Hold comparisons rank members' best qualifying single sets by seconds.
Weight affects neither score nor ties. Existing Effort, certification and tie
rules apply. Duration is never normalized by bodyweight. Repetition comparisons
exclude Holds; CoWs remain repetition-only.

Why: longer Holds win regardless of weight.
Code: `apps/mobile/src/groups/competition-score.ts`.

### groups.cow-metrics · calculation · accepted

A CoW compares one group exercise through independent selected rankings:
best weekly 1RM, signed personal 1RM improvement percentage, and summed weekly
Volume. Volume adds scores in surviving receipt order, so corrections can
reorder the sum. There is no combined winner. Each source set counts once across
linked exercises and repeated blocks. Use existing group effort rules,
scoring units and disclosure, never personal preferences. Each metric has
one All ranking; [[groups.certification]] adds context, never eligibility.
Nonpositive attained scores are unranked; non-finite arithmetic makes only
that member's affected metric unavailable, with no partial score.

Why: preserve independent comparisons.
Code: `supabase/migrations/20261215150000_group_cow_shared_scores.sql` and `apps/mobile/src/groups/cow-wire.ts`.

### groups.cow-baseline · calculation · accepted

Improvement compares the weekly best with the best qualifying pre-week
group-shared 1RM available from the group evaluator at the start job. The
baseline freezes once. On the shared-score cutover, unfinished
weeks rebuild it from the shared projection. Private history and uploads or corrections from the
start instant onward cannot add to it. Both attained values must be positive.
Signed negative and zero improvements rank normally, descending. Settings
periods cannot shorten the baseline.

Why: freeze the denominator.
Code: `group_cow_freeze_baseline` in `supabase/migrations/20261215150000_group_cow_shared_scores.sql`.

### groups.cow-calendar · definition · accepted

CoW uses a validated group IANA zone, defaulted from its creator, with immutable
UTC Monday-to-Monday half-open bounds respecting DST. Zone changes never move
a published CoW. Admins, or a member's coach under [[agents.group-predictions]], schedule next week only, before start, with one
non-cancelled published CoW per group/week and no overlapping windows across
zone changes. Exercise/metric edits and cancellation are pre-start only.
Cancellation retains audit and releases the slot for replacement. Every current
member sees the saved group zone on the group page; only owners/admins change
it there. CoW flows have no zone setup controls.

Why: share one competitive week.
Code: `supabase/migrations/20261029204606_group_cow_lifecycle.sql`; `apps/mobile/src/groups/api.ts`.

### groups.cow-participation · definition · accepted

All current members participate automatically on a roster fixed at start.
Midweek joins and rejoins wait for the next CoW. Leaving or removal ends
further contributions. Published scores from that membership can still count.
An eligible workout still waiting to be scored can be omitted when membership
ends. Rejoining cannot resume this week. Current group authorization controls reads.

Why: preserve the starting field.
Code: `group_cow_advance_one` in `supabase/migrations/20261215150000_group_cow_shared_scores.sql`.

### groups.cow-submissions · definition · accepted

Completed sessions belong wholly to their start week. A set counts when its
server receipt is within the week and the qualifying share and completion
were uploaded before the earlier of week end and the member's first
membership end. There is no late-sync grace. A later edit can supersede a timely
contribution before the final is published. An upload waiting for its account
lock can receive its timestamp after cutoff and miss the week. Under the shared-place rule, equal full-precision
scores earn the same place. The next place skips everyone in the tie, as in
[[groups.medals]]. Ordinal weeks break ties by the earliest winning-set
receipt for 1RM and improvement, and the latest surviving set receipt for Volume.

Why: use the server receipt as the cutoff and give matching performances the same place.
Code: `group_cow_scored_sets` in `supabase/migrations/20261215150000_group_cow_shared_scores.sql`.

### groups.cow-finality · definition · accepted

Ended CoWs automatically store final rankings, units and scoring context.
Later source or policy changes cannot rerank them.
Bind one comparison revision, scorer version and unit context at start for
baseline and weekly scoring. A missing eligible comparison at start, or an
in-week context change or archive makes the outcome unavailable. Context
changes at or after cutoff keep the pinned revision. A rules change or archive
can leave a timely upload unscored under that revision before finalization.
Disclosure preserves places and suppresses unsafe figures, including tied
scores that reveal them. Finalizing, unavailable final, and valid empty final
are distinct outcomes.

Why: preserve outcomes and privacy.
Code: `group_cow_advance_one` in `supabase/migrations/20261215150000_group_cow_shared_scores.sql`.

### groups.kg-disclosure · definition · accepted

For ordinary exercises ([[exercise.incognito]]), kg disclosure depends on current group settings.

| Case | Decision |
| --- | --- |
| Group bodyweight calculations off | kg shows |
| A kg score on a group exercise that now counts bodyweight (board, history, CoW, meet) | Hidden |
| Live links to the group's exercises | kg hidden when one of them has a positive bodyweight contribution |
| No live link | kg hidden when the member's own exercise has a positive contribution |
| No exercise definition | kg shows |
| Tombstoned links, past scores, events, CoW source references, a set's former exercise | Never count |

Re-pointing a link or moving a set can change disclosure.
CoW ties follow [[groups.cow-finality]].

Why: disclose by current setup.
Code: `group_competition_redacts_exercise` in `supabase/migrations/20261115160000_group_kg_disclosure_current_rule.sql`.
