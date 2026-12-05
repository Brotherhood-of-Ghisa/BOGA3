# Sprites

### sprites.settings · definition · accepted

| Choice | Rule |
| --- | --- |
| Sprites | Off by default; kept for this account on this device, never synced |
| Where | The workout timer (its bar and fullscreen, never Tools' timers) and the cards of the workout in progress, each with its own switch under Sprites |
| Which exercises | Only those given an animation by hand in the exercise editor, stored on Save; nothing is assigned automatically |
| Never | The set logger's rows and a finished session's cards |
| Character | One, from listed colours per part, a hair style and an accessory |

Why: an experiment the lifter opts into, so it needs no schema or sync change
and appears only where it was asked for.
Code: `apps/mobile/src/preferences/model.ts`;
`apps/mobile/components/sprites/use-sprite-settings.ts`;
`apps/mobile/components/sprites/animation-picker.tsx`.
