import { seatedLiftClips, type SeatedLift } from './clips-seated-lift';
import { FLOOR_DUMBBELL_REST, withoutPlate, type Point, type Pose } from './rig';

// Feet stay planted and the elbow stays on the pad. A midpoint lets the
// forearm swing around the elbow with the end of the bar in the grip.
const SEATED: Pose = {
  head: [11, 8], neck: [11, 13], hip: [9, 20], knee: [15, 23], ankle: [14, 29], toe: [17, 29],
  elb: [16, 17], hand: [21, 21],
};
const grip = (hand: Point): Pose => ({ ...SEATED, hand, plate: [...hand, 3] });
const LOWERED = grip([21, 21]);
const MID = grip([22, 16]);
const RAISED = grip([17, 11]);

const RACKED_BAR = [25, 22, 3] as const;
const RACK = { ...SEATED, head: [13, 10], neck: [13, 14], elb: [19, 19], hand: [25, 22], plate: RACKED_BAR } satisfies Pose;
const REST = { ...SEATED, elb: [12, 18], hand: [14, 20], plate: RACKED_BAR } satisfies Pose;

export const PREACHER_CURL_LIFT: SeatedLift = {
  scene: 'preacher', start: LOWERED, midpoint: MID, peak: RAISED, rack: RACK, rest: REST,
};
export const PREACHER_CURL_CLIPS = seatedLiftClips(PREACHER_CURL_LIFT);

export const DUMBBELL_PREACHER_LIFT: SeatedLift = {
  scene: 'dumbbell-preacher', start: withoutPlate(LOWERED), midpoint: withoutPlate(MID), peak: withoutPlate(RAISED),
  rack: { ...withoutPlate(RACK), elb: [21, 23], hand: FLOOR_DUMBBELL_REST }, rest: withoutPlate(REST), unloaded: { dumbbellsDown: true },
};
export const DUMBBELL_PREACHER_CLIPS = seatedLiftClips(DUMBBELL_PREACHER_LIFT);
