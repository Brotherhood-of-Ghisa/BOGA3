# BoGa sprite build

Run with Node.js 24 from the BoGa root.

```sh
npm --prefix apps/mobile run sprites:build
open apps/mobile/dist/sprites/index.html
```

The output contains the offline player, versioned manifest, SVG atlas, and mobile artwork. Use the player to step through authored key poses or play the clips at 0°, 30°, 60°, and 90°. Reduce Motion offers still poses. Append `-- --update-mobile` to regenerate the JSON bundled by the mobile app.

## Authoring

- For a pose-authored clip, start with an example in `clips/`. Use a stable ID and increasing whole milliseconds from zero. Name each key pose. The rig interpolates between poses at 24 fps and includes each authored timestamp. It validates angle limits, limb positions, bounds, equipment attachment, and matching endpoints for loops.
- The authoring grid has 64 × 52 pixels. Use the roles in [palette.json](palette.json) for ink, shading, and scene props. Keep the pose, equipment, and floor contact legible in every angle. The app can recolour the named garment and character parts in the mobile artwork.
- The seated lifts in `seated/` are editable 12 fps pixel timelines recovered from the artwork shipped in BoGa `7a7b3f97`. Each layer starts with its column and row, followed by pixel rows. A dot is transparent. The `inks` dictionary maps each letter to a character fill, hex colour, or `@role` from the build palette. Frames reference the body, foreground and accessories separately. Each clip lists frame indices and the index at which its aftermath begins.
- Umarell's three rear-side tap loops share the drawing and timing logic in [umarell.ts](src/umarell.ts).

## Verification

`./boga test fast` checks SHA-256 parity against the standalone build at `bb00c1d` and the scrolling-phone mobile export from BoGa `36df7b6f`. It also compares every bundled sprite asset with the generated copy and checks that two builds agree. Review changes to the reference hashes alongside intentional edits to the exported artwork.
