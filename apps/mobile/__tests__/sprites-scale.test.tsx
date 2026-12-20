import { PixelRatio } from 'react-native';
import { Path } from 'react-native-svg';

import { UnifiedArtwork } from '@/components/sprites/unified-artwork';
import { DEFAULT_SPRITE_CHARACTER } from '@/src/sprites/character';
import { drawPose } from './helpers/sprite-primitive-pose';
import { type PixelRun, type SpriteFrame } from '@/src/sprites/raster';
import { Canvas, scaleOverlay } from '@/src/sprites/raster-canvas';
import { FACE_INK } from '@/src/sprites/raster-head-shapes';
import { REST_STAND, STAND } from '@/src/sprites/rig';
import { renderWithTheme } from './helpers/theme';

// A pose draws at any whole scale from 1 to 8: the rig stays in 32 units and a
// unit is `scale` pixels. The outline stays one pixel, and the view fits any
// grid into the same box.

const LOOK = { hairStyle: 'short', accessory: 'none', floor: true } as const;
const SCALES = [1, 2, 3, 4, 5, 6, 7, 8];
const draw = (scale: number, fx: Parameters<typeof drawPose>[1] = { tick: 0 }, look: Parameters<typeof drawPose>[2] = LOOK) =>
  drawPose(REST_STAND, fx, look, scale);
/** The box of the drawn materials, outline and floor left out, in pixels. */
const bodyBox = (runs: readonly PixelRun[]) => {
  const body = runs.filter(run => run.l !== 3 && run.m !== 'floor');
  return {
    left: Math.min(...body.map(run => run.x)), right: Math.max(...body.map(run => run.x + run.w)),
    top: Math.min(...body.map(run => run.y)), bottom: Math.max(...body.map(run => run.y + 1)),
  };
};

describe('drawing at a scale', () => {
  it.each(SCALES)('returns a 32·%i square frame that fills its grid', (scale) => {
    const frame = draw(scale);
    const side = 32 * scale;
    expect(frame.grid ?? 32).toBe(side);
    for (const run of frame.pixels) {
      expect(run.x + run.w).toBeLessThanOrEqual(side);
      expect(run.y).toBeLessThan(side);
    }
    // The floor line spans the same units, one unit thick.
    const floor = frame.pixels.filter(run => run.m === 'floor');
    expect(floor.map(run => [run.x, run.y, run.w])).toEqual(
      Array.from({ length: scale }, (_, row) => [3 * scale, 30 * scale + row, 26 * scale]));
  });

  it('draws scale 1 when none is asked for, without a grid of its own', () => {
    expect(drawPose(REST_STAND, { tick: 0 }, LOOK)).toEqual(draw(1));
    expect(draw(1)).not.toHaveProperty('grid');
  });

  it.each([0, 9, -1, 1.25, 2.5, Number.NaN])('rejects a scale of %p', (scale) => {
    expect(() => draw(scale)).toThrow(RangeError);
  });

  it('rounds shared unit edges on the 48px grid, including translucent overlays', () => {
    const canvas = new Canvas(1.5);
    for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) canvas.fx(x + 1, y + 1, '#ff0000', 0.5);
    const pixels = scaleOverlay(canvas.overlay, canvas.scale);
    expect(pixels).toHaveLength(9);
    expect(new Set(pixels.map(p => p.y * 48 + p.x))).toEqual(new Set([98, 99, 100, 146, 147, 148, 194, 195, 196]));
  });

  it.each(SCALES)('keeps the character\'s size and place at scale %i', (scale) => {
    const one = bodyBox(draw(1).pixels);
    const scaled = bodyBox(draw(scale).pixels);
    for (const side of ['left', 'right', 'top', 'bottom'] as const) {
      expect(Math.abs(scaled[side] - one[side] * scale)).toBeLessThan(scale);
    }
  });

  it('paints finer than a blown-up scale 1 frame', () => {
    expect(draw(4).pixels.some(run => run.x % 4 !== 0 || run.w % 4 !== 0)).toBe(true);
  });

  it.each(SCALES)('keeps the outline one pixel wide at scale %i', (scale) => {
    const bare = drawPose(STAND, { tick: 0 }, { ...LOOK, floor: false }, scale);
    const top = Math.min(...bare.pixels.map(run => run.y));
    const rows = (y: number) => bare.pixels.filter(run => run.y === y);
    expect(rows(top).every(run => run.l === 3)).toBe(true);
    expect(rows(top + 1).some(run => run.l !== 3)).toBe(true);
    // Halfway from the neck to the hip: one outline pixel at each edge of the silhouette, then the fill,
    // and no two outline pixels side by side anywhere along the row (the arm's over the trunk too).
    const across = [...rows(Math.round(((STAND.neck[1] + STAND.hip[1]) / 2) * scale))].sort((a, b) => a.x - b.x);
    for (const [edge, inner] of [[across[0], across[1]], [across.at(-1)!, across.at(-2)!]]) {
      expect([edge.l, edge.w]).toEqual([3, 1]);
      expect(inner.l).not.toBe(3);
    }
    const outline = across.filter(run => run.l === 3).flatMap(run => Array.from({ length: run.w }, (_, dx) => run.x + dx));
    expect(outline.filter(x => outline.includes(x + 1))).toEqual([]);
  });

  it('moves the head, its face and a held plate by single pixels, with the body', () => {
    const moved = (dx: number) => drawPose({
      ...STAND, head: [STAND.head[0] + dx, STAND.head[1]], plate: [STAND.plate![0] + dx, STAND.plate![1], STAND.plate![2]],
    }, { tick: 0, eyes: 'wide' }, LOOK, 4);
    const left = (frame: SpriteFrame, material: string) => Math.min(...frame.pixels.filter(run => run.m === material).map(run => run.x));
    const still = moved(0);
    const shifted = moved(0.25);
    for (const material of ['hair', 'plate']) expect(left(shifted, material)).toBe(left(still, material) + 1);
    expect(shifted.overlay).toEqual(still.overlay.map(pixel => ({ ...pixel, x: pixel.x + 1 })));
  });

  it('turns each scene effect pixel into a block of the scale', () => {
    // The face is drawn as shapes above 1× (`sprites-head.test.ts`); the sparkles stay blocks.
    const fx = { tick: 0, sparkle: true } as const;
    const sparkles = (scale: number) => draw(scale, fx).overlay.filter(pixel => pixel.colour !== FACE_INK.ink);
    const one = sparkles(1);
    const four = sparkles(4);
    expect(one.length).toBeGreaterThan(0);
    expect(four).toHaveLength(one.length * 16);
    expect(four.slice(0, 16)).toEqual(Array.from({ length: 16 }, (_, index) => ({
      ...one[0], x: one[0].x * 4 + (index % 4), y: one[0].y * 4 + Math.floor(index / 4),
    })));
  });
});

describe('a finer frame on screen', () => {
  const RATIO = 3;
  const rects = (frame: SpriteFrame, size: number) => {
    const view = renderWithTheme(<UnifiedArtwork character={DEFAULT_SPRITE_CHARACTER} frame={frame} size={size} />);
    const found = view.UNSAFE_getAllByType(Path).flatMap(path =>
      Array.from((path.props.d as string).matchAll(/M(\d+) (\d+)h(\d+)v(\d+)h-/g), ([, x, y, w, h]) =>
        ({ x: +x / RATIO, y: +y / RATIO, width: +w / RATIO, height: +h / RATIO })));
    expect(found.length).toBeGreaterThan(10);
    view.unmount();
    return found;
  };
  const extent = (boxes: ReturnType<typeof rects>) => ({
    left: Math.min(...boxes.map(box => box.x)), right: Math.max(...boxes.map(box => box.x + box.width)),
    bottom: Math.max(...boxes.map(box => box.y + box.height)),
  });

  beforeEach(() => { jest.spyOn(PixelRatio, 'get').mockReturnValue(RATIO); });
  afterEach(() => { jest.restoreAllMocks(); });

  it.each([32, 48, 64])('takes the same room at %i pt as a 32-grid frame', (size) => {
    const coarse = extent(rects(draw(1), size));
    const fine = extent(rects(draw(2), size));
    for (const side of ['left', 'right', 'bottom'] as const) {
      expect(Math.abs(fine[side] - coarse[side])).toBeLessThanOrEqual(1 / RATIO);
      expect(fine[side]).toBeLessThanOrEqual(size);
    }
  });

  it.each([32, 48, 64])('snaps every edge of a 64-grid frame to a device pixel at %i pt', (size) => {
    const onDevicePixel = (value: number) => Math.abs(value * RATIO - Math.round(value * RATIO)) < 1e-9;
    expect(rects(draw(2), size).every(box => [box.x, box.y, box.width, box.height].every(onDevicePixel))).toBe(true);
  });
});
