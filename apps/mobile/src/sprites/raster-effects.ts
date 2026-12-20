import { SPRITE_EFFECT_COLOURS } from './palette';
import { NEIGHBOURS, paint, SPRITE_GRID, type Canvas, type Cell, type OverlayPixel } from './raster-canvas';
import {
  EFFECT_INK, paintGhostShapes, paintQuestionShapes, paintSweatShapes, paintThoughtShapes, paintZShapes, type Cloud,
} from './raster-effect-shapes';
import { paintFace, type Head } from './raster-head';
import type { Effects, Point, Pose, Thought } from './rig';

/**
 * The effects: the thought bubble, drawn as cells the canvas outlines, and the
 * overlay ink about the head and over the scene. At 1× the thought, the Zs,
 * the ghost, the question mark and the sweat are hand pixel glyphs; above 1×
 * they are the shapes in `raster-effect-shapes.ts`. The sparkles, chalk, fly
 * and flash stay blocks of a unit.
 */

const N = SPRITE_GRID;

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

/** The bubble sits up and in front of the head, at 1×. */
const drawThoughtPixels = (canvas: Canvas, hx: number, hy: number, { size, mark }: Thought) => {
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
  // The margin absorbs float error in where a pixel falls in its unit.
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

/** The thought bubble beside the head `[hx, hy]`, at any scale, in the same box. */
export const drawThought = (canvas: Canvas, [hx, hy]: Point, thought: Thought) => {
  if (canvas.scale === 1) {
    drawThoughtPixels(canvas, hx, hy, thought);
    return;
  }
  const { rows, left, dots } = thoughtCloud(hx);
  const cloud: Cloud = { at: [left, Math.max(0, hy - 5)], width: rows[0].length, dots };
  paintThoughtShapes(canvas, [hx, hy], thought, cloud);
};

// ---- overlay effects ----

const drawSweat = (canvas: Canvas, hx: number, hy: number, tick: number) => {
  for (let drop = 0; drop < 2; drop += 1) {
    const age = (tick + drop * 3) % 6;
    const [x, y, alpha] = [hx - 2 - drop * 3 - age * 0.4, hy - 1 + age, 1 - age * 0.12];
    if (canvas.scale === 1) canvas.fx(x, y, SPRITE_EFFECT_COLOURS.sweat, alpha);
    else paintSweatShapes(canvas, [canvas.snap(x), canvas.snap(y)], alpha);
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

const drawQuestion = (canvas: Canvas, hx: number, hy: number) => {
  if (canvas.scale === 1) drawGlyph(canvas, QUESTION, [hx - 1, hy - 10], { colour: EFFECT_INK.question });
  else paintQuestionShapes(canvas, [hx - 1, hy - 10]);
};

const drawGhost = (canvas: Canvas, hx: number, hy: number, fx: Effects & { tick: number }) => {
  if (!fx.ghost) return;
  const wobble = Math.round(Math.sin(fx.tick * 0.5));
  const gx = canvas.snap(fx.ghost.x ?? hx - 3) + wobble;
  const gy = canvas.snap(fx.ghost.y ?? hy - 4) + canvas.snap(fx.ghost.dy);
  const even = fx.tick % 4 < 2;
  if (canvas.scale > 1) {
    paintGhostShapes(canvas, [gx, gy], even, fx.ghost.alpha);
    return;
  }
  drawGlyph(canvas, [...GHOST_TOP, even ? '#.#.#.#' : '.#.#.#.'], [gx, gy], { colour: EFFECT_INK.ghost, alpha: fx.ghost.alpha });
  canvas.fx(gx + 2, gy + 2, EFFECT_INK.ghostEyes, fx.ghost.alpha);
  canvas.fx(gx + 4, gy + 2, EFFECT_INK.ghostEyes, fx.ghost.alpha);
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
    const at: Point = [canvas.snap(hx) - 2 + Math.round(age * 0.25) + z, canvas.snap(hy - 11 - age * 0.7)];
    const alpha = Math.max(0, 1 - age / 18);
    if (canvas.scale > 1) paintZShapes(canvas, at, age >= 9, alpha);
    else drawGlyph(canvas, age < 9 ? SMALL_Z : BIG_Z, at, { colour: EFFECT_INK.zzz, alpha });
  }
};

const drawFlash = (canvas: Canvas) => {
  for (let y = 0; y < N; y += 1) for (let x = 0; x < N; x += 1) canvas.fx(x, y, '#ffffff', 0.55);
};

/** The face turns with the head; sweat, the question mark, the fly and the ghost stay upright. */
export const drawHeadEffects = (canvas: Canvas, head: Head, fx: Effects & { tick: number }, portrait = false) => {
  const [hx, hy] = head.at;
  if (!portrait || fx.eyes === 'wide' || fx.eyes === 'x' || fx.shades !== undefined || fx.mouth || fx.cigar) paintFace(canvas, head, fx);
  if (fx.sweat) drawSweat(canvas, hx, hy, fx.tick);
  if (fx.qmark) drawQuestion(canvas, hx, hy);
  if (fx.fly !== undefined) drawFly(canvas, hx, hy, fx.fly);
  drawGhost(canvas, hx, hy, fx);
};

export const drawSceneEffects = (canvas: Canvas, pose: Pose, fx: Effects & { tick: number }) => {
  if (fx.sparkle) drawSparkles(canvas, fx.tick);
  if (fx.chalk) drawChalk(canvas, pose, fx.tick);
  if (fx.zzz) drawZzz(canvas, pose.head, fx.tick);
  if (fx.flash) drawFlash(canvas);
};
