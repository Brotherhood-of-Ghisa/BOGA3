# Muscle

### muscle.set-count · definition · accepted

A Primary muscle gets one working set and an included Secondary gets ½
([[muscle.secondary-filter]]).
Reported muscles and Progress selections count each set once at its strongest
eligible role. Expanded Timeline stacks split tied credit equally. Recovery
daily family totals and [[muscle.recovery-target-status]] add eligible
children before rounding. Other family figures deduplicate. Neither family
figure is a physical-session total.

Volume divides its base equally among Primaries, plus a ½ pool among included
Secondaries. Allocation precedes filtering and combining. Combined muscles
and Progress selections add surviving shares across roles. Absent pools and
filtered shares stay unused. Stabilizers and stored weights add nothing.
Exercise figures stay unchanged.

Figures and speech use at most one decimal. Today and Progress round headline
set totals down (`½`, `<1` below one). Changes subtract displayed figures.

<!-- fact-table: muscle.set-count -->
| Working sets mapped to one muscle | It gets |
| --- | --- |
| 3 primary | 3 |
| 3 secondary | 1.5 |
| 2 primary, 3 secondary | 3.5 |
| 1 set, duplicate roles on the same raw muscle | 1 |
| 3 sets, one of two primaries | 3 |
| 1 set, one of three primaries | 1 |
| 3 sets, one of two secondaries | 1.5 |
| 4 stabilizer | 0 |

Why: Sets describe direct work with optional secondary half-credit; Volume
describes attributed work with bounded role pools.
Code: `collectMuscleSetContributions`, `countMuscleSets` and `applyMuscleReport`
in `apps/mobile/src/data/muscle-analytics.ts`; the whole-set display is
`formatWholeSetCount` in `apps/mobile/src/exercise-calculations/format.ts`.

### muscle.secondary-filter · presentation · accepted

Two account-synced settings set the defaults for muscle figures: `Sets: Primary only`
(new-account default on) and `Volume: Primary only` (default off). Existing
accounts preserve their old secondary Sets choice; the new Volume choice
starts off. Explicit saved choices survive upgrades. Targets stay unchanged.
Progress offers independent visit overrides. Recovery offers a visit override
for Sets. Muscle history inherits the choices its source passes, and its
`Sec`/`Pri` chip changes only the displayed metric. Filtering never redistributes
Volume. Secondary-only work may show zero Sets in Recovery and positive Volume.

Code: `apps/mobile/src/preferences/`, `apps/mobile/components/today/use-today-plan.ts`; `collectMuscleSetContributions` in
`apps/mobile/src/data/muscle-analytics.ts`.

### muscle.report-groups · definition · accepted

Each muscle (catalogue entry or custom) is On, Off, or in one **combined
muscle**, per account, synced. A combined muscle has a name and one family,
fixed at creation; only its family's muscles join, one is enough; another
family's member reads as its own muscle. It reports under its own key, never
an entry's id. Off keeps membership; On restores it. "Start from Broad"
replaces every combined muscle with the Broad template's 11, tracking
unchanged; deleting one returns its members to their own muscles. A Broad
choice made before combined muscles reads as the template until a device stores
it, once; older builds then show those members as their own. `Group by muscle
family` arranges reported muscles in Progress and Recovery, never exposing
anatomy inside a combined muscle.

Why: users merge what they train together, without a fixed preset.
Code: `apps/mobile/src/data/combined-muscles.ts`; `apps/mobile/src/data/muscle-report-setup.ts`; `apps/mobile/src/data/muscle-report-settings.ts`; `applyMuscleReport` in `apps/mobile/src/data/muscle-analytics.ts`; `apps/mobile/src/preferences/muscle-setup-view.ts`.

### muscle.weekly-targets · definition · accepted

Weekly working-set targets repeat until changed, per account, synced on each
device's next sync. On upgrade the first device to sync uploads
its targets (the later of two wins); a device finding them adopts
them. Single uses the default for every muscle; Per muscle uses an override or
the live default. Overrides are one map by reported muscle, kept across setup
changes. Older per-setup overrides migrate once: the account's setup keeps its
own, Broad ones moving to their combined muscle; older builds' later edits no
longer reach current ones. Mode changes and disabling retain overrides. Targets list only enabled reported muscles.
Clearing an override restores inheritance; targets are positive
whole numbers.

History Sets grading (period-scaled), Today's week column and Recovery's
default order use each reported muscle's effective target.

Why: individual training goals without losing a shared fallback.
Code: `apps/mobile/src/preferences/muscle-targets.ts`; `legacyMuscleTargets` in `apps/mobile/src/data/combined-muscles.ts`; `deriveRecoveryRows` in `apps/mobile/src/today-plan/calculations.ts`; `apps/mobile/src/sync/muscle-target-adoption.ts`.

### muscle.recovery-target-status · calculation · accepted

Recovery family summaries show the full week's work over the sum of the
reported muscles' weekly targets ([[muscle.weekly-targets]]).
The numerator takes the gain colour only when every reported muscle is at
or above its own weekly target. Grouped Recovery ranks families by their
muscles' shortfalls, so surplus on one muscle cannot cover another.

Code: `apps/mobile/src/today-plan/calculations.ts` and `apps/mobile/components/today/plan-cards.tsx`.

### muscle.no-breakdown · presentation · accepted

Every screen, the exercise editor and search show only the user's muscles, never
an entry inside its muscle, except Settings → Muscles, where the setup is made. An exercise mapped to two entries of one muscle shows
it once, labelled by the strongest role. Adding a muscle maps its first tracked
member by sort order. Changing a role or removing it rewrites
tracked entries of the muscle. Mappings to untracked muscles are hidden and kept.

Why: a merged entry is gone, and an edit never deletes what the user cannot see.
Code: `resolveEditorMappings`: `apps/mobile/src/exercise-catalog/editor-model.ts`; `buildMuscleSetup`: `apps/mobile/src/exercise-catalog/muscle-setup.ts`; `apps/mobile/src/exercise-catalog/reported-muscles.ts`; searches: `apps/mobile/src/exercise-catalog/search.ts`.

### muscle.untracked · definition · accepted

An untracked muscle adds nothing to any muscle figure and is not shown. Exercise
figures (sets, Volume, records, 1RM) do not change. No line reports the dropped work.

Why: the user chose not to follow that muscle.
Code: `applyMuscleReport` in `apps/mobile/src/data/muscle-analytics.ts`.

