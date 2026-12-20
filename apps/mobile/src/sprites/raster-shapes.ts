import type { Material, RampStep } from './palette';
import { paint, type Canvas } from './raster-canvas';
import type { Point } from './rig';

/**
 * Shapes with thickness, for what is drawn above scale 1. They are placed in the
 * rig's units: a point is the centre of the unit `set` paints there, so a shape
 * one unit wide covers the same pixels as a line of units, and `half` units
 * reach its edges. A layer is shaded as one solid from the union of its shapes
 * (lit top and left, shaded bottom and right), so tubes that meet weld cleanly.
 */

export type Shape =
  | { kind: 'capsule'; from: Point; to: Point; width: number }
  | { kind: 'rect'; from: Point; to: Point; radius: number }
  | { kind: 'disc'; at: Point; r: number }
  | { kind: 'polygon'; points: readonly Point[] };

/** A material's ramp steps across a solid; `seam` is a piping line one unit under the top edge. */
export type Tone = { m: Material; lit: RampStep; core: RampStep; shade: RampStep; seam?: RampStep };
export type Layer = { shapes: readonly Shape[]; tone: Tone };

export const capsule = (from: Point, to: Point, width: number): Shape => ({ kind: 'capsule', from, to, width });
export const disc = (at: Point, r: number): Shape => ({ kind: 'disc', at, r });
export const polygon = (...points: Point[]): Shape => ({ kind: 'polygon', points });
/** A rounded rectangle from its top-left to its bottom-right edge. */
export const rect = (from: Point, to: Point, radius = 0): Shape => ({ kind: 'rect', from, to, radius });
/** The rounded rectangle over the units `x0`…`x1` across and `y0`…`y1` down. */
export const units = (x0: number, y0: number, x1: number, y1: number, radius = 0): Shape =>
  rect([x0 - 0.5, y0 - 0.5], [x1 + 0.5, y1 + 0.5], radius);
export const flat = (m: Material, step: RampStep): Tone => ({ m, lit: step, core: step, shade: step });

type Box = { left: number; top: number; right: number; bottom: number };
/** A shape at a scale: the pixels it may cover, and whether it covers one. */
export type Raster = Box & { has: (px: number, py: number) => boolean };

/** Where a point falls among the pixels at `s`, placed to the nearest pixel as the canvas does. */
const placed = (s: number) => ([x, y]: Point): Point => [Math.round(x * s) + (s - 1) / 2, Math.round(y * s) + (s - 1) / 2];

const boxOf = (points: readonly Point[], reach = 0): Box => ({
  left: Math.floor(Math.min(...points.map(([x]) => x)) - reach),
  top: Math.floor(Math.min(...points.map(([, y]) => y)) - reach),
  right: Math.ceil(Math.max(...points.map(([x]) => x)) + reach),
  bottom: Math.ceil(Math.max(...points.map(([, y]) => y)) + reach),
});

/**
 * Whether a pixel lies within `reach` of the segment `from`–`to`. It runs for
 * every pixel of every shape, so the segment is read once, not per pixel.
 */
const stroke = (from: Point, to: Point, reach: number): Raster => {
  const ax = from[0];
  const ay = from[1];
  const dx = to[0] - ax;
  const dy = to[1] - ay;
  const length2 = dx * dx + dy * dy;
  return {
    ...boxOf([from, to], reach),
    has: (px, py) => {
      const t = length2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / length2)) : 0;
      return (px - ax - t * dx) ** 2 + (py - ay - t * dy) ** 2 <= reach * reach;
    },
  };
};

const roundedRect = ([left, top]: Point, [right, bottom]: Point, radius: number): Raster => ({
  ...boxOf([[left, top], [right, bottom]]),
  has: (px, py) => {
    if (px <= left || px >= right || py <= top || py >= bottom) return false;
    const dx = Math.max(left + radius - px, px - (right - radius), 0);
    const dy = Math.max(top + radius - py, py - (bottom - radius), 0);
    return dx * dx + dy * dy <= radius * radius;
  },
});

/** Even-odd: a pixel is inside when a ray to its right crosses an odd number of edges. An indexed loop: it runs per pixel. */
const insidePolygon = (points: readonly Point[], px: number, py: number) => {
  let inside = false;
  for (let index = 0; index < points.length; index += 1) {
    const a = points[index];
    const b = points[(index + points.length - 1) % points.length];
    if ((a[1] > py) !== (b[1] > py) && px < a[0] + ((py - a[1]) * (b[0] - a[0])) / (b[1] - a[1])) inside = !inside;
  }
  return inside;
};

export const rasterise = (shape: Shape, s: number): Raster => {
  const at = placed(s);
  if (shape.kind === 'capsule') return stroke(at(shape.from), at(shape.to), (shape.width * s) / 2);
  if (shape.kind === 'disc') return stroke(at(shape.at), at(shape.at), shape.r * s);
  if (shape.kind === 'rect') return roundedRect(at(shape.from), at(shape.to), shape.radius * s);
  const points = shape.points.map(at);
  return { ...boxOf(points), has: (px, py) => insidePolygon(points, px, py) };
};

/** How far in from an edge the light and the shade reach, in pixels. */
const edgeDepth = (s: number) => Math.max(1, Math.round(s * 0.3));

type Inside = (px: number, py: number) => boolean;

const stepAt = (inside: Inside, px: number, py: number, s: number, tone: Tone): RampStep => {
  // A 32px forearm can be just two pixels wide. Keep its fill continuous.
  // At 48px there is room for a lower shadow, but not a second lit edge.
  if (s === 1) return tone.core;
  if (s === 1.5) return inside(px, py + 1) ? tone.core : tone.shade;
  const depth = edgeDepth(s);
  for (let k = 1; k <= depth; k += 1) if (!inside(px, py - k) || !inside(px - k, py)) return tone.lit;
  for (let k = 1; k <= depth; k += 1) if (!inside(px, py + k) || !inside(px + k, py)) return tone.shade;
  if (tone.seam !== undefined && inside(px, py - s) && !inside(px, py - s - 1)) return tone.seam;
  return tone.core;
};

/**
 * Paints a layer as one solid. `over`: where it lies over what is already
 * painted, its edge is a flat change of colour, neither lit nor shaded, as the
 * body's regions meet.
 */
export const paintLayer = (canvas: Canvas, { shapes, tone }: Layer, over = false) => {
  const s = canvas.scale;
  const rasters = shapes.map((shape) => rasterise(shape, s));
  const inside: Inside = (px, py) => rasters.some((raster) => raster.has(px, py)) || (over && !!canvas.grid[py]?.[px]);
  for (const { left, top, right, bottom, has } of rasters) {
    for (let py = top; py <= bottom; py += 1) {
      for (let px = left; px <= right; px += 1) {
        if (has(px, py)) canvas.dot(px, py, paint(tone.m, stepAt(inside, px, py, s, tone), true));
      }
    }
  }
};

/** A line finer than a unit, unoutlined, over the frame: a cable. */
export const paintLine = (canvas: Canvas, from: Point, to: Point, width: number, colour: string) => {
  const s = canvas.scale;
  const at = placed(s);
  const { left, top, right, bottom, has } = stroke(at(from), at(to), (width * s) / 2);
  for (let y = Math.max(0, top); y <= Math.min(canvas.size - 1, bottom); y += 1) {
    for (let x = Math.max(0, left); x <= Math.min(canvas.size - 1, right); x += 1) {
      if (has(x, y)) canvas.fine.push({ x, y, colour, alpha: 1 });
    }
  }
};
