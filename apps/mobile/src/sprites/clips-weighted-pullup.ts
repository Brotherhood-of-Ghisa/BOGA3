import { DL_FLAT, DL_SAT } from './clips-deadlift';
import { flattenedFx, grinding, shake, type LiftClips } from './lift-clips';
import { easeOut, mixPose, READING, SELFIE, STAND, Timeline, withoutPlate, type Point, type Pose } from './rig';

/**
 * Weighted pull-ups: a pull-up bar overhead with a dip-belt plate hanging
 * between the legs. When standing back, the plate rests on the floor under the
 * bar.
 */

const BACK = -5;
const moved = (point: Point): Point => [point[0] + BACK, point[1]];
const stepBack = (pose: Pose): Pose => ({
  head: moved(pose.head), neck: moved(pose.neck), hip: moved(pose.hip), knee: moved(pose.knee),
  ankle: moved(pose.ankle), toe: moved(pose.toe), elb: moved(pose.elb), hand: moved(pose.hand),
});

// The plate resting on the floor under the bar when BoGa is off the bar.
export const WP_PLATE_FLOOR: readonly [number, number, number] = [17, 26.5, 2.5];

// Standing back from the bar, clear of it and the parked plate.
export const WP_UNDER: Pose = { ...stepBack({ ...STAND, elb: [13, 14], hand: [14, 18] }), plate: WP_PLATE_FLOOR };
export const WP_LOOK: Pose = { ...WP_UNDER, head: [WP_UNDER.head[0], 4.5] };
export const WP_READING: Pose = { ...stepBack(READING), plate: WP_PLATE_FLOOR };
export const WP_SELFIE: Pose = { ...stepBack(SELFIE), plate: WP_PLATE_FLOOR };

// Stepping under the bar, hands gripping it, plate ready between the feet.
export const WP_REACH: Pose = {
  head: [14, 10], neck: [14.5, 15], hip: [14, 22], knee: [16.5, 25.5], ankle: [14, 29], toe: [17, 29],
  elb: [17, 10.5], hand: [18, 6], plate: WP_PLATE_FLOOR,
};

// Dead hang: knees bent high, plate hanging on a dip-belt chain between and below the knees.
export const WP_HANG: Pose = {
  head: [15, 9.5], neck: [15.5, 14], hip: [14.5, 20.5], knee: [17, 23.5], ankle: [13, 25], toe: [11, 26],
  elb: [17.5, 10], hand: [18, 6],
  far: { knee: [15.5, 24], ankle: [11.5, 25.5], toe: [9.5, 26.5] },
  plate: [17, 26.5, 2.5],
};

// Chin over the bar, elbows down, plate lifted cleanly on its chain between the legs.
export const WP_TOP: Pose = {
  head: [15, 4], neck: [15, 9], hip: [14, 15.5], knee: [16.5, 18.5], ankle: [12.5, 20], toe: [10.5, 21],
  elb: [19.5, 10.5], hand: [18, 6],
  far: { knee: [15, 19], ankle: [11, 20.5], toe: [9, 21.5] },
  plate: [16.5, 21.5, 2.5],
};

export const WP_MID: Pose = mixPose(WP_HANG, WP_TOP, 0.45);
export const WP_STRAIN: Pose = mixPose(WP_HANG, WP_TOP, 0.12);

// Grip slips: hands off the bar, dropping with the plate hitting the floor.
export const WP_SLIP: Pose = {
  head: [12, 11], neck: [12.5, 16], hip: [13, 23], knee: [16, 25], ankle: [15, 29], toe: [18, 29],
  elb: [15, 11], hand: [17, 8], plate: WP_PLATE_FLOOR,
};
export const WP_SAT: Pose = { ...withoutPlate(DL_SAT), plate: WP_PLATE_FLOOR };
export const WP_FLAT: Pose = { ...withoutPlate(DL_FLAT), plate: WP_PLATE_FLOOR };

const weightedPullup = () => new Timeline({ scene: 'weighted-pullup' });
const mount = (timeline: Timeline, fx = {}) => timeline.to(WP_REACH, 3, fx).to(WP_HANG, 3, fx);
const dismount = (timeline: Timeline, fx = {}) => timeline.to(WP_REACH, 3, fx).to(WP_UNDER, 3, fx);
const pull = (timeline: Timeline, count: number) => timeline.to(WP_TOP, count).to(WP_HANG, count);
const ghostAt = { x: 8, y: 12 };

const pr = () => mount(weightedPullup().hold(WP_UNDER, 2)).hold(WP_HANG, 2)
  .to(WP_MID, 5).to(WP_TOP, 3, {}, easeOut)
  .hold(WP_TOP, 1, { gold: true, flash: true })
  .hold(WP_TOP, 5, (index) => ({ gold: true, shades: 4 - index, sparkle: true }))
  .hold(WP_TOP, 3, { gold: true, shades: 0, sparkle: true, mouth: 'smirk' })
  .hold(WP_TOP, 22, { gold: true, shades: 0, sparkle: true, cigar: true }).frames;

const above = () => dismount(pull(pull(mount(weightedPullup().hold(WP_UNDER, 2)), 4), 4))
  .to(WP_SELFIE, 4, { phone: true }).hold(WP_SELFIE, 4, { phone: true, mouth: 'smirk' })
  .hold(WP_SELFIE, 1, { phone: true, flash: true }).hold(WP_SELFIE, 7, { phone: true, mouth: 'smirk' })
  .to(WP_UNDER, 3).hold(WP_UNDER, 3, { mouth: 'smirk' }).frames;

const usual = () => dismount(mount(weightedPullup().hold(WP_UNDER, 3, { eyes: 'flat' }), { eyes: 'flat' })
  .to(WP_TOP, 7, { eyes: 'flat' }).to(WP_HANG, 7, { eyes: 'flat' }), { eyes: 'flat' })
  .hold(WP_UNDER, 6, { eyes: 'closed', mouth: 'open' }).hold(WP_UNDER, 6, { eyes: 'flat' }).frames;

const below = () => dismount(mount(weightedPullup().hold(WP_UNDER, 2))
  .to(WP_MID, 5, grinding)
  .hold(WP_MID, 12, (index) => ({ red: true, eyes: 'closed', shake: shake(index), ghost: { ...ghostAt, dy: -Math.min(8, index * 0.9), alpha: 0.7 } }))
  .hold(WP_MID, 2, { red: true, eyes: 'wide', mouth: 'grit' })
  .to(WP_TOP, 8, { red: true, mouth: 'grit', sweat: true }).to(WP_HANG, 4, { red: true, sweat: true }), { red: true, sweat: true })
  .hold(WP_UNDER, 4, { red: true, eyes: 'flat', sweat: true }).frames;

const wayBelow = () => mount(weightedPullup().hold(WP_UNDER, 2))
  .hold(WP_HANG, 6, grinding).to(WP_STRAIN, 4, grinding).hold(WP_STRAIN, 8, grinding)
  .to(WP_SLIP, 2, { red: true, eyes: 'wide', mouth: 'open' }, easeOut).hold(WP_SLIP, 2, { red: true, eyes: 'wide', mouth: 'open' })
  .to(WP_SAT, 3, { eyes: 'wide', mouth: 'open' }).hold(WP_SAT, 4, { eyes: 'wide', mouth: 'open' })
  .to(WP_FLAT, 4, { eyes: 'x' }).hold(WP_FLAT, 34, flattenedFx({ x: 1, y: 19 })).frames;

const first = () => dismount(mount(weightedPullup()
  .hold(WP_READING, 8, { paper: 1, qmark: true }).hold(WP_READING, 6, { paper: 2, qmark: true }).to(WP_UNDER, 3))
  .to(WP_MID, 4).hold(WP_MID, 2).to(WP_HANG, 3))
  .hold(WP_UNDER, 8, { mouth: 'smirk' }).frames;

const rep = () => weightedPullup().hold(WP_HANG, 2).to(WP_TOP, 6).hold(WP_TOP, 1).to(WP_HANG, 6).hold(WP_HANG, 2).frames;

const waiting = () => weightedPullup()
  .hold(WP_UNDER, 10, { eyes: 'flat' }).hold(WP_UNDER, 2, { eyes: 'closed' })
  .hold(WP_LOOK, 6, { eyes: 'flat' }).hold(WP_UNDER, 4, { eyes: 'flat' }).frames;

export const WEIGHTED_PULLUP_CLIPS: LiftClips = { waiting, first, rep, pr, above, usual, below, 'way-below': wayBelow };
