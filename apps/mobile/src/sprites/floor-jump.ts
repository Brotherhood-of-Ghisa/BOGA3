import { BOTTOM, REST_STAND, lerp, mixPose, withoutPlate, type Pose } from './rig';

export const FLOOR_SPRITE_SIZE = 32;
export const FLOOR_JUMP_LAST_FRAME = 9;

type Size = { width: number; height: number };
type Point = { x: number; y: number };
export type FloorJump = { from: Point; to: Point; fallback: boolean; variant: number };
export type FloorEquipment = 'bench' | 'pullup' | 'cable' | 'weights';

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
  { lift: 12, drift: -7, pose: stride, landing: 7 },
  { lift: 23, drift: 0, pose: tuck, landing: 8 },
  { lift: 17, drift: 9, pose: stride, landing: 8 },
];

export function pickFloorJumpVariant(previous: number | null, random = Math.random()): number {
  const choices = variants.map((_, index) => index).filter(index => index !== previous);
  return choices[Math.floor(random * choices.length)];
}

export function placeFloorJump(view: Size, fromY: number, toY: number, variant: number): FloorJump | null {
  const top = FLOOR_SPRITE_SIZE + 24;
  const bottom = view.height - 8;
  if (bottom - top < 36 || view.width < 160) return null;
  const fallback = fromY < top || toY > bottom || !(toY - fromY >= 10);
  const landing = fallback ? Math.min(bottom, Math.max(top + 36, view.height * 0.76)) : toY;
  return {
    from: { x: view.width * 0.45, y: fallback ? Math.max(top, landing - 54) : fromY },
    to: { x: view.width * 0.58 + variants[variant].drift, y: landing },
    fallback,
    variant,
  };
}

export function floorJumpFrame(jump: FloorJump, frame: number): { at: Point; pose: Pose } {
  const { from, to } = jump;
  const { lift, pose, landing } = variants[jump.variant];
  if (frame < 2) return { at: from, pose: frame === 0 ? REST_STAND : crouch };
  if (frame >= landing) return { at: to, pose: frame === landing ? crouch : REST_STAND };
  const t = (frame - 1) / (landing - 1);
  return {
    at: { x: lerp(from.x, to.x, t), y: lerp(from.y, to.y, t * t) - 4 * lift * t * (1 - t) },
    pose,
  };
}

export function floorEquipment(name: string, animation?: string | null): FloorEquipment {
  if (/\bcable\b|\b(?:pull|push)[ -]?downs?\b/i.test(name)) return 'cable';
  if (/\bpull[ -]?ups?\b|\bchin[ -]?ups?\b/i.test(name)) return 'pullup';
  if (/\bbench\b|\bincline dumbbell press\b/i.test(name)) return 'bench';
  if (/\b(?:dumbbells?|barbells?|kettlebells?|smith)\b/i.test(name)) return 'weights';
  if (animation === 'pushdown') return 'cable';
  if (animation === 'pullup' || animation === 'bench') return animation;
  return 'weights';
}
