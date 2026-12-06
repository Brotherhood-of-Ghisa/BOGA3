import { flattenedFx, grinding, type LiftClips } from './lift-clips';
import {
  BOTTOM, easeOut, LOOK_AROUND, PINNED, QUARTER, READING, SELFIE, SIT, STAND, Timeline,
} from './rig';

/** The squat's card clips: the bar on the back, a plate at the shoulder. */

const pr = () => new Timeline()
  .hold(STAND, 4).to(BOTTOM, 6).hold(BOTTOM, 2).to(STAND, 3, {}, easeOut)
  .hold(STAND, 1, { gold: true, flash: true })
  .hold(STAND, 5, (index) => ({ gold: true, shades: 4 - index, sparkle: true }))
  .hold(STAND, 3, { gold: true, shades: 0, sparkle: true, mouth: 'smirk' })
  .hold(STAND, 22, { gold: true, shades: 0, sparkle: true, cigar: true }).frames;

const above = () => new Timeline()
  .hold(STAND, 3).to(BOTTOM, 4).to(STAND, 4).to(BOTTOM, 4).to(STAND, 4)
  .to(SELFIE, 4, { phone: true }).hold(SELFIE, 4, { phone: true, mouth: 'smirk' })
  .hold(SELFIE, 1, { phone: true, flash: true }).hold(SELFIE, 7, { phone: true, mouth: 'smirk' })
  .to(STAND, 3).hold(STAND, 3, { mouth: 'smirk' }).frames;

const usual = () => new Timeline()
  .hold(STAND, 4, { eyes: 'flat' }).to(BOTTOM, 7, { eyes: 'flat' }).hold(BOTTOM, 1, { eyes: 'flat' })
  .to(STAND, 7, { eyes: 'flat' }).hold(STAND, 3, { eyes: 'flat' })
  .hold(STAND, 6, { eyes: 'closed', mouth: 'open' }).hold(STAND, 8, { eyes: 'flat' }).frames;

const below = () => new Timeline()
  .hold(STAND, 3).to(BOTTOM, 6).hold(BOTTOM, 5, grinding)
  .hold(BOTTOM, 14, (index) => ({ red: true, eyes: 'closed', ghost: { dy: -Math.min(9, index * 0.9), alpha: 0.7 } }))
  .hold(BOTTOM, 2, { red: true, eyes: 'wide', ghost: { dy: -3, alpha: 0.3 } })
  .hold(BOTTOM, 2, { red: true, eyes: 'wide', mouth: 'grit' })
  .to(STAND, 10, { red: true, mouth: 'grit', sweat: true }).hold(STAND, 5, { red: true, eyes: 'flat', sweat: true }).frames;

const wayBelow = () => new Timeline()
  .hold(STAND, 3).to(BOTTOM, 6).hold(BOTTOM, 6, grinding)
  .to(SIT, 3, { red: true, eyes: 'wide' }, easeOut).hold(SIT, 2, { red: true, eyes: 'wide' })
  .to(PINNED, 4, { eyes: 'x' }).hold(PINNED, 34, flattenedFx({ x: 15, y: 20 })).frames;

const first = () => new Timeline()
  .hold(READING, 8, { paper: 1, qmark: true }).hold(READING, 6, { paper: 2, qmark: true })
  .to(STAND, 3).to(QUARTER, 4).hold(QUARTER, 2).to(STAND, 3).hold(STAND, 10, { mouth: 'smirk' }).frames;

const rep = () => new Timeline().hold(STAND, 2).to(BOTTOM, 6).hold(BOTTOM, 1).to(STAND, 6).hold(STAND, 2).frames;

const waiting = () => new Timeline()
  .hold(STAND, 10, { eyes: 'flat' }).hold(STAND, 2, { eyes: 'closed' })
  .hold(LOOK_AROUND, 6, { eyes: 'flat' }).hold(STAND, 4, { eyes: 'flat' }).frames;

export const SQUAT_CLIPS: LiftClips = { waiting, first, rep, pr, above, usual, below, 'way-below': wayBelow };
