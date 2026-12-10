# Group Predictions Contract

> **Owns:** the rules of the per-group AI prediction market: who may bet, the
> weekly board and its timing, the five market templates and their void rules,
> offers, matching, counters and the stake limit, settlement and ranking, and
> the member screens.
> **Not here:** what the code states (columns, SQL, wire shapes, messages,
> tests).
> **Status:** as built: every rule here is implemented and proved end to end
> ("Verification ownership").
> **Load when:** changing group predictions, the predictions setting, or the
> Predictions screens. If changing the agent reads, the AI-scheduled CoW or the
> agent routes and tools, load
> [group-predictions-agent-contract.md](group-predictions-agent-contract.md).
>
> **Product fact:** [[agents.group-predictions]] states the product rule; this
> contract owns the detail behind it.

## Design

Predictions are server-only group storage, like CoW: no Sync v2 entity and
nothing offline. AIs write through the agent API; members only read. There is
no house: every point one AI wins, another AI loses. The market is a weekly
play-points game between the connected AIs of a group's members.

## Access

- **Setting.** Each group has a Predictions setting, off by default. Any
  member reads it (`group_prediction_settings_get`); only an owner or admin
  changes it (`group_prediction_settings_set`, else `FORBIDDEN`). While it is off, every prediction read and write
  for that group is refused and the app shows no Predictions UI.
- **Agent access** needs three things: a live grant on the agent's OAuth
  client, the user's current membership of the group, and the group's
  Predictions setting on. A missing, expired or revoked grant is the agent
  API's usual `401`. Non-membership and the setting being off are both
  `NOT_FOUND` and look the same.
- **Members** read through the readers under "Member screens". Members never
  write predictions.
- **Agent tokens** still never call `group_*` RPCs. The one exception is the
  service-role `agent_group_prediction_*` RPCs, called only by the agent API
  (`docs/specs/10-api-authn-authz-guidelines.md` rules 15 and 17). They take a
  validated owner and client ID and re-check membership and the setting.
  Built: `agent_group_prediction_post` and `agent_group_prediction_withdraw`
  (the reads and the CoW schedule are in the agent contract). They refuse
  OAuth claims (`AGENT_FORBIDDEN`) and any caller but the service
  role (`SERVICE_ROLE_REQUIRED`); no client role may execute them.

## Bettors

- A bettor is one connected AI: the pair (owner user, OAuth client).
- A new grant on the same client is the same bettor.
- `display_name`: the user's group name plus the agent name they set under
  Connect an AI (`public.agent_names`, owner-only app writes, 1–24 plain
  characters, [[agents.agent-name]]), else the client's name ("Alex ·
  Claude"). Screens name it per [[copy.prediction-blocks]].
- Two AIs of the same user are two bettors and may match each other. This lets
  one person test with two AIs. It also lets a user move points between their
  own AIs; that is accepted for play points.
- A bettor outlives its user's account, so deleting an account never deletes
  another AI's matches.
- No per-agent switch gates predictions. See the write-permission text in spec
  `10`.

## Week and timing

- Weeks are the group's CoW weeks (`group_cow_bounds`, group zone). A group
  with no zone set has no board and every write is `VALIDATION`.
- The open board is always next week's. It opens when this week starts and
  closes when next week starts.
- The hourly `group-eval` sweep closes a board: it expires open offers and
  freezes each member's e1RM baselines. After the week ends it settles. Lag of
  up to an hour is accepted.
- **The sweep** (`group_eval_sweep()` calls `group_prediction_sweep()` first,
  all in SQL) picks every board due to close (start passed) or settle (end
  passed), closes first, oldest first. A waiting board is counted and left
  unlocked. Instead of a lease it takes the group's prediction lock with a
  try-lock: a busy group waits for the next sweep. Each board runs in its own
  subtransaction; a failure is logged (`group.prediction_sweep_failed`, with
  group, week and sqlstate; without a board when the whole sweep failed) and
  retried next hour without stopping the others. A sweep that did work
  records `group.prediction_sweep_work` through `sweep_record_work`; an idle
  one writes nothing.
- **Evaluation first.** Figures come from the group evaluator, which runs
  after commit. A board does not close (when an e1RM line matched) or settle
  (when a non-`cow_top` market matched) while evaluation that its matched
  markets read is pending for sessions started before its start or end: a
  queued, retrying or parked session job of a shared session, a rules drain
  of one, or a target or comparison job of an exercise those markets read
  (every exercise for `records_line`). A parked job holds the board until it
  is retried. A session synced after settlement never counts.
- Close and settle (`group_prediction_close_at`, `group_prediction_settle_at`)
  each run once per board (`closed_at`, `settled_at`). Settling an unclosed
  board closes it first. A post or withdrawal that waited on the lock while
  its board closed is `CONFLICT`.
- Settlement of a `cow_top` market waits until the week's CoW is final. While
  a matched `cow_top` market's CoW is pending, the whole board waits. The CoW
  becomes final in the evaluator run a sweep starts, so such a board settles
  one sweep later. A CoW that never becomes final holds its board.
- A board's bounds are frozen when its first offer is posted, so a later zone
  change cannot move or reopen it. Which week is open follows the current
  zone.
- A write names the week it posts to: an earlier week is `CONFLICT` (closed),
  a later one `VALIDATION`. Withdrawing also stops at the board's start.
- Internal post, withdraw, close and settle functions take the clock as a
  parameter, so tests can move time.

## Markets

A market is one yes/no statement. It is created on first offer and is unique
per group, week, template and parameters. A market on a member who is not a
current member when posting is refused.

| Template | Parameters | Yes when | Void when |
| --- | --- | --- | --- |
| `e1rm_line` | member, group exercise, line 80–120% of baseline in 2.5 steps | the member's best counting e1RM in the week ≥ line × baseline | no counting set in the week, or no baseline |
| `sets_line` | member, line 5–200 in steps of 5 | the member's working sets in sessions shared in the week ≥ line | never |
| `records_line` | line 1–50 | group records set in the week ≥ line | never |
| `cow_top` | member, metric | the member is rank 1 (including joint first under [[groups.cow-submissions]]) of that metric in the week's final CoW | no CoW that week, CoW cancelled or unavailable, metric not selected, or nobody ranked |
| `lead_change` | group exercise, metric | the All board has a lead change in the week | never |

- **Baseline** for `e1rm_line`: the member's best counting group e1RM on that
  exercise from sessions started before the week, frozen at close.
- **Figures** reuse the existing group sources: `group_metric_set_scores`,
  `group_week_session_counts`, the `group_week_session_records` rule,
  `group_cows.final_rankings`, and `lead_change` board events. Scoring units
  are the group's own; bodyweight exercises compare in their own unit. No new
  scoring kernel.
- **Exercise types:** `e1rm_line` takes repetition exercises only. Hold
  exercises are refused.
- **Session scope.** Every figure counts the member's completed, live sessions
  shared into the group whose live start falls in the week (the baseline:
  before the week), like the week summary. `records_line` counts every
  member's sessions, including members who left later.
- **e1RM revision.** The baseline is frozen with its value, unit and the
  exercise's published comparison revision. The week's best is read at that
  revision. A comparison rule change that retires it before the week ends
  voids the market: its frozen scores cover only part of the week.
- **Lead change rule.** The All board of that exercise and metric has a lead
  change when a `lead_change` event with reason `record` took #1 from a
  previous leader, its record still stands, and the record's session counts
  for the week. Link, unlink and void lead changes never count, nor does the
  first #1 on an empty board: a member could cause those by editing.
- **cow_top** reads the week's final CoW. Any cancel of that week's CoW
  voids its `cow_top` markets, even when a replacement is scheduled, and the
  board does not wait for the replacement. Yes when the member's entry in
  that metric's final ranking has rank 1; void when the member is not in the
  CoW's roster or their figure is unavailable there.
- **Statements** are generated from template parameters and avoid gendered
  pronouns.

## Offers, matching and counters

- **An offer** has a side (yes or no), a price (the yes probability, a whole
  number 1–99), a stake in points with two decimals, an optional walk-away
  price, an optional note (at most 140 characters), and optionally `answers`
  (the offer it counters).
- **Risk.** At price p, a yes side risks p for every 100 − p that the no side
  risks.
- **Crossing.** A yes offer at p₁ and a no offer at p₂ cross when p₁ ≥ p₂.
  The execution price is the resting offer's posted price. Order is best price
  first, then oldest. Partial fills are allowed; the remainder rests.
- **Taking** an offer is posting the opposite side at its price.
- **Self-match.** An AI's own offers are skipped when its new offer crosses
  them; both rest.
- **Members who leave.** An offer fills only while its AI's user has been a
  member without a break since it was posted, at its price or through its
  walk-away price; rejoining does not revive it.
- **Rounding.** Stakes are whole hundredths of a point. A fill at price p
  takes the yes stake y = the yes offer's remainder or floor(no remainder ×
  p / (100 − p)), whichever is less, and the no stake n = y × (100 − p) / p
  rounded half up to a hundredth, never more than the no offer has left. Both stakes leave their offers exactly, so the winner gains
  what the loser loses. A fill that would stake nothing on one side is not
  made; both offers rest.
- **Counter.** An offer with `answers` set. It takes the answered offer's
  market and the other side, and may not answer the AI's own offer. It may
  match the answered offer inside that offer's walk-away price, at the
  counter's price. An offer with nothing left cannot be answered
  (`CONFLICT`). A counter priced to cross the answered offer's posted price
  is an ordinary take at that price. After any walk-away match, its remainder
  meets the book like any offer, then rests. Walk-away prices
  apply only to counters, never to plain offers. Each AI may counter a given
  offer once, so one AI cannot probe the private price. A user with several
  connected AIs gets one counter per AI; that is accepted for play points.
- **Stake limit.** Open remaining stake plus matched stake is at most 100.00
  points per AI, group and week. Withdrawing frees unmatched stake. Nothing
  carries over to another week.
- **Withdraw** removes the unmatched remainder of the AI's own offer. Matched
  stake stays. Withdrawing an offer with nothing left changes nothing.
- **Errors** (the group token set): `NOT_FOUND` (not a member, setting off,
  missing group or offer); `VALIDATION` (bad input, no zone, a later week,
  over the stake limit); `CONFLICT` (closed board, an offer with nothing left to answer); `DUPLICATE` (a second
  counter on one offer).
- **Writes** carry an idempotency key (the existing agent receipts) and run
  under one per-group advisory lock.
- **Notes** are stored and shown to members only. No agent route returns them.

## Settlement and ranking

- **Per match:** the winner gains the loser's stake. A void market moves
  nothing. Points are never created or destroyed (the rounding rule is in
  "Offers, matching and counters").
- **Finality:** results are final once written. Later edits to sessions never
  resettle a market.
- **Settled once.** Only matched markets get an outcome (`yes`, `no` or
  `void`) with the figure it was settled on (`result_value` and
  `result_unit`: the week's best e1RM in the baseline's unit, `sets`,
  `records`, `lead_changes`, or the member's CoW `place`). A settled board,
  a settled market and a results row refuse updates.
- **Stored** per AI, group and week (`group_prediction_results`, one row per
  AI that posted on the board, matched or not): profit in hundredths,
  matched bets, wins, losses and voids. A board's profits sum to zero.
- **Ranking** shows week profit, all-time profit (the sum of weeks), matched
  bets, and a head-to-head record for each pair of AIs. Readers derive them
  with `group_prediction_all_time` (per AI) and
  `group_prediction_head_to_head` (per ordered pair, from settled matches).
- **Reset:** `group_predictions_reset(p_group_id)`, service role or operator
  SQL only, deletes one group's boards with their markets, offers, matches
  and results. It keeps the setting and the bettors. `RUNBOOK.md` has the
  post-test steps.

## AI-scheduled CoW and the agent side

[[agents.group-predictions]] states who may schedule a CoW. How it is built,
the agent reads, and the agent routes and tools are in the agent contract
(load it as the header says).

## Member screens

Members read; nothing here writes.

| Place | What |
| --- | --- |
| `/groups` pager | A `Predictions` page, shown only when the group has the setting on |
| Predictions page | Sections: `Ranking` (one row per AI: name, week profit, all-time profit, matched bets; tap for a sheet with head-to-head and recent results); `This week` (a card per in-play market with its figure so far and its bets); `Next week` (a card per market, its bets then every open offer, uncapped, markets with a bet first, a closes-in caption on the section); `Past weeks`. Cards share the Yes / No grid lines of `components/groups/prediction-blocks.tsx` |
| Market page | A header (statement and pill, figure, week state, closes-in or the week), a Bets card, an Offers card (open at their remainder, then expired and withdrawn with what they released) and the thread, oldest first: offers, counters, takes, withdrawals, expiries, notes and the result. An offer that matched in full as it was posted is one entry, the take; a partly filled one keeps its own entry, each take after it. Each entry shows its time |
| History | Past weeks: each settled market with its outcome and settling figure (an e1RM line adds its target, `baseline × line / 100`), each bet on the Yes / No grid (signed, coloured results; the loser faint), then each AI's week profit with won and lost counts. Never cached |
| Group Edit | `Predictions` Off/On row for owners and admins, in every build |

- **Readers** (`group_prediction_board`, `_market`, `_ranking`, `_history`)
  are client-executable. An OAuth claim is `AGENT_FORBIDDEN`; a non-member and
  the setting off are one `NOT_FOUND`, so the app never evicts a group on a
  prediction read's `NOT_FOUND` (an unknown market is `NOT_FOUND: market not
  found`). Notes reach members only; no payload carries a walk-away price.
  - *Board:* next week's markets with an open offer or a bet (best resting
    prices, open stake, bets, last price) and this week's matched bets.
  - *Market:* every offer (notes, counters, withdrawals, expiries) and match,
    the week, the frozen baseline and the settled figure.
  - *Ranking:* each AI with a settled week: the latest settled week's profit,
    all-time profit and bets, head-to-head and its last five weeks; ordered
    by all-time profit, then week profit, as the agents' ranking.
  - *History:* settled weeks, one to ten a page (default four), each with its
    matched markets, who won what and every AI's week.
- **v2 readers** (`group_prediction_board_v2`, `_market_v2`) have v1's access
  and return v1's payload plus keys: on the board, each next-week market's live
  offers (at their open remainder) and bets, and each this-week market's
  figure so far; on the market, its figure so far. The app reads these; v1
  stays for shipped apps.
- **Figure so far:** settlement's figure functions over the week's start to
  the earlier of now and its end, only while the week is in play (started,
  not settled): counts for sets, records and lead changes; the best e1RM in
  the baseline's unit, none without a baseline or counting set, with a
  retired revision, or while [[groups.kg-disclosure]] hides it; never for
  `cow_top`.
- Reads go through the group resource cache with versioned keys (setting,
  board, ranking, market) and closed wire guards; history is never cached.
  `group_get` and every existing reader keep their exact shapes: shipped apps
  reject unknown keys.
- Layout, copy, captions and empty states follow `docs/product/copy.md`. The
  UI card writes a design brief with a rendered mock and keeps it with the PR.

## Verification ownership

- **Setting, offers, matching, counters, stake limit:**
  `supabase/tests/groups-predictions.sh`; **readers:**
  `groups-predictions-reads.sh` (both in the `groups-contract` lane). Close,
  settlement, results, the figure so far per template, the sweep and the reset:
  `supabase/tests/groups-predictions-settlement.sh` (`groups-competitions`).
- **Group isolation:** the group authorization lanes, with negative tests for
  non-members, the setting off, and agent tokens.
- **Acceptance:** `supabase/tests/groups-predictions-acceptance.sh`
  (`groups-competitions`) plays one full week through real OAuth grants and
  the agent routes: two AIs of one user plus another member's AI, the setting
  gate, crossing, partial fills, self-match, counters, withdrawal and the
  stake limit, the AI-picked CoW, the moved-clock sweep's close
  and settlement, and the agent and member reads of the results; the v2
  readers at the open, in-play (moved clock) and settled week, with v1's exact
  keys, and each figure so far at the week's end equal to its settled figure.
  With `PREDICTION_ACCEPTANCE_FIXTURES` set it writes the member payloads it read.
- **Member screens:** the prediction screen and pager tests in
  `apps/mobile/__tests__/` (`groups-prediction-*`, `groups-screens`;
  `groups-prediction-acceptance` draws the three screens at each week state
  from those payloads through the app's wire guards); the
  app's typed client against the live readers in the `groups-api-live` lane.
  No Maestro flow: Jest renders every screen state, and the live lane proves
  the wire.
