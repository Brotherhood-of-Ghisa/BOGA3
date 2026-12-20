import type { Material, RampStep } from './palette';
import { lerp, type Point } from './rig';

/**
 * The canvas a pose is painted on, and the ground under it. Everything is
 * placed in the rig's 32-unit space; at scale `s` one unit is `s` pixels, so
 * the grid is 32·s square and only this module turns units into pixels.
 */

/** The rig's units across a frame, and so a frame's pixels across at scale 1. */
export const SPRITE_GRID = 32;
export const MAX_SPRITE_SCALE = 8;

export type Cell = { m: Material; l: RampStep; fixed: boolean };
export type OverlayPixel = { x: number; y: number; colour: string; alpha: number };
export type Grid = (Cell | null)[][];

/** The four sides of a pixel or a unit. */
export const NEIGHBOURS: readonly Point[] = [[0, 1], [-1, 0], [1, 0], [0, -1]];

/** A cell of `m` at ramp step `l`; a fixed cell keeps its step through shading. */
export const paint = (m: Material, l: RampStep = 1, fixed = false): Cell => ({ m, l, fixed });

/**
 * A 32·s square grid of `T`, painted in units: `set`, `disc` and `limb` take
 * unit coordinates and radii and place them to the nearest pixel.
 */
export class PixelGrid<T> {
  /** Pixels across the grid. */
  readonly size: number;
  readonly grid: (T | null)[][];

  constructor(readonly scale: number = 1) {
    if (scale !== 1.5 && (!Number.isInteger(scale) || scale < 1 || scale > MAX_SPRITE_SCALE)) {
      throw new RangeError(`Sprite scale must be 1.5 or a whole number from 1 to ${MAX_SPRITE_SCALE}, got ${scale}`);
    }
    this.size = SPRITE_GRID * scale;
    this.grid = Array.from({ length: this.size }, () => Array<T | null>(this.size).fill(null));
  }

  /** `value` units, to the nearest pixel: where to place what moves with the body. */
  snap(value: number) {
    return Math.round(value * this.scale) / this.scale;
  }

  /** One pixel of the grid; off the grid, nothing. */
  dot(px: number, py: number, cell: T) {
    if (px >= 0 && py >= 0 && px < this.size && py < this.size) this.grid[py][px] = cell;
  }

  /** One unit: an s×s block, placed to the nearest pixel. */
  set(x: number, y: number, cell: T) {
    const [left, right] = unitEdges(x, this.scale);
    const [top, bottom] = unitEdges(y, this.scale);
    for (let py = top; py < bottom; py++) {
      for (let px = left; px < right; px++) this.dot(px, py, cell);
    }
  }

  /**
   * A disc of radius `r` units, centred on the unit `set` would paint. Above
   * scale 1 it has the same widest row and column as at scale 1, with a
   * rounder edge, so limbs keep their thickness and feet still reach the floor.
   */
  disc(x: number, y: number, r: number, cell: T) {
    if (r < 0) return;
    const limit = r * r + r * 0.5;
    const s = this.scale;
    const reach = s === 1 ? Math.sqrt(limit) : s * (Math.floor(Math.sqrt(limit)) + 0.5);
    const within = s === 1 ? limit : reach * reach;
    const cx = Math.round(x * s) + (s - 1) / 2;
    const cy = Math.round(y * s) + (s - 1) / 2;
    for (let py = Math.ceil(cy - reach); py <= cy + reach; py += 1) {
      for (let px = Math.ceil(cx - reach); px <= cx + reach; px += 1) {
        if ((px - cx) ** 2 + (py - cy) ** 2 <= within) this.dot(px, py, cell);
      }
    }
  }

  limb(from: Point, to: Point, width: number, cell: T) {
    const steps = Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]) * 2 * this.scale) + 1;
    for (let index = 0; index <= steps; index += 1) {
      const t = index / steps;
      const x = lerp(from[0], to[0], t);
      const y = lerp(from[1], to[1], t);
      if (width <= 1) this.set(x, y, cell);
      else this.disc(x, y, width / 2 - 0.01, cell);
    }
  }
}

export class Canvas extends PixelGrid<Cell> {
  /** Effect pixels, placed in units until `scaleOverlay` puts them on the grid. */
  readonly overlay: OverlayPixel[] = [];
  /** Effect pixels already on the grid, finer than a unit (the cable above 1×). */
  readonly fine: OverlayPixel[] = [];

  fx(x: number, y: number, colour: string, alpha = 1) {
    // Keep the fractional origin until both edges are placed on a 48px grid.
    if (this.scale === 1.5) this.overlay.push({ x, y, colour, alpha });
    else this.overlay.push({ x: this.snap(x), y: this.snap(y), colour, alpha });
  }

  at(x: number, y: number): Point {
    return [x, y];
  }
}

// On the 48px grid one unit spans either one or two pixels. Adjacent
// blocks must share a rounded edge, including on translucent overlays.
const unitEdges = (value: number, scale: number): Point =>
  [Math.round(value * scale), Math.round((value + 1) * scale)];

export const scaleOverlay = (pixels: OverlayPixel[], scale: number): OverlayPixel[] => {
  if (scale === 1) return pixels;
  const result: OverlayPixel[] = [];
  for (const pixel of pixels) {
    const [left, right] = unitEdges(pixel.x, scale);
    const [top, bottom] = unitEdges(pixel.y, scale);
    for (let y = top; y < bottom; y++) {
      for (let x = left; x < right; x++) result.push({ ...pixel, x, y });
    }
  }
  return result;
};

// ---- the ground ----

// Unit row 30 is the ground: nothing sinks into it. A shoe's sole, a lying body
// or a ball resting on row 29 would otherwise spill into it. The first pixel
// row of the ground keeps only the floor line, where it is shown, and elsewhere
// the outline under whatever rests on the ground, so the silhouette keeps its
// bottom edge. The floor line is one unit thick; nothing else goes below.
export const FLOOR_ROW = 30;
const FLOOR_LINE = { from: 3, to: 28 } as const;

/** Clears the ground, then lays the floor line if it is shown. */
export const drawGround = (canvas: Canvas, floor: boolean) => {
  for (let y = FLOOR_ROW * canvas.scale; y < canvas.size; y += 1) canvas.grid[y].fill(null);
  if (floor) for (let x = FLOOR_LINE.from; x <= FLOOR_LINE.to; x += 1) canvas.set(x, FLOOR_ROW, paint('floor', 1, true));
};

/** Drops the shading's spill into the ground, keeping the floor line and the outline off it. */
export const clearGround = (grid: Grid, floor: boolean, s: number): Grid => {
  const top = FLOOR_ROW * s;
  const onFloorLine = (x: number) => floor && x >= Math.round(FLOOR_LINE.from * s) && x < Math.round((FLOOR_LINE.to + 1) * s);
  const kept = (cell: Cell | null, x: number, y: number) => cell !== null && (cell.m === 'floor' || (y === top && !onFloorLine(x)));
  return grid.map((row, y) => (y < top ? row : row.map((cell, x) => (kept(cell, x, y) ? cell : null))));
};
