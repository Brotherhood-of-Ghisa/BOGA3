import { DL_FLAT, DL_SAT } from './clips-deadlift';
import { flattenedFx, grinding, shake, type LiftClips } from './lift-clips';
import { easeOut, mixPose, READING, SELFIE, STAND, Timeline, withoutPlate, type Point, type Pose } from './rig';

/**
 * The pull-up's card clips: a bar overhead, reaching from a post. The character
 * steps in and jumps up, hangs with the knees bent and pulls the chin over the bar; good
 * news drops down to celebrate, a record stays up there.
 */

const BACK = -5;
const moved = (point: Point): Point => [point[0] + BACK, point[1]];
// Standing a step back from the bar's end, clear of it.
const stepBack = (pose: Pose): Pose => ({
  head: moved(pose.head), neck: moved(pose.neck), hip: moved(pose.hip), knee: moved(pose.knee),
  ankle: moved(pose.ankle), toe: moved(pose.toe), elb: moved(pose.elb), hand: moved(pose.hand),
});

// Standing back from the bar, arms by the sides.
export const PU_UNDER: Pose = stepBack({ ...STAND, elb: [13, 14], hand: [14, 18] });
// Glancing up at the bar.
export const PU_LOOK: Pose = { ...PU_UNDER, head: [PU_UNDER.head[0], 4.5] };
export const PU_READING: Pose = stepBack(READING);
export const PU_SELFIE: Pose = stepBack(SELFIE);
// The jump to the bar: knees bent, hands on it, head below it.
export const PU_REACH: Pose = {
  head: [14, 10], neck: [14.5, 15], hip: [14, 22], knee: [16.5, 25.5], ankle: [14, 29], toe: [17, 29],
  elb: [17, 10.5], hand: [18, 6],
};
// A dead hang, knees bent and feet behind.
export const PU_HANG: Pose = {
  head: [15, 10], neck: [15.5, 15], hip: [14.5, 23], knee: [17.5, 26], ankle: [13, 27], toe: [11, 28],
  elb: [17.5, 10.5], hand: [18, 6],
};
// Chin over the bar, elbows down.
export const PU_TOP: Pose = {
  head: [15, 4], neck: [15, 9], hip: [14, 17], knee: [17, 20], ankle: [12.5, 21], toe: [10.5, 22],
  elb: [19.5, 10.5], hand: [18, 6],
};
export const PU_MID: Pose = mixPose(PU_HANG, PU_TOP, 0.45);
export const PU_STRAIN: Pose = mixPose(PU_HANG, PU_TOP, 0.12);
// The grip goes: hands off the bar, dropping.
export const PU_SLIP: Pose = {
  head: [12, 11], neck: [12.5, 16], hip: [13, 23], knee: [16, 25], ankle: [15, 29], toe: [18, 29],
  elb: [15, 11], hand: [17, 8],
};
export const PU_SAT: Pose = withoutPlate(DL_SAT);
export const PU_FLAT: Pose = withoutPlate(DL_FLAT);

const pullup = () => new Timeline({ scene: 'pullup' });
const mount = (timeline: Timeline, fx = {}) => timeline.to(PU_REACH, 3, fx).to(PU_HANG, 3, fx);
const dismount = (timeline: Timeline, fx = {}) => timeline.to(PU_REACH, 3, fx).to(PU_UNDER, 3, fx);
const pull = (timeline: Timeline, count: number) => timeline.to(PU_TOP, count).to(PU_HANG, count);
const ghostAt = { x: 8, y: 12 };

const pr = () => mount(pullup().hold(PU_UNDER, 2)).hold(PU_HANG, 2)
  .to(PU_MID, 5).to(PU_TOP, 3, {}, easeOut)
  .hold(PU_TOP, 1, { gold: true, flash: true })
  .hold(PU_TOP, 5, (index) => ({ gold: true, shades: 4 - index, sparkle: true }))
  .hold(PU_TOP, 3, { gold: true, shades: 0, sparkle: true, mouth: 'smirk' })
  .hold(PU_TOP, 22, { gold: true, shades: 0, sparkle: true, cigar: true }).frames;

const above = () => dismount(pull(pull(mount(pullup().hold(PU_UNDER, 2)), 4), 4))
  .to(PU_SELFIE, 4, { phone: true }).hold(PU_SELFIE, 4, { phone: true, mouth: 'smirk' })
  .hold(PU_SELFIE, 1, { phone: true, flash: true }).hold(PU_SELFIE, 7, { phone: true, mouth: 'smirk' })
  .to(PU_UNDER, 3).hold(PU_UNDER, 3, { mouth: 'smirk' }).frames;

const usual = () => dismount(mount(pullup().hold(PU_UNDER, 3, { eyes: 'flat' }), { eyes: 'flat' })
  .to(PU_TOP, 7, { eyes: 'flat' }).to(PU_HANG, 7, { eyes: 'flat' }), { eyes: 'flat' })
  .hold(PU_UNDER, 6, { eyes: 'closed', mouth: 'open' }).hold(PU_UNDER, 6, { eyes: 'flat' }).frames;

const below = () => dismount(mount(pullup().hold(PU_UNDER, 2))
  .to(PU_MID, 5, grinding)
  .hold(PU_MID, 12, (index) => ({ red: true, eyes: 'closed', shake: shake(index), ghost: { ...ghostAt, dy: -Math.min(8, index * 0.9), alpha: 0.7 } }))
  .hold(PU_MID, 2, { red: true, eyes: 'wide', mouth: 'grit' })
  .to(PU_TOP, 8, { red: true, mouth: 'grit', sweat: true }).to(PU_HANG, 4, { red: true, sweat: true }), { red: true, sweat: true })
  .hold(PU_UNDER, 4, { red: true, eyes: 'flat', sweat: true }).frames;

// The chin never gets near the bar: a long grind, the grip slips, a drop onto
// the backside, then flat out.
const wayBelow = () => mount(pullup().hold(PU_UNDER, 2))
  .hold(PU_HANG, 6, grinding).to(PU_STRAIN, 4, grinding).hold(PU_STRAIN, 8, grinding)
  .to(PU_SLIP, 2, { red: true, eyes: 'wide', mouth: 'open' }, easeOut).hold(PU_SLIP, 2, { red: true, eyes: 'wide', mouth: 'open' })
  .to(PU_SAT, 3, { eyes: 'wide', mouth: 'open' }).hold(PU_SAT, 4, { eyes: 'wide', mouth: 'open' })
  .to(PU_FLAT, 4, { eyes: 'x' }).hold(PU_FLAT, 34, flattenedFx({ x: 1, y: 19 })).frames;

const first = () => dismount(mount(pullup()
  .hold(PU_READING, 8, { paper: 1, qmark: true }).hold(PU_READING, 6, { paper: 2, qmark: true }).to(PU_UNDER, 3))
  .to(PU_MID, 4).hold(PU_MID, 2).to(PU_HANG, 3))
  .hold(PU_UNDER, 8, { mouth: 'smirk' }).frames;

const rep = () => pullup().hold(PU_HANG, 2).to(PU_TOP, 6).hold(PU_TOP, 1).to(PU_HANG, 6).hold(PU_HANG, 2).frames;

const waiting = () => pullup()
  .hold(PU_UNDER, 10, { eyes: 'flat' }).hold(PU_UNDER, 2, { eyes: 'closed' })
  .hold(PU_LOOK, 6, { eyes: 'flat' }).hold(PU_UNDER, 4, { eyes: 'flat' }).frames;

export const PULLUP_CLIPS: LiftClips = { waiting, first, rep, pr, above, usual, below, 'way-below': wayBelow };
