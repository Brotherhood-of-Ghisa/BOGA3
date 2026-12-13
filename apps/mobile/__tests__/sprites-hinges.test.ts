import type { SpriteFrame } from '@/src/sprites/raster';
import { drawPose } from '@/src/sprites/raster';
import { bodyLayers, drawnPose, shadeBody } from '@/src/sprites/raster-body';
import { DEEP_SHADE, framesByClip, HINGE_LOOKS, hingeProblems, hinges, NEIGHBOURS, seamPixels } from './helpers/sprite-hinges';

// No hinges in the body at scales 1–4 (`helpers/sprite-hinges.ts` says what a
// hinge is); `sprites-hinges-large.test.ts` takes 5–8.

const byClip = framesByClip();

describe.each([1, 2, 3, 4])('the body at scale %i', (scale) => {
  it('draws no outline or deep shade on a seam between body regions, in any clip', () => {
    expect(hingeProblems(byClip, scale)).toEqual([]);
  });
});

describe('the hinge check', () => {
  const look = HINGE_LOOKS[0];
  const { pose, fx } = byClip.get('squat/rep')![0].frame;
  const layersAt = (scale: number) => bodyLayers(drawnPose(pose, fx), look, scale);

  it.each([1, 4])('finds seams to check at scale %i', (scale) => {
    expect(seamPixels(layersAt(scale)).length).toBeGreaterThan(0);
  });

  it('catches an outline drawn along a seam', () => {
    const layers = layersAt(4);
    const frame = drawPose(pose, fx, look, 4);
    const seams = new Set(seamPixels(layers).map(({ x, y }) => `${x},${y}`));
    // The same frame with the seam pixels repainted in the outline's deep shade.
    const outlined: SpriteFrame = {
      ...frame,
      pixels: frame.pixels.flatMap((run) => Array.from({ length: run.w }, (_, dx) => (
        { ...run, x: run.x + dx, w: 1, l: seams.has(`${run.x + dx},${run.y}`) ? DEEP_SHADE : run.l }))),
    };
    expect(hinges(frame, layers)).toEqual([]);
    expect(hinges(outlined, layers).length).toBe(seams.size);
  });

  it('darkens the shorts hem by one ramp step, never to the deep shade', () => {
    const layers = layersAt(4);
    const shaded = shadeBody(layers);
    const hem = layers.trunk.flatMap((row, y) => row.flatMap((part, x) => (
      part?.region === 'thigh' && !layers.arm[y][x] && NEIGHBOURS.some(([dx, dy]) => layers.trunk[y + dy]?.[x + dx]?.region === 'shin')
        ? [shaded[y][x]!.l] : [])));
    expect(hem.length).toBeGreaterThan(0);
    expect(hem.every((step) => step === 1 || step === 2)).toBe(true);
  });

  it('outlines the arm over the trunk above 1× only', () => {
    const deep = (scale: number) => shadeBody(layersAt(scale)).flat().filter((cell) => cell?.l === DEEP_SHADE).length;
    expect(deep(1)).toBe(0);
    expect(deep(4)).toBeGreaterThan(0);
  });
});
