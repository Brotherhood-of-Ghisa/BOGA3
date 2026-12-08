# Sprite authoring in BoGa

## Start with a brief

Open a chat in the BoGa repo or use this brief when authoring a clip yourself.

> Create [movement, idle, or reaction] in [original BoGa or Exercise Sprites] style. Use [equipment] and show [key poses or action]. Play it as [a loop or a one-shot with an ending pose]. Deliver it in [the browser player, exercise animation picker, or named app surface].

Pick the original BoGa style for the app's 32 × 32 character rig at 12 fps. Pick Exercise Sprites for the 64 × 52 pixel artwork and four viewing angles available in the browser player.

## Original BoGa style

1. Author poses and timing with [the native rig](../../src/sprites/rig.ts). Start from the closest lift, such as [Bicep curl](../../src/sprites/clips-curl.ts), or from [the completion clips](../../src/sprites/completion-clips.ts) for a standalone reaction.
2. For a new exercise animation, add the lift to the registry in [clips.ts](../../src/sprites/clips.ts) and add its ID and label to the **BoGa** library in [animations.ts](../../src/sprites/animations.ts). Follow the existing lift's rep, waiting and mood patterns. For a selectable reaction, add its option in [reactions.ts](../../src/sprites/reactions.ts) and map it to the clip in [completion-reactions.ts](../../src/sprites/completion-reactions.ts).
3. Preview it in the app. Enable **Settings → Sprites**, then open **Edit exercise → Options → Animation** for an exercise clip or **Sprites → Customise** for a reaction. Save the choice to verify it on the intended workout surface ([[sprites.settings]]).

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

- The seated lifts in `seated/` are editable 12 fps pixel timelines recovered from the artwork shipped in BoGa `7a7b3f97`. Each layer starts with its column and row, followed by pixel rows. A dot is transparent. The `inks` dictionary maps each letter to a character fill, hex colour, or `@role` from the build palette. Frames reference the body, foreground and accessories separately. Each clip lists frame indices and the index at which its aftermath begins.
- Umarell's three rear-side tap loops share the drawing and timing logic in [umarell.ts](src/umarell.ts).

## Agent checklist

1. Use the requested library. Preserve the library and saved animation ID when revising an existing clip unless the brief changes them.
2. Verify the requested preview or app surface. For an assignable clip, check playback after saving its assignment. Check the loop seam or final pose and the reduced-motion still.
3. Regenerate bundled artwork when its source changes. Review the generated diff, including any deliberate catalog hash updates in the [build parity test](../../__tests__/sprite-build.test.ts).
4. Run `./boga test fast` for sprite code changes. The parity test checks the standalone build at `bb00c1d`, the scrolling-phone export at BoGa `36df7b6f`, all bundled assets, and reproducibility across two builds.
