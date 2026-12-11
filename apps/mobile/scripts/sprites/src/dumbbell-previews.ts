import curl from '../clips/dumbbell-biceps-curl.ts';
import press from '../clips/incline-dumbbell-bench-press.ts';
import { compileClip, samplePose } from './compiler.ts';
import { faceOrigin, inclinePressLayers, line, resolvePose, sidePoseLayers } from './geometry.ts';
import type { Point, Shape } from './geometry.ts';
import type { Palette } from './palette.ts';
import { toPixelPaths } from './pixels.ts';
import type { ClipSource } from './source.ts';
import { characterInk } from './squat-preview.ts';

type Layers = {
  back: Shape[];
  front: Shape[];
  head: Point;
  hip: Point;
  wrists: Point[];
  lying?: boolean;
};

const headOrigin = faceOrigin({ x: 60, y: 62 });
const band = ({ x, y }: Point, width: number) =>
  line({ x: x - 5, y: y - 3 }, { x: x + 2, y: y + 2 }, width, 'goldAccent');

export function compilePreview(source: ClipSource, palette: Palette, viewBox: string,
  draw: (angles: ReturnType<typeof samplePose>) => Layers) {
  const ink = (shape: Shape) => shape.garment === 'shoe' ? palette[shape.role] : characterInk(palette, shape);
  const accessory = () => 'accessoryBase';
  const { frames } = compileClip(source, 'clips/' + source.id + '.ts');
  return {
    version: 1,
    id: source.id,
    viewBox,
    frames: frames.map(({ atMs }) => {
      const layers = draw(samplePose(source.poses, atMs));
      const head = faceOrigin(layers.head);
      return {
        atMs,
        body: toPixelPaths(layers.back, ink),
        // The shared head anchor lands at (39, 71) after rotating about (54, 77).
        ...(layers.lying
          ? { head: [layers.head.x - 39, layers.head.y - 71], headTilt: -90 }
          : { head: [head.x - headOrigin.x, head.y - headOrigin.y] }),
        front: toPixelPaths(layers.front, ink),
        belt: toPixelPaths([band(layers.hip, 7)], accessory),
        wraps: toPixelPaths(layers.wrists.map(wrist => band(wrist, 5)), accessory),
      };
    }),
  };
}

export function compileDumbbellPreviews(palette: Palette) {
  return [
    compilePreview(curl, palette, '40 -8 240 240', (angles) => {
      const pose = resolvePose(angles, 'dumbbells');
      return { ...sidePoseLayers(pose, 'dumbbells'), head: pose.head, hip: pose.hip, wrists: [pose.wrist] };
    }),
    compilePreview(press, palette, '38 19 220 220', (angles) => inclinePressLayers(angles.press, 0)),
  ];
}
