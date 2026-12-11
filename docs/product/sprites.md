# Sprites

### sprites.settings · definition · accepted

| Choice | Rule |
| --- | --- |
| Sprites | Off by default, per account on this device |
| Session overview | Off, Cards, Platform or Bottom. Defaults to Cards. |
| Exercise logger | Off, Default or Geezer. Defaults to Default. |
| Timer | Independent switch. |
| Assignment | With Sprites on, the editor assigns the animation every placement plays. |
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

Customise saves Celebration, Tough Day and Idle separately for BoGa and
Exercise Sprites, per account on this device. Each choice is None or a named
clip. Cards and the logger use the exercise animation's library. None skips the
reaction. Back Squat waits loaded without a selected idle. With an idle clip,
the logger racks the bar to wait and picks it up before a set. After reps, Geezer
holds the final pose before its set reaction. After Complete exercise saves,
Geezer plays Tough Day if the best estimated 1RM is Way below your usual
([[sprites.card-mood]]) and Celebration otherwise. With None, it returns as soon
as the save finishes. On the Default logger and Bottom sprite, BoGa lifts
change state without cuts, except between scenes.
Reduce Motion shows a still frame.

Why: lifters can choose how their character waits and reacts.
Code: `apps/mobile/components/sprites/character-settings.tsx`;
`apps/mobile/components/sprites/sprites-settings.tsx`;
`apps/mobile/src/sprites/reactions.ts`;
`apps/mobile/components/sprites/workout-mini-selection.ts`;
`apps/mobile/components/sprites/workout-mini-overlay.tsx`;
`apps/mobile/components/sprites/card-sprite.tsx`;
`apps/mobile/components/sprites/exercise-page-sprite.tsx`;
`apps/mobile/components/sprites/boga-routine-player.tsx`.

### sprites.placement · presentation · accepted

| Place | Rule |
| --- | --- |
| Timer | Its bar and fullscreen, never Tools' timers. Rest timers sleep per [[sprites.sleep]]. |
| Session cards | Right after the exercise's name, Small, Medium or Large (32, 48 or 64 pt), Medium by default |
| Platform | Starts at the gym summary. Between cards, three cartwheels on the departure edge precede an aerial to the next edge. Landings play the assigned lift from either library. Only missing or unknown assignments get a generic move. |
| Bottom | On + Add exercise, active sessions only: [[sprites.bottom-replay]] |
| Default exercise logger | 64 pt above Complete exercise. Tapping demos one rep or five kettlebell swings. Sleep: [[sprites.sleep]]. A confirmed rep set plays its reps, then any recent-form reaction ([[sprites.workout-reactions]]). |
| Reduce Motion | Sprites display still frames. |
| Never | The set logger's rows, or a finished session's cards and exercise page |

Why: decorative movement keeps workout controls and figures readable.
Code: `apps/mobile/components/session-view/session-platform.tsx`;
`apps/mobile/components/sprites/exercise-page-sprite.tsx`;
`apps/mobile/components/sprites/session-bottom-sprite.tsx`;
`apps/mobile/src/sprites/idle.ts`.

### sprites.bottom-replay · definition · accepted

The Bottom sprite (64 pt) replays the last logged set, sleeping per
[[sprites.sleep]]:

| When | It plays |
| --- | --- |
| The overview shows a newer logged set | 3 reps of its lift, whatever was logged, then the logger's reaction ([[sprites.workout-reactions]]), then idles |
| Several sets logged while away | Once |
| Returning to the overview | Nothing |
| Tap | That play again, reaction included; it wakes |
| Tap before any set | Only a wake |
| No assigned lift | Idle only |

After an app restart, a tap replays the last done set in card order, without a
reaction.

Why: one character recaps the set you just logged without replaying on every
visit.
Code: `apps/mobile/components/sprites/session-bottom-sprite.tsx`;
`apps/mobile/src/sprites/last-activity.ts`.

### sprites.sleep · calculation · accepted

The timer's, the Default logger's and the Bottom sprites fall asleep:

| State | Asleep |
| --- | --- |
| Rest countdown running | Never |
| Rest countdown finished | One rest length after it ended: the rest's set length, however you adjusted the countdown |
| No countdown | 5 minutes after the last logged set or wake |

Logging a set, touching the logger or tapping the Bottom sprite wakes the logger
and Bottom sprites, holds off the finished rest's sleep and restarts the 5 minutes. Only sets and wakes since the app last
opened count; with none and no countdown it stays awake. The timer's sprite
plays Over until one rest length has passed, then sleeps. Repeating timers
never sleep.

Why: waiting as long again as you rested means you have drifted off.
Code: `apps/mobile/src/sprites/mood.ts`;
`apps/mobile/src/sprites/last-activity.ts`;
`apps/mobile/components/sprites/sprite-set-playback.tsx`.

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

Before the last set, done sets play a rep. A 1RM record requests Celebration
anytime (gym-scoped when split, [[gym.split]]). Above your usual requests
Celebration. Both below-usual moods request Tough Day ([[sprites.workout-reactions]]).
Comparison ignores History's look-back ([[comparison.allowed-periods]]) and gym split.

Why: recent form, not the all-time best, so a layoff, deload or technique
change does not read as failing for weeks.
Code: `apps/mobile/src/sprites/mood.ts`; `apps/mobile/src/sprites/recent-form.ts`.
