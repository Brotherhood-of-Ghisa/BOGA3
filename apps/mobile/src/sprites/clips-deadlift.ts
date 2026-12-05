import { flattenedFx, grinding, shake, type LiftClips } from './lift-clips';
import { easeOut, mixPose, READING, SELFIE, STAND, Timeline, type Pose } from './rig';

/** The deadlift's card clips: the bar starts and ends on the floor in front of the shins. */

const FLOOR_PLATE = [18, 26, 3.5] as const;

// Standing behind the bar, arms by the sides.
export const DL_OVER: Pose = { ...STAND, elb: [13, 14], hand: [14, 18], plate: FLOOR_PLATE };
export const DL_LOOK: Pose = { ...DL_OVER, head: [16, 5] };
export const DL_READING: Pose = { ...READING, plate: FLOOR_PLATE };
export const DL_SELFIE: Pose = { ...SELFIE, plate: FLOOR_PLATE };
// Hips back, shins to the bar, straight arms.
export const DL_SETUP: Pose = {
  head: [20, 12], neck: [17, 15], hip: [10, 19], knee: [14, 23], ankle: [14, 29], toe: [17, 29],
  elb: [17.5, 20], hand: [18, 25], plate: FLOOR_PLATE,
};
// Hips through, the bar against the thighs.
export const DL_LOCKOUT: Pose = {
  head: [14, 5], neck: [14, 10], hip: [14, 18], knee: [15, 23], ankle: [14, 29], toe: [17, 29],
  elb: [15, 14], hand: [16, 19], plate: [16, 19, 3.5],
};
export const DL_KNEE: Pose = mixPose(DL_SETUP, DL_LOCKOUT, 0.45);
// The back gives way and the bar stays down.
export const DL_ROUNDED: Pose = { ...DL_SETUP, head: [21, 17], neck: [18, 17], hip: [11, 19], elb: [18, 21] };
// Sat down behind the bar, then flat on the back.
export const DL_SAT: Pose = {
  head: [9, 18], neck: [9, 22], hip: [8, 28], knee: [13, 24], ankle: [15, 29], toe: [18, 29],
  elb: [12, 25], hand: [15, 26], plate: FLOOR_PLATE,
};
export const DL_FLAT: Pose = {
  head: [4, 27], neck: [7, 28], hip: [12, 28], knee: [14, 24], ankle: [15, 29], toe: [18, 29],
  elb: [9, 25], hand: [8, 22], plate: FLOOR_PLATE,
};

const pull = (timeline: Timeline, count: number) => timeline.to(DL_LOCKOUT, count).to(DL_SETUP, count);

const pr = () => new Timeline()
  .hold(DL_OVER, 2).to(DL_SETUP, 3).hold(DL_SETUP, 2).to(DL_KNEE, 5).to(DL_LOCKOUT, 3, {}, easeOut)
  .hold(DL_LOCKOUT, 1, { gold: true, flash: true })
  .hold(DL_LOCKOUT, 5, (index) => ({ gold: true, shades: 4 - index, sparkle: true }))
  .hold(DL_LOCKOUT, 3, { gold: true, shades: 0, sparkle: true, mouth: 'smirk' })
  .hold(DL_LOCKOUT, 22, { gold: true, shades: 0, sparkle: true, cigar: true }).frames;

const above = () => pull(pull(new Timeline().hold(DL_OVER, 2).to(DL_SETUP, 3), 4), 4)
  .to(DL_OVER, 3).to(DL_SELFIE, 4, { phone: true }).hold(DL_SELFIE, 4, { phone: true, mouth: 'smirk' })
  .hold(DL_SELFIE, 1, { phone: true, flash: true }).hold(DL_SELFIE, 7, { phone: true, mouth: 'smirk' })
  .to(DL_OVER, 3).hold(DL_OVER, 3, { mouth: 'smirk' }).frames;

const usual = () => new Timeline()
  .hold(DL_OVER, 3, { eyes: 'flat' }).to(DL_SETUP, 4, { eyes: 'flat' }).to(DL_LOCKOUT, 7, { eyes: 'flat' })
  .hold(DL_LOCKOUT, 6, { eyes: 'closed', mouth: 'open' }).to(DL_SETUP, 6, { eyes: 'flat' })
  .to(DL_OVER, 3, { eyes: 'flat' }).hold(DL_OVER, 6, { eyes: 'flat' }).frames;

const below = () => new Timeline()
  .hold(DL_OVER, 2).to(DL_SETUP, 3).hold(DL_SETUP, 4, grinding).to(DL_KNEE, 6, grinding)
  .hold(DL_KNEE, 12, (index) => ({ red: true, eyes: 'closed', shake: shake(index), ghost: { dy: -Math.min(8, index * 0.9), alpha: 0.7 } }))
  .hold(DL_KNEE, 2, { red: true, eyes: 'wide', mouth: 'grit' })
  .to(DL_LOCKOUT, 8, { red: true, mouth: 'grit', sweat: true }).hold(DL_LOCKOUT, 6, { red: true, eyes: 'flat', sweat: true }).frames;

const wayBelow = () => new Timeline()
  .hold(DL_OVER, 2).to(DL_SETUP, 3).hold(DL_SETUP, 8, grinding)
  .to(DL_ROUNDED, 3, grinding).hold(DL_ROUNDED, 3, { red: true, eyes: 'wide' })
  .to(DL_SAT, 3, { red: true, eyes: 'wide' }, easeOut).hold(DL_SAT, 3, { eyes: 'wide' })
  .to(DL_FLAT, 3, { eyes: 'x' }).hold(DL_FLAT, 34, flattenedFx({ x: 6, y: 20 })).frames;

const first = () => new Timeline()
  .hold(DL_READING, 8, { paper: 1, qmark: true }).hold(DL_READING, 6, { paper: 2, qmark: true })
  .to(DL_OVER, 3).to(DL_SETUP, 3).to(DL_KNEE, 4).hold(DL_KNEE, 2).to(DL_SETUP, 3).to(DL_OVER, 3)
  .hold(DL_OVER, 8, { mouth: 'smirk' }).frames;

const rep = () => new Timeline().hold(DL_SETUP, 2).to(DL_LOCKOUT, 6).hold(DL_LOCKOUT, 1).to(DL_SETUP, 6).hold(DL_SETUP, 2).frames;

const waiting = () => new Timeline()
  .hold(DL_OVER, 10, { eyes: 'flat' }).hold(DL_OVER, 2, { eyes: 'closed' })
  .hold(DL_LOOK, 6, { eyes: 'flat' }).hold(DL_OVER, 4, { eyes: 'flat' }).frames;

export const DEADLIFT_CLIPS: LiftClips = { waiting, first, rep, pr, above, usual, below, 'way-below': wayBelow };
