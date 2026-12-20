# Sprite authoring in BoGa

The app generates every movement from poses and equipment. Bogus and Geezer
are presets for one character ([[sprites.character]]). No atlas or build step
is needed.

## Add a movement

1. For a new exercise, describe its grip, stance, equipment, start, peak,
   return and rest position. Check these against the reference.
2. Start with [free movements](../../src/sprites/clips-free.ts) or
   [seated lifts](../../src/sprites/clips-seated-lift.ts). Author the control
   poses in [rig units](../../src/sprites/rig.ts). The canvas is 32 units
   square. The floor begins at 30. Rest soles and gear on 29. Provide every
   [card mood](../../src/sprites/lift-clips.ts). For a new reaction or idle
   start from [completion clips](../../src/sprites/completion-clips.ts) or
   [idle clips](../../src/sprites/idle-clips.ts).
3. Register a stable ID and name in [animations](../../src/sprites/animations.ts)
   and the timeline in [clips](../../src/sprites/clips.ts). Older IDs resolve
   without changing saved assignments. For selectable reactions update the
   [choices](../../src/sprites/reactions.ts) and [showcase](../../src/sprites/showcase.ts).
4. Keep control poses at 12 fps. The [rep sampler](../../src/sprites/unified-motion.ts)
   produces 24 fps. Use [joint projection](../../src/sprites/unified-skeleton.ts)
   for spatial motion or contact constraints. Place scenery and props from
   the projected joints in the [renderer](../../src/sprites/unified-art.ts).
   Keep both presets and the [proportion ranges](../../src/sprites/character.ts)
   in mind. Check all three pixel grids (32, 48 and 64 per side). Use palette materials so
   colour changes work without rerasterising a pose.
5. When a lift leaves equipment, add its [exit and entry](../../src/sprites/exits.ts).
   Park the props, release the grip, stand and reverse the move for entry.
   Keep equipment visible until the first walk. A bridge, exit or entry moves
   each joint at most three units per frame. Check interrupted reps, reactions,
   walking, floor stages and wake-up in the [routine player](../../components/sprites/boga-routine-player.tsx).

## Verify

- In **Settings → Sprites → Customise**, try both presets, proportion limits,
  hair, equipment and custom colours. Use **Animation showcase** to step
  through each state. Save a choice in **Edit exercise → Options → Animation**
  and check the smallest card, logger and Reduce Motion ([[sprites.placement]]).
- For a local browser preview, run `npm run sprites:gallery` from the mobile
  package. The gallery uses the app's renderer. For a diagnostic PNG strip
  use `npm run sprites:gallery -- --export --clip bench/rep`. For transitions,
  use `--transition bench/rep@12..fist-pump`. Run with `--help` for details.
- Add Jest coverage for the new motion, gear and assignment. Check the
  [rig tests](../../__tests__/sprites-unified.test.tsx) and
  [transition properties](../../__tests__/sprites-routine-property.test.ts).
  Inspect the frames before updating deliberate changes to visual digests.
  Run `./boga test fast` and `./boga test sprites` from the repo root.
