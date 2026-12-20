import type { Material, RampStep } from './palette';
import { paint, type Canvas } from './raster-canvas';
import { along, shifted } from './raster-body';
import { CHROME, drawEquipment, GOLD, NOTHING, PAD, PAD_WIDTH, part, type Equipment, type Part } from './raster-equipment';
import { CABLE_PULLEY, dipNearBar, legRoller, machineLeg, scenery } from './raster-scenery';
import { capsule, disc, flat, paintLine, polygon, units, type Layer, type Shape } from './raster-shapes';
import {
  ARNOLD_DUMBBELL_REST, FLOOR_DUMBBELL_REST, PREACHER_LEDGE,
  type Ball, type Effects, type LegMachineScene, type Point, type Pose,
} from './rig';

/**
 * What is held, hung or in the air, drawn in front of the body: plates,
 * dumbbells, the cable's handle, a leg machine's pads and balls, each with its
 * 1× drawing (`unit`) and its shapes above 1× (`parts`). `equipmentOf` gathers
 * them with the scenery for one frame.
 */

// ---- plates ----

/** A disc's radius in units as `Canvas.disc` paints it above 1×. */
const discRadius = (r: number) => Math.floor(Math.sqrt(r * r + r * 0.5)) + 0.5;

const plateLines = ([px, py, radius]: NonNullable<Pose['plate']>, material: Material) => (canvas: Canvas) => {
  const x = canvas.snap(px);
  const y = canvas.snap(py);
  canvas.disc(x, y, radius, paint(material, 1, true));
  canvas.disc(x, y, radius - 1.6, paint(material, 2, true));
  canvas.set(x, y, paint('bar', 0, true));
  canvas.set(x - 1, y - 3, paint(material, 0, true));
  canvas.set(x - 2, y - 2, paint(material, 0, true));
  canvas.set(x - 3, y - 1, paint(material, 0, true));
};

/** A raised rim round a grooved face, and the bar's sleeve through the hub. */
const plate = (at: NonNullable<Pose['plate']>, material: 'plate' | 'gold'): Equipment => {
  const centre: Point = [at[0], at[1]];
  const outer = discRadius(at[2]);
  const ring = (inset: number, tone: Layer['tone']): Layer => ({ shapes: [disc(centre, Math.max(0, outer - inset))], tone });
  return {
    unit: plateLines(at, material),
    parts: [part('plate', { m: material, lit: 0, core: 1, shade: 2 }, [disc(centre, outer)],
      ring(0.75, flat(material, 2)),
      ring(1, { m: material, lit: 1, core: 1, shade: 0 }),
      ring(1.9, flat(material, 2)),
      { shapes: [disc(centre, 0.8)], tone: CHROME },
      { shapes: [disc(centre, 0.3)], tone: flat('plate', 2) })],
  };
};

/** A dip-belt plate hanging between the legs, with a short chain to the hip when worn. */
const hangingPlate = (pose: Pose, fx: Effects): Equipment => {
  if (!pose.plate) return NOTHING;
  const material = fx.gold ? 'gold' : 'plate';
  const discPart = plate(pose.plate, material);
  const [px, py] = pose.plate;
  const worn = Math.abs(px - pose.hip[0]) <= 4 && py > pose.hip[1] + 2;
  if (!worn) return discPart;
  const top: Point = [pose.hip[0] + 0.5, pose.hip[1]];
  const bottom: Point = [px, py];
  return {
    unit: (canvas) => {
      canvas.limb(top, bottom, 1, paint(fx.gold ? 'gold' : 'bar', 0, true));
      drawEquipment(canvas, discPart);
    },
    parts: [
      part('handle', fx.gold ? GOLD : CHROME, [capsule(top, bottom, 1)]),
      ...discPart.parts,
    ],
  };
};

// ---- dumbbells ----

const dumbbellLines = ([x, y]: Point, material: Material, vertical: boolean) => (canvas: Canvas) => {
  const [dx, dy] = vertical ? [0, 1.5] : [1.5, 0];
  const first: Point = [x - dx, y - dy];
  const last: Point = [x + dx, y + dy];
  canvas.limb(first, last, 1, paint('bar', 0, true));
  canvas.disc(...first, 0.85, paint(material, 0, true));
  canvas.disc(...last, 0.85, paint(material, 2, true));
};

/** A grip between two heads, each two units along the handle and three across, with a groove. */
export const dumbbell = (at: Point, material: 'plate' | 'gold', vertical: boolean): Equipment => {
  const turned = ([along_, across]: Point): Point => (vertical ? [at[0] + across, at[1] + along_] : [at[0] + along_, at[1] + across]);
  const head = (side: -1 | 1, lit: RampStep, core: RampStep, shade: RampStep): Part => {
    const block = (half: number, across: number, radius: number): Shape => {
      const [ax, ay] = turned([side * 1.6 - half, -across]);
      const [bx, by] = turned([side * 1.6 + half, across]);
      return { kind: 'rect', from: [ax, ay], to: [bx, by], radius };
    };
    return part('dumbbell-head', { m: material, lit, core, shade }, [block(1.1, 1.5, 0.6)],
      { shapes: [block(0.15, 1.5, 0)], tone: flat(material, shade) });
  };
  return {
    unit: dumbbellLines(at, material, vertical),
    parts: [
      part('dumbbell-grip', CHROME, [capsule(turned([-1.5, 0]), turned([1.5, 0]), 1)]),
      head(-1, 0, 0, 1),
      head(1, 1, 2, 2),
    ],
  };
};

export const farWrist = ([x, y]: Point): Point => [x - 6, y - 1];
const turnedIn = (pose: Pose) => pose.hand[1] > pose.head[1] + 1;
const pressRest = (scene: Effects['scene']): Point => scene === 'dumbbell-bench' || scene === 'incline-dumbbells' ? FLOOR_DUMBBELL_REST : ARNOLD_DUMBBELL_REST;

/** The far hand's dumbbell on the presses, drawn behind the body with its arm. */
const farDumbbell = (pose: Pose, fx: Effects): Equipment => {
  if (fx.dumbbellsDown) return dumbbell(farWrist(pressRest(fx.scene)), 'plate', false);
  return dumbbell(farWrist(pose.hand), fx.gold ? 'gold' : 'plate', fx.scene === 'arnold-press' && turnedIn(pose));
};

const preacherDumbbell = (pose: Pose, fx: Effects): Equipment => {
  const at = fx.dumbbellsDown ? FLOOR_DUMBBELL_REST : fx.parked ? PREACHER_LEDGE : pose.hand;
  return dumbbell(at, fx.gold ? 'gold' : 'plate', false);
};

const pressDumbbell = (pose: Pose, fx: Effects): Equipment => {
  if (fx.dumbbellsDown) return dumbbell(pressRest(fx.scene), 'plate', false);
  return dumbbell(pose.hand, fx.gold ? 'gold' : 'plate', fx.scene === 'arnold-press' && turnedIn(pose));
};

// ---- the leg machines' pads ----

const legPads = (pose: Pose, fx: Effects, scene: LegMachineScene): Equipment => {
  const roller = legRoller(pose, scene);
  const curl = scene === 'leg-curl';
  return {
    unit: (canvas) => {
      const pad = paint(curl ? 'bench' : 'machinePad');
      if (curl) canvas.limb([15, 19], [19, 19], 2, pad);
      canvas.disc(...roller, 1.45, fx.gold ? paint('gold') : pad);
    },
    parts: [
      ...(curl ? [part('pad', PAD, [capsule([15, 19], [19, 19], PAD_WIDTH)])] : []),
      part('roller', fx.gold ? GOLD : PAD, [disc(roller, 1.5)], { shapes: [disc(roller, 0.45)], tone: flat('bar', 0) }),
    ],
  };
};

// ---- the cable and its handle ----

// The cable is a thin unoutlined line from the pulley to the handle, which shows across the grip.
const CABLE = '#9aa0ae';
/** The cable's thickness above 1×, in units. */
const CABLE_WIDTH = 0.75;

const cable = (anchor: Point): Part => {
  const steps = Math.ceil(Math.hypot(anchor[0] - CABLE_PULLEY[0], anchor[1] - CABLE_PULLEY[1]));
  const from = along(CABLE_PULLEY, anchor, Math.min(1, 1 / steps));
  const to = along(CABLE_PULLEY, anchor, Math.max(0, 1 - 1 / steps));
  return { name: 'cable', shapes: [capsule(from, to, CABLE_WIDTH)], paint: (canvas) => paintLine(canvas, from, to, CABLE_WIDTH, CABLE) };
};

/** The bar in the hand: straight with a collar at each end, or a V hung from a swivel. */
const grip = (hand: Point, anchor: Point, gold: boolean): Part => {
  const [hx, hy] = hand;
  const tone = gold ? GOLD : CHROME;
  const v = anchor[1] !== hy;
  const ends: Point[] = v ? [[hx - 2, hy], [hx + 2, hy]] : [shifted(hand, -1), shifted(hand, 1)];
  const bar = v ? ends.map((end) => capsule(end, anchor, 1)) : [capsule(ends[0], ends[1], 1)];
  return part('handle', tone, bar,
    { shapes: ends.map((end) => disc(end, 0.65)), tone: flat(tone.m, 2) },
    ...(v ? [{ shapes: [disc(anchor, 0.7)], tone }] : []));
};

const handleLines = (hand: Point, anchor: Point, fx: Effects) => (canvas: Canvas) => {
  const [hx, hy] = hand;
  const steps = Math.ceil(Math.hypot(anchor[0] - CABLE_PULLEY[0], anchor[1] - CABLE_PULLEY[1]));
  for (let index = 1; index < steps; index += 1) canvas.fx(...along(CABLE_PULLEY, anchor, index / steps), CABLE);
  const handle = paint(fx.gold ? 'gold' : 'bar', 0, true);
  if (fx.scene === 'v-bar-cable') {
    canvas.limb([hx - 2, hy], anchor, 1, handle);
    canvas.limb(anchor, [hx + 2, hy], 1, handle);
  } else canvas.limb([hx - 1, hy], [hx + 1, hy], 1, handle);
};

const cableHandle = (pose: Pose, fx: Effects): Equipment => {
  if (!pose.handle) return NOTHING;
  const [hx, hy] = pose.handle;
  const anchor: Point = fx.scene === 'v-bar-cable' ? [hx, hy - 2] : pose.handle;
  return { unit: handleLines(pose.handle, anchor, fx), parts: [cable(anchor), grip(pose.handle, anchor, !!fx.gold)] };
};

/** Everything held, in the order it is painted. */
const heldEquipment = (pose: Pose, fx: Effects): Equipment[] => [
  fx.scene === 'dumbbell-preacher' ? preacherDumbbell(pose, fx) : NOTHING,
  fx.scene === 'arnold-press' || fx.scene === 'dumbbell-bench' || fx.scene === 'incline-dumbbells' ? pressDumbbell(pose, fx) : NOTHING,
  fx.scene === 'leg-curl' || fx.scene === 'leg-extension' ? legPads(pose, fx, fx.scene) : NOTHING,
  pose.plate && fx.scene !== 'weighted-pullup' ? plate(pose.plate, fx.gold ? 'gold' : 'plate') : NOTHING,
  cableHandle(pose, fx),
];

// ---- balls ----

const BALL_MATERIALS = { accent: 'acc', gold: 'gold', white: 'paper' } as const;
// The football's dark patch turns as it flies.
const PATCH: readonly Point[] = [[0, 0], [1, 0], [0, 1], [-1, 0], [0, -1]];
/** The patch as a pentagon, about its centre. */
const PENTAGON: readonly Point[] = [[0, -1], [0.95, -0.3], [0.6, 0.8], [-0.6, 0.8], [-0.95, -0.3]];

const ball = (x: number, y: number, kind: Ball[2], tick: number): Equipment => {
  if (kind === 'football') {
    const [px, py] = PATCH[Math.floor(tick / 2) % PATCH.length];
    const patch = polygon(...PENTAGON.map(([dx, dy]): Point => [x + px + dx, y + py + dy]));
    return {
      unit: (canvas) => {
        canvas.disc(x, y, 1.8, paint('paper', 1, true));
        canvas.set(x + px, y + py, paint('phone', 1, true));
      },
      parts: [part('ball', { m: 'paper', lit: 0, core: 1, shade: 2 }, [disc([x, y], discRadius(1.8))],
        { shapes: [patch], tone: flat('phone', 1) })],
    };
  }
  const material = BALL_MATERIALS[kind];
  return {
    unit: (canvas) => {
      canvas.disc(x, y, 1.2, paint(material, 1, true));
      canvas.set(x, y - 1, paint(material, 0, true));
    },
    parts: [part('ball', { m: material, lit: 0, core: 1, shade: 2 }, [disc([x, y], discRadius(1.2))],
      { shapes: [units(x - 0.3, y - 0.7, x - 0.3, y - 0.7, 0.5)], tone: flat(material, 0) })],
  };
};

/** A football, or juggling balls, each `dx` units in front of the hip. */
const ballsAt = (pose: Pose, balls: readonly Ball[], tick: number): Equipment[] =>
  balls.map(([dx, y, kind]) => ball(pose.hip[0] + dx, y, kind, tick));

/** A frame's equipment by the layer it is painted in, for a pose as drawn (`drawnPose`). */
export function equipmentOf(pose: Pose, fx: Effects & { tick: number }, legLength = 1) {
  // The lever behind the shin and the pad in front must park together.
  const legs = fx.scene === 'leg-extension' || fx.scene === 'leg-curl' ? machineLeg(pose, fx, fx.scene, legLength) : pose;
  return {
    scene: scenery(legs, fx, legLength),
    betweenLegs: fx.scene === 'weighted-pullup' && pose.plate ? hangingPlate(pose, fx) : null,
    between: fx.scene === 'dip-bars' ? dipNearBar(!!fx.gold) : null,
    farHand: fx.scene === 'arnold-press' || fx.scene === 'dumbbell-bench' || fx.scene === 'incline-dumbbells' ? farDumbbell(pose, fx) : null,
    held: heldEquipment(legs, fx),
    balls: fx.balls ? ballsAt(pose, fx.balls, fx.tick) : [],
  };
}
