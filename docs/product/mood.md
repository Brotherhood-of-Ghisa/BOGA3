# Mood

### mood.card-mood · calculation · accepted

After the last set, compare the best estimated 1RM to the median best of the
last 6 completed sessions with an estimate, across all gyms:

| This session vs that median | Mood |
| --- | --- |
| +2.5% or more | Above your usual |
| within ±2.5% | Your usual |
| −2.5% to −10% | Below your usual |
| lower | Way below |
| no estimate this session | Your usual |
| no earlier estimate | First time |

Before the last set, each done set plays a rep. A BoGa card's last set plays
three, then its reaction, and idles; sets done while away play once. A BoGa
tap plays one rep unless mid-play. A gym-scoped (when split, [[gym.split]])
1RM record requests Celebration (BoGa: after its set), as does Above your usual.
Both below-usual moods request Tough Day ([[sprites.workout-reactions]]).
Comparison ignores History's look-back ([[comparison.allowed-periods]]) and gym split.

Why: recent form, not the all-time best, so a layoff, deload or technique
change never reads as failing for weeks.
Code: `apps/mobile/src/sprites/mood.ts`; `apps/mobile/src/sprites/recent-form.ts`;
`apps/mobile/components/sprites/card-sprite.tsx`.
