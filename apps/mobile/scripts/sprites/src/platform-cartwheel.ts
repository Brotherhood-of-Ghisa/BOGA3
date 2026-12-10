import assert from 'node:assert/strict';

import { circle, drawArm, leg, line, polygon, shapeBounds, shoe } from './geometry.ts';
import type { Point, Shape } from './geometry.ts';
import type { Palette } from './palette.ts';
import { toPixelPaths } from './pixels.ts';
import { characterInk } from './squat-preview.ts';

const fps = 12;
const endMs = 7160;
const launchMs = 5310;
const contactMs = 5925;
// The approved side-on pose is authored travelling left in a common scene space.
// Each key holds the hip and shoulder centers, both legs, and both arms.
// The cartwheel's first palm, second palm, and first foot stay pinned during support.
type JointPoint = [number, number];
type KeyPose = [
  time: number, hip: JointPoint, shoulder: JointPoint,
  farKnee: JointPoint, farAnkle: JointPoint, farShoe: number,
  nearKnee: JointPoint, nearAnkle: JointPoint, nearShoe: number,
  farElbow: JointPoint, farPalm: JointPoint, nearElbow: JointPoint, nearPalm: JointPoint, head: number,
];

const groundedCartwheel: readonly KeyPose[] = [
  // ms, hip, shoulder, far knee/ankle/shoe, near knee/ankle/shoe, far elbow/palm, near elbow/palm, head rotation
  [0,    [100,32], [100,20.4], [98,42], [98,51.6], 0, [101,42], [101,51.6], 0, [97,26], [97,31], [102,26], [102,31], 0],
  [300,  [100,32], [100,20.4], [98,42], [98,51.6], 0, [101,42], [101,51.6], 0, [97,26], [97,31], [102,26], [102,31], 0],
  [540,  [100,32], [98.5,20.5], [97,42], [93,51.6], 0, [104,42], [105,51.6], 0, [94,15.8], [91,10.6], [103,15.6], [106,10.8], -8],
  [755,  [97,34], [90.5,24.4], [92,43], [90,51.6], -12, [105,40], [110,47], -13, [85,23], [81,24], [96,18], [96,12], -35],
  [880,  [95.5,33], [84.5,30], [91,41], [89.7,50.8], -22, [104,33.5], [112.3,29], -42, [83,37.2], [86,42.5], [82,24.5], [81.5,18.9], -70],
  [950,  [94.5,31], [83,34.7], [87,40], [89,49], -46, [103,27.5], [112.7,25], -68, [85,42], [89.5,52.9], [80,28.5], [76,26], -88],
  [1085, [89,27], [85.5,38], [91.5,17], [99,11], -134, [81,20], [71.8,16], -146, [88,45], [89.5,52.9], [79.5,43.2], [79,49.2], -153],
  [1180, [85,27.2], [84,38.8], [93.6,21.4], [100.7,15], -184, [75.6,23.2], [66.6,19.1], -175, [89,45.5], [89.5,52.9], [79,46], [79,52.9], -175],
  [1300, [80,30], [85.7,40], [90,28], [99,23], -205, [70.7,34.6], [66,43.2], -285, [92,46], [92,49], [79.4,46], [79,52.9], -207],
  [1460, [76.3,34.2], [85,26.5], [74,24.5], [76,16], 72, [70.8,43.9], [69.5,51.6], -2, [87,31], [84,36.1], [86,35], [82,40], 38],
  [1640, [74.8,33.4], [77.3,22], [80,42], [80.6,51.6], 0, [73,42.5], [69.5,51.6], 0, [81.7,17], [83.5,11.6], [74.4,16], [73,10.1], 8],
  [1840, [74,32], [74.5,20.4], [78.6,42], [78.5,51.6], 0, [72,42], [71.5,51.6], 0, [78.5,15], [80.1,9.8], [71.2,14.8], [69.4,9.5], 0],
];
const airCartwheel: readonly KeyPose[] = [
  // The launch foot pushes off the right platform. Both hands stay clear during the rotation.
  [2020, [73.7,33.2], [76,21.9], [78.7,42], [78.5,51.6], 0, [74.3,42.4], [71.5,51.6], 0, [78.2,27.1], [80,31.8], [72.5,27], [70.4,32.7], 4],
  [2260, [70.9,38.7], [74.5,27.7], [79,42.2], [78.5,51.6], 0, [76.2,43], [71.5,51.6], 0, [75.7,33.3], [73.4,38.7], [69.9,32.4], [65,35.3], 12],
  [2410, [71,32.7], [64.7,22.9], [77.3,30.5], [85.5,24.3], -38, [70,42.9], [71,52], 4, [66.5,16.8], [62.7,12.5], [58.6,22.2], [53.7,23.8], -31],
  [2510, [64.5,26.8], [53.1,28.9], [73.6,21.8], [80.6,14.7], -68, [66.4,37.1], [71,45.8], -35, [49.2,34.8], [43.8,36.2], [52.4,22.8], [56.3,18.4], -91],
  [2620, [56.8,21.5], [51,31.5], [53.4,11.6], [45.9,5.5], -142, [65,15.7], [73.7,11.6], -102, [52.4,38.1], [47.8,41.7], [46.5,33.2], [46.8,27.4], -145],
  [2715, [49,21.5], [50,33.1], [39.8,16.4], [30.8,12.8], -172, [57.7,15.5], [67,12.2], -170, [55.7,37], [57.5,31.9], [45.1,38.5], [41.5,42.6], -183],
  [2830, [42.5,26.1], [51.1,33.9], [33.5,31.3], [27.8,39.3], -229, [48.5,17.7], [55.7,11], -216, [58.3,35], [62.5,31.1], [51,40.4], [55.2,44.1], -228],
  [2940, [35.4,34.1], [44.4,26.8], [30.3,43.3], [29.5,53], -313, [38.6,24.2], [43.1,15.6], -274, [50,30.2], [53.6,25.7], [45.8,34.3], [50.9,37.2], -311],
  [3025, [32.7,37.6], [38.2,27.4], [30.7,47.9], [29.5,57.6], 0, [43.2,38.9], [48.4,47.1], -339, [43.8,29.7], [49,27], [38.1,33.6], [43.6,35.4], 17],
  [3165, [31.9,43], [38.8,33.7], [34.6,49.5], [29.5,57.6], 0, [41.5,48.2], [38.9,57.6], 0, [44.9,33.2], [49.7,30.4], [42.2,38.5], [47.8,36.2], 20],
  [3435, [33.5,38.8], [35.4,27.4], [30.5,48.2], [29.5,57.6], 0, [38,48.3], [38.9,57.6], 0, [41.6,27.3], [47.3,25], [30.5,28.2], [25,25.4], 2],
  [3685, [34,37.6], [34.3,26], [29.6,47.9], [29.5,57.6], 0, [38.4,47.8], [38.9,57.6], 0, [39.9,21.2], [43.1,16.3], [28.7,21.2], [25.5,16.3], 0],
];


function sequence(keys: readonly KeyPose[], start: number, x: number, swap = false) {
  return keys.map(([ms, hip, shoulder, farKnee, farAnkle, farShoe, nearKnee, nearAnkle, nearShoe,
    farElbow, farPalm, nearElbow, nearPalm, head]) => {
    const legs = swap ? [nearKnee, nearAnkle, nearShoe, farKnee, farAnkle, farShoe]
      : [farKnee, farAnkle, farShoe, nearKnee, nearAnkle, nearShoe];
    const arms = swap ? [nearElbow, nearPalm, farElbow, farPalm] : [farElbow, farPalm, nearElbow, nearPalm];
    const points = [hip, shoulder, ...legs, ...arms, head];
    return [ms + start, ...points.flatMap(point => Array.isArray(point) ? [point[0] + x, point[1]] : point), swap ? -1 : 1];
  });
}

const cartwheelSteps = groundedCartwheel.slice(2);
const poses = [
  ...sequence(groundedCartwheel, 0, 52),
  ...sequence(cartwheelSteps, 1450, 26, true),
  ...sequence(cartwheelSteps, 2900, 0),
  ...sequence(airCartwheel, 2900, 0),
];

function sample(atMs: number) {
  const next = poses.findIndex(([time]) => time > atMs);
  if (next < 0) return poses.at(-1)!.slice(1);
  const [start, ...from] = poses[next - 1];
  const [end, ...to] = poses[next];
  const t = (atMs - start) / (end - start);
  const eased = t * 0.4 + t * t * (3 - 2 * t) * 0.6;
  return from.map((value, index) => {
    const delta = to[index] - value;
    const change = index === 8 || index === 13 || index === 22 ? (delta + 540) % 360 - 180 : delta;
    return value + change * eased;
  });
}

function rotate(p: Point, deg: number): Point {
  const angle = deg * Math.PI / 180;
  const sine = Math.sin(angle);
  const cosine = Math.cos(angle);
  return { x: p.x * cosine - p.y * sine, y: p.x * sine + p.y * cosine };
}

const shift = (p: Point, x: number, y: number): Point => ({ x: p.x + x, y: p.y + y });

function foot(ankle: Point, angle: number, far: boolean): Shape[] {
  return shoe(ankle, far).map((shape) => {
    assert(shape.kind === 'polygon');
    const points = shape.points.map(p => {
      const rotated = rotate(shift(p, -ankle.x, -ankle.y), angle);
      return shift(rotated, ankle.x, ankle.y);
    });
    return { ...shape, points };
  });
}

function torso(hip: Point, shoulder: Point) {
  const length = Math.hypot(shoulder.x - hip.x, shoulder.y - hip.y);
  const up = { x: (shoulder.x - hip.x) / length, y: (shoulder.y - hip.y) / length };
  const along = (p: Point, side: number, depth = 0) =>
    shift(p, -up.y * side + up.x * depth, up.x * side + up.y * depth);
  const jersey = [
    polygon([along(shoulder, -24, 6), along(shoulder, 24, 6), along(hip, 15, -7), along(hip, -15, -7)], 'outline'),
    polygon([along(shoulder, -19, 2), along(shoulder, 19, 2), along(hip, 11, -3), along(hip, -11, -3)], 'jerseyShadow'),
    polygon([along(shoulder, -12), along(shoulder, 18), along(hip, 10), along(hip, -7)], 'jerseyBase'),
    line(along(shoulder, -10, -3), along(shoulder, 12, -2), 5, 'jerseyHighlight'),
  ];
  return { jersey, along, spread: 5 + 8 * Math.min(1, Math.abs(up.x) + Math.max(0, up.y)) };
}

function arm(shoulder: Point, elbow: Point, wrist: Point, far: boolean) {
  return [...drawArm({ shoulder, elbow, wrist }, far), circle(wrist, 5.8, 'outline'),
    circle(wrist, 3.7, far ? 'skinShadow' : 'skinHighlight')];
}

function render(atMs: number, palette: Palette) {
  const v = sample(atMs);
  const x = Math.round(v[0]);
  const [headTilt, side] = v.slice(22);
  const neck = rotate({ x: 0, y: -24 }, headTilt);
  const headY = v[3] + neck.y / 5;
  const jointsY = [1, 3, 5, 7, 10, 12, 15, 17, 19, 21].map(index => v[index]);
  const y = Math.round((Math.min(headY - 4.5, ...jointsY) + Math.max(headY + 4.5, ...jointsY)) / 2);
  // Centre a rig-sized tile around the hip so paths stay inside the pixel grid.
  const p = (i: number) => ({ x: (v[i] - x) * 5 + 160, y: (v[i + 1] - y) * 5 + 160 });
  const [hip, shoulder, farKnee, farAnkle, nearKnee, nearAnkle, farElbow, farPalm, nearElbow, nearPalm] =
    [0, 2, 4, 6, 9, 11, 14, 16, 18, 20].map(p);
  const head = shift(shoulder, neck.x, neck.y);
  const { jersey, along, spread } = torso(hip, shoulder);
  const body = [
    ...leg(along(hip, -5 * side), farKnee, farAnkle, true), ...foot(farAnkle, v[8], true),
    ...leg(along(hip, 5 * side), nearKnee, nearAnkle, false), ...foot(nearAnkle, v[13], false),
    ...arm(along(shoulder, -spread * side), farElbow, farPalm, true),
    line(shoulder, head, 12, 'skinShadow'), ...jersey,
  ];
  const front = arm(along(shoulder, spread * side), nearElbow, nearPalm, false);
  for (const shape of [...body, ...front]) {
    const bounds = shapeBounds(shape);
    const [left, top, right, bottom] = bounds;
    assert(left >= 0 && top >= 0 && right <= 320 && bottom <= 320,
      'Cartwheel pose exceeds the pixel grid at ' + atMs + ' ms: ' + bounds.join(', '));
  }
  const belt = line(along(hip, -9, 3), along(hip, 9, 3), 5, 'goldAccent');
  const wraps = circle(nearPalm, 4, 'goldAccent');
  const ink = (shape: Shape) => characterInk(palette, shape);
  // Imported artwork rotates at the neck. Offset the head so the centre rotates with this torso.
  const pivot = rotate({ x: -6, y: 15 }, headTilt);
  return {
    x, y, body: toPixelPaths(body, ink, 64), front: toPixelPaths(front, ink, 64),
    head: [Math.round(head.x - 54 + pivot.x), Math.round(head.y - 77 + pivot.y)], headTilt,
    belt: toPixelPaths([belt], () => 'accessoryBase', 64), wraps: toPixelPaths([wraps], () => 'accessoryBase', 64),
  };
}

export function compilePlatformCartwheel(palette: Palette) {
  const frames = Array.from({ length: Math.ceil(endMs * fps / 1000) }, (_, index) => render(index * 1000 / fps, palette));
  const meta = { viewBox: '0 0 320 320', launchMs, contactMs, startX: 152, takeoffY: 54, finishX: 34, landingY: 60 };
  return JSON.stringify(meta).slice(0, -1) + ',"frames":[\n' + frames.map(frame => JSON.stringify(frame)).join(',\n') + '\n]}\n';
}
