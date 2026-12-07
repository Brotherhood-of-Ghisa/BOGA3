# Sprites

### sprites.settings · definition · accepted

| Choice | Rule |
| --- | --- |
| Sprites | Off by default, saved per account on this device |
| Placement | Workout cards and timer have separate switches. Mini defaults off and suppresses both. |
| Assignment | Save an animation in the exercise editor while Sprites is on. |
| Animations | Squat, Barbell Back Squat (imported picker and card reps), Deadlift, Bench press, Pull-up, Bicep curl or Tricep pushdown. Timer clips are shared. |
| Mini | The active exercise logger plays its lift. A saved completion loops for two seconds before returning. Reopening that exercise loops until a set is added. Returning from the workout picker with a new exercise card plays one jump. |
| Mini size | Double-tap cycles three sizes. Starts small and remembers the choice. |
| Never | Tools' timers, set rows or finished session cards |
| Character | Shared, with customisable colours, hair and accessory |

Why: an experiment the lifter opts into, so it appears only where it was
asked for.
Code: `apps/mobile/src/preferences/model.ts`;
`apps/mobile/components/sprites/use-sprite-settings.ts`;
`apps/mobile/components/sprites/workout-mini-host.tsx`;
`apps/mobile/components/session-view/session-floor-jump.tsx`;
`apps/mobile/components/sprites/animation-picker.tsx`.

### sprites.card-mood · calculation · accepted

Once every set is done, a card compares the session's best estimated 1RM
with the median of the best estimates from the exercise's last 6 completed
sessions that have one, across every gym and any age:

| This session vs that median | Mood |
| --- | --- |
| +2.5% or more | Above your usual |
| within ±2.5% | Your usual |
| −2.5% to −10% | Below your usual |
| lower | Way below |
| no estimate this session | Your usual |
| no earlier estimate | First time |

Before then, a done set plays a rep, and with no earlier estimate the card
shows First time from the start. A 1RM record (on a split exercise, its gym's,
[[gym.split]]) plays the PR at any point. Decorative, so the comparison keeps
neither the History look-back ([[comparison.allowed-periods]]) nor the gym split.

Why: recent form, not the all-time best, so a layoff, deload or technique
change does not read as failing for weeks.
Code: `apps/mobile/src/sprites/mood.ts`; `apps/mobile/src/sprites/recent-form.ts`.
