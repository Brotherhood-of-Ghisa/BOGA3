import type { SpriteAnimation } from './animations';
import { BENCH_GRIP, BENCH_LOCKOUT, BENCH_RACK, BENCH_SEATED } from './clips-bench';
import { ARNOLD_PRESS_LIFT } from './clips-arnold-press';
import { LEG_CURL_LIFT, LEG_EXTENSION_LIFT } from './clips-leg-machines';
import { INCLINE_DUMBBELL_LIFT, DUMBBELL_BENCH_LIFT, SMITH_INCLINE_LIFT } from './clips-press-variants';
import { DUMBBELL_PREACHER_LIFT, PREACHER_CURL_LIFT } from './clips-preacher-curl';
import { DIP_GRIP, DIP_STAND, DIP_TOP } from './clips-dips';
import { PU_HANG, PU_REACH, PU_UNDER } from './clips-pullup';
import { WP_HANG, WP_PLATE_FLOOR, WP_REACH, WP_UNDER } from './clips-weighted-pullup';
import { PD_STAND, PD_TOP } from './clips-pushdown';
import type { SeatedLift } from './clips-seated-lift';
import { ARNOLD_DUMBBELL_REST, FLOOR_DUMBBELL_REST, REST_STAND, Timeline, withoutPlate, tweenFrames, type Effects, type Keyframe, type Point, type Pose, type Scene } from './rig';

/**
 * Leaving and returning to equipment. A lift whose rep is not standing (lying
 * on the bench, hanging from the bar, at the cable, seated) reaches standing
 * through its exit and returns to the rep through its entry. Both are
 * authored key poses, not a tween between unrelated poses, so no limb passes
 * through the equipment; the equipment stays drawn throughout.
 *
 * - `path`: the exit's key poses, from the rep's start pose to standing at the
 *   lift's `spot`. The entry is the same path walked back unless `entry` gives
 *   its own, from standing to the rep's start pose.
 * - `spot`: where the character stands, as a shift of the standing clips, and
 *   what it leaves on the equipment (the racked bar, the cable handle).
 * - A step's `fx` holds from that pose on (dumbbells set down, the machine arm
 *   at rest), so the contact holds until the authored release; walked back,
 *   it holds until that pose is reached again (picked up).
 * - Each move takes the frames the 3-pixel rule needs (`tweenFrames`), or
 *   the step's `frames` if more.
 */

// `fx` applies from this pose on (a release); `frames` slows the move to it.
export type ExitStep = { pose: Pose; fx?: Effects; hold?: number; frames?: number };

export type LiftExit = {
  scene: Scene;
  path: readonly ExitStep[];
  entry?: readonly ExitStep[];
  spot: { dx: number; parked: Pick<Pose, 'plate' | 'handle'>; fx: Effects };
};

const shift = (point: Point, dx: number): Point => [point[0] + dx, point[1]];

/** A standing pose moved `dx` along the floor; a plate or handle stays where it is. */
export const shiftPose = (pose: Pose, dx: number): Pose => ({
  ...pose,
  head: shift(pose.head, dx), neck: shift(pose.neck, dx), hip: shift(pose.hip, dx), knee: shift(pose.knee, dx),
  ankle: shift(pose.ankle, dx), toe: shift(pose.toe, dx), elb: shift(pose.elb, dx), hand: shift(pose.hand, dx),
  ...(pose.far ? { far: Object.fromEntries(Object.entries(pose.far).map(([joint, point]) => [joint, shift(point, dx)])) } : {}),
});

const parkedPose = (pose: Pose, parked: LiftExit['spot']['parked']): Pose => {
  const rest: Pose = { ...pose };
  delete rest.plate;
  delete rest.handle;
  return { ...rest, ...parked };
};

/** The standing pose at a lift's spot, with what it left on the equipment. */
export const standingAt = (spot: LiftExit['spot'], pose: Pose = REST_STAND): Pose =>
  parkedPose(shiftPose(pose, spot.dx), spot.parked);

/** Leaning forward on the seat, hands on the knees, about to stand. */
const rising = (seated: Pose): Pose => {
  const neck: Point = [seated.knee[0] - 3, seated.hip[1] - 6];
  const hand: Point = [seated.knee[0], seated.knee[1] - 1];
  return {
    ...seated, neck, hand,
    head: [seated.knee[0] - 1, seated.hip[1] - 10],
    // Elbows out, halfway down the arm.
    elb: [(neck[0] + hand[0]) / 2 + 1, (neck[1] + hand[1]) / 2],
  };
};

// ---- bench: re-rack, sit up, stand up in front of the bench ----

const BENCH_SPOT = { dx: 3, parked: { plate: BENCH_RACK.plate }, fx: {} };
const BENCH: LiftExit = {
  scene: 'bench',
  path: [
    { pose: BENCH_LOCKOUT }, { pose: BENCH_GRIP }, { pose: BENCH_RACK, hold: 2 },
    { pose: BENCH_SEATED, hold: 2 }, { pose: rising(BENCH_SEATED) }, { pose: standingAt(BENCH_SPOT) },
  ],
  spot: BENCH_SPOT,
};

// ---- pull-up: drop from the bar and step back from it ----

const PULLUP_SPOT = { dx: -5, parked: {}, fx: {} };
const PULLUP: LiftExit = {
  scene: 'pullup',
  path: [{ pose: PU_HANG }, { pose: PU_REACH }, { pose: PU_UNDER, hold: 1 }, { pose: standingAt(PULLUP_SPOT) }],
  spot: PULLUP_SPOT,
};

// ---- weighted pull-up: drop from the bar, leave the plate on the floor, step back ----

const WEIGHTED_PULLUP_SPOT = { dx: -5, parked: { plate: WP_PLATE_FLOOR }, fx: {} };
const WEIGHTED_PULLUP: LiftExit = {
  scene: 'weighted-pullup',
  path: [{ pose: WP_HANG }, { pose: WP_REACH }, { pose: WP_UNDER, hold: 1 }, { pose: standingAt(WEIGHTED_PULLUP_SPOT) }],
  spot: WEIGHTED_PULLUP_SPOT,
};

// ---- parallel dips: step down from support and step back from the bars ----

const DIPS_SPOT = { dx: -5, parked: {}, fx: {} };
const DIPS: LiftExit = {
  scene: 'dip-bars',
  path: [{ pose: DIP_TOP }, { pose: DIP_GRIP }, { pose: DIP_STAND, hold: 1 }, { pose: standingAt(DIPS_SPOT) }],
  spot: DIPS_SPOT,
};

// ---- pushdown: let the handle go back up to the pulley ----

const HANDLE_REST = PD_STAND.handle!;
const CABLE_SPOT = { dx: 0, parked: { handle: HANDLE_REST }, fx: {} };
// Reaching up for the handle under the pulley.
const PD_REACH: Pose = { ...PD_STAND, elb: [18, 8.5], hand: HANDLE_REST, handle: HANDLE_REST };
const CABLE = (scene: Scene): LiftExit => ({
  scene,
  path: [{ pose: PD_TOP }, { pose: { ...PD_STAND, hand: [16, 16] } }, { pose: standingAt(CABLE_SPOT) }],
  entry: [{ pose: standingAt(CABLE_SPOT) }, { pose: PD_REACH, hold: 1 }, { pose: PD_TOP }],
  spot: CABLE_SPOT,
});

// ---- seated: let go, lean forward, stand up beside the seat ----

type SeatedExit = { release?: Effects; rest?: Pose; feet?: Pose };

/** Let go at the rep's start pose (the weight stays on the pad, the machine arm rests), sit back, stand up. */
const seatedExit = ({ scene, start }: SeatedLift, spot: LiftExit['spot'], { release = {}, rest, feet }: SeatedExit = {}): LiftExit => {
  const sat = feet ?? rest ?? start;
  return {
    scene,
    path: [
      { pose: start, fx: release }, ...(rest ? [{ pose: rest, hold: 2 }] : []), ...(feet ? [{ pose: feet, hold: 1 }] : []),
      { pose: rising(sat) }, { pose: standingAt(spot) },
    ],
    spot: { ...spot, fx: { ...spot.fx, ...release } },
  };
};

// Squatting to the floor, the hand at `at`: the torso goes down, the arms keep their length.
export const floorReach = ([x, y]: Point): Pose => ({
  head: [x, y - 13], neck: [x - 3, y - 9], hip: [x - 7, 26], knee: [x - 2, 24.5], ankle: [x - 4, 29], toe: [x - 1, 29],
  elb: [x - 1.3, y - 4], hand: [x, y],
});

// Standing with a dumbbell in each hand, arms down.
const carrying = (dx: number): Pose => shiftPose({ ...REST_STAND, elb: [13, 14], hand: [14, 18] }, dx);

/** Dumbbells to the lap, stand up holding them, squat to set them on the floor, stand. */
const dumbbellExit = ({ scene, start }: SeatedLift, lap: Pose, floor: Point, spot: LiftExit['spot']): LiftExit => ({
  scene,
  path: [
    { pose: start }, { pose: lap, hold: 1 }, { pose: rising(lap) }, { pose: carrying(spot.dx), hold: 1 },
    { pose: floorReach(floor), fx: { dumbbellsDown: true }, hold: 2 }, { pose: standingAt(spot) },
  ],
  spot: { ...spot, fx: { dumbbellsDown: true } },
});

// Out of the leg machine: the feet down on the floor in front of the seat.
const feetDown = (pose: Pose): Pose => ({ ...pose, knee: [17.5, 23], ankle: [18, 29], toe: [21, 29] });

// The bar (or dumbbell) is left resting on the preacher pad's ledge, where the rep starts.
const PREACHER_SPOT = { dx: -4, parked: { plate: PREACHER_CURL_LIFT.start.plate }, fx: {} };
const PREACHER_REST: Pose = { ...withoutPlate(PREACHER_CURL_LIFT.rest), plate: PREACHER_CURL_LIFT.start.plate };
const MACHINE_SPOT = { dx: 2, parked: {}, fx: { parked: true } };
const DUMBBELL_SPOT = { dx: 3, parked: {}, fx: {} };
const INCLINE_SPOT = { dx: 4, parked: { plate: SMITH_INCLINE_LIFT.rest.plate }, fx: {} };

export const LIFT_EXITS: Readonly<Partial<Record<SpriteAnimation, LiftExit>>> = {
  bench: BENCH,
  pullup: PULLUP,
  'weighted-pullup': WEIGHTED_PULLUP,
  'parallel-dips': DIPS,
  pushdown: CABLE('cable'),
  'triceps-pushdown-v-bar': CABLE('v-bar-cable'),
  'preacher-curl': seatedExit(PREACHER_CURL_LIFT, PREACHER_SPOT, { rest: PREACHER_REST }),
  'dumbbell-preacher-curl': seatedExit(DUMBBELL_PREACHER_LIFT, { ...PREACHER_SPOT, parked: {} }, {
    release: { parked: true }, rest: DUMBBELL_PREACHER_LIFT.rest,
  }),
  'seated-leg-curl-machine': seatedExit(LEG_CURL_LIFT, MACHINE_SPOT, { release: { parked: true }, feet: feetDown(LEG_CURL_LIFT.rest) }),
  'seated-leg-extension-machine': seatedExit(LEG_EXTENSION_LIFT, MACHINE_SPOT, {
    release: { parked: true }, feet: feetDown(LEG_EXTENSION_LIFT.rest),
  }),
  'dumbbell-arnold-press': dumbbellExit(ARNOLD_PRESS_LIFT, ARNOLD_PRESS_LIFT.rest, ARNOLD_DUMBBELL_REST, DUMBBELL_SPOT),
  'incline-dumbbell-bench-press': dumbbellExit(INCLINE_DUMBBELL_LIFT, INCLINE_DUMBBELL_LIFT.rest, FLOOR_DUMBBELL_REST, DUMBBELL_SPOT),
  'dumbbell-bench-press': dumbbellExit(DUMBBELL_BENCH_LIFT, DUMBBELL_BENCH_LIFT.rest, FLOOR_DUMBBELL_REST, DUMBBELL_SPOT),
  'smith-incline-bench-press-60': seatedExit(SMITH_INCLINE_LIFT, INCLINE_SPOT, { rest: SMITH_INCLINE_LIFT.rest }),
};

/** The effects in force after each step of a forward walk. */
const effectsAfter = (steps: readonly ExitStep[]): Effects[] => {
  const after: Effects[] = [];
  steps.forEach((step, index) => after.push({ ...(after[index - 1] ?? {}), ...step.fx }));
  return after;
};

const moveFrames = (from: ExitStep, to: ExitStep) => Math.max(tweenFrames(from.pose, to.pose), to.frames ?? 0);

/** Walks `steps` forward from the first pose (which is on screen already, so not repeated). */
const walk = (scene: Scene, steps: readonly ExitStep[]): Keyframe[] => {
  const after = effectsAfter(steps);
  const timeline = new Timeline({ scene }).hold(steps[0].pose, steps[0].hold ?? 0, after[0]);
  steps.slice(1).forEach((step, index) => {
    timeline.to(step.pose, moveFrames(steps[index], step), after[index]).hold(step.pose, step.hold ?? 0, after[index + 1]);
  });
  return timeline.frames;
};

/** Walks the exit's path back: each move and hold carries the effects in force before it on the way out. */
const walkBack = (scene: Scene, steps: readonly ExitStep[]): Keyframe[] => {
  const after = effectsAfter(steps);
  const last = steps.length - 1;
  const timeline = new Timeline({ scene }).hold(steps[last].pose, 0);
  for (let index = last - 1; index >= 0; index -= 1) {
    timeline.to(steps[index].pose, moveFrames(steps[index + 1], steps[index]), after[index])
      .hold(steps[index].pose, steps[index].hold ?? 0, after[index - 1] ?? {});
  }
  return timeline.frames;
};

/** Marks each frame with how far off the equipment it is: `rising` up to 1, else down to 0. */
const progress = (frames: Keyframe[], rising: boolean): Keyframe[] => frames.map((frame, index) => {
  const done = (index + 1) / frames.length;
  return { ...frame, off: rising ? done : 1 - done, transit: rising ? 'exit' : 'entry' };
});

const exitCache = new WeakMap<LiftExit, Keyframe[]>();
const entryCache = new WeakMap<LiftExit, Keyframe[]>();

const cached = (cache: WeakMap<LiftExit, Keyframe[]>, exit: LiftExit, build: () => Keyframe[]) => {
  const frames = cache.get(exit) ?? build();
  cache.set(exit, frames);
  return frames;
};

/** The exit's frames, after the rep's start pose through to standing at the spot. */
export const exitFrames = (exit: LiftExit): Keyframe[] => cached(exitCache, exit, () => progress(walk(exit.scene, exit.path), true));

/** The entry's frames, after standing at the spot through to the rep's start pose. */
export const entryFrames = (exit: LiftExit): Keyframe[] => cached(entryCache, exit, () =>
  progress(exit.entry ? walk(exit.scene, exit.entry) : walkBack(exit.scene, exit.path), false));

/** A standing keyframe (an idle clip, a reaction, asleep) played at the lift's spot, its equipment still drawn. */
export const atSpot = (exit: LiftExit, keyframe: Keyframe): Keyframe => ({
  pose: parkedPose(shiftPose(keyframe.pose, exit.spot.dx), exit.spot.parked),
  fx: { ...keyframe.fx, ...exit.spot.fx, scene: exit.scene },
  off: 1,
});

const placedCache = new WeakMap<readonly Keyframe[], Map<LiftExit, Keyframe[]>>();

/** A standing clip's keyframes at the lift's spot; the same objects each time, so each is drawn once. */
export const placedAtSpot = (exit: LiftExit, keyframes: readonly Keyframe[]): Keyframe[] => {
  const byExit = placedCache.get(keyframes) ?? new Map<LiftExit, Keyframe[]>();
  placedCache.set(keyframes, byExit);
  const placed = byExit.get(exit) ?? keyframes.map((keyframe) => atSpot(exit, keyframe));
  byExit.set(exit, placed);
  return placed;
};

/** The exit of the lift drawn in `scene`, if it is one that leaves its equipment. */
export const exitForScene = (scene: Scene | undefined): LiftExit | undefined =>
  scene === undefined ? undefined : Object.values(LIFT_EXITS).find((exit) => exit.scene === scene);
