import type { Ramps } from '../../../src/sprites/palette';
import type { SpriteFrame } from '../../../src/sprites/raster';
import { frameRects, frameSize, type PaintRect } from './paint';
import type { Image } from './png';

const channels = (hex: string): number[] => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));

/** Blends a rectangle over an opaque image, its left edge `dx` pixels along. */
const blend = ({ width, rgba }: Image, dx: number, { x, y, w, colour, alpha }: PaintRect) => {
  const rgb = channels(colour);
  for (let column = x; column < x + w; column += 1) {
    const at = (y * width + dx + column) * 4;
    rgb.forEach((value, i) => { rgba[at + i] = Math.round(value * alpha + rgba[at + i] * (1 - alpha)); });
  }
};

/** Frames side by side, left to right, on an opaque background (`#rrggbb`). */
export const stripImage = (frames: readonly SpriteFrame[], ramps: Ramps, background: string): Image => {
  if (frames.length === 0) throw new Error('A strip needs at least one frame.');
  const size = frameSize(frames[0]);
  const width = size * frames.length;
  const rgba = new Uint8Array(width * size * 4);
  const fill = [...channels(background), 255];
  for (let at = 0; at < rgba.length; at += 4) rgba.set(fill, at);
  const image = { width, height: size, rgba };
  frames.forEach((frame, index) => frameRects(frame, ramps).forEach((rect) => blend(image, index * size, rect)));
  return image;
};
