# Sprites

### sprites.settings · definition · accepted

| Choice | Rule |
| --- | --- |
| Sprites | Off by default, per account on this device |
| Session overview | Off, Cards, Platform or Bottom. Defaults to Cards. |
| Exercise logger | Off, Default or Geezer. Defaults to Default. |
| Timer | Independent switch. |
| Assignment | With Sprites on, the editor assigns the animation every placement plays. |
| Animations | Picker groups lifts by library; duplicates name theirs. |
| Geezer | Plays a confirmed set's logged reps. Timed holds keep the idle pose. Reactions follow the set and exercise completion ([[sprites.workout-reactions]]). |
| Umarell | Separate opt-in for every active logger. Customise saves one of three designs. |
| Floating controls | Umarell starts left, Geezer right. Drag either; double-tap cycles its saved size. |
| Character | Colours, hair and accessory apply to both libraries; the preview follows you across Sprites, Customise and custom colour. |

Why: an experiment the lifter opts into, so it shows only where asked for.
Code: `apps/mobile/src/preferences/model.ts`;
`apps/mobile/components/sprites/use-sprite-settings.ts`;
`apps/mobile/components/sprites/workout-mini-host.tsx`;
`apps/mobile/components/sprites/character-settings.tsx`;
`apps/mobile/components/sprites/sprite-preview.tsx`;
`apps/mobile/components/session-view/session-platform.tsx`;
`apps/mobile/components/sprites/animation-picker.tsx`;
`apps/mobile/src/sprites/animations.ts`.

### sprites.workout-reactions · definition · accepted

Customise saves Celebration and Tough Day per library, and Idle for Exercise
Sprites only, per account on this device: None or a clip. Cards and logger use
the animation's library. None skips the reaction. Back Squat waits
loaded without an idle, else racked. Geezer holds a set's final pose before its
reaction. After Complete exercise saves, Geezer plays Tough Day if the best
estimated 1RM is Way below your usual ([[mood.card-mood]]), else Celebration;
None returns at once.
Within a lift, BoGa on cards, loggers and Bottom never cuts or fades, and
leaves equipment for standing clips. It waits on it once when shown, or after
unreacted reps; then stands until the next rep, breathing between Phone scroll,
Fidget, Thinking, keepy-uppies, juggling, dancing and scratching: all rotate,
exercise-seeded, none twice running.

Why: lifters choose how their character waits and reacts.
Code: `apps/mobile/components/sprites/sprites-settings.tsx`;
`apps/mobile/src/sprites/reactions.ts`;
`apps/mobile/components/sprites/workout-mini-selection.ts`;
`apps/mobile/components/sprites/workout-mini-overlay.tsx`;
`apps/mobile/components/sprites/card-sprite.tsx`;
`apps/mobile/components/sprites/exercise-page-sprite.tsx`;
`apps/mobile/components/sprites/boga-routine-player.tsx`;
`apps/mobile/src/sprites/idle-clips.ts`.

### sprites.placement · presentation · accepted

| Place | Rule |
| --- | --- |
| Timer | Its bar and fullscreen, never Tools' timers. Rest timers sleep per [[sprites.sleep]]. |
| Session cards | Right after the exercise's name: Small, Medium or Large (32, 48 or 64 pt), Medium by default. Reps: [[mood.card-mood]]. |
| Platform | Starts at the gym summary. Between cards, three cartwheels on the departure edge precede an aerial to the next edge. Landings play the assigned lift from either library. Missing or unknown assignments get a generic move. |
| Bottom | On + Add exercise, active sessions only: [[sprites.bottom-replay]] |
| Default exercise logger | 64 pt above Complete exercise. Tapping demos one rep or five kettlebell swings. Sleep: [[sprites.sleep]]. A confirmed rep set plays its reps, then any recent-form reaction ([[sprites.workout-reactions]]). |
| Reduce Motion | Still frames only. |
| Never | The set logger's rows, or a finished session's cards and exercise page |

Why: decorative movement keeps workout controls and figures readable.
Code: `apps/mobile/src/sprites/idle.ts`.

### sprites.bottom-replay · definition · accepted

The Bottom sprite (64 pt) replays the last logged set, sleeping per
[[sprites.sleep]]:

| When | It plays |
| --- | --- |
| The overview shows a newer logged set | 3 reps of its lift, whatever was logged, then the logger's reaction ([[sprites.workout-reactions]]), then idle |
| Several sets logged while away | Once |
| Returning to the overview | Nothing |
| Tap | That play again, reaction included; it wakes |
| Tap before any set | Only a wake |
| No assigned lift | Idle only |

After an app restart, a tap replays the last done set in card order, without a
reaction.

Why: one character recaps the set you just logged, not on every visit.
Code: `apps/mobile/components/sprites/session-bottom-sprite.tsx`;
`apps/mobile/src/sprites/last-activity.ts`.

### sprites.sleep · calculation · accepted

The timer's, the Default logger's and the Bottom sprites fall asleep:

| State | Asleep |
| --- | --- |
| Rest countdown running | Never |
| Rest countdown finished | One rest length after it ended: the rest's set length, however you adjusted the countdown |
| No countdown | 5 minutes after the last logged set or wake |

A logged set, a logger touch or a Bottom tap wakes the logger and Bottom sprites, holds off a
finished rest's sleep and restarts the 5 minutes. Only sets and wakes since the
app last opened count; with none and no countdown, it stays awake. The timer's
sprite plays Over until one rest length has passed, then sleeps. Repeating
timers never sleep.

Why: waiting as long again as you rested means you have drifted off.
Code: `apps/mobile/src/sprites/mood.ts`;
`apps/mobile/src/sprites/last-activity.ts`;
`apps/mobile/components/sprites/sprite-set-playback.tsx`.
