import { SPRITE_EFFECT_COLOURS } from './palette';
import type { Canvas, OverlayPixel } from './raster-canvas';
import { fill, SAME, Sketch, strokeOf, type Turn } from './raster-ink';
import { capsule, disc, flat, polygon, rasterise, rect, type Shape } from './raster-shapes';
import type { Point, Thought } from './rig';

/**
 * The effects about the head above 1×, as shapes in units: the thought bubble
 * as cells the canvas outlines, and the question mark, the Zs, the ghost and
 * the sweat as strokes and shapes of overlay ink. Each sits in the box its 1×
 * glyph in `raster-effects.ts` fills, with the same colours.
 */

export const EFFECT_INK = { question: '#e9ecf3', ghost: '#dfe9ff', ghostEyes: '#26304a', zzz: '#6f6a8a' } as const;

/** A glyph's shapes are placed from its top-left unit. */
const from = ([left, top]: Point): Turn => ([x, y]) => [left + x, top + y];

const QUESTION_PATH: readonly Point[] = [[0.05, 1], [0.35, 0.15], [1.5, -0.1], [2.65, 0.15], [3, 0.9], [2.6, 1.6], [2, 2.1], [2, 2.5]];

/** The question mark, its top-left at `at`: a hooked stroke and a dot. */
export const paintQuestionShapes = (canvas: Canvas, at: Point) =>
  new Sketch(canvas, from(at)).ink([...strokeOf(QUESTION_PATH, 0.9, canvas.scale), disc([2, 4], 0.55)], EFFECT_INK.question).done();

/** A Z three units across, or four when `big`, in strokes. */
export const paintZShapes = (canvas: Canvas, at: Point, big: boolean, alpha: number) => {
  const n = big ? 3 : 2;
  new Sketch(canvas, from(at)).ink(strokeOf([[0, 0], [n, 0], [0, n], [n, n]], 0.8, canvas.scale), EFFECT_INK.zzz, alpha).done();
};

/** The ghost, seven units square: a dome on a body, a scalloped hem that ripples by `even`, and two eyes. */
export const paintGhostShapes = (canvas: Canvas, at: Point, even: boolean, alpha: number) => {
  const hem = [0, 1, 2, 3, 4, 5, 6].filter((x) => x % 2 === (even ? 0 : 1)).map((x) => disc([x, 5.9], 0.6));
  new Sketch(canvas, from(at))
    .ink([disc([3, 2.7], 3.2), rect([-0.5, 2.7], [6.5, 5.9]), ...hem], EFFECT_INK.ghost, alpha)
    .ink([capsule([2, 1.8], [2, 2.4], 0.8), capsule([4, 1.8], [4, 2.4], 0.8)], EFFECT_INK.ghostEyes, alpha)
    .done();
};

/** A drop of sweat, round below and pointed above, centred on `at`. */
export const paintSweatShapes = (canvas: Canvas, [x, y]: Point, alpha: number) =>
  new Sketch(canvas).ink([disc([x, y + 0.15], 0.45), polygon([x - 0.4, y + 0.1], [x, y - 0.75], [x + 0.4, y + 0.1])],
    SPRITE_EFFECT_COLOURS.sweat, alpha).done();

// ---- the thought bubble ----

const PAPER = flat('paper', 1);
const INK = flat('phone', 1);

/** The cloud filling `width` × 7 units from its top-left: three lobes on a rounded body. */
const cloudShapes = ([left, top]: Point, width: number): Shape[] => [
  rect([left + 0.5, top + 1.5], [left + width - 1.5, top + 5.5], 1),
  disc([left + 2.3, top + 3.4], 2.6),
  disc([left + width - 3.3, top + 3.4], 2.6),
  disc([left + (width - 1) / 2, top + 2.9], 3.3),
];

/** A barbell seven units across, from its top-left: two plates on a bar. */
const barbellShapes = ([left, top]: Point): Shape[] => [
  capsule([left, top + 1], [left + 6, top + 1], 0.6),
  rect([left - 0.45, top - 0.5], [left + 0.45, top + 2.5], 0.2),
  rect([left + 5.55, top - 0.5], [left + 6.45, top + 2.5], 0.2),
];

export type Cloud = { at: Point; width: number; dots: readonly number[] };

/** Overlay ink under the cloud and its outline is hidden: the cable runs behind it. */
const hideBehind = (canvas: Canvas, shapes: readonly Shape[]) => {
  const s = canvas.scale;
  const rasters = shapes.map((shape) => rasterise(shape, s));
  const covered = (x: number, y: number) => rasters.some((raster) => raster.has(x, y));
  const behind = ({ x, y }: OverlayPixel) => [[0, 0], [0, 1], [1, 0], [0, -1], [-1, 0]].some(([dx, dy]) => covered(x + dx, y + dy));
  const keep = (pixels: OverlayPixel[], hidden: (pixel: OverlayPixel) => boolean) =>
    pixels.splice(0, pixels.length, ...pixels.filter((pixel) => !hidden(pixel)));
  keep(canvas.fine, behind);
  // A pixel placed in units is a block of s×s on the grid: hidden where any of it is.
  keep(canvas.overlay, ({ x, y, ...rest }) => Array.from({ length: s * s }, (_, index) =>
    ({ ...rest, x: Math.round(x * s) + (index % s), y: Math.round(y * s) + Math.floor(index / s) })).some(behind));
};

/** The thought: a puff in front of the head, a second, or the cloud with its dots or barbell. */
export const paintThoughtShapes = (canvas: Canvas, [hx, hy]: Point, { size, mark }: Thought, cloud: Cloud) => {
  fill(canvas, SAME, [disc([hx + 4, hy - 1], 0.6)], PAPER);
  if (size === 1) return;
  if (size === 2) {
    fill(canvas, SAME, [disc([hx + 6, hy - 2], 1.1)], PAPER);
    return;
  }
  const [left, top] = cloud.at;
  const shapes = cloudShapes(cloud.at, cloud.width);
  fill(canvas, SAME, shapes, PAPER);
  hideBehind(canvas, shapes);
  const marks = mark === 'barbell'
    ? barbellShapes([left + (cloud.width - 7) / 2, top + 2])
    : cloud.dots.slice(0, mark ?? 0).map((x) => disc([left + x, top + 3], 0.6));
  if (marks.length) fill(canvas, SAME, marks, INK);
};
