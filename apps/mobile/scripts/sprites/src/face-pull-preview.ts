import facePull from '../clips/lying-face-pull.ts';
import { compileClip, samplePose } from './compiler.ts';
import { facePullLayers } from './geometry.ts';
import type { Point, Shape } from './geometry.ts';
import type { Palette } from './palette.ts';
import { toPixelPaths } from './pixels.ts';
import { characterInk } from './squat-preview.ts';

const viewAngle = 60;

function band({ x, y }: Point, width: number): Shape {
  return { kind: 'line', a: { x: x - 4, y: y - 3 }, b: { x: x + 1, y: y + 4 }, width, role: 'goldAccent' };
}

export function compileFacePullPreview(palette: Palette) {
  const ink = (shape: Shape) => shape.garment === 'shoe' ? palette[shape.role] : characterInk(palette, shape);
  const { frames } = compileClip(facePull, 'clips/lying-face-pull.ts');
  return {
    version: 1,
    id: facePull.id,
    viewAngle,
    viewBox: '50 10 225 225',
    frames: frames.map(({ atMs }) => {
      const { body, head, front, hip, wrists } = facePullLayers(samplePose(facePull.poses, atMs).pull, viewAngle);
      return {
        atMs,
        body: toPixelPaths(body, ink),
        // The shared head anchor (60, 62) lands at (39, 71) after rotation about (54, 77).
        head: [head.x - 39, head.y - 71],
        headTilt: -90,
        front: toPixelPaths(front, ink),
        belt: toPixelPaths([band(hip, 7)], () => 'accessoryBase'),
        wraps: toPixelPaths(wrists.map(wrist => band(wrist, 5)), () => 'accessoryBase'),
      };
    }),
  };
}
