import type { Accessory, HairStyle } from './character';
import type { Material, RampStep } from './palette';
import {
  Canvas, clearGround, drawGround, NEIGHBOURS, paint, scaleOverlay, SPRITE_GRID, type Cell, type Grid, type OverlayPixel,
} from './raster-canvas';
import { drawnPose, paintBody, shifted } from './raster-body';
import { drawHeadEffects, drawSceneEffects, drawThought } from './raster-effects';
import { drawEquipment } from './raster-equipment';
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

export { PULLUP_BAR } from './raster-scenery';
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
  drawEquipment(canvas, equipment.scene);
  if (equipment.farHand && !fx.dumbbellsDown) drawFarPressArm(canvas, pose);
  if (equipment.farHand) drawEquipment(canvas, equipment.farHand);
  drawFarLimbs(canvas, pose);
  paintBody(canvas, pose, look);
  equipment.held.forEach((held) => drawEquipment(canvas, held));
  const head = headOf(canvas, pose);
  paintHead(canvas, head, fx, look);
  if (fx.armFront) {
    canvas.limb(pose.elb, pose.hand, 2, paint('skin'));
    canvas.disc(pose.hand[0], pose.hand[1], 1, paint('skin', 0, true));
  }
  drawProps(canvas, pose, fx, look);
  equipment.balls.forEach((ball) => drawEquipment(canvas, ball));
  if (fx.thought) drawThought(canvas, head.at, fx.thought);
  drawGround(canvas, look.floor);
  const pixels = toRuns(clearGround(shadeGrid(canvas.grid), look.floor, scale));
  drawHeadEffects(canvas, head, fx);
  drawSceneEffects(canvas, pose, fx);
  // The cable's own pixels lie under the effects.
  const frame = { pixels, overlay: [...canvas.fine, ...scaleOverlay(canvas.overlay.filter(inside), scale)] };
  // Left off at scale 1, so those frames are exactly what they always were.
  return scale === 1 ? frame : { ...frame, grid: canvas.size };
};
