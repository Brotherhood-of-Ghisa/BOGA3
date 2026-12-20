# Sprite authoring in BoGa

BoGa has two sprite libraries, always called by these names: **BoGa Sprites**,
the 32 × 32 character the app draws from code in `src/sprites/`, and
**Exercise Sprites**, the 64 × 52 artwork this folder's build exports.

## Start with a brief

Open a chat in the BoGa repo or use this brief when authoring a clip yourself.

> Create [movement, idle, or reaction] in [BoGa Sprites or Exercise Sprites] style. Use [equipment] and show [key poses or action]. Play it as [a loop or a one-shot with an ending pose]. Deliver it in [the browser player, exercise animation picker, or named app surface].

Pick BoGa Sprites for the app's 32 × 32 character rig at 12 fps. Pick Exercise Sprites for the 64 × 52 pixel artwork and four viewing angles available in the browser player.

## Unified rig pilot

In Sprites → Customise, enable Unified rig to compare Barbell Deadlift, Pull-up
and Seated Leg Extension on both originals and the live 64 × 64 rig. The build
and camera affect those BoGa assignments. Test the transitions in Animation
showcase. Keep [joint geometry](../../src/sprites/lift-geometry.ts) and
[portraits](../../src/sprites/portraits.ts) shared with the exporter. The
[live reps](../../src/sprites/unified-motion.ts) run at 24 fps between BoGa
anchors. Check projected grips, exits and both builds in
[the pilot suite](../../__tests__/sprites-unified.test.tsx).

## BoGa Sprites style

**Units and pixels.** Poses and equipment are placed in the rig's 32 units. `drawPose(pose, fx, look, scale)` paints a unit as `scale` pixels (1–8; the app draws 1) on a 32·scale grid; [the canvas](../../src/sprites/raster-canvas.ts) alone converts. The shading outline stays 1 px. Everything is placed to the nearest pixel. Discs keep their 1× width with a rounder edge; the sparkles, chalk, fly and flash scale as blocks. The ground starts at pixel row 30·scale: soles sit just above it, and it holds only the floor line, one unit thick, or else a 1 px outline. Check a part at 1×, 2× and 4×.

**The body.** [raster-body.ts](../../src/sprites/raster-body.ts) paints the near body into a trunk mask and an arm mask in front of it, each with a region per pixel (top, shorts, thigh, shin, arm, shoe), and shades them from the shape. Regions meet as a flat colour change; a seam that should read, like the shorts hem, is one ramp step darker (`HEMS`). Only the silhouette is outlined, plus the arm over the trunk above 1×. [The hinge test](../../__tests__/sprites-hinges.test.ts) checks every clip's seams.

**The head and effects.** At 1× the head, hair, face and the effects about it are hand pixel maps ([raster-head.ts](../../src/sprites/raster-head.ts), [raster-effects.ts](../../src/sprites/raster-effects.ts)); leave them unchanged. Above 1× draw the same part as [shapes](../../src/sprites/raster-head-shapes.ts) in units about the head's centre, facing right: [`fill`](../../src/sprites/raster-ink.ts) for outlined cells, `Sketch` for overlay ink. The head turns them with `face`. Place a new part on its 1× pixels: [the head test](../../__tests__/sprites-head.test.ts) checks the eye and hair anchors at every scale.

1. Start from the closest lift, such as [Bicep curl](../../src/sprites/clips-curl.ts) for held weights or [Tricep pushdown](../../src/sprites/clips-pushdown.ts) for a moving machine part. Author poses and timing with the [native rig](../../src/sprites/rig.ts). Use its side-view proportions and floor at row 30; the rasteriser clips anything drawn on row 30 or below, so rest feet, props and lying bodies on row 29. The head always faces right, so on the floor the body does too: sitting, the feet reach out in front; lying, BoGa has fallen back, head behind the hips and face up. [The floor-facing test](../../__tests__/sprites-floor-facing.test.ts) checks every clip. Compare the start, peak and return with the actual lift.
2. Author all eight [card moods](../../src/sprites/lift-clips.ts) and match the rep's start and end poses. The [seated timelines](../../src/sprites/clips-seated-lift.ts) cover the common rep and reaction sequence. Add equipment as a fixed piece in [raster-scenery.ts](../../src/sprites/raster-scenery.ts) or a held one in [raster-held.ts](../../src/sprites/raster-held.ts): its 1× lines (`unit`), and for larger scales named `parts`, [shapes](../../src/sprites/raster-shapes.ts) (capsule, rect, disc, polygon) with a thickness in units, existing materials and edge detail. Give each new name a minimum width in [the equipment test](../../__tests__/sprites-equipment.test.ts). Keep grips, feet, seats and moving parts aligned through each tween.
3. Register the clips in [clips.ts](../../src/sprites/clips.ts) and the stable ID and label in the **BoGa Sprites** library in [animations.ts](../../src/sprites/animations.ts). Keep the ID when replacing artwork so saved assignments resolve. Use [SpriteView](../../components/sprites/sprite-view.tsx) and the existing workout surfaces to inherit device-pixel snapping, rest and reaction rules, and Reduce Motion stills. Use the shared [character settings](../../src/sprites/character.ts) and [colour ramps](../../src/sprites/palette.ts).
4. For a standalone reaction, start from [completion-clips.ts](../../src/sprites/completion-clips.ts), and add each selectable clip to its library in [reactions.ts](../../src/sprites/reactions.ts).
5. Session cards, the Default logger, Geezer and the Bottom sprite play BoGa Sprites through the [routine player](../../components/sprites/boga-routine-player.tsx) ([[sprites.workout-reactions]]): [routine.ts](../../src/sprites/routine.ts) keeps every joint within 3 px a frame in each bridge, exit and entry; it does not cap the frames inside a clip. Start and end a new clip where it can bridge, on the lift's scene or standing. [The routine property test](../../__tests__/sprites-routine-property.test.ts) plays every state into every other on every lift, from any frame. Platform and the animation picker share the rep and waiting keyframes, which [a pin test](../../__tests__/sprites-clip-pins.test.ts) fixes; [another](../../__tests__/sprites-unchanged-frames.test.tsx) pins the timer, Umarell, the picker and Exercise Sprites. Change one only on purpose, and update its digest.
6. A lift whose rep is not standing (on a bench, bar, cable or seat) needs an exit and an entry in [exits.ts](../../src/sprites/exits.ts). Author the exit as key poses from the rep's start pose to standing at the lift's spot: let go of the weight or handle, sit up or drop down, lean forward, stand. Keep each limb its length. Squat or lean with the torso to reach the floor. Leave the equipment drawn: give the spot what stays on it (the racked bar, the cable handle) and mark a release with its step's effects (dumbbells down, the machine arm parked). The entry walks the exit back unless it needs its own path, such as reaching up for a handle. The routine sizes every move to the 3 px rule. It plays standing clips at the spot after the exit and the entry before the next rep ([[sprites.workout-reactions]]). On a surface where BoGa walks, its equipment sinks through the floor before the first walk and rises for the next set ([walk-plan.ts](../../src/sprites/walk-plan.ts)). [The exit tests](../../__tests__/sprites-exits.test.ts) cover the 3 px rule, contact points and limb reach for every listed lift. Iterate on the look in the local gallery before a simulator check. From `apps/mobile`, `npm run sprites:gallery` serves a player on your LAN that runs the app's routine player for any lift, or any clip on its own: 1×–8× or 1× beside 4×, card sizes, paused or slowed, any colours, hair and accessory. Reload after editing a sprite source. `npm run sprites:gallery -- --export` writes 1× and 4× PNG strips of every lift, reaction, idle clip and long-idle stage under the app's ignored artifacts folder (`--out` changes it); `--clip bench/rep` or `--transition bench/rep@12..fist-pump` picks strips, and `--help` lists [the options](gallery/run.ts).
7. A BoGa Sprites idle clip is a timeline in [idle-clips.ts](../../src/sprites/idle-clips.ts). Start and end it on the standing base pose (`REST_STAND`), keep it 3 to 8 s at 12 fps and move no joint more than 3 px a frame. List it in `IDLE_CLIPS`: the seeded rotation picks it up, with no setting. Draw a new prop as an effect in the rasteriser with its existing materials; place it from the hip or head, so it goes where BoGa stands (as `balls` in [idle-balls.ts](../../src/sprites/idle-balls.ts)), and have [routine.ts](../../src/sprites/routine.ts) drop it from bridges. A pose's `far` moves the far leg or arm on its own: plant the far leg when the near one lifts. [The idle tests](../../__tests__/sprites-idle-clips.test.ts) check every listed clip and its timing; the routine property test, its transitions on every lift.
8. A long-idle stage ([[sprites.sleep]]) is a clip in [long-idle.ts](../../src/sprites/long-idle.ts), listed in `LONG_IDLE_CLIPS`. Size each move with `move()` so it keeps the 3 px rule. A stage the routine bridges into from standing starts and ends standing or on a rung of the floor ladder in [routine.ts](../../src/sprites/routine.ts) (`CROUCH`, `FLOOR_SIT`). Add looping stages to `LOOPING_STANDING_CLIPS` in [idle-clips.ts](../../src/sprites/idle-clips.ts). Give the stage its mark in `longIdleAt` ([mood.ts](../../src/sprites/mood.ts)) and its clip in the routine player's `settle`. [The routine property test](../../__tests__/sprites-routine-property.test.ts) takes it from `LONG_IDLE_CLIPS` and checks it against every other state on every lift.
9. Enable **Settings → Sprites**. Open **Edit exercise → Options → Animation** or **Sprites → Customise** for a reaction, then save the choice and check playback on the intended workout surface ([[sprites.settings]]). Compare with the reference at the smallest card size, with customised colours, hair and accessory, and with Reduce Motion. Capture comparison screenshots and add Jest coverage for the changed pose, clip or integration behaviour. **Sprites → Animation showcase** plays any state of any lift from the frame on screen, paused, stepped or slowed: use it to check bridges, exits and entries.

## Exercise Sprites style

Start with a pose file in `clips/`. Give the clip a stable ID and name each key pose. Use increasing whole milliseconds from zero. The rig interpolates at 24 fps and includes every authored timestamp. It validates angle limits, limb positions, bounds, equipment attachment, and matching endpoints for loops.

Use the roles in [palette.json](palette.json) for ink, shading, and props. Keep equipment and floor contact legible from each angle. Named character fills let the app apply the user's colours.

Run with Node.js 24 from the BoGa root.

```sh
npm --prefix apps/mobile run sprites:build
open apps/mobile/dist/sprites/index.html
```

The build discovers clips in `clips/` and generates the offline player, versioned manifest, and SVG atlas. Use the player to step through key poses or play the clip at 0°, 30°, 60°, and 90°. Reduce Motion offers still poses.

To make an exercise animation selectable in the app, add its mobile export in [build.mjs](build.mjs) and register its ID and label under **Exercise Sprites** in [animations.ts](../../src/sprites/animations.ts). Follow [Barbell Back Squat's exporter](src/squat-preview.ts) and [picker preview](../../components/sprites/animation-options.tsx), then connect playback on the requested workout surface, such as the [session card](../../components/sprites/card-sprite.tsx) or [exercise logger](../../components/sprites/exercise-page-sprite.tsx). For reactions, follow the [workout artwork exporter](src/workout-artwork.ts) and the reaction options above. Regenerate the bundled JSON and verify it in the app.

```sh
npm --prefix apps/mobile run sprites:build -- --update-mobile
```

For existing specialised artwork, use the corresponding sources.

- The four recovered seated reps use the editable pixel layers in [seated/](seated/). The build exports them for the shared mobile rep player at their original 12 fps.
- The mobile Mirror check idle uses the poses in [mirror-idle.ts](src/mirror-idle.ts) and an in-app reflection.
- Umarell's three rear-side tap loops share the drawing and timing logic in [umarell.ts](src/umarell.ts).

## Agent checklist

1. Use the requested library. Preserve the library and saved animation ID when revising an existing clip unless the brief changes them.
2. Verify the requested preview or app surface. For an assignable clip, check playback after saving its assignment. Check the loop seam or final pose and the reduced-motion still.
3. Regenerate bundled artwork when its source changes. Review the generated diff, including any deliberate catalog hash updates in the [build parity test](../../__tests__/sprite-build.test.ts).
4. Run `./boga test fast` and `./boga test sprites` for sprite code changes; CI and `fast` skip the sprite suites. The parity test checks the standalone catalog, the scrolling-phone export at BoGa `36df7b6f`, all bundled assets, and reproducibility across two builds.
