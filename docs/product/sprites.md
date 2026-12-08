# Sprites

### sprites.settings · definition · accepted

| Choice | Rule |
| --- | --- |
| Sprites | Off by default, per account on this device |
| Placement | Geezer defaults off and suppresses session and timer sprites. |
| Assignment | In the exercise editor while Sprites is on. |
| Animations | Squat, imported Barbell Back Squat, Deadlift, Bench press, Pull-up, Bicep curl, Tricep pushdown. Timer clips are shared. |
| Geezer in the exercise logger | Waits between sets. A confirmation plays one assigned rep. Celebrates for two seconds on completion ([[sprites.workout-reactions]]). |
| Geezer in the workout view | Jumps to each new card and waits for a tap. Keeps its ledge until workout end. |
| Umarell | Separate opt-in for every active exercise logger. Customise saves one of three designs. |
| Floating controls | Umarell starts left, Geezer right. Drag either independently and double-tap to cycle its saved size. |
| Character | Customisable colours, hair and accessory |

Why: an experiment the lifter opts into, so it appears only where it was
asked for.
Code: `apps/mobile/src/preferences/model.ts`;
`apps/mobile/components/sprites/use-sprite-settings.ts`;
`apps/mobile/components/sprites/workout-mini-host.tsx`;
`apps/mobile/components/sprites/character-settings.tsx`;
`apps/mobile/components/session-view/session-floor-jump.tsx`;
`apps/mobile/components/sprites/animation-picker.tsx`.

### sprites.workout-reactions · definition · accepted

Save one Celebration, Tough Day and Idle clip per account on this device
under Settings → Sprites → Customise.
Each choice defaults to None. Phone scroll loops while Geezer waits
between sets or on the workout overview. The saved Celebration plays on
Complete exercise. Medal plays once. None keeps the existing standing idle
and completion animation. Tough Day choices affect picker previews only.

Why: lifters can choose how their character waits and celebrates.
Code: `apps/mobile/components/sprites/character-settings.tsx`;
`apps/mobile/components/sprites/sprites-settings.tsx`;
`apps/mobile/src/sprites/reactions.ts`;
`apps/mobile/components/sprites/workout-mini-idle.tsx`;
`apps/mobile/components/sprites/workout-mini-overlay.tsx`.

### sprites.placement · presentation · accepted

| Place | Rule |
| --- | --- |
| Timer | Its bar and fullscreen, never Tools' timers |
| Session cards | Right after the exercise's name, Small, Medium or Large (32, 48 or 64 pt), Medium by default |
| Exercise page | 64 pt above Complete exercise, under the session switch. Idles until rest expires, sleeps until logger interaction, and does one demo rep on tap. On confirming a rep set, it plays the logged reps, then a reaction comparing that set's 1RM with recent form ([[sprites.card-mood]]). |
| Always playing | A mood plays once, then its last pose keeps moving; after a rep the lifter waits again; Reduce Motion shows one still frame |
| Never | The set logger's rows, or a finished session's cards and exercise page |

Why: inline artwork stays legible and the floating characters stay clear of input.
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
