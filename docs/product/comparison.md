# Comparison

### comparison.change-display · presentation · accepted

| Figure | Shown as | Examples |
| --- | --- | --- |
| Set/session count (Progress, Today pace) | the signed difference, never a percentage | `+4`, `−3`, `0` |
| Volume (Progress tables, Today pace) | the rounded percentage of the earlier period's Volume | `+12%`, `−5%`, `0%`; `new` when the earlier period is 0; `—` when both are 0 |
| 1RM (Progress exercise table) | the signed difference in kg, in 1RM's format | `+4.7`, `−5.0`, `0`; `new` without an earlier estimate, `—` without a current one |
| Group records log, vs the member's previous best | the signed gain in the board's unit | `+4.1 on best` |

More is better; zero is unsigned; colour never replaces the sign.

Today's week figures and a group's At a glance total show none: each fills a
bar in laps of the previous week's total (one colour under
[[appearance.solid-bars]]).

Why: counts and strength differences read directly; ratios make Volume changes comparable.
Code: `formatCountDelta`, `formatVolumeDelta`, `formatOneRepMaxDelta` in `apps/mobile/components/stats/comparison-format.ts`; `changeToneColourIn` in `apps/mobile/components/ui/change-tone.ts`; `weekShare` in `apps/mobile/components/today/progress-format.ts`; `apps/mobile/components/today/period-pace.tsx`; `apps/mobile/components/groups/group-week-totals.tsx`.

### comparison.change-colour · presentation · accepted

A change's colour follows the theme's direction: `Green / crimson` (every
preset but Sage; Custom's default), `Blue / orange` (Sage's), or `Ink only`, where both
directions draw in ink and the sign alone reads
([[comparison.change-display]]). Only Custom offers the choice; a preset fixes its own. Improvements
and `new` take the gain colour, decreases the loss colour; no change and
unavailable stay ink.

Why: some people tell red from green poorly; the sign keeps every choice readable.
Code: `DIRECTION_PAIRS` in `apps/mobile/components/ui/theme.ts`; `changeToneColourIn` in `apps/mobile/components/ui/change-tone.ts`.

### comparison.allowed-periods · principle · accepted

Personal analytics use Settings’ Progress period or History look-back. Fixed
alternatives: one calendar week, Today’s periods and Recovery's four days
(default) or seven days, including today so far. Settings → Recovery saves
that account's device-local choice; it affects only Recovery's daily columns
and recent-work ordering tie-break. Weekly totals remain Monday through today.
Comparisons
default to Progress or Settings' This week; history, reference samples and Favourites to History.
Groups use calendar weeks only.

- Bad: a 30-day default, fixed 4/12/24-week presets or a monthly group view.
- Good: changing either setting changes every consumer of that period.
- Kept: lifetime record baselines and catalogue metadata, individual-session
  views, calendar-date navigation, seasonal Year in Review (Dec–Jan), explicit
  coaching query bounds and an explicit expansion of exercise session history
  beyond History look-back.

Why: consistent periods.
Code: `apps/mobile/app/exercise-history.tsx`; `apps/mobile/src/rm-curve/model.ts`; `apps/mobile/src/groups/home-periods.ts`; `todayPlanWindow` in `apps/mobile/src/today-plan/calculations.ts`.

### comparison.window · definition · accepted

Weeks start Monday, locally except for [[groups.cow-calendar]].

| Screen | Current period | Default comparison |
| --- | --- | --- |
| Progress, N weeks | Settings' N calendar weeks through now, including this week | preceding N full weeks |
| Progress, This week (only choice when N = 1), and Today, week figures | this week through now | full previous week |
| Groups, At a glance total | selected week (through now if current), every current member | full previous week, same members |

Progress → Muscle → Sets offers Compare with Target, off by default per visit.
When on, compare against [[muscle.weekly-targets]] × selected weeks, counting
this week in full. Exercises show current contributions only. 3D colours
still follow [[comparison.colour-scale]].

Why: compare progress with past work or personal goals.
Code: `musclePeriodTarget` in `apps/mobile/src/preferences/targets.ts`, `apps/mobile/components/stats/progress-muscle-view.tsx`; `calendarWeekBounds`, `shiftCalendarWeeks` in `apps/mobile/src/utils/calendar-weeks.ts`; `computeProgressComparisons` in `apps/mobile/src/data/stats.ts`; the week window in `apps/mobile/src/progress-summary/calculations.ts`; `buildGroupWeekTotals` in `apps/mobile/src/groups/home-view-model.ts`.

### comparison.history-window · definition · accepted

Settings' History look-back selects N complete
Monday–Sunday weeks through today. On Monday–Saturday start on the Monday N
weeks before this week's Monday; on Sunday, N − 1 weeks before it. The current
partial week follows them. History display compaction never shortens this
window or the Weekly reference sample. Progress history remains bounded by it; only explicit exercise session
history expansion reads beyond it.

Why: chart and baseline share one sample.
Code: `historyWeekBounds` in `apps/mobile/src/utils/calendar-weeks.ts`;
`HistoryHeatmap` in `apps/mobile/components/stats/history-view.tsx`.

### comparison.colour-scale · presentation · accepted

Progress 3D Sets grade [[muscle.weekly-targets]] over [[comparison.window]],
capped at 100%: zero neutral, positive weak-to-strong. Volume grades rounded
percentage changes across body-wide finite extrema: gains middle-to-strong,
losses middle-to-weak, −100% neutral while scaling losses. Filters may rescale
Volume; rotation/selection cannot. Unchanged middle, empty/unavailable neutral,
`new`/overflow strongest outside extrema. Strong darkens in light, lightens in
dark unless Custom overrides. Both views use opaque fills and attenuated
selection colour, retain comparison, and omit legends. Wireframe outlines
triangles and selected anatomy.

Heatmap legends precede charts. Muscle Sets uses `% of target`, averaging
capped attainment across all selected muscles. Other metrics use `% of max`
over History look-back (daily Grid, weekly sums or strength bests).
Empty/all-zero samples stay neutral. Landscape stacks for selected exercises
or muscles use theme shades. The movable legend hides during week inspection.

Why: Sets show goal attainment; Volume shows period change; history shows training intensity.
Code: `apps/mobile/components/heatmaps/heatmap-metric.ts`;
`apps/mobile/components/heatmaps/TimelineHeatmap.tsx`;
`apps/mobile/components/stats/muscle-body-projection.ts`;
`apps/mobile/components/stats/muscle-wireframe-renderer.ts`.
