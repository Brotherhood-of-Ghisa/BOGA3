import type { Accessory, HairStyle } from './character';
import { SPRITE_EFFECT_COLOURS, type Material, type RampStep } from './palette';
import {
  Canvas, clearGround, drawGround, paint, scaleOverlay, SPRITE_GRID, type Cell, type Grid, type OverlayPixel,
} from './raster-canvas';
import { drawnPose, paintBody, shifted } from './raster-body';
import { drawEquipment } from './raster-equipment';
import { equipmentOf, farWrist } from './raster-held';
import { farPoint, type Effects, type Point, type Pose, type Thought } from './rig';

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

const INK = '#1a1015';

/** What the head and face draw on: the canvas, or the canvas turned about the head. */
type Painter = Pick<Canvas, 'set' | 'disc' | 'fx' | 'at'>;

/** Paints a right-facing head turned a quarter to face up: right becomes up, up becomes left. */
const turnedUp = (canvas: Canvas, hx: number, hy: number): Painter => {
  const at = (x: number, y: number): Point => [hx + (y - hy), hy - (x - hx)];
  return {
    at,
    set: (x, y, cell) => canvas.set(...at(x, y), cell),
    disc: (x, y, r, cell) => canvas.disc(...at(x, y), r, cell),
    fx: (x, y, colour, alpha) => canvas.fx(...at(x, y), colour, alpha),
  };
};

/** Paints a right-facing head turned a quarter to face down: right becomes down, up becomes right. */
const turnedDown = (canvas: Canvas, hx: number, hy: number): Painter => {
  const at = (x: number, y: number): Point => [hx - (y - hy), hy + (x - hx)];
  return {
    at,
    set: (x, y, cell) => canvas.set(...at(x, y), cell),
    disc: (x, y, r, cell) => canvas.disc(...at(x, y), r, cell),
    fx: (x, y, colour, alpha) => canvas.fx(...at(x, y), colour, alpha),
  };
};

const headPainter = (canvas: Canvas, pose: Pose, hx: number, hy: number): Painter =>
  (pose.face === 'up' ? turnedUp(canvas, hx, hy) : pose.face === 'down' ? turnedDown(canvas, hx, hy) : canvas);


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

const HAIR: Readonly<Record<HairStyle, readonly Point[]>> = {
  short: [[-1, -3], [0, -3], [1, -3], [-2, -2], [-1, -2], [0, -2], [1, -2], [-2, -1], [-2, 0], [-3, -1]],
  ponytail: [[-1, -3], [0, -3], [1, -3], [-2, -2], [-1, -2], [0, -2], [1, -2], [-2, -1], [-3, -1], [-4, 0], [-4, 1], [-3, 2]],
  buzz: [[-1, -2], [0, -2], [1, -2], [-2, -1]],
  bald: [],
};

const drawHeadwear = (canvas: Painter, hx: number, hy: number, accessory: Accessory) => {
  if (accessory === 'headband') for (let x = -2; x <= 2; x += 1) canvas.set(hx + x, hy - 2, paint('acc'));
  if (accessory !== 'cap') return;
  for (let x = -2; x <= 1; x += 1) {
    canvas.set(hx + x, hy - 3, paint('acc'));
    canvas.set(hx + x, hy - 2, paint('acc'));
  }
  for (let x = 2; x <= 4; x += 1) canvas.set(hx + x, hy - 2, paint('acc', 2));
};

const drawHead = (canvas: Painter, [hx, hy]: Point, fx: Effects, look: SpriteLook) => {
  const face = fx.red ? 'flush' : 'skin';
  canvas.disc(hx, hy, 2.5, paint(face));
  canvas.set(hx + 3, hy, paint(face));
  for (const [x, y] of HAIR[look.hairStyle]) canvas.set(hx + x, hy + y, paint('hair'));
  drawHeadwear(canvas, hx, hy, look.accessory);
};

const drawProps = (canvas: Canvas, pose: Pose, fx: Effects, look: SpriteLook) => {
  const hx = canvas.snap(pose.hand[0]);
  const hy = canvas.snap(pose.hand[1]);
  // Wrist wraps show in front of the plate the hand grips behind.
  if (look.accessory === 'wraps') canvas.set(pose.hand[0] - 0.6, pose.hand[1] + 0.3, paint('acc'));
  if (fx.phone) for (const [x, y] of [[0, -1], [0, -2], [1, -1], [1, -2]]) canvas.set(hx + x, hy + y, paint('phone', 1, true));
  if (!fx.paper) return;
  for (let x = 0; x < 3; x += 1) for (let y = -3; y < 0; y += 1) canvas.set(hx + x, hy + y, paint('paper', 1, true));
  canvas.set(hx + (fx.paper === 2 ? 2 : 0), hy - 2, paint('paper', 3, true));
};

// The thought bubble's cloud, its puffs leading up to it from the head, and the
// barbell that lands in it.
const CLOUD = ['..#######..', '.#########.', '###########', '###########', '###########', '.#########.', '..#######..'];
// Where BoGa stands forward, at a lift's spot, the full cloud would cover its face.
const SMALL_CLOUD = ['..#####..', '.#######.', '#########', '#########', '#########', '.#######.', '..#####..'];
const BARBELL_MARK = ['#.....#', '#######', '#.....#'];

const stamp = (canvas: Canvas, rows: readonly string[], [left, top]: Point, cell: Cell) => {
  rows.forEach((row, dy) => [...row].forEach((char, dx) => {
    if (char === '#') canvas.set(left + dx, top + dy, cell);
  }));
};

/** The cloud, in front of the head and whole inside the frame, smaller where there is less room. */
const thoughtCloud = (hx: number) => {
  const front = hx + 5;
  if (front + CLOUD[0].length < N) return { rows: CLOUD, left: front, dots: [2, 5, 8] };
  return { rows: SMALL_CLOUD, left: Math.min(front, N - SMALL_CLOUD[0].length), dots: [2, 4, 6] };
};

/** The bubble sits up and in front of the head. */
const drawThought = (canvas: Canvas, hx: number, hy: number, { size, mark }: Thought) => {
  const paper = paint('paper', 1, true);
  canvas.set(hx + 4, hy - 1, paper);
  if (size === 1) return;
  if (size === 2) {
    canvas.disc(hx + 6, hy - 2, 0.9, paper);
    return;
  }
  const { rows, left, dots } = thoughtCloud(hx);
  const top = Math.max(0, hy - 5);
  stamp(canvas, rows, [left, top], paper);
  // The cloud and its outline are in front of the pushdown's cable, a thin overlay line.
  // Above scale 1 a pixel can sit part-way into a unit; the margin absorbs float error.
  const unit = (offset: number) => Math.floor(offset + 1e-6);
  const inCloud = (x: number, y: number) => rows[unit(y - top)]?.[unit(x - left)] === '#';
  const behind = (x: number, y: number) => inCloud(x, y) || NEIGHBOURS.some(([dx, dy]) => inCloud(x + dx, y + dy));
  const keep = (pixels: OverlayPixel[], per: number) =>
    pixels.splice(0, pixels.length, ...pixels.filter(({ x, y }) => !behind(x / per, y / per)));
  keep(canvas.overlay, 1);
  keep(canvas.fine, canvas.scale);
  const ink = paint('phone', 1, true);
  if (mark === 'barbell') stamp(canvas, BARBELL_MARK, [left + (rows[0].length - BARBELL_MARK[0].length) / 2, top + 2], ink);
  else for (const x of dots.slice(0, mark ?? 0)) canvas.set(left + x, top + 3, ink);
};

// ---- shading ----

const NEIGHBOURS: readonly Point[] = [[0, 1], [-1, 0], [1, 0], [0, -1]];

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

// ---- overlay effects ----

const drawEyes = (canvas: Painter, hx: number, ey: number, eyes: Effects['eyes']) => {
  if (eyes === 'x') {
    canvas.fx(hx + 1, ey, INK);
    canvas.fx(hx + 2, ey + 1, INK);
    canvas.fx(hx + 2, ey - 1, INK);
  } else if (eyes === 'closed' || eyes === 'flat') {
    canvas.fx(hx + 1, ey, '#2a1a1a');
    canvas.fx(hx + 2, ey, '#2a1a1a');
  } else if (eyes === 'wide') {
    canvas.fx(hx + 1, ey, '#ffffff');
    canvas.fx(hx + 2, ey, '#111111');
  } else {
    canvas.fx(hx + 1, ey, INK);
  }
};

const drawShades = (canvas: Painter, hx: number, ey: number, drop: number) => {
  const sy = ey - drop;
  for (let x = -1; x <= 3; x += 1) canvas.fx(hx + x, sy, '#0b0b0e');
  canvas.fx(hx + 2, sy + 1, '#0b0b0e');
  canvas.fx(hx + 3, sy + 1, '#0b0b0e');
  canvas.fx(hx + 2, sy, '#e9f1ff');
};

const MOUTHS: Readonly<Record<NonNullable<Effects['mouth']>, readonly (readonly [number, number, string])[]>> = {
  open: [[2, 1, '#3a1414'], [2, 2, '#3a1414']],
  grit: [[1, 1, '#f4f4f4'], [2, 1, '#f4f4f4']],
  smirk: [[2, 1, '#5a2a2a']],
};

const drawFace = (canvas: Painter, hx: number, hy: number, fx: Effects) => {
  if (fx.shades === undefined) drawEyes(canvas, hx, hy - 1, fx.eyes);
  else drawShades(canvas, hx, hy - 1, fx.shades);
  for (const [x, y, colour] of fx.mouth ? MOUTHS[fx.mouth] : []) canvas.fx(hx + x, hy + y, colour);
};

// The cigar turns with the face; its smoke rises from the tip whichever way that points.
const drawCigar = (canvas: Canvas, face: Painter, hx: number, hy: number, tick: number) => {
  face.fx(hx + 3, hy + 1, '#4a2a18');
  face.fx(hx + 4, hy + 1, '#6b3e22');
  face.fx(hx + 5, hy + 1, '#6b3e22');
  face.fx(hx + 6, hy + 1, tick % 4 < 2 ? '#ff6a3d' : '#ffb25c');
  const [tx, ty] = face.at(hx + 6, hy + 1);
  for (let puff = 0; puff < 3; puff += 1) {
    const age = (tick + puff * 5) % 15;
    canvas.fx(tx + Math.round(Math.sin(age * 0.7)), ty - 2 - age * 0.8, '#b9bfcc', Math.max(0, 0.7 - age * 0.05));
  }
};

const drawSweat = (canvas: Canvas, hx: number, hy: number, tick: number) => {
  for (let drop = 0; drop < 2; drop += 1) {
    const age = (tick + drop * 3) % 6;
    canvas.fx(hx - 2 - drop * 3 - age * 0.4, hy - 1 + age, SPRITE_EFFECT_COLOURS.sweat, 1 - age * 0.12);
  }
};

const SPARKLES: readonly Point[] = [[5, 4], [26, 6], [27, 16], [4, 13], [23, 2], [8, 22]];

const drawSparkles = (canvas: Canvas, tick: number) => {
  SPARKLES.forEach(([x, y], index) => {
    if ((tick + index) % 3 !== 0) return;
    canvas.fx(x, y, '#fff3b0');
    for (const [dx, dy] of NEIGHBOURS) canvas.fx(x + dx, y + dy, SPRITE_EFFECT_COLOURS.sparkle, 0.6);
  });
};

const drawGlyph = (canvas: Canvas, rows: readonly string[], at: Point, ink: { colour: string; alpha?: number }) => {
  rows.forEach((row, dy) => [...row].forEach((char, dx) => {
    if (char === '#') canvas.fx(at[0] + dx, at[1] + dy, ink.colour, ink.alpha ?? 1);
  }));
};

const QUESTION = ['.##.', '#..#', '..#.', '....', '..#.'];
const GHOST_TOP = ['..###..', '.#####.', '##.#.##', '#######', '#######', '#######'];
const SMALL_Z = ['###', '.#.', '###'];
const BIG_Z = ['####', '..#.', '.#..', '####'];

const drawGhost = (canvas: Canvas, hx: number, hy: number, fx: Effects & { tick: number }) => {
  if (!fx.ghost) return;
  const wobble = Math.round(Math.sin(fx.tick * 0.5));
  const gx = canvas.snap(fx.ghost.x ?? hx - 3) + wobble;
  const gy = canvas.snap(fx.ghost.y ?? hy - 4) + canvas.snap(fx.ghost.dy);
  const hem = fx.tick % 4 < 2 ? '#.#.#.#' : '.#.#.#.';
  drawGlyph(canvas, [...GHOST_TOP, hem], [gx, gy], { colour: '#dfe9ff', alpha: fx.ghost.alpha });
  canvas.fx(gx + 2, gy + 2, '#26304a', fx.ghost.alpha);
  canvas.fx(gx + 4, gy + 2, '#26304a', fx.ghost.alpha);
};

const drawFly = (canvas: Canvas, hx: number, hy: number, tick: number) => {
  const t = tick * 0.8;
  const x = hx - 1 + Math.round(5 * Math.cos(t));
  const y = hy - 5 + Math.round(2 * Math.sin(t * 2));
  canvas.fx(x, y, '#0a0a0c');
  canvas.fx(x, y - 1, '#9aa3b5', tick % 2 ? 0.9 : 0.3);
};

const drawChalk = (canvas: Canvas, pose: Pose, tick: number) => {
  for (let puff = 0; puff < 4; puff += 1) {
    const age = (tick + puff * 2) % 6;
    canvas.fx(pose.hand[0] - 1 + puff, pose.hand[1] - 2 - age, '#ffffff', Math.max(0, 0.8 - age * 0.14));
  }
};

// The Zs rise from above the sleeper's head, wherever it lies.
const drawZzz = (canvas: Canvas, [hx, hy]: Point, tick: number) => {
  for (let z = 0; z < 3; z += 1) {
    const age = (tick + z * 6) % 18;
    drawGlyph(canvas, age < 9 ? SMALL_Z : BIG_Z, [canvas.snap(hx) - 2 + Math.round(age * 0.25) + z, canvas.snap(hy - 11 - age * 0.7)], {
      colour: '#6f6a8a', alpha: Math.max(0, 1 - age / 18),
    });
  }
};

const drawFlash = (canvas: Canvas) => {
  for (let y = 0; y < N; y += 1) for (let x = 0; x < N; x += 1) canvas.fx(x, y, '#ffffff', 0.55);
};

/** The face turns with the head; sweat, the question mark, the fly and the ghost stay upright. */
const drawHeadEffects = (canvas: Canvas, face: Painter, hx: number, hy: number, fx: Effects & { tick: number }) => {
  drawFace(face, hx, hy, fx);
  if (fx.cigar) drawCigar(canvas, face, hx, hy, fx.tick);
  if (fx.sweat) drawSweat(canvas, hx, hy, fx.tick);
  if (fx.qmark) drawGlyph(canvas, QUESTION, [hx - 1, hy - 10], { colour: '#e9ecf3' });
  if (fx.fly !== undefined) drawFly(canvas, hx, hy, fx.fly);
  drawGhost(canvas, hx, hy, fx);
};

const drawSceneEffects = (canvas: Canvas, pose: Pose, fx: Effects & { tick: number }) => {
  if (fx.sparkle) drawSparkles(canvas, fx.tick);
  if (fx.chalk) drawChalk(canvas, pose, fx.tick);
  if (fx.zzz) drawZzz(canvas, pose.head, fx.tick);
  if (fx.flash) drawFlash(canvas);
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
  const hx = canvas.snap(pose.head[0]);
  const hy = canvas.snap(pose.head[1]);
  const face = headPainter(canvas, pose, hx, hy);
  drawHead(face, [hx, hy], fx, look);
  if (fx.armFront) {
    canvas.limb(pose.elb, pose.hand, 2, paint('skin'));
    canvas.disc(pose.hand[0], pose.hand[1], 1, paint('skin', 0, true));
  }
  drawProps(canvas, pose, fx, look);
  equipment.balls.forEach((ball) => drawEquipment(canvas, ball));
  if (fx.thought) drawThought(canvas, hx, hy, fx.thought);
  drawGround(canvas, look.floor);
  const pixels = toRuns(clearGround(shadeGrid(canvas.grid), look.floor, scale));
  drawHeadEffects(canvas, face, hx, hy, fx);
  drawSceneEffects(canvas, pose, fx);
  // The cable's own pixels lie under the effects.
  const frame = { pixels, overlay: [...canvas.fine, ...scaleOverlay(canvas.overlay.filter(inside), scale)] };
  // Left off at scale 1, so those frames are exactly what they always were.
  return scale === 1 ? frame : { ...frame, grid: canvas.size };
};
