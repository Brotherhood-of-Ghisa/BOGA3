import type { Accessory, HairStyle } from './character';
import { SPRITE_EFFECT_COLOURS, type Material, type RampStep } from './palette';
import {
  ARNOLD_DUMBBELL_REST, farPoint, FLOOR_DUMBBELL_REST, lerp, PREACHER_LEDGE,
  type Ball, type Effects, type LegMachineScene, type Point, type Pose, type Thought,
} from './rig';

/**
 * Rasterises a pose to a 32×32 pixel frame. Body parts are drawn as material
 * cells; a shading pass lights them from the top-left and gives the silhouette
 * a selective outline (each material's own deep shade). Effects that should
 * not be outlined — eyes, smoke, sweat, the ghost — are overlay pixels with
 * their own colour and alpha.
 */

export const SPRITE_GRID = 32;

export type Cell = { m: Material; l: RampStep; fixed: boolean };
export type PixelRun = { x: number; y: number; w: number; m: Material; l: RampStep };
export type OverlayPixel = { x: number; y: number; colour: string; alpha: number };
export type SpriteFrame = { pixels: PixelRun[]; overlay: OverlayPixel[] };
export type SpriteLook = { hairStyle: HairStyle; accessory: Accessory; floor: boolean };

type Grid = (Cell | null)[][];

const N = SPRITE_GRID;

/** A cell of `m` at ramp step `l`; a fixed cell keeps its step through shading. */
const paint = (m: Material, l: RampStep = 1, fixed = false): Cell => ({ m, l, fixed });
const INK = '#1a1015';

class Canvas {
  readonly grid: Grid = Array.from({ length: N }, () => Array<Cell | null>(N).fill(null));
  readonly overlay: OverlayPixel[] = [];

  set(x: number, y: number, cell: Cell) {
    const cx = Math.round(x);
    const cy = Math.round(y);
    if (cx >= 0 && cy >= 0 && cx < N && cy < N) this.grid[cy][cx] = cell;
  }

  disc(x: number, y: number, r: number, cell: Cell) {
    const cx = Math.round(x);
    const cy = Math.round(y);
    const reach = Math.ceil(r);
    for (let dy = -reach; dy <= reach; dy += 1) {
      for (let dx = -reach; dx <= reach; dx += 1) {
        if (dx * dx + dy * dy <= r * r + r * 0.5) this.set(cx + dx, cy + dy, cell);
      }
    }
  }

  limb(from: Point, to: Point, width: number, cell: Cell) {
    const steps = Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]) * 2) + 1;
    for (let index = 0; index <= steps; index += 1) {
      const t = index / steps;
      const x = lerp(from[0], to[0], t);
      const y = lerp(from[1], to[1], t);
      if (width <= 1) this.set(x, y, cell);
      else this.disc(x, y, width / 2 - 0.01, cell);
    }
  }

  fx(x: number, y: number, colour: string, alpha = 1) {
    this.overlay.push({ x: Math.round(x), y: Math.round(y), colour, alpha });
  }

  at(x: number, y: number): Point {
    return [x, y];
  }
}

/** What the head and face draw on: the canvas, or the canvas turned about the head. */
type Painter = Pick<Canvas, 'set' | 'disc' | 'fx' | 'at'>;

/** Paints a right-facing head turned a quarter to face up: right becomes up, up becomes left. */
const turnedUp = (canvas: Canvas, hx: number, hy: number): Painter => {
  const at = (x: number, y: number): Point => [hx + (y - hy), hy - (x - hx)];
  return {
    at,
    set: (x, y, cell) => canvas.set(...at(x, y), cell),
    disc: (x, y, r, cell) => canvas.disc(...at(x, y), r, cell),
    fx: (x, y, colour, alpha) => canvas.fx(...at(x, y), colour, alpha),
  };
};

/** Paints a right-facing head turned a quarter to face down: right becomes down, up becomes right. */
const turnedDown = (canvas: Canvas, hx: number, hy: number): Painter => {
  const at = (x: number, y: number): Point => [hx - (y - hy), hy + (x - hx)];
  return {
    at,
    set: (x, y, cell) => canvas.set(...at(x, y), cell),
    disc: (x, y, r, cell) => canvas.disc(...at(x, y), r, cell),
    fx: (x, y, colour, alpha) => canvas.fx(...at(x, y), colour, alpha),
  };
};

const headPainter = (canvas: Canvas, pose: Pose, hx: number, hy: number): Painter =>
  (pose.face === 'up' ? turnedUp(canvas, hx, hy) : pose.face === 'down' ? turnedDown(canvas, hx, hy) : canvas);

const along = (from: Point, to: Point, t: number): Point => [lerp(from[0], to[0], t), lerp(from[1], to[1], t)];
const shifted = (point: Point, dx: number): Point => [point[0] + dx, point[1]];

/** The upper body moves with a shake; the feet stay planted. */
const shaken = (pose: Pose, dx: number): Pose => {
  if (!dx) return pose;
  return {
    ...pose,
    head: shifted(pose.head, dx), neck: shifted(pose.neck, dx), hip: shifted(pose.hip, dx),
    elb: shifted(pose.elb, dx), hand: shifted(pose.hand, dx),
    ...(pose.plate ? { plate: [pose.plate[0] + dx, pose.plate[1], pose.plate[2]] as const } : {}),
    ...(pose.handle ? { handle: shifted(pose.handle, dx) } : {}),
    // The far arm is upper body too; the far leg stays planted.
    ...(pose.far ? { far: {
      ...pose.far,
      ...(pose.far.elb ? { elb: shifted(pose.far.elb, dx) } : {}),
      ...(pose.far.hand ? { hand: shifted(pose.far.hand, dx) } : {}),
    } } : {}),
  };
};

// The flat bench (x 3 to 21) and its rack's upright at x 2.
const drawBench = (canvas: Canvas, rack: boolean) => {
  for (let x = 3; x <= 21; x += 1) {
    canvas.set(x, 23, paint('bench', 0, true));
    canvas.set(x, 24, paint('bench', 2, true));
  }
  for (const x of [5, 19]) canvas.limb([x, 25], [x, 29], 1, paint('bar', 2, true));
  if (rack) {
    // The rack's upright past the head, its hook under a racked bar.
    canvas.limb([2, 11], [2, 29], 1, paint('bar', 2, true));
    canvas.limb([1, 29], [3, 29], 1, paint('bar', 2, true));
    canvas.set(3, 11, paint('bar', 2, true));
  }
  canvas.limb([4, 29], [6, 29], 1, paint('bar', 2, true));
  canvas.limb([18, 29], [20, 29], 1, paint('bar', 2, true));
};

// The pull-up bar at y 6, reaching left from a post at x 28 to x 14, so a
// character standing back from it stands clear.
export const PULLUP_BAR: readonly [number, number, number] = [14, 28, 6];
const drawPullupBar = (canvas: Canvas, fx: Effects) => {
  const [from, post, y] = PULLUP_BAR;
  canvas.limb([from, y], [post, y], 1, paint(fx.gold ? 'gold' : 'bar', 1, true));
  canvas.limb([post, y + 1], [post, 29], 1, paint('bar', 2, true));
  canvas.limb([post - 1, 29], [post + 1, 29], 1, paint('bar', 2, true));
};

// The cable stack in front of the character: a frame at x 29, a pulley at the
// top and a weight stack that rises as the handle comes down from y 12.
export const CABLE_PULLEY: Point = [22, 3];
const STACK_X = [25, 28] as const;
const stackLift = (pose: Pose) => (pose.handle ? Math.max(0, Math.min(6, Math.round((pose.handle[1] - 12) * 0.7))) : 0);
const drawCableStack = (canvas: Canvas, pose: Pose) => {
  canvas.limb([29, 2], [29, 29], 1, paint('bar', 2, true));
  canvas.limb([CABLE_PULLEY[0], 2], [29, 2], 1, paint('bar', 2, true));
  canvas.limb([28, 29], [30, 29], 1, paint('bar', 2, true));
  const top = 22 - stackLift(pose);
  for (let y = top; y <= top + 7; y += 1) {
    canvas.limb([STACK_X[0], y], [STACK_X[1], y], 1, paint('plate', (y - top) % 2 ? 2 : 1, true));
  }
  canvas.limb([27, 3], [27, top - 1], 1, paint('bar', 2, true));
  canvas.set(CABLE_PULLEY[0], CABLE_PULLEY[1], paint('plate', 0, true));
};

// The seated lifter braces the upper arm against the sloping pad. The hook
// supports the bar at [25, 22] when it is put away.
const drawPreacherBench = (canvas: Canvas, rack: boolean) => {
  const frame = paint('bar', 2, true);
  const pad = paint('bench');
  canvas.limb([8, 23], [8, 29], 1, frame);
  canvas.limb([5, 29], [11, 29], 1, frame);
  canvas.limb([5, 22], [12, 22], 2, pad);
  canvas.limb([17, 21], [20, 29], 1, frame);
  canvas.limb([18, 29], [27, 29], 1, frame);
  canvas.limb([13, 16], [19, 21], 2, pad);
  if (rack) {
    canvas.limb([27, 24], [27, 29], 1, frame);
    canvas.limb([24, 24], [27, 24], 1, frame);
  }
};

const drawSmithIncline = (canvas: Canvas) => {
  const frame = paint('bar', 2, true);
  const pad = paint('bench');
  canvas.limb([4, 2], [4, 29], 2, frame);
  canvas.limb([4, 2], [13, 2], 1, frame);
  canvas.limb([13, 3], [13, 29], 1, paint('bar', 0, true));
  canvas.limb([3, 29], [25, 29], 1, frame);
  canvas.limb([8, 16], [9, 29], 1, frame);
  canvas.limb([16, 24], [16, 29], 1, frame);
  canvas.limb([6, 11], [14, 24], 2, pad);
  canvas.limb([14, 24], [20, 24], 2, pad);
};

const drawUprightSeat = (canvas: Canvas) => {
  const frame = paint('bar', 2, true);
  const pad = paint('bench');
  canvas.limb([7, 29], [18, 29], 1, frame);
  canvas.limb([11, 22], [11, 29], 1, frame);
  canvas.limb([8, 22], [17, 22], 2, pad);
  canvas.limb([7, 12], [8, 21], 2, pad);
};

// One pad sits behind the calves for the curl, the other in front of the
// shins for the extension. The offset rotates with the lower leg.
const legRoller = ({ knee, ankle }: Pose, scene: LegMachineScene): Point => {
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
const machineLeg = (pose: Pose, fx: Effects, scene: LegMachineScene): Pose => (fx.parked ? { ...pose, ...PARKED_LEG[scene] } : pose);

const drawLegMachine = (canvas: Canvas, legs: Pose, fx: Effects, scene: LegMachineScene) => {
  const pose = machineLeg(legs, fx, scene);
  const frame = paint('bar', 2, true);
  const travel = scene === 'leg-curl' ? pose.ankle[1] - 21 : 27 - pose.ankle[1];
  const stack = 22 - Math.min(5, Math.round(travel));
  canvas.limb([2, 13], [2, 29], 1, frame);
  canvas.limb([2, 13], [7, 13], 1, frame);
  canvas.limb([5, 14], [5, stack], 1, frame);
  for (let y = stack; y < stack + 6; y += 1) {
    canvas.limb([3, y], [6, y], 1, paint('plate', y % 2 ? 2 : 1, true));
  }
  drawUprightSeat(canvas);
  canvas.limb([17, 29], [25, 29], 1, frame);
  canvas.limb([17, 28], pose.knee, 1, frame);
  canvas.limb(pose.knee, legRoller(pose, scene), 1, frame);
};

const drawLegMachinePads = (canvas: Canvas, legs: Pose, fx: Effects, scene: LegMachineScene) => {
  const pose = machineLeg(legs, fx, scene);
  const pad = paint('bench');
  if (scene === 'leg-curl') canvas.limb([15, 19], [19, 19], 2, pad);
  canvas.disc(...legRoller(pose, scene), 1.45, fx.gold ? paint('gold') : pad);
};

const drawScene = (canvas: Canvas, pose: Pose, fx: Effects) => {
  switch (fx.scene) {
    case 'bench': return drawBench(canvas, true);
    case 'dumbbell-bench': return drawBench(canvas, false);
    case 'smith-incline': return drawSmithIncline(canvas);
    case 'pullup': return drawPullupBar(canvas, fx);
    case 'cable':
    case 'v-bar-cable': return drawCableStack(canvas, pose);
    case 'preacher': return drawPreacherBench(canvas, true);
    case 'dumbbell-preacher': return drawPreacherBench(canvas, false);
    case 'leg-curl':
    case 'leg-extension': return drawLegMachine(canvas, pose, fx, fx.scene);
    case 'arnold-press': return drawUprightSeat(canvas);
  }
};

// The cable is a thin unoutlined line from the pulley to the handle, which shows across the grip.
const CABLE = '#9aa0ae';
const drawHandle = (canvas: Canvas, pose: Pose, fx: Effects) => {
  if (!pose.handle) return;
  const [hx, hy] = pose.handle;
  const vBar = fx.scene === 'v-bar-cable';
  const anchor: Point = vBar ? [hx, hy - 2] : pose.handle;
  const steps = Math.ceil(Math.hypot(anchor[0] - CABLE_PULLEY[0], anchor[1] - CABLE_PULLEY[1]));
  for (let index = 1; index < steps; index += 1) canvas.fx(...along(CABLE_PULLEY, anchor, index / steps), CABLE);
  const material = fx.gold ? 'gold' : 'bar';
  const handle = paint(material, 0, true);
  if (vBar) {
    canvas.limb([hx - 2, hy], anchor, 1, handle);
    canvas.limb(anchor, [hx + 2, hy], 1, handle);
  } else canvas.limb([hx - 1, hy], [hx + 1, hy], 1, handle);
};

/** The far leg, in shadow (a pixel behind unless it moves on its own), and the far arm when it is out. */
const drawFarLimbs = (canvas: Canvas, pose: Pose) => {
  const knee = farPoint(pose, 'knee');
  const ankle = farPoint(pose, 'ankle');
  canvas.limb(shifted(pose.hip, -1), knee, 3, paint('bottoms', 2, true));
  canvas.limb(knee, ankle, 2, paint('skin', 2, true));
  canvas.limb(ankle, farPoint(pose, 'toe'), 2, paint('shoe', 2, true));
  if (!pose.far?.elb && !pose.far?.hand) return;
  const elbow = farPoint(pose, 'elb');
  canvas.limb(shifted(pose.neck, -1), elbow, 2, paint('skin', 2, true));
  canvas.limb(elbow, farPoint(pose, 'hand'), 2, paint('skin', 2, true));
};

const drawBody = (canvas: Canvas, pose: Pose, look: SpriteLook) => {
  drawFarLimbs(canvas, pose);
  canvas.limb(pose.hip, pose.knee, 3, paint('bottoms'));
  canvas.limb(pose.knee, pose.ankle, 2, paint('skin'));
  canvas.limb(pose.ankle, pose.toe, 2, paint('shoe'));
  canvas.limb(pose.hip, pose.neck, 4, paint('top'));
  canvas.disc(pose.hip[0], pose.hip[1], 1.6, paint('bottoms'));
  if (look.accessory === 'belt') canvas.limb(along(pose.hip, pose.neck, 0.14), along(pose.hip, pose.neck, 0.3), 4.2, paint('acc'));
  const sleeve = along(pose.neck, pose.elb, 0.45);
  canvas.limb(pose.neck, sleeve, 2, paint('top'));
  canvas.limb(sleeve, pose.elb, 2, paint('skin'));
  canvas.limb(pose.elb, pose.hand, 2, paint('skin'));
};

const drawPlate = (canvas: Canvas, pose: Pose, fx: Effects) => {
  if (!pose.plate) return;
  const x = Math.round(pose.plate[0]);
  const y = Math.round(pose.plate[1]);
  const radius = pose.plate[2];
  const material = fx.gold ? 'gold' : 'plate';
  canvas.disc(x, y, radius, paint(material, 1, true));
  canvas.disc(x, y, radius - 1.6, paint(material, 2, true));
  canvas.set(x, y, paint('bar', 0, true));
  canvas.set(x - 1, y - 3, paint(material, 0, true));
  canvas.set(x - 2, y - 2, paint(material, 0, true));
  canvas.set(x - 3, y - 1, paint(material, 0, true));
};

const farWrist = ([x, y]: Point): Point => [x - 6, y - 1];
const turnedIn = (pose: Pose) => pose.hand[1] > pose.head[1] + 1;

const drawDumbbell = (canvas: Canvas, [x, y]: Point, material: Material, vertical: boolean) => {
  const [dx, dy] = vertical ? [0, 1.5] : [1.5, 0];
  const first: Point = [x - dx, y - dy];
  const last: Point = [x + dx, y + dy];
  canvas.limb(first, last, 1, paint('bar', 0, true));
  canvas.disc(...first, 0.85, paint(material, 0, true));
  canvas.disc(...last, 0.85, paint(material, 2, true));
};

const pressRest = (scene: Effects['scene']): Point => scene === 'dumbbell-bench' ? FLOOR_DUMBBELL_REST : ARNOLD_DUMBBELL_REST;
const drawFarPressArm = (canvas: Canvas, pose: Pose, fx: Effects) => {
  if (fx.dumbbellsDown) {
    drawDumbbell(canvas, farWrist(pressRest(fx.scene)), 'plate', false);
    return;
  }
  const elbow = shifted(pose.elb, -5);
  const wrist = farWrist(pose.hand);
  canvas.limb(shifted(pose.neck, -2), elbow, 2, paint('skin', 2, true));
  canvas.limb(elbow, wrist, 2, paint('skin', 2, true));
  drawDumbbell(canvas, wrist, fx.gold ? 'gold' : 'plate', fx.scene === 'arnold-press' && turnedIn(pose));
};

const drawHeldEquipment = (canvas: Canvas, pose: Pose, fx: Effects) => {
  if (fx.scene === 'dumbbell-preacher') {
    const at = fx.dumbbellsDown ? FLOOR_DUMBBELL_REST : fx.parked ? PREACHER_LEDGE : pose.hand;
    drawDumbbell(canvas, at, fx.gold ? 'gold' : 'plate', false);
  }
  if (fx.scene === 'arnold-press' || fx.scene === 'dumbbell-bench') {
    if (fx.dumbbellsDown) drawDumbbell(canvas, pressRest(fx.scene), 'plate', false);
    else drawDumbbell(canvas, pose.hand, fx.gold ? 'gold' : 'plate', fx.scene === 'arnold-press' && turnedIn(pose));
  }
  if (fx.scene === 'leg-curl' || fx.scene === 'leg-extension') drawLegMachinePads(canvas, pose, fx, fx.scene);
  drawPlate(canvas, pose, fx);
  drawHandle(canvas, pose, fx);
};

const HAIR: Readonly<Record<HairStyle, readonly Point[]>> = {
  short: [[-1, -3], [0, -3], [1, -3], [-2, -2], [-1, -2], [0, -2], [1, -2], [-2, -1], [-2, 0], [-3, -1]],
  ponytail: [[-1, -3], [0, -3], [1, -3], [-2, -2], [-1, -2], [0, -2], [1, -2], [-2, -1], [-3, -1], [-4, 0], [-4, 1], [-3, 2]],
  buzz: [[-1, -2], [0, -2], [1, -2], [-2, -1]],
  bald: [],
};

const drawHeadwear = (canvas: Painter, hx: number, hy: number, accessory: Accessory) => {
  if (accessory === 'headband') for (let x = -2; x <= 2; x += 1) canvas.set(hx + x, hy - 2, paint('acc'));
  if (accessory !== 'cap') return;
  for (let x = -2; x <= 1; x += 1) {
    canvas.set(hx + x, hy - 3, paint('acc'));
    canvas.set(hx + x, hy - 2, paint('acc'));
  }
  for (let x = 2; x <= 4; x += 1) canvas.set(hx + x, hy - 2, paint('acc', 2));
};

const drawHead = (canvas: Painter, pose: Pose, fx: Effects, look: SpriteLook) => {
  const hx = Math.round(pose.head[0]);
  const hy = Math.round(pose.head[1]);
  const face = fx.red ? 'flush' : 'skin';
  canvas.disc(hx, hy, 2.5, paint(face));
  canvas.set(hx + 3, hy, paint(face));
  for (const [x, y] of HAIR[look.hairStyle]) canvas.set(hx + x, hy + y, paint('hair'));
  drawHeadwear(canvas, hx, hy, look.accessory);
};

const BALL_MATERIALS = { accent: 'acc', gold: 'gold', white: 'paper' } as const;
// The football's dark patch turns as it flies.
const PATCH: readonly Point[] = [[0, 0], [1, 0], [0, 1], [-1, 0], [0, -1]];

/** A football, or juggling balls, in front of everything else. */
const drawBalls = (canvas: Canvas, pose: Pose, balls: readonly Ball[], tick: number) => {
  for (const [dx, y, kind] of balls) {
    const x = pose.hip[0] + dx;
    if (kind === 'football') {
      canvas.disc(x, y, 1.8, paint('paper', 1, true));
      const [px, py] = PATCH[Math.floor(tick / 2) % PATCH.length];
      canvas.set(x + px, y + py, paint('phone', 1, true));
    } else {
      canvas.disc(x, y, 1.2, paint(BALL_MATERIALS[kind], 1, true));
      canvas.set(x, y - 1, paint(BALL_MATERIALS[kind], 0, true));
    }
  }
};

const drawProps = (canvas: Canvas, pose: Pose, fx: Effects, look: SpriteLook) => {
  const hx = Math.round(pose.hand[0]);
  const hy = Math.round(pose.hand[1]);
  // Wrist wraps show in front of the plate the hand grips behind.
  if (look.accessory === 'wraps') canvas.set(pose.hand[0] - 0.6, pose.hand[1] + 0.3, paint('acc'));
  if (fx.phone) for (const [x, y] of [[0, -1], [0, -2], [1, -1], [1, -2]]) canvas.set(hx + x, hy + y, paint('phone', 1, true));
  if (!fx.paper) return;
  for (let x = 0; x < 3; x += 1) for (let y = -3; y < 0; y += 1) canvas.set(hx + x, hy + y, paint('paper', 1, true));
  canvas.set(hx + (fx.paper === 2 ? 2 : 0), hy - 2, paint('paper', 3, true));
};

// The thought bubble's cloud, its puffs leading up to it from the head, and the
// barbell that lands in it.
const CLOUD = ['..#######..', '.#########.', '###########', '###########', '###########', '.#########.', '..#######..'];
// Where BoGa stands forward, at a lift's spot, the full cloud would cover its face.
const SMALL_CLOUD = ['..#####..', '.#######.', '#########', '#########', '#########', '.#######.', '..#####..'];
const BARBELL_MARK = ['#.....#', '#######', '#.....#'];

const stamp = (canvas: Canvas, rows: readonly string[], [left, top]: Point, cell: Cell) => {
  rows.forEach((row, dy) => [...row].forEach((char, dx) => {
    if (char === '#') canvas.set(left + dx, top + dy, cell);
  }));
};

/** The cloud, in front of the head and whole inside the frame, smaller where there is less room. */
const thoughtCloud = (hx: number) => {
  const front = hx + 5;
  if (front + CLOUD[0].length < N) return { rows: CLOUD, left: front, dots: [2, 5, 8] };
  return { rows: SMALL_CLOUD, left: Math.min(front, N - SMALL_CLOUD[0].length), dots: [2, 4, 6] };
};

/** The bubble sits up and in front of the head. */
const drawThought = (canvas: Canvas, hx: number, hy: number, { size, mark }: Thought) => {
  const paper = paint('paper', 1, true);
  canvas.set(hx + 4, hy - 1, paper);
  if (size === 1) return;
  if (size === 2) {
    canvas.disc(hx + 6, hy - 2, 0.9, paper);
    return;
  }
  const { rows, left, dots } = thoughtCloud(hx);
  const top = Math.max(0, hy - 5);
  stamp(canvas, rows, [left, top], paper);
  // The cloud and its outline are in front of the pushdown's cable, a thin overlay line.
  const inCloud = (x: number, y: number) => rows[y - top]?.[x - left] === '#';
  const behind = ({ x, y }: OverlayPixel) => inCloud(x, y) || NEIGHBOURS.some(([dx, dy]) => inCloud(x + dx, y + dy));
  canvas.overlay.splice(0, canvas.overlay.length, ...canvas.overlay.filter((pixel) => !behind(pixel)));
  const ink = paint('phone', 1, true);
  if (mark === 'barbell') stamp(canvas, BARBELL_MARK, [left + (rows[0].length - BARBELL_MARK[0].length) / 2, top + 2], ink);
  else for (const x of dots.slice(0, mark ?? 0)) canvas.set(left + x, top + 3, ink);
};

// ---- shading ----

const NEIGHBOURS: readonly Point[] = [[0, 1], [-1, 0], [1, 0], [0, -1]];

const litStep = (grid: Grid, x: number, y: number, cell: Cell): RampStep => {
  if (cell.fixed) return cell.l;
  const up = grid[y - 1]?.[x];
  const down = grid[y + 1]?.[x];
  const right = grid[y][x + 1];
  if (!up || up.m !== cell.m) return 0;
  if (!down || down.m !== cell.m || !right) return 2;
  return cell.l;
};

const outlineOf = (grid: Grid, x: number, y: number): Cell | null => {
  for (const [dx, dy] of NEIGHBOURS) {
    const neighbour = grid[y + dy]?.[x + dx];
    if (neighbour && neighbour.m !== 'floor') return { m: neighbour.m, l: 3, fixed: true };
  }
  return null;
};

/** Lights each body cell and outlines the silhouette in its neighbour's deep shade. */
export const shadeGrid = (grid: Grid): Grid =>
  grid.map((row, y) => row.map((cell, x) => (cell ? { ...cell, l: litStep(grid, x, y, cell) } : outlineOf(grid, x, y))));

/** Horizontal runs of one colour, so a frame draws as a few dozen rectangles. */
export const toRuns = (grid: Grid): PixelRun[] => {
  const runs: PixelRun[] = [];
  grid.forEach((row, y) => {
    let run: PixelRun | null = null;
    row.forEach((cell, x) => {
      if (run && cell && cell.m === run.m && cell.l === run.l) {
        run.w += 1;
        return;
      }
      run = cell ? { x, y, w: 1, m: cell.m, l: cell.l } : null;
      if (run) runs.push(run);
    });
  });
  return runs;
};

// ---- overlay effects ----

const drawEyes = (canvas: Painter, hx: number, ey: number, eyes: Effects['eyes']) => {
  if (eyes === 'x') {
    canvas.fx(hx + 1, ey, INK);
    canvas.fx(hx + 2, ey + 1, INK);
    canvas.fx(hx + 2, ey - 1, INK);
  } else if (eyes === 'closed' || eyes === 'flat') {
    canvas.fx(hx + 1, ey, '#2a1a1a');
    canvas.fx(hx + 2, ey, '#2a1a1a');
  } else if (eyes === 'wide') {
    canvas.fx(hx + 1, ey, '#ffffff');
    canvas.fx(hx + 2, ey, '#111111');
  } else {
    canvas.fx(hx + 1, ey, INK);
  }
};

const drawShades = (canvas: Painter, hx: number, ey: number, drop: number) => {
  const sy = ey - drop;
  for (let x = -1; x <= 3; x += 1) canvas.fx(hx + x, sy, '#0b0b0e');
  canvas.fx(hx + 2, sy + 1, '#0b0b0e');
  canvas.fx(hx + 3, sy + 1, '#0b0b0e');
  canvas.fx(hx + 2, sy, '#e9f1ff');
};

const MOUTHS: Readonly<Record<NonNullable<Effects['mouth']>, readonly (readonly [number, number, string])[]>> = {
  open: [[2, 1, '#3a1414'], [2, 2, '#3a1414']],
  grit: [[1, 1, '#f4f4f4'], [2, 1, '#f4f4f4']],
  smirk: [[2, 1, '#5a2a2a']],
};

const drawFace = (canvas: Painter, hx: number, hy: number, fx: Effects) => {
  if (fx.shades === undefined) drawEyes(canvas, hx, hy - 1, fx.eyes);
  else drawShades(canvas, hx, hy - 1, fx.shades);
  for (const [x, y, colour] of fx.mouth ? MOUTHS[fx.mouth] : []) canvas.fx(hx + x, hy + y, colour);
};

// The cigar turns with the face; its smoke rises from the tip whichever way that points.
const drawCigar = (canvas: Canvas, face: Painter, hx: number, hy: number, tick: number) => {
  face.fx(hx + 3, hy + 1, '#4a2a18');
  face.fx(hx + 4, hy + 1, '#6b3e22');
  face.fx(hx + 5, hy + 1, '#6b3e22');
  face.fx(hx + 6, hy + 1, tick % 4 < 2 ? '#ff6a3d' : '#ffb25c');
  const [tx, ty] = face.at(hx + 6, hy + 1);
  for (let puff = 0; puff < 3; puff += 1) {
    const age = (tick + puff * 5) % 15;
    canvas.fx(tx + Math.round(Math.sin(age * 0.7)), ty - 2 - age * 0.8, '#b9bfcc', Math.max(0, 0.7 - age * 0.05));
  }
};

const drawSweat = (canvas: Canvas, hx: number, hy: number, tick: number) => {
  for (let drop = 0; drop < 2; drop += 1) {
    const age = (tick + drop * 3) % 6;
    canvas.fx(hx - 2 - drop * 3 - age * 0.4, hy - 1 + age, SPRITE_EFFECT_COLOURS.sweat, 1 - age * 0.12);
  }
};

const SPARKLES: readonly Point[] = [[5, 4], [26, 6], [27, 16], [4, 13], [23, 2], [8, 22]];

const drawSparkles = (canvas: Canvas, tick: number) => {
  SPARKLES.forEach(([x, y], index) => {
    if ((tick + index) % 3 !== 0) return;
    canvas.fx(x, y, '#fff3b0');
    for (const [dx, dy] of NEIGHBOURS) canvas.fx(x + dx, y + dy, SPRITE_EFFECT_COLOURS.sparkle, 0.6);
  });
};

const drawGlyph = (canvas: Canvas, rows: readonly string[], at: Point, ink: { colour: string; alpha?: number }) => {
  rows.forEach((row, dy) => [...row].forEach((char, dx) => {
    if (char === '#') canvas.fx(at[0] + dx, at[1] + dy, ink.colour, ink.alpha ?? 1);
  }));
};

const QUESTION = ['.##.', '#..#', '..#.', '....', '..#.'];
const GHOST_TOP = ['..###..', '.#####.', '##.#.##', '#######', '#######', '#######'];
const SMALL_Z = ['###', '.#.', '###'];
const BIG_Z = ['####', '..#.', '.#..', '####'];

const drawGhost = (canvas: Canvas, hx: number, hy: number, fx: Effects & { tick: number }) => {
  if (!fx.ghost) return;
  const wobble = Math.round(Math.sin(fx.tick * 0.5));
  const gx = Math.round(fx.ghost.x ?? hx - 3) + wobble;
  const gy = Math.round(fx.ghost.y ?? hy - 4) + Math.round(fx.ghost.dy);
  const hem = fx.tick % 4 < 2 ? '#.#.#.#' : '.#.#.#.';
  drawGlyph(canvas, [...GHOST_TOP, hem], [gx, gy], { colour: '#dfe9ff', alpha: fx.ghost.alpha });
  canvas.fx(gx + 2, gy + 2, '#26304a', fx.ghost.alpha);
  canvas.fx(gx + 4, gy + 2, '#26304a', fx.ghost.alpha);
};

const drawFly = (canvas: Canvas, hx: number, hy: number, tick: number) => {
  const t = tick * 0.8;
  const x = hx - 1 + Math.round(5 * Math.cos(t));
  const y = hy - 5 + Math.round(2 * Math.sin(t * 2));
  canvas.fx(x, y, '#0a0a0c');
  canvas.fx(x, y - 1, '#9aa3b5', tick % 2 ? 0.9 : 0.3);
};

const drawChalk = (canvas: Canvas, pose: Pose, tick: number) => {
  for (let puff = 0; puff < 4; puff += 1) {
    const age = (tick + puff * 2) % 6;
    canvas.fx(pose.hand[0] - 1 + puff, pose.hand[1] - 2 - age, '#ffffff', Math.max(0, 0.8 - age * 0.14));
  }
};

// The Zs rise from above the sleeper's head, wherever it lies.
const drawZzz = (canvas: Canvas, [hx, hy]: Point, tick: number) => {
  for (let z = 0; z < 3; z += 1) {
    const age = (tick + z * 6) % 18;
    drawGlyph(canvas, age < 9 ? SMALL_Z : BIG_Z, [Math.round(hx) - 2 + Math.round(age * 0.25) + z, Math.round(hy - 11 - age * 0.7)], {
      colour: '#6f6a8a', alpha: Math.max(0, 1 - age / 18),
    });
  }
};

const drawFlash = (canvas: Canvas) => {
  for (let y = 0; y < N; y += 1) for (let x = 0; x < N; x += 1) canvas.fx(x, y, '#ffffff', 0.55);
};

/** The face turns with the head; sweat, the question mark, the fly and the ghost stay upright. */
const drawHeadEffects = (canvas: Canvas, face: Painter, hx: number, hy: number, fx: Effects & { tick: number }) => {
  drawFace(face, hx, hy, fx);
  if (fx.cigar) drawCigar(canvas, face, hx, hy, fx.tick);
  if (fx.sweat) drawSweat(canvas, hx, hy, fx.tick);
  if (fx.qmark) drawGlyph(canvas, QUESTION, [hx - 1, hy - 10], { colour: '#e9ecf3' });
  if (fx.fly !== undefined) drawFly(canvas, hx, hy, fx.fly);
  drawGhost(canvas, hx, hy, fx);
};

const drawSceneEffects = (canvas: Canvas, pose: Pose, fx: Effects & { tick: number }) => {
  if (fx.sparkle) drawSparkles(canvas, fx.tick);
  if (fx.chalk) drawChalk(canvas, pose, fx.tick);
  if (fx.zzz) drawZzz(canvas, pose.head, fx.tick);
  if (fx.flash) drawFlash(canvas);
};

// Row 30 is the ground: nothing sinks into it. A shoe's sole, a lying body or a
// ball resting on row 29 would otherwise spill a pixel into it. Row 30 keeps
// only the floor line, where it is shown, and elsewhere the outline under
// whatever rests on the ground, so the silhouette keeps its bottom edge.
const FLOOR_ROW = 30;
const FLOOR_LINE = { from: 3, to: 28 } as const;
const onFloorLine = (x: number, floor: boolean) => floor && x >= FLOOR_LINE.from && x <= FLOOR_LINE.to;
const keptOnGround = (cell: Cell | null, x: number, y: number, floor: boolean) =>
  cell !== null && y === FLOOR_ROW && (cell.m === 'floor' || !onFloorLine(x, floor));
const clearGround = (grid: Grid, look: SpriteLook): Grid =>
  grid.map((row, y) => (y < FLOOR_ROW ? row : row.map((cell, x) => (keptOnGround(cell, x, y, look.floor) ? cell : null))));
const drawGround = (canvas: Canvas, look: SpriteLook) => {
  for (let y = FLOOR_ROW; y < N; y += 1) canvas.grid[y].fill(null);
  if (look.floor) for (let x = FLOOR_LINE.from; x <= FLOOR_LINE.to; x += 1) canvas.set(x, FLOOR_ROW, paint('floor', 1, true));
};

const inside = (pixel: OverlayPixel) => pixel.x >= 0 && pixel.y >= 0 && pixel.x < N && pixel.y < N && pixel.alpha > 0;

export const drawPose = (source: Pose, fx: Effects & { tick: number }, look: SpriteLook): SpriteFrame => {
  // The Smith bar and the lifter's grip stay on the vertical guide under load.
  const pose = shaken(source, fx.scene === 'smith-incline' ? 0 : fx.shake ?? 0);
  const canvas = new Canvas();
  drawScene(canvas, pose, fx);
  if (fx.scene === 'arnold-press' || fx.scene === 'dumbbell-bench') drawFarPressArm(canvas, pose, fx);
  drawBody(canvas, pose, look);
  drawHeldEquipment(canvas, pose, fx);
  const hx = Math.round(pose.head[0]);
  const hy = Math.round(pose.head[1]);
  const face = headPainter(canvas, pose, hx, hy);
  drawHead(face, pose, fx, look);
  if (fx.armFront) {
    canvas.limb(pose.elb, pose.hand, 2, paint('skin'));
    canvas.disc(pose.hand[0], pose.hand[1], 1, paint('skin', 0, true));
  }
  drawProps(canvas, pose, fx, look);
  if (fx.balls) drawBalls(canvas, pose, fx.balls, fx.tick);
  if (fx.thought) drawThought(canvas, hx, hy, fx.thought);
  drawGround(canvas, look);
  const pixels = toRuns(clearGround(shadeGrid(canvas.grid), look));
  drawHeadEffects(canvas, face, hx, hy, fx);
  drawSceneEffects(canvas, pose, fx);
  return { pixels, overlay: canvas.overlay.filter(inside) };
};
