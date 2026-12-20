import type { FloorJump } from './floor-jump';
import { lerp, mixPose, REST_STAND, type Pose } from './rig';

const TURN = 20;
const LAUNCH = TURN * 3;
const AIR = 9;
export const CARTWHEEL_FRAME_COUNT = LAUNCH + AIR + 4;
export const CARTWHEEL_SIZE = 32;

const split: Pose = {
  ...REST_STAND, head: [16, 7], neck: [16, 11], hip: [16, 18],
  elb: [19, 7], hand: [20, 3], knee: [20, 22], ankle: [24, 26], toe: [26, 26],
  far: { elb: [13, 7], hand: [12, 3], knee: [12, 22], ankle: [8, 26], toe: [6, 26] },
};

// Open the arms and split the legs into each handstand. Pivot the live rig
// around its centre and keep the lowest contact on the measured card edge.
export function platformCartwheelFrame({ from, to }: FloorJump, index: number) {
  const flight = Math.max(0, Math.min(1, (index - LAUNCH) / AIR));
  const rotation = Math.min(index, LAUNCH) / TURN + flight;
  const mirrored = from.x < to.x;
  const angle = rotation * Math.PI * 2 * (mirrored ? 1 : -1);
  const pose = mixPose(REST_STAND, split, Math.sin(rotation * Math.PI) ** 2);
  const contact = ([x, y]: readonly number[]) => (x - 16) * Math.sin(angle) + (y - 16) * Math.cos(angle);
  const points = [pose.hand, pose.ankle, pose.toe, ...Object.values(pose.far ?? {})];
  const bottom = Math.max(contact(pose.head) + 3, ...points.map(contact)) + 1;
  const height = Math.max(32, Math.abs(to.y - from.y) / 4 + 8);
  return {
    angle, pose, mirrored,
    at: {
      x: lerp(from.x, to.x, flight),
      y: lerp(from.y, to.y, flight) - bottom - 4 * height * flight * (1 - flight),
    },
  };
}
