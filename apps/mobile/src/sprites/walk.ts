import { REST_STAND, Timeline, tweenFrames, type Effects, type Keyframe, type Point, type Pose } from './rig';

/**
 * Walking along a button. The cycle is computed, not keyed: each foot is
 * planted for half the cycle, sliding back under the hip exactly as far as the
 * sprite travels, then swings forward in an arc; the knee follows by two-bone
 * IK, so the legs keep their length and the planted foot never skates. The
 * sprite moves along the screen; the frames stay in place, facing right (a
 * view mirrors them to walk left).
 */

/**
 * How the arms move: the upper arm swings `swing` radians either side of
 * `raise` (forward of hanging), the forearm bent forward `bend` radians, and
 * `bendSwing` more as the arm comes forward.
 */
export type ArmStyle = { swing: number; raise: number; bend: number; bendSwing: number };

/**
 * A walk. `stride` is the units travelled per step (two steps a cycle of
 * `frames` frames). Each foot is planted for `duty` of the cycle: over half
 * walks (both feet down at once), under half runs (both off the ground).
 * The hip rises `bob` units from its lowest, at contact (`low: 'contact'`, a
 * walk) or mid-stance (`'mid'`, a run); `lean` tips the torso forward
 * (radians, back if negative); the head lags the bob by `headLag`. `heel`
 * strikes with the toe up and pushes off from the toe; `tiptoe` never puts the
 * heel down.
 */
export type Gait = {
  stride: number; frames: number; duty: number; lift: number;
  bob: number; low: 'contact' | 'mid'; lean: number; headLag: number;
  heel: boolean; tiptoe: boolean; arms: ArmStyle;
};

const BASE: Gait = {
  stride: 6, frames: 8, duty: 0.5, lift: 2.5, bob: 0.9, low: 'contact', lean: 0, headLag: 0,
  heel: false, tiptoe: false, arms: { swing: 0.55, raise: 0, bend: 0.9, bendSwing: 0 },
};

/** The first prototype, for comparison. */
export const PLAIN: Gait = BASE;
/** Heel-toe, a big bounce, the head a beat behind, loose swinging arms. */
export const BOUNCY: Gait = {
  ...BASE, duty: 0.6, lift: 3, bob: 1.6, lean: 0.08, headLag: 0.7, heel: true,
  arms: { swing: 0.75, raise: 0, bend: 0.6, bendSwing: 0.4 },
};
/** Quick short steps, leaning in, elbows at right angles pumping. */
export const POWER: Gait = {
  ...BASE, stride: 4.5, frames: 6, duty: 0.62, lift: 2, bob: 0.8, lean: 0.22, headLag: 0.3, heel: true,
  arms: { swing: 0.9, raise: 0.1, bend: 1.6, bendSwing: 0.2 },
};
/** Long slow steps, chest out and leaning back, big arm swing and a nod. */
export const STRUT: Gait = {
  ...BASE, stride: 7.5, frames: 10, duty: 0.62, lift: 3.5, bob: 1.3, lean: -0.12, headLag: 1, heel: true,
  arms: { swing: 1, raise: 0, bend: 0.4, bendSwing: 1 },
};
/** A jog: both feet leave the ground, lowest mid-stance, arms bent and pumping. */
export const JOG: Gait = {
  ...BASE, stride: 4.5, frames: 6, duty: 0.38, lift: 3.5, bob: 1.6, low: 'mid', lean: 0.18, headLag: 0.4,
  arms: { swing: 0.75, raise: 0, bend: 1.45, bendSwing: 0.15 },
};
/** A cartoon sneak: hunched, on tiptoe, huge high-kneed steps, hands up like paws. */
export const SNEAK: Gait = {
  ...BASE, stride: 9, frames: 12, duty: 0.55, lift: 5, bob: 1, lean: 0.35, tiptoe: true,
  arms: { swing: 0.25, raise: 0.55, bend: 1.6, bendSwing: 0 },
};
export const STROLL = BOUNCY;
export const SHUFFLE: Gait = { ...BOUNCY, stride: 3, lift: 1.4, bob: 0.8, headLag: 0.3, arms: { ...BOUNCY.arms, swing: 0.3 } };
export const PACE: Gait = { ...BOUNCY, stride: 5, lift: 2.2, bob: 1.1 };

/** Units the sprite moves along the floor each frame of the gait. */
export const travelPerFrame = ({ stride, frames }: Gait): number => (stride * 2) / frames;

const FLOOR_Y = 29;
const length = (a: Point, b: Point) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const THIGH = length(REST_STAND.hip, REST_STAND.knee);
const SHIN = length(REST_STAND.knee, REST_STAND.ankle);
const LEG = THIGH + SHIN - 0.05;
const TORSO = length(REST_STAND.hip, REST_STAND.neck);
const HEAD: Point = [REST_STAND.head[0] - REST_STAND.neck[0] + 0.5, REST_STAND.head[1] - REST_STAND.neck[1]];
const FOOT = REST_STAND.toe[0] - REST_STAND.ankle[0];
const HIP_LOW = REST_STAND.hip[1] + 0.8;

/** The knee between hip and ankle, bent forward (to the right), each bone its length. */
export const kneeFor = (hip: Point, ankle: Point): Point => {
  const reach = Math.min(length(hip, ankle), THIGH + SHIN - 0.01);
  const [ux, uy] = [(ankle[0] - hip[0]) / (length(hip, ankle) || 1), (ankle[1] - hip[1]) / (length(hip, ankle) || 1)];
  const along = (THIGH ** 2 - SHIN ** 2 + reach ** 2) / (2 * reach);
  const across = Math.sqrt(Math.max(0, THIGH ** 2 - along ** 2));
  const base: Point = [hip[0] + ux * along, hip[1] + uy * along];
  const a: Point = [base[0] - uy * across, base[1] + ux * across];
  const b: Point = [base[0] + uy * across, base[1] - ux * across];
  return a[0] >= b[0] ? a : b;
};

type Foot = { ankle: Point; toe: Point; planted: boolean };

/**
 * One foot at `phase` (0–1). Planted for the first `duty` of the cycle,
 * sliding back exactly as far as the sprite travels, so it never skates; then
 * it swings forward in an arc, toe down.
 */
const foot = (hipX: number, phase: number, gait: Gait): Foot => {
  const reach = travelPerFrame(gait) * gait.frames * gait.duty;
  if (phase < gait.duty) {
    const s = phase / gait.duty;
    const x = hipX + reach / 2 - reach * s;
    if (gait.tiptoe) return { ankle: [x, FLOOR_Y - 1.8], toe: [x + 2, FLOOR_Y], planted: true };
    if (gait.heel && s < 0.2) return { ankle: [x, FLOOR_Y], toe: [x + FOOT - 0.2, FLOOR_Y - 1.2 * (1 - s / 0.2)], planted: true };
    if (gait.heel && s > 0.65) {
      const rise = 2 * ((s - 0.65) / 0.35);
      return { ankle: [x, FLOOR_Y - rise], toe: [x + Math.sqrt(FOOT ** 2 - rise ** 2), FLOOR_Y], planted: true };
    }
    return { ankle: [x, FLOOR_Y], toe: [x + FOOT, FLOOR_Y], planted: true };
  }
  const s = (phase - gait.duty) / (1 - gait.duty);
  const x = hipX - reach / 2 + reach * (0.5 - Math.cos(Math.PI * s) / 2);
  // The heel tucks up early in the swing, so the knee drives forward.
  const y = FLOOR_Y - (gait.tiptoe ? 1.8 : 0) - gait.lift * Math.sin(Math.PI * Math.pow(s, 0.8));
  return { ankle: [x, y], toe: [x + FOOT - 0.6, Math.min(FLOOR_Y, y + 1.4)], planted: false };
};

/** How far the hip is above its lowest at `phase`, before the legs' reach limits it. */
const rise = (phase: number, gait: Gait) => {
  const lowest = gait.low === 'contact' ? 0 : gait.duty / 2;
  return (gait.bob * (1 - Math.cos(4 * Math.PI * (phase - lowest)))) / 2;
};

/** A planted foot keeps the hip low enough to reach it. */
const hipYFor = (phase: number, gait: Gait, hipX: number, feet: readonly Foot[]) =>
  feet.reduce((y, { ankle, planted }) => {
    const dx = ankle[0] - hipX;
    return planted ? Math.max(y, ankle[1] - Math.sqrt(Math.max(0, LEG ** 2 - dx ** 2))) : y;
  }, HIP_LOW - rise(phase, gait));

const turned = ([x, y]: Point, angle: number): Point => [x * Math.cos(angle) - y * Math.sin(angle), x * Math.sin(angle) + y * Math.cos(angle)];
const plus = (a: Point, b: Point): Point => [a[0] + b[0], a[1] + b[1]];

/** An arm at `s` of its swing (−1 back, 1 forward). */
const arm = (shoulder: Point, s: number, { swing, raise, bend, bendSwing }: ArmStyle, lean: number) => {
  const upper = raise + swing * s + lean;
  const elb: Point = [shoulder[0] + 5 * Math.sin(upper), shoulder[1] + 5 * Math.cos(upper)];
  const fore = upper + bend + bendSwing * Math.max(0, s);
  const hand: Point = [elb[0] + 4.2 * Math.sin(fore), elb[1] + 4.2 * Math.cos(fore)];
  return { elb, hand };
};

/** Frame `index` of the gait with the hip over `hipX`. */
export const walkPose = (index: number, gait: Gait, hipX: number = REST_STAND.hip[0]): Pose => {
  const phase = (index % gait.frames) / gait.frames;
  const near = foot(hipX, phase, gait);
  const far = foot(hipX, (phase + 0.5) % 1, gait);
  const hip: Point = [hipX, hipYFor(phase, gait, hipX, [near, far])];
  const neck = plus(hip, turned([0.5, -TORSO], gait.lean));
  // The head is a beat behind the body's rise and fall.
  const lag = gait.headLag * (rise(phase, gait) - rise(phase - 1 / gait.frames, gait));
  const head = plus(plus(neck, turned(HEAD, gait.lean * 0.6)), [0, lag]);
  // The near arm is furthest back as the near foot lands.
  const s = -Math.cos(2 * Math.PI * phase);
  const nearArm = arm(neck, s, gait.arms, gait.lean);
  const farArm = arm([neck[0] - 1, neck[1]], -s, gait.arms, gait.lean);
  return {
    head, neck, hip,
    knee: kneeFor(hip, near.ankle), ankle: near.ankle, toe: near.toe, ...nearArm,
    far: { knee: kneeFor(hip, far.ankle), ankle: far.ankle, toe: far.toe, elb: farArm.elb, hand: farArm.hand },
  };
};

const UPPER = ['head', 'neck', 'elb', 'hand'] as const;
const move = (point: Point, dx: number, dy: number): Point => [point[0] + dx, point[1] + dy];

/**
 * An idle clip's upper body on walking legs: the head, torso and arms (and
 * what they hold) from `upper`, carried along by the walk's hip.
 */
export const layered = (legs: Pose, upper: Pose): Pose => {
  const [dx, dy] = [legs.hip[0] - upper.hip[0], legs.hip[1] - upper.hip[1]];
  const pose: Pose = { ...upper, hip: legs.hip, knee: legs.knee, ankle: legs.ankle, toe: legs.toe };
  for (const joint of UPPER) pose[joint] = move(upper[joint], dx, dy);
  const far = { knee: legs.far?.knee, ankle: legs.far?.ankle, toe: legs.far?.toe } as NonNullable<Pose['far']>;
  if (upper.far?.elb) far.elb = move(upper.far.elb, dx, dy);
  if (upper.far?.hand) far.hand = move(upper.far.hand, dx, dy);
  return { ...pose, far };
};

/** A frame on screen: the keyframe, the sprite's hip along the button (units), and whether it is mirrored. */
export type WalkFrame = { keyframe: Keyframe; along: number; left: boolean };

const fxOf = (keyframe: Keyframe): Effects => {
  const fx: Effects & { tick?: number } = { ...keyframe.fx };
  delete fx.tick;
  return fx;
};

/**
 * Walks from `from` to `to` along the button (units), starting and ending
 * on `rest`'s legs. `upper` gives the upper body frame by frame (an idle
 * clip's looping part), or the walk swings its arms.
 */
export const walkBetween = (
  from: number, to: number, gait: Gait, hipX: number,
  upper?: (index: number) => Keyframe, rest: Pose = REST_STAND,
): WalkFrame[] => {
  const left = to < from;
  const steps = Math.max(1, Math.round(Math.abs(to - from) / travelPerFrame(gait) / (gait.frames / 2))) * (gait.frames / 2);
  const speed = (to - from) / steps;
  const pose = (index: number) => {
    const legs = walkPose(index, gait, hipX);
    return upper ? layered(legs, upper(index).pose) : legs;
  };
  const fx = (index: number) => (upper ? fxOf(upper(index)) : {});
  // Into the first stride and out of the last within the 3-pixel rule.
  const start = new Timeline().hold(rest, 0).to(pose(0), Math.max(2, tweenFrames(rest, pose(0))), fx(0)).frames;
  const end = new Timeline().hold(pose(steps), 0).to(rest, Math.max(2, tweenFrames(pose(steps), rest)), fx(steps)).frames;
  const walking = Array.from({ length: steps }, (_, index) => ({ pose: pose(index + 1), fx: { ...fx(index + 1), tick: index } }));
  return [
    ...start.map((keyframe) => ({ keyframe, along: from, left })),
    ...walking.map((keyframe, index) => ({ keyframe, along: from + speed * (index + 1), left })),
    ...end.map((keyframe) => ({ keyframe, along: to, left })),
  ];
};
