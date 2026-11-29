# Copy

### copy.no-subtitles · principle · accepted

Screen, sheet, card and section titles stand alone: no descriptive line beneath.

- **Test:** remove lines describing the thing; retain data: dates, durations,
  counts, `3 sets · 1RM 102.5`.
- **Bad:** "Your training at a glance" under `Today`.
- **Good:** `06-10-2026 · 52 min` under a session title.
- **Kept:** `<group> · group view` identifies otherwise-unknown ownership
  above group session titles (decided 2026-10-08).
- **Kept:** group board and records-log headers name the exercise, then the
  view beneath (`1RM leaderboard`, `Volume history`) (decided 2026-11-12).

### copy.no-inline-explanation · principle · accepted

Screens show data and controls: no explanatory footnotes, formulas, hints,
tutorials or rule provenance (`Rules N · …`).

- **Test:** replace explanations with clearer labels/design.
- **Exceptions:** a one-line Settings footnote for timing or status (`System follows the phone’s mode`, `Off by default while we try it` under Experiments); an error line with its
  action; an empty state's one line, never a tutorial; a destructive alert naming what goes (`its N sets`); the
  agent-consent page's grant; the explicitly opened RM curve and Counting explainers;
  phone placement in Bench angle.
- **Incomplete figures:** plain `Volume`, even when excluding uncalculable
  loads or kg a group cannot see.
- **Bad:** `Sets = primary + ½ secondary` under Sets by muscle.
- **Good:** `% of target` ramp: `0%`…`100%` ([[comparison.colour-scale]]).

### copy.blank-history · presentation · accepted

Figures without training (rest or outside the data) stay blank: no `Rest`,
`?`, dash or zero. Known zero stays numeric. Accessibility distinguishes rest,
unavailable and known zero.

Recovery family tiles show the numeric sum, including zero when no child
contributes; absent individual-muscle cells stay blank.

Why: distinguish missing data from measurements.
Code: `apps/mobile/components/heatmaps/calendar-tile.tsx`; `apps/mobile/components/heatmaps/WeeklyHeatmap.tsx`.

### copy.no-weight-unit · presentation · accepted

While kg is the sole weight unit, visible/spoken labels omit kg/kilograms,
including compound volume units. Retain `per side` and `%BW`. Stored
values, wire units and coaching/import payloads stay unchanged.
Today's weekly box and pace chart may show Volume in metric tonnes: `Tons`
in the weekly heading, `t` beside chart figures, spoken as tonnes. Display
tonnes rounded to one decimal place with trailing zeros removed.
Exercise names carry no generated unit suffix. Group percentage figures retain
small `%BW` units beside the value or in its column heading, including Volume. Shared-session set rows
abbreviate these to `%` with the existing inline metric labels and no column
headings. Spoken figures retain complete units.

Code: `apps/mobile/src/groups/competition-view-model.ts` and mobile label components.

### copy.calendar-dates · presentation · accepted

Date format pairs numeric, yearless short and compact named-month forms,
including Today. Compact days are unpadded; only year-first compact dates use
four-digit years. Spoken/edited dates stay full numeric; images follow
visible presentation. Preserve local days, stored instants and month-only,
weekday, relative and time-only roles.

| Date format | Yearless short | Compact complete |
| --- | --- | --- |
| `DD-MM-YYYY` | `17 Sep` | `17 Sep 26` |
| `MM-DD-YYYY` | `Sep 17` | `Sep 17 26` |
| `YYYY-MM-DD` | `Sep 17` | `2026 Sep 17` |

Compact timestamps append 24-hour time. Ranges share month/year where possible;
cross-year endpoints retain both years.

Calendar-week headings retain selected order and only the end date's four-digit
year, even across New Year.

- **Exception — native pickers:** iOS stays English: month/day for
  `MM-DD-YYYY`, day/month otherwise, including ISO. Android uses system date
  order and language. App-owned labels follow Date format.

Code: `apps/mobile/src/utils/local-time.ts`.

### copy.hold-duration · presentation · accepted

Hold entry uses `Time (s)`; closed rows use `s` and spoken labels say seconds.
The exercise choice is `Recording` / `Log as` with `Reps` and `Hold`.
There is one editable duration, without a timer, failure label or retained
suggested-versus-actual comparison.

Why: record the duration the person confirms, without inferring how the hold ended.
Code: `apps/mobile/components/exercise-page/set-entry-fields.tsx`; `apps/mobile/components/exercise-catalog/exercise-editor-screen.tsx`.

### copy.prediction-sides · presentation · accepted

A prediction side is named by its own chance, never decimal odds or a bare price: a price of 40 is `Yes 40%` and `No 60%`. No string uses a gendered pronoun for a member.

Why: one wording on every screen, so a chance is never mistaken for odds.
Code: `apps/mobile/src/groups/prediction-presentation.ts`.

### copy.prediction-so-far · presentation · accepted

A figure for a week in play is captioned `so far` (`32 sets so far`, `Best so far 150.0`) and shown only until the week settles; an e1RM line's caption adds its target (`Best so far 150.0 · Target 168.0`).

Why: a figure in play must not read as the result.
Code: `apps/mobile/src/groups/prediction-presentation.ts`.

### copy.prediction-blocks · presentation · accepted

A market's money reads under Risks and Wins columns named once in the card header (settled: Risked and Result). A market's bets sit under `Bet` / `Bets` with `12.50 in play`, its open offers under `Offer` / `Offers` with `2.50 open`; an offer shows what is still open and what that would win. The viewer's own AI carries `Own`.

Why: one reading of every bet and offer, with the figures named once, not on each line.
Code: `apps/mobile/components/groups/prediction-blocks.tsx`.

### copy.prediction-market-page · presentation · accepted

A market's page leads with its statement and one figure line: the result once settled (`No won · 38 sets`, an e1RM line with its target), `so far` while in play, else an e1RM line's target. A tag names the week (`Open`, `In play`, `Closed` once over, `Settled`) beside `Closes in 1d 4h` or the week's dates. Bets and Offers are cards; bets read `12.50 in play` (settled: `12.50 · 5.00 moved`). An offer reads `2.50 open of 10.00` (a counter is tagged `Counter`), a released one `Expired` or `Withdrawn` with `2.50 released`. Thread entries read `Blair · ChatGPT took Yes 40% · 5.00` with `Bet: 12.50 in play`, `offered`, `countered with … Answers Yes 40% from …`, `Expired: 2.50 of Alex · Claude's No 60%` and `Result: No won · 38 sets`; an offer that matched in full as it was posted is its take alone.

Why: the same side wording, figures and captions on the overview and the market page.
Code: `apps/mobile/components/groups/prediction-thread-page.tsx`; `apps/mobile/src/groups/prediction-presentation.ts`.
