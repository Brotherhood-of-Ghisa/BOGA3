import { flattenedFx, grinding, shake, type LiftClips } from './lift-clips';
import { easeOut, mixPose, Timeline, type Pose } from './rig';

/** The flat bench press's card clips: lying on the bench, feet on the floor, the bar racked over the face. */

const BODY = {
  head: [6, 20], neck: [9, 20], hip: [18, 20], knee: [23, 23], ankle: [24, 29], toe: [27, 29],
} as const satisfies Partial<Pose>;
const RACKED = [8, 10, 3.5] as const;

export const BENCH_RACK: Pose = { ...BODY, elb: [9, 15], hand: [8, 10], plate: RACKED };
export const BENCH_LOOK: Pose = { ...BENCH_RACK, head: [6, 19] };
export const BENCH_LOCKOUT: Pose = { ...BODY, elb: [10, 15], hand: [10, 10], plate: [10, 10, 3.5] };
// The bar touches the chest, elbows under it.
export const BENCH_BOTTOM: Pose = { ...BODY, elb: [14, 21], hand: [12, 16], plate: [12, 16, 3.5] };
export const BENCH_STALL: Pose = mixPose(BENCH_BOTTOM, BENCH_LOCKOUT, 0.4);
// The bar sinks onto the chest.
export const BENCH_PINNED: Pose = { ...BODY, elb: [15, 21], hand: [12, 18], plate: [12, 18, 3.5] };
export const BENCH_READING: Pose = { ...BENCH_RACK, elb: [12, 18], hand: [13, 14] };
export const BENCH_SELFIE: Pose = { ...BENCH_RACK, elb: [12, 17], hand: [13, 12] };

const bench = () => new Timeline({ bench: true });
const press = (timeline: Timeline, count: number) => timeline.to(BENCH_BOTTOM, count).to(BENCH_LOCKOUT, count);

const pr = () => bench()
  .hold(BENCH_RACK, 3).to(BENCH_LOCKOUT, 2).to(BENCH_BOTTOM, 5).hold(BENCH_BOTTOM, 2).to(BENCH_LOCKOUT, 3, {}, easeOut)
  .hold(BENCH_LOCKOUT, 1, { gold: true, flash: true })
  .hold(BENCH_LOCKOUT, 5, (index) => ({ gold: true, shades: 4 - index, sparkle: true }))
  .hold(BENCH_LOCKOUT, 3, { gold: true, shades: 0, sparkle: true, mouth: 'smirk' })
  .hold(BENCH_LOCKOUT, 22, { gold: true, shades: 0, sparkle: true, cigar: true }).frames;

const above = () => press(press(bench().hold(BENCH_RACK, 2).to(BENCH_LOCKOUT, 2), 4), 4)
  .to(BENCH_RACK, 2).to(BENCH_SELFIE, 4, { phone: true }).hold(BENCH_SELFIE, 4, { phone: true, mouth: 'smirk' })
  .hold(BENCH_SELFIE, 1, { phone: true, flash: true }).hold(BENCH_SELFIE, 7, { phone: true, mouth: 'smirk' })
  .to(BENCH_RACK, 3).hold(BENCH_RACK, 3, { mouth: 'smirk' }).frames;

const usual = () => bench()
  .hold(BENCH_RACK, 3, { eyes: 'flat' }).to(BENCH_LOCKOUT, 2, { eyes: 'flat' }).to(BENCH_BOTTOM, 7, { eyes: 'flat' })
  .to(BENCH_LOCKOUT, 7, { eyes: 'flat' }).to(BENCH_RACK, 2, { eyes: 'flat' })
  .hold(BENCH_RACK, 6, { eyes: 'closed', mouth: 'open' }).hold(BENCH_RACK, 8, { eyes: 'flat' }).frames;

const below = () => bench()
  .hold(BENCH_RACK, 2).to(BENCH_LOCKOUT, 2).to(BENCH_BOTTOM, 5).to(BENCH_STALL, 4, grinding).hold(BENCH_STALL, 5, grinding)
  .hold(BENCH_STALL, 12, (index) => ({ red: true, eyes: 'closed', shake: shake(index), ghost: { x: 4, y: 12, dy: -Math.min(8, index * 0.9), alpha: 0.7 } }))
  .hold(BENCH_STALL, 2, { red: true, eyes: 'wide', mouth: 'grit' })
  .to(BENCH_LOCKOUT, 8, { red: true, mouth: 'grit', sweat: true }).to(BENCH_RACK, 2, { red: true, sweat: true })
  .hold(BENCH_RACK, 6, { red: true, eyes: 'flat', sweat: true }).frames;

const wayBelow = () => bench()
  .hold(BENCH_RACK, 2).to(BENCH_LOCKOUT, 2).to(BENCH_BOTTOM, 5).hold(BENCH_BOTTOM, 8, grinding)
  .hold(BENCH_BOTTOM, 2, { red: true, eyes: 'wide' })
  .to(BENCH_PINNED, 3, { red: true, eyes: 'wide' }, easeOut).hold(BENCH_PINNED, 3, { red: true, eyes: 'wide' })
  .hold(BENCH_PINNED, 34, flattenedFx({ x: 4, y: 12 })).frames;

const first = () => bench()
  .hold(BENCH_READING, 8, { paper: 1, qmark: true }).hold(BENCH_READING, 6, { paper: 2, qmark: true })
  .to(BENCH_RACK, 3).to(BENCH_LOCKOUT, 2).to(BENCH_STALL, 4).hold(BENCH_STALL, 2).to(BENCH_LOCKOUT, 3).to(BENCH_RACK, 2)
  .hold(BENCH_RACK, 8, { mouth: 'smirk' }).frames;

const rep = () => bench().hold(BENCH_LOCKOUT, 2).to(BENCH_BOTTOM, 6).hold(BENCH_BOTTOM, 1).to(BENCH_LOCKOUT, 6).hold(BENCH_LOCKOUT, 2).frames;

const waiting = () => bench()
  .hold(BENCH_RACK, 10, { eyes: 'flat' }).hold(BENCH_RACK, 2, { eyes: 'closed' })
  .hold(BENCH_LOOK, 6, { eyes: 'flat' }).hold(BENCH_RACK, 4, { eyes: 'flat' }).frames;

export const BENCH_CLIPS: LiftClips = { waiting, first, rep, pr, above, usual, below, 'way-below': wayBelow };
