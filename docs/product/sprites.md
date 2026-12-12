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
| Geezer | Plays a confirmed set's reps per Reps. Timed holds keep the idle pose. Reactions follow the set and exercise completion ([[sprites.workout-reactions]]). |
| Routine | Four sliders, shown with Sprites on. Reps: As logged (default) or 1–10, for BoGa on the Default logger and Geezer. On equipment: 0–60 s in 5 s steps, default 10 s. Idle: 1–15 min, default 5. Sleep: 1–30 min or Until woken (default). [[sprites.sleep]] |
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
the exercise animation's library. None skips the reaction. Back Squat waits
loaded without an idle, else racked. Geezer holds a set's final pose before its
reaction. After Complete exercise saves, Geezer plays Tough Day if the best
estimated 1RM is Way below your usual ([[mood.card-mood]]), else Celebration;
None returns at once.
Within a lift, BoGa on cards, loggers and Bottom never cuts or fades, and
leaves equipment for standing clips. It waits on it once when shown, or for On
equipment after unreacted reps; then stands through the long idle
([[sprites.sleep]]), breathing between Phone scroll, Fidget and Thinking: all
rotate, seeded by exercise, none twice running.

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
| Default exercise logger | 64 pt above Complete exercise. Tapping demos one rep or five kettlebell swings. Sleep: [[sprites.sleep]]. A confirmed rep set plays Reps, then any recent-form reaction ([[sprites.workout-reactions]]). |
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

BoGa on session cards, the Default logger, Geezer and Bottom shares one clock
per session. It runs from the latest set or wake, or the end of a play plus On
equipment; before any, from when the sprites first show. With Idle time T:

| From | Stage |
| --- | --- |
| 0 | The idle clips |
| T/3 | Bored: sighs, checks a watch, taps a foot |
| 2T/3 | Sits on the floor, nodding off |
| T | Asleep |
| T + Sleep | Gets up, stretches; the cycle restarts |

Until woken, it stays asleep. A logged set, a tap or a new cue wakes every
surface: up to standing, onto the equipment, then the rep. Stages come from
the clock, so a returning screen shows its stage at once; nothing ticks away.

The timer's sprite keeps its rule: never while a rest runs; once it ends, Over
for one rest length (the set's, however adjusted), then asleep. Repeating
timers never sleep.

Why: lifters choose how long their character waits; waiting as long again as
you rested means you have drifted off.
Code: `apps/mobile/src/sprites/mood.ts`;
`apps/mobile/src/sprites/last-activity.ts`;
`apps/mobile/src/sprites/long-idle.ts`;
`apps/mobile/components/sprites/sprite-set-playback.tsx`.
