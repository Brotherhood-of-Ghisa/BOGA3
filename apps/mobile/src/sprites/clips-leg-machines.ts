import { seatedLiftClips, type SeatedLift } from './clips-seated-lift';
import type { Point, Pose } from './rig';

const SEATED: Pose = {
  head: [12, 8], neck: [11, 13], hip: [11, 20], knee: [19, 20], ankle: [20, 27], toe: [23, 27],
  elb: [11, 18], hand: [14, 21],
};

const lowerLeg = (ankle: Point, toe: Point): Pose => ({ ...SEATED, ankle, toe });
const STRAIGHT = lowerLeg([26, 21], [28, 20]);

// The knee stays over the machine pivot. The curl swings the shin under the
// seat, and the extension travels from a hanging shin to a straight leg.
export const LEG_CURL_LIFT: SeatedLift = {
  scene: 'leg-curl',
  start: STRAIGHT,
  midpoint: lowerLeg([22, 26], [25, 26]),
  peak: lowerLeg([16, 26], [18, 28]),
  rack: STRAIGHT,
  rest: STRAIGHT,
};
export const LEG_CURL_CLIPS = seatedLiftClips(LEG_CURL_LIFT);

export const LEG_EXTENSION_LIFT: SeatedLift = {
  scene: 'leg-extension',
  start: SEATED,
  midpoint: lowerLeg([24, 25], [27, 25]),
  peak: STRAIGHT,
  rack: SEATED,
  rest: SEATED,
};
export const LEG_EXTENSION_CLIPS = seatedLiftClips(LEG_EXTENSION_LIFT);
