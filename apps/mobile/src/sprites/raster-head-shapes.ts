import type { Accessory, HairStyle } from './character';
import type { Material } from './palette';
import type { Canvas } from './raster-canvas';
import { arc, fill, Sketch, strokeOf, type Turn } from './raster-ink';
import { capsule, disc, flat, polygon, rect, type Shape, type Tone } from './raster-shapes';
import type { Effects, Point } from './rig';

/**
 * The head and face above 1×, as shapes about the head's centre in units:
 * the head a disc, each hair style and headwear a polygon keyed to it, the
 * eyes, mouth, shades and cigar small shapes of ink. They are drawn facing
 * right and turned with the head. The 1× pixel maps they stand in for are in
 * `raster-head.ts`, which uses the same colours.
 */

export const FACE_INK = {
  ink: '#1a1015', lid: '#2a1a1a', white: '#ffffff', pupil: '#111111',
  lens: '#0b0b0e', glint: '#e9f1ff', ash: '#4a2a18', leaf: '#6b3e22', smoke: '#b9bfcc',
} as const;
export const MOUTH_INK: Readonly<Record<NonNullable<Effects['mouth']>, string>> = {
  open: '#3a1414', grit: '#f4f4f4', smirk: '#5a2a2a',
};
/** The cigar's tip, glowing on the first two ticks of four. */
export const emberOf = (tick: number) => (tick % 4 < 2 ? '#ff6a3d' : '#ffb25c');

export type HeadLook = { hairStyle: HairStyle; accessory: Accessory };

const solid = (m: Material): Tone => ({ m, lit: 0, core: 1, shade: 2 });

/** The head's crown, from over the brow round the top to behind the ear. */
const CROWN: Point[] = [...arc([0, -0.5], 3.05, -55, -200, 14), [-2.1, 0.5], [-1.5, -0.9], [-0.4, -1.6], [1.6, -1.75]];

const HAIR: Readonly<Record<HairStyle, readonly Shape[]>> = {
  short: [polygon(...CROWN)],
  ponytail: [polygon(...CROWN), capsule([-2.9, -0.6], [-3.8, 1.1], 1.2), capsule([-3.8, 1.1], [-3.2, 1.9], 1)],
  buzz: [polygon(...arc([0, 0], 2.75, -35, -172), ...arc([0, 0], 1.85, -172, -35))],
  bald: [],
};

/** A band round the head between two heights above its centre, standing a little proud of it. */
const band = (r: number, top: number, bottom: number): Shape => {
  const [high, low] = [top, bottom].map((y) => (Math.asin(y / r) * 180) / Math.PI);
  return polygon(...arc([0, 0], r, low, high, 4), ...arc([0, 0], r, -180 - high, -180 - low, 4));
};

const HEADWEAR: Readonly<Partial<Record<Accessory, readonly { shapes: readonly Shape[]; tone: Tone }[]>>> = {
  headband: [{ shapes: [band(2.8, -2.7, -1.3), capsule([-2.5, -2], [-3.5, -1.2], 0.8)], tone: solid('acc') }],
  cap: [
    { shapes: [polygon(...arc([-0.2, -0.35], 2.95, -15, -172, 14))], tone: solid('acc') },
    { shapes: [capsule([1.7, -1.8], [4.3, -1.8], 0.9)], tone: flat('acc', 2) },
  ],
};

/** The head, its hair and headwear, as cells the canvas outlines. `place` takes a point about the head to the frame. */
export const paintHeadShapes = (canvas: Canvas, place: Turn, flushed: boolean, look: HeadLook) => {
  fill(canvas, place, [disc([0, 0], 2.5), disc([2.8, 0.15], 0.6)], solid(flushed ? 'flush' : 'skin'));
  if (HAIR[look.hairStyle].length) fill(canvas, place, HAIR[look.hairStyle], solid('hair'));
  for (const { shapes, tone } of HEADWEAR[look.accessory] ?? []) fill(canvas, place, shapes, tone);
};

// ---- the face, in ink ----

const EYE = -1;

const eyeShapes = (eyes: Effects['eyes'], s: number): [readonly Shape[], string][] => {
  if (eyes === 'x') {
    return [[[...strokeOf([[1, EYE - 0.6], [2.2, EYE + 0.6]], 0.45, s), ...strokeOf([[1, EYE + 0.6], [2.2, EYE - 0.6]], 0.45, s)], FACE_INK.ink]];
  }
  if (eyes === 'closed') return [[strokeOf([[0.55, EYE - 0.15], [1.5, EYE + 0.25], [2.45, EYE - 0.15]], 0.45, s), FACE_INK.lid]];
  if (eyes === 'flat') return [[strokeOf([[0.6, EYE], [2.4, EYE]], 0.45, s), FACE_INK.lid]];
  if (eyes === 'wide') return [[[disc([1.45, EYE], 0.8)], FACE_INK.white], [[disc([1.95, EYE], 0.45)], FACE_INK.pupil]];
  return [[[capsule([1, EYE - 0.2], [1, EYE + 0.2], 0.8)], FACE_INK.ink]];
};

const shadeShapes = (drop: number, s: number): [readonly Shape[], string][] => {
  const y = EYE - drop;
  return [
    [[...strokeOf([[-1.2, y], [1.6, y]], 0.5, s), rect([1.4, y - 0.55], [3.6, y + 1.5], 0.6)], FACE_INK.lens],
    [strokeOf([[2.05, y + 0.3], [2.45, y - 0.1]], 0.3, s), FACE_INK.glint],
  ];
};

const mouthShapes = (mouth: Effects['mouth'], s: number): [readonly Shape[], string][] => {
  if (mouth === 'open') return [[[capsule([2, 1.15], [2, 1.85], 0.95)], MOUTH_INK.open]];
  if (mouth === 'grit') return [[[rect([0.6, 0.6], [2.45, 1.45], 0.3)], MOUTH_INK.grit]];
  if (mouth === 'smirk') return [[strokeOf([[1.35, 1.2], [2.45, 0.8]], 0.4, s), MOUTH_INK.smirk]];
  return [];
};

/** The eyes or shades, and the mouth. */
export const paintFaceShapes = (canvas: Canvas, place: Turn, fx: Effects) => {
  const s = canvas.scale;
  const sketch = new Sketch(canvas, place);
  const parts = [...(fx.shades === undefined ? eyeShapes(fx.eyes, s) : shadeShapes(fx.shades, s)), ...mouthShapes(fx.mouth, s)];
  for (const [shapes, colour] of parts) sketch.ink(shapes, colour);
  sketch.done();
};

/** The cigar in the corner of the mouth, and the smoke rising from its tip, `tip` in the frame. */
export const paintCigarShapes = (canvas: Canvas, place: Turn, tick: number, [tx, ty]: Point) => {
  new Sketch(canvas, place)
    .ink([capsule([2.6, 1], [3.4, 1], 0.8)], FACE_INK.ash)
    .ink([capsule([3.4, 1], [5.6, 1], 0.8)], FACE_INK.leaf)
    .ink([disc([6, 1], 0.45)], emberOf(tick))
    .done();
  const smoke = new Sketch(canvas);
  for (let puff = 0; puff < 3; puff += 1) {
    const age = (tick + puff * 5) % 15;
    smoke.ink([disc([tx + Math.sin(age * 0.7), ty - 2 - age * 0.8], 0.3 + age * 0.03)], FACE_INK.smoke, Math.max(0, 0.7 - age * 0.05));
  }
  smoke.done();
};
