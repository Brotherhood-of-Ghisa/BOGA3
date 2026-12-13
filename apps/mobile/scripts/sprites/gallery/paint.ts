import type { Ramps } from '../../../src/sprites/palette';
import { SPRITE_GRID, type SpriteFrame } from '../../../src/sprites/raster';

/**
 * A frame as the one-pixel-high rectangles `SpriteView` draws, in paint order:
 * the body's runs, then the overlay. The browser canvas and the PNG strip both
 * paint from this.
 */
export type PaintRect = { x: number; y: number; w: number; colour: string; alpha: number };

export const frameSize = (frame: SpriteFrame): number => frame.grid ?? SPRITE_GRID;

export const frameRects = (frame: SpriteFrame, ramps: Ramps): PaintRect[] => [
  ...frame.pixels.map(({ x, y, w, m, l }) => ({ x, y, w, colour: ramps[m][l], alpha: 1 })),
  ...frame.overlay.map(({ x, y, colour, alpha }) => ({ x, y, w: 1, colour, alpha })),
];
