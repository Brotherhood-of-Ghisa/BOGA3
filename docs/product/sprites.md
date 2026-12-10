# Sprites

### sprites.settings · definition · accepted

| Choice | Rule |
| --- | --- |
| Sprites | Off by default, per account on this device |
| Session overview | Off, Cards or Platform. Defaults to Cards. |
| Exercise logger | Off, Default or Geezer. Defaults to Default. |
| Timer | Independent switch. |
| Assignment | With Sprites on, the editor assigns the animation for Cards and the logger. |
| Animations | Picker groups lifts by library. Duplicate choices name their library. |
| Geezer | Plays the logged reps of a confirmed set. Timed holds keep the idle pose. Reactions follow the set and exercise completion ([[sprites.workout-reactions]]). |
| Umarell | Separate opt-in for every active logger. Customise saves one of three designs. |
| Floating controls | Umarell starts left, Geezer right. Drag either and double-tap to cycle its saved size. |
| Character | Colours, hair and accessory apply to both libraries. The preview library follows you across Sprites, Customise and custom colour. |

Why: an experiment the lifter opts into, so it appears only where it was
asked for.
Code: `apps/mobile/src/preferences/model.ts`;
`apps/mobile/components/sprites/use-sprite-settings.ts`;
`apps/mobile/components/sprites/workout-mini-host.tsx`;
`apps/mobile/components/sprites/character-settings.tsx`;
`apps/mobile/components/sprites/sprite-preview.tsx`;
`apps/mobile/components/session-view/session-platform.tsx`;
`apps/mobile/components/sprites/animation-picker.tsx`;
`apps/mobile/src/sprites/animations.ts`.

### sprites.workout-reactions · definition · accepted

Customise saves one Celebration and Tough Day choice, plus a separate Idle
choice for each library, per account on this device. Default uses the
library's own clip. An exercise-specific clip takes priority when the pose
requires it. BoGa can wait standing or scroll its phone. Barbell Back Squat
defaults to waiting loaded. In Geezer, Phone scroll and Mirror check wait
with the bar racked. Geezer picks it up for the set and racks it before idle or
a full reaction. After reps, Geezer holds its final pose and can react to
its estimated 1RM against recent form. After Complete exercise saves, Geezer
plays Tough Day if the best 1RM is Way below your usual ([[sprites.card-mood]])
and Celebration otherwise, using choices from the exercise's library. Reduce
Motion shows a still frame.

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
| Platform | Starts at the gym summary. Between exercise cards, three cartwheels on the departure edge precede an aerial to the landing edge. Kettlebell Swing and BoGa lifts play on arrival. Others get a generic move. |
| Default exercise logger | 64 pt above Complete exercise. Tapping demos one rep or five kettlebell swings. After rest expiry, BoGa sleeps until logger interaction. A confirmed rep set plays the logged reps and reacts to the set's 1RM against recent form ([[sprites.card-mood]]). |
| Reduce Motion | Sprites display still frames. |
| Never | The set logger's rows, or a finished session's cards and exercise page |

Why: decorative movement keeps workout controls and figures readable.
Code: `apps/mobile/components/session-view/session-platform.tsx`;
`apps/mobile/components/sprites/exercise-page-sprite.tsx`;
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
loaded for First time and shares both below-usual reactions.

Why: recent form, not the all-time best, so a layoff, deload or technique
change does not read as failing for weeks.
Code: `apps/mobile/src/sprites/mood.ts`; `apps/mobile/src/sprites/recent-form.ts`.
