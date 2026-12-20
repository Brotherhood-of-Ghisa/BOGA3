import { along, shifted } from './raster-body';
import { bolts, CHROME, GOLD, NOTHING, PAD, part, STEEL, type Equipment, type Part } from './raster-equipment';
import { dumbbell, type equipmentOf } from './raster-held';
import { DIP_BARS, machineLeg } from './raster-scenery';
import { capsule, disc, flat } from './raster-shapes';
import { farPoint, type Keyframe, type Point, type Pose } from './rig';
import { dipRise, dumbbellRest, gripsAt, projectedLeg, type Viewpoint } from './view-angle';

type Gear = ReturnType<typeof equipmentOf>;
type Effects = Keyframe['fx'];
const post = (top: Point, foot: Point) => part('upright', STEEL, [
  capsule(top, foot, 1.45), capsule(shifted(foot, -1.8), shifted(foot, 1.8), 1.3),
], bolts(top, foot));

// The transverse grip projects across the face. Its side support stays
// behind the lifter, including the extra reach visible in profile.
export function hangingSpan(angle: number) {
  const side = Math.cos(angle * Math.PI / 180);
  const radius = 11.5 * Math.sin(angle * Math.PI / 180);
  const centre = 15.5 + 2.5 * side;
  return { side, radius, left: centre - radius, right: centre + radius };
}

export function hangingRack(angle: number, weighted: boolean): Equipment {
  const { side, radius, left, right } = hangingSpan(angle);
  const support = Math.min(29 - radius, (weighted ? 12.5 : 9.5) * side + 15.5);
  const posts = [support - radius, support + radius];
  const from: Point = [Math.min(weighted ? 14 : 15.5, left), 6];
  const to: Point = [Math.max(right, posts[1]), 6];
  return { parts: [
    ...posts.map(x => post([x, 6], [x, 29])),
    part('pullup-bar', CHROME, [capsule(from, to, 1.15)], bolts(...posts.map((x): Point => [x, 6]))),
  ] };
}

// The posts are either side of the body. A pad gets its width by
// spanning the depth of the bench at both ends of the cushion.
function furniture({ project, s }: Viewpoint, scene: Effects['scene']): Part[] {
  const base = (x: number, y: number) => post(project([x, y]), project([x, 29]));
  const pad = (a: Point, b: Point) => part('bench-pad', PAD, [-3, -1, 1, 3].map(z => capsule(project(a, z), project(b, z), 2.6)));
  if (scene === 'bench' || scene === 'dumbbell-bench') {
    const rack = scene === 'bench' ? [-7, 7].map(z => post(project([4, 10], z), project([4, 29], z))) : [];
    return [...rack, base(5, 24), base(19, 24), pad([3, 23.5], [21, 23.5])];
  }
  if (scene === 'preacher' || scene === 'dumbbell-preacher') {
    return [base(8, 22), base(17, 20), pad([5, 22], [12, 22]), pad([13, 16], [19, 21])];
  }
  if (scene === 'smith-incline' || scene === 'incline-dumbbells') {
    const rails = scene === 'smith-incline' ? [-7, 7].map(z => {
      const x = project([13, 2], z)[0];
      return part('guide-rod', CHROME, [capsule([x, 2], [x, 29], 1.3), capsule([x - 2, 29], [x + 2, 29], 1.5)]);
    }) : [];
    return [...rails, base(8, 16), base(16, 24), pad([6, 11], [14, 24]), pad([14, 24], [20, 24])];
  }
  return [base(11, 22), pad([8, 22], [17, 22]), pad([7, 12], [8, 21]),
    part('rail', STEEL, [capsule(project([7, 29], 5), shifted(project([18, 29]), 5 * s), 1.5)])];
}

function stack(x: number, top: number, raised: number): Part[] {
  return [
    post([x, top], [x, 29]),
    part('guide-rod', CHROME, [capsule([x, top], [x, 28], 0.85)]),
    ...Array.from({ length: 6 }, (_, i) => {
      const y = 21 - raised + 1.25 * i;
      return part('stack-plate', STEEL, [capsule([x - 1.6, y], [x + 1.6, y], 1)]);
    }),
  ];
}

function legMachine(camera: Viewpoint, pose: Pose, fx: Effects, legLength: number) {
  const { project, s, c } = camera;
  const curl = fx.scene === 'leg-curl';
  // The unloaded stack and the parked pad share the lifter's resting shin.
  const rest = machineLeg({ ...pose, far: undefined }, { parked: true }, curl ? 'leg-curl' : 'leg-extension', legLength);
  const parked = projectedLeg(camera, rest, false);
  const { knee, ankle } = fx.parked ? parked : pose;
  const travel = (ankle[1] - parked.ankle[1]) * (curl ? 1 : -1);
  const far = fx.parked ? projectedLeg(camera, rest, true) : { knee: farPoint(pose, 'knee'), ankle: farPoint(pose, 'ankle') };
  const middle = along(along(knee, ankle, 0.84), along(far.knee, far.ankle, 0.84), 0.5);
  const centre = shifted(middle, (curl ? -1 : 1) * c);
  const axle = shifted(centre, -4.2 * s);
  const parts = [
    ...stack(5.5, 12, Math.max(0, travel)),
    ...furniture(camera, fx.scene),
    part('rail', STEEL, [capsule([4, 29], project([24, 29], -5), 1.5)]),
    part('machine-arm', STEEL, [capsule(project([17, 28], 4), knee, 1.25), capsule(knee, axle, 1.25)], bolts(knee, axle)),
  ];
  const roller = part('roller', fx.gold ? GOLD : STEEL, [
    capsule(shifted(centre, 4.2 * s), axle, 2.6),
  ], bolts(axle));
  // A curl pushes back against the pad. An extension pushes forwards.
  return curl
    ? { scene: { parts: [...parts, roller] }, held: [] }
    : { scene: { parts }, held: [{ parts: [roller] }] };
}

function pushdown(camera: Viewpoint, pose: Pose, fx: Effects) {
  const pulley = camera.project([22, 3], -7);
  const y = pose.handle?.[1] ?? 12;
  const parts = [...stack(27, 3, Math.max(0, y - 12)),
    part('pulley', STEEL, [capsule([27, 3], pulley, 1.2), disc(pulley, 1.25)], bolts(pulley))];
  if (!pose.handle) return { scene: { parts }, held: [] };
  const vBar = fx.scene === 'v-bar-cable';
  const centre: Point = [pose.handle[0], y - (vBar ? 2 : 0)];
  const width = (vBar ? 1.6 : 3.6) * camera.s + camera.c;
  const ends = [-width, width].map(dx => shifted(pose.handle!, dx));
  const handle = part('handle', fx.gold ? GOLD : CHROME, ends.map(at => capsule(centre, at, 1.1)));
  return { scene: { parts: [...parts, part('cable', flat('bar', 1), [capsule(pulley, centre, 1)])] },
    held: [{ parts: [handle] }] };
}

function dipRails(camera: Viewpoint, fx: Effects) {
  const { project } = camera;
  const [from, to, height] = DIP_BARS;
  const rail = (far: boolean) => {
    const z = far ? -4.8 : 4.8;
    const y = height - (far ? dipRise(camera) : 0);
    const start = from + (far ? 2 : 0);
    const posts = far ? [start, to] : [start + 1, to - 1];
    const parts = posts.map(x => post(project([x, y], z), project([x, 29], z)));
    parts.push(part('dip-bar', far ? STEEL : fx.gold ? GOLD : CHROME,
      [capsule(project([start, y], z), project([to, y], z), 1.6)]));
    return { parts };
  };
  const scene = rail(true);
  scene.parts.push(part('rail', STEEL, [capsule(project([from - 1, 29], 4.8), project([to + 1, 29], -4.8), 1.4)]));
  return { scene, between: rail(false) };
}

export function angledEquipment(camera: Viewpoint, pose: Pose, fx: Effects, gear: Gear, legLength: number): Gear {
  switch (fx.scene) {
    case 'weighted-pullup': return { ...gear, scene: hangingRack(camera.angle, true) };
    case 'dip-bars': return { ...gear, ...dipRails(camera, fx) };
    case 'cable': case 'v-bar-cable': return { ...gear, ...pushdown(camera, pose, fx) };
    case 'leg-extension': case 'leg-curl': return { ...gear, ...legMachine(camera, pose, fx, legLength) };
    case undefined: return gear;
    default: {
      const scene = { parts: furniture(camera, fx.scene) };
      const rest = (fx.dumbbellsDown || fx.parked) && dumbbellRest(camera.lift, fx.dumbbellsDown);
      if (rest) {
        const { near, far } = gripsAt(camera, rest);
        const held = [dumbbell(near, fx.gold ? 'gold' : 'plate', false)];
        return { ...gear, scene, held, farHand: gear.farHand && dumbbell(far, 'plate', false) };
      }
      const farHand = gear.farHand
        ? dumbbell(farPoint(pose, 'hand'), fx.gold ? 'gold' : 'plate', fx.scene === 'arnold-press' && pose.hand[1] > pose.head[1] + 1)
        : gear.farHand;
      return { ...gear, scene, farHand, between: NOTHING };
    }
  }
}
