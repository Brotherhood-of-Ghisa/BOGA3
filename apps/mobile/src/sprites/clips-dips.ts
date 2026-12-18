import { DL_FLAT, DL_SAT } from './clips-deadlift';
import { flattenedFx, grinding, shake, type LiftClips } from './lift-clips';
import { easeOut, mixPose, READING, SELFIE, STAND, Timeline, withoutPlate, type Point, type Pose } from './rig';

/**
 * Parallel dips: two parallel bars on uprights. The character steps in,
 * presses to support with a slight forward lean, knees slightly bent and
 * ankles crossed, then dips and presses back to lockout.
 */

const BACK = -5;
const moved = (point: Point): Point => [point[0] + BACK, point[1]];
const stepBack = (pose: Pose): Pose => ({
  head: moved(pose.head), neck: moved(pose.neck), hip: moved(pose.hip), knee: moved(pose.knee),
  ankle: moved(pose.ankle), toe: moved(pose.toe), elb: moved(pose.elb), hand: moved(pose.hand),
});

// Standing clear behind the dip station, arms by the sides.
export const DIP_STAND: Pose = stepBack({ ...STAND, elb: [13, 14], hand: [14, 18] });
export const DIP_LOOK: Pose = { ...DIP_STAND, head: [DIP_STAND.head[0] + 0.5, 5.5] };
export const DIP_READING: Pose = stepBack(READING);
export const DIP_SELFIE: Pose = stepBack(SELFIE);

// Stepped between the bars, feet on the floor, hands gripping the parallel bar at y = 14.
export const DIP_GRIP: Pose = {
  head: [22, 7], neck: [20.5, 11], hip: [18.5, 18.5], knee: [20.5, 24], ankle: [18.5, 29], toe: [21.5, 29],
  elb: [19.5, 12.5], hand: [21, 14],
};

// Top support lockout: slight forward lean, knees slightly bent, ankles crossed inside the bars.
export const DIP_TOP: Pose = {
  head: [24, 4], neck: [22, 8], hip: [19.5, 15], knee: [21.5, 19.5], ankle: [19, 23.5], toe: [21, 24.5],
  elb: [21, 11], hand: [21, 14],
  far: { knee: [20.5, 19.5], ankle: [17.5, 23], toe: [16.5, 24.5] },
};

// Bottom of the dip: chest lowered with forward lean, elbows driven back, knees well clear of the floor.
export const DIP_BOTTOM: Pose = {
  head: [26, 8.5], neck: [23.5, 12], hip: [19.5, 18.5], knee: [22, 22.5], ankle: [18.5, 25.5], toe: [20.5, 26.5],
  elb: [18, 11.5], hand: [21, 14],
  far: { knee: [21, 22.5], ankle: [17, 25], toe: [16, 26.5] },
};

export const DIP_MID: Pose = mixPose(DIP_TOP, DIP_BOTTOM, 0.5);
export const DIP_STRAIN: Pose = mixPose(DIP_BOTTOM, DIP_TOP, 0.15);

// Arms give out at the bottom: hands slip off the bar, dropping toward the floor.
export const DIP_SLIP: Pose = {
  head: [18, 12], neck: [16.5, 16], hip: [15.5, 23], knee: [19, 25], ankle: [18, 29], toe: [21, 29],
  elb: [14, 15], hand: [16, 12],
};
export const DIP_SAT: Pose = withoutPlate(DL_SAT);
export const DIP_FLAT: Pose = withoutPlate(DL_FLAT);

const dips = () => new Timeline({ scene: 'dip-bars' });
const mount = (timeline: Timeline, fx = {}) => timeline.to(DIP_GRIP, 3, fx).to(DIP_TOP, 3, fx);
const dismount = (timeline: Timeline, fx = {}) => timeline.to(DIP_GRIP, 3, fx).to(DIP_STAND, 3, fx);
const dip = (timeline: Timeline, count: number) => timeline.to(DIP_BOTTOM, count).to(DIP_TOP, count);
const ghostAt = { x: 10, y: 12 };

const pr = () => mount(dips().hold(DIP_STAND, 2)).hold(DIP_TOP, 2)
  .to(DIP_BOTTOM, 5).to(DIP_TOP, 3, {}, easeOut)
  .hold(DIP_TOP, 1, { gold: true, flash: true })
  .hold(DIP_TOP, 5, (index) => ({ gold: true, shades: 4 - index, sparkle: true }))
  .hold(DIP_TOP, 3, { gold: true, shades: 0, sparkle: true, mouth: 'smirk' })
  .hold(DIP_TOP, 22, { gold: true, shades: 0, sparkle: true, cigar: true }).frames;

const above = () => dismount(dip(dip(mount(dips().hold(DIP_STAND, 2)), 4), 4))
  .to(DIP_SELFIE, 4, { phone: true }).hold(DIP_SELFIE, 4, { phone: true, mouth: 'smirk' })
  .hold(DIP_SELFIE, 1, { phone: true, flash: true }).hold(DIP_SELFIE, 7, { phone: true, mouth: 'smirk' })
  .to(DIP_STAND, 3).hold(DIP_STAND, 3, { mouth: 'smirk' }).frames;

const usual = () => dismount(mount(dips().hold(DIP_STAND, 3, { eyes: 'flat' }), { eyes: 'flat' })
  .to(DIP_BOTTOM, 7, { eyes: 'flat' }).to(DIP_TOP, 7, { eyes: 'flat' }), { eyes: 'flat' })
  .hold(DIP_STAND, 6, { eyes: 'closed', mouth: 'open' }).hold(DIP_STAND, 6, { eyes: 'flat' }).frames;

const below = () => dismount(mount(dips().hold(DIP_STAND, 2))
  .to(DIP_BOTTOM, 5, grinding).to(DIP_MID, 4, grinding)
  .hold(DIP_MID, 12, (index) => ({ red: true, eyes: 'closed', shake: shake(index), ghost: { ...ghostAt, dy: -Math.min(8, index * 0.9), alpha: 0.7 } }))
  .hold(DIP_MID, 2, { red: true, eyes: 'wide', mouth: 'grit' })
  .to(DIP_TOP, 8, { red: true, mouth: 'grit', sweat: true }), { red: true, sweat: true })
  .hold(DIP_STAND, 4, { red: true, eyes: 'flat', sweat: true }).frames;

const wayBelow = () => mount(dips().hold(DIP_STAND, 2))
  .to(DIP_BOTTOM, 5, grinding).to(DIP_STRAIN, 4, grinding).hold(DIP_STRAIN, 8, grinding)
  .to(DIP_SLIP, 2, { red: true, eyes: 'wide', mouth: 'open' }, easeOut).hold(DIP_SLIP, 2, { red: true, eyes: 'wide', mouth: 'open' })
  .to(DIP_SAT, 3, { eyes: 'wide', mouth: 'open' }).hold(DIP_SAT, 4, { eyes: 'wide', mouth: 'open' })
  .to(DIP_FLAT, 4, { eyes: 'x' }).hold(DIP_FLAT, 34, flattenedFx({ x: 1, y: 19 })).frames;

const first = () => dismount(mount(dips()
  .hold(DIP_READING, 8, { paper: 1, qmark: true }).hold(DIP_READING, 6, { paper: 2, qmark: true }).to(DIP_STAND, 3))
  .to(DIP_MID, 4).hold(DIP_MID, 2).to(DIP_TOP, 3))
  .hold(DIP_STAND, 8, { mouth: 'smirk' }).frames;

const rep = () => dips().hold(DIP_TOP, 2).to(DIP_BOTTOM, 6).hold(DIP_BOTTOM, 1).to(DIP_TOP, 6).hold(DIP_TOP, 2).frames;

const waiting = () => dips()
  .hold(DIP_STAND, 10, { eyes: 'flat' }).hold(DIP_STAND, 2, { eyes: 'closed' })
  .hold(DIP_LOOK, 6, { eyes: 'flat' }).hold(DIP_STAND, 4, { eyes: 'flat' }).frames;

export const DIPS_CLIPS: LiftClips = { waiting, first, rep, pr, above, usual, below, 'way-below': wayBelow };
