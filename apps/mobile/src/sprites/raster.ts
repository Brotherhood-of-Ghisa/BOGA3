import type { Accessory, HairStyle } from './character';
import type { Material, RampStep } from './palette';
import {
  Canvas, clearGround, drawGround, FLOOR_ROW, NEIGHBOURS, paint, scaleOverlay, SPRITE_GRID, type Cell, type Grid, type OverlayPixel,
} from './raster-canvas';
import { drawnPose, paintBody, shifted } from './raster-body';
import { drawHeadEffects, drawSceneEffects, drawThought } from './raster-effects';
import { drawEquipment, NOTHING, type Equipment } from './raster-equipment';
import { headOf, paintHead } from './raster-head';
import { equipmentOf, farWrist } from './raster-held';
import { paintLayer, polygon } from './raster-shapes';
import { farPoint, type Effects, type Pose } from './rig';

/**
 * Rasterises a pose to a square pixel frame, 32 across at scale 1 and 32·s at
 * scale `s`. The near body is one shaded shape (`raster-body.ts`); the rest is
 * drawn as material cells that a shading pass lights from the top-left. That
 * pass gives the silhouette a selective outline, one pixel wide at every scale
 * (each material's own deep shade). Effects that should not be outlined — eyes,
 * smoke, sweat, the ghost — are overlay pixels with their own colour and alpha.
 * Everything here is placed in units (`raster-canvas.ts`).
 */

export { DIP_BARS, PULLUP_BAR } from './raster-scenery';
export { SPRITE_GRID, type Cell, type OverlayPixel };
export type PixelRun = { x: number; y: number; w: number; m: Material; l: RampStep };
/** `grid` is the pixels across a frame drawn above scale 1; absent, it is `SPRITE_GRID`. */
export type SpriteFrame = { pixels: PixelRun[]; overlay: OverlayPixel[]; grid?: number };
export type SpriteLook = { hairStyle: HairStyle; accessory: Accessory; floor: boolean };

/** The frame's bounds in units, for what places itself against its edges. */
const N = SPRITE_GRID;

/** The far leg, in shadow (a pixel behind unless it moves on its own), and the far arm when it is out. */
const drawFarLimbs = (canvas: Canvas, pose: Pose) => {
  const knee = farPoint(pose, 'knee');
  const ankle = farPoint(pose, 'ankle');
  canvas.limb(shifted(pose.hip, -1), knee, 3, paint('bottoms', 2, true));
  canvas.limb(knee, ankle, 2, paint('skin', 2, true));
  canvas.limb(ankle, farPoint(pose, 'toe'), 2, paint('shoe', 2, true));
  if (!pose.far?.elb && !pose.far?.hand) return;
  const elbow = farPoint(pose, 'elb');
  canvas.limb(shifted(pose.neck, -1), elbow, 2, paint('skin', 2, true));
  canvas.limb(elbow, farPoint(pose, 'hand'), 2, paint('skin', 2, true));
};

const drawFarPressArm = (canvas: Canvas, pose: Pose) => {
  const elbow = shifted(pose.elb, -5);
  canvas.limb(shifted(pose.neck, -2), elbow, 2, paint('skin', 2, true));
  canvas.limb(elbow, farWrist(pose.hand), 2, paint('skin', 2, true));
};

/** Wrist wraps: a unit at 1×; above, a band round the wrist, across the forearm. */
const drawWraps = (canvas: Canvas, { elb, hand }: Pose) => {
  const [x, y] = [hand[0] - 0.6, hand[1] + 0.3];
  if (canvas.scale === 1) {
    canvas.set(x, y, paint('acc'));
    return;
  }
  const length = Math.hypot(hand[0] - elb[0], hand[1] - elb[1]) || 1;
  const [ux, uy] = [(hand[0] - elb[0]) / length, (hand[1] - elb[1]) / length];
  // Half the band along the forearm (a unit long) and across it (2.3 units, a little wider than the arm's 2).
  const [ax, ay] = [ux * 0.5, uy * 0.5];
  const [cx, cy] = [-uy * 1.15, ux * 1.15];
  const band = polygon([x - ax - cx, y - ay - cy], [x + ax - cx, y + ay - cy], [x + ax + cx, y + ay + cy], [x - ax + cx, y - ay + cy]);
  paintLayer(canvas, { shapes: [band], tone: { m: 'acc', lit: 0, core: 1, shade: 2 } });
};

const drawProps = (canvas: Canvas, pose: Pose, fx: Effects, look: SpriteLook) => {
  const hx = canvas.snap(pose.hand[0]);
  const hy = canvas.snap(pose.hand[1]);
  // Wrist wraps show in front of the plate the hand grips behind.
  if (look.accessory === 'wraps') drawWraps(canvas, pose);
  if (fx.phone) for (const [x, y] of [[0, -1], [0, -2], [1, -1], [1, -2]]) canvas.set(hx + x, hy + y, paint('phone', 1, true));
  if (!fx.paper) return;
  for (let x = 0; x < 3; x += 1) for (let y = -3; y < 0; y += 1) canvas.set(hx + x, hy + y, paint('paper', 1, true));
  canvas.set(hx + (fx.paper === 2 ? 2 : 0), hy - 2, paint('paper', 3, true));
};

// ---- equipment through the floor ----

const DUST = '#c9c1b4';

/**
 * Paints the equipment `sink` units lower (higher, if negative), clipped at
 * the floor, behind the character; returns its span in units across, so the
 * dust can cover it.
 */
export const drawSunk = (canvas: Canvas, layers: readonly Equipment[], sink: number): [number, number] | null => {
  const below = new Canvas(canvas.scale);
  layers.forEach((layer) => drawEquipment(below, layer));
  const shift = Math.round(sink * canvas.scale);
  const floor = FLOOR_ROW * canvas.scale;
  let span: [number, number] | null = null;
  below.grid.forEach((row, y) => row.forEach((cell, x) => {
    if (!cell) return;
    span = span ? [Math.min(span[0], x), Math.max(span[1], x)] : [x, x];
    if (y + shift >= 0 && y + shift < floor) canvas.grid[y + shift][x] = cell;
  }));
  // The cable's fine pixels go down with it.
  below.fine.forEach((pixel) => { if (pixel.y + shift >= 0 && pixel.y + shift < floor) canvas.fine.push({ ...pixel, y: pixel.y + shift }); });
  return span && [span[0] / canvas.scale, span[1] / canvas.scale];
};

// A puff's blobs, as unit offsets from its centre, grown by its phase.
const PUFF: readonly (readonly [number, number])[] = [
  [0, 0], [-1, 0], [1, 0], [0, -1], [-1, -1], [1, -1], [-2, 0], [2, 0], [0, 1], [-1, 1], [1, 1], [0, -2],
];

const drawPuff = (canvas: Canvas, x: number, y: number, t: number, size: number) => {
  if (t <= 0 || t >= 1) return;
  const grow = 1 + t * size;
  const alpha = t < 0.3 ? 0.9 : 0.9 * (1 - (t - 0.3) / 0.7);
  for (const [dx, dy] of PUFF) canvas.fx(Math.round(x + dx * grow), Math.min(29, Math.round(y + dy * grow - t * 1.5)), DUST, alpha);
};

/** Dust along the floor under the equipment's span, rising and spreading as `t` runs 0 → 1. */
const drawDust = (canvas: Canvas, [from, to]: [number, number], t: number) => {
  for (let x = Math.floor(from); x <= Math.ceil(to); x += 4) {
    const out = x < (from + to) / 2 ? -1 : 1;
    drawPuff(canvas, x + out * t * 3, FLOOR_ROW - 2, t, 1.2);
  }
};

// ---- shading ----

const litStep = (grid: Grid, x: number, y: number, cell: Cell): RampStep => {
  if (cell.fixed) return cell.l;
  const up = grid[y - 1]?.[x];
  const down = grid[y + 1]?.[x];
  const right = grid[y][x + 1];
  if (!up || up.m !== cell.m) return 0;
  if (!down || down.m !== cell.m || !right) return 2;
  return cell.l;
};

const outlineOf = (grid: Grid, x: number, y: number): Cell | null => {
  // An indexed loop: this runs for every empty pixel, sixteen times as many at 4×.
  for (let side = 0; side < NEIGHBOURS.length; side += 1) {
    const neighbour = grid[y + NEIGHBOURS[side][1]]?.[x + NEIGHBOURS[side][0]];
    if (neighbour && neighbour.m !== 'floor') return { m: neighbour.m, l: 3, fixed: true };
  }
  return null;
};

/** Lights each body cell and outlines the silhouette in its neighbour's deep shade. */
export const shadeGrid = (grid: Grid): Grid =>
  grid.map((row, y) => row.map((cell, x) => (cell ? { ...cell, l: litStep(grid, x, y, cell) } : outlineOf(grid, x, y))));

/** Horizontal runs of one colour, so a frame draws as a few dozen rectangles. */
export const toRuns = (grid: Grid): PixelRun[] => {
  const runs: PixelRun[] = [];
  grid.forEach((row, y) => {
    let run: PixelRun | null = null;
    row.forEach((cell, x) => {
      if (run && cell && cell.m === run.m && cell.l === run.l) {
        run.w += 1;
        return;
      }
      run = cell ? { x, y, w: 1, m: cell.m, l: cell.l } : null;
      if (run) runs.push(run);
    });
  });
  return runs;
};

// Whole units inside the frame, so that each block of an effect fits the grid.
const inside = (pixel: OverlayPixel) => pixel.x >= 0 && pixel.y >= 0 && pixel.x <= N - 1 && pixel.y <= N - 1 && pixel.alpha > 0;

/** One frame of a pose. `scale` is the pixels per unit, a whole number from 1 to 8. */
export const drawPose = (source: Pose, fx: Effects & { tick: number }, look: SpriteLook, scale = 1): SpriteFrame => {
  const pose = drawnPose(source, fx);
  const canvas = new Canvas(scale);
  const equipment = equipmentOf(pose, fx);
  const sinking = fx.sink !== undefined;
  // Sinking, the equipment is all behind the character: it stands beside it.
  const span = sinking
    ? drawSunk(canvas, [equipment.scene, equipment.betweenLegs ?? NOTHING, equipment.between ?? NOTHING, equipment.farHand ?? NOTHING, ...equipment.held], fx.sink ?? 0)
    : null;
  if (!sinking) drawEquipment(canvas, equipment.scene);
  if (!sinking && equipment.farHand && !fx.dumbbellsDown) drawFarPressArm(canvas, pose);
  if (!sinking && equipment.farHand) drawEquipment(canvas, equipment.farHand);
  drawFarLimbs(canvas, pose);
  if (!sinking && equipment.betweenLegs) drawEquipment(canvas, equipment.betweenLegs);
  paintBody(canvas, pose, look, !sinking && equipment.between ? (target) => drawEquipment(target, equipment.between!) : undefined);
  if (!sinking) equipment.held.forEach((held) => drawEquipment(canvas, held));
  const head = headOf(canvas, pose);
  paintHead(canvas, head, fx, look);
  return finishPose(canvas, pose, fx, look, { balls: equipment.balls, span });
};

/** Shared foreground, occlusion, effects and floor for either skeleton. */
export function finishPose(canvas: Canvas, pose: Pose, fx: Effects & { tick: number }, look: SpriteLook, details: {
  balls: Equipment[]; span: [number, number] | null; portrait?: boolean; headSize?: number;
}): SpriteFrame {
  const { scale } = canvas;
  const { balls, span } = details;
  const head = headOf(canvas, pose);
  head.size = details.headSize;
  if (fx.armFront) {
    canvas.limb(pose.elb, pose.hand, 2, paint('skin'));
    canvas.disc(pose.hand[0], pose.hand[1], 1, paint('skin', 0, true));
  }
  drawProps(canvas, pose, fx, look);
  balls.forEach((ball) => drawEquipment(canvas, ball));
  if (fx.thought) drawThought(canvas, head.at, fx.thought);
  drawGround(canvas, look.floor);
  const pixels = toRuns(clearGround(shadeGrid(canvas.grid), look.floor, scale));
  drawHeadEffects(canvas, head, fx, details.portrait);
  drawSceneEffects(canvas, pose, fx);
  if (span && fx.dust) drawDust(canvas, span, fx.dust);
  if (fx.poof) drawPuff(canvas, fx.poof.x, fx.poof.y, fx.poof.t, 1.6);
  // The cable's own pixels lie under the effects.
  const frame = { pixels, overlay: [...canvas.fine, ...scaleOverlay(canvas.overlay.filter(inside), scale)] };
  // Left off at scale 1, so those frames are exactly what they always were.
  return scale === 1 ? frame : { ...frame, grid: canvas.size };
}
