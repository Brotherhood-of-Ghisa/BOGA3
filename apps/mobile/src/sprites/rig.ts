/**
 * The character's rig: ten joints in a 32×32 side view facing right, floor at
 * y = 30. A pose places the joints (and, optionally, the near plate as
 * `[x, y, radius]`); animations are timelines of poses tweened by easing.
 */

export type Point = readonly [number, number];

export type Pose = {
  head: Point;
  neck: Point;
  hip: Point;
  knee: Point;
  ankle: Point;
  toe: Point;
  elb: Point;
  hand: Point;
  plate?: readonly [number, number, number];
  // The cable's handle, on the pushdown's stack.
  handle?: Point;
  // Hand or forearm support on a fixed arc or the floor. Bridges release it gradually.
  support?: number;
  // Quarter turns for floor poses, a half turn for a handstand.
  face?: 'up' | 'down' | 'inverted';
  // The far limbs where they move on their own. A far leg joint left out is the
  // near one a pixel behind; the far arm is drawn only when it is given.
  far?: Partial<Record<FarJoint, Point>>;
};

export type FarJoint = 'knee' | 'ankle' | 'toe' | 'elb' | 'hand';
export const FAR_JOINTS: readonly FarJoint[] = ['knee', 'ankle', 'toe', 'elb', 'hand'];

export type Effects = {
  cartwheel?: boolean;
  gold?: boolean;
  medal?: boolean;
  mirror?: boolean;
  prop?: 'bell' | 'plates' | 'dumbbells' | 'landmine' | 'rope';
  flash?: boolean;
  // A number slides the shades down from that many px above the eyes.
  shades?: number;
  cigar?: boolean;
  sparkle?: boolean;
  red?: boolean;
  eyes?: 'dot' | 'flat' | 'closed' | 'wide' | 'x';
  mouth?: 'open' | 'grit' | 'smirk';
  sweat?: boolean;
  shake?: number;
  phone?: boolean;
  paper?: 1 | 2;
  qmark?: boolean;
  fly?: number;
  chalk?: boolean;
  zzz?: boolean;
  thought?: Thought;
  balls?: readonly Ball[];
  // The forearm and hand in front of the head (scratching it).
  armFront?: boolean;
  ghost?: { dy: number; alpha: number; x?: number; y?: number };
  dumbbellsDown?: boolean;
  // A leg machine's arm at rest, its pad where the legs left it.
  parked?: boolean;
  // Scenery drawn behind the character.
  scene?: Scene;
  // The equipment (scenery and what rests on it) this many units down through
  // the floor, a negative number popping above it; `dust` puffs where it
  // crosses the floor, from 0 (none) through 1 (settled).
  sink?: number;
  dust?: number;
  // A puff of smoke at a unit point, `t` from 0 (none) through 1 (cleared).
  poof?: { x: number; y: number; t: number };
};

// A thought bubble beside the head: a puff (1), two (2), or the cloud (3) with
// one to three dots or a barbell in it.
export type Thought = { size: 1 | 2 | 3; mark?: 1 | 2 | 3 | 'barbell' };

// A ball in the air or in the hand: `dx` px in front of the hip, so it goes
// wherever the character stands, at height `y`.
export type Ball = readonly [dx: number, y: number, kind: 'football' | 'accent' | 'gold' | 'white'];

export type LegMachineScene = 'leg-curl' | 'leg-extension';
export type SeatedScene = 'preacher' | LegMachineScene | 'arnold-press' | 'dumbbell-preacher' | 'dumbbell-bench' | 'incline-dumbbells' | 'smith-incline';
export type Scene = 'bench' | 'pullup' | 'weighted-pullup' | 'dip-bars' | 'cable' | 'v-bar-cable' | SeatedScene;

export const FLOOR_DUMBBELL_REST: Point = [25, 28];
export const ARNOLD_DUMBBELL_REST: Point = [23, 27];
// The preacher pad's ledge, where the rep starts and a curl is left resting.
export const PREACHER_LEDGE: Point = [21, 21];

// `off`: how far along leaving its equipment a lift's frame is, from 0 (on it)
// to 1 (standing at the lift's spot, `exits.ts`); none is on it. `transit`
// marks a frame of an exit or an entry.
export type Keyframe = {
  pose: Pose; fx: Effects & { tick: number }; off?: number; transit?: 'exit' | 'entry';
  // Fraction of the exercise view during a turn into or out of a free-standing rep.
  viewWeight?: number;
};

export const lerp = (from: number, to: number, t: number) => from + (to - from) * t;
export const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
export const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);

const lerpPoint = (from: Point, to: Point, t: number): Point => [lerp(from[0], to[0], t), lerp(from[1], to[1], t)];

const JOINTS = ['head', 'neck', 'hip', 'knee', 'ankle', 'toe', 'elb', 'hand'] as const;

const mixPlate = (from: Pose['plate'], to: Pose['plate'], t: number): Pose['plate'] => {
  const a = from ?? to;
  const b = to ?? from;
  if (!a || !b) return undefined;
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
};

const mixHandle = (from: Point | undefined, to: Point | undefined, t: number): Point | undefined => {
  const a = from ?? to;
  const b = to ?? from;
  return a && b ? lerpPoint(a, b, t) : undefined;
};

/** Where a far joint is: its own place, or a pixel behind the near one. */
export const farPoint = (pose: Pose, joint: FarJoint): Point => pose.far?.[joint] ?? [pose[joint][0] - 1, pose[joint][1]];

/** The far joints either pose places, so a far limb moves to and from the near one. */
const movingFar = (from: Pose, to: Pose) => FAR_JOINTS.filter((joint) => from.far?.[joint] || to.far?.[joint]);

const mixFar = (from: Pose, to: Pose, t: number): Pose['far'] => {
  if (t >= 1) return to.far;
  const joints = movingFar(from, to);
  return joints.length ? Object.fromEntries(joints.map((joint) => [joint, lerpPoint(farPoint(from, joint), farPoint(to, joint), t)])) : undefined;
};

/**
 * The pose `t` of the way from `from` to `to`; a plate or handle only one side
 * has stays put, and the head turns at the halfway point.
 */
export const mixPose = (from: Pose, to: Pose, t: number): Pose => {
  const pose = { ...from };
  for (const joint of JOINTS) pose[joint] = lerpPoint(from[joint], to[joint], t);
  const support = lerp(from.support ?? 0, to.support ?? 0, t);
  if (support > 0) pose.support = support;
  else delete pose.support;
  const plate = mixPlate(from.plate, to.plate, t);
  if (plate) pose.plate = plate;
  else delete pose.plate;
  const handle = mixHandle(from.handle, to.handle, t);
  if (handle) pose.handle = handle;
  else delete pose.handle;
  const far = mixFar(from, to, t);
  if (far) pose.far = far;
  else delete pose.far;
  // The head turns over at the halfway point.
  const face = t < 0.5 ? from.face : to.face;
  if (face) pose.face = face;
  else delete pose.face;
  return pose;
};

export const withoutPlate = (pose: Pose): Pose => {
  const rest = { ...pose };
  delete rest.plate;
  return rest;
};

type EffectsAt = Effects | ((index: number, count: number) => Effects);

/**
 * A timeline builder: `hold` repeats a pose; `to` tweens from the last pose to
 * a new one. `base` effects (scenery) apply to every frame.
 */
export class Timeline {
  readonly frames: Keyframe[] = [];
  private current: Pose | null = null;

  constructor(private readonly base: Effects = {}) {}

  hold(pose: Pose, count: number, fx: EffectsAt = {}): this {
    for (let index = 0; index < count; index += 1) this.push(pose, fx, index, count);
    this.current = pose;
    return this;
  }

  to(pose: Pose, count: number, fx: EffectsAt = {}, ease: (t: number) => number = easeInOut): this {
    const from = this.current ?? pose;
    for (let index = 1; index <= count; index += 1) this.push(mixPose(from, pose, ease(index / count)), fx, index - 1, count);
    this.current = pose;
    return this;
  }

  private push(pose: Pose, fx: EffectsAt, index: number, count: number) {
    const effects = typeof fx === 'function' ? fx(index, count) : fx;
    this.frames.push({ pose, fx: { ...this.base, ...effects, tick: this.frames.length } });
  }
}

// ---- the poses ----

export const STAND: Pose = {
  head: [15, 5], neck: [14, 10], hip: [14, 18], knee: [15, 23], ankle: [14, 29], toe: [17, 29],
  elb: [10, 14], hand: [12, 10], plate: [11, 10, 3.5],
};
export const BOTTOM: Pose = {
  head: [20, 15], neck: [18, 18], hip: [12, 24], knee: [18, 24], ankle: [14, 29], toe: [17, 29],
  elb: [15, 21], hand: [17, 17], plate: [15, 17, 3.5],
};
export const SIT: Pose = {
  head: [15, 15], neck: [14, 19], hip: [11, 27], knee: [17, 25], ankle: [20, 29], toe: [23, 29],
  elb: [17, 22], hand: [19, 24], plate: [7, 26, 3.5],
};
// On the floor the character keeps facing right: sitting, the legs reach out
// in front (right); lying, it has fallen back, head behind (left), face up,
// knees up in front.
const LYING: Pose = {
  head: [8, 27], neck: [11, 28], hip: [18, 28], knee: [22, 25], ankle: [24, 29], toe: [27, 29],
  elb: [14, 28], hand: [17, 27], face: 'up',
};
// Flat on the back under the bar, the plate on the chest.
export const PINNED: Pose = { ...LYING, elb: [11, 24], hand: [15, 24], plate: [15, 24, 3.5] };
export const SELFIE: Pose = { ...STAND, elb: [17, 13], hand: [20, 9] };
export const READING: Pose = { ...STAND, elb: [17, 14], hand: [20, 12] };
export const QUARTER: Pose = mixPose(STAND, BOTTOM, 0.3);
export const LOOK_AROUND: Pose = { ...STAND, head: [16, 5] };

// Resting between sets: the bar is back in the rack.
export const REST_STAND: Pose = withoutPlate(STAND);
export const REST_PHONE: Pose = { ...REST_STAND, elb: [16, 15], hand: [18, 13], head: [15, 6] };
export const REST_CHALK: Pose = { ...REST_STAND, elb: [17, 15], hand: [18, 13] };
export const REST_CHALK_LOW: Pose = { ...REST_STAND, elb: [16, 16], hand: [18, 15] };
export const REST_WATCH: Pose = { ...REST_STAND, elb: [18, 12], hand: [17, 9] };
export const REST_TAP: Pose = { ...REST_STAND, toe: [17, 27] };
export const REST_ASLEEP: Pose = LYING;

// Waypoints a bridge passes through between standing and lying on the floor
// (`routine.ts`): a crouch, hands on the knees, then sitting on the floor
// with the knees up in front, leaning back on a hand behind.
export const CROUCH: Pose = {
  head: [18, 13], neck: [16, 17], hip: [12, 22], knee: [17, 23], ankle: [14, 29], toe: [17, 29],
  elb: [15, 19], hand: [17, 22],
};
export const FLOOR_SIT: Pose = {
  head: [12, 18], neck: [13, 22], hip: [14, 28], knee: [18, 24], ankle: [21, 29], toe: [24, 29],
  elb: [10, 26], hand: [7, 29],
};

const distance = (from: readonly number[], to: readonly number[]) => Math.hypot(to[0] - from[0], to[1] - from[1]);

/**
 * The step check: the farthest any joint (near or far), the plate or the cable handle moves
 * from one keyframe's pose to the next, in sprite pixels. A plate or handle
 * only one pose has is picked up or set down, not moved, so it is not measured.
 */
export const poseStep = (from: Pose, to: Pose): number => {
  let step = 0;
  for (const joint of JOINTS) step = Math.max(step, distance(from[joint], to[joint]));
  if (from.plate && to.plate) step = Math.max(step, distance(from.plate, to.plate));
  if (from.handle && to.handle) step = Math.max(step, distance(from.handle, to.handle));
  for (const joint of movingFar(from, to)) step = Math.max(step, distance(farPoint(from, joint), farPoint(to, joint)));
  return step;
};

// The 3-pixel rule: no joint, plate or cable handle moves farther between
// consecutive frames of a bridge, an exit or an entry.
export const MAX_STEP_PX = 3;
export const MIN_BRIDGE_FRAMES = 2;

/** The farthest any joint moves between consecutive frames of a `count`-frame tween. */
const tweenStep = (from: Pose, to: Pose, count: number): number => {
  const frames = new Timeline().hold(from, 1).to(to, count).frames;
  return frames.slice(1).reduce((step, frame, index) => Math.max(step, poseStep(frames[index].pose, frame.pose)), 0);
};

/** How many frames a tween from `from` to `to` needs so nothing moves more than `MAX_STEP_PX` a frame. */
export const tweenFrames = (from: Pose, to: Pose): number => {
  if (poseStep(from, to) === 0) return 0;
  let count = MIN_BRIDGE_FRAMES;
  while (tweenStep(from, to, count) > MAX_STEP_PX) count += 1;
  return count;
};
