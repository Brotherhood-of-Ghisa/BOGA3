import { DL_FLAT, DL_OVER, DL_SETUP } from './clips-deadlift';
import { flattenedFx, grinding, shake, type LiftClips } from './lift-clips';
import { easeOut, mixPose, READING, SELFIE, STAND, Timeline, type Pose } from './rig';

/**
 * The bicep curl's card clips: a standing barbell curl, elbows at the sides.
 * The bar goes down on the floor in front for a selfie; a curl that fails
 * leans back, overbalances and ends flat with the bar on the chest.
 */

const FLOOR_BAR = [20, 26, 3] as const;

// The bar hanging at the thighs.
export const CURL_DOWN: Pose = { ...STAND, elb: [14, 15], hand: [16, 19], plate: [16, 19, 3] };
// The bar up at the shoulders.
export const CURL_TOP: Pose = { ...STAND, elb: [15, 15], hand: [18, 11], plate: [18, 11, 3] };
export const CURL_MID: Pose = mixPose(CURL_DOWN, CURL_TOP, 0.45);
export const CURL_LOOK: Pose = { ...CURL_DOWN, head: [16, 5] };
// Leaning back to swing it up.
export const CURL_LEAN: Pose = {
  ...CURL_TOP, head: [12, 5.5], neck: [12, 10.5], hip: [14, 18], elb: [13, 15.5], hand: [16, 12], plate: [16, 12, 3],
};
export const CURL_LEAN_MID: Pose = { ...CURL_LEAN, elb: [12.5, 15.5], hand: [16, 16], plate: [16, 16, 3] };
// Overbalanced, falling back with the bar.
export const CURL_TOPPLE: Pose = {
  head: [7, 12], neck: [9, 16], hip: [12, 24], knee: [15, 25], ankle: [15, 29], toe: [18, 29],
  elb: [11, 19], hand: [13, 16], plate: [13, 16, 3],
};
// Flat on the back, face up, the bar across the chest.
export const CURL_FLAT: Pose = { ...DL_FLAT, elb: [8, 25], hand: [10, 24], plate: [10, 24, 3] };
// The bar set down on the floor in front.
export const CURL_SET: Pose = { ...DL_SETUP, elb: [18, 21], hand: [20, 26], plate: FLOOR_BAR };
export const CURL_REST: Pose = { ...DL_OVER, plate: FLOOR_BAR };
export const CURL_SELFIE: Pose = { ...SELFIE, plate: FLOOR_BAR };
export const CURL_READING: Pose = { ...READING, plate: FLOOR_BAR };

const curl = (timeline: Timeline, count: number) => timeline.to(CURL_TOP, count).to(CURL_DOWN, count);
const ghostAt = { x: 9, y: 1 };

const pr = () => new Timeline()
  .hold(CURL_DOWN, 4).to(CURL_MID, 5).to(CURL_TOP, 3, {}, easeOut)
  .hold(CURL_TOP, 1, { gold: true, flash: true })
  .hold(CURL_TOP, 5, (index) => ({ gold: true, shades: 4 - index, sparkle: true }))
  .hold(CURL_TOP, 3, { gold: true, shades: 0, sparkle: true, mouth: 'smirk' })
  .hold(CURL_TOP, 22, { gold: true, shades: 0, sparkle: true, cigar: true }).frames;

const above = () => curl(curl(new Timeline().hold(CURL_DOWN, 2), 4), 4)
  .to(CURL_SET, 3).to(CURL_REST, 3)
  .to(CURL_SELFIE, 4, { phone: true }).hold(CURL_SELFIE, 4, { phone: true, mouth: 'smirk' })
  .hold(CURL_SELFIE, 1, { phone: true, flash: true }).hold(CURL_SELFIE, 7, { phone: true, mouth: 'smirk' })
  .to(CURL_REST, 3).hold(CURL_REST, 3, { mouth: 'smirk' }).frames;

const usual = () => new Timeline()
  .hold(CURL_DOWN, 3, { eyes: 'flat' }).to(CURL_TOP, 7, { eyes: 'flat' }).to(CURL_DOWN, 7, { eyes: 'flat' })
  .hold(CURL_DOWN, 6, { eyes: 'closed', mouth: 'open' }).hold(CURL_DOWN, 8, { eyes: 'flat' }).frames;

const below = () => new Timeline()
  .hold(CURL_DOWN, 2).to(CURL_MID, 5, grinding)
  .hold(CURL_MID, 12, (index) => ({ red: true, eyes: 'closed', shake: shake(index), ghost: { ...ghostAt, dy: -Math.min(8, index * 0.9), alpha: 0.7 } }))
  .hold(CURL_MID, 2, { red: true, eyes: 'wide', mouth: 'grit' })
  .to(CURL_LEAN, 6, { red: true, mouth: 'grit', sweat: true }).to(CURL_TOP, 3, { red: true, sweat: true })
  .to(CURL_DOWN, 6, { red: true, sweat: true }).hold(CURL_DOWN, 4, { red: true, eyes: 'flat', sweat: true }).frames;

// The bar stalls halfway; a lean back to swing it overbalances, and the
// character goes over backwards with the bar across the chest.
const wayBelow = () => new Timeline()
  .hold(CURL_DOWN, 2).to(CURL_MID, 4, grinding).hold(CURL_MID, 8, grinding)
  .to(CURL_LEAN_MID, 3, grinding).hold(CURL_LEAN_MID, 4, grinding)
  .to(CURL_TOPPLE, 3, { red: true, eyes: 'wide', mouth: 'open' }, easeOut).hold(CURL_TOPPLE, 2, { red: true, eyes: 'wide', mouth: 'open' })
  .to(CURL_FLAT, 4, { eyes: 'x' }).hold(CURL_FLAT, 34, flattenedFx({ x: 1, y: 19 })).frames;

const first = () => new Timeline()
  .hold(CURL_READING, 8, { paper: 1, qmark: true }).hold(CURL_READING, 6, { paper: 2, qmark: true })
  .to(CURL_REST, 3).to(CURL_SET, 3).to(CURL_DOWN, 3).to(CURL_MID, 4).hold(CURL_MID, 2).to(CURL_DOWN, 3)
  .hold(CURL_DOWN, 8, { mouth: 'smirk' }).frames;

const rep = () => new Timeline().hold(CURL_DOWN, 2).to(CURL_TOP, 6).hold(CURL_TOP, 1).to(CURL_DOWN, 6).hold(CURL_DOWN, 2).frames;

const waiting = () => new Timeline()
  .hold(CURL_DOWN, 10, { eyes: 'flat' }).hold(CURL_DOWN, 2, { eyes: 'closed' })
  .hold(CURL_LOOK, 6, { eyes: 'flat' }).hold(CURL_DOWN, 4, { eyes: 'flat' }).frames;

export const CURL_CLIPS: LiftClips = { waiting, first, rep, pr, above, usual, below, 'way-below': wayBelow };
