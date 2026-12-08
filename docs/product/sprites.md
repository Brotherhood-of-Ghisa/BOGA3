# Sprites

### sprites.settings · definition · accepted

| Choice | Rule |
| --- | --- |
| Sprites | Off by default, per account on this device |
| Session overview | Off, Cards or Platform. Defaults to Cards. |
| Exercise logger | Off, Default or Geezer. Defaults to Default. |
| Timer | Independent switch. |
| Assignment | With Sprites on, the editor assigns the animation for Cards and the logger. |
| Animations | BoGa has Squat, Deadlift, Bench press, Pull-up, Bicep curl and Tricep pushdown. Exercise Sprites has Barbell Back Squat, Preacher Curl, Seated Leg Curl Machine, Seated Leg Extension Machine and Dumbbell Arnold Press. |
| Geezer | Idles, plays one rep per confirmed set, and reacts on completion ([[sprites.workout-reactions]]). |
| Umarell | Separate opt-in for every active logger. Customise saves one of three designs. |
| Floating controls | Umarell starts left, Geezer right. Drag either and double-tap to cycle its saved size. |
| Character | Customisable colours, hair and accessory |

Why: an experiment the lifter opts into, so it appears only where it was
asked for.
Code: `apps/mobile/src/preferences/model.ts`;
`apps/mobile/components/sprites/use-sprite-settings.ts`;
`apps/mobile/components/sprites/workout-mini-host.tsx`;
`apps/mobile/components/sprites/character-settings.tsx`;
`apps/mobile/components/session-view/session-platform.tsx`;
`apps/mobile/components/sprites/animation-picker.tsx`.

### sprites.workout-reactions · definition · accepted

Customise saves one Celebration, Tough Day and Idle choice per account on
this device. Each picker lists choices by library. Default uses the library's
own clip. An exercise-specific clip takes priority when the pose requires it.
BoGa can wait standing or on its phone. Barbell Back Squat waits with the bar
loaded, reacts in that stance between sets, and racks it for full reactions.
The seated lifts scroll on their phones. Arnold press sets both dumbbells
down before scrolling. Seated lifts use their own completion reactions.
After Complete exercise saves, Geezer plays Tough Day if the best 1RM is Way
below your usual ([[sprites.card-mood]]) and Celebration otherwise. It uses
the saved choice when it belongs to the exercise's library. Reduce Motion
shows a still frame.

Why: lifters can choose how their character waits and reacts.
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
| Platform | The gym summary’s top edge is the starting point. The first exercise starts the first jump. Exercise-card bottom edges are the ledges. The BoGa sprite jumps and does reps. An exercise outside BoGa gets a generic move. |
| Default exercise logger | 64 pt above Complete exercise. Does one demo rep on tap. After rest expiry, BoGa sleeps until logger interaction. A confirmed rep set plays the logged reps and reacts to the set's 1RM against recent form ([[sprites.card-mood]]). |
| Reduce Motion | Sprites display still frames. |
| Never | The set logger's rows, or a finished session's cards and exercise page |

Why: decorative movement keeps workout controls and figures readable.
Code: `apps/mobile/components/sprites/exercise-page-sprite.tsx`;
`apps/mobile/src/sprites/idle.ts`.

### sprites.card-mood · calculation · accepted

After the last set, compare the best estimated 1RM to the median of the bests
from the last 6 completed sessions with an estimate, across all gyms:

| This session vs that median | Mood |
| --- | --- |
| +2.5% or more | Above your usual |
| within ±2.5% | Your usual |
| −2.5% to −10% | Below your usual |
| lower | Way below |
| no estimate this session | Your usual |
| no earlier estimate | First time |

Before the last set, done sets play a rep. A 1RM record plays the PR
anytime (gym-scoped when split, [[gym.split]]). Comparison ignores History's
look-back ([[comparison.allowed-periods]]) and gym split. Back Squat stays
loaded for First time and shares both below-usual reactions. Seated lifts
scroll for First time and use distinct reactions.

Why: recent form, not the all-time best, so a layoff, deload or technique
change does not read as failing for weeks.
Code: `apps/mobile/src/sprites/mood.ts`; `apps/mobile/src/sprites/recent-form.ts`.
