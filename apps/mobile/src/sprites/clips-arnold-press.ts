import { seatedLiftClips, type SeatedLift } from './clips-seated-lift';
import { ARNOLD_DUMBBELL_REST, type Pose } from './rig';

// The elbows open as the weights rotate out. The wrists finish above the
// shoulders, with the feet planted and the torso against the back pad.
const SHOULDERS: Pose = {
  head: [12, 9], neck: [11, 14], hip: [11, 20], knee: [18, 22], ankle: [18, 29], toe: [21, 29],
  elb: [14, 16], hand: [17, 12],
};
const TURNED = { ...SHOULDERS, elb: [16, 12], hand: [18, 8] } satisfies Pose;
const OVERHEAD = { ...SHOULDERS, elb: [15, 8], hand: [15, 3] } satisfies Pose;
const RACK = { ...SHOULDERS, head: [15, 12], neck: [15, 16], elb: [19, 22], hand: ARNOLD_DUMBBELL_REST } satisfies Pose;
const REST = { ...SHOULDERS, elb: [13, 17], hand: [16, 21] } satisfies Pose;

export const ARNOLD_PRESS_LIFT: SeatedLift = {
  scene: 'arnold-press', start: SHOULDERS, midpoint: TURNED, peak: OVERHEAD, rack: RACK, rest: REST,
  unloaded: { dumbbellsDown: true },
};
export const ARNOLD_PRESS_CLIPS = seatedLiftClips(ARNOLD_PRESS_LIFT);
