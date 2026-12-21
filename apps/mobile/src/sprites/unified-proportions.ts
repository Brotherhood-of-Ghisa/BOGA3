import type { UnifiedLook } from './character';
import { lengths } from './lift-geometry';
import { along } from './raster-body';
import { farPoint, lerp, type Point, type Pose } from './rig';

// Retarget the projected joints before blending into a grip. This keeps the
// original motion, including interrupted reps, as the source for every build.
const relative = (point: Point, from: Point, to: Point, scale = 1): Point =>
  [to[0] + (point[0] - from[0]) * scale, to[1] + (point[1] - from[1]) * scale];
const atY = (p: Point, y: number): Point => [p[0], y];

export function boneScales({ proportions: p }: UnifiedLook) {
  const { torsoLength = 100, armLength = 100, legLength = 100 } = p ?? {};
  if (torsoLength === 100 && armLength === 100 && legLength === 100) return null;
  return { torso: torsoLength / 100, arms: armLength / 100, legs: legLength / 100 };
}
type Scales = NonNullable<ReturnType<typeof boneScales>>;
const farSide = (p: Pose) => ({
  knee: farPoint(p, 'knee'), ankle: farPoint(p, 'ankle'), toe: farPoint(p, 'toe'),
  hand: farPoint(p, 'hand'), elb: farPoint(p, 'elb'),
});

function shoulders(p: Pose, hip: Point, scale: Scales): Pose {
  const neck = relative(p.neck, p.hip, hip, scale.torso);
  const arm = (point: Point) => relative(point, p.neck, neck, scale.arms);
  const far = { ...p.far };
  if (far.elb) far.elb = arm(far.elb);
  if (far.hand) far.hand = arm(far.hand);
  return { ...p, hip, neck, head: relative(p.head, p.neck, neck), elb: arm(p.elb), hand: arm(p.hand), far };
}

// Stand and walk from the planted feet. On the floor the hips are the anchor.
export function freePose(p: Pose, scale: Scales): Pose {
  const grounded = Math.min(1, Math.max(0, (p.hip[1] - 24) / 3));
  const floor = Math.max(p.ankle[1], farPoint(p, 'ankle')[1]);
  const hip = atY(p.hip, lerp(lerp(floor, p.hip[1], scale.legs), p.hip[1], grounded));
  const body = shoulders(p, hip, scale);
  const knee = (point: Point, ankle: Point) => along(along(ankle, hip, grounded), point, scale.legs);
  const foot = (point: Point) => along(hip, point, lerp(1, scale.legs, grounded));
  const { far } = body;
  if (far?.knee) far.knee = knee(far.knee, far.ankle ?? p.ankle);
  if (far?.ankle) far.ankle = foot(far.ankle);
  if (far?.toe) far.toe = foot(far.toe);
  return { ...body, knee: knee(p.knee, p.ankle), ankle: foot(p.ankle), toe: foot(p.toe) };
}

// During a cartwheel the palms become the support. Blend into the fixed
// contact before planting and let the elbows absorb differences in reach.
export function cartwheelPose(pose: Pose, scale: Scales): Pose {
  const moved = freePose(pose, scale);
  const arm = (base: Point, wrist: Point, elbow: Point) => {
    const grip = Math.max(0, Math.min(1, (base[1] - 23) / 6));
    const [x, y] = along(wrist, base, grip);
    const hand: Point = [Math.max(1, Math.min(30, x)), Math.max(1, y)];
    return { hand, elb: relative(elbow, wrist, along(wrist, hand, 0.5)) };
  };
  Object.assign(moved, arm(pose.hand, moved.hand, moved.elb));
  if (pose.far?.hand && moved.far?.hand && moved.far.elb) {
    Object.assign(moved.far, arm(pose.far.hand, moved.far.hand, moved.far.elb));
  }
  return moved;
}

// The knee is the fixed pivot. Adjust seat position along the thigh and
// rotate the shin and its roller about that same knee.
export function seatedPose(p: Pose, scale: Scales): Pose {
  const ankle = along(p.knee, p.ankle, scale.legs);
  const hip = along(p.knee, p.hip, scale.legs);
  return { ...shoulders(p, hip, scale), ankle, toe: relative(p.toe, p.ankle, ankle) };
}

// Both wrists stay on the beam. Grow downwards from the grip, carrying the
// feet with the pelvis and keeping the heel-to-toe distance constant.
export function hangingPose(p: Pose, start: Pose, scale: Scales): Pose {
  const neck = atY(p.neck, lerp(p.hand[1], p.neck[1], scale.arms));
  const hip = relative(p.hip, p.neck, neck, scale.torso);
  // Pick the bend for the whole rep at full hang, so long builds stay
  // clear of the ground without the feet pausing as the body rises.
  const hangNeck = lerp(start.hand[1], start.neck[1], scale.arms);
  const hangHip = hangNeck + (start.hip[1] - start.neck[1]) * scale.torso;
  const tuck = Math.max(0, hangHip + (start.knee[1] - start.hip[1]) * scale.legs - 26.5);
  const lower = (side: Pick<Pose, 'knee' | 'ankle' | 'toe' | 'elb' | 'hand'>) => {
    const knee = relative(side.knee, p.hip, hip, scale.legs);
    const heel = relative(side.ankle, p.hip, hip, scale.legs);
    const ankle = atY(heel, heel[1] - tuck);
    return {
      knee: atY(knee, knee[1] - tuck), ankle, toe: relative(side.toe, side.ankle, ankle),
      elb: along(side.hand, side.elb, scale.arms), hand: side.hand,
    };
  };
  return { ...p, neck, hip, head: relative(p.head, p.neck, neck), ...lower(p), far: lower(farSide(p)) };
}

// The bar path and feet are fixed in x. Fit tall builds to the standing
// height once, then adjust the setup bend so even short arms reach the bar.
export function liftingPose(p: Pose, setup: Pose, scale: Scales, progress: number): Pose {
  const leg = lengths.thigh + lengths.shin;
  const fit = Math.min(1, (leg + lengths.torso) / (leg * scale.legs + lengths.torso * scale.torso));
  const height = (q: Pose) => {
    const hip = lerp(q.ankle[1], q.hip[1], scale.legs * fit);
    const neck = hip + (q.neck[1] - q.hip[1]) * scale.torso * fit;
    return { hip, neck, hand: neck + (q.hand[1] - q.neck[1]) * scale.arms };
  };
  const dy = (setup.hand[1] - height(setup).hand) * (1 - progress);
  const h = height(p);
  const hip: Point = [lerp(p.neck[0], p.hip[0], scale.torso * fit), h.hip + dy];
  const neck = atY(p.neck, h.neck + dy);
  const side = (q: Pick<Pose, 'knee' | 'elb' | 'hand'>) => ({
    knee: atY(q.knee, q.knee[1] + (hip[1] - p.hip[1]) / 2),
    elb: atY(q.elb, neck[1] + (q.elb[1] - p.neck[1]) * scale.arms),
    hand: atY(q.hand, h.hand + dy),
  });
  return { ...p, hip, neck, head: relative(p.head, p.neck, neck), ...side(p), far: { ...p.far, ...side(farSide(p)) } };
}
