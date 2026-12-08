# Sprites

### sprites.settings · definition · accepted

| Choice | Rule |
| --- | --- |
| Sprites | Off by default, saved per account on this device |
| Session overview | Off, Cards or Platform. Defaults to Cards. |
| Exercise logger | Off, Default or Geezer. Defaults to Default. Geezer replaces the inline exercise sprite. |
| Timer | Independent placement switch. |
| Assignment | Save an animation in the exercise editor while Sprites is on. |
| Animations | Squat, Barbell Back Squat (imported reps), Deadlift, Bench press, Pull-up, Bicep curl or Tricep pushdown. Timer clips are shared. |
| Geezer in the exercise logger | Waits between sets. A confirmation plays one assigned rep. Celebrates for two seconds on completion ([[sprites.workout-reactions]]). |
| Geezer size | Double-tap in the exercise logger cycles three sizes. Starts small and remembers the choice. |
| Character | Shared, with customisable colours, hair and accessory |

Why: an experiment the lifter opts into, so it appears only where it was
asked for.
Code: `apps/mobile/src/preferences/model.ts`;
`apps/mobile/components/sprites/use-sprite-settings.ts`;
`apps/mobile/components/sprites/workout-mini-host.tsx`;
`apps/mobile/components/session-view/session-platform.tsx`;
`apps/mobile/components/sprites/animation-picker.tsx`.

### sprites.workout-reactions · definition · accepted

Save one Celebration, Tough Day and Idle clip per account on this device.
Each choice defaults to None. Phone scroll loops while Geezer waits
between sets in the exercise logger. The saved Celebration plays on
Complete exercise. Medal plays once. None keeps the existing standing idle
and completion animation. Tough Day choices affect picker previews only.

Why: lifters can choose how their character waits and celebrates.
Code: `apps/mobile/components/sprites/sprites-settings.tsx`;
`apps/mobile/src/sprites/reactions.ts`;
`apps/mobile/components/sprites/workout-mini-idle.tsx`;
`apps/mobile/components/sprites/workout-mini-overlay.tsx`.

### sprites.placement · presentation · accepted

| Place | Rule |
| --- | --- |
| Timer | Its bar and fullscreen, never Tools' timers |
| Session cards | Right after the exercise's name, Small, Medium or Large (32, 48 or 64 pt), Medium by default |
| Platform | The gym summary’s top edge is the starting point. The first exercise starts the first jump. Exercise-card bottom edges are the ledges. The sprite visits new ledges, keeps jumping and does reps. Taps pass through. |
| Default exercise logger | Idles until rest expires, sleeps until logger interaction, and does one demo rep on tap. A confirmed rep set plays the logged reps and reacts to the set's 1RM against recent form ([[sprites.card-mood]]). |
| Reduce Motion | Sprites display still frames. |
| Never | The set logger's rows, or a finished session's cards and exercise page |

Why: decorative movement can reflect the workout while leaving logging controls available.
Code: `apps/mobile/components/sprites/exercise-page-sprite.tsx`;
`apps/mobile/src/sprites/idle.ts`.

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
