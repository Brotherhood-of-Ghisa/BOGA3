import { along } from './raster-body';
import { paint, type Canvas } from './raster-canvas';
import {
  bolts, CHROME, GOLD, NOTHING, PAD, PAD_WIDTH, part, STEEL, TUBE, type Equipment, type Part,
} from './raster-equipment';
import { capsule, disc, flat, polygon, rect, units } from './raster-shapes';
import type { Effects, LegMachineScene, Point, Pose } from './rig';

/**
 * The benches, bars and machines behind the character. Optional 1× lines
 * (`unit`) stand on the same points as the full shapes (`parts`).
 */

const steel = paint('bar', 2, true);
const pad = paint('bench');

/** A floor rail over units `x0`…`x1`, a little taller than the 1× line, its bottom on the floor. */
const rail = (x0: number, x1: number) => rect([x0 - 0.5, 28.25], [x1 + 0.5, 29.5], 0.4);
/** A splayed foot under a post at `x`. */
const foot = (x: number) => polygon([x - 0.8, 28.25], [x + 0.8, 28.25], [x + 1.75, 29.5], [x - 1.75, 29.5]);
const tube = (from: Point, to: Point) => capsule(from, to, TUBE);
const cushion = (from: Point, to: Point) => capsule(from, to, PAD_WIDTH);

// ---- the flat bench (x 3 to 21) and its rack's upright at x 2 ----

const benchLines = (rack: boolean) => (canvas: Canvas) => {
  for (let x = 3; x <= 21; x += 1) {
    canvas.set(x, 23, paint('bench', 0, true));
    canvas.set(x, 24, paint('bench', 2, true));
  }
  for (const x of [5, 19]) canvas.limb([x, 25], [x, 29], 1, steel);
  if (rack) {
    // The rack's upright past the head, its hook under a racked bar.
    canvas.limb([2, 11], [2, 29], 1, steel);
    canvas.limb([1, 29], [3, 29], 1, steel);
    canvas.set(3, 11, steel);
  }
  canvas.limb([4, 29], [6, 29], 1, steel);
  canvas.limb([18, 29], [20, 29], 1, steel);
};

const benchRack = (): Part[] => [
  part('rack-upright', STEEL, [tube([2, 11], [2, 29])], bolts([2, 14], [2, 24])),
  part('bench-foot', STEEL, [foot(2)]),
  part('rack-hook', CHROME, [polygon([2, 10.75], [3, 10.75], [3, 9.75], [4.25, 9.75], [4.25, 11.75], [2, 11.75])]),
];

const bench = (rack: boolean): Equipment => ({
  unit: benchLines(rack),
  parts: [
    part('bench-leg', STEEL, [5, 19].map((x) => units(x - 0.25, 25, x + 0.25, 29))),
    ...(rack ? benchRack() : []),
    part('bench-foot', STEEL, [foot(5), foot(19)]),
    part('bench-pad', PAD, [units(3, 23, 21, 24, 0.75)]),
  ],
});

// ---- the pull-up bar ----

// The bar at y 6, reaching left from a post at x 28 to x 14, so a character
// standing back from it stands clear.
export const PULLUP_BAR: readonly [number, number, number] = [14, 28, 6];

const pullupBar = (gold: boolean): Equipment => {
  const [from, post, y] = PULLUP_BAR;
  return {
    unit: (canvas) => {
      canvas.limb([from, y], [post, y], 1, paint(gold ? 'gold' : 'bar', 1, true));
      canvas.limb([post, y + 1], [post, 29], 1, steel);
      canvas.limb([post - 1, 29], [post + 1, 29], 1, steel);
    },
    parts: [
      part('upright', STEEL, [tube([post, y], [post, 29]), polygon([post, y], [post, y + 3], [post - 3, y])], bolts([post, y + 4], [post, 26])),
      part('bench-foot', STEEL, [foot(post)]),
      // Its open end has a cap.
      part('pullup-bar', gold ? GOLD : CHROME, [tube([from, y], [post, y])], { shapes: [disc([from, y], 0.9)], tone: flat(gold ? 'gold' : 'bar', 2) }),
    ],
  };
};

// ---- the parallel dip bars ----

// Parallel handles at y 14 (near, drawn between trunk and arm) and y 12 (far,
// drawn behind the body), spanning x 14..28 on uprights and a floor rail, clear
// of a character standing back at dx -5.
export const DIP_BARS: readonly [number, number, number] = [14, 28, 14];

const dipFarBars = (): Equipment => {
  const [from, to, y] = DIP_BARS;
  const [farFrom, farTo, farY] = [from + 2, to, y - 2];
  return {
    unit: (canvas) => {
      canvas.limb([farFrom, farY], [farTo, farY], 1, steel);
      canvas.limb([farFrom, farY + 1], [farFrom, 29], 1, steel);
      canvas.limb([farTo, farY + 1], [farTo, 29], 1, steel);
      canvas.limb([from - 1, 29], [to + 1, 29], 1, steel);
    },
    parts: [
      part('upright', STEEL, [tube([farFrom, farY], [farFrom, 29]), tube([farTo, farY], [farTo, 29])],
        bolts([farFrom, farY + 2], [farTo, farY + 2], [farFrom, 27], [farTo, 27])),
      part('rail', STEEL, [rail(from - 1, to + 1)]),
      part('tube', STEEL, [tube([farFrom, farY], [farTo, farY])]),
    ],
  };
};

/** The near parallel bar and its uprights, painted between the trunk and the near arm. */
export const dipNearBar = (gold: boolean): Equipment => {
  const [from, to, y] = DIP_BARS;
  const [leftPost, rightPost] = [from + 1, to - 1];
  const barTone = gold ? GOLD : CHROME;
  return {
    unit: (canvas) => {
      canvas.limb([leftPost, y + 1], [leftPost, 29], 1, steel);
      canvas.limb([rightPost, y + 1], [rightPost, 29], 1, steel);
      canvas.limb([from, y], [to, y], 1, paint(gold ? 'gold' : 'bar', 1, true));
    },
    parts: [
      part('upright', STEEL, [tube([leftPost, y], [leftPost, 29]), tube([rightPost, y], [rightPost, 29])],
        bolts([leftPost, y + 2], [rightPost, y + 2], [leftPost, 27], [rightPost, 27])),
      part('dip-bar', barTone, [tube([from, y], [to, y])], {
        shapes: [disc([from, y], 0.85), disc([to, y], 0.85)],
        tone: flat(gold ? 'gold' : 'bar', 2),
      }),
    ],
  };
};

// ---- the cable stack ----

// A frame at x 29 in front of the character, a pulley at the top and a weight
// stack that rises as the handle comes down from y 12.
export const CABLE_PULLEY: Point = [22, 3];
const stackLift = (pose: Pose) => (pose.handle ? Math.max(0, Math.min(6, Math.round((pose.handle[1] - 12) * 0.7))) : 0);

/** A stack of `rows` weight plates from unit row `top`, between `x0` and `x1`, a pin in its middle. */
const stackPlates = (x0: number, x1: number, top: number, rows: number): Part[] => Array.from({ length: rows }, (_, row) => {
  const step = row % 2 ? 2 : 1;
  const middle = row === Math.floor(rows / 2);
  return part('stack-plate', { m: 'plate', lit: 0, core: step, shade: 2 }, [units(x0, top + row, x1, top + row, 0.35)],
    ...(middle ? [{ shapes: [disc([(x0 + x1) / 2, top + row], 0.45)], tone: flat('bar', 0) }] : []));
});

const cableLines = (top: number) => (canvas: Canvas) => {
  canvas.limb([29, 2], [29, 29], 1, steel);
  canvas.limb([CABLE_PULLEY[0], 2], [29, 2], 1, steel);
  canvas.limb([28, 29], [30, 29], 1, steel);
  for (let y = top; y <= top + 7; y += 1) {
    canvas.limb([25, y], [28, y], 1, paint('plate', (y - top) % 2 ? 2 : 1, true));
  }
  canvas.limb([27, 3], [27, top - 1], 1, steel);
  canvas.set(CABLE_PULLEY[0], CABLE_PULLEY[1], paint('plate', 0, true));
};

const cableStack = (pose: Pose): Equipment => {
  const top = 22 - stackLift(pose);
  return {
    unit: cableLines(top),
    parts: [
      part('upright', STEEL, [tube([29, 2], [29, 29]), tube([CABLE_PULLEY[0], 2], [29, 2])], bolts([29, 2], [29, 26])),
      part('bench-foot', STEEL, [foot(29)]),
      ...stackPlates(25, 28, top, 8),
      part('guide-rod', CHROME, [capsule([27, 3], [27, top - 1], 1)]),
      part('pulley', { m: 'plate', lit: 0, core: 1, shade: 2 }, [disc(CABLE_PULLEY, 1.25)],
        { shapes: [disc(CABLE_PULLEY, 0.45)], tone: flat('bar', 0) }),
    ],
  };
};

// ---- the preacher bench ----

// The seated lifter braces the upper arm against the sloping pad. The hook
// supports the bar at [25, 22] when it is put away.
const preacherLines = (rack: boolean) => (canvas: Canvas) => {
  canvas.limb([8, 23], [8, 29], 1, steel);
  canvas.limb([5, 29], [11, 29], 1, steel);
  canvas.limb([5, 22], [12, 22], 2, pad);
  canvas.limb([17, 21], [20, 29], 1, steel);
  canvas.limb([18, 29], [27, 29], 1, steel);
  canvas.limb([13, 16], [19, 21], 2, pad);
  if (rack) {
    canvas.limb([27, 24], [27, 29], 1, steel);
    canvas.limb([24, 24], [27, 24], 1, steel);
  }
};

const preacherBench = (rack: boolean): Equipment => ({
  unit: preacherLines(rack),
  parts: [
    part('tube', STEEL, [tube([8, 23], [8, 29]), tube([17, 21], [20, 29])], bolts([8, 26], [19.25, 27])),
    part('rail', STEEL, [rail(5, 11), rail(18, 27)]),
    part('pad', PAD, [cushion([5, 22], [12, 22])]),
    part('pad', PAD, [cushion([13, 16], [19, 21])]),
    ...(rack ? [part('tube', STEEL, [tube([27, 24], [27, 29]), tube([24, 24], [27, 24]), tube([24, 23], [24, 24])])] : []),
  ],
});

// ---- the Smith machine's incline bench ----

const smithLines = (canvas: Canvas) => {
  canvas.limb([4, 2], [4, 29], 2, steel);
  canvas.limb([4, 2], [13, 2], 1, steel);
  canvas.limb([13, 3], [13, 29], 1, paint('bar', 0, true));
  canvas.limb([3, 29], [25, 29], 1, steel);
  canvas.limb([8, 16], [9, 29], 1, steel);
  canvas.limb([16, 24], [16, 29], 1, steel);
  canvas.limb([6, 11], [14, 24], 2, pad);
  canvas.limb([14, 24], [20, 24], 2, pad);
};

const smithIncline: Equipment = {
  unit: smithLines,
  parts: [
    part('upright', STEEL, [capsule([4, 2], [4, 29], PAD_WIDTH), tube([4, 2], [13, 2])], bolts([4, 4], [4, 15], [4, 26])),
    part('guide-rod', { m: 'bar', lit: 0, core: 0, shade: 2 }, [capsule([13, 3], [13, 29], 1.25)]),
    part('tube', STEEL, [tube([8, 16], [9, 29]), tube([16, 24], [16, 29])]),
    part('rail', STEEL, [rail(3, 25)], bolts([9, 29], [16, 29])),
    part('pad', PAD, [cushion([6, 11], [14, 24])]),
    part('pad', PAD, [cushion([14, 24], [20, 24])]),
  ],
};

// ---- the upright seat ----

const seatLines = (canvas: Canvas, frame = steel, upholstery = pad) => {
  canvas.limb([7, 29], [18, 29], 1, frame);
  canvas.limb([11, 22], [11, 29], 1, frame);
  canvas.limb([8, 22], [17, 22], 2, upholstery);
  canvas.limb([7, 12], [8, 21], 2, upholstery);
};

const uprightSeat: Equipment = {
  unit: seatLines,
  parts: [
    part('tube', STEEL, [tube([11, 22], [11, 29])]),
    part('rail', STEEL, [rail(7, 18)], bolts([11, 29])),
    part('pad', PAD, [cushion([8, 22], [17, 22])]),
    part('pad', PAD, [cushion([7, 12], [8, 21])]),
  ],
};

// ---- the leg machines ----

// One pad sits behind the calves for the curl, the other in front of the
// shins for the extension. The offset rotates with the lower leg.
export const legRoller = ({ knee, ankle }: Pose, scene: LegMachineScene): Point => {
  const dx = ankle[0] - knee[0];
  const dy = ankle[1] - knee[1];
  const offset = (scene === 'leg-curl' ? -1.5 : 1.5) / Math.hypot(dx, dy);
  return [ankle[0] + dy * offset, ankle[1] - dx * offset];
};

// Where a leg machine's arm rests once the legs are out of it: its rep's start.
const PARKED_LEG: Readonly<Record<LegMachineScene, Pick<Pose, 'knee' | 'ankle'>>> = {
  'leg-curl': { knee: [19, 20], ankle: [26, 21] },
  'leg-extension': { knee: [19, 20], ankle: [20, 27] },
};
export function machineLeg(pose: Pose, fx: Effects, scene: LegMachineScene, length = 1): Pose {
  if (!fx.parked) return pose;
  const { knee, ankle } = PARKED_LEG[scene];
  return { ...pose, knee, ankle: along(knee, ankle, length) };
}

const legLines = (pose: Pose, scene: LegMachineScene, stack: number) => (canvas: Canvas) => {
  const extension = scene === 'leg-extension';
  const frame = extension ? paint('machineFrame', 2, true) : steel;
  canvas.limb([2, 13], [2, 29], 1, frame);
  canvas.limb([2, 13], [7, 13], 1, frame);
  canvas.limb([5, 14], [5, stack], 1, frame);
  for (let y = stack; y < stack + 6; y += 1) {
    canvas.limb([3, y], [6, y], 1, paint(extension ? 'weightStack' : 'plate', y % 2 ? 2 : 1, true));
  }
  seatLines(canvas, frame, extension ? paint('machinePad') : pad);
  canvas.limb([17, 29], [25, 29], 1, frame);
  canvas.limb([17, 28], pose.knee, 1, frame);
  canvas.limb(pose.knee, legRoller(pose, scene), 1, frame);
};

const legMachine = (pose: Pose, scene: LegMachineScene, length: number): Equipment => {
  const travel = scene === 'leg-curl' ? pose.ankle[1] - 21 : 20 + 7 * length - pose.ankle[1];
  const stack = 22 - Math.min(5, Math.round(travel));
  const roller = legRoller(pose, scene);
  return {
    unit: legLines(pose, scene, stack),
    parts: [
      part('upright', STEEL, [tube([2, 13], [2, 29]), tube([2, 13], [7, 13])], bolts([2, 13], [2, 26])),
      part('guide-rod', CHROME, [capsule([5, 14], [5, stack], 1)]),
      ...stackPlates(3, 6, stack, 6),
      ...uprightSeat.parts,
      part('rail', STEEL, [rail(17, 25)]),
      part('machine-arm', STEEL, [capsule([17, 28], pose.knee, 1.25), capsule(pose.knee, roller, 1.25)], bolts([17, 28], pose.knee)),
    ],
  };
};

export const scenery = (pose: Pose, fx: Effects, legLength = 1): Equipment => {
  switch (fx.scene) {
    case 'bench': return bench(true);
    case 'dumbbell-bench': return bench(false);
    case 'incline-dumbbells': return { parts: smithIncline.parts.slice(2) };
    case 'smith-incline': return smithIncline;
    case 'pullup':
    case 'weighted-pullup': return pullupBar(!!fx.gold);
    case 'dip-bars': return dipFarBars();
    case 'cable':
    case 'v-bar-cable': return cableStack(pose);
    case 'preacher': return preacherBench(true);
    case 'dumbbell-preacher': return preacherBench(false);
    case 'leg-curl':
    case 'leg-extension': return legMachine(pose, fx.scene, legLength);
    case 'arnold-press': return uprightSeat;
    default: return NOTHING;
  }
};
