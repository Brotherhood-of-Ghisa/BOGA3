# Design Language

> **Owns:** the visual and interaction language of the mobile UI — colour roles,
> type, surface rules, emphasis, and how data is presented. Screen-agnostic.
> **Not here:** how a particular screen is laid out → `screen-map.md` and its
> components; cross-screen semantics → `ux-rules.md`; component inventory →
> `components-catalog.md`; design-source policy → `ai-design-policy.md`.
> **Load when:** building or reviewing any screen.

The app's one styling vocabulary, on every screen: the tokens in
`apps/mobile/components/ui/tokens.ts` (`uiFonts`, `uiGeometry`, `uiSpace`,
`uiTypography`, `uiIconSize`, `uiBorder`), the live colour roles and the primitives in
`apps/mobile/components/ui/` (`components-catalog.md`). This doc states the
rules; the token files hold the values. The retired legacy vocabulary is
blocked by a guardrail (`ux-rules.md` "Styling guardrails").

## 1. What the app is

Two modes, one language. **In-workout** is one-handed, mid-set, glanceable: one
obvious action, large figures, no decoration. **Out-of-workout** is exploratory:
dense, information-rich, scannable. The split is carried by *density and
emphasis*, never by a different visual vocabulary.

The voice is a brotherhood of geeks — the numbers are the point: 1RM, volume
and effort show wherever known, never behind a detail tap.

## 2. Colour roles

Semantic roles, not a palette: **a screen names the role, never the hex.**
Values are generated per theme; `useUiRoles()` is the only source;
`UiRoles` (`apps/mobile/components/ui/theme.ts`) documents each.

Invariants, gated in both modes by `apps/mobile/__tests__/ui-design-tokens.test.ts`:

- **One value per role.** Two roles that cannot be told apart are one role.
  Exempt: on-colour roles, named by their fill, `ink`-direction changes, and
  page inks and `inset` off Ink + paper.
  `accent` and `record` stay ΔE\*ab ≥ 5 from `danger`, `gain`, `loss` and the
  regimes.
- **`record` is never `accent`**, and clears 4.5:1 as text on `paper` and
  `surface`.
- **Each neutral family is one hue.** The three inks (`ink` → `ink-muted` →
  `ink-faint`) take the `text` seed's; in light mode `scrim`
  follows `ink`, at 42%. The grounds, rules and ramp take the
  `background` seed's. The shipped default keeps both at 75–95, chroma ≤ 10.
- **`surface` is a ground, never a foreground.** A label, glyph, ring or
  stroke on a filled role takes that fill's on-colour role: `onAccent`,
  `onSelection`, `onDanger`, or `onInk` on `ink` used as a fill. All four are
  white in light mode and black in dark. `apps/mobile/__tests__/ui-on-colour-guard.test.ts`
  rejects `surface` anywhere but a ground.
- **A wash is a tint of its role**, within 10° of its hue.
- **`danger` is fixed; `direction` sets `gain`/`loss`** (§6): `green-crimson`
  (default), `blue-orange` (Sage), or `ink` (sign only). Each pair shares one L\*,
  clearing 4.5:1 on `paper`/`surface`; `loss` stays off `danger`'s hue.

`regimeOlder` / `regimeNewer` are fixed categorical hues for the RM chart's
fitted periods, legible, apart from the `viz` ramp and gain/loss.

**Four seeds and `direction` make a theme** (`generateRoles(seeds)`):
`background`, `text`, `accent`, `record`. A seed sets hue and chroma; the
role sets its own fixed L\* — contrast depends on lightness, so the text floors
hold whatever the seed. In light mode `accent` and `record` are used as given;
their floors are the seed's.

**Two ladders, one set of seeds:** `generateRoles(seeds, mode)`. Each steps
four grounds, `well` < `paper` < `surface` < `raised` (tracks, page, cards,
fields), a card ≥ 4 L\* off the page; `inset`, inside a card (pressed and own
rows, strips), is `paper` but on Ink + paper. Ink + paper's third ladder,
one for both modes: a `text`-hued page (L\*13) under light-mode
`background` cards: alone, `paper` < `well` < `surface` < `raised`, as every
well sits on a card; its other floors hold on the cards. Words off a card
(`ground.tsx`) take `pageInk`, `pageInkMuted`, `pageInkFaint` (4.5 / 4.5 / 3:1
on it); elsewhere these are the inks (`ui-page-ink-guard.test.tsx`). A coloured word there keeps its role where it clears 4.5:1 on the page, else takes `pageInk` (an error behind a warning sign); a selected `ink` pill there is outlined in `pageInk`, the refresh spinner `pageInkMuted` (`text-roles.ts`, `ui-ink-paper-page-floors.test.tsx`). Light ≈ 90 / 92 / 97 / 100, so
`accent` and `record` (L\* ≤ 43) clear 4.5:1 on `paper`; `ink-faint` clears 3:1
on it and `surface`. Dark ≈ 7 / 10 / 15 / 20, `ink` at L\*95.
`accent` (L\*72, `onAccent` black) and `record` (L\*66) take their seed's hue;
`danger`, `gain`, `loss` and the regimes keep their light hues at L\*64;
`selection` turns white, `scrim` 60% black. The `viz` ramp lightens in even
steps on `background`'s hue (chroma ≥ 12), ending where `ink` holds 4.5:1.
The roles take the drawn mode's ladder; `useUiMode()` reads that mode.

**Choosing one.** A theme — Warm (default), Slate, Forest, Plum, Graphite
(neutral ground), Sage (tinted ground, deepest-step accent, `blue-orange`),
Ink + paper or Custom — per device, stored as
`boga3.appearance.v3`, `{theme, mode, custom}` (`theme-record.ts`). Each save
repaints every mounted screen (`theme-context.tsx`). With no record,
`boga3.appearance.v2` converts (a matching preset stays one, anything else
becomes the custom theme it drew), then the accent id `boga3.themePreset.v1`;
the first save writes the record, leaving both. A preset takes `mode`
([[appearance.ink-paper-mode]]): `light` (default), `dark` or `system` (the
phone's, followed live). Native UI is pinned to the drawn mode, unpinned under
`system`, since a pinned OS reports the pin (`theme-native.ts`). An unknown id,
an invalid record or an unreadable store opens, logged, in the default. `record`
stays brass across presets. Its editor: `ux-rules.md` "Appearance".

**Custom** (`theme-custom.ts`): a hue and strength per seed, highlight, ink
and ramp end; a direction. The page sets mode, L\* (0–100, quarter steps),
depth, borders. Roles keep hue, chroma and `paper` → `ink`
share, scaled 0–300%: depth the grounds and `viz0`, borders (absent, the
depth) the rules, a matching highlight's contrast `accent-wash`. Page, inks,
ramp ends, accent, record, an unmatched highlight: own, ungapped L\* (0–100), so
every sRGB colour is reachable.
Strengths share their L\*'s sRGB maximum. The ramp follows the page or runs
`viz1` → `viz4` via LCh thirds (short hue arc); Solid bars: [[appearance.solid-bars]]. Absent fields (and, until
moved, fixed-chroma strengths) draw as before; old `borders`/`viz` ignored.
Starts from the preset in use; floors ungated (`ui-theme-custom.test.ts`).

The launcher icon follows the drawn theme: each preset's `appIcon`
names one (Graphite, Ink + paper → Slate; Sage → Forest), one rainbow icon serves every
custom theme, Warm is default and fallback. The native boundary,
`apps/mobile/components/appearance/theme-app-icon.ts`, serializes requests,
retries after foregrounding, else falls back (logged) to the primary icon,
leaving a matching icon alone. `app.config.ts` bundles the PNGs in
`apps/mobile/assets/images/app-icons/` and supplies Android scheme filters to
every launcher alias. Seasonal identity follows [[appearance.november]]; its
alternates need a native build.

**Data visualisation:** the ramp grades **more**. Timeline stacks follow
[[comparison.colour-scale]]. `viz0` is
empty / rest, `viz1`…`viz4` weakest to strongest; even preset L\*
steps, so each bucket reads as "more" without hue; no step is `accent` or
`record`. **Text on a `viz` ground is `ink`**,
legends and deltas included; `Stat` takes
`ground="viz"`. **Colour is never the only channel** — counts and accessibility
labels still say how much. An empty `viz0` cell takes a `rule` hairline; a
bar's empty track is a well. A filter showing all its values at once marks the one in
force in `selection` (black; white in dark) with `onSelection` text
(`SegmentedControl`'s `selectedGround`): the history views. A `ToggleChip`,
one value with no unselected peer, carries `ink` on `surface`. Heatmap tiles and bars take no `selection` outline;
weekly selection is a caret and accessible state.

## 3. Typography

| Family | Weights | Use |
| --- | --- | --- |
| Archivo | 600/700/800 | headings, control labels, buttons, micro-labels |
| Source Sans 3 | 400/600 | body and prose |
| IBM Plex Mono | 500/600/700 | **every number** |

Figures are monospaced so digits align down a column — any list of measurements
depends on it. Micro-labels are Archivo 700 at **10px**
(`uiTypography.size.xxs`), tracked 0.1em, and carry units and legends.

**Embedded in the binary** via the `expo-font` config plugin
(`apps/mobile/app.config.ts`), so the OS registers the eight faces before JS
runs: no loading step, no flash of the system font. A screen names a face as
`{ fontFamily, fontWeight }` from `uiFonts`, the same pair on iOS and Android;
any weight not listed lands on the nearest embedded one. **Web gets system
fonts**, accepted: web is a dev convenience with no gate or parity promise.

**The type scale is eight ordinary rungs plus `timer` (104/124pt)** for a
fullscreen countdown (`uiTypography.size` / `lineHeight`), and the raw-literal
budgets in `apps/mobile/scripts/ui-guardrails.config.js` stay at 0. A size a
screen cannot express is a case for revising the scale, here and in `tokens.ts`,
never for an exception (`ux-rules.md` "Styling guardrails"); a design drawn off
the scale snaps onto it.

**The 38pt metric column** (`uiGeometry.metricValueWidth`, measured on device
at 390pt) fits a 1RM up to `999.9` and a five-digit volume with their 10px
legends; only a four-digit 1RM, which no lifter produces, overflows.

**Weight per figure.** Realised figures and option labels sit one embedded
weight lighter than the mocks drew them (too heavy on iOS), sizes on the scale. Running figures (weight × reps, the inline 1RM, VOL)
are Plex Mono **500**; a `record` figure is **700**. Sheet option labels are
Archivo **600**, the selected one **700**; headline figures stay Plex Mono 700,
micro-labels Archivo 700, sheet titles Archivo 800.

**Text roles.** A screen names what its text does and takes face, weight, size
and line-height from `useUiText()` (`apps/mobile/components/ui/text-roles.ts`); it
never assembles them itself. Decided 2026-10-27 on Today, where twenty mixes
had grown for nine jobs.

| Role | Face | For |
| --- | --- | --- |
| `pageTitle` | Archivo 800 · `xxl` | a page's own title |
| `sheetTitle` | Archivo 800 · `xl` | a sheet's title |
| `title` | Archivo 700 · `lg` | a card, section or tab title |
| `label` | Archivo 700 · `xxs` caps, tracked | a block's heading, a column header, a legend, a unit |
| `button` | Archivo 700 · `sm` caps, tracked | a button's label |
| `option` | Archivo 600 · `lg` | a row's name in a card; a form's action row |
| `optionLarge` | Archivo 600 · `xl` | a sheet's option row |
| `input` | Source Sans 400 · `base`, no line-height | typed text; a numeric field adds `inlineFigure` |
| `inputLarge` | Source Sans 400 · `lg`, no line-height | a search field's query |
| `body` | Source Sans 400 · `base` | a row's name, a line of prose |
| `bodyStrong` | Source Sans 600 · `base` | the name heading a block of lines |
| `meta` | Source Sans 400 · `sm`, muted | the supporting line under a name; an empty block's line |
| `figureHero` | Plex Mono 700 · `xxl` | a block's one headline number |
| `figureStat` | Plex Mono 700 · `xl` | a `Stat`'s headline figure |
| `figureLarge` | Plex Mono 600 · `lg` | a second headline number |
| `figure` | Plex Mono 500 · `base` | every number in a row or table, on `body`'s line |
| `figureSmall` | Plex Mono 500 · `sm`, muted | a quiet date, time or comparison |

Colour (`useUiTextTone()`: ink, muted, faint, accent, gain, danger, record) and one step of
emphasis (`uiTextEmphasis.strong`: mine, live, the gym) are modifiers, never new
roles; layout styles follow the role and set no type. A line mixing words and
figures keeps its word role and draws only the figures in Plex Mono 500
(`FigureText`). A heading's link into a fuller screen is
`ActionButton variant="link"`: its heading's micro-label, muted, with a chevron,
so it never outweighs the title. Today, Groups, Sessions, Progress, the
session flow (recorder, session view, completion, View Session, Train), the
session planner, the exercise screens (page, catalogue, editor, history, link,
shared exercise), Settings (its pages, Appearance, Profile, Gyms) and the app
shell (tab bar, stack header, More, connected agents, logs) take every text
from the roles, and so do the shared primitives in `apps/mobile/components/ui`
and the sync gate. Display art keeps its own type: the repeating timer's
countdown and phase, the Train START disc and the share image; the log viewer's
context dump, being code, stays wholly in Plex Mono (`figureSmall`). Nothing
else assembles type: an SVG tick or the native stack header, which take no
style object, read their role's fields.

## 4. Surfaces

- **One edge, the only shadow** (`apps/mobile/components/ui/edge.ts`): a card
  or control takes `uiEdge`, a `rule` hairline and a 1pt lift; a track
  `uiWell`, sunken; a static `Tag` the hairline alone. Outside `components/ui`
  a container draws no edge of its own (a guardrail); a row divider is a
  `ruleSoft` hairline.
- Cards are `surface` on `paper`, fields on a card `raised`; cards and
  controls take radius 4.
- Sheets are bottom-anchored with a dimmed backdrop (`scrim`), top radius 16,
  no hairline, and a `rule` handle. **Tapping outside or dragging the handle down
  dismisses; sheets carry no Cancel button.** A sub-page is the native iOS
  page sheet instead: grabber, title, X (`ux-rules.md` "Sheets").
- Tap targets ≥44; a compact control draws 28 (`compactControlHeight`), a
  framed icon 32 (`squareControl`), each keeping 44 by hit slop. Card-title step arrows: 44 across, vertically what
  the card holds. The iOS status bar and the tab bar are never redrawn in
  content.
- **Geometry lives in `uiGeometry`, spacing in `uiSpace`** — the one spacing
  scale — both in `apps/mobile/components/ui/tokens.ts`, which states what each
  value is for. **A screen derives its measures from these** instead of
  adding values, and spacing a design draws off-scale snaps to
  the scale (sheet gutters 20→16, sheet rows ≥60, interactive list rows ≥44).
  Passive rows inside a card do not acquire a separate tap-target minimum.
  A row's padding must not inflate an already full-height child control.
- The primitives implementing all of this live in
  `apps/mobile/components/ui/` (`components-catalog.md`).

**Compact compositions.** Cards, lists, tables and tiles share the current
vocabulary; semantic roles give prominence. List/table rows share line heights,
insets, alignment, separators and wrapping; nested contributors inherit them.
A whole-board action does not make passive rows independent targets. Never
shrink figures. Features own formatting, ranking and navigation; shared
presentation owns styling. For adopted scope and expansion, load `components-catalog.md`. For pattern selection and review, load
`docs/specs/08-ux-delivery-standard.md`.

### Compact list/table rows

Use `ListRow density="compact"`: ordinary names in `body`, selected/own names
in `bodyStrong`, numbers in `figure`. Content slots have `uiSpace.xs` vertical
insets. Passive one/two-line rows take nominally 28/48pt plus their
`uiBorder.width` / `ruleSoft` separator; native font metrics round to pixels.
Independent actions keep `tapTarget` without another inset around them.
Content actions and disclosures remain separate; wrapped content grows and
figures never shrink. StatsTableRow shares this foundation. Muscle tables use
Now / Prev / Δ columns, spoken as Now / Previous / Change; only the active sort
reserves an arrow. Numeric sort columns retain full targets. Nested contributors
inherit the parent header; standalone contributors keep a passive header.
Family headings use compact insets. Existing sheet/list option densities and
the Exercise table keep their recipes.

### Headline summary tiles

SummaryTile preserves the Group stats composition: `md` inset, `sm` between
CompactHeader and the metric content. WeekFigure and Stat keep their existing
headline, label and comparison roles and geometry. Feature readers supply the
values and comparisons; a tile adds no type, spacing or density override.
Controls governing multiple cards stay outside the tile.

## 5. Emphasis

**One primary action per screen**, in `accent`; a commit tick is an `accent`
ring until done, and shows the other state while pressed. Everything else is an
outline (`accent-wash` fill, 35% `accent` hairline, `accent` label) or a plain
text button. Two saturated buttons is a bug. A list row's own action (a
record's Certify / Withdraw) is a compact outline (`compactControlHeight` 28), its tap target kept at 44 by hit
slop.

**One superlative: `record`.** A figure that beats the lifter's all-time best is
bold `record`, and earns a band on the containing card where the screen has one.
Every other figure
takes its row's colour and weight — **no screen bolds the best value in the
current context**; `Stat` offers no `best` emphasis. Which sets are highlighted is [[set.row-figures]]: the exercise
page's set list and the session cards draw one band line per record. What
beats a record is `tech/training-metrics-contract.md` §3.

**State is carried by a control glyph**, not by a word: a filled check means
done, an `accent` ring means current, a dashed ring means planned. Planned items
render faded ([[set.row-figures]], §6).

## 6. Presenting data

- **One vocabulary for every exercise:** `Weight`, `Top weight`, `1RM` and
  `Volume`, never `e1RM`, `Added`, `External weight` or `Effective load`.
  Bodyweight contribution and dated readings may alter the calculation when the
  applicable capability is enabled, but normal data surfaces never expose the
  arithmetic. All weights are kg. Valid zero renders as a number (`0.0` for a
  Weight or 1RM ([[1rm.formula]]), `0` for Volume); `—` is reserved for invalid, failed or
  genuinely unavailable strict-group results. Long context wraps or gets a
  separate line instead of shrinking numeric figures.
- **One format per figure** — Weight `60.0`, 1RM `104.7` ([[1rm.formula]]),
  Volume `2560` — except Today’s tonnes ([[copy.no-weight-unit]]) (`tech/training-metrics-contract.md` §4,
  `format.ts`).
- **No thousands separators.** `2560`, not `2 560`.
- **A numeric change carries its direction** in its sign, and in colour: an
  improvement is `gain`, a decrease `loss`, and no direction — level,
  unavailable — stays `ink`. A figure with no earlier value to fall from
  (`new`) is an improvement. This holds for a change against an earlier period
  ([[comparison.change-display]]) and against a reference (a session's Volume
  on its median). The pair follows `direction` (§2), never the accent;
  `ink` leaves the sign alone. **Colour is never the only channel:**
  the figure still says `+3`, `−12%`, `0`, `new` or `—`. One rule, every
  change figure — `changeToneColourIn` (`components/ui/change-tone.ts`) is where
  it lives, and no screen picks a delta colour of its own. 3D muscles follow [[comparison.colour-scale]].
- **No `k` compaction.** `123456`, not `123k`: a six-digit volume fits a Plex
  Mono column.
- **No unit suffix inside an input.** The unit belongs in the field label.
- **Which figures a set row shows**, warm-ups and planned rows included, is
  [[set.row-figures]]. Unrealised figures are faded: values and legends in `ink-faint`.
