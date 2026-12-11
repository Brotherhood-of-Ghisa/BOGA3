import { DL_FLAT, DL_SAT } from './clips-deadlift';
import { flattenedFx, grinding, shake, CARD_MOODS, type LiftClips } from './lift-clips';
import { easeOut, mixPose, READING, SELFIE, STAND, Timeline, withoutPlate, type Point, type Pose } from './rig';

/**
 * The tricep pushdown's card clips: facing a cable stack, elbows pinned to the
 * sides, pressing the handle down. Let go, the handle swings back up under the
 * pulley; a set the stack wins pulls the character onto the toes and over.
 */

const HANDLE_REST: Point = [22, 8];
const released = (pose: Pose): Pose => ({ ...withoutPlate(pose), handle: HANDLE_REST });

// Hands on the handle at the chest.
export const PD_TOP: Pose = {
  head: [15, 5], neck: [14, 10], hip: [13, 18], knee: [14, 23], ankle: [13, 29], toe: [16, 29],
  elb: [15, 15], hand: [18, 12], handle: [18, 12],
};
// Arms straight, the handle at the thighs.
export const PD_LOCKOUT: Pose = { ...PD_TOP, hand: [17, 19.5], handle: [17, 19.5] };
export const PD_MID: Pose = mixPose(PD_TOP, PD_LOCKOUT, 0.45);
export const PD_STALL: Pose = mixPose(PD_TOP, PD_LOCKOUT, 0.15);
export const PD_LOOK: Pose = { ...PD_TOP, head: [16, 5] };
// The stack wins: pulled up onto the toes, arms after the handle.
export const PD_PULLED: Pose = {
  head: [16, 4], neck: [15, 9], hip: [14, 17], knee: [15, 22], ankle: [15, 27], toe: [17, 29],
  elb: [18, 9], hand: [20, 7], handle: [20, 7],
};
export const PD_STAND: Pose = released({ ...STAND, elb: [13, 14], hand: [14, 18] });
export const PD_FLEX: Pose = released({ ...STAND, elb: [17, 12], hand: [17, 7] });
export const PD_SELFIE: Pose = released(SELFIE);
export const PD_READING: Pose = released(READING);
export const PD_SAT: Pose = released(DL_SAT);
export const PD_FLAT: Pose = released(DL_FLAT);

const cable = () => new Timeline({ scene: 'cable' });
const press = (timeline: Timeline, count: number) => timeline.to(PD_LOCKOUT, count).to(PD_TOP, count);
const ghostAt = { x: 9, y: 1 };

// The record: lock out gold, let go, flex; the shades drop and the cigar comes out.
const pr = () => cable()
  .hold(PD_TOP, 4).to(PD_MID, 5).to(PD_LOCKOUT, 3, {}, easeOut)
  .hold(PD_LOCKOUT, 1, { gold: true, flash: true })
  .to(PD_FLEX, 4, { gold: true, sparkle: true })
  .hold(PD_FLEX, 5, (index) => ({ gold: true, shades: 4 - index, sparkle: true }))
  .hold(PD_FLEX, 3, { gold: true, shades: 0, sparkle: true, mouth: 'smirk' })
  .hold(PD_FLEX, 22, { gold: true, shades: 0, sparkle: true, cigar: true }).frames;

const above = () => press(press(cable().hold(PD_TOP, 2), 4), 4)
  .to(PD_STAND, 3).to(PD_SELFIE, 4, { phone: true }).hold(PD_SELFIE, 4, { phone: true, mouth: 'smirk' })
  .hold(PD_SELFIE, 1, { phone: true, flash: true }).hold(PD_SELFIE, 7, { phone: true, mouth: 'smirk' })
  .to(PD_STAND, 3).hold(PD_STAND, 3, { mouth: 'smirk' }).frames;

const usual = () => cable()
  .hold(PD_TOP, 3, { eyes: 'flat' }).to(PD_LOCKOUT, 7, { eyes: 'flat' })
  .hold(PD_LOCKOUT, 6, { eyes: 'closed', mouth: 'open' }).to(PD_TOP, 7, { eyes: 'flat' })
  .hold(PD_TOP, 6, { eyes: 'flat' }).frames;

const below = () => cable()
  .hold(PD_TOP, 2).to(PD_MID, 5, grinding)
  .hold(PD_MID, 12, (index) => ({ red: true, eyes: 'closed', shake: shake(index), ghost: { ...ghostAt, dy: -Math.min(8, index * 0.9), alpha: 0.7 } }))
  .hold(PD_MID, 2, { red: true, eyes: 'wide', mouth: 'grit' })
  .to(PD_LOCKOUT, 8, { red: true, mouth: 'grit', sweat: true }).to(PD_TOP, 6, { red: true, sweat: true })
  .hold(PD_TOP, 4, { red: true, eyes: 'flat', sweat: true }).frames;

// The handle barely moves; the stack drags the arms up, the character lets go
// and lands on the backside, then flat out.
const wayBelow = () => cable()
  .hold(PD_TOP, 2).to(PD_STALL, 4, grinding).hold(PD_STALL, 8, grinding)
  .to(PD_PULLED, 3, { red: true, eyes: 'wide', mouth: 'open' }, easeOut).hold(PD_PULLED, 3, { red: true, eyes: 'wide', mouth: 'open' })
  .to(PD_SAT, 3, { eyes: 'wide', mouth: 'open' }).hold(PD_SAT, 4, { eyes: 'wide', mouth: 'open' })
  .to(PD_FLAT, 4, { eyes: 'x' }).hold(PD_FLAT, 34, flattenedFx({ x: 1, y: 19 })).frames;

const first = () => cable()
  .hold(PD_READING, 8, { paper: 1, qmark: true }).hold(PD_READING, 6, { paper: 2, qmark: true })
  .to(PD_STAND, 3).to(PD_TOP, 3).to(PD_MID, 4).hold(PD_MID, 2).to(PD_TOP, 3)
  .hold(PD_TOP, 8, { mouth: 'smirk' }).frames;

const rep = () => cable().hold(PD_TOP, 2).to(PD_LOCKOUT, 6).hold(PD_LOCKOUT, 1).to(PD_TOP, 6).hold(PD_TOP, 2).frames;

const waiting = () => cable()
  .hold(PD_TOP, 10, { eyes: 'flat' }).hold(PD_TOP, 2, { eyes: 'closed' })
  .hold(PD_LOOK, 6, { eyes: 'flat' }).hold(PD_TOP, 4, { eyes: 'flat' }).frames;

export const PUSHDOWN_CLIPS: LiftClips = { waiting, first, rep, pr, above, usual, below, 'way-below': wayBelow };

export const V_BAR_PUSHDOWN_CLIPS = {
  ...PUSHDOWN_CLIPS,
};
for (const mood of CARD_MOODS) {
  V_BAR_PUSHDOWN_CLIPS[mood] = () => PUSHDOWN_CLIPS[mood]().map(({ pose, fx }) => ({
    pose, fx: { ...fx, scene: 'v-bar-cable' },
  }));
}
