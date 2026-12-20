import { hair, headwear, portraitRows } from '../../../src/sprites/portraits.ts';
import squat from '../clips/barbell-back-squat.ts';
import { compileClip, samplePose } from './compiler.ts';
import { face, faceOrigin, resolvePose, sidePoseLayers } from './geometry.ts';
import type { Point, Shape, ViewAngle } from './geometry.ts';
import type { Palette, PaletteRole } from './palette.ts';
import { toPixelPaths } from './pixels.ts';

const template = { x: 60, y: 62 };
const origin = faceOrigin(template);
const garmentColours: Partial<Record<PaletteRole, string>> = {
  jerseyHighlight: 'topHighlight', jerseyBase: 'topBase', jerseyShadow: 'topShadow',
  skinHighlight: 'skinHighlight', skinBase: 'skinBase', skinShadow: 'skinShadow',
  hairHighlight: 'hairHighlight', hairBase: 'hairBase',
};

function band(a: Point, b: Point, width: number): Shape {
  return { kind: 'line', a, b, width, role: 'goldAccent' };
}

export function characterInk(palette: Palette, { role, garment }: Shape): string {
  if (garment === 'bottoms') return role.replace('slate', 'bottoms');
  return garmentColours[role] ?? palette[role];
}

export function compileAdornments(palette: Palette, angle: ViewAngle = 0) {
  const ink = (shape: Shape) => characterInk(palette, shape);
  const accessoryInk = ({ role }: Shape) => {
    if (role === 'goldAccent') return 'accessoryBase';
    if (role === 'headbandShadow') return 'accessoryShadow';
    return palette[role];
  };
  const heads = Object.fromEntries(Object.entries(hair).map(([style]) => {
    const tail = style === 'ponytail'
      ? face({ x: template.x - 15, y: template.y + 10 }, ['..###', '.#Hh#', '#Hhh#', '#hh#.', '.##..'])
      : [];
    const pixels = portraitRows(style as keyof typeof hair, angle);
    return [style, toPixelPaths([...tail, ...face(template, pixels)], ink)];
  }));
  const hats = Object.fromEntries(Object.entries(headwear).map(([style, rows]) =>
    [style, toPixelPaths(face(template, rows), accessoryInk)]));

  return { heads, hats };
}

export function compileSquatPreview(palette: Palette) {
  const ink = (shape: Shape) => shape.garment === 'shoe' ? palette[shape.role] : characterInk(palette, shape);
  const accessoryInk = () => 'accessoryBase';
  const { frames } = compileClip(squat, 'clips/barbell-back-squat.ts');
  return {
    version: 1,
    id: squat.id,
    viewBox: '40 5 240 240',
    ...compileAdornments(palette),
    frames: frames.map(({ atMs }) => {
      const pose = resolvePose(samplePose(squat.poses, atMs), squat.equipment);
      const { back, front } = sidePoseLayers(pose, squat.equipment);
      const head = faceOrigin(pose.head);
      const belt = band({ x: pose.hip.x - 9, y: pose.hip.y - 6 }, { x: pose.hip.x + 9, y: pose.hip.y - 6 }, 5);
      const wraps = band({ x: pose.wrist.x - 5, y: pose.wrist.y + 1 }, { x: pose.wrist.x - 1, y: pose.wrist.y + 4 }, 6);
      return {
        atMs,
        body: toPixelPaths(back, ink),
        head: [head.x - origin.x, head.y - origin.y],
        front: toPixelPaths(front, ink),
        belt: toPixelPaths([belt], accessoryInk),
        wraps: toPixelPaths([wraps], accessoryInk),
      };
    }),
  };
}
