import { BENCH_BOTTOM, BENCH_LOCKOUT, BENCH_SEATED } from './clips-bench';
import { seatedLiftClips, type SeatedLift } from './clips-seated-lift';
import { FLOOR_DUMBBELL_REST, mixPose, withoutPlate, type Pose } from './rig';

const FLAT_START = withoutPlate(BENCH_BOTTOM);
const FLAT_PEAK = withoutPlate(BENCH_LOCKOUT);

export const DUMBBELL_BENCH_LIFT: SeatedLift = {
  scene: 'dumbbell-bench', start: FLAT_START, midpoint: mixPose(FLAT_START, FLAT_PEAK, 0.5), peak: FLAT_PEAK,
  rack: { ...withoutPlate(BENCH_SEATED), elb: [19, 23], hand: FLOOR_DUMBBELL_REST },
  rest: withoutPlate(BENCH_SEATED), unloaded: { dumbbellsDown: true },
};
export const DUMBBELL_BENCH_CLIPS = seatedLiftClips(DUMBBELL_BENCH_LIFT);

// Side view of a 60° back pad. The bar slides along a fixed vertical guide.
const INCLINE: Pose = {
  head: [8, 9], neck: [10, 13], hip: [15, 22], knee: [21, 23], ankle: [23, 29], toe: [26, 29],
  elb: [13, 17], hand: [13, 12], plate: [13, 12, 2.5],
};
const MID = { ...INCLINE, elb: [13, 13], hand: [13, 8], plate: [13, 8, 2.5] } satisfies Pose;
const PEAK = { ...INCLINE, elb: [12, 8], hand: [13, 3], plate: [13, 3, 2.5] } satisfies Pose;

export const SMITH_INCLINE_LIFT: SeatedLift = {
  scene: 'smith-incline', start: INCLINE, midpoint: MID, peak: PEAK, rack: INCLINE,
  rest: { ...INCLINE, elb: [13, 17], hand: [17, 20] },
};
export const SMITH_INCLINE_CLIPS = seatedLiftClips(SMITH_INCLINE_LIFT);

// The free weights move inward at lockout and are left beside the bench.
export const INCLINE_DUMBBELL_LIFT: SeatedLift = {
  scene: 'incline-dumbbells', start: withoutPlate(INCLINE),
  midpoint: { ...withoutPlate(MID), hand: [14, 8] }, peak: { ...withoutPlate(PEAK), hand: [14, 4] },
  rack: { ...withoutPlate(BENCH_SEATED), elb: [19, 23], hand: FLOOR_DUMBBELL_REST },
  rest: withoutPlate(BENCH_SEATED), unloaded: { dumbbellsDown: true },
};
export const INCLINE_DUMBBELL_CLIPS = seatedLiftClips(INCLINE_DUMBBELL_LIFT);
