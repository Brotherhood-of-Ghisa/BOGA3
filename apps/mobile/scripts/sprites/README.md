# BoGa sprite build

## Author a new exercise sprite

Use the existing **BoGa** lifts as the reference for every new exercise sprite.
The mobile app generates their frames from pose timelines at runtime. Start
with the closest existing lift and use its character, framing and playback.

1. **Pick the reference.** Compare the new lift with [Squat](../../src/sprites/clips-squat.ts)
   for stance, [Bench press](../../src/sprites/clips-bench.ts) for bench
   placement, [Bicep curl](../../src/sprites/clips-curl.ts) for held weights,
   or [Tricep pushdown](../../src/sprites/clips-pushdown.ts) for a moving
   machine part. Use the reference's 32 × 32 grid, side-view proportions and
   floor at row 30. Check the exercise's start, peak and return poses against
   its actual movement.
2. **Author the motion in the shared rig.** Define poses and tween them with
   [`Timeline`](../../src/sprites/rig.ts). Implement all eight
   [card moods](../../src/sprites/lift-clips.ts), with distinct waiting and
   rep clips, and match the rep's start and end poses. Use the
   [shared seated timelines](../../src/sprites/clips-seated-lift.ts) for lifts
   that follow the seated set and reaction sequence. Put exercise-specific
   equipment into the shared [rasteriser](../../src/sprites/raster.ts) using
   its existing materials. Keep grips, seats, feet and moving equipment
   aligned through the tween.
3. **Register the lift as BoGa.** Add its stable ID and display name to the
   BoGa library in [`animations.ts`](../../src/sprites/animations.ts) and
   register its clips in [`clips.ts`](../../src/sprites/clips.ts). Keep an
   existing ID when replacing an animation so saved exercise assignments
   resolve to the replacement. Keep playback on the shared workout surfaces
   and [`SpriteView`](../../components/sprites/sprite-view.tsx) to inherit
   12 fps timing, rest and reaction behaviour, device-pixel snapping and
   Reduce Motion stills. Use the shared
   [character settings](../../src/sprites/character.ts) and
   [colour ramps](../../src/sprites/palette.ts) for hair, skin, top, bottoms
   and accessories.
4. **Verify in the running app.** Compare the new lift next to its reference
   in the exercise editor, session Cards and Platform, and the Default and
   Geezer loggers. Check a full rep, waiting, and the relevant reactions.
   Check legibility at the smallest card size, then try a custom colour,
   different hair and accessory, and Reduce Motion. Capture comparison
   screenshots and add Jest coverage for the changed pose, clip or
   integration behaviour. Run `./boga test fast` and the applicable device
   lanes.

## Regenerate existing exported artwork

Run with Node.js 24 from the BoGa root.

```sh
npm --prefix apps/mobile run sprites:build
open apps/mobile/dist/sprites/index.html
```

The output contains the offline player, versioned manifest, SVG atlas, and mobile artwork for the exported clips. Use the player to step through authored key poses or play the clips at 0°, 30°, 60°, and 90°. Reduce Motion offers still poses. Append `-- --update-mobile` to regenerate the JSON bundled by the mobile app. Preview the runtime-generated BoGa lifts in the app.

### Maintain export sources

- For a pose-authored clip, start with an example in `clips/`. Use a stable ID and increasing whole milliseconds from zero. Name each key pose. The rig interpolates between poses at 24 fps and includes each authored timestamp. It validates angle limits, limb positions, bounds, equipment attachment, and matching endpoints for loops.
- The authoring grid has 64 × 52 pixels. Use the roles in [palette.json](palette.json) for ink, shading, and scene props. Keep the pose, equipment, and floor contact legible in every angle. The app can recolour the named garment and character parts in the mobile artwork.
- Umarell's three rear-side tap loops share the drawing and timing logic in [umarell.ts](src/umarell.ts).

## Verification

`./boga test fast` checks SHA-256 parity against the standalone build at `bb00c1d` and the scrolling-phone mobile export from BoGa `36df7b6f`. It also compares every bundled sprite asset with the generated copy and checks that two builds agree. Review changes to the reference hashes alongside intentional edits to the exported artwork.
