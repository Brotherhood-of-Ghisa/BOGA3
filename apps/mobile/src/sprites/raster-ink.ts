import type { Canvas, OverlayPixel } from './raster-canvas';
import { capsule, paintLayer, rasterise, type Shape, type Tone } from './raster-shapes';
import type { Point, Pose } from './rig';

/**
 * What the head, face and effects draw with above 1×: shapes in units, turned
 * with the head, painted either as canvas cells (`fill`, which the canvas
 * outlines) or as overlay ink on the grid (`Sketch`).
 */

/** Where a point of a right-facing head goes when the head is turned. */
export type Turn = (point: Point) => Point;

/** No turn: the head faces right, or a shape is already placed in the frame. */
export const SAME: Turn = (point) => point;

/** Turn the face and its accessories together about the head's centre. */
export const turnAbout = ([hx, hy]: Point, face: Pose['face']): Turn => {
  if (face === 'inverted') return ([x, y]) => [2 * hx - x, 2 * hy - y];
  if (face === 'up') return ([x, y]) => [hx + (y - hy), hy - (x - hx)];
  if (face === 'down') return ([x, y]) => [hx - (y - hy), hy + (x - hx)];
  return SAME;
};

/** A shape turned; a rectangle stays one from its top-left to its bottom-right. */
export const turnShape = (shape: Shape, turn: Turn): Shape => {
  if (shape.kind === 'disc') return { ...shape, at: turn(shape.at) };
  if (shape.kind === 'polygon') return { ...shape, points: shape.points.map(turn) };
  if (shape.kind === 'capsule') return { ...shape, from: turn(shape.from), to: turn(shape.to) };
  const [[ax, ay], [bx, by]] = [turn(shape.from), turn(shape.to)];
  return { ...shape, from: [Math.min(ax, bx), Math.min(ay, by)], to: [Math.max(ax, bx), Math.max(ay, by)] };
};

/** `count + 1` points along a circle about `[cx, cy]`, from one angle to another in degrees (0 is right, 90 down). */
export const arc = ([cx, cy]: Point, r: number, from: number, to: number, count = 12): Point[] =>
  Array.from({ length: count + 1 }, (_, index) => {
    const angle = ((from + ((to - from) * index) / count) * Math.PI) / 180;
    return [cx + r * Math.cos(angle), cy + r * Math.sin(angle)];
  });

/** A stroke through two or more `points`, `width` units wide but never under a pixel and a half, so it never breaks. */
export const strokeOf = (points: readonly Point[], width: number, scale: number): Shape[] => {
  const wide = Math.max(width, 1.5 / scale);
  return points.slice(1).map((point, index) => capsule(points[index], point, wide));
};

/**
 * Paints shapes as solid cells, turned, shaded by `tone` and outlined by the
 * canvas. Their edge over what is already painted is a flat change of colour.
 */
export const fill = (canvas: Canvas, turn: Turn, shapes: readonly Shape[], tone: Tone) =>
  paintLayer(canvas, { shapes: shapes.map((shape) => turnShape(shape, turn)), tone }, true);

/**
 * Overlay ink from shapes, on the grid's own pixels. Where two of its shapes
 * meet, the later one's colour stands, so an ink never doubles up its alpha.
 */
export class Sketch {
  private readonly pixels = new Map<number, OverlayPixel>();

  constructor(private readonly canvas: Canvas, private readonly turn: Turn = SAME) {}

  ink(shapes: readonly Shape[], colour: string, alpha = 1): this {
    if (alpha <= 0) return this;
    const { scale, size } = this.canvas;
    for (const shape of shapes) {
      const { left, top, right, bottom, has } = rasterise(turnShape(shape, this.turn), scale);
      for (let y = Math.max(0, top); y <= Math.min(size - 1, bottom); y += 1) {
        for (let x = Math.max(0, left); x <= Math.min(size - 1, right); x += 1) {
          if (has(x, y)) this.pixels.set(y * size + x, { x, y, colour, alpha });
        }
      }
    }
    return this;
  }

  /** Puts the ink on the canvas, over what is already there. */
  done() {
    this.canvas.fine.push(...this.pixels.values());
  }
}
