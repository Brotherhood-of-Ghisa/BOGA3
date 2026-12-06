import { flattenedFx, grinding, shake, type LiftClips } from './lift-clips';
import { easeOut, mixPose, Timeline, type Effects, type Pose } from './rig';

/**
 * The flat bench press's card clips: lying face up on the bench, feet on the
 * floor, the bar racked on the upright over the face. Good news re-racks the
 * bar and sits up to celebrate.
 */

const BODY = {
  head: [6, 20], neck: [9, 20], hip: [18, 20], knee: [23, 23], ankle: [24, 29], toe: [27, 29], face: 'up',
} as const satisfies Partial<Pose>;
const RACKED = [5, 10, 3.5] as const;

// The bar on the rack, hands resting on the belly; gripping it only to unrack and re-rack.
export const BENCH_RACK: Pose = { ...BODY, elb: [13, 22], hand: [15, 19], plate: RACKED };
export const BENCH_GRIP: Pose = { ...BODY, elb: [8, 15], hand: [5, 10], plate: RACKED };
export const BENCH_LOOK: Pose = { ...BENCH_RACK, head: [6, 19] };
export const BENCH_LOCKOUT: Pose = { ...BODY, elb: [10, 15], hand: [10, 10], plate: [10, 10, 3.5] };
// The bar touches the chest, elbows under it.
export const BENCH_BOTTOM: Pose = { ...BODY, elb: [14, 21], hand: [12, 16], plate: [12, 16, 3.5] };
export const BENCH_STALL: Pose = mixPose(BENCH_BOTTOM, BENCH_LOCKOUT, 0.4);
// The bar sinks onto the chest.
export const BENCH_PINNED: Pose = { ...BODY, elb: [15, 21], hand: [12, 18], plate: [12, 18, 3.5] };
export const BENCH_READING: Pose = { ...BENCH_RACK, elb: [12, 18], hand: [13, 14] };
// Sat up on the bench, the bar left on the rack.
export const BENCH_SEATED: Pose = {
  head: [14, 8], neck: [13, 13], hip: [14, 21], knee: [19, 22], ankle: [20, 29], toe: [23, 29],
  elb: [15, 17], hand: [18, 20], plate: RACKED,
};
export const BENCH_FLEX: Pose = { ...BENCH_SEATED, elb: [17, 12], hand: [17, 7] };
export const BENCH_SELFIE: Pose = { ...BENCH_SEATED, elb: [17, 13], hand: [20, 9] };

const bench = () => new Timeline({ scene: 'bench' });
const unrack = (timeline: Timeline) => timeline.to(BENCH_GRIP, 2).to(BENCH_LOCKOUT, 2);
const rerack = (timeline: Timeline, fx: Effects = {}) => timeline.to(BENCH_GRIP, 2, fx).to(BENCH_RACK, 2, fx);
const press = (timeline: Timeline, count: number) => timeline.to(BENCH_BOTTOM, count).to(BENCH_LOCKOUT, count);

// The record: rack it gold, sit up, flex; the shades drop and the cigar comes out.
const pr = () => unrack(bench().hold(BENCH_RACK, 3))
  .to(BENCH_BOTTOM, 5).hold(BENCH_BOTTOM, 2).to(BENCH_LOCKOUT, 3, {}, easeOut)
  .to(BENCH_GRIP, 2).hold(BENCH_GRIP, 1, { gold: true, flash: true })
  .to(BENCH_SEATED, 4, { gold: true }).to(BENCH_FLEX, 3, { gold: true, sparkle: true })
  .hold(BENCH_FLEX, 5, (index) => ({ gold: true, shades: 4 - index, sparkle: true }))
  .hold(BENCH_FLEX, 3, { gold: true, shades: 0, sparkle: true, mouth: 'smirk' })
  .hold(BENCH_FLEX, 22, { gold: true, shades: 0, sparkle: true, cigar: true }).frames;

// Above the usual: two easy reps, rack, sit up for a selfie.
const above = () => press(press(unrack(bench().hold(BENCH_RACK, 2)), 4), 4)
  .to(BENCH_GRIP, 2).to(BENCH_SEATED, 4).to(BENCH_SELFIE, 3, { phone: true })
  .hold(BENCH_SELFIE, 4, { phone: true, mouth: 'smirk' })
  .hold(BENCH_SELFIE, 1, { phone: true, flash: true }).hold(BENCH_SELFIE, 7, { phone: true, mouth: 'smirk' })
  .to(BENCH_SEATED, 3).hold(BENCH_SEATED, 3, { mouth: 'smirk' }).frames;

const usual = () => rerack(unrack(bench().hold(BENCH_RACK, 3, { eyes: 'flat' }))
  .to(BENCH_BOTTOM, 7, { eyes: 'flat' }).to(BENCH_LOCKOUT, 7, { eyes: 'flat' }), { eyes: 'flat' })
  .hold(BENCH_RACK, 6, { eyes: 'closed', mouth: 'open' }).hold(BENCH_RACK, 8, { eyes: 'flat' }).frames;

const below = () => rerack(unrack(bench().hold(BENCH_RACK, 2))
  .to(BENCH_BOTTOM, 5).to(BENCH_STALL, 4, grinding).hold(BENCH_STALL, 5, grinding)
  .hold(BENCH_STALL, 12, (index) => ({ red: true, eyes: 'closed', shake: shake(index), ghost: { x: 4, y: 12, dy: -Math.min(8, index * 0.9), alpha: 0.7 } }))
  .hold(BENCH_STALL, 2, { red: true, eyes: 'wide', mouth: 'grit' })
  .to(BENCH_LOCKOUT, 8, { red: true, mouth: 'grit', sweat: true }), { red: true, sweat: true })
  .hold(BENCH_RACK, 6, { red: true, eyes: 'flat', sweat: true }).frames;

const wayBelow = () => unrack(bench().hold(BENCH_RACK, 2))
  .to(BENCH_BOTTOM, 5).hold(BENCH_BOTTOM, 8, grinding)
  .hold(BENCH_BOTTOM, 2, { red: true, eyes: 'wide' })
  .to(BENCH_PINNED, 3, { red: true, eyes: 'wide' }, easeOut).hold(BENCH_PINNED, 3, { red: true, eyes: 'wide' })
  .hold(BENCH_PINNED, 34, flattenedFx({ x: 4, y: 12 })).frames;

const first = () => rerack(unrack(bench()
  .hold(BENCH_READING, 8, { paper: 1, qmark: true }).hold(BENCH_READING, 6, { paper: 2, qmark: true }).to(BENCH_RACK, 3))
  .to(BENCH_STALL, 4).hold(BENCH_STALL, 2).to(BENCH_LOCKOUT, 3))
  .hold(BENCH_RACK, 8, { mouth: 'smirk' }).frames;

const rep = () => bench().hold(BENCH_LOCKOUT, 2).to(BENCH_BOTTOM, 6).hold(BENCH_BOTTOM, 1).to(BENCH_LOCKOUT, 6).hold(BENCH_LOCKOUT, 2).frames;

const waiting = () => bench()
  .hold(BENCH_RACK, 10, { eyes: 'flat' }).hold(BENCH_RACK, 2, { eyes: 'closed' })
  .hold(BENCH_LOOK, 6, { eyes: 'flat' }).hold(BENCH_RACK, 4, { eyes: 'flat' }).frames;

export const BENCH_CLIPS: LiftClips = { waiting, first, rep, pr, above, usual, below, 'way-below': wayBelow };
