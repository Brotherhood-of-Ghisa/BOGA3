# Sprites

### sprites.settings · definition · accepted

| Choice | Rule |
| --- | --- |
| Sprites | Off by default; kept for this account on this device, never synced |
| Where | The workout timer (its bar and fullscreen, never Tools' timers) and the cards of the workout in progress, each with its own switch under Sprites |
| Which exercises | Only those given an animation by hand in the exercise editor (its row shows while Sprites is on), stored on Save; nothing is assigned automatically |
| Animations | Squat, Deadlift, Bench press, Pull-up, Bicep curl or Tricep pushdown; each plays every card mood its own way, and the timer is the same for all |
| Never | The set logger's rows and a finished session's cards |
| Character | One: a listed or custom colour per part, a hair style and an accessory |

Why: an experiment the lifter opts into, so it appears only where it was
asked for.
Code: `apps/mobile/src/preferences/model.ts`;
`apps/mobile/components/sprites/use-sprite-settings.ts`;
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
