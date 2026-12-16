# Mood

### mood.card-mood · calculation · accepted

A reaction compares the best working-set estimated 1RM to the 1RM record
before this session (gym-scoped when split, [[gym.split]]). Warm-ups and other
non-working sets never count.

| Best vs that record | Tier | Reaction |
| --- | --- | --- |
| beats it | Great | Celebration |
| 0% to −5% | Good | Celebration |
| −5% to −15% | Off | none |
| −15% to −25% | Rough | Tough Day |
| lower | Very rough | Tough Day |
| no record, or no working-set 1RM | — | none |

The tier ends an exercise: a card after its last set, Geezer after Complete
exercise ([[sprites.workout-reactions]]). A single set (logger, Bottom) reacts
only when it is the session's 1RM record set: Celebration. Each earlier done
set plays a rep; on a BoGa Sprites card the last plays three, then its
reaction. Sets done while away play once; a tap plays one rep unless mid-play.

Why: one yardstick, the record lifters already see, so a set reads the same on
every surface; a planned back-off set is not a failure.
Code: `apps/mobile/src/sprites/mood.ts`;
`apps/mobile/components/sprites/card-sprite.tsx`;
`apps/mobile/components/exercise-page/exercise-page-screen.tsx`.
