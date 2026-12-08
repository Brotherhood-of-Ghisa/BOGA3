import { BOTTOM, REST_STAND, lerp, mixPose, withoutPlate, type Pose } from './rig';

export const FLOOR_SPRITE_SIZE = 32;
export const FLOOR_JUMP_LAST_FRAME = 9;

type Point = { x: number; y: number };
export type FloorJump = { from: Point; to: Point; variant: number };

const crouch = mixPose(REST_STAND, withoutPlate(BOTTOM), 0.65);
const stride: Pose = {
  head: [17, 6], neck: [15, 11], hip: [13, 18],
  knee: [19, 19], ankle: [13, 25], toe: [16, 26], elb: [12, 13], hand: [17, 9],
};
const tuck: Pose = {
  ...stride, head: [18, 7], neck: [16, 12], knee: [21, 17],
  ankle: [17, 22], toe: [20, 22], elb: [19, 13], hand: [22, 11],
};
const variants = [
  { lift: 12, pose: stride, landing: 7 },
  { lift: 23, pose: tuck, landing: 8 },
  { lift: 17, pose: stride, landing: 8 },
];

export function pickFloorJumpVariant(previous: number | null, random = Math.random()): number {
  const choices = variants.map((_, index) => index).filter(index => index !== previous);
  return choices[Math.floor(random * choices.length)];
}

export function floorJumpFrame(jump: FloorJump, frame: number): { at: Point; pose: Pose } {
  const { from, to } = jump;
  const { lift, pose, landing } = variants[jump.variant];
  if (frame < 2) return { at: from, pose: frame === 0 ? REST_STAND : crouch };
  if (frame >= landing) return { at: to, pose: frame === landing ? crouch : REST_STAND };
  const t = (frame - 1) / (landing - 1);
  const verticalProgress = to.y > from.y ? t * t * t : t * t;
  return {
    at: { x: lerp(from.x, to.x, t), y: lerp(from.y, to.y, verticalProgress) - 4 * lift * t * (1 - t) },
    pose,
  };
}
