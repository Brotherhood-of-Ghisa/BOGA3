# Sprites

### sprites.settings · definition · accepted

| Choice | Rule |
| --- | --- |
| Sprites | Off by default, per account on this device |
| Session overview | Off, Cards (default), Platform or Bottom. |
| Exercise logger | Off, Default (default) or Floating. |
| Timer | Independent switch. |
| Assignment | With Sprites on, choose an animation and preview the view from 0° (side) to 90° (front) in one-degree steps. Save stores both per exercise for every placement. |
| Animations | One choice per movement. |
| Floating | Timed holds keep the idle pose; reacts per [[sprites.workout-reactions]]. |
| Routine | Reps, On equipment, Idle and Sleep sliders, with Sprites on ([[sprites.sleep]]). Reps (default As logged): on both loggers. |
| Umarell | Opt-in for every active logger; Customise saves one of three designs. |
| Floating controls | Umarell starts left, the character right; drag either, double-tap cycles its saved size. |
| Character | Colours, hair and accessory follow the character ([[sprites.character]]). |

Why: an experiment the lifter opts into, so it shows only where asked for.
Code: `apps/mobile/src/preferences/model.ts`;
`apps/mobile/src/sprites/routine-settings.ts`;
`apps/mobile/components/sprites/sprites-settings.tsx`;
`apps/mobile/components/sprites/use-sprite-settings.ts`;
`apps/mobile/components/sprites/workout-mini-host.tsx`;
`apps/mobile/components/sprites/character-settings.tsx`;
`apps/mobile/components/sprites/sprite-preview.tsx`;
`apps/mobile/components/session-view/session-platform.tsx`;
`apps/mobile/components/sprites/animation-picker.tsx`;
`apps/mobile/src/sprites/animations.ts`.

### sprites.character · definition · accepted

One procedural rig generates every movement in the app. Customise starts
with Bogus. Resolution controls detail for both presets at the same display
size. 32×32 uses flat fills and simple equipment, 48×48 adds shadows and
64×64 keeps full shading and equipment detail.
Changing preset or resetting restores proportions, default camera
and resolution (Bogus 32×32, Geezer 64×64), keeping colours and style. Size
adjusts head size and torso, arm and leg widths. Length adjusts torso, arms
and legs. Older profiles use their preset resolution and retain earlier edits.
Older assignments keep their original view until edited. Saved angles override the default camera on both presets.

Why: one character follows the lifter everywhere.
Code: `apps/mobile/src/sprites/animations.ts`;
`apps/mobile/components/sprites/unified-settings.tsx`;
`apps/mobile/src/sprites/unified-motion.ts`;
`apps/mobile/src/sprites/unified-art.ts`.

### sprites.showcase · definition · accepted

Settings → Sprites → Animation showcase is always offered, Sprites on or off.
It plays a chosen lift and triggers any rest stage, reps, set or
completion reaction, or idle clip from the frame on screen, as a workout surface
would; Getting up plays only from Asleep. Speed: Paused (step one frame), ¼×,
½× or 1×.

Why: every state and transition can be checked without staging a workout.
Code: `apps/mobile/components/sprites/animation-showcase.tsx`;
`apps/mobile/src/sprites/showcase.ts`.

### sprites.workout-reactions · definition · accepted

Customise saves Celebration, Tough Day and Idle per account locally. None
skips a reaction. Earlier settings prefer named BoGa reactions, then Exercise
reactions, and the Exercise idle. Rotate cycles through clips by exercise.

On completion, an exercise's reaction (a card after its last set, the floating logger
after Complete exercise) judges its best working-set estimated 1RM against the
1RM record before the session; a first time plays none. A single set reacts
only with Celebration, when it took that record; Bottom replays the logger's.
Each surface uses its screen's record (the page's follows Past records'
gym filter); they need not match.
Sprites bridge between states, leave equipment for standing clips and idle
between sets ([[sprites.sleep]]).

Why: lifters choose how their character waits and reacts.
Code: `apps/mobile/components/sprites/sprites-settings.tsx`;
`apps/mobile/src/sprites/mood.ts`;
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
| Session cards | Right after the exercise's name: Small, Medium or Large (32, 48 or 64 pt), Medium by default. Reactions: [[sprites.workout-reactions]]. |
| Platform | Starts at the gym summary. Between cards, three cartwheels on the departure edge precede an aerial to the next edge. Landings play the assigned lift. Missing or unknown assignments get a generic move. |
| Bottom | On + Add exercise, active sessions only: [[sprites.bottom-replay]] |
| Default exercise logger | 64 pt above Complete exercise. Tapping demos one rep or five kettlebell swings. Sleep: [[sprites.sleep]]. A confirmed rep set plays Reps, then any set reaction ([[sprites.workout-reactions]]). |
| Reduce Motion | Still frames; no walking. |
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
| No assigned lift | Idle and walks only |
| Between plays | Sprites walk along the button between idles, as on the Default logger; equipment sinks before the first walk and rises where it stands for the next set |

After an app restart, a tap replays the last done set in card order, without a
reaction.

Why: one character recaps the set you just logged, not on every visit.
Code: `apps/mobile/components/sprites/session-bottom-sprite.tsx`;
`apps/mobile/src/sprites/last-activity.ts`;
`apps/mobile/src/sprites/walk-plan.ts`;
`apps/mobile/components/sprites/walk-lane.tsx`.

### sprites.sleep · calculation · accepted

Sprites on session cards, both loggers and Bottom share one clock
per session, from the latest set or wake, or a play's end (plus On equipment,
default 10 s, after unreacted reps); before any, from first showing. With
Idle time T (default 5 min):

| From | Stage |
| --- | --- |
| 0 | Idle clips |
| T/3 | Bored |
| 2T/3 | Sitting on the floor |
| T | Asleep |
| T + Sleep | Gets up; the cycle restarts. Until woken (default): never |

A logged set, a tap, a logger touch or a new cue wakes every surface:
standing, onto the equipment, then the rep. A returning screen shows its
stage at once.

The timer's sprite never sleeps while a rest runs; once it ends, Over for one
rest length (the set's, however adjusted), then asleep. Repeating timers never
sleep.

Why: lifters choose how long their character waits; waiting as long again as
you rested means you have drifted off.
Code: `apps/mobile/src/sprites/mood.ts`;
`apps/mobile/src/sprites/last-activity.ts`;
`apps/mobile/src/sprites/long-idle.ts`;
`apps/mobile/components/sprites/sprite-set-playback.tsx`.
